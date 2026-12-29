# wechat-bridge HTTP 接口约定

`wechat-bridge` 默认监听 `127.0.0.1:18400`，只接受本机连接，端口可用 `--port` 改。它有两种输出形式（shape）：

- **native**（默认）：字段是 snake_case，读取类路由返回 `{ rows, meta }`。`sdk/node/bridge.mjs` 的 `WechatUseBridgeClient` 按这种形式解析。
- **hermes**（`--shape hermes` 或环境变量 `WECHAT_BRIDGE_SHAPE=hermes`）：消息改成 camelCase，跟 Hermes WhatsApp-bridge 的格式对齐，见文末。

[`sse-payload.schema.json`](sse-payload.schema.json) 描述的是 **hermes** 形式下的一条消息，不是 native 的消息行，也不是整个 SSE `data`。

本文只写下面列出的路由。没列出的字段可能随版本变化，不要依赖。本地开发可以用 [`tools/mock-bridge`](../tools/mock-bridge/README.md)，它按本文实现，数据是虚构的。

## 通用约定

### 鉴权

设置了环境变量 `WECHAT_BRIDGE_BEARER` 时，除 `GET /health` 外的请求都要带：

```
Authorization: Bearer <WECHAT_BRIDGE_BEARER 的值>
```

`Bearer` 大小写不敏感，token 逐字节比较。没设置时不检查。

### 错误响应

出错时返回 JSON：

```json
{ "error": "bad_request", "message": "wxid must be non-empty" }
```

`error` 是给程序判断用的代码，`message` 给人看，措辞可能变化。

| HTTP | error | 含义 |
|---|---|---|
| 400 | `bad_request` | 参数缺失或格式不对、请求体不是合法 JSON、请求体超过 4 MiB |
| 401 | `unauthorized` | bearer token 缺失或不对；激活码无效 |
| 401 | `missing_activation` | 未激活 |
| 401 | `activation_expired` | 激活已过期（[capabilities.md](../docs/capabilities.md) 写的是 402，当前实现返回 401，客户端两个都按激活问题处理） |
| 403 | `needs_permissions` | 发送前还没完成本机权限授权 |
| 404 | `not_found` | 路由不存在，或 `/chat/{wxid}` 找不到该会话 |
| 409 | 多种 | `/send`：后台在提交前拒绝了这次发送 |
| 501 | `send_capability_unavailable` 等 | 当前环境不支持这种发送 |
| 503 | `daemon_unreachable`、`managed_wechat_missing`、`profile_api_unreachable`、`auth_check_failed` 等 | 后台不可用或激活校验失败 |
| 503 | `send_outcome_unknown` | `/send`：请求已交给后台，但拿不到结果。不能当作没发出 |

除 `GET /health` 外，路由都要求有效激活。

### 通用参数

- `limit`：非负整数。省略时由后台决定默认值。非整数返回 400。
- `since` / `until`：Unix 时间戳（秒）。非整数返回 400。
- 消息时间字段 `create_time`（native）和 `timestamp`（hermes）都是 Unix 秒。

## GET /health

不需要 bearer。只看 HTTP 200 不够，要看字段：

```json
{
  "receive_readiness": { "ready": true, "state": "active" },
  "daemon": { "alive": true, "version": "1.19.44", "pid": 4241, "uptime_s": 12.5 },
  "wechat": { "state": "running", "pid": 4242, "account_state": "ready" },
  "send_readiness": { "last_verified_delivery_ts": null, "last_send_attempt_ts": null, "last_send_reason": null, "wechat_pid": 4242 },
  "bridge_version": "1.19.44"
}
```

- `wechat.state`：`running` / `stopped` / `busy` / `not_running` / `unknown`。
- `wechat.account_state`：`ready` / `not_ready` / `mismatch` / `unknown`。响应里不含账号 ID。
- `receive_readiness.state` 为 `inactive` 表示当前没有消息订阅，不代表故障。
- `send_readiness` 只用于展示和排障，字段可能增减。
- 后台连不上时，native 形式返回 503 错误响应。

## GET /chats

最近会话。参数：`limit`；`types`，逗号分隔，取值 `private`、`group`、`official_account`、`folded`、`other`。

```json
{
  "rows": [
    {
      "username": "mock_team@chatroom",
      "display_name": "Mock 测试群",
      "chat_type": "group",
      "unread_count": 2,
      "summary": "同意楼上",
      "last_timestamp": 1796870000,
      "sort_timestamp": 1796870000,
      "last_msg_type": 1,
      "last_msg_sender": "wxid_mock_alice",
      "last_sender_display_name": "Alice（测试）"
    }
  ],
  "meta": { "status": "ok" }
}
```

