import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { unsupportedKeywords, validate } from '../schema-validator.mjs'
import { collectSse, getJson, postJson, startMock } from './helpers.mjs'

const schema = JSON.parse(await readFile(new URL('../../../contracts/sse-payload.schema.json', import.meta.url), 'utf8'))

function assertValid(payload) {
  const errors = validate(schema, payload)
  assert.deepEqual(errors, [], 'SSE payload 不符合 schema：' + JSON.stringify(payload))
}

test('schema 只用到校验器支持的关键字', () => {
  assert.deepEqual(unsupportedKeywords(schema), [])
})

test('关键字检查能发现新增的关键字', () => {
  const extended = structuredClone(schema)
  extended.properties.body.pattern = '^.*$'
  extended.properties.mediaUrls.items.format = 'uri'
  extended.oneOf = []
  assert.deepEqual(unsupportedKeywords(extended), ['#/oneOf', '#/properties/body/pattern', '#/properties/mediaUrls/items/format'])
})

test('校验器能拒绝不合规的 payload', async () => {
  const bridge = await startMock({ shape: 'hermes' })
  try {
    const good = bridge.hermesMessage({
      localId: 1, chatId: 'wxid_mock_alice', sender: 'wxid_mock_alice', fromSelf: false, body: 'x', kind: 'image',
      createTime: 1, mentionedIds: [], isMentioned: false, media: { cdnUrl: 'https://cdn.example.invalid/a.jpg', length: 1 },
    })
    assertValid(good)
    assertValid({ ...good, messageKind: 'file', media: { ...good.media, fileRef: {}, downloadUrl: '/file?mock=1', localPathStatus: 'missing' } })
    const cases = {
      额外字段: { ...good, extra: 1 },
      缺必填: (({ chatId, ...rest }) => rest)(good),
      enum: { ...good, messageKind: 'not_a_kind' },
      integer: { ...good, timestamp: 1.5 },
      数组元素类型: { ...good, mediaUrls: [1] },
      布尔类型: { ...good, isGroup: 'false' },
      minimum: { ...good, media: { ...good.media, length: -1 } },
      嵌套额外字段: { ...good, media: { ...good.media, bogus: 1 } },
      引用类型: { ...good, media: { ...good.media, imageRef: 'x' } },
      嵌套缺必填: { ...good, urlLink: { title: 't', description: '', url: '' } },
    }
    for (const [name, payload] of Object.entries(cases)) {
      assert.notDeepEqual(validate(schema, payload), [], name + ' 应该校验失败')
    }
  } finally {
    await bridge.close()
  }
})

test('hermes shape：SSE 回放和注入的每条消息都符合 schema', async () => {
  const bridge = await startMock({ shape: 'hermes' })
  try {
    const injected = [
      { chatId: 'wxid_mock_alice', body: '注入的文本' },
      { chatId: 'wxid_mock_alice', body: '自己发的', fromSelf: true },
      { chatId: 'mock_team@chatroom', sender: 'wxid_mock_bob', body: '@我 看下', mentionedIds: ['wxid_mock_self'], isMentioned: true },
      { chatId: 'wxid_mock_bob', kind: 'video', body: '[视频]', media: { cdnUrl: 'https://cdn.example.invalid/mock/v.mp4', length: 1, durationSeconds: 5 } },
      { chatId: 'wxid_mock_bob', kind: 'emoticon', body: '[表情]' },
    ]
    const { events } = await collectSse(bridge.url + '/messages/stream?since=0', {
      onOpen: async () => {
        for (const m of injected) assert.equal((await postJson(bridge.url + '/__mock/inject', m)).status, 200)
      },
      done: evs => evs.flatMap(e => e.data).length >= 12 + injected.length,
    })
    assert.ok(events.length >= 2)
    const payloads = []
    for (const e of events) {
      assert.equal(e.event, 'messages')
      assert.ok(Array.isArray(e.data), 'hermes 的 data 是消息数组')
      payloads.push(...e.data)
    }
    assert.equal(payloads.length, 12 + injected.length)
    payloads.forEach(assertValid)
    const kinds = new Set(payloads.map(p => p.messageKind))
    for (const k of ['text', 'image', 'audio', 'video', 'url', 'mini_program', 'recalled', 'emoticon']) assert.ok(kinds.has(k), k)
    for (const key of ['urlLink', 'miniProgram', 'refer', 'recall', 'media']) {
      assert.ok(payloads.some(p => key in p), '至少一条带 ' + key)
    }
    assert.ok(payloads.some(p => p.fromSelf) && payloads.some(p => p.isMentioned))
  } finally {
    await bridge.close()
  }
})

test('hermes shape：/chat/{wxid}/history 的每条消息也符合 schema', async () => {
  const bridge = await startMock({ shape: 'hermes' })
  try {
    for (const chat of ['wxid_mock_alice', 'wxid_mock_bob', 'mock_team@chatroom', 'wxid_mock_carol']) {
      const { status, body } = await getJson(bridge.url + '/chat/' + encodeURIComponent(chat) + '/history')
      assert.equal(status, 200)
      assert.ok(body.length > 0)
      body.forEach(assertValid)
    }
  } finally {
    await bridge.close()
  }
})

test('/__mock/inject 返回的 hermes 形式也符合 schema', async () => {
  const bridge = await startMock()
  try {
    const { status, body } = await postJson(bridge.url + '/__mock/inject', {
      chatId: 'wxid_mock_alice', body: '引用回复',
      refer: { svrId: '1', fromUser: 'wxid_mock_bob', chatUser: '', displayName: '', content: 'orig' },
    })
    assert.equal(status, 200)
    assertValid(body.hermes)
    assert.equal(body.hermes.quotedParticipant, 'wxid_mock_bob')
  } finally {
    await bridge.close()
  }
})
