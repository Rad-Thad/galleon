import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import {
  SHA,
  CONFIG,
  built,
  unpackLikeTheBridge,
  fakeSession,
  APPID,
  withShortcut,
  selfTestApp,
  runHarness
} from './device-bundle-harness.ts'

/**
 * The Deck's TV, its sound and the start through Steam while run.sh runs the
 * app. Apart from device-bundle.test.ts so the test runner runs the files side
 * by side.
 */
describe('device-bundle: screen, sound and start', () => {
  /** A fake /sys with one external connector (and the internal one, never judged) in `dpms`. */
  function drmRoot(dpms: string | null) {
    const root = mkdtempSync(join(tmpdir(), 'bundle-drm-'))
    const connectors: [string, string, string][] = [['card1-eDP-1', 'connected', 'Off']]
    if (dpms !== null) connectors.push(['card1-DP-1', 'connected', dpms])
    connectors.push(['card1-HDMI-A-1', 'disconnected', 'On'])
    for (const [name, status, state] of connectors) {
      const dir = join(root, 'sys/class/drm', name)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'status'), `${status}\n`)
      writeFileSync(join(dir, 'dpms'), `${state}\n`)
    }
    return { root, dpms: join(root, 'sys/class/drm/card1-DP-1/dpms') }
  }

  /** Stands in for the bridge: once run.sh asks for the screen back, the TV comes on. */
  function wakesOnRelease(release: string, dpms: string) {
    return spawn(
      'python3',
      [
        '-I',
        '-c',
        'import os, sys, time\n' +
          'for _ in range(600):\n' +
          '    if os.path.exists(sys.argv[1]):\n' +
          '        open(sys.argv[2], "w").write("On\\n"); break\n' +
          '    time.sleep(0.05)\n',
        release,
        dpms
      ],
      { stdio: 'ignore' }
    )
  }

  const appThatRuns = '#!/bin/sh\nsleep 0.5\n'

  function screenCheck(results: string) {
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    return summary.checks.find((check: { id: string }) => check.id === 'deck.screen-dark')
  }

  test('run.sh passes deck.screen-dark when the TV slept while the app ran and woke after', () => {
    const { root, dpms } = drmRoot('Off')
    const release = join(mkdtempSync(join(tmpdir(), 'bundle-release-')), 'screen-release')
    const waker = wakesOnRelease(release, dpms)
    const { run, results } = runHarness(unpackLikeTheBridge(built()), SHA, appThatRuns, {
      GALLEON_FACTS_ROOT: root,
      GALLEON_DEVICE_PROFILE: 'deck',
      GALLEON_SCREEN_DARK: '1',
      GALLEON_SCREEN_RELEASE: release,
      GALLEON_SCREEN_WAKES: '1',
      GALLEON_SCREEN_WAKE_WAIT_SECONDS: '10'
    })
    waker.kill()
    assert.equal(run.status, 0, run.stderr)
    const check = screenCheck(results)
    assert.equal(check.result, 'pass', check.reason)
    assert.equal(check.metrics.darkPercent, 100)
    assert.equal(check.metrics.woken, 'yes')
    assert.ok(check.metrics.samples > 0)
    assert.ok(existsSync(release), 'the bridge was asked for the screen back')
  })

  test('a shortcut without an app fails the run and cannot count as a dark-screen pass', () => {
    const bundle = unpackLikeTheBridge(built())
    // The shortcut has already marked its start when Linux refuses setup.
    writeFileSync(
      join(bundle, 'launched.py'),
      'import sys\nif sys.argv[1] == "run": raise PermissionError\n'
    )
    const { run, results, testDir } = runHarness(bundle, SHA, true, {
      GALLEON_FACTS_ROOT: drmRoot('Off').root,
      GALLEON_DEVICE_PROFILE: 'deck',
      GALLEON_SCREEN_DARK: '1'
    })
    assert.equal(run.status, 0, run.stderr)
    assert.ok(existsSync(join(testDir, 'home/launch/started')))
    assert.ok(!existsSync(join(testDir, 'home/launch/app.pid')))
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.equal(summary.checks[0].result, 'fail')
    assert.equal(summary.checks[0].reason, 'the shortcut did not start the test app')
    const check = screenCheck(results)
    assert.deepEqual([check.result, check.reason], ['skip', 'app-not-started'])
  })

  test('a TV lit during the signal grace period still counts against the run', () => {
    const { root, dpms } = drmRoot('Off')
    const app = `#!/bin/sh
trap 'trap "" TERM; echo On >"${dpms}"; sleep 2; exit 0' TERM
while :; do sleep 0.05; done
`
    const { run, results } = runHarness(unpackLikeTheBridge(built()), SHA, app, {
      DEVICE_TEST_BUDGET_SECONDS: '124',
      GALLEON_STOP_WAIT_SECONDS: '3',
      GALLEON_FACTS_ROOT: root,
      GALLEON_DEVICE_PROFILE: 'deck',
      GALLEON_SCREEN_DARK: '1'
    })
    assert.equal(run.status, 0, run.stderr)
    const check = screenCheck(results)
    assert.equal(check.result, 'fail')
    assert.equal(check.reason, 'the screen was awake while the app ran')
  })

  test('run.sh fails deck.screen-dark when the TV was on while the app ran, or never woke', () => {
    const bundle = unpackLikeTheBridge(built())
    const lit = drmRoot('On')
    const release = join(mkdtempSync(join(tmpdir(), 'bundle-release-')), 'screen-release')
    const awake = runHarness(bundle, SHA, appThatRuns, {
      GALLEON_FACTS_ROOT: lit.root,
      GALLEON_DEVICE_PROFILE: 'deck',
      GALLEON_SCREEN_DARK: '1',
      GALLEON_SCREEN_RELEASE: release,
      GALLEON_SCREEN_WAKES: '1'
    })
    assert.deepEqual(
      [screenCheck(awake.results).result, screenCheck(awake.results).reason],
      ['fail', 'the screen was awake while the app ran']
    )
    const dark = drmRoot('Off')
    const asleep = runHarness(bundle, SHA, appThatRuns, {
      GALLEON_FACTS_ROOT: dark.root,
      GALLEON_DEVICE_PROFILE: 'deck',
      GALLEON_SCREEN_DARK: '1',
      GALLEON_SCREEN_RELEASE: release,
      GALLEON_SCREEN_WAKES: '1',
      GALLEON_SCREEN_WAKE_WAIT_SECONDS: '1'
    })
    assert.deepEqual(
      [screenCheck(asleep.results).result, screenCheck(asleep.results).reason],
      ['fail', 'the screen was not woken after the run']
    )
    // A screen the owner's daemon had asleep before the run stays asleep.
    const kept = runHarness(bundle, SHA, appThatRuns, {
      GALLEON_FACTS_ROOT: drmRoot('Off').root,
      GALLEON_DEVICE_PROFILE: 'deck',
      GALLEON_SCREEN_DARK: '1',
      GALLEON_SCREEN_RELEASE: release,
      GALLEON_SCREEN_WAKES: '0'
    })
    assert.equal(screenCheck(kept.results).result, 'pass')
    assert.equal(screenCheck(kept.results).metrics.woken, null)
  })

  test('deck.screen-dark is a skip on the Deck unless the bridge darkened a connected screen, and absent elsewhere', () => {
    const bundle = unpackLikeTheBridge(built())
    const deck = runHarness(bundle, SHA, appThatRuns, { GALLEON_DEVICE_PROFILE: 'deck' })
    assert.deepEqual(
      [screenCheck(deck.results).result, screenCheck(deck.results).reason],
      ['skip', 'not-darkened']
    )
    // The Nova's results stay as bridge 1 left them.
    const nova = runHarness(bundle, SHA, appThatRuns, { GALLEON_DEVICE_PROFILE: 'nova' })
    assert.equal(nova.run.status, 0, nova.run.stderr)
    assert.equal(screenCheck(nova.results), undefined)
    const none = runHarness(bundle, SHA, appThatRuns, {
      GALLEON_FACTS_ROOT: drmRoot(null).root,
      GALLEON_DEVICE_PROFILE: 'deck',
      GALLEON_SCREEN_DARK: '1',
      GALLEON_SCREEN_WAKES: '1'
    })
    assert.deepEqual(
      [screenCheck(none.results).result, screenCheck(none.results).reason],
      ['skip', 'no-external-screen']
    )
    const older = runHarness(bundle, SHA, appThatRuns)
    assert.equal(older.run.status, 0, older.run.stderr)
    assert.equal(screenCheck(older.results), undefined)
  })

  test('run.sh mutes the sound while it runs and puts it back', () => {
    const session = fakeSession()
    const seen = join(mkdtempSync(join(tmpdir(), 'bundle-seen-')), 'muted')
    // armada-power is called mid-run, after the mute.
    const bin = mkdtempSync(join(tmpdir(), 'bundle-bin-'))
    writeFileSync(
      join(bin, 'armada-power'),
      `#!/bin/sh\n[ -e '${join(session, 'muted')}' ] && : >'${seen}'\nexit 0\n`
    )
    chmodSync(join(bin, 'armada-power'), 0o755)
    const { run, results, testRoot } = runHarness(
      unpackLikeTheBridge(built()),
      SHA,
      true,
      { PATH: `${bin}:${process.env.PATH}` },
      session
    )
    assert.equal(run.status, 0, run.stderr)
    assert.ok(existsSync(seen), 'the sound was not muted during the run')
    assert.ok(!existsSync(join(session, 'muted')))
    assert.equal(readFileSync(join(session, 'wpctl.log'), 'utf8').match(/^set-volume/m), null)
    assert.ok(!existsSync(join(testRoot, 'audio.json')))
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.equal(summary.checks[0].result, 'pass')
    assert.ok(summary.notes.includes('audio: muted and put back'), summary.notes.join('; '))
  })

  test('run.sh starts the app through steam://, muted, and waits for it to quit', () => {
    const session = fakeSession()
    const seen = mkdtempSync(join(tmpdir(), 'bundle-seen-'))
    // The app notes whether the sound was off and which home it was given.
    const app =
      '#!/bin/sh\n' +
      `[ -e '${join(session, 'muted')}' ] && echo muted >'${join(seen, 'sound')}'\n` +
      `echo "$GALLEON_HOME" >'${join(seen, 'home')}'\n`
    const { run, results, testDir } = runHarness(
      unpackLikeTheBridge(built()),
      SHA,
      app,
      {},
      session
    )
    assert.equal(run.status, 0, run.stderr)
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.equal(summary.checks[0].result, 'pass', summary.checks[0].reason)
    // An app that writes no summary leaves its checks unrun.
    assert.equal(summary.status, 'partial')
    assert.ok(summary.notes.includes('app: exited 0'), summary.notes.join('; '))
    assert.ok(summary.notes.includes('app summary: wrote no summary'), summary.notes.join('; '))
    const gameid = (BigInt(APPID) << 32n) | 0x02000000n
    // The app's exit left Steam on the shortcut's page; the run sent it back.
    assert.equal(
      readFileSync(join(session, 'steam.log'), 'utf8'),
      `steam://rungameid/${gameid}\nsteam://open/games\n`
    )
    assert.equal(readFileSync(join(session, 'route'), 'utf8'), '/library/home\n')
    assert.equal(readFileSync(join(seen, 'sound'), 'utf8'), 'muted\n')
    assert.equal(readFileSync(join(seen, 'home'), 'utf8'), `${join(testDir, 'home')}\n`)
    assert.match(readFileSync(join(results, 'logs/harness.log'), 'utf8'), /started through steam/)
    assert.ok(!existsSync(join(session, 'muted')))
  })

  test('run.sh fails harness.run when Steam stays on the game it started', () => {
    const session = fakeSession()
    writeFileSync(join(session, 'steam.stuck'), '')
    const { run, results } = runHarness(
      unpackLikeTheBridge(built()),
      SHA,
      selfTestApp(),
      { GALLEON_LIBRARY_WAIT_SECONDS: '1', GALLEON_LIBRARY_ASK_SECONDS: '1' },
      session
    )
    assert.equal(run.status, 0, run.stderr)
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.deepEqual(
      [summary.checks[0].result, summary.checks[0].reason],
      ['fail', 'Steam was not left at its library']
    )
    assert.equal(summary.checks[1].result, 'pass')
    assert.match(readFileSync(join(session, 'steam.log'), 'utf8'), /^steam:\/\/open\/games$/m)
    assert.match(
      readFileSync(join(results, 'logs/harness.log'), 'utf8'),
      /"route": "\/library\/app\/3060399406", "library": false/
    )
  })

  test('run.sh asks for the library only once Steam has left the quitting game', () => {
    // Device run 81bf90e: Steam still showed the running game's screen when
    // the library was asked for, then moved to the game's page and stayed.
    const session = fakeSession()
    writeFileSync(join(session, 'steam.closing'), '2')
    const { run, results } = runHarness(
      unpackLikeTheBridge(built()),
      SHA,
      selfTestApp(),
      { GALLEON_LIBRARY_WAIT_SECONDS: '8', GALLEON_LIBRARY_ASK_SECONDS: '1' },
      session
    )
    assert.equal(run.status, 0, run.stderr)
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.equal(summary.checks[0].result, 'pass', summary.checks[0].reason)
    assert.equal(readFileSync(join(session, 'route'), 'utf8'), '/library/home\n')
    assert.match(
      readFileSync(join(results, 'logs/harness.log'), 'utf8'),
      /"route": "\/library\/app\/3060399406", "library": false\}\n(.*\n)*\{"route": "\/library\/home", "library": true\}/
    )
  })

  test('run.sh exits 20 when the player stopped the app, with the harness checks passing', () => {
    const app = selfTestApp({ status: 'aborted-by-user', reason: 'aborted-by-user' })
    const { run, results } = runHarness(unpackLikeTheBridge(built()), SHA, app)
    assert.equal(run.status, 20, run.stderr)
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.deepEqual([summary.status, summary.checks[0].result], ['aborted-by-user', 'pass'])
  })

  test('run.sh leaves out an app summary for another commit, and the run is partial', () => {
    const { run, results } = runHarness(
      unpackLikeTheBridge(built()),
      SHA,
      selfTestApp({ sha: 'b'.repeat(40) })
    )
    assert.equal(run.status, 0, run.stderr)
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.equal(summary.status, 'partial')
    assert.equal(summary.checks.length, 3)
    assert.ok(
      summary.notes.includes('app summary: summary is for another commit'),
      summary.notes.join('; ')
    )
  })

  test('run.sh skips before the start when Game Mode ends after the setup, and undoes it', () => {
    const session = fakeSession()
    const bin = mkdtempSync(join(tmpdir(), 'bundle-bin-'))
    // armada-power is read after the mute and before the start, which is
    // when the owner takes the device back here.
    writeFileSync(join(bin, 'armada-power'), `#!/bin/sh\n: >'${join(session, 'inactive')}'\n`)
    chmodSync(join(bin, 'armada-power'), 0o755)
    const seen = mkdtempSync(join(tmpdir(), 'bundle-seen-'))
    const app = `#!/bin/sh\necho ran >'${join(seen, 'ran')}'\n`
    const { run, results, testDir, testRoot } = runHarness(
      unpackLikeTheBridge(built()),
      SHA,
      app,
      { PATH: `${bin}:${process.env.PATH}` },
      session
    )
    assert.equal(run.status, 10, run.stderr)
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.equal(summary.status, 'skipped')
    assert.match(summary.reason, /Game Mode is not running/)
    assert.deepEqual(
      summary.checks.map((check: { id: string; result: string }) => [check.id, check.result]),
      [
        ['harness.run', 'pass'],
        ['safety.owner-state', 'pass'],
        ['argosy.shapes', 'skip']
      ]
    )
    assert.ok(summary.notes.includes('app: not started'), summary.notes.join('; '))
    assert.ok(summary.notes.includes('audio: muted and put back'), summary.notes.join('; '))
    assert.ok(!existsSync(join(session, 'steam.log')))
    assert.ok(!existsSync(join(seen, 'ran')))
    assert.ok(!existsSync(join(session, 'muted')))
    assert.ok(!existsSync(join(testRoot, 'current.json')))
    assert.ok(!existsSync(join(testDir, 'home/self-test-request.json')))
  })

  test('a late skip whose owner-state check failed is published as partial, not as a skip', () => {
    const session = fakeSession()
    const home = withShortcut(mkdtempSync(join(tmpdir(), 'bundle-home-')))
    const bin = mkdtempSync(join(tmpdir(), 'bundle-bin-'))
    // The owner takes the device back and an emulator config changes, both
    // between the setup and the start.
    const config = join(home, CONFIG)
    mkdirSync(join(config, '..'), { recursive: true })
    writeFileSync(config, 'Volume=100\n')
    writeFileSync(
      join(bin, 'armada-power'),
      `#!/bin/sh\n: >'${join(session, 'inactive')}'\necho Volume=0 >'${config}'\n`
    )
    chmodSync(join(bin, 'armada-power'), 0o755)
    const { run, results } = runHarness(
      unpackLikeTheBridge(built()),
      SHA,
      true,
      { HOME: home, PATH: `${bin}:${process.env.PATH}` },
      session
    )
    assert.equal(run.status, 0, run.stderr)
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.deepEqual([summary.status, summary.reason], ['partial', null])
    assert.equal(summary.checks[1].id, 'safety.owner-state')
    assert.equal(summary.checks[1].result, 'fail')
    assert.ok(
      summary.notes.some((note: string) =>
        /^skipped before the start, reported for its failed checks: .*Game Mode is not running/.test(
          note
        )
      ),
      summary.notes.join('; ')
    )
    assert.ok(!existsSync(join(session, 'steam.log')))
    assert.equal(readFileSync(config, 'utf8'), 'Volume=100\n')
  })

  test('run.sh fails harness.run when neither route starts the app', () => {
    const session = fakeSession()
    writeFileSync(join(session, 'steam.broken'), '')
    const { run, results } = runHarness(
      unpackLikeTheBridge(built()),
      SHA,
      true,
      // The debugger lists windows but no shared context, so its RunGame
      // cannot be asked.
      { GALLEON_START_WAIT_SECONDS: '1' },
      session
    )
    assert.equal(run.status, 0, run.stderr)
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.deepEqual(
      [summary.checks[0].result, summary.checks[0].reason],
      ['fail', 'neither route started the app']
    )
    assert.ok(summary.notes.includes('app: not started'), summary.notes.join('; '))
    assert.ok(!existsSync(join(session, 'muted')))
  })

  test("run.sh skips before the start when Steam's debugger does not answer, and starts nothing", () => {
    // Device run 085436e: the shortcut came from its record, so nothing had
    // asked Steam before steam:// went unanswered and the debugger with it.
    const session = fakeSession()
    const seen = mkdtempSync(join(tmpdir(), 'bundle-seen-'))
    const app = `#!/bin/sh\necho ran >'${join(seen, 'ran')}'\n`
    const { run, results, testRoot } = runHarness(
      unpackLikeTheBridge(built()),
      SHA,
      app,
      {
        GALLEON_READY_WAIT_SECONDS: '0',
        GALLEON_STEAM_CEF: 'http://127.0.0.1:9',
        HOME: withShortcut(mkdtempSync(join(tmpdir(), 'bundle-home-')))
      },
      session
    )
    assert.equal(run.status, 10, run.stderr)
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.deepEqual([summary.status, summary.reason], ['skipped', 'steam-cef-unavailable'])
    assert.deepEqual(
      summary.checks.map((check: { id: string; result: string }) => [check.id, check.result]),
      [
        ['harness.run', 'pass'],
        ['safety.owner-state', 'pass'],
        ['argosy.shapes', 'skip']
      ]
    )
    assert.ok(summary.notes.includes('app: not started'), summary.notes.join('; '))
    assert.ok(summary.notes.includes('audio: muted and put back'), summary.notes.join('; '))
    const log = readFileSync(join(results, 'logs/harness.log'), 'utf8')
    assert.match(log, /skipped before the start: .*"detail": "no debugger: /)
    assert.ok(!existsSync(join(session, 'steam.log')))
    assert.ok(!existsSync(join(seen, 'ran')))
    assert.ok(!existsSync(join(session, 'muted')))
    assert.ok(!existsSync(join(testRoot, 'current.json')))
  })

  test('run.sh fails harness.run and keeps the record when the sound cannot be put back', () => {
    const session = fakeSession()
    // WirePlumber stops answering after the mute.
    const bin = mkdtempSync(join(tmpdir(), 'bundle-bin-'))
    writeFileSync(join(bin, 'armada-power'), `#!/bin/sh\n: >'${join(session, 'wpctl.broken')}'\n`)
    chmodSync(join(bin, 'armada-power'), 0o755)
    const { run, results, testRoot } = runHarness(
      unpackLikeTheBridge(built()),
      SHA,
      true,
      { PATH: `${bin}:${process.env.PATH}` },
      session
    )
    assert.equal(run.status, 0, run.stderr)
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.deepEqual(
      [summary.checks[0].result, summary.checks[0].reason],
      ['fail', 'the sound could not be put back as it was']
    )
    assert.ok(summary.notes.includes('audio: muted, not put back'), summary.notes.join('; '))
    assert.ok(existsSync(join(testRoot, 'audio.json')))
    assert.match(readFileSync(join(results, 'logs/harness.log'), 'utf8'), /audio\.py: wpctl/)
  })

  test('run.sh fails harness.run and starts nothing when the sound cannot be muted', () => {
    const session = fakeSession()
    writeFileSync(join(session, 'wpctl.broken'), '')
    const { run, results, testRoot } = runHarness(
      unpackLikeTheBridge(built()),
      SHA,
      true,
      {},
      session
    )
    assert.equal(run.status, 0, run.stderr)
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.deepEqual(
      [summary.checks[0].result, summary.checks[0].reason],
      ['fail', 'the sound could not be muted, so the app was not started']
    )
    assert.ok(summary.notes.includes('audio: not muted'), summary.notes.join('; '))
    assert.ok(summary.notes.includes('app: not started'), summary.notes.join('; '))
    assert.ok(!existsSync(join(session, 'steam.log')))
    assert.ok(!existsSync(join(testRoot, 'audio.json')))
  })

  test('run.sh --cleanup puts back the sound a stopped run left muted', () => {
    const bundle = unpackLikeTheBridge(built())
    const session = fakeSession()
    const testRoot = mkdtempSync(join(tmpdir(), 'bundle-testroot-'))
    const env = { PATH: `${session}:${process.env.PATH}`, GALLEON_TEST_ROOT: testRoot }
    execFileSync(
      'python3',
      [join(bundle, 'audio.py'), 'mute', '--state', join(testRoot, 'audio.json')],
      { env }
    )
    assert.ok(existsSync(join(session, 'muted')))
    const run = spawnSync('/bin/sh', [join(bundle, 'run.sh'), '--cleanup'], { env })
    assert.equal(run.status, 0)
    assert.ok(!existsSync(join(session, 'muted')))
    assert.ok(!existsSync(join(testRoot, 'audio.json')))
  })

  test('run.sh --cleanup fails while the sound cannot be put back, and keeps the record', () => {
    const bundle = unpackLikeTheBridge(built())
    const session = fakeSession()
    const testRoot = mkdtempSync(join(tmpdir(), 'bundle-testroot-'))
    const env = { PATH: `${session}:${process.env.PATH}`, GALLEON_TEST_ROOT: testRoot }
    execFileSync(
      'python3',
      [join(bundle, 'audio.py'), 'mute', '--state', join(testRoot, 'audio.json')],
      { env }
    )
    writeFileSync(join(session, 'wpctl.broken'), '')
    const run = spawnSync('/bin/sh', [join(bundle, 'run.sh'), '--cleanup'], { env })
    assert.equal(run.status, 1)
    assert.ok(existsSync(join(testRoot, 'audio.json')))
  })
})