`username` 就是会话 ID（下文的 `wxid`），群聊以 `@chatroom` 结尾。除 `username` 外的字段都可能是 `null`。

`meta.status`：`ok` 表示正常，`windowed` 表示调用方给了时间窗口、结果只是局部。以 `possibly_stale` 开头的值表示结果可能不完整。`meta` 里的其它字段不要依赖。

## GET /unread

有未读的会话，行格式同 `/chats`，没有参数。

## GET /contacts

参数：`query`（可选，模糊匹配）、`limit`。

```json
{ "rows": [ { "username": "wxid_mock_alice", "remark": "Alice（测试）", "nick_name": "Alice", "alias": "mock_alice", "display_name": "Alice（测试）" } ] }
```

`display_name` 取 备注 > 昵称 > `username`。

## GET /resolve

把名字、备注之类的提示解析成候选会话。参数：`hint`（必填，缺了返回 400）、`limit`。

```json
{ "rows": [ { "wxid": "wxid_mock_bob", "display_name": "Bob", "remark": null, "nick_name": "Bob", "alias": null, "chat_type": "private", "last_seen_ts": 1796869000, "last_seen": "..." } ] }
```

## GET /chat/{wxid}

返回 `/resolve` 里 `wxid` 完全相等的那一行（不带 `rows` 包装），找不到返回 404。`{wxid}` 需要 URL 编码（群 ID 里的 `@` 编码成 `%40`）。

## GET /chat/{wxid}/history

某个会话的消息。参数：`since`（含）、`until`（不含）、`limit`。返回 `{ rows, meta }`，`rows` 按时间从新到旧，给了 `since` 或 `until` 时 `meta.status` 为 `windowed`。

### 消息行（native）

```json
{
  "local_id": 13,
  "server_id": 800013,
  "local_type": 1,
  "create_time": 1796870000,
  "message_content": "早上好",
  "sender_wxid": "wxid_mock_alice",
  "wxid": "wxid_mock_alice",
  "chat_username": "wxid_mock_alice",
  "sender_is_self": false,
  "is_mentioned": false,
  "message_kind": "text",
  "sender_display_name": "Alice（测试）"
}
```

| 字段 | 说明 |
|---|---|
| `local_id` | 本机消息 ID |
| `create_time` | Unix 秒 |
| `message_content` | 正文。链接、小程序等类型可能是原始 XML，展示时优先用 `display_text` |
| `sender_wxid` | 发送者。拿不到时为 `null` |
| `wxid` / `chat_username` | 所在会话 ID。流式消息靠它区分会话；极少数无法反查的会话没有 `wxid` |
| `sender_is_self` | 是否当前账号发出。可能缺失，缺失时不要自行推断 |
| `is_mentioned` | 群消息里是否 @ 了当前账号 |
| `mentioned_ids` | 被 @ 的 ID 列表，可能缺失 |
| `message_kind` | `text`、`image`、`audio`、`video`、`file`、`url`、`mini_program`、`recalled`、`system` 等 |
| `display_text` | 整理过的展示文本，可能缺失 |
| `sender_display_name` | 发送者显示名，可能缺失 |
| `media` / `url_link` / `mini_program` / `refer` / `recall` | 结构化附加信息，按类型出现，字段名是 hermes 对应字段的 snake_case |

行里还会有本文没列出的字段，不要依赖它们。

## GET /messages/stream（SSE）

参数：`since`，Unix 秒，**不含**这一秒。省略时为 0，会回放全部历史（可能上 MB），长连接场景一定要传。SDK 的 `streamMessages()` 默认用当前时间。

响应 `Content-Type: text/event-stream`。事件：

```
event: messages
data: {"rows":[{...消息行...}],"meta":{...}}

: heartbeat

event: error
data: {"error":"daemon_unreachable","message":"..."}
```

