import assert from 'node:assert/strict'
import test from 'node:test'
import { createWatch, probe } from '../macos-read-watch.mjs'

function snapshot(health = {}, service = {}) {
  return {
    clone_ready: true,
    subscription: 'active',
    stage: 'read_data',
    service: {
      wechat_running: true, logged_in: true, account_matches: true,
      data_ready: true, daemon_owned: true, wechat_busy: false, initialization_state: 'idle',
      read_health: {
        available: false, query_available: false, capture_busy: false,
        inflight: false, failures: 0, last_capture_refused: false, ...health,
      },
      ...service,
    },
  }
}

const healthy = snapshot({ available: true, query_available: true })
const refused = snapshot({ failures: 1, last_capture_refused: true, capture_boundary: 'keys' })

function cli(...responses) {
  const calls = []
  const run = args => {
    calls.push(args)
    const result = responses.shift()
    return typeof result === 'number' ? { status: result } : { status: 0, stdout: JSON.stringify(result) }
  }
  return { run, calls }
}

test('idle snapshots are checked on demand, using only setup commands', () => {
  const fake = cli({ ...snapshot(), stage: 'read_on_demand' }, 0, healthy)
  assert.equal(probe(fake.run), 'healthy')
  assert.deepEqual(fake.calls, [['setup', '--json'], ['setup', '--validate-read'], ['setup', '--json']])
})

test('skip offline, mismatched, busy and pending targets', () => {
  for (const value of [
    snapshot({}, { logged_in: false }), snapshot({}, { account_matches: false }),
    snapshot({}, { wechat_busy: true }), snapshot({}, { initialization_state: 'running' }),
    snapshot({ inflight: true }), snapshot({ capture_busy: true }),
    { ...snapshot(), stage: 'read_pending' },
  ]) {
    const fake = cli(value)
    assert.equal(probe(fake.run), 'skipped')
    assert.equal(fake.calls.length, 1)
  }
})

test('both validation and the subsequent query status must succeed', () => {
  assert.equal(probe(cli(snapshot(), 0, snapshot()).run), 'unavailable')
  assert.equal(probe(cli(snapshot(), 1, healthy).run), 'unavailable')
  assert.equal(probe(cli(snapshot(), 1, refused).run), 'keys')
  assert.equal(probe(cli(refused, 1, refused).run), 'unavailable')
  assert.equal(probe(cli(snapshot(), 1, snapshot({ inflight: true })).run), 'skipped')
})

test('no raw CLI data leaks on malformed output or failed spawn', () => {
  for (const result of [{ status: 0, stdout: 'mock-private' }, { status: null }, { status: 0, stdout: '{}' }]) {
    assert.equal(probe(() => result), 'error')
  }
})

test('only consecutive failures count, notifications are throttled and reset after recovery', async () => {
  const results = ['keys', 'keys', 'skipped', 'keys', 'keys', 'keys', 'keys', 'healthy', 'keys', 'keys', 'keys']
  const alerts = []
  const run = createWatch({ check: () => results.shift(), notify: code => alerts.push(code) })
  for (let i = 0; i < 11; i++) await run()
  assert.deepEqual(alerts, ['keys', 'keys'])
})

test('opt-in retry rechecks the target after a delay and verifies recovery', async () => {
  const results = ['unavailable', 'unavailable', 'unavailable', 'healthy']
  const alerts = []
  const pauses = []
  const run = createWatch({ retry: true, check: () => results.shift(),
    wait: async ms => pauses.push(ms), notify: code => alerts.push(code) })
  await run()
  await run()
  assert.equal(await run(), 'recovered')
  assert.deepEqual(pauses, [60_000])
  assert.deepEqual(alerts, [])
})

test('persistent failure backs off for six hours and ordinary checks continue', async () => {
  let now = 0
  let checks = 0
  const alerts = []
  const run = createWatch({ retry: true, check: () => { checks++; return 'unavailable' },
    wait: async () => {}, now: () => now, notify: code => alerts.push(code) })
  for (let i = 0; i < 5; i++) await run()
  assert.equal(checks, 6)
  now += 6 * 3600_000
  await run()
  assert.equal(checks, 8)
  assert.deepEqual(alerts, ['unavailable', 'unavailable'])
})

test('no extra retry for key refusals or when the CLI is missing', async () => {
  for (const code of ['keys', 'error']) {
    const alerts = []
    const run = createWatch({ retry: true, check: () => code, wait: assert.fail, notify: v => alerts.push(v) })
    for (let i = 0; i < 3; i++) await run()
    assert.deepEqual(alerts, [code])
  }
})

test('an unsuccessful notification does not silence the next check', async () => {
  let attempts = 0
  const run = createWatch({ check: () => 'keys', notify: () => ++attempts > 1 })
  await run()
  await run()
  assert.equal(await run(), 'keys notification_failed')
  assert.equal(await run(), 'keys')
  await run()
  assert.equal(attempts, 2)
})

test('an offline target during a retry breaks the failure streak', async () => {
  const results = ['unavailable', 'unavailable', 'unavailable', 'skipped', 'unavailable']
  const run = createWatch({ retry: true, check: () => results.shift(), wait: async () => {}, notify: assert.fail })
  await run()
  await run()
  assert.equal(await run(), 'skipped')
  assert.equal(await run(), 'unavailable')
})

test('a symlinked entry point actually runs without revealing CLI stderr', async t => {
  const { mkdtempSync, symlinkSync, rmSync, writeFileSync } = await import('node:fs')
  const { spawnSync } = await import('node:child_process')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'read-watch-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const script = join(dir, 'watch.mjs')
  symlinkSync(new URL('../macos-read-watch.mjs', import.meta.url), script)
  const fake = join(dir, 'mock-cli')
  writeFileSync(fake, '#!/bin/sh\necho mock-private >&2\necho \'{"service":{"wechat_running":false}}\'\n', { mode: 0o700 })
  const result = spawnSync(process.execPath, [script], {
    encoding: 'utf8', env: { ...process.env, WECHAT_READ_WATCH_CLI: fake, WECHAT_USE_BIN: join(dir, 'launcher-backend') }, timeout: 5000,
  })
  assert.equal(result.status, 1)
  assert.equal(result.stdout.trim(), 'skipped')
  assert.equal(result.stderr, '')
})

test('source changes during verification can recover without a key refusal', async () => {
  const changed = snapshot({ last_query_refused: true, query_failure: { operation: 'source_changed', stage: 'after_check' } })
  const fake = cli(snapshot(), 1, changed, changed, 1, changed, changed, 1, changed, changed, 0, healthy)
  const run = createWatch({ retry: true, check: () => probe(fake.run), wait: async () => {}, notify: assert.fail })
  assert.equal(await run(), 'unavailable')
  assert.equal(await run(), 'unavailable')
  assert.equal(await run(), 'recovered')
})
