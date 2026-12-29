#!/usr/bin/env node
// 假 wechat-bridge：零依赖，Node.js >= 18。只用于开发和测试，数据全部虚构。
// 接口约定见 contracts/bridge-http.md；/__mock/* 路由只在 mock 里存在。

import http from 'node:http'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import * as fixtures from './fixtures.mjs'

export const DEFAULT_PORT = 18401
const SEND_MODES = new Set(['delivered', 'submitted_unconfirmed', 'status_unknown', 'failed', 'empty', 'malformed', 'drop'])
const LOCAL_TYPE = { text: 1, image: 3, audio: 34, video: 43, emoticon: 47, url: 49, mini_program: 49, recalled: 10000, system: 10000 }
const REQUEST_ID = /^[A-Za-z0-9\-_.:]{1,128}$/

class HttpError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}
const badRequest = message => new HttpError(400, 'bad_request', message)

function chatType(id) {
  const v = String(id || '').toLowerCase()
  if (!v) return 'other'
  if (v.endsWith('@chatroom')) return 'group'
  if (v.startsWith('gh_') || v.startsWith('biz_')) return 'official_account'
  return 'private'
}

function intParam(query, key) {
  if (!query.has(key)) return undefined
  const raw = query.get(key)
  if (!/^-?\d+$/.test(raw)) throw badRequest('invalid integer for ' + key + ': ' + raw)
  return Number(raw)
}
function limitParam(query, fallback) {
  const v = intParam(query, 'limit')
  if (v === undefined) return fallback
  if (v < 0) throw badRequest('invalid integer for limit: ' + v)
  return v
}