- `messages`：一批新消息，格式和 history 的 `{ rows, meta }` 相同，`rows` 从新到旧。bridge 大约每秒查一次，每次最多 500 条。支持同秒补收的 Bridge 在下一轮重查最新一秒，用 `event_source` 和 `local_id` 过滤已发过的行。连续两轮没有新行、单批已满或缺少稳定标识时结束补收。旧版 Bridge 直接跳过最新一秒。
- `: heartbeat`：注释帧，约 15 秒没有消息时发一次，客户端忽略即可。
- `error`：遇到不能恢复的错误时发一次，然后关闭连接。临时错误 bridge 会重试一段时间，期间不断开。Node 和 Python SDK 默认不重连。开启 `reconnect: true`（Python 为 `reconnect=True`）后，网络中断或正常断流时，SDK 用已收到的最大时间戳减一秒作为 `since`，按会话和消息 ID 去掉已收到的消息，补收同一秒晚到的消息。如果该秒累计 500 条或有消息缺少可靠标识，则直接用最大时间戳重连，可能漏掉同秒晚到的消息。首次连接仍按传入的 `since` 查询。去重记录只在本次订阅内有效，无法补回超出服务端单批上限的消息。
- 流里包含当前账号自己发的消息（含刚通过 `/send` 发出的回显）。用 `sender_is_self` 过滤，SDK 默认已过滤。
- 环境变量 `WECHAT_BRIDGE_GROUP_MENTION_ONLY=1` 只对 hermes 形式生效，见下文。

## GET /image

按 [公开取图约定](../SKILL.md) 传入 chatId、localId、serverId、md5。两个 ID 使用十进制字符串。鉴权与其它读取路由相同。成功返回图片字节。Mock 对缺失或格式错误的引用返回 400，鉴权失败返回 401，成功只返回固定 PNG。真实服务的其它错误码待确认。

## GET /send/receipt

发送前保存原账号和唯一请求 ID。遇到响应丢失、超时或未确认时，用这两个值向原 Bridge 查回执。此接口要求 Bridge 配置 Bearer 鉴权，且后端支持回执查询。

```http
GET /send/receipt?request_id=job-17&expected_account=wxid_mock_self HTTP/1.1
Authorization: Bearer <token>
```

响应示例

```json
{
  "request_id": "job-17",
  "account_id": "wxid_mock_self",
  "receipt": null
}
```

`null` 表示没有查到。只有原账号和请求 ID 匹配且回执明确确认送达时，才能认定送达。未查到、服务不支持、请求失败或回执不匹配时保留原请求，禁止自动重发。

Node 示例

```js
const client = new WechatUseBridgeClient({ bearerToken, expectedAccount: 'wxid_mock_self' })
const result = await client.sendReceipt('job-17')
```

Python 示例

```python
client = WechatUseBridgeClient(bearer_token=token, expected_account="wxid_mock_self")
result = client.send_receipt("job-17")
```

构造时绑定的账号只约束发送和查回执。也可以按次传入 `expectedAccount` 或 `expected_account`，与绑定账号冲突时 SDK 会拒绝。消息流、联系人和历史查询仍读取所连接 Bridge 的当前账号，多账号读取请分开连接。

## POST /send

请求体（JSON）：

| 字段 | 说明 |
|---|---|
| `wxid` | 必填，接收方会话 ID |
| `text` | 文本内容 |
| `image_path` / `file_path` | 本机文件路径，发图片或文件。`text`、`image_path`、`file_path` 必须恰好给一个 |
| `mentions` | 可选，字符串数组，要 @ 的群成员 ID，只能配合 `text` |
| `request_id` | 可选，1–128 个字母、数字或 `-_.:`。省略时 bridge 生成一个 UUID |
| `expected_account` | 可选，期望的当前账号 ID，不一致时返回 400，不发送 |

SDK 0.2.1 起可在调用前自行生成并保存唯一 ID。Node 传入选项 `{ requestId }`，Python 传入关键字参数 `request_id`。即使连接断开，也可用已保存的 ID 核对回执。不要据此自动重发。

SDK 0.2.0 起使用 mentions 字符串数组，兼容旧选项 mention。

提交流程走完时（不管结果是送达、未确认还是失败），HTTP 状态是 200，结果看 `status`。提交前被拒返回 4xx；后台故障返回 5xx，其中 503 `send_outcome_unknown` 表示可能已经提交，不能当作没发出，见下文错误码一节：

```json
{
  "account_id": "wxid_mock_self",
  "request_id": "6f1c…",
  "status": "status_unknown",
  "wxid": "wxid_mock_alice",
  "recipient_display_name": "Alice（测试）",
  "submitted": null,
  "submission_state": "unknown",
  "delivered_verified": null,
  "retryable": false,
  "user_facing_zh": "发送结果未确认；保留 request_id，禁止自动重发。",
  "diagnostic": { }
}
```

