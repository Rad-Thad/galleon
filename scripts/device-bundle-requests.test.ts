import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { writeBundle } from './device-bundle.mjs'
import { REQUEST_FILE, parseRequest } from '../src/main/selftest.ts'
import {
  ROOT,
  SHA,
  BUILT_AT,
  VERSION,
  fetchedPayloads,
  built,
  unpackLikeTheBridge,
  selfTestApp,
  payloadApp,
  runHarness,
  running,
  pythonServer
} from './device-bundle-harness.ts'

/**
 * run.sh's requests to the app and to the servers it may read: Argosy's save
 * shapes, the fake RomM, the launch and self-test requests and the payloads
 * they name. Apart from device-bundle.test.ts so the test runner runs the
 * files side by side.
 */
describe('device-bundle: requests and payloads', () => {
  test("run.sh reads Argosy's save shapes with the imported sign-in, GET only, and publishes the report", () => {
    const { home, server, requests } = argosyServer('ok')
    try {
      const { run, results, testDir } = runHarness(unpackLikeTheBridge(built()), SHA, true, {
        HOME: home
      })
      assert.equal(run.status, 0, run.stderr)
      const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
      const check = summary.checks.find((c: { id: string }) => c.id === 'argosy.shapes')
      assert.deepEqual(
        [check.result, check.reason, check.evidence],
        ['pass', null, ['logs/argosy-shapes.json']]
      )
      const report = JSON.parse(readFileSync(join(results, 'logs/argosy-shapes.json'), 'utf8'))
      assert.deepEqual(report, { schema: 1, argosyDevices: 1, systems: [] })
      const seen = readFileSync(requests, 'utf8').trim().split('\n')
      assert.deepEqual(seen, [
        'GET /api/devices',
        'GET /api/platforms',
        'GET /api/saves?platform_id=1'
      ])
      assert.ok(existsSync(join(testDir, 'argosy-shapes.err')))
      assertNothingNamesTheServer(results, server.port)
    } finally {
      server.server.kill()
    }
  })

  test('run.sh fails argosy.shapes, with no address or token in the results, when the server cannot be read', () => {
    const { home, server } = argosyServer('error')
    try {
      const { run, results } = runHarness(unpackLikeTheBridge(built()), SHA, true, { HOME: home })
      assert.equal(run.status, 0, run.stderr)
      const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
      const check = summary.checks.find((c: { id: string }) => c.id === 'argosy.shapes')
      assert.deepEqual([check.result, check.reason], ['fail', 'the server could not be read'])
      const report = JSON.parse(readFileSync(join(results, 'logs/argosy-shapes.json'), 'utf8'))
      assert.deepEqual(report.error, { step: 'devices', status: 500 })
      assert.equal(summary.checks[0].result, 'pass')
      assertNothingNamesTheServer(results, server.port)
    } finally {
      server.server.kill()
    }
  })

  test("argosy-shapes.py's own errors stay on the device, and argosy.shapes fails without a report", () => {
    const { home, server } = argosyServer('crash')
    try {
      const { run, results, testDir } = runHarness(unpackLikeTheBridge(built()), SHA, true, {
        HOME: home
      })
      assert.equal(run.status, 0, run.stderr)
      const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
      const check = summary.checks.find((c: { id: string }) => c.id === 'argosy.shapes')
      assert.deepEqual(
        [check.result, check.reason, check.evidence],
        ['fail', 'the script stopped with an error', []]
      )
      assert.ok(!existsSync(join(results, 'logs/argosy-shapes.json')))
      assert.match(readFileSync(join(testDir, 'argosy-shapes.err'), 'utf8'), /Traceback/)
      assert.doesNotMatch(readFileSync(join(results, 'logs/harness.log'), 'utf8'), /Traceback/)
      assertNothingNamesTheServer(results, server.port)
    } finally {
      server.server.kill()
    }
  })

  test('run.sh neither reads the server nor reports argosy.shapes when the request does not ask for it', () => {
    const { home, server, requests } = argosyServer('ok')
    try {
      const bundle = unpackLikeTheBridge(built())
      writeFileSync(join(bundle, 'harness-request.json'), '{"checks": []}\n')
      const { run, results } = runHarness(bundle, SHA, true, { HOME: home })
      assert.equal(run.status, 0, run.stderr)
      const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
      assert.ok(!summary.checks.some((c: { id: string }) => c.id === 'argosy.shapes'))
      assert.ok(!existsSync(join(results, 'logs/argosy-shapes.json')))
      assert.ok(!existsSync(requests) || readFileSync(requests, 'utf8') === '')
    } finally {
      server.server.kill()
    }
  })

  // Either check that saves to the fake starts it, and asks the app for that check alone.
  for (const [asked, other] of [
    ['saves.fake-server', 'saves.journal'],
    ['saves.journal', 'saves.fake-server']
  ]) {
    test(`run.sh starts the fake RomM on the AppImage's Electron for ${asked}, and stops it after the app`, () => {
      const { from, manifest } = fetchedPayloads(['roms/snes/galleon-snes-save.sfc'])
      const out = mkdtempSync(join(tmpdir(), 'bundle-out-'))
      writeBundle({ root: ROOT, out, sha: SHA, builtAt: BUILT_AT, payloads: from, manifest })
      const bundle = unpackLikeTheBridge(out)
      writeFileSync(join(bundle, 'harness-request.json'), `{"checks": ["${asked}"]}\n`)
      const seen = join(mkdtempSync(join(tmpdir(), 'bundle-seen-')), 'fake.json')
      // Extracted, the AppImage holds an "Electron" that is this Node; run, it
      // is an app that calls the fake with the token run.sh made.
      const appimage =
        '#!/bin/sh\n' +
        'if [ "$1" = --appimage-extract ]; then\n' +
        '  mkdir -p squashfs-root\n' +
        `  printf '#!/bin/sh\\nexec "%s" "$@"\\n' '${process.execPath}' >squashfs-root/galleon\n` +
        '  chmod 0755 squashfs-root/galleon; exit 0\n' +
        'fi\n' +
        "python3 -I -c 'import json, os, sys, urllib.request\n" +
        'home = os.environ["GALLEON_HOME"]\n' +
        'asked = json.load(open(os.path.join(home, "self-test-request.json")))\n' +
        'fake = asked["fakeRomm"]\n' +
        'state = os.path.join(os.path.dirname(home), "fake-romm")\n' +
        'ready = json.load(open(os.path.join(state, "ready.json")))\n' +
        'token = open(fake["tokenFile"]).read().strip()\n' +
        'req = urllib.request.Request(fake["baseUrl"] + "/api/saves?rom_id=1",\n' +
        '    headers={"Authorization": "Bearer " + token})\n' +
        'status = urllib.request.urlopen(req).status\n' +
        'req = urllib.request.Request(fake["baseUrl"] + "/api/roms/2",\n' +
        '    headers={"Authorization": "Bearer " + token})\n' +
        'game = json.load(urllib.request.urlopen(req))\n' +
        'req = urllib.request.Request(fake["controlUrl"] + "/state",\n' +
        '    headers={"Authorization": "Bearer " + token})\n' +
        'steered = urllib.request.urlopen(req).status\n' +
        'json.dump({"status": status, "requested": fake["baseUrl"], "checks": asked["checks"],\n' +
        '    "control": fake["controlUrl"], "steered": steered,\n' +
        '    "game": [game["fs_name"], game["platform_slug"]], **ready}, open(sys.argv[1], "w"))' +
        `' '${seen}'\n` +
        selfTestApp().slice('#!/bin/sh\n'.length)
      const { run, results, testDir } = runHarness(bundle, SHA, appimage)
      assert.equal(run.status, 0, run.stderr)
      const log = readFileSync(join(results, 'logs/harness.log'), 'utf8')
      assert.match(log, /^fake RomM: http:\/\/127\.0\.0\.1:\d+$/m)
      const fake = JSON.parse(readFileSync(seen, 'utf8'))
      assert.equal(fake.status, 200)
      assert.match(fake.baseUrl, /^http:\/\/127\.0\.0\.1:\d+$/)
      assert.equal(fake.requested, fake.baseUrl, 'the request names the fake it started')
      // saves.journal steers the fake through its control, also on loopback.
      assert.match(fake.controlUrl, /^http:\/\/127\.0\.0\.1:\d+$/)
      assert.equal(fake.control, fake.controlUrl, 'the request names its control')
      assert.equal(fake.steered, 200)
      assert.ok(fake.checks.includes(asked), 'the app is asked for the check')
      assert.ok(!fake.checks.includes(other), 'and not for the one the bundle left out')
      // RetroArch's SNES payload, which the self-test's child downloads to play.
      assert.deepEqual(fake.game, ['galleon-snes-save.sfc', 'snes'])
      assert.ok(!running(fake.pid), 'the fake is stopped')
      assert.ok(!existsSync(join(testDir, 'fake-romm')), 'its state and the extracted AppImage go')
      const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
      assert.equal(summary.checks[0].result, 'pass')
      // The token stays on the device.
      const token = /[0-9a-f]{64}/
      for (const name of readdirSync(join(results, 'logs'))) {
        assert.doesNotMatch(readFileSync(join(results, 'logs', name), 'utf8'), token, name)
      }
    })
  }

  test('run.sh starts no fake RomM unless asked', () => {
    const bundle = unpackLikeTheBridge(built())
    writeFileSync(join(bundle, 'harness-request.json'), '{"checks": []}\n')
    const { run, results, testDir } = runHarness(bundle, SHA, true)
    assert.equal(run.status, 0, run.stderr)
    assert.doesNotMatch(readFileSync(join(results, 'logs/harness.log'), 'utf8'), /fake RomM/)
    assert.ok(!existsSync(join(testDir, 'fake-romm')))
  })

  test('run.sh --cleanup stops a fake RomM a killed run left, and removes its state', () => {
    const bundle = unpackLikeTheBridge(built())
    const testDir = join(mkdtempSync(join(tmpdir(), 'bundle-testroot-')), SHA)
    const state = join(testDir, 'fake-romm')
    mkdirSync(join(state, 'squashfs-root'), { recursive: true })
    const left = spawn('/bin/sh', ['-c', 'while :; do sleep 0.1; done'], { stdio: 'ignore' })
    const start = readFileSync(`/proc/${left.pid}/stat`, 'utf8').split(') ')[1].split(' ')[19]
    const boot = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim()
    writeFileSync(join(state, 'fake-romm.id'), `${left.pid} ${boot} ${start}\n`)
    const run = spawnSync('/bin/sh', [join(bundle, 'run.sh'), '--cleanup'], {
      env: { PATH: process.env.PATH, GALLEON_TEST_DIR: testDir }
    })
    const exited = left.exitCode !== null || left.signalCode !== null || !running(left.pid!)
    left.kill('SIGKILL')
    assert.equal(run.status, 0, String(run.stderr))
    assert.ok(exited, 'the recorded fake is stopped')
    assert.ok(!existsSync(state))
  })

  test('run.sh writes the launch request for this build while it runs, and removes it', () => {
    const testRoot = mkdtempSync(join(tmpdir(), 'bundle-testroot-'))
    const seen = join(mkdtempSync(join(tmpdir(), 'bundle-seen-')), 'current.json')
    // armada-power is called mid-run, after the request is written.
    const bin = mkdtempSync(join(tmpdir(), 'bundle-bin-'))
    writeFileSync(
      join(bin, 'armada-power'),
      `#!/bin/sh\n[ -e '${seen}' ] || cp -p '${join(testRoot, 'current.json')}' '${seen}'\n`
    )
    chmodSync(join(bin, 'armada-power'), 0o755)
    const { run, results, testDir } = runHarness(unpackLikeTheBridge(built()), SHA, true, {
      GALLEON_TEST_ROOT: testRoot,
      DEVICE_TEST_BUDGET_SECONDS: '600',
      PATH: `${bin}:${process.env.PATH}`
    })
    assert.equal(run.status, 0, run.stderr)
    const request = JSON.parse(readFileSync(seen, 'utf8'))
    assert.deepEqual(
      [request.appimage, request.home, request.results, request.sha],
      [join(results, 'Galleon-arm64.AppImage'), join(testDir, 'home'), results, SHA]
    )
    const left = request.expires - Date.now() / 1000
    assert.ok(left > 500 && left <= 600, String(left))
    assert.equal(statSync(seen).mode & 0o077, 0)
    assert.ok(!existsSync(join(testRoot, 'current.json')))
    assert.equal(
      JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8')).checks[0].result,
      'pass'
    )
    // The shortcut started by hand afterwards starts nothing.
    rmSync(join(testDir, 'home/launch'), { recursive: true })
    const byHand = spawnSync('/bin/sh', [join(testRoot, 'launch.sh')], {
      env: { PATH: process.env.PATH },
      encoding: 'utf8'
    })
    assert.equal(byHand.status, 0, byHand.stderr)
    assert.ok(!existsSync(join(testDir, 'home/launch')))
  })

  test('run.sh gives the app a self-test request it takes, and removes it', () => {
    const testRoot = mkdtempSync(join(tmpdir(), 'bundle-testroot-'))
    const testDir = join(testRoot, SHA)
    const seen = join(mkdtempSync(join(tmpdir(), 'bundle-seen-')), 'request.json')
    // armada-power is called mid-run, after the request is written.
    const bin = mkdtempSync(join(tmpdir(), 'bundle-bin-'))
    writeFileSync(
      join(bin, 'armada-power'),
      `#!/bin/sh\n[ -e '${seen}' ] || cp -p '${join(testDir, 'home', REQUEST_FILE)}' '${seen}'\n`
    )
    chmodSync(join(bin, 'armada-power'), 0o755)
    const { run, results } = runHarness(unpackLikeTheBridge(built()), SHA, true, {
      GALLEON_TEST_ROOT: testRoot,
      DEVICE_TEST_BUDGET_SECONDS: '600',
      PATH: `${bin}:${process.env.PATH}`
    })
    assert.equal(run.status, 0, run.stderr)
    assert.equal(statSync(seen).mode & 0o077, 0)
    const taken = parseRequest(JSON.parse(readFileSync(seen, 'utf8')))
    assert.equal(taken.kind, 'request')
    const request = taken.kind === 'request' ? taken.request : undefined
    assert.deepEqual(
      [request?.sha, request?.version, request?.resultsDir, request?.handshakeDir],
      [SHA, VERSION, join(results, 'app'), join(testDir, 'handshake')]
    )
    assert.deepEqual(
      [request?.readOnlyServer, request?.privacy, request?.abortOnInput, request?.fakeRomm],
      [true, true, true, null]
    )
    assert.ok(request?.checks.includes('selftest.complete'))
    // The bundle asks for it, and with no fake started the app fails it.
    assert.ok(request?.checks.includes('saves.fake-server'))
    assert.ok(request?.checks.includes('saves.journal'))
    // Only the app can report these, so a request without them leaves the
    // features that name them unable to pass on the device.
    for (const id of ['build.identity', 'update.verify', 'import.rommix']) {
      assert.ok(request?.checks.includes(id), id)
    }
    assert.deepEqual(request?.profiles, ['performance', 'balanced'])
    // The app's budget ends before the bridge's, leaving time to stop it.
    const budget = request?.budgetSeconds ?? 0
    assert.ok(budget > 400 && budget < 600, String(budget))
    // Its run ends by the same time however late it starts.
    const ends = Date.parse(request?.deadline ?? '') - Date.now()
    assert.ok(ends > 400_000 && ends < 600_000, String(request?.deadline))
    assert.ok(lstatSync(join(results, 'app')).isDirectory())
    assert.ok(lstatSync(join(testDir, 'handshake')).isDirectory())
    assert.ok(!existsSync(join(testDir, 'home', REQUEST_FILE)))
    assert.equal(
      JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8')).checks[0].result,
      'pass'
    )
  })

  test('every payload run.sh names is one the real manifest pins', () => {
    const files = JSON.parse(readFileSync(join(ROOT, 'test/fixtures/roms/manifest.json'), 'utf8'))
      .files as { path: string }[]
    const script = readFileSync(join(ROOT, 'test/device/run.sh'), 'utf8')
    const named = [...script.matchAll(/^[a-z]+_payload='([^']+)'$/gm)].map((match) => match[1])
    assert.ok(named.length > 0)
    for (const path of named) {
      assert.ok(
        files.some((file) => file.path === path),
        `${path} is pinned`
      )
    }
  })

  const ps1Files = [
    'roms/psx/galleon-ps1-disc1.bin',
    'roms/psx/galleon-ps1-disc1.cue',
    'roms/psx/galleon-ps1-disc2.bin',
    'roms/psx/galleon-ps1-disc2.cue',
    'roms/psx/galleon-ps1-twodisc.m3u'
  ]

  test('run.sh copies the payloads into the test home, names each emulator its own, and empties the ROM folder', () => {
    const { from, manifest, entries } = fetchedPayloads([
      'roms/gba/gba-tests hello.gba',
      'roms/snes/galleon-snes-save.sfc',
      'roms/ps2/galleon-ps2-hello.iso',
      'roms/gc/galleon-gc-hello.dol',
      'roms/psp/galleon-psp-hello.pbp',
      'roms/dreamcast/galleon-dc-hello.elf',
      'roms/nds/galleon-nds-hello.nds',
      ...ps1Files
    ])
    const out = mkdtempSync(join(tmpdir(), 'bundle-out-'))
    writeBundle({ root: ROOT, out, sha: SHA, builtAt: BUILT_AT, payloads: from, manifest })
    const seen = mkdtempSync(join(tmpdir(), 'bundle-seen-'))
    const { run, results, testDir } = runHarness(unpackLikeTheBridge(out), SHA, payloadApp(seen), {
      DEVICE_TEST_BUDGET_SECONDS: '600'
    })
    assert.equal(run.status, 0, run.stderr)
    const request = JSON.parse(readFileSync(join(seen, 'request.json'), 'utf8'))
    assert.deepEqual(request.payloads, {
      retroarch: 'roms/snes/galleon-snes-save.sfc',
      armsx2: 'roms/ps2/galleon-ps2-hello.iso',
      dolphin: 'roms/gc/galleon-gc-hello.dol',
      ppsspp: 'roms/psp/galleon-psp-hello.pbp',
      flycast: 'roms/dreamcast/galleon-dc-hello.elf',
      melonds: 'roms/nds/galleon-nds-hello.nds',
      duckstation: 'roms/psx/galleon-ps1-twodisc.m3u'
    })
    for (const id of [
      'launch.retroarch',
      'exit.retroarch',
      'launch.armsx2',
      'exit.armsx2',
      'launch.dolphin',
      'exit.dolphin',
      'launch.ppsspp',
      'exit.ppsspp',
      'launch.flycast',
      'exit.flycast',
      'pads.flycast',
      'launch.melonds',
      'exit.melonds',
      'launch.duckstation',
      'exit.duckstation'
    ]) {
      assert.ok(request.checks.includes(id), id)
    }
    // Only RetroArch's cartridge writes a save of its own.
    assert.deepEqual(request.savingPayloads, ['retroarch'])
    // The two-disc playlist, in the core whose own BIOS boots it.
    assert.deepEqual(request.playlist, {
      emulator: 'retroarch',
      payload: 'roms/psx/galleon-ps1-twodisc.m3u',
      variant: 'pcsx_rearmed'
    })
    assert.ok(request.checks.includes('multidisc.playlist'))
    // While the app ran, every payload was in its ROM folder as pinned.
    const held = JSON.parse(readFileSync(join(seen, 'roms.json'), 'utf8'))
    assert.deepEqual(held, Object.fromEntries(entries.map((entry) => [entry.path, entry.sha256])))
    // Afterwards nothing is left of them, nor of the ROM the app downloaded.
    assert.ok(!existsSync(join(testDir, 'home', 'roms')))
    const check = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8')).checks[0]
    assert.deepEqual([check.id, check.result], ['harness.run', 'pass'])
  })

  test('run.sh names no payload, and fails harness.run, when a payload is not the pinned bytes', () => {
    // The playlist is already on disk when the last file fails verification.
    const { from, manifest } = fetchedPayloads([...ps1Files, 'roms/snes/galleon-snes-save.sfc'])
    const out = mkdtempSync(join(tmpdir(), 'bundle-out-'))
    writeBundle({ root: ROOT, out, sha: SHA, builtAt: BUILT_AT, payloads: from, manifest })
    const bundle = unpackLikeTheBridge(out)
    writeFileSync(join(bundle, 'payloads/roms/snes/galleon-snes-save.sfc'), 'other bytes')
    const seen = mkdtempSync(join(tmpdir(), 'bundle-seen-'))
    const { run, results, testDir } = runHarness(bundle, SHA, payloadApp(seen), {
      DEVICE_TEST_BUDGET_SECONDS: '600'
    })
    assert.equal(run.status, 0, run.stderr)
    const request = JSON.parse(readFileSync(join(seen, 'request.json'), 'utf8'))
    const held = JSON.parse(readFileSync(join(seen, 'roms.json'), 'utf8'))
    assert.ok(held['roms/psx/galleon-ps1-twodisc.m3u'])
    assert.deepEqual(request.payloads, {})
    assert.ok(!request.checks.includes('launch.retroarch'))
    assert.ok(!request.checks.includes('launch.duckstation'))
    assert.ok(!request.checks.includes('exit.duckstation'))
    assert.equal(request.playlist, undefined)
    assert.ok(!request.checks.includes('multidisc.playlist'))
    assert.ok(!existsSync(join(testDir, 'home', 'roms')))
    const check = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8')).checks[0]
    assert.deepEqual(
      [check.result, check.reason],
      ['fail', 'the payloads could not be copied into the test home']
    )
  })

  test('run.sh asks for no emulator check from a bundle without payloads', () => {
    const seen = mkdtempSync(join(tmpdir(), 'bundle-seen-'))
    const { run, results } = runHarness(unpackLikeTheBridge(built()), SHA, payloadApp(seen), {
      DEVICE_TEST_BUDGET_SECONDS: '600'
    })
    assert.equal(run.status, 0, run.stderr)
    const request = JSON.parse(readFileSync(join(seen, 'request.json'), 'utf8'))
    assert.deepEqual(request.payloads, {})
    assert.ok(!request.checks.some((id: string) => id.startsWith('launch.')))
    assert.ok(!request.checks.some((id: string) => id.startsWith('exit.')))
    assert.deepEqual(readFileSync(join(seen, 'roms.json'), 'utf8'), '{}')
    const check = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8')).checks[0]
    assert.equal(check.result, 'pass')
  })

  test('run.sh --cleanup removes the ROMs a stopped run left in the test home', () => {
    const bundle = unpackLikeTheBridge(built())
    const testDir = mkdtempSync(join(tmpdir(), 'bundle-testdir-'))
    mkdirSync(join(testDir, 'home/roms/gba'), { recursive: true })
    writeFileSync(join(testDir, 'home/roms/gba/left.gba'), 'rom')
    const run = spawnSync('/bin/sh', [join(bundle, 'run.sh'), '--cleanup'], {
      env: { PATH: process.env.PATH, GALLEON_TEST_DIR: testDir }
    })
    assert.equal(run.status, 0)
    assert.ok(!existsSync(join(testDir, 'home/roms')))
  })

  test('run.sh writes no launch request and fails harness.run without a self-test request', () => {
    const testRoot = mkdtempSync(join(tmpdir(), 'bundle-testroot-'))
    const seen = join(mkdtempSync(join(tmpdir(), 'bundle-seen-')), 'current.json')
    const bin = mkdtempSync(join(tmpdir(), 'bundle-bin-'))
    writeFileSync(
      join(bin, 'armada-power'),
      `#!/bin/sh\n[ -e '${seen}' ] || cp -p '${join(testRoot, 'current.json')}' '${seen}' 2>/dev/null\nexit 0\n`
    )
    chmodSync(join(bin, 'armada-power'), 0o755)
    // A budget too short to leave the app any time is one the request refuses.
    const { run, results } = runHarness(unpackLikeTheBridge(built()), SHA, true, {
      GALLEON_TEST_ROOT: testRoot,
      DEVICE_TEST_BUDGET_SECONDS: '60',
      PATH: `${bin}:${process.env.PATH}`
    })
    assert.equal(run.status, 0, run.stderr)
    const check = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8')).checks[0]
    assert.deepEqual(
      [check.result, check.reason],
      ['fail', 'the self-test request could not be written']
    )
    assert.ok(!existsSync(seen))
  })

  test('run.sh --cleanup removes the self-test request a stopped run left', () => {
    const bundle = unpackLikeTheBridge(built())
    const testDir = mkdtempSync(join(tmpdir(), 'bundle-testdir-'))
    mkdirSync(join(testDir, 'home'))
    writeFileSync(join(testDir, 'home', REQUEST_FILE), '{}')
    writeFileSync(join(testDir, 'home', 'self-test-request.taken.json'), '{}')
    const run = spawnSync('/bin/sh', [join(bundle, 'run.sh'), '--cleanup'], {
      env: { PATH: process.env.PATH, GALLEON_TEST_DIR: testDir }
    })
    assert.equal(run.status, 0)
    assert.ok(!existsSync(join(testDir, 'home', REQUEST_FILE)))
    assert.ok(!existsSync(join(testDir, 'home', 'self-test-request.taken.json')))
  })
})