export function createMockBridge({
  port = DEFAULT_PORT,
  host = '127.0.0.1',
  shape = 'native',
  bearer = '',
  heartbeatMs = 15000,
  now = () => Math.floor(Date.now() / 1000),
  log = () => {},
} = {}) {
  if (shape !== 'native' && shape !== 'hermes') throw new TypeError('shape must be native or hermes')
  bearer = String(bearer || '').trim()

  const startedAt = Date.now()
  const base = now()
  const contacts = fixtures.contacts.map(c => ({ ...c, display_name: c.remark || c.nick_name || c.username }))
  const contactName = id => contacts.find(c => c.username === id)?.display_name ?? id
  let nextLocalId = 1
  const messages = []
  const streams = new Set()
  const sent = []
  let sendModeOverride = null // { mode, remaining }
  let activation = 'ok'
  let lastSendTs = null
  let lastDeliveredTs = null

  function addMessage(input) {
    const chatId = String(input.chatId || '').trim()
    if (!chatId) throw badRequest('chatId must be non-empty')
    const kind = input.kind || 'text'
    if (!(kind in LOCAL_TYPE) && kind !== 'contact' && kind !== 'location' && kind !== 'unknown') {
      throw badRequest('unsupported kind: ' + kind)
    }
    const fromSelf = input.fromSelf === true
    const localId = nextLocalId++
    const msg = {
      localId,
      serverId: 800000 + localId,
      chatId,
      sender: input.sender || (fromSelf ? fixtures.SELF_WXID : chatType(chatId) === 'group' ? 'wxid_mock_alice' : chatId),
      fromSelf,
      body: String(input.body ?? input.text ?? ''),
      kind,
      // 注入的消息时间严格递增：SSE 的 since 是开区间，同一秒的第二条消息否则会被游标跳过。
      createTime: Number.isInteger(input.createTime) ? input.createTime : Math.max(now(), lastCreateTime() + 1),
      mentionedIds: Array.isArray(input.mentionedIds) ? input.mentionedIds.map(String) : [],
      isMentioned: input.isMentioned === true && !fromSelf,
      media: input.media,
      urlLink: input.urlLink,
      miniProgram: input.miniProgram,
      refer: input.refer,
      recall: input.recall,
    }
    messages.push(msg)
    for (const s of streams) s.push([msg])
    return msg
  }
  function lastCreateTime() {
    return messages.reduce((m, x) => Math.max(m, x.createTime), 0)
  }
  for (const m of fixtures.messages) addMessage({ ...m, createTime: base + m.createTime })

  // native：daemon 原生行，snake_case。
  function nativeRow(m) {
    const row = {
      local_id: m.localId,
      server_id: m.serverId,
      local_type: LOCAL_TYPE[m.kind] ?? 1,
      create_time: m.createTime,
      message_content: m.body,
      sender_wxid: m.sender,
      wxid: m.chatId,
      chat_username: m.chatId,
      sender_is_self: m.fromSelf,
      is_mentioned: m.isMentioned,
      message_kind: m.kind,
    }
    if (!m.fromSelf) row.sender_display_name = contactName(m.sender)
    if (m.mentionedIds.length) row.mentioned_ids = m.mentionedIds
    if (m.media) {
      row.media = {
        aes_key: '', md5: '', cdn_url: m.media.cdnUrl || '', cdn_thumb_url: '',
        length: m.media.length || 0, duration_seconds: m.media.durationSeconds || 0, local_path: '',
      }
    }
    if (m.urlLink) {
      row.display_text = m.urlLink.title
      row.url_link = { title: m.urlLink.title, description: m.urlLink.description, url: m.urlLink.url, thumb_url: m.urlLink.thumbUrl }
    }
    if (m.miniProgram) {
      const p = m.miniProgram
      row.display_text = p.title
      row.mini_program = { title: p.title, description: p.description, app_id: p.appId, username: p.username, page_path: p.pagePath, thumb_url: p.thumbUrl }
    }
    if (m.refer) {
      const r = m.refer
      row.refer = { svr_id: r.svrId, from_user: r.fromUser, chat_user: r.chatUser, display_name: r.displayName, content: r.content }
    }
    if (m.recall) row.recall = { replaced_msg_id: m.recall.replacedMsgId, text: m.recall.text }
    return row
  }

  // hermes：contracts/sse-payload.schema.json 描述的单条消息。
  function hermesMessage(m) {
    const isGroup = chatType(m.chatId) === 'group'
    const hasMedia = ['image', 'audio', 'video'].includes(m.kind)
    const out = {
      messageId: String(m.localId),
      chatId: m.chatId,
      senderId: m.sender,
      senderName: m.fromSelf ? '' : contactName(m.sender),
      chatName: '',
      isGroup,
      body: m.body,
      hasMedia,
      mediaType: hasMedia ? (m.kind === 'audio' ? 'voice' : m.kind) : '',
      mediaUrls: hasMedia && m.media?.cdnUrl ? [m.media.cdnUrl] : [],
      mentionedIds: m.mentionedIds,
      quotedParticipant: m.refer?.fromUser || '',
      botIds: [],
      fromSelf: m.fromSelf,
      messageKind: m.kind,
      timestamp: m.createTime,
      isMentioned: m.isMentioned,
    }
    if (m.urlLink) out.urlLink = { ...m.urlLink }
    if (m.miniProgram) out.miniProgram = { ...m.miniProgram }
    if (m.refer) out.refer = { ...m.refer }
    if (m.recall) out.recall = { ...m.recall }
    if (m.media) {
      out.media = {
        aesKey: '', md5: '', cdnUrl: m.media.cdnUrl || '', cdnThumbUrl: '',
        length: m.media.length || 0, durationSeconds: m.media.durationSeconds || 0, localPath: '',
      }
    }
    return out
  }

  const newestFirst = list => [...list].sort((a, b) => b.createTime - a.createTime || b.localId - a.localId)
  const ssePayload = batch => JSON.stringify(shape === 'native'
    ? { rows: newestFirst(batch).map(nativeRow), meta: { status: 'ok' } }
    : newestFirst(batch).map(hermesMessage))

  function sessions() {
    const byChat = new Map()
    for (const m of messages) {
      const prev = byChat.get(m.chatId)
      if (!prev || m.createTime >= prev.createTime) byChat.set(m.chatId, m)
    }
    return newestFirst([...byChat.values()]).map(m => ({
      username: m.chatId,
      unread_count: fixtures.unread[m.chatId] ?? 0,
      summary: m.body,
      last_timestamp: m.createTime,
      sort_timestamp: m.createTime,
      chat_type: chatType(m.chatId),
      last_msg_type: LOCAL_TYPE[m.kind] ?? 1,
      last_msg_sender: m.sender,
      last_sender_display_name: contactName(m.sender),
      display_name: contactName(m.chatId),
    }))
  }

  function resolveRows(hint, limit) {
    const h = hint.toLowerCase()
    const latest = new Map(sessions().map(s => [s.username, s.last_timestamp]))
    return contacts
      .filter(c => [c.username, c.remark, c.nick_name, c.alias, c.display_name].some(v => v && v.toLowerCase().includes(h)))
      .slice(0, limit)
      .map(c => {
        const ts = latest.get(c.username) ?? null
        return {
          wxid: c.username, display_name: c.display_name, remark: c.remark, nick_name: c.nick_name, alias: c.alias,
          chat_type: chatType(c.username), last_seen_ts: ts, last_seen: ts === null ? null : new Date(ts * 1000).toISOString(),
        }
      })
  }

  function checkBearer(req, path) {
    if (!bearer) return
    if (req.method === 'GET' && path === '/health') return
    const header = req.headers.authorization || ''
    const i = header.indexOf(' ')
    const scheme = i < 0 ? '' : header.slice(0, i)
    const token = Buffer.from(i < 0 ? '' : header.slice(i + 1))
    const expected = Buffer.from(bearer)
    const ok = scheme.toLowerCase() === 'bearer' && token.length === expected.length && timingSafeEqual(token, expected)
    if (!ok) throw new HttpError(401, 'unauthorized', 'missing or invalid bearer token')
  }

  function checkActivation(req, path) {
    if (path.startsWith('/__mock/')) return
    if (req.method === 'GET' && path === '/health') return
    if (req.method === 'POST' && path === '/typing') return
    if (activation === 'missing') throw new HttpError(401, 'missing_activation', 'activation required (mock)')
    if (activation === 'expired') throw new HttpError(401, 'activation_expired', 'activation expired (mock)')
  }

  function health() {
    const receive = { ready: true, state: streams.size ? 'active' : 'inactive' }
    const wechat = { state: 'running', pid: 4242, account_state: 'ready' }
    const uptime = (Date.now() - startedAt) / 1000
    if (shape === 'hermes') {
      return { receive_readiness: receive, status: 'connected', wechat, queueLength: 0, uptime }
    }
    return {
      receive_readiness: receive,
      daemon: { alive: true, version: '0.0.0-mock', pid: 4241, uptime_s: uptime },
      wechat,
      send_readiness: { last_verified_delivery_ts: lastDeliveredTs, last_send_attempt_ts: lastSendTs, last_send_reason: null, wechat_pid: 4242 },
      bridge_version: '0.0.0-mock',
    }
  }

  function validateSend(target, text, imagePath, filePath, mentions, requestId, targetField) {
    if (!String(target ?? '').trim()) throw badRequest(targetField + ' must be non-empty')
    if ((imagePath != null && !String(imagePath).trim()) || (filePath != null && !String(filePath).trim())) {
      throw badRequest('media path must be non-empty')
    }
    if ((text ? 1 : 0) + (imagePath != null ? 1 : 0) + (filePath != null ? 1 : 0) !== 1) {
      throw badRequest('provide exactly one of text, image_path or file_path')
    }
    if ((imagePath != null || filePath != null) && mentions.length) throw badRequest('mentions require text')
    if (requestId != null && !REQUEST_ID.test(String(requestId))) {
      throw badRequest('request_id must contain 1 to 128 ASCII letters, digits or -_.:')
    }
  }

  function checkAccount(expected) {
    if (expected != null && String(expected) !== fixtures.SELF_WXID) throw badRequest('expected_account does not match the current account')
  }

  function pickMode(wxid) {
    if (sendModeOverride) {
      const mode = sendModeOverride.mode
      if (sendModeOverride.remaining !== null && --sendModeOverride.remaining <= 0) sendModeOverride = null
      return mode
    }
    return fixtures.sendOutcomeByWxid[wxid] || 'delivered'
  }

  function sendRecord(mode) {
    switch (mode) {
      case 'delivered': return { submitted: true, submission_state: 'submitted_unconfirmed', delivered_verified: true }
      case 'submitted_unconfirmed': return { submitted: true, submission_state: 'submitted_unconfirmed', delivered_verified: null }
      case 'failed': return { submitted: false, submission_state: 'not_submitted', delivered_verified: false }
      default: return { submitted: null, submission_state: 'unknown', delivered_verified: null }
    }
  }
  const HERMES_ERROR = { submitted_unconfirmed: 'submission_unconfirmed', status_unknown: 'send_outcome_unknown', failed: 'not_submitted' }
  const USER_MESSAGE = {
    submitted_unconfirmed: '已提交，尚未确认送达；保留 request_id，禁止自动重发。',
    status_unknown: '发送结果未确认；保留 request_id，禁止自动重发。',
    failed: '发送未完成；请检查状态，禁止自动重发。',
  }

  // 返回 { kind: 'json', status, body } | { kind: 'raw', status, text } | { kind: 'drop' }
  function handleSend(body) {
    let wxid, text, imagePath, filePath, requestId, mentions, replyTo
    if (shape === 'native') {
      if (typeof body.wxid !== 'string') throw badRequest('invalid JSON body: missing field wxid')
      ;({ wxid } = body)
      text = body.text ?? ''
      imagePath = body.image_path ?? body.imagePath
      filePath = body.file_path ?? body.filePath
      requestId = body.request_id ?? body.requestId
      mentions = Array.isArray(body.mentions) ? body.mentions : []
      validateSend(wxid, text, imagePath, filePath, mentions, requestId, 'wxid')
      checkAccount(body.expected_account ?? body.expectedAccount)
    } else {
      if (typeof body.chatId !== 'string') throw badRequest('invalid JSON body: missing field chatId')
      wxid = body.chatId
      text = body.message ?? ''
      imagePath = body.imagePath ?? body.image_path
      filePath = body.filePath ?? body.file_path
      requestId = body.requestId ?? body.request_id
      mentions = Array.isArray(body.mentions) ? body.mentions : []
      replyTo = body.replyTo
      validateSend(wxid, text, imagePath, filePath, mentions, requestId, 'chatId')
      try {
        checkAccount(body.expectedAccount ?? body.expected_account)
      } catch (err) {
        // hermes：校验通过后、提交前的拒绝用 success:false 结构返回，和真实 bridge 一致
        return { kind: 'json', status: err.status, body: { submitted: null, retryable: false, success: false, error: err.code, message: err.message } }
      }
      if (typeof replyTo === 'string' && replyTo.trim()) {
        return { kind: 'json', status: 501, body: { retryable: false, success: false, error: 'reply_not_supported', message: 'reply-to is not supported' } }
      }
    }
    wxid = wxid.trim()
    requestId = requestId ?? randomUUID()
    const mode = pickMode(wxid)
    sent.push({ wxid, text, imagePath: imagePath ?? null, filePath: filePath ?? null, mentions, requestId, mode, at: Date.now() })
    lastSendTs = now()
    if (mode === 'drop') return { kind: 'drop' }
    if (mode === 'empty') return { kind: 'raw', status: 200, text: '' }
    if (mode === 'malformed') return { kind: 'raw', status: 200, text: '{"status":' }

    if (mode === 'delivered') {
      lastDeliveredTs = lastSendTs
      if (text) addMessage({ chatId: wxid, sender: fixtures.SELF_WXID, fromSelf: true, body: text })
    }
    const rec = sendRecord(mode)
    if (shape === 'hermes') {
      if (mode === 'delivered') {
        return { kind: 'json', status: 200, body: { accountId: fixtures.SELF_WXID, requestId, success: true, messageId: 'mock-' + requestId } }
      }
      return { kind: 'json', status: 200, body: {
        account_id: fixtures.SELF_WXID, submitted: rec.submitted, submission_state: rec.submission_state, retryable: false,
        request_id: requestId, success: false, status: mode, error: HERMES_ERROR[mode], message: USER_MESSAGE[mode],
        diagnostic: { mock: true },
      } }
    }
    const out = {
      account_id: fixtures.SELF_WXID,
      request_id: requestId,
      status: mode,
      wxid,
      recipient_display_name: contactName(wxid),
      submitted: rec.submitted,
      retryable: false,
      submission_state: rec.submission_state,
      delivered_verified: rec.delivered_verified,
    }
    if (mentions.length) out.mention_status = 'mock'
    if (mode !== 'delivered') {
      out.user_facing_zh = USER_MESSAGE[mode]
      out.diagnostic = { mock: true }
    }
    return { kind: 'json', status: 200, body: out }
  }

  function startStream(req, res, since) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'close' })
    res.flushHeaders()
    let cursor = since
    const stream = {
      push(batch) {
        const fresh = batch.filter(m => m.createTime > cursor)
        if (!fresh.length) return
        cursor = Math.max(cursor, ...fresh.map(m => m.createTime))
        res.write('event: messages\ndata: ' + ssePayload(fresh) + '\n\n')
      },
    }
    streams.add(stream)
    const timer = setInterval(() => res.write(': heartbeat\n\n'), heartbeatMs)
    const cleanup = () => { clearInterval(timer); streams.delete(stream) }
    req.on('close', cleanup)
    res.on('close', cleanup)
    // 首批：since 之后的全部历史（与真实 bridge 一样，since=0 会回放全部）。
    stream.push(messages)
  }

  async function readBody(req) {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 4 * 1024 * 1024) throw badRequest('request body too large')
      chunks.push(chunk)
    }
    return Buffer.concat(chunks).toString('utf8')
  }
  async function readJson(req) {
    const raw = await readBody(req)
    try {
      const value = JSON.parse(raw)
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('expected a JSON object')
      return value
    } catch (error) {
      throw badRequest('invalid JSON body: ' + error.message)
    }
  }

  function sendJson(res, status, body) {
    const text = JSON.stringify(body)
    res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), Connection: 'close' })
    res.end(text)
  }

  async function mockRoute(req, res, path) {
    if (req.method === 'POST' && path === '/__mock/inject') {
      const body = await readJson(req)
      const msg = addMessage(body)
      return sendJson(res, 200, { native: nativeRow(msg), hermes: hermesMessage(msg) })
    }
    if (req.method === 'POST' && path === '/__mock/send-mode') {
      const body = await readJson(req)
      if (body.mode === null || body.mode === 'default') { sendModeOverride = null; return sendJson(res, 200, { mode: null }) }
      if (!SEND_MODES.has(body.mode)) throw badRequest('mode must be one of ' + [...SEND_MODES].join(', ') + ', default')
      const count = body.count === undefined ? null : Number(body.count)
      if (count !== null && !(Number.isInteger(count) && count > 0)) throw badRequest('count must be a positive integer')
      sendModeOverride = { mode: body.mode, remaining: count }
      return sendJson(res, 200, { mode: body.mode, count })
    }
    if (req.method === 'POST' && path === '/__mock/activation') {
      const body = await readJson(req)
      if (!['ok', 'missing', 'expired'].includes(body.state)) throw badRequest('state must be ok, missing or expired')
      activation = body.state
      return sendJson(res, 200, { state: activation })
    }
    if (req.method === 'GET' && path === '/__mock/sent') return sendJson(res, 200, { sent })
    throw new HttpError(404, 'not_found', 'route not found')
  }

  async function route(req, res) {
    const url = new URL(req.url, 'http://mock.invalid')
    const path = url.pathname
    const q = url.searchParams
    checkBearer(req, path)
    if (path.startsWith('/__mock/')) return mockRoute(req, res, path)
    if (req.method === 'GET' && path === '/send/receipt') {
      if (!bearer) throw new HttpError(401, 'unauthorized', 'receipt requires configured bearer')
      const id = q.get('request_id')
      const account = q.get('expected_account')
      if ([...q].length !== 2 || !id || !REQUEST_ID.test(id) || !account) throw badRequest('invalid scope')
      checkAccount(account)
      const matches = sent.filter(item => item.requestId === id)
      if (matches.length > 1) throw badRequest('ambiguous request_id')
      const receipt = matches.length ? sendRecord(matches[0].mode) : null
      return sendJson(res, 200, { request_id: id, account_id: account, receipt })
    }
    checkActivation(req, path)

    if (req.method === 'GET') {
      if (path === '/health') return sendJson(res, 200, health())
      if (path === '/image') {
        if (!q.get('chatId')?.trim() || !/^\d+$/.test(q.get('localId')) ||
            !/^\d+$/.test(q.get('serverId')) || !/^[a-f0-9]{32}$/i.test(q.get('md5'))) {
          throw badRequest('expected chatId, localId, serverId and md5')
        }
        res.writeHead(200, { 'Content-Type': 'image/png' })
        return res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'))
      }
      if (path === '/chats') {
        const limit = limitParam(q, 20)
        const types = q.has('types') ? q.get('types').split(',').map(s => s.trim()).filter(Boolean) : null
        const rows = sessions().filter(s => !types || types.includes(s.chat_type)).slice(0, limit)
        return sendJson(res, 200, { rows, meta: { status: 'ok' } })
      }
      if (path === '/unread') return sendJson(res, 200, { rows: sessions().filter(s => s.unread_count > 0), meta: { status: 'ok' } })
      if (path === '/contacts') {
        const limit = limitParam(q, 50)
        const query = (q.get('query') || '').toLowerCase()
        const rows = contacts
          .filter(c => !query || [c.username, c.remark, c.nick_name, c.alias].some(v => v && v.toLowerCase().includes(query)))
          .slice(0, limit)
          .map(c => ({ username: c.username, remark: c.remark, nick_name: c.nick_name, alias: c.alias, display_name: c.display_name }))
        return sendJson(res, 200, { rows, meta: { status: 'ok' } })
      }
      if (path === '/resolve') {
        const hint = q.get('hint') || ''
        if (!hint) throw badRequest('missing query parameter: hint')
        return sendJson(res, 200, { rows: resolveRows(hint, limitParam(q, 10)), meta: { status: 'ok' } })
      }
      if (path === '/messages/stream') return startStream(req, res, intParam(q, 'since') ?? 0)
      if (path.startsWith('/chat/') && path.endsWith('/history')) {
        const wxid = decodeURIComponent(path.slice('/chat/'.length, -'/history'.length).replace(/^\/+|\/+$/g, ''))
        const limit = limitParam(q, 50)
        const since = intParam(q, 'since')
        const until = intParam(q, 'until')
        const list = newestFirst(messages.filter(m => m.chatId === wxid
          && (since === undefined || m.createTime >= since)
          && (until === undefined || m.createTime < until))).slice(0, limit)
        if (shape === 'hermes') return sendJson(res, 200, list.map(hermesMessage))
        const windowed = since !== undefined || until !== undefined
        return sendJson(res, 200, { rows: list.map(nativeRow), meta: { status: windowed ? 'windowed' : 'ok' } })
      }
      if (path.startsWith('/chat/')) {
        const wxid = decodeURIComponent(path.slice('/chat/'.length).replace(/^\/+|\/+$/g, ''))
        if (shape === 'hermes') {
          return sendJson(res, 200, { name: contactName(wxid), isGroup: chatType(wxid) === 'group', participants: [] })
        }
        const row = resolveRows(wxid, 10).find(r => r.wxid === wxid)
        if (!row) throw new HttpError(404, 'not_found', 'chat not found: ' + wxid)
        return sendJson(res, 200, row)
      }
    }
    if (req.method === 'POST' && path === '/send') {
      const result = handleSend(await readJson(req))
      if (result.kind === 'drop') { req.socket.destroy(); return }
      if (result.kind === 'raw') {
        res.writeHead(result.status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(result.text), Connection: 'close' })
        return res.end(result.text)
      }
      return sendJson(res, result.status, result.body)
    }
    if (req.method === 'POST' && path === '/typing' && shape === 'hermes') {
      const body = await readJson(req)
      if (!String(body.chatId || '').trim()) throw badRequest('chatId must be non-empty')
      return sendJson(res, 501, { retryable: false, success: false, error: 'not_supported', message: 'typing indicator is not available' })
    }
    throw new HttpError(404, 'not_found', 'route not found')
  }

  const server = http.createServer((req, res) => {
    log(req.method + ' ' + req.url)
    route(req, res).catch(error => {
      if (res.headersSent) { res.destroy(); return }
      const status = error instanceof HttpError ? error.status : 500
      const code = error instanceof HttpError ? error.code : 'internal_error'
      sendJson(res, status, { error: code, message: error.message })
    })
  })

  return {
    server,
    shape,
    inject: input => addMessage(input),
    setSendMode: (mode, count) => { sendModeOverride = mode ? { mode, remaining: count ?? null } : null },
    sent,
    nativeRow,
    hermesMessage,
    get url() {
      const addr = server.address()
      return addr && typeof addr === 'object' ? 'http://' + (host.includes(':') ? '[' + host + ']' : host) + ':' + addr.port : null
    },
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, host, () => { server.off('error', reject); resolve(this) })
      })
    },
    close() {
      return new Promise(resolve => {
        server.closeAllConnections?.()
        server.close(() => resolve())
      })
    },
  }
}

