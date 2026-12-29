# mock-bridge

假的 `wechat-bridge`，零依赖，Node.js 18 及以上。不需要微信、激活码或 macOS，用来开发和测试 `sdk/`、示例和接入代码。路由和字段按 [contracts/bridge-http.md](../../contracts/bridge-http.md) 实现，数据全部虚构（`wxid_mock_alice`、`Mock 测试群` 等，见 [fixtures.mjs](fixtures.mjs)）。

它不模拟真实发送、图片和文件下载，也不模拟后台故障时的各种细节。行为和真实 bridge 不一致时，以 contracts 为准，欢迎提 issue。

## 启动

```bash
node tools/mock-bridge/server.mjs                  # http://127.0.0.1:18401，native 形式
node tools/mock-bridge/server.mjs --shape hermes   # hermes 形式
WECHAT_BRIDGE_BEARER=dev-token node tools/mock-bridge/server.mjs --port 18500
```

| 参数 | 环境变量 | 默认 |
|---|---|---|
| `--port` | `MOCK_BRIDGE_PORT` | 18401（真实 bridge 用 18400） |
| `--host` | `MOCK_BRIDGE_HOST` | 127.0.0.1 |
| `--shape native\|hermes` | `WECHAT_BRIDGE_SHAPE` | native |
| — | `WECHAT_BRIDGE_BEARER` | 不鉴权 |
| `--script <file.json>` | — | 无 |
| `--heartbeat-ms` | — | 15000 |

18401 也是 Wechaty gateway 的默认端口（`examples/lib/gateway-options.mjs`）。本机同时跑真实 gateway 时，给 mock 换个端口。

```bash
curl http://127.0.0.1:18401/health
curl 'http://127.0.0.1:18401/chats?limit=5'
curl -N "http://127.0.0.1:18401/messages/stream?since=$(($(date +%s) - 1))"
```

## 推送消息

**启动时按脚本推送**：`--script` 指向一个 JSON 数组，`delayMs` 从启动时算起。

```json
[
  { "delayMs": 1000, "chatId": "wxid_mock_alice", "body": "你好" },
  { "delayMs": 3000, "chatId": "mock_team@chatroom", "sender": "wxid_mock_bob", "body": "@我 看下", "mentionedIds": ["wxid_mock_self"], "isMentioned": true }
]
```

**运行中注入**：`POST /__mock/inject`，字段同上（不需要 `delayMs`）。返回这条消息的 native 和 hermes 两种形式。

```bash
curl -X POST http://127.0.0.1:18401/__mock/inject \
  -H 'Content-Type: application/json' \
  -d '{"chatId":"wxid_mock_alice","body":"注入的消息"}'
```

可用字段：`chatId`（必填）、`body`、`sender`、`fromSelf`、`kind`（`text`、`image`、`audio`、`video`、`emoticon`、`url`、`mini_program`、`recalled`、`system` 等）、`mentionedIds`、`isMentioned`、`createTime`、`media`、`urlLink`、`miniProgram`、`refer`、`recall`（后几个用 hermes 的 camelCase 字段名）。不给 `createTime` 时，时间取当前秒，并保证比已有消息晚。

`POST /send` 结果为 `delivered` 时，mock 会往流里补一条 `sender_is_self: true` 的回显，和真实 bridge 一样。

## 模拟发送结果

默认所有发送都是 `delivered`。两种方式改结果：

按收件 `wxid`：

| wxid | 结果 |
|---|---|
| `wxid_mock_submitted` | 200，`status: submitted_unconfirmed` |
| `wxid_mock_ambiguous` | 200，`status: status_unknown` |
| `wxid_mock_failed` | 200，`status: failed` |
| `wxid_mock_empty` | 200，空响应体 |
| `wxid_mock_malformed` | 200，响应体是不完整的 JSON |
| `wxid_mock_drop` | 读完请求后直接断开连接 |

或者用 `POST /__mock/send-mode` 覆盖接下来的发送，`count` 省略表示一直生效，`mode` 传 `default` 恢复：

```bash
curl -X POST http://127.0.0.1:18401/__mock/send-mode -H 'Content-Type: application/json' -d '{"mode":"status_unknown","count":1}'
```

`mode` 取值：`delivered`、`submitted_unconfirmed`、`status_unknown`、`failed`、`empty`、`malformed`、`drop`。

## 其它调试路由

以下路由只在 mock 里存在，真实 bridge 没有。设置了 bearer 时它们同样要鉴权。

| 路由 | 作用 |
|---|---|
| `POST /__mock/inject` | 注入一条消息 |
| `POST /__mock/send-mode` | 覆盖发送结果 |
| `POST /__mock/activation` | `{"state":"missing"\|"expired"\|"ok"}`，模拟未激活或过期（业务路由返回 401） |
| `GET /__mock/sent` | 收到过的 `/send` 请求，用来断言没有重发 |

## 连接 SDK

```js
import { WechatUseBridgeClient, AmbiguousSendError } from './sdk/node/bridge.mjs'

const client = new WechatUseBridgeClient({
  baseUrl: 'http://127.0.0.1:18401',
  bearerToken: process.env.WECHAT_BRIDGE_BEARER,
})

const result = await client.sendText('wxid_mock_alice', '你好')
if (result.status !== 'delivered') console.log('未确认送达，不要重发', result.request_id)

for await (const message of client.streamMessages()) {
  console.log(message.wxid, message.message_content)
}
```

在测试里可以直接在进程内启动，端口传 0 由系统分配：

```js
import { createMockBridge } from './tools/mock-bridge/server.mjs'

const bridge = createMockBridge({ port: 0, bearer: 'test' })
await bridge.listen()
// bridge.url、bridge.inject({...})、bridge.setSendMode('empty', 1)、bridge.sent
await bridge.close()
```

## 示例程序

`examples/` 里现有的示例都不走这个 HTTP bridge：01–03 用 Wechaty gateway（gRPC），04 通过远程 gateway 调 REST bridge 的 `/v1/*` 路由，05 实现的是 v1.12 编排协议。mock 目前只能用于 `sdk/node/bridge.mjs` 和你自己写的 HTTP 接入代码。

## 测试

```bash
node --test tools/mock-bridge/test/*.test.mjs
```

`schema.test.mjs` 用 hermes 形式启动 mock，检查推出的每条消息都符合 `contracts/sse-payload.schema.json`。校验器 [schema-validator.mjs](schema-validator.mjs) 只实现了该 schema 用到的关键字。schema 以后用了新关键字，测试会失败，需要先给校验器补上。

配置 Bearer 后，`GET /send/receipt?request_id=job-17&expected_account=wxid_mock_self` 可查询模拟回执。未找到时返回 `receipt: null`，模拟断线时返回未知，重启会丢失模拟记录。
