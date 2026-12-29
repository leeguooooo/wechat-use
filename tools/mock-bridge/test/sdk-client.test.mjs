// sdk/node 的 WechatUseBridgeClient 对着 mock（native shape）跑。
import assert from 'node:assert/strict'
import test from 'node:test'

import { AmbiguousSendError, BridgeHttpError, WechatUseBridgeClient } from '../../../sdk/node/bridge.mjs'
import { getJson, postJson, startMock } from './helpers.mjs'

async function withMock(options, fn) {
  const bridge = await startMock(options)
  try {
    await fn(bridge)
  } finally {
    await bridge.close()
  }
}

test('sendText：delivered', () => withMock({}, async bridge => {
  const client = new WechatUseBridgeClient({ baseUrl: bridge.url })
  const result = await client.sendText('wxid_mock_alice', '你好')
  assert.equal(result.status, 'delivered')
  assert.equal(result.wxid, 'wxid_mock_alice')
  assert.equal(result.retryable, false)
  assert.equal(bridge.sent.length, 1)
}))

test('sendText：status_unknown / submitted_unconfirmed / failed 以 HTTP 200 正常返回，由调用方看 status', () => withMock({}, async bridge => {
  const client = new WechatUseBridgeClient({ baseUrl: bridge.url })
  for (const [wxid, status] of [['wxid_mock_ambiguous', 'status_unknown'], ['wxid_mock_submitted', 'submitted_unconfirmed'], ['wxid_mock_failed', 'failed']]) {
    const result = await client.sendText(wxid, 'x')
    assert.equal(result.status, status)
    assert.equal(result.retryable, false)
    assert.equal(typeof result.request_id, 'string')
  }
  assert.equal(bridge.sent.length, 3)
}))

for (const [wxid, label] of [['wxid_mock_empty', '空响应'], ['wxid_mock_malformed', '残缺 JSON'], ['wxid_mock_drop', '连接中断']]) {
  test('sendText：' + label + ' 抛 AmbiguousSendError，且只发一次', () => withMock({}, async bridge => {
    const client = new WechatUseBridgeClient({ baseUrl: bridge.url })
    await assert.rejects(client.sendText(wxid, 'x'), error => error instanceof AmbiguousSendError && error.ambiguous === true)
    assert.equal(bridge.sent.length, 1)
  }))
}

test('sendText：/__mock/send-mode 也能制造歧义', () => withMock({}, async bridge => {
  await postJson(bridge.url + '/__mock/send-mode', { mode: 'empty', count: 1 })
  const client = new WechatUseBridgeClient({ baseUrl: bridge.url })
  await assert.rejects(client.sendText('wxid_mock_alice', 'x'), AmbiguousSendError)
  assert.equal((await client.sendText('wxid_mock_alice', 'y')).status, 'delivered')
}))

test('bearer：没带或带错 token 是 BridgeHttpError(401)，不是歧义', () => withMock({ bearer: 'mock-secret' }, async bridge => {
  for (const bearerToken of [undefined, 'wrong']) {
    const client = new WechatUseBridgeClient({ baseUrl: bridge.url, bearerToken })
    await assert.rejects(client.sendText('wxid_mock_alice', 'x'), error => error instanceof BridgeHttpError && error.status === 401)
    const stream = client.streamMessages({ since: 0 })
    await assert.rejects(stream.next(), error => error instanceof BridgeHttpError && error.status === 401)
  }
  assert.equal(bridge.sent.length, 0)
  const client = new WechatUseBridgeClient({ baseUrl: bridge.url, bearerToken: 'mock-secret' })
  assert.equal((await client.sendText('wxid_mock_alice', 'x')).status, 'delivered')
}))

test('sendText：兼容旧 mention 并发送 mentions 数组', () => withMock({}, async bridge => {
  const client = new WechatUseBridgeClient({ baseUrl: bridge.url })
  await client.sendText('mock_team@chatroom', '@Bob 看下', { mention: ['wxid_mock_bob'] })
  assert.deepEqual(bridge.sent[0].mentions, ['wxid_mock_bob'])
}))

