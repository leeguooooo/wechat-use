import { setTimeout as delay } from 'node:timers/promises'

const DEFAULT_BASE_URL = 'http://127.0.0.1:18400'

export class WechatUseBridgeError extends Error {
  constructor(message, options = {}) {
    super(message, options)
    this.name = 'WechatUseBridgeError'
  }
}

export class BridgeHttpError extends WechatUseBridgeError {
  constructor(status, body = '') {
    super(`wechat-use bridge returned HTTP ${status}${body ? `: ${body}` : ''}`)
    this.name = 'BridgeHttpError'
    this.status = status
    this.body = body
  }
}

/**
 * A send error whose delivery outcome is unknown.
 *
 * Callers MUST NOT automatically retry this error: the bridge may have handed
 * the message to WeChat before the connection failed or the response was lost.
 */
export class AmbiguousSendError extends WechatUseBridgeError {
  constructor(message, options = {}) {
    super(message, options)
    this.name = 'AmbiguousSendError'
    this.ambiguous = true
  }
}

function validateAccount(account) {
  if (typeof account !== 'string' || !account || /[\s\p{Cc}]/u.test(account)) {
    throw new TypeError('invalid expectedAccount')
  }
}

function validateRequestId(id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(id)) {
    throw new TypeError('invalid requestId')
  }
}

function normalizeBaseUrl(value) {
  const raw = String(value || DEFAULT_BASE_URL).trim().replace(/\/+$/, '')
  const url = new URL(raw)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new TypeError('baseUrl must use http: or https:')
  }
  return url.toString().replace(/\/$/, '')
}

function parseJson(text) {
  if (!text) return null
  return JSON.parse(text)
}

async function readResponseText(response) {
  try {
    return await response.text()
  } catch {
    return ''
  }
}

async function* decodeSse(body) {
  if (!body) throw new WechatUseBridgeError('bridge SSE response has no body')

  const decoder = new TextDecoder()
  let buffer = ''

  const emit = function* (block) {
    const data = []
    for (const line of block.split('\n')) {
      if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
    }
    if (/^event: *error *$/m.test(block)) throw new WechatUseBridgeError(data.join('\n') || 'bridge stream error')
    if (!data.length) return
    const raw = data.join('\n')
    if (!raw || raw === '[DONE]') return
    yield parseJson(raw)
  }

  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true })
    buffer = buffer.replace(/\r\n/g, '\n')
    let boundary
    while ((boundary = buffer.indexOf('\n\n')) !== -1) {
      const block = buffer.slice(0, boundary)
      buffer = buffer.slice(boundary + 2)
      yield* emit(block)
    }
  }

  buffer += decoder.decode()
  buffer = buffer.replace(/\r\n/g, '\n').trim()
  if (buffer) yield* emit(buffer)
}

/**
 * Minimal Node.js client for the public wechat-bridge HTTP/SSE surface.
 *
 * The client intentionally does not implement automatic send retries. Native
 * outbound delivery is not safely replayable when a response is lost.
 */
export class WechatUseBridgeClient {
  constructor({
    baseUrl = DEFAULT_BASE_URL,
    bearerToken,
    expectedAccount,
    fetchImpl = globalThis.fetch,
  } = {}) {
    if (typeof fetchImpl !== 'function') {
      throw new TypeError('fetchImpl must be a function (Node.js 18+ has global fetch)')
    }
    this.baseUrl = normalizeBaseUrl(baseUrl)
    this.bearerToken = bearerToken ? String(bearerToken) : ''
    if (expectedAccount !== undefined) validateAccount(expectedAccount)
    Object.defineProperty(this, 'expectedAccount', { value: expectedAccount })
    this.fetchImpl = fetchImpl
  }

  _headers(extra = {}) {
    const headers = { ...extra }
    if (this.bearerToken) headers.Authorization = `Bearer ${this.bearerToken}`
    return headers
  }

