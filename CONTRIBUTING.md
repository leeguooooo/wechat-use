# 参与贡献

不装微信、不要激活码，也能开发和测试本仓库里的 SDK、示例和接口约定：本地起一个 [mock-bridge](tools/mock-bridge/README.md)，跑 Node 测试即可。

## 哪些地方收 PR

| 目录 | 内容 |
|---|---|
| `sdk/` | 客户端 SDK |
| `examples/` | 示例程序 |
| `contracts/` | HTTP Bridge 接口约定和 SSE schema |
| `tools/mock-bridge/` | 假 bridge |
| `docs/` | 文档（`docs/releases/`、`docs/CHANGELOG.md` 除外） |
| `tests/` | 测试 |

`contracts/` 描述的是已发布 bridge 的行为。如果你发现文档和实际行为不一致，请附上复现步骤（用虚构数据）。要新增或修改接口，请先开 issue 讨论，接口本身的改动由维护者在 bridge 里实现。

## 由维护者同步或维护的文件

下面这些文件跟发版流程绑定，可以提 PR 指出问题，但不会直接合并：维护者会把改动移植到内部源头，随下一个版本一起发布。

- `install.sh`、`scripts/setup-service-source.sh.in`：发版时会逐字节比对公开仓和内部副本，不一致会拦下发版。
- `scripts/generate-setup-service.py`、`scripts/release-artifacts.py`：与内部发版工具共用。
- `scripts/release.sh`、`scripts/wechat-use`、`install-windows.ps1`：发版和安装入口。
- `SKILL.md`：每个版本更新版本号和说明。
- `docs/releases/`、`docs/CHANGELOG.md`：由发版流程生成和归档。

## 不开源的部分

读取、发送、登录兼容、微信版本适配这些核心能力不开源，也不接受这部分的贡献。请不要在 issue、PR 或讨论里贴逆向分析、内存地址、偏移、二进制哈希或绕过限制的方法，这类内容会被删除。

## 本地开发

需要 Node.js 18 及以上，不需要 `npm install`。

```bash
# 启动 mock bridge（默认 http://127.0.0.1:18401）
node tools/mock-bridge/server.mjs

# 跑全部 Node 测试（和 CI 相同）
node --experimental-vm-modules --test sdk/node/bridge.test.mjs examples/lib/*.test.mjs tools/mock-bridge/test/*.test.mjs
```

`examples/lib/bot-contract.test.mjs` 用到 `vm.SourceTextModule`，所以要带 `--experimental-vm-modules`。`tests/` 下的 shell 测试针对安装脚本，在 macOS 上运行。

改了 bridge 的接口文档或 mock，请同时更新 `contracts/bridge-http.md`、`tools/mock-bridge/` 和对应测试。

## 数据和隐私

- 测试数据、截图、日志里只用虚构数据，例如 `wxid_mock_alice`、`mock_team@chatroom`。
- 不要提交真实聊天记录、真实 wxid、群 ID、手机号，也不要提交能看到真实账号或聊天内容的截图。
- 不要直接粘贴真实 bridge 的原始输出（消息行、SSE 数据、`/health`），里面有本机路径和账号相关信息。需要举例时用 mock 的输出，或者只摘取相关字段。
- 附 `/send` 的 `diagnostic` 或日志前，先检查里面有没有你不想公开的信息。
- 安全问题按 [SECURITY.md](SECURITY.md) 私下报告。

## 提交 PR

- 一个 PR 做一件事，说明改了什么、为什么改、怎么测的。
- CI 只跑零依赖的 Node 测试，不使用任何密钥。fork 的 PR 在 GitHub 托管的 runner 上运行。
- PR 模板里有贡献者授权的勾选项，提交前请阅读下一节。

## 贡献者授权（草案，待维护者确认）

本节是草案，正式版本确定前可能修改。提交 PR 即表示你同意以下条款：

1. 你提交的内容是你的原创，或者你有权按本条款提交它。内容中包含第三方代码时，你已在 PR 里注明来源和授权。
2. 你授予本项目维护者一项永久、全球、免费、不可撤销、非独占、可再授权的许可，允许维护者使用、复制、修改、发布、分发你的贡献及其衍生作品，并允许维护者以现在或将来的任何授权方式（包括商业授权）发布这些内容。
3. 你保留自己贡献的著作权。以上许可不要求维护者使用你的贡献。
4. 你的贡献按“现状”提供，你不对它承担担保责任。

仓库本身的授权见 [LICENSE](LICENSE)，本节不改变它。