test('streamMessages：收到注入的消息，默认过滤自己发的', () => withMock({ bearer: 'mock-secret' }, async bridge => {
  const client = new WechatUseBridgeClient({ baseUrl: bridge.url, bearerToken: 'mock-secret' })
  const controller = new AbortController()
  // since 是开区间：往前留一秒，避免和注入消息落在同一秒被跳过。
  const stream = client.streamMessages({ since: Math.floor(Date.now() / 1000) - 1, signal: controller.signal })
  const first = stream.next()
  // 先连上流，再注入。
  await new Promise(resolve => setTimeout(resolve, 100))
  const inject = body => postJson(bridge.url + '/__mock/inject', body, { Authorization: 'Bearer mock-secret' })
  await inject({ chatId: 'wxid_mock_alice', body: '自己发的', fromSelf: true })
  await client.sendText('wxid_mock_bob', '机器人回复') // delivered 会产生一条自己发的回显
  await inject({ chatId: 'wxid_mock_alice', body: '对方发的' })
  const { value } = await first
  assert.equal(value.message_content, '对方发的')
  assert.equal(value.sender_is_self, false)
  assert.equal(value.wxid, 'wxid_mock_alice')
  await stream.return()
  controller.abort()
}))

test('streamMessages：includeSelf 时能看到回显', () => withMock({}, async bridge => {
  const client = new WechatUseBridgeClient({ baseUrl: bridge.url })
  const controller = new AbortController()
  const stream = client.streamMessages({ since: Math.floor(Date.now() / 1000) - 1, includeSelf: true, signal: controller.signal })
  const first = stream.next()
  await new Promise(resolve => setTimeout(resolve, 100))
  await client.sendText('wxid_mock_bob', '机器人回复')
  const { value } = await first
  assert.equal(value.message_content, '机器人回复')
  assert.equal(value.sender_is_self, true)
  await stream.return()
  controller.abort()
}))

test('streamMessages：默认 since=当前时间，不回放历史', () => withMock({}, async bridge => {
  const client = new WechatUseBridgeClient({ baseUrl: bridge.url })
  const controller = new AbortController()
  const seen = []
  const reading = (async () => {
    try {
      for await (const m of client.streamMessages({ signal: controller.signal })) seen.push(m)
    } catch (error) {
      if (error.name !== 'AbortError') throw error
    }
  })()
  await new Promise(resolve => setTimeout(resolve, 200))
  controller.abort()
  await reading
  assert.deepEqual(seen, [])
  const { body } = await getJson(bridge.url + '/chats')
  assert.ok(body.rows.length > 0, 'mock 里确实有历史消息')
}))

import { readFileSync } from 'node:fs'
import { validate } from '../schema-validator.mjs'
import { echo } from '../../../examples/06-bridge-echo-bot/echo.mjs'

test('read methods preserve auth, query filters, group ids and time windows', () => withMock({ bearer: 'key' }, async bridge => {
  const client = new WechatUseBridgeClient({ baseUrl: bridge.url, bearerToken: 'key' })
  await assert.rejects(new WechatUseBridgeClient({ baseUrl: bridge.url }).listUnread(), { status: 401 })
  await assert.rejects(client.resolve(''), { status: 400 })
  assert.equal((await client.listChats({ types: ['group'], limit: 1 })).rows[0].chat_type, 'group')
  assert.ok((await client.listUnread()).rows.length)
  assert.equal((await client.listContacts({ query: 'Alice', limit: 1 })).rows[0].username, 'wxid_mock_alice')
  assert.equal((await client.resolve({ hint: 'Bob', limit: 1 })).rows[0].wxid, 'wxid_mock_bob')
  const group = 'mock_team@chatroom'
  const msg = bridge.inject({ chatId: group, body: 'abc' })
  const { rows, meta } = await client.history(group, { since: msg.createTime, until: msg.createTime + 1, limit: 1 })
  assert.equal(meta.status, 'windowed')
  assert.equal(rows[0].message_content, 'abc')
  assert.equal((await client.history(group, { since: msg.createTime, until: msg.createTime })).rows.length, 0)
  await client.sendText(group, 'test', { mentions: ['wxid_mock_bob'] })
  assert.deepEqual(bridge.sent[0].mentions, ['wxid_mock_bob'])
}))

