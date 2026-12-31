# 排错手册

> **第一招**：跑 `wechat-use doctor` 看哪一行 ✗，然后照 hint 提示做。
> **第二招**：把 `wechat-use doctor` 整段输出 + 你的报错 DM 给 [@WechatCliBot](https://t.me/WechatCliBot)。

## init 相关

| 现象 | 原因 | 自救 |
|---|---|---|
| `Not allowed to attach to process` | DevToolsSecurity 没开 / WeChat 没 get-task-allow | v1.8.16+ init 自动修；老版本手动跑诊断信息里的命令 |
| `观察到 0 次触发` | 用户已登录但 init 错过了 key 写入时刻 | v1.8.13+ race fix 已修；如还 0 hits 贴诊断 |
| `运行时指纹不一致` 警告 | Tencent 热更过运行时组件 | calibrate 自动重新适配；如失败贴诊断 |
| init 超时 | 未登录、使用旧客户端或读取缓存尚不可用 | 确认工具专用微信 4.1.9 已登录并升级工具；默认 init 扫描现有进程，不需要重启微信 |

v1.8.15+ 起，init 失败时**会在终端 inline dump 完整诊断**（`================ 诊断信息 ================`）—— 贴整段就够。

## macOS 截图只看到微信背后的桌面

把要检查的微信窗口显示在当前桌面。在仓库根目录用 macOS 命令行工具运行[只读检查](../examples/macos-window-sharing.swift)。

```bash
swift examples/macos-window-sharing.swift
```

脚本只读系统窗口信息，按主微信和工具专用微信分别列出窗口尺寸与共享状态。同一进程的设置窗口可以是 `1`，聊天窗口却是 `0`。尺寸相近时，可调整目标窗口大小再查一次。

- **目标窗口为 `0`** 时，窗口限制共享。若截图也异常，可按下方步骤尝试重建对应的全局配置。
- **`1` 或 `2`** 表示窗口允许只读或读写共享。截图仍异常时，可在「系统设置 → 隐私与安全性 → 屏幕与系统音频录制」核对截图工具的权限。
- **窗口数为零或状态未知** 时，先将目标窗口切到当前桌面再查。

### 备份与恢复

正常运行的微信也会生成这两个文件。重建可能重置部分全局偏好。等传输完成，按 ⌘Q 退出受影响的微信，在访达按 ⇧⌘G 前往对应目录。

| 微信 | 配置目录 |
|---|---|
| 工具专用微信 | `~/Library/Containers/com.tencent.xinWeChat419WechatUse/Data/Documents/xwechat_files/all_users/config/` |
| 主微信 | `~/Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/all_users/config/` |

只将 `global_config` 和 `global_config.crc` 成对移到该副本独立的备份文件夹，重开微信后复测原窗口。需要回退时，退出该副本，把新生成的两个文件另存，再将原来的一对放回原目录。

[Issue #109 的单机记录](https://github.com/leeguooooo/wechat-use/issues/109#issuecomment-7802213529)中，用户分别重建两套配置后，专用微信也恢复了登录。窗口共享值只描述窗口状态。单独遇到「版本过低」时，先用设置窗口的「修复登录兼容」，再以扫码登录结果为准。

## send 相关

| 现象 | 原因 | 自救 |
|---|---|---|
| `请先 wechat-use auth activate` | 还没激活 | DM bot 申请激活码 → `wechat-use auth activate <code>` |
| `激活码已过期` | 过期了 | `wechat-use auth renew` 看如何重新申请 |
| `unsupported WeChat build` | 当前 dylib 指纹还没在 profile API 注册 | 把 `wechat-use doctor` 输出贴给 bot，几小时内会推 |
| 首次发送较慢 | 后台准备聊天或等待送达核验 | 等待当前请求结束；保留诊断，不要并行重发 |
| 消息结果未确认（`submitted_unconfirmed` / `status_unknown`） | 消息可能已经发出，程序没能确认 | 先看目标聊天记录，再[查原回执](#查原回执)；不要重发 |
| 回执显示 `dispatch_unavailable`，`submission_state` 是 `unknown` | 没查到最终结果，不等于没发出 | 同上，按「可能已经发出」处理 |
| 发送超时后微信界面卡住 | 发送中途被中断，微信可能还被暂停着 | 见[发送中断后微信卡住](#发送中断后微信卡住) |
| 用户手动给别人发消息被路由错 | v1.9.0 早期 bug | v1.9.1 已修；升级到最新版本 |

### warmup

v1.18.3 的工具专用微信 4.1.9 路径会自动准备聊天，无需手动选择文件传输助手或预热发送。升级和工具重启后也不要求重新做手动预热。

v1.18.4 的托管 4.1.9 路径按消息所在数据库核对账号身份，不再要求先发 3 条文件助手记录。若仍遇到该错误，请确认五个工具组件已一起升级。

### 查原回执

用发送时返回的 `request_id` 和账号查询。这条命令只读，不会重发：

```bash
wechat-use send-receipt --request-id <原 request_id> --expected-account <账号> --json
```

### 群成员提醒和引用回复

macOS 1.19.53 起支持，更早的版本请先升级：

```bash
wechat-use send '正文' --wxid <群 id> --mention <成员 wxid>
wechat-use send '正文' --wxid <聊天 id> --quote <server_id_str>
```

- `--mention` 可以重复写，用来 @ 多个人。成员 wxid 取自 `history --json` 里的 `sender_wxid`。正文不用自己写 @，手写的 @ 不会提醒对方。
- `--quote` 填被引用消息的 `server_id_str`，同样取自 `history --json`。1.19.54 起可以引用图片、文件、链接、对方的引用回复等消息；旧消息会自动加载，不用先翻到。1.19.53 只能引用已加载的文字消息。系统提示、撤回的消息、红包和转账不能引用。
- `--dry-run` 不核对成员和被引用的消息，真正发送时才核对。

下面几种情况都没有发出去：

| reason | 怎么办 |
|--------|--------|
| `mention_membership_refused` | 对方不在这个群里，核对成员 wxid |
| `quote_not_loaded` | 微信没能加载出这条消息，稍后再试。1.19.53 不会自动加载旧消息，请先升级 |
| `quote_unavailable` | 消息不在这个聊天里，或者是不能引用的类型。核对编号 |
| `compose_lookup_unavailable` | 暂时读不到成员或原消息，稍后再试 |
| `existing_draft` | 输入框里有没发的内容，处理掉再发。看着是空的也可能有空格或换行 |

收到 `native_mentions_unsupported` 或 `send_error.code=mentions_unsupported` 时，不要自动去掉参数再发。

### 取图排队

遇到 `image_snapshot_busy` 时，这次下载尚未开始。按 JSON 中的 `retry_after_ms` 等待后再试，避免同一图片并发请求。若错误没有此提示，尤其是已开始下载但结果未知时，不要循环重试。图片所在分片不可读时，保留会话和原消息的 `server_id_str`，不要把读不到当作已删除。

### 专用微信没有响应

`history` 返回 `wechat_ui_timeout` 或 `wechat_progress_unconfirmed` 时，工具不能确认专用微信还在更新，所以没有返回结果。

1. 看专用微信能不能操作。能操作就稍后再查。长时间没有消息时，也可能出现 `wechat_progress_unconfirmed`。
2. 不能操作时，先正常退出专用微信，再重新打开。
3. 登录后再查一次聊天记录。

自动轮询的程序应保留原进度，不要当成没有新消息，也不要重发消息。

### 发送中断后微信卡住

如果只是返回 `wechat_in_foreground` 且窗口可以操作，把工具专用微信切到后台即可。这个提示本身不表示微信卡住。以下步骤用于发送中断后窗口持续无响应的情况。

1. 先不要运行 `unfreeze`，也不要结束 `lldb`、`debugserver` 等调试进程。发送执行到一半时强行放开，微信有崩溃的风险。
2. 运行 `wechat-use diagnostics --summary`，保存输出。内容已脱敏，不含聊天记录。
3. [查原回执](#查原回执)，保留 `request_id`，不要重发。
4. 暂停机器人和定时发送。若窗口能操作，先保存草稿，正常退出**工具专用微信**。只关闭窗口并不会退出进程。不要退出日常使用的微信。
5. 若一直无响应，先核实进程对应的应用路径。仅在能确定是工具专用微信且愿意承担未保存内容丢失的风险时，才在「活动监视器」里强制退出该应用。若进程仍在，停止操作并求助，不要反复启动、强行继续执行或清除数据。
6. 确认原进程退出后，重新打开同一个工具专用微信。可能需要点击「进入微信」、手机确认或重新扫码。用 `wechat-use setup --json` 核实原账号已登录且匹配，再用 `wechat-use history filehelper -n 1 --json --no-images` 验证读取。恢复读取不代表原消息已送达。核对原回执及对应聊天记录后，再恢复后续任务。
7. 如仍未恢复，带着诊断输出提 [issue](https://github.com/leeguooooo/wechat-use/issues/new)，写明 macOS 版本和 `wechat-use --version`。

`wechat-use unfreeze` 只用于没有发送任务在执行、也没有发送被中断，但微信仍处于暂停的情况。它不退出登录。1.19.44 及更早的版本不会复查结果，提示「已恢复」时微信可能仍然暂停，请以微信界面能否操作为准。

## auth / 激活

| 现象 | 原因 | 自救 |
|---|---|---|
| `该设备已领取过试用` | 同 machine_id 一次试用 | DM bot 重新申请 |
| `auth status` 显示 expired | token 过期 | `wechat-use auth renew` |
| Keychain 弹框反复弹 | 没点「Always Allow」 | 第一次激活时点 Always Allow 即可永久 |
| 没有 macOS Keychain（headless SSH） | 服务器场景 | `WECHAT_AUTH_TOKEN_ENV=wxp_tok_xxx wechat ...`（token 走环境变量不落盘） |

## 本机时间与 `profile_origin_clock`

| 现象 | 原因 | 自救 |
|---|---|---|
| 初始化或「修复登录兼容」时出现 `[profile] 签发时间晚于本机时间，等待 3 秒后复核同一份凭证。`，随后报 `profile_origin_clock` / 「本机时间不准」 | 本机时钟落后于配置服务，服务端签发的配置被误判为签发于未来 | 在「系统设置 → 通用 → 日期与时间」打开自动设置日期与时间（或手动校准到网络时间），确认本机时间准确后再重试初始化和「修复登录兼容」。不需要重装工具，也不必反复清缓存或多次应用兼容 |

## daemon / 性能

| 现象 | 原因 | 自救 |
|---|---|---|
| 第一次 send 慢 5-7s | 冷启 daemon send 会话 | 后续 send 都是 ~700ms，正常 |
| daemon 莫名退出 | WeChat 自身 quit / 系统 sleep 唤醒 | 任意 query 命令会 lazy-spawn 新 daemon，无感 |
| `daemon ping` 失败 | wechatd 没起来或 socket 坏了 | `wechat-use daemon stop && wechat-use daemon start` |

## 读取 / 搜索 / 下载

| 现象 | 原因 | 自救 |
|---|---|---|
| `search_index_unavailable`，详情是「正在按需更新搜索索引」 | 索引还没更新完 | 稍后重试；聊天很多的账号可能一直更新不完，持续出现时附诊断提 issue |
| `search_index_unavailable`，详情是「请检查本地数据目录」 | 后台没能打开搜索索引，等待和重试都没用 | 见[搜索一直不可用](#搜索一直不可用) |
| 结果里有 `meta.unavailable_shards` | 有消息分片这次没读到，结果不完整 | 不要据此判断「没有这条消息」；升级到最新版再试，仍出现时附诊断提 issue |
| 取图报 `snapshot database key unavailable` | 有消息分片缺读取密钥，1.19.44 及更早的版本会因此让整次取图失败 | 聊天记录仍可正常读取；附 `wechat-use --version` 和诊断提 issue |
| `large_file_unsupported` | 微信新格式的大文件暂不支持后台下载 | 在专用微信里点一次下载，再运行 `wechat-use file get` |

### 搜索一直不可用

运行下面的命令，看后台启动时的记录：

```bash
grep "search-index" ~/.wx-rs/wechatd.log
```

看到 `no key material found`，说明搜索索引没有找到读取密钥。目前已发布的版本在用设置窗口初始化的账号上会遇到，重启后台或重新验证读取都不能解决。不需要重新初始化，也不要删除数据。

在修复版发布前，可以按会话读取再自己过滤，例如：

```bash
wechat-use history "项目群" --since "7 days ago" -n 500 | grep "报价"
```

## 语音转写(`audio` / `history` 自动转)

| 现象 | 原因 | 自救 |
|---|---|---|
| `[history] 语音转写依赖缺 (...)` | 还没跑过 `wechat-use audio setup` | 跑 `wechat-use audio setup`(2-3 分钟下载 ~1.5GB medium 模型 + 本地 build silk-decoder)|
| `wechat-use doctor` 显示 `audio_transcribe_default_model ✗` 但 status 还是 ok | 装了 small 没装 medium(history 默认用 medium) | `wechat-use audio setup --model medium` 补齐,或 `wechat-use history --transcribe-model small` 切已装的 |
| `whisper-cli failed (exit ...)` 模型损坏 | 下载中断 | `wechat-use audio setup --force-reinstall --model <X>` 重下 |
| transcribe 出来的文字不准 / 同音字错 | 用了 small 模型 | 升级到 medium / large 模型,小模型对中文同音字识别一般 |
| 转写很慢 | 冷启 cache 全 miss | 第一次跑会 ~1-3s/条;后续相同语音命中 SHA-256 cache 0.4s 内完成 |
| `[语音消息]` 占位仍然出现 | `--no-transcribe` 被加上了 / svr_id=0(草稿) | 看 `media.transcript_status` 字段诊断 |
| brew 没装,`audio setup` 报错 | 我们不自动装 brew(动 `/opt/homebrew` 整目录 + 要 sudo) | 去 https://brew.sh 装,然后重跑 setup |

## Tencent 热更后

WeChat 可能在「自动升级」关闭的情况下仍然换运行时组件（Sparkle / WeChat 自带更新）。

- **抓 key (`wechat-use init`)**：v1.8.13+ 默认 `--calibrate`，每个新运行时 binary 指纹自动校准并缓存。**不需要手动 `--force` / 换 dmg。**
- **发消息 (`wechat-use send`)**：v1.9.1 起从 server-side profile API 拉适配数据，新版本由我们后端推送，**客户端不用升级**。如果 profile API 上没有当前 binary 指纹，会报 `unsupported WeChat build` —— 把 doctor 输出贴给 bot 我们登记。

## 我没看到我的问题

DM [@WechatCliBot](https://t.me/WechatCliBot)，附上：

1. `wechat-use doctor` 整段输出
2. 报错命令 + 完整错误信息
3. （如果是 init / send 问题）`================ 诊断信息 ================` 整段
4. WeChat 版本：System Settings → Apps → WeChat → 看 build 号

通常 1-12h 回复。
