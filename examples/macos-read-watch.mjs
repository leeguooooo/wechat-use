// macOS CLI example. No Bridge token or message subscription.
// The read check makes the local service read one File Transfer row and discard it.
import { spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const interval = 15 * 60_000
const cooldown = 6 * 60 * 60_000

function cli(args) {
  const command = process.env.WECHAT_READ_WATCH_CLI || join(homedir(), '.local/bin/wechat-use')
  if (!isAbsolute(command)) throw new Error('expected absolute CLI path')
  return spawnSync(command, args, {
    encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'ignore'],
  })
}

function inspect(run) {
  const result = run(['setup', '--json'])
  if (result.status !== 0) throw new Error('setup failed')
  const { stage, service: s, subscription, clone_ready } = JSON.parse(result.stdout)
  if (s.wechat_running === false || s.logged_in === false || s.account_matches === false ||
      s.wechat_busy === true || stage === 'read_pending' ||
      (s.initialization_state && s.initialization_state !== 'idle')) {
    return null
  }
  const h = s.read_health
  if (h.inflight === true || h.capture_busy === true) return null
  if (clone_ready !== true || subscription !== 'active' || s.daemon_owned !== true ||
      s.data_ready !== true || s.wechat_running !== true || s.logged_in !== true ||
      s.account_matches !== true || s.wechat_busy !== false || h.inflight !== false ||
      h.capture_busy !== false || s.initialization_state !== 'idle') {
    throw new Error('setup not ready')
  }
  return h
}

export function probe(run = cli) {
  try {
    const before = inspect(run)
    if (!before) return 'skipped'
    // On-demand snapshots can be idle. A session list cannot verify history readiness.
    const result = run(['setup', '--validate-read'])
    if (result.error || result.status == null) return 'error'
    const after = inspect(run)
    if (!after) return 'skipped'
    if (result.status === 0 && after.available === true && after.query_available === true) {
      return 'healthy'
    }
    if (result.status !== 0 && after.last_capture_refused === true &&
        after.capture_boundary === 'keys' && after.failures > before.failures) return 'keys'
    return 'unavailable'
  } catch {
    // The raw command output and exceptions may contain private local data.
    return 'error'
  }
}

function alert(code) {
  const message = {
    keys: '读取快照在密钥检查阶段被拒绝，请打开微信工具设置查看诊断。',
    unavailable: '读取快照连续验证失败，请查看微信工具设置。',
    error: '无法完成读取检查，请检查 CLI 安装、订阅和后台状态。',
  }[code]
  // Pass only a fixed message to the notification service.
  const result = spawnSync('/usr/bin/osascript', ['-e', 'display notification "' + message + '" with title "微信读取检查"'],
    { timeout: 10_000, stdio: 'ignore' })
  return !result.error && result.status === 0
}

export function createWatch({ retry = false, check = probe, wait = sleep, notify = alert, now = Date.now } = {}) {
  let failures = 0
  let nextAlert = 0
  return async function tick() {
    let status = check()
    if (status === 'unavailable' && retry && failures >= 2 && now() >= nextAlert) {
      await wait(60_000)
      status = check()
      if (status === 'healthy') status = 'recovered'
    }
    if (status === 'healthy' || status === 'recovered' || status === 'skipped') {
      failures = 0
      if (status !== 'skipped') nextAlert = 0
    } else if (++failures >= 3 && now() >= nextAlert) {
      if (!notify(status)) return status + ' notification_failed'
      nextAlert = now() + cooldown
    }
    return status
  }
}

async function main(args) {
  const watch = args.includes('--watch')
  const retry = args.includes('--retry')
  if (args.some(a => !['--watch', '--retry'].includes(a)) || (retry && !watch)) {
    console.error('Usage: node macos-read-watch.mjs [--watch [--retry]]')
    return 2
  }
  if (!watch) {
    const status = probe()
    console.log(status)
    return status === 'healthy' ? 0 : 1
  }
  const tick = createWatch({ retry })
  for (;;) {
    const start = Date.now()
    console.log(new Date(start).toISOString(), await tick())
    await sleep(Math.max(1000, interval - (Date.now() - start)))
  }
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  process.exitCode = await main(process.argv.slice(2))
}
