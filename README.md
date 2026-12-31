<p align="center">
  <img src="./assets/hero.png" alt="鼠标在老式画图程序里一像素一像素蹭出来的 wechat-use logo——绿色，烂，似像非像" width="260">
</p>

<h1 align="center">wechat-use</h1>

<p align="center"><strong>让 AI 助手在本机查询微信消息，确认收件人后再发送。</strong></p>

<p align="center">
  <a href="https://github.com/leeguooooo/wechat-use/releases/latest"><img src="https://img.shields.io/github/v/release/leeguooooo/wechat-use?sort=semver&filter=v*&label=release&color=07C160" alt="Release"></a>
  <a href="https://github.com/leeguooooo/wechat-use/actions/workflows/test.yml"><img src="https://github.com/leeguooooo/wechat-use/actions/workflows/test.yml/badge.svg?branch=main" alt="Node tests"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20Apple%20Silicon-20375D" alt="macOS Apple Silicon">
  <a href="#windows-x64-实验版"><img src="https://img.shields.io/badge/Windows%20x64-%E5%AE%9E%E9%AA%8C%E7%89%88-8A6D3B" alt="Windows x64 实验版"></a>
  <img src="https://img.shields.io/badge/WeChat-4.1.9-07C160" alt="WeChat 4.1.9">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-non--commercial-B83A30" alt="Non-commercial license"></a>
</p>

<p align="center">
  <a href="#快速开始">Mac 安装</a> · <a href="#windows-x64-实验版">Windows 实验版</a> · <a href="#安全与风险">安全与风险</a> · <a href="#接入方式">接入方式</a> · <a href="#常用命令">常用命令</a> · <a href="./docs/capabilities.md">能力矩阵</a> · <a href="./docs/troubleshooting.md">排错</a> · <a href="./docs/CHANGELOG.md">更新记录</a> · <a href="CONTRIBUTING.md">参与贡献</a>
</p>

wechat-use 让 Claude Code、Codex、Cursor 这类 agent 和你自己的脚本读写本机微信：查会话、联系人和聊天记录，全文搜索，实时收消息，在后台发消息。只读写你本人登录的微信账号里的数据，全部在本机完成，不走云端，也不用 iPad 协议。

```bash
wechat-use search "报价单"                  # 在全部聊天里找一句话
wechat-use history "项目群" -n 50           # 看一个群最近聊了什么
wechat-use send "收到" 张三 --dry-run       # 先核对收件人，去掉 --dry-run 才发
```