/**
 * A RomM on loopback holding one Argosy device and one system with no saves,
 * or answering every request with a server error, or holding a save whose id
 * the script cannot read and stops on, that logs each request's
 * method and path; and an owner's home whose stock RomMix is signed in to it.
 */
function argosyServer(mode: 'ok' | 'error' | 'crash') {
  const requests = join(mkdtempSync(join(tmpdir(), 'bundle-romm-')), 'requests')
  const server = pythonServer(
    'import http.server, json, sys\n' +
      'class H(http.server.BaseHTTPRequestHandler):\n' +
      '    def answer(self):\n' +
      '        open(sys.argv[2], "a").write(self.command + " " + self.path + "\\n")\n' +
      '        bodies = {"/api/devices": [{"id": 7, "client": "argosy"}],\n' +
      '                  "/api/platforms": [{"id": 1, "slug": "gba"}]}\n' +
      '        if sys.argv[3] == "crash":\n' +
      '            bodies["/api/saves"] = [{"id": "x", "rom_id": 9, "origin_device_id": 7}]\n' +
      '        body = json.dumps(bodies.get(self.path.split("?")[0], [])).encode()\n' +
      '        self.send_response(500 if sys.argv[3] == "error" else 200)\n' +
      '        self.send_header("Content-Length", str(len(body)))\n' +
      '        self.end_headers(); self.wfile.write(body)\n' +
      '    do_GET = do_POST = do_PUT = do_DELETE = answer\n' +
      '    def log_message(self, *args): pass\n' +
      's = http.server.HTTPServer(("127.0.0.1", 0), H)\n' +
      'open(sys.argv[1] + ".tmp", "w").write(str(s.server_address[1]))\n' +
      'import os; os.rename(sys.argv[1] + ".tmp", sys.argv[1])\n' +
      's.serve_forever()\n',
    requests,
    mode
  )
  const home = mkdtempSync(join(tmpdir(), 'bundle-owner-'))
  const config = join(home, 'rommix/config')
  mkdirSync(config, { recursive: true })
  writeFileSync(
    join(config, 'settings.json'),
    JSON.stringify({ server: { baseUrl: `http://127.0.0.1:${server.port}`, authMode: 'token' } })
  )
  writeFileSync(
    join(config, 'credentials.bin'),
    Buffer.concat([Buffer.from('RAW1'), Buffer.from(JSON.stringify({ accessToken: ARGOSY_TOKEN }))])
  )
  return { home, server, requests }
}

const ARGOSY_TOKEN = 'argosy-shapes-test-token'

/** No published file names the server's address or the token. */
function assertNothingNamesTheServer(results: string, port: number) {
  for (const name of readdirSync(results, { recursive: true, encoding: 'utf8' })) {
    const path = join(results, name)
    if (!statSync(path).isFile()) continue
    const text = readFileSync(path, 'utf8')
    assert.ok(!text.includes(`:${port}`), name)
    assert.ok(!text.includes(ARGOSY_TOKEN), name)
  }
}
