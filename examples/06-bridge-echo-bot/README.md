# 本地回声测试

从仓库根目录运行 `node tools/mock-bridge/server.mjs --port 18401`，确认监听的是 mock，再开一个终端运行 `node examples/06-bridge-echo-bot/echo.mjs`。等一秒后注入测试消息。

```sh
curl -H 'Content-Type: application/json' -d '{"chatId":"wxid_mock_alice","body":"hello"}' http://127.0.0.1:18401/__mock/inject
curl http://127.0.0.1:18401/__mock/sent
```

只回复私聊和群里明确提到当前账号的文本。自己的回显不会触发回复。发送结果不确定时记录状态，不重发。
