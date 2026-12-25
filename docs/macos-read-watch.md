# macOS 定时检查读取快照

微信已登录、会话列表能更新时，聊天记录查询仍可能失败。这个[独立示例](../examples/macos-read-watch.mjs)调用工具自带的读取验证，适合想在下次查询前发现故障的人。验证时，后台会在本机读取文件传输助手的最多一条记录，读完即丢弃，不输出也不保存。它不会发送消息、启动消息监听或执行初始化。

## 先检查一次

适用于 macOS、Node.js 18 及以上、已配置的专用微信。示例使用 `~/.local/bin/wechat-use`，按 1.19.44 的设置状态字段判断。自定义安装路径可用环境变量 `WECHAT_READ_WATCH_CLI` 指定可执行文件的绝对路径。不要用 `WECHAT_USE_BIN`，它是 `wechat-use` 启动器自己的设置。无需安装 npm 包、配置 Bridge 或提供令牌。在仓库根目录运行：

```sh
node examples/macos-read-watch.mjs
```

每次先检查 `setup --json`。允许检查时运行一次 `setup --validate-read`，再检查后台状态。按需读取在空闲时可以没有快照，因此首次看到快照不可用时仍要验证。验证会使用本机磁盘和 CPU。

| 输出 | 含义 |
|---|---|
| `healthy` | 验证通过，后台报告快照和查询均可用。不能据此推断历史消息完整或实时订阅正常。 |
| `skipped` | 微信未运行、未登录、账号不符、正在初始化或读锁繁忙等。稍后再查。 |
| `keys` | 验证失败，期间后台拒绝次数增加，最近一次拒绝位于密钥检查阶段。不能据此确定是哪个分片导致的。 |
| `unavailable` | 快照验证失败，或验证后仍不能查询。 |
| `error` | CLI 执行异常、必要状态缺失或环境未就绪。检查安装、订阅和后台状态。 |

单次检查只有 `healthy` 返回退出码 0。脚本只输出固定状态，持续运行时附加时间，不转发 CLI 的原始输出。

## 持续运行

```sh
node examples/macos-read-watch.mjs --watch
# 或者选择额外重试
node examples/macos-read-watch.mjs --watch --retry
```

只选一种方式运行。启动时立即检查，之后每 15 分钟检查一次。按 Ctrl+C 退出。连续三次失败后请求 macOS 通知，六小时内不重复提醒。跳过会中断连续计数，成功会清除提醒冷却。状态只保存在进程内，重启示例会重新计数。通知命令失败时在检查结果后附加 `notification_failed`，下次检查仍失败会再尝试通知。通知是否显示取决于系统权限和专注模式。

加上 `--retry` 后，达到提醒条件且本次为 `unavailable` 时，先等 60 秒，再重新检查登录、忙碌状态和快照。复查通过显示 `recovered`，没有恢复才提醒。冷却期间仍按时检查。遇到 `keys` 或 `error` 时不额外重试。持续失败请打开微信工具设置查看诊断，公开反馈前按[贡献指南](../CONTRIBUTING.md)移除真实数据。

## 可选：登录时启动

先结束前台示例。在仓库根目录执行以下命令，将独立副本安装到当前用户目录。需要 Python 3 来生成 plist。已有同名文件时停止，避免覆盖。若更新 Node.js 后路径改变，请先卸载再安装。

```sh
(
  set -eu
  umask 077
  label=local.wechat-use.macos-read-watch
  file="$HOME/Library/LaunchAgents/$label.plist"
  script="$HOME/.local/share/$label.mjs"
  mkdir -p "$HOME/Library/LaunchAgents" "$HOME/.local/share"
  python3 - "$file" "$script" "$label" "$(command -v node)" <<'PY'
import pathlib, plistlib, sys
file, script, label, node = sys.argv[1:]
if not pathlib.Path(node).is_absolute() or pathlib.Path(file).exists():
    sys.exit("请确认 Node.js 路径并检查是否已安装")
source = pathlib.Path("examples/macos-read-watch.mjs").read_bytes()
with open(script, "xb") as out:
    out.write(source)
with open(file, "xb") as out:
    plistlib.dump(dict(Label=label, RunAtLoad=True,
                       ProgramArguments=[node, script, "--watch"]), out)
PY
  plutil -lint "$file"
  launchctl bootstrap "gui/$(id -u)" "$file"
  launchctl print "gui/$(id -u)/$label"
)
```

上面的登录任务使用默认 CLI 路径，不继承终端配置。如需额外重试，在安装前将参数列表末尾的 `"--watch"` 改为 `"--watch", "--retry"`。确认 `launchctl print` 输出中进程处于运行状态。电脑睡眠期间不会按时检查。若进程退出，可用 `launchctl kickstart "gui/$(id -u)/local.wechat-use.macos-read-watch"` 重新启动。

若安装中途退出，先用上面的 `launchctl print` 检查任务。确认任务不存在且文件是本次安装新建的，才可单独移除下方列出的残留文件，再重新安装。

只在使用上方命令安装后执行以下卸载步骤。先确认卸载目标是本示例，停止任务后再移除两个文件：

```sh
label=local.wechat-use.macos-read-watch
launchctl bootout "gui/$(id -u)/$label" &&
  rm "$HOME/Library/LaunchAgents/$label.plist" "$HOME/.local/share/$label.mjs"
```
