import assert from 'node:assert/strict'
import net from 'node:net'
import test from 'node:test'

import { collectSse, getJson, postJson, startMock } from './helpers.mjs'

const auth = { Authorization: 'Bearer mock-secret' }

test('bearer：/health 不鉴权，其它路由要 Authorization: Bearer', async () => {
  const bridge = await startMock({ bearer: 'mock-secret' })
  try {
    assert.equal((await getJson(bridge.url + '/health')).status, 200)
    const denied = await getJson(bridge.url + '/chats')
    assert.equal(denied.status, 401)
    assert.deepEqual(Object.keys(denied.body).sort(), ['error', 'message'])
    assert.equal(denied.body.error, 'unauthorized')
    assert.equal((await getJson(bridge.url + '/chats', { headers: { Authorization: 'Bearer wrong' } })).status, 401)
    assert.equal((await getJson(bridge.url + '/chats', { headers: auth })).status, 200)
    assert.equal((await getJson(bridge.url + '/chats', { headers: { Authorization: 'bearer mock-secret' } })).status, 200)
    assert.equal((await postJson(bridge.url + '/send', { wxid: 'wxid_mock_alice', text: 'x' })).status, 401)
    assert.equal((await postJson(bridge.url + '/__mock/inject', { chatId: 'wxid_mock_alice', body: 'x' })).status, 401)
  } finally {
    await bridge.close()
  }
})

test('native /health 结构', async () => {
  const bridge = await startMock()
  try {
    const { body } = await getJson(bridge.url + '/health')
    assert.equal(body.daemon.alive, true)
    assert.equal(body.wechat.state, 'running')
    assert.equal(body.wechat.account_state, 'ready')
    assert.equal(typeof body.receive_readiness.ready, 'boolean')
    assert.equal(typeof body.send_readiness, 'object')
    assert.equal(typeof body.bridge_version, 'string')
  } finally {
    await bridge.close()
  }
})

test('读取路由返回 { rows, meta }', async () => {
  const bridge = await startMock()
  try {
    const chats = await getJson(bridge.url + '/chats?limit=3')
    assert.equal(chats.body.rows.length, 3)
    assert.equal(chats.body.meta.status, 'ok')
    assert.ok(chats.body.rows[0].last_timestamp >= chats.body.rows[1].last_timestamp)
    const groups = await getJson(bridge.url + '/chats?types=group')
    assert.deepEqual(groups.body.rows.map(r => r.username), ['mock_team@chatroom'])

    const unread = await getJson(bridge.url + '/unread')
    assert.ok(unread.body.rows.length > 0 && unread.body.rows.every(r => r.unread_count > 0))

    const contacts = await getJson(bridge.url + '/contacts?query=alice')
    assert.deepEqual(contacts.body.rows.map(r => r.username), ['wxid_mock_alice'])
    assert.equal(contacts.body.rows[0].display_name, 'Alice（测试）')

    const resolved = await getJson(bridge.url + '/resolve?hint=' + encodeURIComponent('Bob'))
    assert.equal(resolved.body.rows[0].wxid, 'wxid_mock_bob')
    assert.equal(resolved.body.rows[0].chat_type, 'private')

    assert.equal((await getJson(bridge.url + '/resolve')).status, 400)
    assert.equal((await getJson(bridge.url + '/chats?limit=abc')).body.error, 'bad_request')
    assert.equal((await getJson(bridge.url + '/nope')).status, 404)

    const info = await getJson(bridge.url + '/chat/wxid_mock_alice')
    assert.equal(info.body.wxid, 'wxid_mock_alice')
    assert.equal((await getJson(bridge.url + '/chat/wxid_mock_nobody')).status, 404)
  } finally {
    await bridge.close()
  }
})