  async _read(path, params, signal) {
    const url = new URL(this.baseUrl + path)
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) url.searchParams.set(key, String(value))
    }
    const res = await this.fetchImpl(url, { redirect: path === '/send/receipt' ? 'error' : 'follow', headers: this._headers({ Accept: 'application/json' }), signal })
    if (!res.ok) throw new BridgeHttpError(res.status, (await readResponseText(res)).slice(0, 1024))
    return res.json()
  }

  listChats({ limit, types, signal } = {}) {
    return this._read('/chats', { limit, types }, signal)
  }

  listUnread({ signal } = {}) {
    return this._read('/unread', {}, signal)
  }

  listContacts({ query, limit, signal } = {}) {
    return this._read('/contacts', { query, limit }, signal)
  }

  resolve(hint, { limit, signal } = {}) {
    if (hint && typeof hint === 'object') ({ hint, limit, signal } = hint)
    return this._read('/resolve', { hint, limit }, signal)
  }

  history(wxid, { since, until, limit, signal } = {}) {
    if (!wxid || typeof wxid !== 'string') throw new TypeError('wxid is required')
    return this._read('/chat/' + encodeURIComponent(wxid) + '/history', { since, until, limit }, signal)
  }

  _account(account = this.expectedAccount) {
    validateAccount(account)
    if (this.expectedAccount !== undefined && account !== this.expectedAccount) {
      throw new TypeError('expectedAccount differs from bound account')
    }
    return account
  }

  async sendReceipt(requestId, { expectedAccount, signal } = {}) {
    validateRequestId(requestId)
    const account = this._account(expectedAccount)
    if (!this.bearerToken) throw new TypeError('receipt lookup requires bearerToken')
    const result = await this._read('/send/receipt', {
      request_id: requestId, expected_account: account,
    }, signal)
    const receipt = result?.receipt
    if (result?.account_id !== account || result?.request_id !== requestId ||
        (receipt !== null && (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) ||
          ('account_id' in receipt && receipt.account_id !== account) ||
          ('request_id' in receipt && receipt.request_id !== requestId)))) {
      throw new WechatUseBridgeError('invalid receipt or scope mismatch')
    }
    return result
  }

  /**
   * Send one text message through POST /send.
   *
   * Network/abort failures and undecodable successful responses are surfaced as
   * AmbiguousSendError so an agent cannot accidentally duplicate a real send.
   */
  async sendText(wxid, text, { mention, mentions, requestId, expectedAccount = this.expectedAccount, signal } = {}) {
    const target = String(wxid || '').trim()
    if (!target) throw new TypeError('wxid is required')
    if (typeof text !== 'string' || !text.length) throw new TypeError('text is required')

    const payload = { wxid: target, text }
    if (expectedAccount !== undefined) payload.expected_account = this._account(expectedAccount)
    if (requestId !== undefined) {
      validateRequestId(requestId)
      payload.request_id = requestId
    }
    if (mention !== undefined) {
      if (mentions !== undefined) throw new TypeError('supply only mentions')
      mentions = typeof mention === 'string' ? [mention] : mention
    }
    if (mentions !== undefined) {
      if (!Array.isArray(mentions) || mentions.some(id => typeof id !== 'string' || !id.trim())) {
        throw new TypeError('mentions must be a string array')
      }
      payload.mentions = mentions
    }

    let response
    try {
      response = await this.fetchImpl(`${this.baseUrl}/send`, {
        method: 'POST',
        redirect: 'manual',
        headers: this._headers({
          Accept: 'application/json',
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify(payload),
        signal,
      })
    } catch (cause) {
      throw new AmbiguousSendError(
        'wechat-use send outcome is unknown; do not automatically retry',
        { cause },
      )
    }

    if (!response.ok) {
      const raw = await readResponseText(response)
      throw new BridgeHttpError(response.status, raw.slice(0, 1024))
    }

    try {
      // A lost or empty success body does not establish the send outcome.
      // Keep body-read failures inside the same ambiguity boundary as JSON errors.
      const result = JSON.parse(await response.text())
      if (!result || typeof result !== 'object' || Array.isArray(result)) {
        throw new TypeError('expected a send result')
      }
      if ((expectedAccount !== undefined && result.account_id !== expectedAccount) ||
          (requestId !== undefined && result.request_id !== requestId)) {
        throw new TypeError('send response scope mismatch')
      }
      return result
    } catch (cause) {
      throw new AmbiguousSendError(
        'wechat-use accepted the send request but its response could not be decoded; do not automatically retry',
        { cause },
      )
    }
  }

  /**
   * Stream JSON messages from GET /messages/stream.
   *
   * `since` defaults to the current epoch second instead of zero, preventing an
   * agent from accidentally backfilling the entire message history. Self echoes
   * are filtered by default to prevent reply loops.
   */
  async *streamMessages({
    since = Math.floor(Date.now() / 1000),
    includeSelf = false,
    reconnect = false,
    signal,
  } = {}) {
    if (!Number.isFinite(since) || since < 0) throw new TypeError('since must be a non-negative epoch value')

    const url = new URL(this.baseUrl + '/messages/stream')
    let cursor = Math.floor(since)
    let boundary = null
    let wait = 250
    do {
      signal?.throwIfAborted()
      // The bridge excludes the requested second. Keep the previous set
      // alive for this connection: newest-first batches advance cursor before
      // the replayed rows at the end of the batch are encountered.
      const replayTime = cursor
      const replay = boundary
      url.searchParams.set('since', String(replay ? cursor - 1 : cursor))
      try {
        const response = await this.fetchImpl(url, {
          headers: this._headers({ Accept: 'text/event-stream' }), signal,
        })
        if (!response.ok) throw new BridgeHttpError(response.status, (await readResponseText(response)).slice(0, 1024))
        for await (const event of decodeSse(response.body)) {
          const messages = Array.isArray(event) ? event : Array.isArray(event?.rows) ? event.rows : [event]
          for (const message of messages) {
            const time = message?.create_time ?? message?.timestamp
            const key = reconnect ? streamMessageKey(message) : null
            if (time === replayTime && replay?.has(key)) continue
            if (Number.isSafeInteger(time) && time > cursor) {
              boundary = reconnect ? new Set() : null
              cursor = time
              wait = 250
            }
            if (time === cursor && boundary) {
              // Without a stable identity, overlapping could repeat a bot action.
              if (key === null) boundary = null
              else {
                boundary.add(key)
                if (boundary.size >= 500) boundary = null
              }
            }
            if (includeSelf || !isSelfMessage(message)) yield message
          }
        }
      } catch (error) {
        if (!reconnect || signal?.aborted || error instanceof WechatUseBridgeError ||
            error instanceof SyntaxError || error.name === 'AbortError') throw error
      }
      if (!reconnect) return
      await delay(wait, undefined, { signal })
      wait = Math.min(wait * 2, 10000)
    } while (true)
  }
}

function isSelfMessage(message) {
  return message?.fromSelf === true || message?.sender_is_self === true
}

function streamMessageKey(message) {
  const chat = message?.event_source || message?.chat_username || message?.wxid || message?.chatId
  if (typeof chat !== 'string' || !chat) return null
  for (const field of ['local_id', 'messageId', 'server_id']) {
    const id = message[field]
    if ((Number.isSafeInteger(id) && id > 0) ||
        (typeof id === 'string' && id.trim() && id !== '0')) {
      return JSON.stringify([chat, field, String(id)])
    }
  }
  return null
}
