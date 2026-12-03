import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { SETTLE_TIMEOUT_MS, atHome, startApp } from './driver.ts'
import {
  EXIT_TIMEOUT_MS,
  REQUEST,
  armada,
  armadaEmulators,
  homes,
  runWithRequest
} from './selftestrun.ts'
import { BIG_ROM, GBA_ROM, startFakeRomm } from './server.ts'
import { binaryVdf, shortcut } from '../../src/main/fixtures/steam/binaryvdf.ts'
import { SYNTHETIC_GAMES } from '../../src/main/selftestlibrary.ts'
import { ROUNDTRIP_DIR, SHORTCUT_ROUNDTRIP_CHECK } from '../../src/main/selftestshortcut.ts'
import { STEAM_LIST_CHECK, TEST_SHORTCUT } from '../../src/main/selfteststeam.ts'
import { IDLE_MS, PROFILE_SET, SCROLL_MS, WANT_PROFILE } from '../../src/main/selftestscroll.ts'
import { ARMADA_ROOT_VARIABLE } from '../../src/main/armadaroot.ts'
import { POWER_READ_CHECK } from '../../src/main/selftestpower.ts'
import { POWER_HINT_CHECK, hintShot } from '../../src/main/selftesthint.ts'
import { CAP_BYTES, PROGRESS_CHECK } from '../../src/main/selftestprogress.ts'
import { MANUAL_CHECK, MANUAL_SHOT, MOSAIC_WIDTH } from '../../src/main/selftestmanual.ts'
import {
  REQUEST_FILE,
  RUN_CHECKS,
  SUMMARY_FILE,
  TAKEN_FILE,
  summaryErrors,
  type Summary
} from '../../src/main/selftest.ts'

/**
 * The built app given a self-test request, as run.sh gives it on the Nova:
 * it takes the request, writes `summary.json` and quits on its own, without
 * anyone driving it. The scenarios themselves are unit-tested; this proves the
 * start-up path that reaches them, and the exit code the harness reads.
 */

/** One page of the grid, which the renderer's build owns (see `PAGE_SIZE` in paging.ts). */
const PAGE_SIZE = 60

/** The grid scroll's platform: past `MIN_GAMES`, the size of a real library's largest. */
const GAMES = 1300

test('a self-test request is taken, answered in summary.json, and the app quits with 0', async () => {
  const { code, home, results } = await runWithRequest(REQUEST)
  assert.equal(code, 0)
  assert.ok(!existsSync(join(home, REQUEST_FILE)), 'the request is taken')
  assert.ok(existsSync(join(home, TAKEN_FILE)))
  const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
  assert.deepEqual(summaryErrors(summary), [])
  assert.equal(summary.sha, REQUEST.sha)
  // `graphics.modes` has no scenario in this build, so not every check ran.
  assert.equal(summary.status, 'partial')
  assert.equal(summary.safety.serverWritesAttempted, 0)
  const checks = new Map(summary.checks.map((c) => [c.id, c]))
  assert.equal(checks.get(RUN_CHECKS.serverReadOnly)?.result, 'pass')
  assert.equal(checks.get('graphics.modes')?.reason, 'not-implemented')
  assert.ok(checks.has(RUN_CHECKS.complete))
})