test('history：since 含、until 不含，新的在前，带窗口时 meta.status=windowed', async () => {
  const bridge = await startMock({ now: () => 1_800_000_000 })
  try {
    const all = await getJson(bridge.url + '/chat/' + encodeURIComponent('mock_team@chatroom') + '/history')
    const times = all.body.rows.map(r => r.create_time)
    assert.deepEqual(times, [...times].sort((a, b) => b - a))
    assert.equal(all.body.meta.status, 'ok')
    const [newest, , third] = times
    const win = await getJson(bridge.url + '/chat/' + encodeURIComponent('mock_team@chatroom') + '/history?since=' + third + '&until=' + newest)
    assert.deepEqual(win.body.rows.map(r => r.create_time), times.slice(1, 3))
    assert.equal(win.body.meta.status, 'windowed')
    assert.equal(all.body.rows[0].wxid, 'mock_team@chatroom')
  } finally {
    await bridge.close()
  }
})

test('native SSE：since 是开区间，data 是 { rows, meta }，rows 新的在前', async () => {
  const bridge = await startMock({ now: () => 1_800_000_000 })
  try {
    const history = await getJson(bridge.url + '/chat/wxid_mock_alice/history')
    const since = history.body.rows[1].create_time // alice 的第一条
    const { events } = await collectSse(bridge.url + '/messages/stream?since=' + since, { done: evs => evs.length >= 1 })
    const rows = events[0].data.rows
    assert.equal(events[0].event, 'messages')
    assert.ok(rows.every(r => r.create_time > since))
    assert.ok(!rows.some(r => r.local_id === history.body.rows[1].local_id))
    assert.deepEqual(rows.map(r => r.create_time), rows.map(r => r.create_time).sort((a, b) => b - a))
  } finally {
    await bridge.close()
  }
})

test('SSE 心跳是注释帧', async () => {
  const bridge = await startMock({ heartbeatMs: 30 })
  try {
    const { comments } = await collectSse(bridge.url + '/messages/stream?since=9999999999', { done: (_e, c) => c.length >= 1 })
    assert.equal(comments[0], ': heartbeat')
  } finally {
    await bridge.close()
  }
})

test('/send 参数校验', async () => {
  const bridge = await startMock()
  try {
    for (const body of [
      {},
      { wxid: '  ', text: 'x' },
      { wxid: 'wxid_mock_alice' },
      { wxid: 'wxid_mock_alice', text: 'x', image_path: '/tmp/a.png' },
      { wxid: 'wxid_mock_alice', image_path: '/tmp/a.png', mentions: ['wxid_mock_bob'] },
      { wxid: 'wxid_mock_alice', text: 'x', request_id: 'has space' },
    ]) {
      const res = await postJson(bridge.url + '/send', body)
      assert.equal(res.status, 400, JSON.stringify(body))
      assert.equal(res.body.error, 'bad_request')
    }
    const raw = await getJson(bridge.url + '/send', { method: 'POST', body: 'not json' })
    assert.equal(raw.status, 400)
    assert.equal(bridge.sent.length, 0)
  } finally {
    await bridge.close()
  }
})

test('/send 按 wxid 返回四种 status', async () => {
  const bridge = await startMock()
  try {
    const expect = {
      wxid_mock_alice: ['delivered', true, 'submitted_unconfirmed'],
      wxid_mock_submitted: ['submitted_unconfirmed', true, 'submitted_unconfirmed'],
      wxid_mock_ambiguous: ['status_unknown', null, 'unknown'],
      wxid_mock_failed: ['failed', false, 'not_submitted'],
    }
    for (const [wxid, [status, submitted, state]] of Object.entries(expect)) {
      const res = await postJson(bridge.url + '/send', { wxid, text: 'hi', request_id: 'req-' + wxid })
      assert.equal(res.status, 200)
      assert.equal(res.body.status, status)
      assert.equal(res.body.submitted, submitted)
      assert.equal(res.body.submission_state, state)
      assert.equal(res.body.retryable, false)
      assert.equal(res.body.request_id, 'req-' + wxid)
      assert.equal(res.body.wxid, wxid)
    }
  } finally {
    await bridge.close()
  }
})

