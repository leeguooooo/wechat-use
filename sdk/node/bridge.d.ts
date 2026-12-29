export interface WechatUseBridgeClientOptions {
  baseUrl?: string
  bearerToken?: string
  /** Binds sends and receipt reads only. */
  expectedAccount?: string
  fetchImpl?: typeof fetch
}

export interface SendTextOptions {
  requestId?: string
  expectedAccount?: string
  mentions?: string[]
  /** @deprecated Converted to mentions. */
  mention?: string | string[]
  signal?: AbortSignal
}

export interface StreamMessagesOptions {
  /** Epoch seconds. Defaults to the current time rather than zero. */
  since?: number
  /** Include messages emitted by the current account. Defaults to false. */
  includeSelf?: boolean
  /** Resume after transport loss or EOF, deduplicating identifiable rows in the last second. */
  reconnect?: boolean
  signal?: AbortSignal
}

export class WechatUseBridgeError extends Error {}

export class BridgeHttpError extends WechatUseBridgeError {
  status: number
  body: string
}

export class AmbiguousSendError extends WechatUseBridgeError {
  readonly ambiguous: true
}

type Page = { limit?: number; signal?: AbortSignal }
type ChatType = 'private' | 'group' | 'official_account' | 'folded' | 'other'
export type Rows<T> = { rows: T[]; meta: { status: string } }
export interface Chat {
  username: string
  display_name: string | null
  chat_type: ChatType | null
  unread_count: number | null
  summary: string | null
  last_timestamp: number | null
  sort_timestamp: number | null
  last_msg_type: number | null
}
export interface Contact {
  username: string
  display_name: string
  remark: string | null
  nick_name: string | null
  alias: string | null
}
export type Candidate = Omit<Contact, 'username'> & { wxid: string; chat_type: ChatType; last_seen_ts: number | null }
export interface NativeMessage {
  local_id: number
  server_id: number | string | null
  create_time: number
  wxid: string
  chat_username: string
  sender_wxid: string | null
  sender_is_self: boolean
  message_content: string | null
  message_kind: string
  is_mentioned: boolean
}
export class WechatUseBridgeClient {
  listChats(options?: Page & { types?: ChatType[] | string }): Promise<Rows<Chat>>
  listUnread(options?: { signal?: AbortSignal }): Promise<Rows<Chat>>
  listContacts(options?: Page & { query?: string }): Promise<Rows<Contact>>
  resolve(hint: string, options?: Page): Promise<Rows<Candidate>>
  resolve(options: Page & { hint: string }): Promise<Rows<Candidate>>
  history(wxid: string, options?: Page & { since?: number; until?: number }): Promise<Rows<NativeMessage>>
  constructor(options?: WechatUseBridgeClientOptions)
  readonly baseUrl: string
  readonly bearerToken: string
  readonly expectedAccount?: string
  sendReceipt(requestId: string, options?: { expectedAccount?: string; signal?: AbortSignal }): Promise<{
    request_id: string
    account_id: string
    receipt: Record<string, unknown> | null
  }>
  sendText(wxid: string, text: string, options?: SendTextOptions): Promise<unknown>
  streamMessages(options?: StreamMessagesOptions): AsyncGenerator<any, void, unknown>
}
