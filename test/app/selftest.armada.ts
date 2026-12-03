import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { EXIT_TIMEOUT_MS, REQUEST, armadaFixture, runWithRequest } from './selftestrun.ts'
import { startFakeRomm } from './server.ts'
import { PROFILE_SET, WANT_PROFILE } from '../../src/main/selftestscroll.ts'
import { ARMADA_ROOT_VARIABLE } from '../../src/main/armadaroot.ts'
import { POWER_READ_CHECK } from '../../src/main/selftestpower.ts'
import { POWER_HINT_CHECK, hintShot } from '../../src/main/selftesthint.ts'
import { PAIRING_SCREEN_CHECK, PAIRING_SHOT } from '../../src/main/selftestpairing.ts'
import { IMPORT_CHECK, IMPORT_REASON } from '../../src/main/selftestimport.ts'
import { RUN_CHECKS, SUMMARY_FILE, summaryErrors, type Summary } from '../../src/main/selftest.ts'

/**
 * The self-test's armadaOS-only checks (TESTING.md, "armadaOS-only checks")
 * against the fixture root `test/device/armadafixture.py` makes, as the Nova's
 * one run will report them (M9-02). `npm run test:armada` runs these on both
 * architectures, since they stand in for a device of the other one; the rest
 * of the self-test's app tests are in `selftest.test.ts`.
 */