function parseArgs(argv, env) {
  const opts = {
    port: Number(env.MOCK_BRIDGE_PORT || DEFAULT_PORT),
    host: env.MOCK_BRIDGE_HOST || '127.0.0.1',
    shape: env.WECHAT_BRIDGE_SHAPE || 'native',
    bearer: env.WECHAT_BRIDGE_BEARER || '',
    heartbeatMs: 15000,
    script: null,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const next = () => {
      const v = argv[++i]
      if (v === undefined) throw new Error(arg + ' needs a value')
      return v
    }
    if (arg === '--port') opts.port = Number(next())
    else if (arg === '--host') opts.host = next()
    else if (arg === '--shape') opts.shape = next()
    else if (arg === '--heartbeat-ms') opts.heartbeatMs = Number(next())
    else if (arg === '--script') opts.script = next()
    else if (arg === '--help' || arg === '-h') opts.help = true
    else throw new Error('unknown argument: ' + arg)
  }
  if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) throw new Error('invalid port')
  return opts
}

const USAGE = 'usage: node tools/mock-bridge/server.mjs [--port 18401] [--host 127.0.0.1] [--shape native|hermes] [--script messages.json] [--heartbeat-ms 15000]\n' +
  'env: MOCK_BRIDGE_PORT, MOCK_BRIDGE_HOST, WECHAT_BRIDGE_SHAPE, WECHAT_BRIDGE_BEARER'

