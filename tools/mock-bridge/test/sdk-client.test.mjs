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

test('sendText：SDK 的 mention 选项不是 bridge 认的字段，会被忽略（bridge 读 mentions 数组）', () => withMock({}, async bridge => {
  const client = new WechatUseBridgeClient({ baseUrl: bridge.url })
  await client.sendText('mock_team@chatroom', '@Bob 看下', { mention: ['wxid_mock_bob'] })
  assert.deepEqual(bridge.sent[0].mentions, [])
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