/** A Nova's power files and an `armada-power` that reads them, switched on request. */
test('power.read agrees with armada-power and sysfs on both profiles run.sh sets', async () => {
  const machine = armadaFixture()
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
  const machine = armadaFixture()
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

test('storage.sdcard on the fixture root armadaOS runs set: the ext4 card is chosen, a game lands on it, and nothing is left', async () => {
  const server = await startFakeRomm({ gba: true })
  const fixture = armadaFixture()
  const root = fixture.root
  const user = userInfo().username
  const card = join(root, 'run', 'media', user, 'NovaSD')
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
  ownerHome: string
}> {
  const owner = armadaFixture({ bios })
  const root = owner.root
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
  return {
    checks: new Map(summary.checks.map((c) => [c.id, c])),
    root,
    home,
    ownerHome: owner.home
  }
}

test("Armada's ARMSX2 and melonDS AppImages on the fixture root launch, show a focused window and exit", async () => {
  const { checks, root, home, ownerHome } = await runArmadaLaunches(true)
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
  assert.ok(existsSync(join(ownerHome, '.config', 'ARMSX2', 'bios', 'fixture-bios.bin')))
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

test('power.read on a fixture root without armada-power or its profiles is a skip as not-armada', async () => {
  const machine = armadaFixture({ power: false })
  const { code, results } = await runWithRequest(
    { ...REQUEST, checks: [POWER_READ_CHECK] },
    undefined,
    EXIT_TIMEOUT_MS,
    { [ARMADA_ROOT_VARIABLE]: machine.root, PATH: `${machine.bin}:${process.env.PATH ?? ''}` }
  )
  assert.equal(code, 0)
  const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
  const check = summary.checks.find((c) => c.id === POWER_READ_CHECK)
  assert.deepEqual([check?.result, check?.reason], ['skip', 'not-armada'])
})

test('storage.sdcard on a fixture root with the card unmounted is a skip as card-no-card', async () => {
  const server = await startFakeRomm({ gba: true })
  const fixture = armadaFixture({ card: false })
  try {
    const { code, results } = await runWithRequest(
      { ...REQUEST, checks: [RUN_CHECKS.complete, 'storage.sdcard'] },
      server,
      EXIT_TIMEOUT_MS,
      { [ARMADA_ROOT_VARIABLE]: fixture.root }
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    assert.deepEqual(summaryErrors(summary), [])
    const check = summary.checks.find((c) => c.id === 'storage.sdcard')
    assert.deepEqual([check?.result, check?.reason], ['skip', 'card-no-card'])
    assert.equal(check?.metrics.cardMissing, 1)
    assert.ok(!existsSync(join(fixture.root, 'run', 'media')), 'a card was made up')
  } finally {
    await server.close()
  }
})

test("pairing.screen on the Nova's 1280x960 screen: the made-up code, its QR and address fit, and nothing is asked of the server", async () => {
  const server = await startFakeRomm()
  try {
    const { code, results } = await runWithRequest(
      { ...REQUEST, checks: [RUN_CHECKS.complete, PAIRING_SCREEN_CHECK] },
      server
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    assert.deepEqual(summaryErrors(summary), [])
    const check = summary.checks.find((c) => c.id === PAIRING_SCREEN_CHECK)
    assert.equal(check?.result, 'pass', JSON.stringify(check))
    assert.deepEqual([check.metrics.width, check.metrics.height], [1280, 960])
    // No window manager makes it fullscreen here, so it fits a smaller window still.
    assert.ok(Number(check.metrics.windowHeight) <= 960)
    assert.deepEqual(check.evidence, [PAIRING_SHOT])
    const png = readFileSync(join(results, PAIRING_SHOT))
    assert.equal(png.subarray(1, 4).toString(), 'PNG')
    // Only the panel: narrower than the window it is drawn in.
    assert.ok(png.readUInt32BE(16) < 1280, `the capture is ${png.readUInt32BE(16)} wide`)
    assert.deepEqual(
      server.asked.filter((a) => a.path.startsWith('/api/auth/device')),
      [],
      'no pairing was asked of the server'
    )
  } finally {
    await server.close()
  }
})

/** RomMix's two files under the fixture's home, as bytes, times and modes. */
function rommixState(home: string): string {
  return ['settings.json', 'credentials.bin']
    .map((name) => {
      const path = join(home, 'rommix', 'config', name)
      const { mtimeMs, mode } = statSync(path)
      return `${name}:${mtimeMs}:${mode}:${readFileSync(path, 'base64')}`
    })
    .join('\n')
}

test("import.rommix: stock RomMix's client token, accepted on the sign-in screen, reaches Home with reads only", async () => {
  const server = await startFakeRomm()
  const fixture = armadaFixture({ rommixClientToken: true }, server)
  const before = rommixState(fixture.home)
  try {
    const { code, home, results } = await runWithRequest(
      { ...REQUEST, checks: [RUN_CHECKS.complete, IMPORT_CHECK] },
      server,
      EXIT_TIMEOUT_MS,
      { [ARMADA_ROOT_VARIABLE]: fixture.root, HOME: fixture.home }
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    assert.deepEqual(summaryErrors(summary), [])
    const check = summary.checks.find((c) => c.id === IMPORT_CHECK)
    assert.equal(check?.result, 'pass', `${check?.reason} ${JSON.stringify(check?.metrics)}`)
    assert.equal(check?.metrics.tokenFromRommix, 'yes')
    assert.equal(check?.metrics.deviceIdStored, 'no')
    assert.equal(check?.metrics.rommixUnchanged, 'yes')
    assert.equal(summary.checks.find((c) => c.id === RUN_CHECKS.serverReadOnly)?.result, 'pass')
    assert.deepEqual(
      server.asked.filter((a) => a.method !== 'GET' && a.method !== 'HEAD'),
      []
    )
    assert.equal(rommixState(fixture.home), before, "RomMix's folder is as it was")
    assert.ok(!readFileSync(join(home, 'config', 'credentials.bin')).includes('fixture-device'))
  } finally {
    await server.close()
  }
})

test('import.rommix on a fixture root without stock RomMix is a skip as no-rommix', async () => {
  const server = await startFakeRomm()
  const fixture = armadaFixture({ rommix: false }, server)
  try {
    const { code, results } = await runWithRequest(
      { ...REQUEST, checks: [IMPORT_CHECK] },
      server,
      EXIT_TIMEOUT_MS,
      { [ARMADA_ROOT_VARIABLE]: fixture.root, HOME: fixture.home }
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    const check = summary.checks.find((c) => c.id === IMPORT_CHECK)
    assert.deepEqual([check?.result, check?.reason], ['skip', IMPORT_REASON.noRommix])
  } finally {
    await server.close()
  }
})