test('Hermes batches yield individual validated messages and filter self', () => withMock({ shape: 'hermes' }, async bridge => {
  const schema = JSON.parse(readFileSync(new URL('../../../contracts/sse-payload.schema.json', import.meta.url)))
  const client = new WechatUseBridgeClient({ baseUrl: bridge.url })
  const m = bridge.inject({ chatId: 'wxid_mock_bob', body: 'hello' })
  bridge.inject({ chatId: 'wxid_mock_bob', body: 'self', fromSelf: true })
  const stream = client.streamMessages({ since: m.createTime - 1, signal: AbortSignal.timeout(5000) })
  const { value } = await stream.next()
  await stream.return()
  assert.equal(value.body, 'hello')
  assert.deepEqual(validate(schema, value), [])
}))

test('stream resumes from highest timestamp after a mock restart', () => withMock({}, async bridge => {
  const port = bridge.server.address().port
  const client = new WechatUseBridgeClient({ baseUrl: bridge.url })
  const first = bridge.inject({ chatId: 'wxid_mock_bob', body: 'first' })
  const second = bridge.inject({ chatId: 'wxid_mock_bob', body: 'second' })
  const stream = client.streamMessages({ since: first.createTime - 1, reconnect: true, signal: AbortSignal.timeout(5000) })
  assert.equal((await stream.next()).value.message_content, 'second')
  assert.equal((await stream.next()).value.message_content, 'first')
  await bridge.close()
  const next = stream.next()
  await withMock({ port }, async restarted => {
    restarted.inject({ chatId: 'wxid_mock_bob', body: 'second', createTime: second.createTime })
    restarted.inject({ chatId: 'wxid_mock_bob', body: 'third', createTime: second.createTime + 1 })
    assert.equal((await next).value.message_content, 'third')
    await stream.return()
  })
}))

test('terminal SSE error does not reconnect', async () => {
  let calls = 0
  const client = new WechatUseBridgeClient({ fetchImpl: async () => {
    calls++
    return new Response('event: error\ndata: stopped\n\n')
  } })
  await assert.rejects(client.streamMessages({ reconnect: true }).next(), /stopped/)
  assert.equal(calls, 1)
})

test('mock image requires bearer and complete reference', () => withMock({ bearer: 'key' }, async bridge => {
  const url = bridge.url + '/image'
  const auth = { headers: { Authorization: 'Bearer key' } }
  assert.equal((await fetch(url)).status, 401)
  assert.equal((await fetch(url, auth)).status, 400)
  const response = await fetch(url + '?chatId=test&localId=123&serverId=9876543210987654321&md5=' + 'a'.repeat(32), auth)
  assert.equal(response.headers.get('content-type'), 'image/png')
  assert.equal(Buffer.from(await response.arrayBuffer()).subarray(1, 4).toString(), 'PNG')
}))

test('echo ignores ordinary group messages and self echoes', () => withMock({}, async bridge => {
  const client = new WechatUseBridgeClient({ baseUrl: bridge.url })
  const first = bridge.inject({ chatId: 'mock_team@chatroom', body: 'ignore' })
  bridge.inject({ chatId: 'wxid_mock_alice', body: 'test' })
  const ac = new AbortController()
  const reading = echo(client, { since: first.createTime - 1, signal: ac.signal })
  for (let n = 0; n < 100 && !bridge.sent.length; n++) await new Promise(r => setTimeout(r, 20))
  await new Promise(r => setTimeout(r, 50))
  ac.abort()
  await reading.catch(e => { if (e.name !== 'AbortError') throw e })
  assert.equal((await getJson(bridge.url + '/__mock/sent')).body.sent.length, 1)
}))

test('lost response: look up original account and request without another send', () => withMock({ bearer: 'test' }, async bridge => {
  const client = new WechatUseBridgeClient({
    baseUrl: bridge.url, bearerToken: 'test', expectedAccount: 'wxid_mock_self',
  })
  await assert.rejects(client.sendText('wxid_mock_bob', 'x', { expectedAccount: 'other' }), TypeError)
  await assert.rejects(client.sendReceipt('a:1', { expectedAccount: 'other' }), TypeError)
  await assert.rejects(client.sendText('wxid_mock_drop', 'x', { requestId: 'a:1' }), AmbiguousSendError)
  assert.equal((await client.sendReceipt('a:1')).receipt.submission_state, 'unknown')
  assert.equal((await client.sendReceipt('a:2')).receipt, null)
  assert.equal(bridge.sent.length, 1)
  await client.sendText('wxid_mock_bob', 'x', { requestId: 'a:2' })
  assert.equal((await client.sendReceipt('a:2')).receipt.delivered_verified, true)
  assert.equal(bridge.sent.length, 2)
}))
