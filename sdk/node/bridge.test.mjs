import assert from 'node:assert/strict'
import test from 'node:test'

import {
  AmbiguousSendError,
  BridgeHttpError,
  WechatUseBridgeClient,
} from './bridge.mjs'

test('sendText sends once and includes bearer auth', async () => {
  const calls = []
  const client = new WechatUseBridgeClient({
    bearerToken: 'test-token',
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init })
      return new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    },
  })

  const result = await client.sendText('filehelper', 'hello')
  assert.deepEqual(result, { status: 'ok' })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'http://127.0.0.1:18400/send')
  assert.equal(calls[0].init.headers.Authorization, 'Bearer test-token')
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    wxid: 'filehelper',
    text: 'hello',
  })
})

test('sendText never retries an ambiguous transport failure', async () => {
  let calls = 0
  const client = new WechatUseBridgeClient({
    fetchImpl: async () => {
      calls += 1
      throw new Error('connection reset after write')
    },
  })

  await assert.rejects(
    client.sendText('filehelper', 'hello'),
    error => error instanceof AmbiguousSendError && error.ambiguous === true,
  )
  assert.equal(calls, 1)
})

test('streamMessages defaults since to now and filters self echoes', async () => {
  const before = Math.floor(Date.now() / 1000)
  let requestedUrl = ''
  const body = [
    'data: {"fromSelf":true,"text":"self"}',
    '',
    'data: {"fromSelf":false,"text":"incoming"}',
    '',
    '',
  ].join('\n')

  const client = new WechatUseBridgeClient({
    fetchImpl: async url => {
      requestedUrl = String(url)
      return new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    },
  })

  const messages = []
  for await (const message of client.streamMessages()) messages.push(message)

  const since = Number(new URL(requestedUrl).searchParams.get('since'))
  const after = Math.floor(Date.now() / 1000)
  assert.ok(since >= before && since <= after)
  assert.deepEqual(messages, [{ fromSelf: false, text: 'incoming' }])
})

test('streamMessages can explicitly include self echoes and historical events', async () => {
  let requestedUrl = ''
  const client = new WechatUseBridgeClient({
    fetchImpl: async url => {
      requestedUrl = String(url)
      return new Response('data: {"fromSelf":true,"text":"self"}\n\n', {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    },
  })

  const messages = []
  for await (const message of client.streamMessages({ since: 0, includeSelf: true })) {
    messages.push(message)
  }

  assert.equal(new URL(requestedUrl).searchParams.get('since'), '0')
  assert.deepEqual(messages, [{ fromSelf: true, text: 'self' }])
})

test('streamMessages flattens native batch events and filters self rows', async () => {
  const body = 'data: {"meta":{"status":"windowed"},"rows":[{"sender_is_self":true,"text":"self"},{"sender_is_self":false,"text":"in1"},{"text":"in2"}]}\n\n'
  const client = new WechatUseBridgeClient({
    fetchImpl: async () => new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
  })
  const messages = []
  for await (const m of client.streamMessages({ since: 0 })) messages.push(m)
  assert.deepEqual(messages.map((m) => m.text), ['in1', 'in2'])

  const all = []
  for await (const m of client.streamMessages({ since: 0, includeSelf: true })) all.push(m)
  assert.deepEqual(all.map((m) => m.text), ['self', 'in1', 'in2'])
})

test('sendText reports an interrupted success response as ambiguous without retrying', async () => {
  let calls = 0
  const cause = new Error('response body connection reset')
  const client = new WechatUseBridgeClient({
    fetchImpl: async () => {
      calls += 1
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"status":'))
          controller.error(cause)
        },
      }), { status: 200 })
    },
  })

  await assert.rejects(
    client.sendText('filehelper', 'hello'),
    error => error instanceof AmbiguousSendError && error.ambiguous === true && error.cause === cause,
  )
  assert.equal(calls, 1)
})

test('sendText reports an empty success response as ambiguous without retrying', async () => {
  for (const status of [200, 204]) {
    let calls = 0
    const client = new WechatUseBridgeClient({
      fetchImpl: async () => {
        calls += 1
        return new Response(null, { status })
      },
    })
    await assert.rejects(
      client.sendText('filehelper', 'hello'),
      error => error instanceof AmbiguousSendError && error.ambiguous === true,
    )
    assert.equal(calls, 1)
  }
})


test('sendText keeps malformed success JSON ambiguous without retrying', async () => {
  let calls = 0
  const client = new WechatUseBridgeClient({
    fetchImpl: async () => {
      calls += 1
      return new Response('{"status":', { status: 200 })
    },
  })
  await assert.rejects(client.sendText('filehelper', 'hello'), AmbiguousSendError)
  assert.equal(calls, 1)
})

test('sendText keeps HTTP failures distinct even when their body is unreadable', async () => {
  let calls = 0
  const client = new WechatUseBridgeClient({
    fetchImpl: async () => {
      calls += 1
      return new Response(new ReadableStream({
        start(controller) { controller.error(new Error('body lost')) },
      }), { status: 503 })
    },
  })
  await assert.rejects(
    client.sendText('filehelper', 'hello'),
    error => error instanceof BridgeHttpError && error.status === 503,
  )
  assert.equal(calls, 1)
})

test('sendText preserves a caller ID through an ambiguous response without replay', async () => {
  const calls = []
  const client = new WechatUseBridgeClient({ fetchImpl: async (_, init) => {
    calls.push(JSON.parse(init.body))
    return new Response('null')
  } })
  await assert.rejects(client.sendText('mock', 'hi', { requestId: 'bad id' }), TypeError)
  await assert.rejects(client.sendText('mock', 'hi', { requestId: 'case-122' }), AmbiguousSendError)
  assert.deepEqual(calls, [{ wxid: 'mock', text: 'hi', request_id: 'case-122' }])
})