test('/__mock/send-mode 覆盖接下来 N 次发送', async () => {
  const bridge = await startMock()
  try {
    assert.equal((await postJson(bridge.url + '/__mock/send-mode', { mode: 'failed', count: 1 })).status, 200)
    assert.equal((await postJson(bridge.url + '/send', { wxid: 'wxid_mock_alice', text: 'a' })).body.status, 'failed')
    assert.equal((await postJson(bridge.url + '/send', { wxid: 'wxid_mock_alice', text: 'b' })).body.status, 'delivered')
    assert.equal((await postJson(bridge.url + '/__mock/send-mode', { mode: 'bogus' })).status, 400)
    const { body } = await getJson(bridge.url + '/__mock/sent')
    assert.deepEqual(body.sent.map(s => s.mode), ['failed', 'delivered'])
  } finally {
    await bridge.close()
  }
})

test('/send 的 drop 模式在写回响应前断开连接', async () => {
  const bridge = await startMock()
  try {
    const { port } = new URL(bridge.url)
    const body = JSON.stringify({ wxid: 'wxid_mock_drop', text: 'x' })
    const received = await new Promise((resolve, reject) => {
      let data = ''
      const socket = net.connect(Number(port), '127.0.0.1', () => {
        socket.write('POST /send HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: ' + Buffer.byteLength(body) + '\r\n\r\n' + body)
      })
      socket.on('data', d => { data += d })
      socket.on('close', () => resolve(data))
      socket.on('error', reject)
    })
    assert.equal(received, '')
    assert.equal(bridge.sent.length, 1)
  } finally {
    await bridge.close()
  }
})

test('激活状态：缺失或过期时业务路由 401，/health 不受影响', async () => {
  const bridge = await startMock()
  try {
    await postJson(bridge.url + '/__mock/activation', { state: 'expired' })
    const res = await getJson(bridge.url + '/chats')
    assert.equal(res.status, 401)
    assert.equal(res.body.error, 'activation_expired')
    assert.equal((await getJson(bridge.url + '/health')).status, 200)
    await postJson(bridge.url + '/__mock/activation', { state: 'missing' })
    assert.equal((await getJson(bridge.url + '/chats')).body.error, 'missing_activation')
    await postJson(bridge.url + '/__mock/activation', { state: 'ok' })
    assert.equal((await getJson(bridge.url + '/chats')).status, 200)
  } finally {
    await bridge.close()
  }
})

test('hermes shape：/send、/typing、/health、/chat/{wxid}', async () => {
  const bridge = await startMock({ shape: 'hermes' })
  try {
    const ok = await postJson(bridge.url + '/send', { chatId: 'wxid_mock_alice', message: 'hi' })
    assert.equal(ok.body.success, true)
    assert.equal(typeof ok.body.messageId, 'string')
    const unknown = await postJson(bridge.url + '/send', { chatId: 'wxid_mock_ambiguous', message: 'hi' })
    assert.equal(unknown.status, 200)
    assert.equal(unknown.body.success, false)
    assert.equal(unknown.body.status, 'status_unknown')
    assert.equal(unknown.body.error, 'send_outcome_unknown')
    assert.equal((await postJson(bridge.url + '/send', { chatId: 'wxid_mock_alice', message: 'hi', replyTo: '1' })).status, 501)
    assert.equal((await postJson(bridge.url + '/send', { wxid: 'wxid_mock_alice', text: 'hi' })).status, 400)
    const typing = await postJson(bridge.url + '/typing', { chatId: 'wxid_mock_alice' })
    assert.equal(typing.status, 501)
    assert.equal(typing.body.error, 'not_supported')
    assert.equal((await getJson(bridge.url + '/health')).body.status, 'connected')
    assert.deepEqual((await getJson(bridge.url + '/chat/' + encodeURIComponent('mock_team@chatroom'))).body,
      { name: 'Mock 测试群', isGroup: true, participants: [] })
  } finally {
    await bridge.close()
  }
})