test('signed in, report.bundle presses Report a problem and copies a clean bundle', async () => {
  const server = await startFakeRomm()
  try {
    const { code, home, results } = await runWithRequest(
      { ...REQUEST, checks: [RUN_CHECKS.complete, 'report.bundle'] },
      server
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    assert.deepEqual(summaryErrors(summary), [])
    const report = summary.checks.find((c) => c.id === 'report.bundle')
    assert.equal(report?.result, 'pass', JSON.stringify(report))
    assert.match(String(report.metrics.bundle), /^reports\/[0-9T-]+Z\.zip$/)
    assert.ok(existsSync(join(home, String(report.metrics.bundle))))
    assert.ok(report.evidence.includes('report.bundle/versions.json'), JSON.stringify(report))
    for (const file of report.evidence) assert.ok(existsSync(join(results, file)), file)
    // The fake server's address and token are what the app must have taken out.
    const origin = new URL(server.baseUrl).host
    for (const file of report.evidence) {
      const text = readFileSync(join(results, file), 'utf8')
      assert.ok(!text.includes(origin) && !text.includes(server.token), file)
    }
  } finally {
    await server.close()
  }
})

test('signed in, startup.cold times the start to an interactive Home', async () => {
  const server = await startFakeRomm()
  try {
    const { code, results } = await runWithRequest(
      { ...REQUEST, checks: [RUN_CHECKS.complete, 'startup.cold'] },
      server
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    assert.deepEqual(summaryErrors(summary), [])
    assert.equal(summary.status, 'complete')
    const startup = summary.checks.find((c) => c.id === 'startup.cold')
    // Pass or fail is the device's to say: a CI runner is not the Nova.
    assert.ok(startup && startup.result !== 'error', JSON.stringify(startup))
    assert.notEqual(startup.reason, 'home-not-reached')
    assert.equal(startup.metrics.measuredFrom, 'process')
    assert.ok(typeof startup.metrics.startupMs === 'number' && startup.metrics.startupMs > 0)
    assert.equal(summary.checks.find((c) => c.id === RUN_CHECKS.complete)?.result, 'pass')
  } finally {
    await server.close()
  }
})

test('a test home with no notices dismissed, as run.sh makes it, still reaches Home', async () => {
  // signin.py writes setup as done and nothing about notices, which is what an
  // installation from before a notice looks like.
  const server = await startFakeRomm()
  try {
    const { code, results } = await runWithRequest(
      { ...REQUEST, checks: [RUN_CHECKS.complete, 'startup.cold'] },
      { ...server, settings: { dismissedNotices: [] } }
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    const startup = summary.checks.find((c) => c.id === 'startup.cold')
    assert.ok(startup && startup.result !== 'error', JSON.stringify(startup))
    assert.notEqual(startup.reason, 'home-not-reached')
    assert.ok(typeof startup.metrics.startupMs === 'number', 'Home was reached and timed')
  } finally {
    await server.close()
  }
})

test("signed in, the requested screens are captured into shots/, and the library's are not", async () => {
  const server = await startFakeRomm()
  try {
    const { code, results } = await runWithRequest(
      {
        ...REQUEST,
        checks: [RUN_CHECKS.complete],
        screenshots: ['settings', 'home', 'bios', 'emulators']
      },
      server
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    assert.deepEqual(summaryErrors(summary), [])
    assert.deepEqual(summary.notes, [])
    const complete = summary.checks.find((c) => c.id === RUN_CHECKS.complete)
    assert.equal(complete?.result, 'pass', JSON.stringify(complete))
    assert.deepEqual(complete.evidence, [
      'shots/settings.png',
      'shots/bios.png',
      'shots/emulators.png'
    ])
    assert.equal(complete.metrics.screenshotsWithheld, 1)
    assert.deepEqual(readdirSync(join(results, 'shots')).sort(), [
      'bios.png',
      'emulators.png',
      'settings.png'
    ])
    for (const shot of complete.evidence) {
      const png = readFileSync(join(results, shot))
      assert.equal(png.subarray(1, 4).toString(), 'PNG', shot)
      // The IHDR's width and height: the window's own frame, not an empty image.
      assert.ok(png.readUInt32BE(16) > 0 && png.readUInt32BE(20) > 0, shot)
    }
  } finally {
    await server.close()
  }
})

test(`signed in, grid.scroll scrolls the ${GAMES}-game platform and times its frames`, async () => {
  const server = await startFakeRomm({ bulk: GAMES })
  try {
    const { code, results } = await runWithRequest(
      { ...REQUEST, checks: [RUN_CHECKS.complete, 'grid.scroll'], profiles: [] },
      server,
      EXIT_TIMEOUT_MS + SCROLL_MS
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    assert.deepEqual(summaryErrors(summary), [])
    const scroll = summary.checks.find((c) => c.id === 'grid.scroll')
    // Pass or fail is the device's to say: a CI runner is not the Nova.
    assert.ok(
      scroll && (scroll.result === 'pass' || scroll.result === 'fail'),
      JSON.stringify(scroll)
    )
    console.log(`grid.scroll: ${JSON.stringify(scroll.metrics)}`)
    assert.equal(scroll.metrics.platform, 'nes')
    assert.equal(scroll.metrics.games, GAMES)
    // Far more games than one screen holds: the grid really moved.
    assert.ok((scroll.metrics.visited as number) > 50, JSON.stringify(scroll.metrics))
    assert.ok((scroll.metrics.frames as number) > (SCROLL_MS / 1000) * 10)
    for (const key of [
      'p50Ms',
      'p95Ms',
      'p99Ms',
      'droppedPct',
      'idleP50Ms',
      'idleP95Ms',
      'waitedMs',
      'pageP50Ms',
      'gapP50Ms'
    ])
      assert.equal(typeof scroll.metrics[key], 'number', key)
    // At rest before the first key, then moved by most keys, paging past the first page.
    assert.ok((scroll.metrics.idleFrames as number) > (IDLE_MS / 1000) * 10)
    assert.ok((scroll.metrics.moves as number) >= (scroll.metrics.visited as number) - 1)
    assert.ok((scroll.metrics.cards as number) > PAGE_SIZE, JSON.stringify(scroll.metrics))
    assert.equal(summary.status, 'complete')
    assert.equal(summary.checks.find((c) => c.id === RUN_CHECKS.complete)?.result, 'pass')
    assert.equal(summary.checks.find((c) => c.id === RUN_CHECKS.serverReadOnly)?.result, 'pass')
  } finally {
    await server.close()
  }
})

test('signed in to a library with no large platform, grid.scroll scrolls the synthetic one', async () => {
  const server = await startFakeRomm()
  try {
    const { code, results } = await runWithRequest(
      { ...REQUEST, checks: ['grid.scroll'], profiles: [] },
      server,
      EXIT_TIMEOUT_MS + SCROLL_MS
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    assert.deepEqual(summaryErrors(summary), [])
    const scroll = summary.checks.find((c) => c.id === 'grid.scroll')
    assert.ok(
      scroll && (scroll.result === 'pass' || scroll.result === 'fail'),
      JSON.stringify(scroll)
    )
    console.log(`grid.scroll (synthetic): ${JSON.stringify(scroll.metrics)}`)
    assert.equal(scroll.metrics.platform, 'galleon-synthetic')
    assert.equal(scroll.metrics.games, SYNTHETIC_GAMES)
    assert.ok((scroll.metrics.visited as number) > 50, JSON.stringify(scroll.metrics))
    // Its games are answered inside the app: not one of them was asked of the server.
    assert.equal(summary.checks.find((c) => c.id === RUN_CHECKS.serverReadOnly)?.result, 'pass')
    assert.ok(
      !server.asked.some((a) => /platform_ids=-|\/api\/roms\/-/.test(a.path)),
      'a synthetic request reached the server'
    )
  } finally {
    await server.close()
  }
})

test('launch, exit and the focus checks reach their scenarios, and no payload outside the home is started', async () => {
  const { code, home, results } = await runWithRequest({
    ...REQUEST,
    checks: [
      'launch.retroarch',
      'exit.retroarch',
      'launch.duckstation',
      'focus.return',
      'focus.no-new-window'
    ],
    payloads: { retroarch: '../owner/roms/snes/game.sfc' }
  })
  assert.equal(code, 0)
  const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
  assert.deepEqual(summaryErrors(summary), [])
  assert.equal(summary.status, 'complete')
  const checks = new Map(summary.checks.map((c) => [c.id, c]))
  assert.deepEqual(
    [
      'launch.retroarch',
      'exit.retroarch',
      'launch.duckstation',
      'focus.return',
      'focus.no-new-window'
    ].map((id) => [checks.get(id)?.result, checks.get(id)?.reason]),
    [
      ['skip', 'payload-outside-home'],
      ['skip', 'payload-outside-home'],
      ['skip', 'no-payload'],
      // Nothing was started, so no exit could say where the focus went.
      ['skip', 'no-exit-measured'],
      // Galleon's own window is read from Xvfb, then no emulator is shown.
      ['skip', 'no-game-shown']
    ]
  )
  assert.ok(!existsSync(join(home, 'sandbox')), 'no sandbox was made')
})

test("steam.list reads the owner's Steam files from HOME and publishes counts only", async () => {
  const owner = mkdtempSync(join(tmpdir(), 'galleon-selftest-steam-'))
  homes.push(owner)
  const steam = join(owner, '.local', 'share', 'Steam')
  mkdirSync(join(steam, 'steamapps'), { recursive: true })
  writeFileSync(
    join(steam, 'steamapps', 'appmanifest_1145360.acf'),
    '"AppState" { "appid" "1145360" "name" "Hades" "StateFlags" "4" "installdir" "Hades" "SizeOnDisk" "1" }'
  )
  mkdirSync(join(steam, 'userdata', '1001', 'config', 'grid'), { recursive: true })
  writeFileSync(
    join(steam, 'userdata', '1001', 'config', 'shortcuts.vdf'),
    binaryVdf({
      shortcuts: { '0': shortcut(3000000000, TEST_SHORTCUT), '1': shortcut(1234, 'Owner Game') }
    })
  )
  writeFileSync(join(steam, 'userdata', '1001', 'config', 'grid', '1234p.png'), '')
  const { code, results } = await runWithRequest(
    { ...REQUEST, checks: [STEAM_LIST_CHECK] },
    undefined,
    EXIT_TIMEOUT_MS,
    { HOME: owner }
  )
  assert.equal(code, 0)
  const raw = readFileSync(join(results, SUMMARY_FILE), 'utf8')
  const summary = JSON.parse(raw) as Summary
  assert.deepEqual(summaryErrors(summary), [])
  const check = summary.checks.find((c) => c.id === STEAM_LIST_CHECK)
  assert.equal(check?.result, 'pass', JSON.stringify(check))
  assert.equal(check.metrics.steamGames, 1)
  assert.equal(check.metrics.shortcuts, 1)
  assert.equal(check.metrics.shortcutsWithCover, 1)
  assert.equal(check.metrics.testShortcuts, 1)
  for (const secret of ['Hades', 'Owner Game', owner]) {
    assert.ok(!raw.includes(secret), `${secret} was published`)
  }
})

test("steam.shortcut-roundtrip changes only copies of the owner's shortcut lists", async () => {
  const owner = mkdtempSync(join(tmpdir(), 'galleon-selftest-roundtrip-'))
  homes.push(owner)
  const list = join(
    owner,
    '.local',
    'share',
    'Steam',
    'userdata',
    '1001',
    'config',
    'shortcuts.vdf'
  )
  mkdirSync(join(list, '..'), { recursive: true })
  const bytes = binaryVdf({
    shortcuts: { '0': shortcut(3000000000, TEST_SHORTCUT), '1': shortcut(1234, 'Owner Game') }
  })
  writeFileSync(list, bytes)
  const { code, home, results } = await runWithRequest(
    { ...REQUEST, checks: [SHORTCUT_ROUNDTRIP_CHECK] },
    undefined,
    EXIT_TIMEOUT_MS,
    { HOME: owner }
  )
  assert.equal(code, 0)
  const raw = readFileSync(join(results, SUMMARY_FILE), 'utf8')
  const summary = JSON.parse(raw) as Summary
  assert.deepEqual(summaryErrors(summary), [])
  const check = summary.checks.find((c) => c.id === SHORTCUT_ROUNDTRIP_CHECK)
  assert.equal(check?.result, 'pass', JSON.stringify(check))
  assert.equal(check.metrics.lists, 1)
  assert.equal(check.metrics.entries, 2)
  assert.deepEqual(new Uint8Array(readFileSync(list)), bytes)
  assert.ok(!existsSync(join(home, ROUNDTRIP_DIR)), 'the copies are removed')
  for (const secret of ['1001', 'Owner Game', owner]) {
    assert.ok(!raw.includes(secret), `${secret} was published`)
  }
})

/** A Nova's power files and an `armada-power` that reads them, switched on request. */
test('power.read agrees with armada-power and sysfs on both profiles run.sh sets', async () => {
  const machine = armada()
  machine.setProfile('performance')
  const handshake = join(machine.root, 'handshake')
  mkdirSync(handshake)
  // run.sh's half (powerprofile.py answer), as the harness serves it.
  const asked: string[] = []
  const answering = setInterval(() => {
    const want = join(handshake, WANT_PROFILE)
    if (!existsSync(want) || existsSync(join(handshake, PROFILE_SET))) return
    const name = readFileSync(want, 'utf8').trim()
    asked.push(name)
    machine.setProfile(name)
    writeFileSync(join(handshake, PROFILE_SET), `${name}\n`)
  }, 50)
  try {
    const { code, results } = await runWithRequest(
      {
        ...REQUEST,
        checks: [POWER_READ_CHECK],
        handshakeDir: handshake,
        profiles: ['performance', 'balanced']
      },
      undefined,
      EXIT_TIMEOUT_MS,
      {
        // The fixture root M9-02's armadaOS runs set; power.hint below keeps
        // the app tests' power root, which a self-test also honours.
        [ARMADA_ROOT_VARIABLE]: machine.root,
        PATH: `${machine.bin}:${process.env.PATH ?? ''}`
      }
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    assert.deepEqual(summaryErrors(summary), [])
    const check = summary.checks.find((c) => c.id === POWER_READ_CHECK)
    assert.equal(check?.result, 'pass', JSON.stringify(check))
    assert.deepEqual(asked, ['balanced'])
    assert.equal(check.metrics['performance.profile'], 'performance')
    assert.equal(check.metrics['performance.cpuGovernor'], 'performance')
    assert.equal(check.metrics['balanced.profile'], 'balanced')
    assert.equal(check.metrics['balanced.cpuMaxKHz'], 2_092_800)
    assert.equal(check.metrics['balanced.statusCapKHz'], 2_092_800)
    assert.equal(check.metrics['balanced.sysfsGpuGovernor'], 'msm-adreno-tz')
  } finally {
    clearInterval(answering)
  }
})

test('power.hint shows over Home on Balanced, not on Performance, and its panel is captured', async () => {
  const server = await startFakeRomm()
  const machine = armada()
  machine.setProfile('performance')
  const handshake = join(machine.root, 'handshake')
  mkdirSync(handshake)
  const answering = setInterval(() => {
    const want = join(handshake, WANT_PROFILE)
    if (!existsSync(want) || existsSync(join(handshake, PROFILE_SET))) return
    const name = readFileSync(want, 'utf8').trim()
    machine.setProfile(name)
    writeFileSync(join(handshake, PROFILE_SET), `${name}\n`)
  }, 50)
  try {
    const { code, home, results } = await runWithRequest(
      {
        ...REQUEST,
        checks: [POWER_HINT_CHECK],
        handshakeDir: handshake,
        profiles: ['performance', 'balanced']
      },
      server,
      EXIT_TIMEOUT_MS,
      {
        [ARMADA_ROOT_VARIABLE]: machine.root,
        PATH: `${machine.bin}:${process.env.PATH ?? ''}`
      }
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    assert.deepEqual(summaryErrors(summary), [])
    const check = summary.checks.find((c) => c.id === POWER_HINT_CHECK)
    assert.equal(check?.result, 'pass', JSON.stringify(check))
    assert.deepEqual(check.metrics, { 'performance.shown': 0, 'balanced.shown': 1 })
    assert.deepEqual(check.evidence, [hintShot('balanced')])
    const png = readFileSync(join(results, hintShot('balanced')))
    assert.equal(png.subarray(1, 4).toString(), 'PNG')
    // Only the panel: narrower than the 1280-pixel window it is drawn in.
    assert.ok(png.readUInt32BE(16) < 1280, `the capture is ${png.readUInt32BE(16)} wide`)
    const settings = JSON.parse(readFileSync(join(home, 'config', 'settings.json'), 'utf8')) as {
      settings: { dismissedNotices: string[] }
    }
    assert.ok(settings.settings.dismissedNotices.includes('power-profile-hint'))
  } finally {
    clearInterval(answering)
    await server.close()
  }
})

test('off Armada, power.read is a skip', async () => {
  const { code, results } = await runWithRequest({ ...REQUEST, checks: [POWER_READ_CHECK] })
  assert.equal(code, 0)
  const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
  const check = summary.checks.find((c) => c.id === POWER_READ_CHECK)
  assert.deepEqual([check?.result, check?.reason], ['skip', 'not-armada'])
})

test('a request without privacy is refused with an error summary and exit 1', async () => {
  const { code, results } = await runWithRequest({ ...REQUEST, privacy: false })
  assert.equal(code, 1)
  const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
  assert.deepEqual(summaryErrors(summary), [])
  assert.equal(summary.status, 'error')
  assert.equal(summary.reason, 'request-not-private')
})

test('signed in, server.heartbeat reads the server and nothing but reads reach it', async () => {
  const server = await startFakeRomm()
  try {
    const { code, results } = await runWithRequest(
      { ...REQUEST, checks: [RUN_CHECKS.complete, 'server.heartbeat'] },
      server
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    assert.deepEqual(summaryErrors(summary), [])
    assert.equal(summary.status, 'complete')
    const checks = new Map(summary.checks.map((c) => [c.id, c]))
    assert.equal(checks.get('server.heartbeat')?.result, 'pass')
    assert.equal(checks.get(RUN_CHECKS.complete)?.result, 'pass')
    assert.equal(checks.get(RUN_CHECKS.serverReadOnly)?.result, 'pass')
    const paths = server.asked.map((a) => a.path.split('?')[0])
    assert.ok(paths.includes('/api/heartbeat'))
    assert.ok(paths.includes('/api/users/me'))
    assert.deepEqual(
      server.asked.filter((a) => a.method !== 'GET' && a.method !== 'HEAD'),
      []
    )
    assert.ok(!JSON.stringify(summary).includes(new URL(server.baseUrl).host))
  } finally {
    await server.close()
  }
})

test('server.scheme-probe finds plain http for the imported address, with reads only', async () => {
  const server = await startFakeRomm()
  try {
    const { code, results } = await runWithRequest(
      { ...REQUEST, checks: [RUN_CHECKS.complete, 'server.scheme-probe'] },
      server
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    assert.deepEqual(summaryErrors(summary), [])
    const check = summary.checks.find((c) => c.id === 'server.scheme-probe')
    assert.equal(check?.result, 'pass', String(check?.reason))
    // The fake RomM is plain http, as the owner's is: https was asked first
    // and failed in the handshake, so it never reached the server's log.
    assert.equal(check?.metrics.scheme, 'http')
    assert.equal(check?.metrics.importedScheme, 'http')
    assert.equal(check?.metrics.attempts, 2)
    const verdicts = new Map(summary.checks.map((c) => [c.id, c.result]))
    assert.equal(verdicts.get(RUN_CHECKS.serverReadOnly), 'pass')
    assert.ok(server.asked.some((a) => a.path === '/api/heartbeat' && a.authorization === null))
    assert.deepEqual(
      server.asked.filter((a) => a.method !== 'GET' && a.method !== 'HEAD'),
      []
    )
    assert.ok(!JSON.stringify(summary).includes(new URL(server.baseUrl).host))
  } finally {
    await server.close()
  }
})

test('auth.storage finds the token owner-only in the test home and signs in again from it', async () => {
  const server = await startFakeRomm()
  try {
    const { code, results } = await runWithRequest(
      { ...REQUEST, checks: [RUN_CHECKS.complete, 'auth.storage'] },
      server
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    assert.deepEqual(summaryErrors(summary), [])
    const check = summary.checks.find((c) => c.id === 'auth.storage')
    assert.equal(check?.result, 'pass', String(check?.reason))
    assert.equal(check?.metrics.fileMode, '600')
    assert.equal(check?.metrics.folderMode, '700')
    assert.equal(check?.metrics.backend, 'file')
    assert.equal(check?.metrics.tokenKind, 'client')
    const verdicts = new Map(summary.checks.map((c) => [c.id, c.result]))
    assert.equal(verdicts.get(RUN_CHECKS.serverReadOnly), 'pass')
    assert.ok(
      server.asked.some(
        (a) => a.path === '/api/users/me' && a.authorization === `Bearer ${server.token}`
      )
    )
    assert.deepEqual(
      server.asked.filter((a) => a.method !== 'GET' && a.method !== 'HEAD'),
      []
    )
    const published = JSON.stringify(summary)
    assert.ok(!published.includes(server.token))
    assert.ok(!published.includes(new URL(server.baseUrl).host))
  } finally {
    await server.close()
  }
})

test("manual.open opens a game's manual from the Library, and its first page draws", async () => {
  const server = await startFakeRomm()
  try {
    const { code, results } = await runWithRequest(
      { ...REQUEST, checks: [RUN_CHECKS.complete, MANUAL_CHECK] },
      server
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    assert.deepEqual(summaryErrors(summary), [])
    const check = summary.checks.find((c) => c.id === MANUAL_CHECK)
    assert.equal(check?.result, 'pass', `${check?.reason} ${JSON.stringify(check?.metrics)}`)
    assert.deepEqual(check?.evidence, [MANUAL_SHOT])
    // Shrunk past reading: the manual is of a game in the owner's library.
    const shot = readFileSync(join(results, MANUAL_SHOT))
    assert.equal(shot.readUInt32BE(16), MOSAIC_WIDTH)
    // The manual itself was fetched, under RomM's resources root.
    const manual = server.roms.find((one) => one.has_manual)?.path_manual
    assert.ok(server.asked.some((a) => a.path === `/assets/romm/resources/${manual}`))
    const verdicts = new Map(summary.checks.map((c) => [c.id, c.result]))
    assert.equal(verdicts.get(RUN_CHECKS.serverReadOnly), 'pass')
    assert.deepEqual(
      server.asked.filter((a) => a.method !== 'GET' && a.method !== 'HEAD'),
      []
    )
  } finally {
    await server.close()
  }
})

test('download.small fetches the GBA game into the test home, verifies it and removes it', async () => {
  const server = await startFakeRomm({ gba: true })
  try {
    const { code, home, results } = await runWithRequest(
      { ...REQUEST, checks: [RUN_CHECKS.complete, 'download.small'] },
      server
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    assert.deepEqual(summaryErrors(summary), [])
    const check = summary.checks.find((c) => c.id === 'download.small')
    assert.equal(check?.result, 'pass', String(check?.reason))
    assert.ok((check?.metrics.progressEvents as number) > 0)
    assert.equal(summary.status, 'complete')
    assert.ok(summary.safety.romsDownloadedBytes > 0)
    assert.equal(summary.safety.romsLeft, 0)
    const paths = server.asked.map((a) => a.path.split('?')[0])
    assert.ok(paths.some((path) => path.startsWith(`/api/roms/${GBA_ROM}/content`)))
    assert.deepEqual(
      server.asked.filter((a) => a.method !== 'GET' && a.method !== 'HEAD'),
      []
    )
    assert.deepEqual(gamesUnder(home), [])
  } finally {
    await server.close()
  }
})

test("download.progress shows the big game's speed and time left, and X on its row cancels it", async () => {
  const server = await startFakeRomm({ big: true })
  try {
    const { code, home, results } = await runWithRequest(
      { ...REQUEST, checks: [RUN_CHECKS.complete, PROGRESS_CHECK] },
      server
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    assert.deepEqual(summaryErrors(summary), [])
    const check = summary.checks.find((c) => c.id === PROGRESS_CHECK)
    assert.equal(check?.result, 'pass', JSON.stringify(check))
    assert.equal(summary.status, 'complete')
    assert.ok((check.metrics.speedOffPct as number) <= 20)
    assert.ok((check.metrics.timeLeftOffPct as number) <= 20)
    assert.ok(summary.safety.romsDownloadedBytes > 0)
    assert.ok(summary.safety.romsDownloadedBytes < CAP_BYTES)
    assert.equal(summary.safety.romsLeft, 0)
    const paths = server.asked.map((a) => a.path.split('?')[0])
    assert.ok(paths.some((path) => path.startsWith(`/api/roms/${BIG_ROM}/content`)))
    assert.deepEqual(
      server.asked.filter((a) => a.method !== 'GET' && a.method !== 'HEAD'),
      []
    )
    assert.deepEqual(
      readdirSync(home, { recursive: true, encoding: 'utf8' }).filter((name) =>
        name.includes('bigone')
      ),
      []
    )
  } finally {
    await server.close()
  }
})

test('storage.sdcard in the real app: with no card, a card that is out keeps its game and the home is as it was', async () => {
  const server = await startFakeRomm({ gba: true })
  try {
    const { code, home, results } = await runWithRequest(
      { ...REQUEST, checks: [RUN_CHECKS.complete, 'storage.sdcard'] },
      server
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    assert.deepEqual(summaryErrors(summary), [])
    const check = summary.checks.find((c) => c.id === 'storage.sdcard')
    // CI has no card, so the card's own parts are a skip, never a pass.
    assert.equal(check?.result, 'skip', String(check?.reason))
    assert.equal(check?.reason, 'card-no-card')
    assert.equal(check?.metrics.cardMissing, 1)
    assert.equal(check?.metrics.pruned, 0)
    const config = join(home, 'config')
    const index = JSON.parse(readFileSync(join(config, 'downloaded_roms.json'), 'utf8')) as {
      roms: { romId: number }[]
    }
    assert.deepEqual(index.roms, [])
    const settings = JSON.parse(readFileSync(join(config, 'settings.json'), 'utf8')) as {
      libraryRoot?: string
    }
    assert.equal(settings.libraryRoot ?? '', '')
    assert.deepEqual(
      server.asked.filter((a) => a.method !== 'GET' && a.method !== 'HEAD'),
      []
    )
  } finally {
    await server.close()
  }
})

test('storage.sdcard on the fixture root armadaOS runs set: the ext4 card is chosen, a game lands on it, and nothing is left', async () => {
  const server = await startFakeRomm({ gba: true })
  const root = mkdtempSync(join(tmpdir(), 'galleon-selftest-card-'))
  homes.push(root)
  const user = userInfo().username
  const card = join(root, 'run', 'media', user, 'NovaSD')
  mkdirSync(card, { recursive: true })
  mkdirSync(join(root, 'proc', 'self'), { recursive: true })
  writeFileSync(
    join(root, 'proc', 'self', 'mounts'),
    `/dev/mmcblk0p9 / ext4 rw 0 0\n/dev/mmcblk1p1 /run/media/${user}/NovaSD ext4 rw,nosuid,nodev 0 0\n`
  )
  mkdirSync(join(root, 'dev', 'disk', 'by-label'), { recursive: true })
  writeFileSync(join(root, 'dev', 'mmcblk1p1'), '')
  symlinkSync('../../mmcblk1p1', join(root, 'dev', 'disk', 'by-label', 'NovaSD'))
  try {
    const { code, home, results } = await runWithRequest(
      { ...REQUEST, checks: [RUN_CHECKS.complete, 'storage.sdcard'] },
      server,
      EXIT_TIMEOUT_MS,
      { [ARMADA_ROOT_VARIABLE]: root }
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    assert.deepEqual(summaryErrors(summary), [])
    const check = summary.checks.find((c) => c.id === 'storage.sdcard')
    assert.equal(check?.result, 'pass', `${check?.reason} ${JSON.stringify(check?.metrics)}`)
    // Named as on the Nova, though read under the fixture root.
    assert.equal(check?.metrics.mountPoint, `/run/media/${user}/NovaSD`)
    assert.equal(check?.metrics.label, 'NovaSD')
    assert.equal(check?.metrics.fsType, 'ext4')
    assert.ok(Number(check?.metrics.downloadBytes) > 0)
    assert.equal(check?.metrics.cardMissing, 1)
    // The run's folder on the card is gone, and the made-up card was never made.
    assert.deepEqual(readdirSync(card), [])
    assert.deepEqual(readdirSync(dirname(card)), ['NovaSD'])
    const settings = JSON.parse(readFileSync(join(home, 'config', 'settings.json'), 'utf8')) as {
      libraryRoot?: string
    }
    assert.equal(settings.libraryRoot ?? '', '')
    assert.deepEqual(
      server.asked.filter((a) => a.method !== 'GET' && a.method !== 'HEAD'),
      []
    )
  } finally {
    await server.close()
  }
})

/** The ids of Armada's AppImages' launch and exit checks, as run.sh asks for them. */
const ARMADA_LAUNCHES = ['launch.armsx2', 'exit.armsx2', 'launch.melonds', 'exit.melonds']

/** Payloads in the test home, where run.sh's `payloads.py` puts them. */
const ARMADA_PAYLOADS = { armsx2: 'roms/ps2/hello.iso', melonds: 'roms/nds/hello.nds' }

/** A self-test of Armada's AppImages on a fixture root, with `HOME` inside it. */
async function runArmadaLaunches(bios: boolean): Promise<{
  checks: Map<string, Summary['checks'][number]>
  root: string
  home: string
}> {
  const root = mkdtempSync(join(tmpdir(), 'galleon-selftest-armada-'))
  homes.push(root)
  const owner = armadaEmulators(root, { bios })
  const { code, home, results } = await runWithRequest(
    { ...REQUEST, checks: [RUN_CHECKS.complete, ...ARMADA_LAUNCHES], payloads: ARMADA_PAYLOADS },
    undefined,
    EXIT_TIMEOUT_MS * 2,
    {
      [ARMADA_ROOT_VARIABLE]: root,
      HOME: owner.home,
      XDG_CONFIG_HOME: join(owner.home, '.config')
    },
    { [ARMADA_PAYLOADS.armsx2]: 'ps2 payload\n', [ARMADA_PAYLOADS.melonds]: 'nds payload\n' }
  )
  assert.equal(code, 0)
  const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
  assert.deepEqual(summaryErrors(summary), [])
  return { checks: new Map(summary.checks.map((c) => [c.id, c])), root, home }
}

test("Armada's ARMSX2 and melonDS AppImages on the fixture root launch, show a focused window and exit", async () => {
  const { checks, root, home } = await runArmadaLaunches(true)
  for (const id of ARMADA_LAUNCHES) {
    const check = checks.get(id)
    assert.equal(check?.result, 'pass', `${id}: ${check?.reason} ${JSON.stringify(check?.metrics)}`)
  }
  // Each was handed the payload from the test home, through its sandbox.
  const args = (name: string): string => readFileSync(join(root, 'stub-args', name), 'utf8')
  assert.match(args('ARMSX2'), /\/roms\/ps2\/hello\.iso$/m)
  assert.match(args('ARMSX2'), /^-datapath$/m)
  assert.match(args('melonDS'), /\/roms\/nds\/hello\.nds$/m)
  // melonDS's save beside the payload was placed, found and taken away.
  assert.equal(checks.get('launch.melonds')?.metrics.saveFound, 1)
  assert.ok(!existsSync(join(home, 'roms', 'nds', 'hello.sav')), 'the placed save was left')
  // The owner's BIOS was copied into the sandbox, never moved.
  assert.equal(checks.get('launch.armsx2')?.metrics.biosFiles, 1)
  assert.ok(existsSync(join(root, 'home', 'nova', '.config', 'ARMSX2', 'bios', 'fixture-bios.bin')))
})

test('ARMSX2 on a fixture root with no PS2 BIOS skips as missing-bios and starts nothing', async () => {
  const { checks, root } = await runArmadaLaunches(false)
  assert.deepEqual(
    ['launch.armsx2', 'exit.armsx2'].map((id) => [checks.get(id)?.result, checks.get(id)?.reason]),
    [
      ['skip', 'missing-bios'],
      ['skip', 'missing-bios']
    ]
  )
  assert.ok(!existsSync(join(root, 'stub-args', 'ARMSX2')), 'ARMSX2 was started')
})

/** Every file under the home with the downloaded game's name. */
function gamesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((name) =>
    name.includes('pockethomebrew')
  )
}

test('a press on the controller stops the run within a second, as aborted-by-user', async () => {
  const home = mkdtempSync(join(tmpdir(), 'galleon-selftest-abort-'))
  homes.push(home)
  const results = join(home, 'results')
  // Signed out, so Home never comes and `startup.cold` is still waiting when
  // the press arrives.
  const app = await startApp({
    baseUrl: 'http://127.0.0.1:9',
    token: 'unused',
    signedOut: true,
    home,
    files: {
      [REQUEST_FILE]: JSON.stringify({
        ...REQUEST,
        checks: [RUN_CHECKS.complete, 'startup.cold'],
        resultsDir: results
      })
    }
  })
  try {
    // `startApp` returns once there is a page to talk to, which can be before
    // the app's own document has replaced it; a pad planted in that one is
    // gone with it, and the press is never seen.
    await app.waitFor(`document.querySelector('[data-screen]')`, 'the first screen')
    const pad = await app.plugInPad()
    const pressed = Date.now()
    // The app may quit before the press has been answered.
    await pad.hold(0).catch(() => undefined)
    const summaryPath = join(results, SUMMARY_FILE)
    while (!existsSync(summaryPath) && Date.now() - pressed < EXIT_TIMEOUT_MS) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    const tookMs = Date.now() - pressed
    assert.ok(existsSync(summaryPath), 'a summary is written')
    assert.ok(tookMs < 1_000, `the run stopped ${tookMs} ms after the press`)
    const summary = JSON.parse(readFileSync(summaryPath, 'utf8')) as Summary
    assert.deepEqual(summaryErrors(summary), [])
    assert.equal(summary.status, 'aborted-by-user')
    const startup = summary.checks.find((c) => c.id === 'startup.cold')
    assert.equal(startup?.result, 'skip')
    assert.equal(startup?.reason, 'aborted-by-user')
  } finally {
    await app.stop()
  }
})

test('while the self-test runs, no screen names the server or the account', async () => {
  const server = await startFakeRomm({ gba: true })
  // The download stays in flight, and so the run stays up, while every
  // screen is visited.
  const release = server.holdContent(GBA_ROM)
  const home = mkdtempSync(join(tmpdir(), 'galleon-selftest-privacy-'))
  homes.push(home)
  const results = join(home, 'results')
  const app = await startApp({
    baseUrl: server.baseUrl,
    token: server.token,
    home,
    files: {
      [REQUEST_FILE]: JSON.stringify({
        ...REQUEST,
        abortOnInput: false,
        checks: [RUN_CHECKS.complete, 'download.small'],
        resultsDir: results
      })
    }
  })
  const secrets = [server.baseUrl, new URL(server.baseUrl).host, 'tester']
  // The markup, what fields hold (which the markup does not carry), and the
  // window's title.
  const page = `[
    document.documentElement.outerHTML,
    ...[...document.querySelectorAll('input, textarea')].map((field) => field.value),
    document.title
  ].join('\\n')`
  const named = async (where: string): Promise<void> => {
    const text = (await app.read<string>(page)).toLowerCase()
    for (const secret of secrets) {
      assert.ok(!text.includes(secret.toLowerCase()), `${where} names ${secret}`)
    }
  }
  try {
    await app.waitFor(
      `document.querySelector('.topbar__account')`,
      'the top bar signed in',
      SETTLE_TIMEOUT_MS
    )
    await named('the top bar on home')
    // The hero takes the highlight when home's shelves answer, which can be
    // after the top bar is signed in: a walk along the menu started before
    // then has its Enter open the hero's game. See `atHome`.
    await atHome(app)
    for (const route of ['library', 'collections', 'downloads', 'bios', 'emulators', 'settings']) {
      await app.goTo(route)
      await app.waitFor(`document.querySelector('[data-screen="${route}"]')`, `the ${route} screen`)
      await named(`the ${route} screen`)
    }
    await app.goTo('library')
    await app.waitFor(`document.querySelector('[data-screen="library"]')`, 'the library')
    await app.choose('[data-rom="1"]')
    await app.waitFor(`document.querySelector('[data-screen="game"]')`, 'a game screen')
    await named('a game screen')
    await app.goTo('home')
    await named('home')

    release()
    const summaryPath = join(results, SUMMARY_FILE)
    const released = Date.now()
    while (!existsSync(summaryPath) && Date.now() - released < EXIT_TIMEOUT_MS) {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    const summary = JSON.parse(readFileSync(summaryPath, 'utf8')) as Summary
    assert.equal(summary.checks.find((c) => c.id === 'download.small')?.result, 'pass')
  } finally {
    release()
    await app.stop()
    await server.close()
  }
})
