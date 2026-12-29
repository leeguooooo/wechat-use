# Python Bridge SDK

Python 3.9 及以上版本，仅使用标准库。将 bridge.py 放在项目模块路径中。

```python
from bridge import WechatUseBridgeClient
client = WechatUseBridgeClient("http://127.0.0.1:18401")
for message in client.stream_messages():
    print(message.get("message_kind"))
```

默认从当前秒以后开始读取并过滤自己的消息。需要鉴权时传入 bearer_token。调用 send_text(wxid, text) 只发送一次。HTTP 错误抛 BridgeHttpError，连接中断或响应无法解析时抛 AmbiguousSendError。先核实送达结果，不要自动重试。

在本仓库的 sdk/python 目录执行 `python3 -m unittest`。测试使用 Node 启动本地 mock，不需要真实微信。

`stream_messages(reconnect=True)` 会在断线后尝试补收最后一秒可识别的消息。游标只保留在本次订阅内，不能用于进程重启恢复。

发送前可用 `expected_account` 绑定发送账号并保存 `request_id`，中断后通过 `send_receipt(request_id)` 查询。详见[回执和账号约束](../../contracts/bridge-http.md#get-sendreceipt)。