> [!WARNING]
> **用它的微信账号有被限制或封号的风险，重要账号不要用。** 微信 2026 年 12 月的公告点名了自动化和多开，见[安全与风险](#安全与风险)。

### 先确认你的微信版本

| 平台 | 支持范围 | 从这里开始 |
| --- | --- | --- |
| macOS · Apple Silicon | 微信 4.1.9，build 268596 / 268602，独立副本可后台发送 | [准备和安装](#快速开始) |
| Windows x64 · 实验版 | 微信 4.0.6.17 仅做过有限验收，文字发送需在前台打开目标会话 | [实验版限制和下载](#windows-x64-实验版) |

> [!NOTE]
> Mac 版使用独立登录的 4.1.9 副本，单独保存聊天数据并关闭自动更新。主微信可以照常使用和升级。使用前需要申请激活码，仅限个人研究用途。

[![观看 wechat-use 中文介绍视频](./assets/wechat-use-zh-promo-cover.jpg)](./assets/wechat-use-zh-promo.mp4)

40 秒了解搜索聊天记录、发消息、连接 AI agent 和本机独立副本。画面为功能示意，使用虚构消息。

## 用起来是什么样

| 你想做的事 | 怎么做 |
| --- | --- |
| 让 agent 翻某个群最近两天聊了什么 | `wechat-use history "项目群" --since "2 days ago" -n 500`，或在 agent 里装好 skill 后直接问 |
| 在全部聊天里找一句话 | `wechat-use search "报价单"`，加 `--in "张三"` 只搜一个会话 |
| 消息一到就交给自己的脚本处理 | `wechat-use listen --on-message ./reply.sh` |
| 从脚本里发一条消息 | `wechat-use send "收到" 张三`，后台发出，不抢窗口焦点 |
| 发出后核对有没有送达 | `wechat-use send-receipt` 只读查原回执，不会重发 |
| 现有 wechaty bot 换到自己的微信上跑 | 起 `wechat-wechaty-gateway`，bot 代码不用改 |
| 在终端里聊微信 | `wechat-use chat 张三`；`disguise` 可以把专用微信的图标和名字换掉 |

完整能力见 [docs/capabilities.md](./docs/capabilities.md)。

### 想让它自己接着回

wechat-use 管收和发，每一条发什么由你或你的脚本定。你去开会、睡觉时想有人接着回，可以再装[式神](https://github.com/leeguooooo/shikigami/blob/main/README.zh-CN.md)：它会梳理你的人际关系，记住每个人是谁、跟你什么关系、你平时怎么称呼，再按你的口吻写草稿，你点了才发，也可以交给它直接回。你自己一开口，它就让开。式神在微信上只支持 Apple 芯片的 Mac，只回你自己的账号收到的消息。自动回复正是公告点名的行为，账号有被处置的风险。

## 架构

```mermaid
flowchart LR
  subgraph clients["调用方"]
    A["Claude Code / Codex / Cursor<br/>(skill · MCP)"]
    B["脚本 / n8n / Dify<br/>(CLI · HTTP)"]
    C["wechaty bot<br/>(gRPC)"]
  end
  A --> D
  B --> D
  C --> D
  D["wechatd<br/>本机后台服务"] -->|只读快照| E[("专用微信 4.1.9<br/>本地数据")]
  D -->|后台发送| F["专用微信 4.1.9"]
  G["你的主微信<br/>(不受影响)"]
```

- **所有入口共用一个后台。** CLI、MCP、HTTP Bridge 和 Wechaty gateway 都连本机的 `wechatd`，装一次、一个激活码，全都能用。
- **读取走校验过的快照。** 读聊天记录前先拍一份数据库快照并校验，部分数据不会被当成完整结果返回。搜索用的全文索引也建在本机。
- **发送有回执。** 每次发送都有回执，结果不确定时不会自动重发，用 `send-receipt` 核对。
- **主微信不动。** 工具只操作专用的 4.1.9 副本，你日常用的微信照常升级。

## 快速开始

**1. 拿激活码** — 跟 [@WechatCliBot](https://t.me/WechatCliBot) 私聊 → `/start` → 「📝 申请激活码」→ 写一行**个人用途**说明 → 通过后发你 `wechatuse_xxxxxx`。前置：关注频道 <https://t.me/wechatuse>（release / 适配公告）。审核 1-24h，[为什么走审核制](./docs/why-activation.md)。仅个人研究用途，商业 / 对外服务场景**不予发放**。交流求助：[wechat-use 交流群](https://t.me/Wechatuse_talk)（可选）。

**2. 装 CLI**

```bash
curl -fsSL https://raw.githubusercontent.com/leeguooooo/wechat-use/main/install.sh | bash
```

第一次在这台 Mac 上安装，先按[专用 4.1.9 准备指南](docs/managed-419-setup.md)准备副本。已有副本的直接进行第 3 步。

**3. 运行 `wechat-use setup`**

设置窗口复用已有的激活、登录和授权，只显示还缺的步骤：粘贴激活码、登录专用微信、确认 macOS 授权弹窗。之后后台自动初始化并检查连接。后续出问题也先运行 `wechat-use setup`。

**升级**：`wechat-use upgrade`。`--check` 只查询，`--tag vX.Y.Z` 指定版本，`--rollback` 切回保留的上一版。专用微信、设置窗口或其他工具任务还在运行时，先正常退出再升级。升级不会动已安装的 skill 和插件，它们用原来的安装方式单独更新。每个版本改了什么见 [CHANGELOG](./docs/CHANGELOG.md)。

| 目标 | 文档 |
| --- | --- |
| 第一次准备专用微信 | [专用 4.1.9 准备指南](./docs/managed-419-setup.md) |
| 设置窗口里某一步过不去 | [设置问题处理指南](./docs/setup-support.html) |
| 多账号、LaunchAgent、权限细节 | [详细安装](./docs/install.md) · [macOS 权限](./docs/macOS-permissions.html) |
| 为什么要 init、为什么要审核 | [init 在做什么](./docs/why-init.md) · [为什么走审核制](./docs/why-activation.md) |

## 接入方式

| 入口 | 适合 | 怎么用 |
| --- | --- | --- |
| Agent skill | Claude Code / Codex / Cursor | 先装 CLI，再 `npx skills add leeguooooo/wechat-use -y -g`，agent 读 [SKILL.md](./SKILL.md) 学会全部命令 |
| MCP | 支持 MCP 的客户端 | stdio server：`wechat-mcp`（只读，历史、搜索、图片）；需要发送时另配 `wechat-send-mcp` |
| HTTP / SSE Bridge | Hermes / n8n / Dify / LangChain | `wechat-bridge` 监听 :18400，`--shape hermes` 与 Hermes WhatsApp-bridge 同格式；接口约定在 [contracts/](./contracts/) |
| Wechaty | 任意 [wechaty](https://github.com/wechaty/wechaty) bot（TS / Python / Go） | `wechat-wechaty-gateway` 监听 :18401，`puppet: 'wechaty-puppet-service'` + `endpoint: '127.0.0.1:18401'`，例子见 [examples/](./examples/) |
| 远程驱动 | 你自己的服务 / Cloudflare Worker | `wechat-use tunnel` 走 Cloudflare Tunnel，把你自己 Mac 上的桥暴露给你自己的远程调用方（[文档](./docs/remote-gateway.md)） |

不装微信也能开发 SDK 和示例：本地起 [mock-bridge](tools/mock-bridge/README.md)，见[参与贡献](CONTRIBUTING.md)。

## 常用命令

主命令是 `wechat-use`，`wechat` 是等价别名。收件人和会话可以写 wxid、昵称、备注或群名，匹配到多个时会列出候选，不会猜。

```bash
# 发消息
wechat-use send "你好" 张三
wechat-use send "测试" filehelper              # 文件传输助手，自测用
wechat-use send "test" "李工" --dry-run         # 只解析收件人，不发送

# 读
wechat-use sessions --brief -n 10              # 最近会话，带未读数
wechat-use unread -n 5
wechat-use history "张三" -n 50
wechat-use search "会议" --in "项目讨论组"
wechat-use export "项目讨论组"                  # 导出 Markdown / JSON

# 实时收消息
wechat-use listen --wxid filehelper
wechat-use listen --on-message ./reply.sh

# 朋友圈、语音
wechat-use sns-comment <朋友圈编号> --reply-to <评论编号> --text "谢谢" --json   # 只能回复自己朋友圈下的评论
wechat-use sns-post --text "新年快乐" --visible-to self --json                  # public 公开，self 仅自己可见
wechat-use sns-post --image a.jpg --image b.jpg --visible-to self --json       # 带图片，最多 9 张
wechat-use sns-feed --refresh -n 20 --json     # 首次使用由设置窗口引导授权
wechat-use audio setup                         # 一次性装好本地语音转写，之后 history 里语音直接显示文字

# 终端里聊天
wechat-use chat 张三
wechat-use disguise apply console              # 专用微信换成终端的图标和名字；restore 还原

# 出问题时
wechat-use doctor
wechat-use auth status
```

使用上的几点说明：

- **监听按需开启。** 只有运行 `listen` 或有消息订阅时才在后台采集，最后一个订阅关掉后停止。`listen --wxid` 只过滤你收到的事件。
- **搜索按需建索引。** 第一次搜索或数据变化后会先更新索引，没更新完时请稍后重试。
- **图片随消息返回。** 读历史或搜索时，CLI、MCP、HTTP 和 Wechaty 共用同一套取图：MCP 直接附上图片，其他入口给出解密后的本地文件或取图引用，不需要先在微信里点开。
- **撤回归档只在监听期间进行。** `wechat-use recalled` 只能找回监听期间归档到的原文，不保证完整。

## 安全与风险

<p align="center">
  <img src="./assets/local.png" alt="一台破旧电脑，头顶一朵被红叉划掉的云——意思是数据不上云、只在本机" width="320">
</p>

- **数据只在本机。** 聊天、联系人、key、wxid 都不出这台 Mac，只向适配服务上报当前微信版本指纹，用来拉取对应版本的适配数据。`~/.wx-rs/` 下的 key 文件权限为 600，不要贴到 git、pastebin 或群里。激活凭据存在 macOS 钥匙串。
- **只改专用副本。** 工具只给专用的 4.1.9 副本 ad-hoc 重签并加 `get-task-allow`，你的主微信不动。
- **微信热更新不用等新版本。** 4.1.9 的 build 热更由服务端推送适配数据。大版本升级（例如 4.1.x → 4.2.x）请等本项目适配。

**风险**：工具用的是独立的 4.1.9 副本，不动你主微信的程序；但你登录副本的那个**微信账号**做的是自动化和多开，正是下面公告点名的行为。风险来自自动化和多开本身，不是频率——放慢速度、只给自己发，也不能消除。

> **2026-12 微信「外挂」公告**：据媒体报道（[红星新闻](https://news.qq.com/rain/a/20261203A0FP2800)、[IT之家](https://www.ithome.com/1/036/601.htm)），微信安全中心 2026-12-03 发布公告打击「外挂」，把账号多开、自动回复、模拟按键、自动化脚本、私自构造通信协议等列为外挂行为，将结合技术识别和用户举报对相关账号开展专项清理，并按违规程度分级处置。wechat-use 属于这类自动化，用它有被限制或封号的风险。**重要账号不要用；我们不保证不封，也不提供任何规避检测的方法。**

| 用法 | 风险 |
|---|---|
| 个人自用、人类频率、只给自己 / 熟人 / 文件传输助手发消息 | **仍有封号风险**——自动化和多开本身被公告点名，放慢频率也不能消除；相对最低但不等于安全 |
| daemon 24/7 监听消息流、偶发自动回复 | **有风险**，自动回复被公告点名 |
| 高频加好友 / `searchcontact` 陌生人 | **高，会触发 24h 风控** |
| 群发 / 营销 / 自动 @ all / 跨号操作 | **极高，封号** |

- 个人自用、不做营销 → 风险相对最低，但仍可能被限制或封号，**重要账号不要用**；更**不要**拿去跑加好友 / 群发机器人、对外 SaaS 客服。
- 微信**大版本**升级（4.1.x → 4.2.x 这种，非 build 热更）后等本项目适配再用——本项目与微信官方无任何关联，出新版本我们也是事后才知道。
- 对副本 ad-hoc 重签改了签名，由使用者**自行承担**风险。详细法律 / 道德条款见 [DISCLAIMER](./DISCLAIMER.md)。

## 排错

1. 运行 `wechat-use doctor`，看哪一项是 ✗。
2. 打开设置窗口（`wechat-use setup`），点「复制诊断信息」，复制的是脱敏后的完整报告。
3. 带着报告提 [issue](https://github.com/leeguooooo/wechat-use/issues/new)，或到 [交流群](https://t.me/Wechatuse_talk) 问。

常见问题见 [docs/troubleshooting.md](./docs/troubleshooting.md)。

## Windows x64 实验版

Windows 使用独立安装包，自带运行时，无需 Python。支持数据库查询、监听、stdio MCP 和已打开聊天的前台文本发送；目前仅有微信 4.0.6.17 的有限验收，登录兼容性仍有实验限制，不等同于 macOS 完整功能。

下载 [Windows 实验版](https://github.com/leeguooooo/wechat-use/releases/tag/windows-v0.1.0)，解压后运行 `powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1`。安装器验证包内哈希，并安装 CLI 和 Codex skill，不自动发送消息。详见 [Windows 安装与限制](docs/windows.md)。

## 参与贡献

SDK、示例、接口约定、mock-bridge 和文档欢迎 PR，开 PR 前请读[贡献指南](CONTRIBUTING.md)并签署 [CLA](CLA.md)。读取、发送、登录兼容和版本适配等核心能力不开源。安全问题请按 [SECURITY.md](SECURITY.md) 私下报告。

**原理文章**

- [让微信在后台替你发消息，我曾经把它的数据库搞坏 —— 从「挂调试器」到「零附着」](https://blog.leeguoo.com/zh/posts/wechat-macos-noattach-send/) — 后台 send 为什么会弹「数据库已损坏」，以及我们怎么把它做成全程不附着、不动你的微信进程。
- [上班摸鱼聊微信，把它搬进终端、还伪装成 dev 工具——以及背后的原理](https://blog.leeguoo.com/zh/posts/wechat-macos-moyu-terminal-disguise/) — `chat` 终端聊天、`disguise` 伪装 App、老板键 ⌃⌥Space 全局热键。

## 关于 fork / Notice to forks

**`github.com/leeguooooo/wechat-use` 的 `main` 分支是本项目唯一权威版本。** 任何 fork、镜像、归档快照里的 README / commit 历史 / release notes / issues 都**不代表本项目当前立场**——尤其早于 [`1497b15`](https://github.com/leeguooooo/wechat-use/commit/1497b15)（2026-05-19）的快照，其内容已被本仓主动 redact / 删除，以准确反映本项目作为**个人研究、永久免费、非商业**工具的定位。所有 fork、镜像、衍生作品**继续受 [LICENSE](./LICENSE) 与 [DISCLAIMER](./DISCLAIMER.md) 约束**，任何商业使用、转售、SaaS 集成、付费分发均**不被许可**。若你持有 fork，请从 upstream 同步到最新版本或删除副本。

**The `main` branch of `github.com/leeguooooo/wechat-use` is the sole authoritative version of this project.** README / commit history / release notes / issues in forks, mirrors, or third-party archives — especially snapshots predating [`1497b15`](https://github.com/leeguooooo/wechat-use/commit/1497b15) (2026-05-19) — do not represent this project's current position. Forks remain bound by [LICENSE](./LICENSE) and [DISCLAIMER](./DISCLAIMER.md). If you hold a fork, please sync it from upstream or delete it.

## License

[非商业自研协议](./LICENSE) + [DISCLAIMER](./DISCLAIMER.md)。**仅限**个人学习 / 研究 / 对本人账号的个人自动化。本工具基于 macOS 公开调试接口实现，与微信官方无任何关联，也**不提供任何形式的商业授权、批量分发、SaaS 合作、对外有偿服务**。**严禁**用于商业用途 / 群发营销 / 刷单 / 自动化非本人账号 / 爬取或监控他人数据。使用即表示用户**自行承担全部风险**（含账号被限制 / 封禁的可能）。

<!-- use-family -->
## The `*-use` family

Small, composable CLIs that give an AI agent hands on one real thing. Same shape
everywhere: `curl … install.sh | sh` to install, `npx skills add leeguooooo/<name>`
to teach your agent, JSON on stdout.

| Repo | Gives your agent |
|---|---|
| [chrome-use](https://github.com/leeguooooo/chrome-use) | A real browser — logged-in sessions, forms, scraping, screenshots |
| [mail-use](https://github.com/leeguooooo/mail-use) | Email — read, search, send, triage across Gmail / QQ / 163 / any IMAP |
| [iphone-use](https://github.com/leeguooooo/iphone-use) | A real iPhone — tap, type, screenshot, pull on-device data |
| [discord-use](https://github.com/leeguooooo/discord-use) | Discord — messages, channels, forums, webhooks (REST-only, Rust) |
| [cookie-use](https://github.com/leeguooooo/cookie-use) | Many logged-in accounts per site — capture, switch, apply sessions |
| [profile-use](https://github.com/leeguooooo/profile-use) | Your personal profile, safely — fill signup / KYC / checkout forms |
| [bitwarden-use](https://github.com/leeguooooo/bitwarden-use) | Bitwarden / Vaultwarden — headless passkey (FIDO2) login |
| [chatgpt-use](https://github.com/leeguooooo/chatgpt-use) | Your ChatGPT subscription as a coding-agent backend — no API key |
| [computer-use](https://github.com/leeguooooo/computer-use) | The macOS desktop itself |
| [pixcake-use](https://github.com/leeguooooo/pixcake-use) | Read-only PixCake probing — snapshot / diff / SQLite inspection |

## Author

Built by **郭立 (Guo Li / leeguoo)** — [leeguoo.com](https://leeguoo.com/about) · [GitHub](https://github.com/leeguooooo) · [X](https://x.com/leeguooooo) · more tools in the [*-use family](https://github.com/leeguooooo/plugins).