- `retryable` 永远是 `false`。
- `submission_state`：`submitted_unconfirmed` / `unknown` / `not_submitted`，可能缺失。
- `mention_status`、`reason`、`user_facing_zh`、`remediation_command`、`remediation_url` 按情况出现。
- `diagnostic` 只在非 `delivered` 时出现，是给维护者排障的不透明对象，原样附在 issue 里即可（先检查里面有没有你不想公开的信息）。

### status 和 SDK 行为

| 情况 | HTTP | `sendText` 的结果 | 调用方怎么做 |
|---|---|---|---|
| `delivered` | 200 | 正常返回 | 已确认送达 |
| `submitted_unconfirmed` | 200 | 正常返回 | 已提交，未确认送达。保留 `request_id`，不要换 ID 重发 |
| `status_unknown` | 200 | 正常返回 | 结果未知。同上，不要重发 |
| `failed` | 200 | 正常返回 | 没有完成。也不要自动重发，先查状态 |
| 参数、鉴权、激活、权限错误，或 409 | 4xx | 抛 `BridgeHttpError` | 请求在提交前被拒，修正后可以重新发 |
| 后台错误，含 `send_outcome_unknown` | 5xx | 抛 `BridgeHttpError` | 不能断定没有发出，按 `status_unknown` 处理，不要重发 |
| 网络中断、超时、空响应体、响应体不是 JSON | — | 抛 `AmbiguousSendError` | 结果未知，不要自动重试 |

也就是说，`AmbiguousSendError` 只覆盖“拿不到响应”的情况。拿到了 200 响应时，SDK 不会因为 `status` 是 `status_unknown` 或 `submitted_unconfirmed` 而抛错，调用方必须自己检查 `status === 'delivered'`。

核对一条未确认的发送，用原 `request_id` 和原账号运行 `wechat-use send-receipt`（见 [SKILL.md](../SKILL.md)），不要换 ID 重发。

## hermes 形式的差异

用 `--shape hermes` 启动时：

- **SSE**：事件名同样是 `messages`，但 `data` 是消息**数组**，每个元素符合 [`sse-payload.schema.json`](sse-payload.schema.json)：`messageId`、`chatId`、`senderId`、`body`、`fromSelf`、`isMentioned`、`messageKind`、`timestamp` 等。`chatName` 目前总是空字符串。用 `fromSelf` 过滤自己发的消息，不要只比较 `senderId`。设置 `WECHAT_BRIDGE_GROUP_MENTION_ONLY=1` 时，没有 @ 当前账号的群消息不会推送。
- **`GET /chat/{wxid}/history`**：直接返回消息数组，元素格式同 SSE。
- **`GET /chat/{wxid}`**：返回 `{ "name": "...", "isGroup": true, "participants": [] }`，`participants` 目前总是空。
- **`POST /send`**：请求体 `{ "chatId": "...", "message": "...", "mentions": [], "requestId": "..." }`，也接受 `imagePath` / `filePath`。带非空 `replyTo` 返回 501 `reply_not_supported`。送达时返回 `{ "success": true, "messageId": "...", "requestId": "...", "accountId": "..." }`；其它结果返回 HTTP 200 加 `{ "success": false, "status": "status_unknown", "error": "send_outcome_unknown", "message": "...", "submitted": null, "submission_state": "unknown", "retryable": false, "request_id": "..." }`。失败响应的字段是 snake_case。`error` 和 `status` 的对应：`submitted_unconfirmed` → `submission_unconfirmed`，`status_unknown` → `send_outcome_unknown`，`failed` → `not_submitted`（旧结果可能是别的代码）。参数校验失败用通用错误格式；校验通过后、提交前失败（账号不符、能力不支持、后台不可用等），用对应的 4xx/5xx 加同样的 `success: false` 结构返回。
- **`POST /typing`**：只在 hermes 形式下存在，总是返回 501 `not_supported`，不需要激活。
- **`GET /health`**：返回 `{ "status": "connected" | "disconnected", "wechat": {...}, "queueLength": 0, "uptime": 12.5, "receive_readiness": {...} }` 等字段；后台连不上时仍是 200，`status` 为 `disconnected`。

Node SDK 0.2.0 的 streamMessages 同时解析 native 和 hermes，按条产出，并默认过滤自己发送的消息。sendText 使用 native 请求格式。

`media` 里的 `imageRef`、`fileRef`、`videoRef`、`downloadUrl`、`localPathStatus` 是可选字段，只在有可下载的引用时出现。三个 `*Ref` 是不透明对象，原样交回 bridge 即可，不要依赖其内部字段。文件消息的 `messageKind` 是 `file`，旧记录里的 `attachment` 会被归为 `file`。