async function main() {
  const opts = parseArgs(process.argv.slice(2), process.env)
  if (opts.help) { console.log(USAGE); return }
  const bridge = createMockBridge({ ...opts, log: line => console.log('[mock-bridge] ' + line) })
  await bridge.listen()
  console.log('[mock-bridge] listening on ' + bridge.url + ' shape=' + bridge.shape + (opts.bearer ? ' bearer=on' : ''))
  if (opts.script) {
    // 脚本：[{ "delayMs": 1000, "chatId": "wxid_mock_alice", "body": "hi" }, ...]，delayMs 从启动起算。
    const steps = JSON.parse(await readFile(opts.script, 'utf8'))
    if (!Array.isArray(steps)) throw new Error('--script must be a JSON array')
    for (const { delayMs = 0, ...message } of steps) {
      setTimeout(() => {
        try { bridge.inject(message) } catch (error) { console.error('[mock-bridge] script step failed: ' + error.message) }
      }, delayMs).unref?.()
    }
  }
  const stop = () => bridge.close().then(() => process.exit(0))
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

function isMain() {
  if (!process.argv[1]) return false
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
  } catch {
    return false
  }
}

if (isMain()) {
  main().catch(error => { console.error('[mock-bridge] ' + error.message); console.error(USAGE); process.exit(1) })
}
