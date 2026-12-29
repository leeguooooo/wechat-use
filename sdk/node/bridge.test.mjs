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

test('reconnect recovers late rows in the last second without replaying delivered rows', async () => {
  const requests = []
  const row = { create_time: 21, chat_username: 'a', local_id: 7, message_content: 'same' }
  const batches = [
    [row, { ...row, create_time: 20, local_id: 6 }],
    [{ ...row, create_time: 22, local_id: 9 }, row, { ...row, chat_username: 'b' },
      { ...row, local_id: 8 }, { ...row, sender_is_self: true, local_id: 10 }],
  ]
  const client = new WechatUseBridgeClient({
    fetchImpl: async url => {
      const since = Number(url.searchParams.get('since'))
      requests.push(since)
      if (!batches.length) return new Response('', { status: 401 })
      const rows = batches.shift().filter(m => m.create_time > since)
      return new Response('event: messages\ndata: ' + JSON.stringify({ rows }) + '\n\n')
    },
  })
  const received = []
  await assert.rejects(async () => {
    for await (const m of client.streamMessages({ since: 19, reconnect: true })) {
      received.push([m.chat_username, m.local_id])
    }
  }, { status: 401 })
  assert.deepEqual(received, [['a', 7], ['a', 6], ['a', 9], ['b', 7], ['a', 8]])
  assert.deepEqual(requests, [19, 20, 21])
})

test('Hermes replay survives repeated disconnects and includes new IDs at the same timestamp', async () => {
  const requests = []
  const client = new WechatUseBridgeClient({
    fetchImpl: async url => {
      requests.push(url.searchParams.get('since'))
      if (requests.length > 3) return new Response('', { status: 401 })
      const frames = Array.from({ length: requests.length }, (_, i) => {
        const message = { chatId: 'c', messageId: String(i + 1), timestamp: 30 }
        return 'data: ' + JSON.stringify(message) + '\n\n'
      })
      return { ok: true, body: (async function* () {
        yield new TextEncoder().encode(frames.join(''))
        throw new TypeError('connection lost')
      })() }
    },
  })
  const ids = []
  for await (const m of client.streamMessages({ since: 10, reconnect: true })) {
    ids.push(m.messageId)
    if (requests.length === 3 && m.messageId === '3') break
  }
  assert.deepEqual(ids, ['1', '2', '3'])
  assert.deepEqual(requests, ['10', '29', '29'])
})

test('an unsafe numeric ID disables overlap for the whole boundary second', async () => {
  const requests = []
  const client = new WechatUseBridgeClient({
    fetchImpl: async url => {
      requests.push(url.searchParams.get('since'))
      if (requests.length > 1) return new Response('', { status: 403 })
      const rows = [1, 0].map(local_id => ({
        wxid: 'c', create_time: 31, local_id, server_id: Number.MAX_SAFE_INTEGER + 1,
      }))
      return new Response('data: ' + JSON.stringify(rows) + '\n\n')
    },
  })
  const stream = client.streamMessages({ since: 0, reconnect: true })
  assert.equal((await stream.next()).value.local_id, 1)
  assert.equal((await stream.next()).value.local_id, 0)
  await assert.rejects(stream.next(), { status: 403 })
  assert.deepEqual(requests, ['0', '31'])
})

test('wrong account, wrong request and malformed receipts never confirm delivery', async () => {
  const scope = { request_id: 'r', account_id: 'self' }
  for (const response of [
    { ...scope, account_id: 'other', receipt: {} },
    { ...scope, request_id: 'other', receipt: {} },
    { ...scope, receipt: { account_id: 'other' } },
    { ...scope, receipt: { request_id: 'other' } },
    scope, { ...scope, receipt: [] },
  ]) {
    const client = new WechatUseBridgeClient({
      expectedAccount: 'self', bearerToken: 'test', fetchImpl: async () => Response.json(response),
    })
    await assert.rejects(client.sendReceipt('r'), /invalid receipt/)
  }
  const client = new WechatUseBridgeClient({
    expectedAccount: 'self', fetchImpl: async () => Response.json({ ...scope, account_id: 'other' }),
  })
  await assert.rejects(client.sendReceipt('r'), TypeError)
  await assert.rejects(client.sendText('peer', 'text', { requestId: 'r' }), AmbiguousSendError)
})

test('distinct shards may reuse the same local message ID in one chat', async () => {
  const a = { event_source: 'first', chat_username: 'c', create_time: 19, local_id: 1 }
  const b = { ...a, event_source: 'second' }
  const batches = [[a], [a, b]]
  const client = new WechatUseBridgeClient({
    fetchImpl: async () => batches.length
      ? new Response('data: ' + JSON.stringify(batches.shift()) + '\n\n')
      : new Response('', { status: 401 }),
  })
  const stream = client.streamMessages({ since: 10, reconnect: true })
  assert.deepEqual((await stream.next()).value, a)
  assert.deepEqual((await stream.next()).value, b)
  await stream.return()
})
