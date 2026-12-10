import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import {
  SHA,
  CONFIG,
  built,
  unpackLikeTheBridge,
  fakeSession,
  fakeArmadaPower,
  fakeSteamosctl,
  writtenPid,
  profileAskingApp,
  runHarness,
  running
} from './device-bundle-harness.ts'

/**
 * Power profiles run.sh switches and puts back, and what --cleanup puts back
 * after a run that was stopped. Apart from device-bundle.test.ts so the test
 * runner runs the files side by side.
 */
describe('device-bundle: power and cleanup', () => {
  test('run.sh switches to the profiles the app asks for, and only those', () => {
    const armada = fakeArmadaPower('balanced')
    const seen = join(mkdtempSync(join(tmpdir(), 'bundle-seen-')), 'answers')
    const { run, results, testRoot } = runHarness(
      unpackLikeTheBridge(built()),
      SHA,
      profileAskingApp(seen, ['performance', 'eco', 'balanced']),
      { PATH: `${armada}:${process.env.PATH}` }
    )
    assert.equal(run.status, 0, run.stderr)
    // Eco is not one the run measures, so it is never switched to.
    assert.equal(readFileSync(seen, 'utf8'), 'performance unchanged:performance balanced')
    const calls = readFileSync(join(armada, 'armada.log'), 'utf8').split('\n')
    assert.deepEqual(
      calls.filter((call) => call.startsWith('profile ')),
      ['profile performance', 'profile balanced']
    )
    assert.equal(readFileSync(join(armada, 'profile'), 'utf8'), 'balanced\n')
    assert.ok(!existsSync(join(testRoot, 'profile.json')))
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.equal(summary.checks[0].result, 'pass', summary.checks[0].reason)
  })

  test("run.sh puts the owner's profile back after the app has quit on another", () => {
    const armada = fakeArmadaPower('balanced')
    const seen = join(mkdtempSync(join(tmpdir(), 'bundle-seen-')), 'answers')
    const { run, testRoot } = runHarness(
      unpackLikeTheBridge(built()),
      SHA,
      profileAskingApp(seen, ['performance']),
      { PATH: `${armada}:${process.env.PATH}` }
    )
    assert.equal(run.status, 0, run.stderr)
    assert.equal(readFileSync(seen, 'utf8'), 'performance')
    assert.equal(readFileSync(join(armada, 'profile'), 'utf8'), 'balanced\n')
    assert.ok(!existsSync(join(testRoot, 'profile.json')))
  })

  test('run.sh answers unchanged, and switches nothing, without armada-power', () => {
    const seen = join(mkdtempSync(join(tmpdir(), 'bundle-seen-')), 'answers')
    const { run, results } = runHarness(
      unpackLikeTheBridge(built()),
      SHA,
      profileAskingApp(seen, ['performance'])
    )
    assert.equal(run.status, 0, run.stderr)
    assert.equal(readFileSync(seen, 'utf8'), 'unchanged:unknown')
    assert.match(
      readFileSync(join(results, 'logs/harness.log'), 'utf8'),
      /power profile: not recorded, so not switched/
    )
  })

  function deckPowerCheck(results: string) {
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    return summary.checks.find((check: { id: string }) => check.id === 'power.deck-profile')
  }

  test("on the Deck, run.sh sets each level through steamosctl, puts the owner's limit back and passes power.deck-profile", () => {
    const deck = fakeSteamosctl(12)
    const seen = join(mkdtempSync(join(tmpdir(), 'bundle-seen-')), 'answers')
    const root = mkdtempSync(join(tmpdir(), 'bundle-deck-facts-'))
    const put = (path: string, text: string) => {
      mkdirSync(join(root, path, '..'), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    put('sys/class/hwmon/hwmon2/name', 'nvme\n')
    put('sys/class/hwmon/hwmon2/power1_cap', '1\n')
    put('sys/class/hwmon/hwmon5/name', 'amdgpu\n')
    put('sys/class/hwmon/hwmon5/power1_cap', '6000000\n')
    put('sys/class/hwmon/hwmon5/power1_cap_max', '15000000\n')
    put('proc/101/comm', 'steam\n')
    put('proc/102/comm', 'steam\n')
    put('proc/103/comm', 'hhd\n')
    put('proc/104/comm', 'kate\n')
    put('proc/105/cmdline', 'hhd --secret\0')
    const { run, results, testRoot } = runHarness(
      unpackLikeTheBridge(built()),
      SHA,
      profileAskingApp(seen, ['performance', 'balanced']),
      {
        PATH: `${deck}:${process.env.PATH}`,
        GALLEON_DEVICE_PROFILE: 'deck',
        GALLEON_FACTS_ROOT: root
      }
    )
    assert.equal(run.status, 0, run.stderr)
    assert.equal(readFileSync(seen, 'utf8'), 'performance balanced')
    const sets = readFileSync(join(deck, 'steamosctl.log'), 'utf8')
      .split('\n')
      .filter((call) => call.startsWith('set-tdp-limit'))
    assert.equal(sets.length, 3, sets.join(', '))
    assert.equal(sets.at(-1), 'set-tdp-limit 12')
    assert.equal(readFileSync(join(deck, 'tdp'), 'utf8'), '12\n')
    assert.ok(!existsSync(join(testRoot, 'profile.json')))
    const check = deckPowerCheck(results)
    assert.equal(check.result, 'pass', check.reason)
    assert.deepEqual(check.metrics, {
      beforeWatts: 12,
      afterWatts: 12,
      levelsAsked: 2,
      levelsApplied: 2,
      seenWatts: 'performance:15 balanced:10',
      // The fake Steam has no shared context to ask about its own limit (ADR 0032).
      steamLimit: 'unavailable',
      downloadHandles: 0
    })
    // Asked before the app starts and again with each level, for the profile then in force.
    assert.equal(
      readFileSync(join(results, 'logs/harness.log'), 'utf8').match(
        /Steam's TDP limit: unavailable/g
      )?.length,
      3
    )
    // What steamos-manager offers and prints, to read the check against.
    const facts = readFileSync(join(results, 'logs/power-facts.txt'), 'utf8')
    assert.ok(facts.includes('== steamosctl get-tdp-limit\nTDP limit: 12\n(exit 0)'), facts)
    assert.ok(facts.includes('== steamosctl --help\n'), facts)
    // What else can hold the limit, each asked with a getter only.
    for (const getter of [
      'get-tdp-limit-max',
      'get-gpu-performance-level',
      'get-performance-profile',
      'list-low-power-download-mode-handles'
    ]) {
      assert.ok(facts.includes(`== steamosctl ${getter}\n`), getter)
    }
    // The GPU's caps from sysfs, only from the hwmon named amdgpu.
    assert.ok(facts.includes('== /sys/class/hwmon/hwmon5/power1_cap\n6000000'), facts)
    assert.ok(facts.includes('== /sys/class/hwmon/hwmon5/power1_cap_max\n15000000'), facts)
    assert.ok(facts.includes('== /sys/class/hwmon/hwmon5/power2_cap\n(unreadable)'), facts)
    assert.ok(!facts.includes('hwmon2'), facts)
    // Known managers of the limit by process name, counted; nothing else that runs.
    const managers = facts.split('== power managers running\n')[1] ?? ''
    assert.deepEqual(
      managers
        .trim()
        .split('\n')
        .map((line) => line.trim().split(/\s+/)),
      [
        ['1', 'hhd'],
        ['2', 'steam']
      ]
    )
    assert.ok(!facts.includes('kate') && !facts.includes('--secret'), facts)
    const calls = readFileSync(join(deck, 'steamosctl.log'), 'utf8').split('\n').filter(Boolean)
    assert.deepEqual(
      calls.filter((call) => call.startsWith('set-') && !call.startsWith('set-tdp-limit ')),
      [],
      'nothing but the limit is ever set'
    )
  })

  test('on the Deck, a limit something else holds over the put-back passes harness.run, drops the record and fails power.deck-profile', () => {
    // 4dd0617@deck: both levels took (performance, already in force, with no
    // set), then Steam's own TDP setting held 6 W over the put-back.
    const deck = fakeSteamosctl(15, { heldAfter: 1, heldWatts: 6 })
    const seen = join(mkdtempSync(join(tmpdir(), 'bundle-seen-')), 'answers')
    const { run, results, testRoot } = runHarness(
      unpackLikeTheBridge(built()),
      SHA,
      profileAskingApp(seen, ['performance', 'balanced']),
      { PATH: `${deck}:${process.env.PATH}`, GALLEON_DEVICE_PROFILE: 'deck' }
    )
    assert.equal(run.status, 0, run.stderr)
    assert.equal(readFileSync(seen, 'utf8'), 'performance balanced')
    const sets = readFileSync(join(deck, 'steamosctl.log'), 'utf8')
      .split('\n')
      .filter((call) => call.startsWith('set-tdp-limit'))
    assert.equal(sets.at(-1), 'set-tdp-limit 15')
    assert.ok(!existsSync(join(testRoot, 'profile.json')))
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.equal(summary.checks[0].id, 'harness.run')
    assert.equal(summary.checks[0].result, 'pass', summary.checks[0].reason)
    assert.match(
      readFileSync(join(results, 'logs/harness.log'), 'utf8'),
      /the limit is held at 6 W by something else/
    )
    const check = deckPowerCheck(results)
    assert.deepEqual([check.result, check.reason], ['fail', 'limit-not-restored'])
    assert.deepEqual([check.metrics.beforeWatts, check.metrics.afterWatts], [15, 6])
  })

  test("on the Deck, Steam's low-power download mode leaves every limit alone and fails power.deck-profile as download-mode", () => {
    // f270ea0@deck: Steam held a handle on steamos-manager's low-power
    // download mode, which drops every set and holds the limit at 6 W.
    const deck = fakeSteamosctl(6, undefined, 1)
    const seen = join(mkdtempSync(join(tmpdir(), 'bundle-seen-')), 'answers')
    const { run, results, testRoot } = runHarness(
      unpackLikeTheBridge(built()),
      SHA,
      profileAskingApp(seen, ['performance', 'balanced']),
      { PATH: `${deck}:${process.env.PATH}`, GALLEON_DEVICE_PROFILE: 'deck' }
    )
    assert.equal(run.status, 0, run.stderr)
    assert.equal(readFileSync(seen, 'utf8'), 'unchanged:6W unchanged:6W')
    const calls = readFileSync(join(deck, 'steamosctl.log'), 'utf8').split('\n')
    assert.deepEqual(
      calls.filter((call) => call.startsWith('set-')),
      [],
      'no limit is set while the mode holds it'
    )
    assert.ok(!existsSync(join(testRoot, 'profile.json')))
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.equal(summary.checks[0].id, 'harness.run')
    assert.equal(summary.checks[0].result, 'pass', summary.checks[0].reason)
    const log = readFileSync(join(results, 'logs/harness.log'), 'utf8')
    assert.match(log, /low-power download mode holds the limit at 6 W, so the run sets no level/)
    // Steam's own limit is not switched for a run that sets nothing.
    assert.doesNotMatch(log, /Steam's TDP limit/)
    const check = deckPowerCheck(results)
    assert.deepEqual([check.result, check.reason], ['fail', 'download-mode'])
    assert.equal(check.metrics.downloadHandles, 1)
    // The handles as steamos-manager lists them, to read the check against.
    const facts = readFileSync(join(results, 'logs/power-facts.txt'), 'utf8')
    assert.ok(
      facts.includes('== steamosctl list-low-power-download-mode-handles\nSteam: 1\n(exit 0)'),
      facts
    )
  })

  test('power.deck-profile is reported only on the Deck', () => {
    const deck = fakeSteamosctl(12)
    const seen = join(mkdtempSync(join(tmpdir(), 'bundle-seen-')), 'answers')
    const nova = runHarness(
      unpackLikeTheBridge(built()),
      SHA,
      profileAskingApp(seen, ['performance']),
      { PATH: `${deck}:${process.env.PATH}`, GALLEON_DEVICE_PROFILE: 'nova' }
    )
    assert.equal(nova.run.status, 0, nova.run.stderr)
    assert.equal(deckPowerCheck(nova.results), undefined)
    // Steam's own limit is only the Deck's to switch.
    assert.doesNotMatch(
      readFileSync(join(nova.results, 'logs/harness.log'), 'utf8'),
      /Steam's TDP limit/
    )
  })

  test("a rerun of the same build that switched nothing never reports the last run's power.deck-profile", () => {
    const bundle = unpackLikeTheBridge(built())
    const deck = fakeSteamosctl(12)
    const seen = join(mkdtempSync(join(tmpdir(), 'bundle-seen-')), 'answers')
    const testRoot = mkdtempSync(join(tmpdir(), 'bundle-testroot-'))
    const first = runHarness(bundle, SHA, profileAskingApp(seen, ['performance']), {
      PATH: `${deck}:${process.env.PATH}`,
      GALLEON_DEVICE_PROFILE: 'deck',
      GALLEON_TEST_ROOT: testRoot
    })
    assert.equal(deckPowerCheck(first.results).result, 'pass')
    // The same build again, with steamos-manager's client gone: nothing is
    // recorded or switched, so there is nothing to pass.
    const again = runHarness(bundle, SHA, profileAskingApp(seen, ['performance']), {
      GALLEON_DEVICE_PROFILE: 'deck',
      GALLEON_TEST_ROOT: testRoot
    })
    assert.equal(again.run.status, 0, again.run.stderr)
    const check = deckPowerCheck(again.results)
    assert.deepEqual([check.result, check.reason], ['skip', 'not-recorded'])
  })

  test('run.sh fails harness.run and keeps the record when the profile cannot be put back', () => {
    const armada = fakeArmadaPower('balanced')
    writeFileSync(join(armada, 'armada.break-after'), '')
    const seen = join(mkdtempSync(join(tmpdir(), 'bundle-seen-')), 'answers')
    const { run, results, testRoot } = runHarness(
      unpackLikeTheBridge(built()),
      SHA,
      profileAskingApp(seen, ['performance']),
      { PATH: `${armada}:${process.env.PATH}` }
    )
    assert.equal(run.status, 0, run.stderr)
    const [check] = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8')).checks
    assert.deepEqual(
      [check.result, check.reason],
      ['fail', 'the power profile could not be put back as it was']
    )
    assert.deepEqual(JSON.parse(readFileSync(join(testRoot, 'profile.json'), 'utf8')), {
      profile: 'balanced'
    })
  })

  test('run.sh --cleanup puts back the profile a stopped run left, and keeps it while it cannot', () => {
    const bundle = unpackLikeTheBridge(built())
    const armada = fakeArmadaPower('performance')
    const testRoot = mkdtempSync(join(tmpdir(), 'bundle-testroot-'))
    writeFileSync(join(testRoot, 'profile.json'), '{"profile": "balanced"}')
    const cleanup = () =>
      spawnSync('/bin/sh', [join(bundle, 'run.sh'), '--cleanup'], {
        env: { PATH: `${armada}:${process.env.PATH}`, GALLEON_TEST_ROOT: testRoot }
      })
    writeFileSync(join(armada, 'armada.broken'), '')
    assert.equal(cleanup().status, 1)
    assert.ok(existsSync(join(testRoot, 'profile.json')))
    rmSync(join(armada, 'armada.broken'))
    assert.equal(cleanup().status, 0)
    assert.equal(readFileSync(join(armada, 'profile'), 'utf8'), 'balanced\n')
    assert.ok(!existsSync(join(testRoot, 'profile.json')))
  })

  test('a pid file launch.sh has created but not yet written is waited out', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'bundle-pid-')), 'app.pid')
    writeFileSync(file, '')
    const writer = spawn('/bin/sh', ['-c', `sleep 0.3; echo 4242 >"${file}"`], { stdio: 'ignore' })
    try {
      assert.equal(writtenPid(file), 4242)
    } finally {
      writer.kill()
    }
  })

  test('run.sh --cleanup stops an app a killed run left running, before the sound comes back', () => {
    const bundle = unpackLikeTheBridge(built())
    const session = fakeSession()
    const testRoot = mkdtempSync(join(tmpdir(), 'bundle-testroot-'))
    const testDir = join(testRoot, SHA)
    const home = join(testDir, 'home')
    mkdirSync(home, { recursive: true })
    for (const name of ['launch.sh', 'current.py', 'launched.py']) {
      copyFileSync(join(bundle, name), join(testRoot, name))
    }
    const seen = mkdtempSync(join(tmpdir(), 'bundle-seen-'))
    // An app that runs until stopped, and says whether the sound was still
    // off when it was.
    const app = join(testDir, 'Galleon-arm64.AppImage')
    writeFileSync(
      app,
      '#!/bin/sh\n' +
        `trap '[ -e "${join(session, 'muted')}" ] && echo muted >"${join(seen, 'stopped')}"; exit 0' TERM\n` +
        'while :; do sleep 0.1; done\n'
    )
    chmodSync(app, 0o755)
    const env = { PATH: `${session}:${process.env.PATH}`, GALLEON_TEST_ROOT: testRoot }
    execFileSync(
      'python3',
      [join(bundle, 'audio.py'), 'mute', '--state', join(testRoot, 'audio.json')],
      { env }
    )
    execFileSync('python3', [
      join(bundle, 'current.py'),
      'write',
      '--test-root',
      testRoot,
      '--appimage',
      app,
      '--home',
      home,
      '--results',
      join(testDir, 'results'),
      '--sha',
      SHA,
      '--budget',
      '60'
    ])
    // Steam starts the shortcut; the run that asked is gone.
    const launcher = spawn('/bin/sh', [join(testRoot, 'launch.sh')], {
      stdio: 'ignore',
      detached: true
    })
    launcher.unref()
    const launched = join(home, 'launch')
    const pid = writtenPid(join(launched, 'app.pid'))
    const run = spawnSync('/bin/sh', [join(bundle, 'run.sh'), '--cleanup'], {
      env: { ...env, GALLEON_TEST_DIR: testDir }
    })
    assert.equal(run.status, 0, String(run.stderr))
    assert.ok(!running(pid), `pid ${pid} still runs`)
    assert.equal(readFileSync(join(seen, 'stopped'), 'utf8'), 'muted\n')
    assert.equal(readFileSync(join(launched, 'exit'), 'utf8'), '0\n')
    assert.ok(!existsSync(join(session, 'muted')))
  })

  test('run.sh --cleanup leaves alone a pid recorded on another boot', () => {
    const bundle = unpackLikeTheBridge(built())
    const testDir = join(mkdtempSync(join(tmpdir(), 'bundle-testroot-')), SHA)
    const launched = join(testDir, 'home/launch')
    mkdirSync(launched, { recursive: true })
    const other = spawn('/bin/sh', ['-c', 'while :; do sleep 0.1; done'], { stdio: 'ignore' })
    const start = readFileSync(`/proc/${other.pid}/stat`, 'utf8').split(') ')[1].split(' ')[19]
    writeFileSync(join(launched, 'app.pid'), `${other.pid}\n`)
    writeFileSync(
      join(launched, 'app.id'),
      `${other.pid} 00000000-0000-0000-0000-000000000000 ${start}\n`
    )
    const run = spawnSync('/bin/sh', [join(bundle, 'run.sh'), '--cleanup'], {
      env: { PATH: process.env.PATH, GALLEON_TEST_DIR: testDir }
    })
    const alive = (() => {
      try {
        process.kill(other.pid!, 0)
        return true
      } catch {
        return false
      }
    })()
    other.kill('SIGKILL')
    assert.equal(run.status, 0, String(run.stderr))
    assert.ok(alive, 'a process not recorded on this boot is never signalled')
  })

  test('run.sh --cleanup removes the launch request a stopped run left', () => {
    const bundle = unpackLikeTheBridge(built())
    const testRoot = mkdtempSync(join(tmpdir(), 'bundle-testroot-'))
    writeFileSync(join(testRoot, 'current.json'), '{}')
    const run = spawnSync('/bin/sh', [join(bundle, 'run.sh'), '--cleanup'], {
      env: { PATH: process.env.PATH, GALLEON_TEST_ROOT: testRoot }
    })
    assert.equal(run.status, 0)
    assert.ok(!existsSync(join(testRoot, 'current.json')))
  })

  test('run.sh --cleanup still puts back a config when the launch request cannot be removed', () => {
    const bundle = unpackLikeTheBridge(built())
    const home = mkdtempSync(join(tmpdir(), 'bundle-owner-'))
    const config = join(home, CONFIG)
    mkdirSync(join(config, '..'), { recursive: true })
    writeFileSync(config, 'Volume=100\n')
    const testDir = mkdtempSync(join(tmpdir(), 'bundle-testdir-'))
    execFileSync('python3', [
      join(bundle, 'ownerstate.py'),
      '--home',
      home,
      'backup',
      join(testDir, 'owner-state/backup')
    ])
    writeFileSync(config, 'Volume=0\n')
    const testRoot = mkdtempSync(join(tmpdir(), 'bundle-testroot-'))
    mkdirSync(join(testRoot, 'current.json'))
    const run = spawnSync('/bin/sh', [join(bundle, 'run.sh'), '--cleanup'], {
      env: {
        PATH: process.env.PATH,
        HOME: home,
        GALLEON_TEST_DIR: testDir,
        GALLEON_TEST_ROOT: testRoot
      }
    })
    assert.equal(run.status, 1)
    assert.equal(readFileSync(config, 'utf8'), 'Volume=100\n')
    assert.ok(!existsSync(join(testDir, 'owner-state/backup')))
  })

  test('run.sh writes no launch request and fails harness.run when it cannot be written', () => {
    const testRoot = mkdtempSync(join(tmpdir(), 'bundle-testroot-'))
    // A folder where the request's temporary file goes makes the write fail.
    mkdirSync(join(testRoot, 'current.json.tmp'))
    const { run, results } = runHarness(unpackLikeTheBridge(built()), SHA, true, {
      GALLEON_TEST_ROOT: testRoot
    })
    assert.equal(run.status, 0, run.stderr)
    const check = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8')).checks[0]
    assert.deepEqual(
      [check.result, check.reason],
      ['fail', 'the launch request could not be written']
    )
    assert.ok(!existsSync(join(testRoot, 'current.json')))
  })

  test('run.sh --cleanup puts back a config from the backup a stopped run left', () => {
    const bundle = unpackLikeTheBridge(built())
    const home = mkdtempSync(join(tmpdir(), 'bundle-owner-'))
    const config = join(home, CONFIG)
    mkdirSync(join(config, '..'), { recursive: true })
    writeFileSync(config, 'Volume=100\n')
    const testDir = mkdtempSync(join(tmpdir(), 'bundle-testdir-'))
    execFileSync('python3', [
      join(bundle, 'ownerstate.py'),
      '--home',
      home,
      'backup',
      join(testDir, 'owner-state/backup')
    ])
    writeFileSync(config, 'Volume=0\n')
    const run = spawnSync('/bin/sh', [join(bundle, 'run.sh'), '--cleanup'], {
      env: { PATH: process.env.PATH, HOME: home, GALLEON_TEST_DIR: testDir }
    })
    assert.equal(run.status, 0)
    assert.equal(readFileSync(config, 'utf8'), 'Volume=100\n')
  })

  test('run.sh --cleanup is safe to run at any time', () => {
    const bundle = unpackLikeTheBridge(built())
    const run = spawnSync('/bin/sh', [join(bundle, 'run.sh'), '--cleanup'], {
      env: { PATH: process.env.PATH }
    })
    assert.equal(run.status, 0)
  })
})
