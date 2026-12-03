import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import {
  BUILD_INFO_NAME,
  BUNDLE_NAME,
  FAKE_ROMM,
  FAKE_ROMM_NOTICES,
  buildInfo,
  payloadNotices,
  writeBundle
} from './device-bundle.mjs'
import { sha256 } from './agent/fetch-fixtures.mjs'
import { FAKE_ROMM_TITLE, parseArgs as parseFakeArgs } from '../test/device/fake-romm/main.ts'
import { contentHash, zip } from '../test/saves/fixtures.mjs'
import { REQUEST_FILE, parseRequest } from '../src/main/selftest.ts'
import {
  ROOT,
  SHA,
  BUILT_AT,
  VERSION,
  CONFIG,
  CONFIG_PATTERN,
  fetchedPayloads,
  built,
  unpackLikeTheBridge,
  fakeSession,
  APPID,
  withShortcut,
  selfTestApp,
  payloadApp,
  fakeArmadaPower,
  fakeSteamosctl,
  writtenPid,
  profileAskingApp,
  runHarness,
  running,
  pythonServer
} from './device-bundle-harness.ts'

/**
 * The bundle is the one thing the bridge on the Nova runs, and it cannot be
 * looked at there: a bundle the bridge refuses to unpack, or a run.sh that
 * writes no summary, means no device result for any feature at all.
 */

describe('device-bundle', () => {
  test('build-info refuses anything but a full commit and an integer contract', () => {
    const fields = { sha: SHA, version: '1.0.0', builtAt: BUILT_AT, bundleContract: 1 }
    assert.deepEqual(buildInfo(fields), fields)
    assert.throws(() => buildInfo({ ...fields, sha: 'abc123' }), /40-character/)
    assert.throws(() => buildInfo({ ...fields, sha: 'A'.repeat(40) }), /40-character/)
    assert.throws(() => buildInfo({ ...fields, bundleContract: Number.NaN }), /contract/)
  })

  test('build-info names the commit, the version and the bundle contract', () => {
    const info = JSON.parse(readFileSync(join(built(), BUILD_INFO_NAME), 'utf8'))
    const contract = JSON.parse(readFileSync(join(ROOT, 'test/device/bundle.json'), 'utf8'))
    assert.deepEqual(info, {
      sha: SHA,
      version: VERSION,
      builtAt: BUILT_AT,
      bundleContract: contract.contract
    })
  })

  test('the same commit packs to the same bytes', () => {
    const one = readFileSync(join(built(), BUNDLE_NAME))
    const two = readFileSync(join(built(), BUNDLE_NAME))
    assert.ok(one.equals(two))
  })

  test('the bridge unpacks it and finds run.sh, the manifest and its own next copy', () => {
    const bundle = unpackLikeTheBridge(built())
    const listing = execFileSync('find', ['.', '-type', 'f'], { cwd: bundle, encoding: 'utf8' })
      .split('\n')
      .filter(Boolean)
      .sort()
    for (const file of [
      './run.sh',
      './bundle.json',
      './build-info.json',
      './ownerstate.py',
      './owner-state.json',
      './signin.py',
      './shortcuts.py',
      './steamcef.py',
      './launch.sh',
      './current.py',
      './launched.py',
      './session.py',
      './audio.py',
      './powerprofile.py',
      './selftestrequest.py',
      './mergesummary.py',
      './payloads.py',
      './fakeromm.py',
      './fake-romm/fake-romm.cjs',
      './fake-romm/THIRD_PARTY.md',
      './bridge/galleon_device_bridge.py',
      './bridge/install.sh',
      './bridge/VERSION.json',
      './bridge/systemd/galleon-device-bridge.timer'
    ]) {
      assert.ok(listing.includes(file), `${file} is in the bundle`)
    }
    assert.ok(!listing.some((file) => file.includes('test_')), 'no bridge or helper tests')
    assert.ok(!listing.some((file) => file.endsWith('.ts')), "the fake's sources stay behind")
    const notices = readFileSync(join(bundle, FAKE_ROMM_NOTICES), 'utf8')
    for (const name of ['yauzl', 'pend']) {
      assert.match(notices, new RegExp(`^## ${name} \\S+ \\(MIT\\)$`, 'm'), `${name}'s licence`)
    }
    assert.match(notices, /Permission is hereby granted/)
    assert.equal(JSON.parse(readFileSync(join(bundle, 'bundle.json'), 'utf8')).minBridge, 1)
  })

  test('the bundle carries the pinned payloads, their manifest entries and licences', () => {
    const { from, manifest, entries } = fetchedPayloads()
    const out = mkdtempSync(join(tmpdir(), 'bundle-out-'))
    writeBundle({ root: ROOT, out, sha: SHA, builtAt: BUILT_AT, payloads: from, manifest })
    const bundle = unpackLikeTheBridge(out)
    for (const entry of entries) {
      const bytes = readFileSync(join(bundle, 'payloads', entry.path))
      assert.equal(sha256(bytes), entry.sha256, `${entry.path} is the pinned bytes`)
    }
    assert.deepEqual(
      JSON.parse(readFileSync(join(bundle, 'payloads/manifest.json'), 'utf8')).files,
      entries
    )
    const notices = readFileSync(join(bundle, 'payloads/THIRD_PARTY.md'), 'utf8')
    assert.match(notices, /^# Test payloads\n/)
    assert.match(notices, /Permission is hereby granted/)
    // The bundle is built from the payloads as fetched, nothing else in their folder.
    assert.deepEqual(readdirSync(join(bundle, 'payloads')).sort(), [
      'THIRD_PARTY.md',
      'manifest.json',
      'roms'
    ])
  })

  test('a payload that is missing, linked or not the pinned bytes builds no bundle', () => {
    const cases: [string, (from: string, path: string) => void, RegExp][] = [
      ['missing', (from, path) => rmSync(join(from, path)), /is not in .*; fetch it first/],
      [
        'changed',
        (from, path) => writeFileSync(join(from, path), 'other bytes'),
        /is not the bytes the manifest pins/
      ],
      [
        'linked',
        (from, path) => {
          const bytes = readFileSync(join(from, path))
          const elsewhere = join(from, '..', 'elsewhere')
          writeFileSync(elsewhere, bytes)
          rmSync(join(from, path))
          symlinkSync(elsewhere, join(from, path))
        },
        /is not a plain file/
      ]
    ]
    for (const [name, spoil, message] of cases) {
      const { from, manifest, entries } = fetchedPayloads()
      spoil(from, entries[1].path)
      const out = mkdtempSync(join(tmpdir(), 'bundle-out-'))
      assert.throws(
        () => writeBundle({ root: ROOT, out, sha: SHA, payloads: from, manifest }),
        message,
        name
      )
      assert.ok(!existsSync(join(out, BUNDLE_NAME)), `${name}: no bundle`)
    }
  })

  test('the fake RomM runs from the bundle alone, hashes a zip, and stops on SIGTERM', async (t) => {
    const bundle = unpackLikeTheBridge(built())
    const home = mkdtempSync(join(tmpdir(), 'fake-romm-run-'))
    t.after(() => rmSync(home, { recursive: true, force: true }))
    const ready = join(home, 'ready.json')
    // From a folder with no node_modules above it, as on the Nova; the
    // variable is what run.sh sets for Electron and plain Node ignores.
    const child = spawn(
      process.execPath,
      [join(bundle, FAKE_ROMM), '--rom-ids', '5,9', '--scratch', home, '--ready', ready],
      {
        cwd: home,
        env: { PATH: process.env.PATH, ELECTRON_RUN_AS_NODE: '1', FAKE_ROMM_TOKEN: 'tok' },
        stdio: 'ignore'
      }
    )
    t.after(() => child.kill('SIGKILL'))
    const exited = new Promise<number | null>((resolve) => child.on('exit', resolve))
    const pid = (() => {
      const by = Date.now() + 10_000
      while (!existsSync(ready)) {
        assert.ok(Date.now() < by, 'the fake wrote its ready file')
        execFileSync('sleep', ['0.05'])
      }
      return JSON.parse(readFileSync(ready, 'utf8')) as { baseUrl: string; pid: number }
    })()
    assert.equal(pid.pid, child.pid)
    assert.match(pid.baseUrl, /^http:\/\/127\.0\.0\.1:\d+$/)
    // Not `galleon`, the AppImage's own name, which reads as Galleon in use
    // and would skip the run (bridge BUSY_PROCESSES, session.py check).
    if (process.platform === 'linux')
      assert.equal(readFileSync(`/proc/${pid.pid}/comm`, 'utf8'), 'galleon-fakerom\n')

    assert.equal((await fetch(`${pid.baseUrl}/api/saves?rom_id=5`)).status, 401)
    const entries = [
      { name: 'b.bin', data: Buffer.from('second') },
      { name: 'a.bin', data: Buffer.from('first') }
    ]
    const form = new FormData()
    form.append('saveFile', new Blob([zip(entries)]), 'card.zip')
    const saved = await fetch(`${pid.baseUrl}/api/saves?rom_id=5`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok' },
      body: form
    })
    assert.equal(saved.status, 200)
    assert.equal(
      ((await saved.json()) as { content_hash: string }).content_hash,
      contentHash(entries)
    )

    child.kill('SIGTERM')
    assert.equal(await exited, 0)
    await assert.rejects(fetch(`${pid.baseUrl}/api/heartbeat`))
  })

  test('the fake RomM names itself apart from Galleon, as the kernel cuts names', () => {
    assert.equal(FAKE_ROMM_TITLE.slice(0, 15), 'galleon-fakerom')
    const busy = execFileSync(
      'python3',
      [
        '-I',
        '-c',
        'import sys; sys.path.insert(0, sys.argv[1]); import galleon_device_bridge as b; ' +
          'print(" ".join(b.DEFAULTS["BUSY_PROCESSES"].split() + ' +
          'b.PROFILE_DEFAULTS["deck"]["BUSY_PROCESSES"].split()))',
        join(ROOT, 'tools/device-bridge')
      ],
      { encoding: 'utf8' }
    )
      .trim()
      .split(' ')
    assert.ok(busy.includes('galleon'))
    assert.ok(!busy.includes(FAKE_ROMM_TITLE.slice(0, 15)))
  })

  test('the fake RomM refuses to start without a token, ROM ids or its files', () => {
    const env = { FAKE_ROMM_TOKEN: 'tok' }
    const args = ['--rom-ids', '3', '--scratch', '/s', '--ready', '/r']
    assert.deepEqual(parseFakeArgs(args, env), {
      token: 'tok',
      romIds: [3],
      scratch: '/s',
      ready: '/r'
    })
    assert.throws(() => parseFakeArgs(args, {}), /FAKE_ROMM_TOKEN/)
    assert.throws(() => parseFakeArgs(['--rom-ids', '3,x', ...args.slice(2)], env), /rom-ids/)
    assert.throws(() => parseFakeArgs(['--rom-ids', '', ...args.slice(2)], env), /rom-ids/)
    assert.throws(() => parseFakeArgs(args.slice(0, 4), env), /required/)
    assert.throws(() => parseFakeArgs(['--token', 'x', ...args], env), /unknown option --token/)
  })

  test("the payload notices are THIRD_PARTY.md's test payloads part, licence text and all", () => {
    const text = [
      '# Other',
      'kept out',
      '# Test payloads',
      '',
      '## gba-tests',
      '```',
      '# not a heading',
      '```',
      '# After',
      'kept out'
    ].join('\n')
    assert.equal(
      payloadNotices(text),
      '# Test payloads\n\n## gba-tests\n```\n# not a heading\n```\n'
    )
    assert.throws(() => payloadNotices('# Other\n'), /no "# Test payloads" part/)
  })

  test("the real manifest's payloads all have their notice in THIRD_PARTY.md", () => {
    const notices = payloadNotices(readFileSync(join(ROOT, 'THIRD_PARTY.md'), 'utf8'))
    const files = JSON.parse(readFileSync(join(ROOT, 'test/fixtures/roms/manifest.json'), 'utf8'))
      .files as { url: string }[]
    for (const { url } of files) {
      const project = url.split('/').slice(3, 5).join('/')
      assert.ok(notices.includes(`https://github.com/${project}`), `${project} has its notice`)
    }
    // Nothing but the payloads' own notices travels with them.
    for (const [, heading] of notices.matchAll(/^## (.+)$/gm)) {
      assert.ok(
        files.some(({ url }) => url.includes(`/${heading}/`)),
        `${heading} is a payload's project`
      )
    }
  })

  test("run.sh writes a summary with harness.run passing for its own commit, and the app's checks", () => {
    const { run, results, testDir } = runHarness(unpackLikeTheBridge(built()), SHA, selfTestApp())
    assert.equal(run.status, 0, run.stderr)
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.equal(summary.schema, 1)
    assert.equal(summary.sha, SHA)
    assert.equal(summary.version, VERSION)
    assert.equal(summary.status, 'complete')
    assert.deepEqual(
      summary.checks.map((check: { id: string; result: string }) => [check.id, check.result]),
      [
        ['harness.run', 'pass'],
        ['safety.owner-state', 'pass'],
        ['argosy.shapes', 'skip'],
        ['selftest.complete', 'pass']
      ]
    )
    assert.deepEqual(summary.checks[3].evidence, ['app/logs/selftest.log'])
    assert.ok(summary.notes.includes('app summary: complete'), summary.notes.join('; '))
    // Only the merged summary is left for the bridge to publish.
    assert.ok(!existsSync(join(testDir, 'harness-summary.json')))
    assert.ok(!readdirSync(results).some((name) => name.startsWith('.')))
    assert.ok(readFileSync(join(results, 'logs/harness.log'), 'utf8').includes('pass'))
  })

  test('run.sh fails harness.run for another commit or a missing AppImage', () => {
    const bundle = unpackLikeTheBridge(built())
    for (const [sha, appimage, why] of [
      ['b'.repeat(40), true, /another commit/],
      [SHA, false, /AppImage/]
    ] as const) {
      const { run, results } = runHarness(bundle, sha, appimage)
      assert.equal(run.status, 0, run.stderr)
      const [check] = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8')).checks
      assert.equal(check.result, 'fail')
      assert.match(check.reason, why)
    }
  })

  test('run.sh copies the power state the device shows, and only reads it', () => {
    const root = mkdtempSync(join(tmpdir(), 'bundle-root-'))
    const put = (path: string, text: string) => {
      mkdirSync(join(root, path, '..'), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    put('run/armada/perf-state.json', '{"global": {"cores": 8}}')
    put('usr/share/armada/power-profiles.conf', 'default_profile=balanced\n')
    put('sys/devices/system/cpu/cpufreq/policy7/scaling_governor', 'conservative\n')
    put('sys/class/devfreq/3d00000.gpu/governor', 'simple_ondemand\n')
    const bin = mkdtempSync(join(tmpdir(), 'bundle-bin-'))
    const calls = join(bin, 'calls')
    writeFileSync(
      join(bin, 'armada-power'),
      `#!/bin/sh\necho "$*" >>'${calls}'\necho "profile: balanced"\n`
    )
    chmodSync(join(bin, 'armada-power'), 0o755)

    const { run, results } = runHarness(unpackLikeTheBridge(built()), SHA, true, {
      GALLEON_FACTS_ROOT: root,
      PATH: `${bin}:${process.env.PATH}`
    })
    assert.equal(run.status, 0, run.stderr)
    const facts = readFileSync(join(results, 'logs/power-facts.txt'), 'utf8')
    for (const line of [
      '== /run/armada/perf-state.json\n{"global": {"cores": 8}}',
      '== /etc/armada/power-profiles.conf\n(unreadable)',
      '== /usr/share/armada/power-profiles.conf\ndefault_profile=balanced',
      '== /sys/devices/system/cpu/cpufreq/policy7/scaling_governor\nconservative',
      '== /sys/class/devfreq/3d00000.gpu/governor\nsimple_ondemand',
      '== armada-power status\nprofile: balanced\n(exit 0)'
    ]) {
      assert.ok(facts.includes(line), `power-facts.txt has ${JSON.stringify(line)}`)
    }
    // `profile` with an argument would switch it; with nothing asked of it
    // the harness only reads.
    assert.deepEqual([...new Set(readFileSync(calls, 'utf8').trim().split('\n'))].sort(), [
      'profile',
      'status'
    ])
    const [check] = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8')).checks
    assert.deepEqual(check.evidence, ['logs/harness.log', 'logs/power-facts.txt'])
  })

  test('run.sh still passes where none of the power files or armada-power exist', () => {
    const root = mkdtempSync(join(tmpdir(), 'bundle-empty-'))
    const { run, results } = runHarness(unpackLikeTheBridge(built()), SHA, true, {
      GALLEON_FACTS_ROOT: root,
      PATH: '/usr/bin:/bin'
    })
    assert.equal(run.status, 0, run.stderr)
    const facts = readFileSync(join(results, 'logs/power-facts.txt'), 'utf8')
    assert.match(facts, /== \/run\/armada\/perf-state.json\n\(unreadable\)/)
    assert.match(facts, /== armada-power status\n\(not installed\)/)
    const [check] = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8')).checks
    assert.equal(check.result, 'pass')
  })

  test('run.sh skips, with the reason, when Game Mode is not running', () => {
    const bundle = unpackLikeTheBridge(built())
    const { run, results } = runHarness(bundle, SHA, true, {}, fakeSession(true))
    assert.equal(run.status, 10, run.stderr)
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.equal(summary.status, 'skipped')
    assert.equal(summary.sha, SHA)
    assert.match(summary.reason, /Game Mode is not running/)
    assert.deepEqual(summary.checks, [])
  })

  test('run.sh puts the shortcut executable in the test root and finds the shortcut Steam lists', () => {
    const testRoot = mkdtempSync(join(tmpdir(), 'bundle-testroot-'))
    // A link left where launch.sh goes is replaced, never written through.
    const elsewhere = join(mkdtempSync(join(tmpdir(), 'bundle-elsewhere-')), 'file')
    writeFileSync(elsewhere, 'untouched\n')
    symlinkSync(elsewhere, join(testRoot, 'launch.sh'))
    const { run, results } = runHarness(unpackLikeTheBridge(built()), SHA, selfTestApp(), {
      GALLEON_TEST_ROOT: testRoot
    })
    assert.equal(run.status, 0, run.stderr)
    assert.equal(readFileSync(elsewhere, 'utf8'), 'untouched\n')
    for (const name of ['launch.sh', 'current.py', 'launched.py']) {
      const copied = lstatSync(join(testRoot, name))
      assert.ok(copied.isFile() && (copied.mode & 0o111) !== 0, name)
      assert.equal(
        readFileSync(join(testRoot, name), 'utf8'),
        readFileSync(join(ROOT, 'test/device', name), 'utf8')
      )
    }
    const record = JSON.parse(readFileSync(join(testRoot, 'shortcut.json'), 'utf8'))
    assert.deepEqual(record, {
      name: 'Galleon Device Test',
      exe: join(testRoot, 'launch.sh'),
      appid: APPID
    })
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.equal(summary.status, 'complete')
    assert.equal(summary.checks[0].result, 'pass')
    assert.match(
      readFileSync(join(results, 'logs/harness.log'), 'utf8'),
      /"source": "shortcuts.vdf"/
    )
  })

  test('run.sh skips before the owner-state manifest when Steam cannot be asked for the shortcut', () => {
    const { run, results, testDir } = runHarness(unpackLikeTheBridge(built()), SHA, true, {
      GALLEON_STEAM_CEF: 'http://127.0.0.1:1'
    })
    assert.equal(run.status, 10, run.stderr)
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.deepEqual([summary.status, summary.reason], ['skipped', 'steam-cef-unavailable'])
    assert.ok(!existsSync(join(testDir, 'owner-state')))
    assert.ok(!existsSync(join(testDir, 'home')))
  })

  test('run.sh gives the app a test home without sync, and with no sign-in says so', () => {
    const { run, results, testDir } = runHarness(unpackLikeTheBridge(built()), SHA, true)
    assert.equal(run.status, 0, run.stderr)
    const settings = JSON.parse(readFileSync(join(testDir, 'home/config/settings.json'), 'utf8'))
    assert.deepEqual(settings.settings, {
      syncSavesDown: false,
      syncSavesUp: false,
      deviceId: '',
      setupComplete: true
    })
    assert.ok(!existsSync(join(testDir, 'home/config/credentials.bin')))
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.ok(summary.notes.includes('sign-in: no-importable-credentials'), summary.notes)
    assert.equal(summary.checks[0].result, 'pass')
  })

  test("run.sh copies stock RomMix's sign-in into the test home and leaves the owner's alone", () => {
    const home = mkdtempSync(join(tmpdir(), 'bundle-owner-'))
    const config = join(home, 'rommix/config')
    mkdirSync(config, { recursive: true })
    writeFileSync(
      join(config, 'settings.json'),
      JSON.stringify({ server: { baseUrl: 'http://romm.test', authMode: 'token' } })
    )
    const stored = Buffer.concat([
      Buffer.from('RAW1'),
      Buffer.from(JSON.stringify({ accessToken: 'a', refreshToken: 'r', deviceId: 'd' }))
    ])
    writeFileSync(join(config, 'credentials.bin'), stored)
    const { run, results, testDir } = runHarness(unpackLikeTheBridge(built()), SHA, true, {
      HOME: home
    })
    assert.equal(run.status, 0, run.stderr)
    assert.deepEqual(readFileSync(join(config, 'credentials.bin')), stored)
    const copied = readFileSync(join(testDir, 'home/config/credentials.bin'), 'utf8')
    assert.ok(copied.startsWith('RAW1'))
    assert.doesNotMatch(copied, /"r"|"d"/)
    const summary = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8'))
    assert.ok(summary.notes.includes('sign-in: rommix'), summary.notes)
    const owner = summary.checks.find((check: { id: string }) => check.id === 'safety.owner-state')
    assert.equal(owner.result, 'pass')
    assert.doesNotMatch(readFileSync(join(results, 'logs/harness.log'), 'utf8'), /romm\.test/)
  })

  test('run.sh holds the owner state, and keeps the manifest off the results', () => {
    const home = mkdtempSync(join(tmpdir(), 'bundle-owner-'))
    mkdirSync(join(home, CONFIG, '..'), { recursive: true })
    writeFileSync(join(home, CONFIG), 'Volume=100\n')
    const { run, results, testDir } = runHarness(unpackLikeTheBridge(built()), SHA, true, {
      HOME: home
    })
    assert.equal(run.status, 0, run.stderr)
    const checks = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8')).checks
    const owner = checks.find((check: { id: string }) => check.id === 'safety.owner-state')
    assert.deepEqual(
      [owner.result, owner.reason, owner.evidence],
      ['pass', null, ['logs/owner-state.txt']]
    )
    assert.equal(readFileSync(join(results, 'logs/owner-state.txt'), 'utf8'), '')
    const manifest = JSON.parse(readFileSync(join(testDir, 'owner-state/before.json'), 'utf8'))
    assert.ok(CONFIG in manifest.files)
    // Its work done, the backup goes, so a later --cleanup restores nothing stale.
    assert.ok(!existsSync(join(testDir, 'owner-state/backup')))
    const published = execFileSync('find', ['.'], { cwd: results, encoding: 'utf8' })
    assert.ok(!/before|after|backup/.test(published), published)
  })

  test('run.sh fails safety.owner-state when an emulator rewrites its config, and puts it back', () => {
    const home = mkdtempSync(join(tmpdir(), 'bundle-owner-'))
    const config = join(home, CONFIG)
    mkdirSync(join(config, '..'), { recursive: true })
    writeFileSync(config, 'Volume=100\n')
    // Something the run starts rewrites the owner's config; armada-power is
    // the one program the minimal harness runs.
    const bin = mkdtempSync(join(tmpdir(), 'bundle-bin-'))
    writeFileSync(join(bin, 'armada-power'), `#!/bin/sh\necho Volume=0 >'${config}'\n`)
    chmodSync(join(bin, 'armada-power'), 0o755)
    const { run, results } = runHarness(unpackLikeTheBridge(built()), SHA, true, {
      HOME: home,
      PATH: `${bin}:${process.env.PATH}`
    })
    assert.equal(run.status, 0, run.stderr)
    const checks = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8')).checks
    const owner = checks.find((check: { id: string }) => check.id === 'safety.owner-state')
    assert.equal(owner.result, 'fail')
    assert.match(owner.reason, /changed/)
    assert.equal(readFileSync(config, 'utf8'), 'Volume=100\n')
    const log = readFileSync(join(results, 'logs/owner-state.txt'), 'utf8')
    assert.match(log, new RegExp(`^changed: ${CONFIG_PATTERN}$`, 'm'))
    assert.match(log, new RegExp(`^restored: ${CONFIG_PATTERN}$`, 'm'))
  })

  test('run.sh fails safety.owner-state when the run changed a config it then cannot restore', () => {
    const home = mkdtempSync(join(tmpdir(), 'bundle-owner-'))
    const config = join(home, CONFIG)
    mkdirSync(join(config, '..'), { recursive: true })
    writeFileSync(config, 'Volume=100\n')
    // The rewrite also takes the backed-up copy away, keeping only the index.
    const bin = mkdtempSync(join(tmpdir(), 'bundle-bin-'))
    writeFileSync(
      join(bin, 'armada-power'),
      `#!/bin/sh\necho Volume=0 >'${config}'\n` +
        'find "$GALLEON_TEST_DIR/owner-state/backup" -type f ! -name index.json -delete\n'
    )
    chmodSync(join(bin, 'armada-power'), 0o755)
    const { run, results, testDir } = runHarness(unpackLikeTheBridge(built()), SHA, true, {
      HOME: home,
      PATH: `${bin}:${process.env.PATH}`
    })
    assert.equal(run.status, 0, run.stderr)
    const checks = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8')).checks
    const owner = checks.find((check: { id: string }) => check.id === 'safety.owner-state')
    assert.equal(owner.result, 'fail')
    assert.match(owner.reason, /changed/)
    // Left for --cleanup to try again.
    assert.ok(existsSync(join(testDir, 'owner-state/backup/index.json')))
  })

  test('run.sh fails safety.owner-state when a config was put back though the second manifest failed', () => {
    const home = mkdtempSync(join(tmpdir(), 'bundle-owner-'))
    const config = join(home, CONFIG)
    mkdirSync(join(config, '..'), { recursive: true })
    writeFileSync(config, 'Volume=100\n')
    // A folder where the second manifest's temporary file goes makes it fail.
    const bin = mkdtempSync(join(tmpdir(), 'bundle-bin-'))
    writeFileSync(
      join(bin, 'armada-power'),
      `#!/bin/sh\necho Volume=0 >'${config}'\n` +
        'mkdir -p "$GALLEON_TEST_DIR/owner-state/after.json.tmp"\n'
    )
    chmodSync(join(bin, 'armada-power'), 0o755)
    const { run, results } = runHarness(unpackLikeTheBridge(built()), SHA, true, {
      HOME: home,
      PATH: `${bin}:${process.env.PATH}`
    })
    assert.equal(run.status, 0, run.stderr)
    const checks = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8')).checks
    const owner = checks.find((check: { id: string }) => check.id === 'safety.owner-state')
    assert.equal(owner.result, 'fail')
    assert.match(owner.reason, /restored/)
    assert.equal(readFileSync(config, 'utf8'), 'Volume=100\n')
  })

  test('run.sh skips safety.owner-state and fails harness.run when no manifest can be taken', () => {
    const testDir = join(mkdtempSync(join(tmpdir(), 'bundle-testdir-')), 'not-a-folder')
    writeFileSync(testDir, '')
    const { run, results } = runHarness(unpackLikeTheBridge(built()), SHA, true, {
      GALLEON_TEST_DIR: testDir
    })
    assert.equal(run.status, 0, run.stderr)
    const checks = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8')).checks
    assert.deepEqual(
      checks.map((check: { id: string; result: string; reason: string }) => [
        check.id,
        check.result,
        check.reason
      ]),
      [
        ['harness.run', 'fail', 'the owner-state manifest could not be taken'],
        ['safety.owner-state', 'skip', 'the owner-state manifest could not be taken'],
        ['argosy.shapes', 'skip', 'the test home could not be made']
      ]
    )
  })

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

  test("run.sh starts the fake RomM on the AppImage's Electron when asked, and stops it after the app", () => {
    const bundle = unpackLikeTheBridge(built())
    writeFileSync(join(bundle, 'harness-request.json'), '{"checks": ["saves.fake-server"]}\n')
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
      'json.dump({"status": status, "requested": fake["baseUrl"], "checks": asked["checks"],\n' +
      '    **ready}, open(sys.argv[1], "w"))' +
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
    assert.ok(fake.checks.includes('saves.fake-server'), 'the app is asked for the check')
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

  test('run.sh copies the payloads into the test home, names each emulator its own, and empties the ROM folder', () => {
    const { from, manifest, entries } = fetchedPayloads([
      'roms/gba/gba-tests hello.gba',
      'roms/snes/galleon-snes-save.sfc',
      'roms/ps2/galleon-ps2-hello.iso',
      'roms/gc/galleon-gc-hello.dol',
      'roms/psp/galleon-psp-hello.pbp',
      'roms/dreamcast/galleon-dc-hello.elf',
      'roms/nds/galleon-nds-hello.nds'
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
      melonds: 'roms/nds/galleon-nds-hello.nds'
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
      'launch.melonds',
      'exit.melonds'
    ]) {
      assert.ok(request.checks.includes(id), id)
    }
    // Only RetroArch's cartridge writes a save of its own.
    assert.deepEqual(request.savingPayloads, ['retroarch'])
    // While the app ran, every payload was in its ROM folder as pinned.
    const held = JSON.parse(readFileSync(join(seen, 'roms.json'), 'utf8'))
    assert.deepEqual(held, Object.fromEntries(entries.map((entry) => [entry.path, entry.sha256])))
    // Afterwards nothing is left of them, nor of the ROM the app downloaded.
    assert.ok(!existsSync(join(testDir, 'home', 'roms')))
    const check = JSON.parse(readFileSync(join(results, 'summary.json'), 'utf8')).checks[0]
    assert.deepEqual([check.id, check.result], ['harness.run', 'pass'])
  })

  test('run.sh names no payload, and fails harness.run, when a payload is not the pinned bytes', () => {
    const { from, manifest } = fetchedPayloads(['roms/snes/galleon-snes-save.sfc'])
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
    assert.deepEqual(request.payloads, {})
    assert.ok(!request.checks.includes('launch.retroarch'))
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
      { GALLEON_LIBRARY_WAIT_SECONDS: '1' },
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
      seenWatts: 'performance:15 balanced:10'
    })
    // What steamos-manager offers and prints, to read the check against.
    const facts = readFileSync(join(results, 'logs/power-facts.txt'), 'utf8')
    assert.ok(facts.includes('== steamosctl get-tdp-limit\nTDP limit: 12\n(exit 0)'), facts)
    assert.ok(facts.includes('== steamosctl --help\n'), facts)
    // What else can hold the limit, each asked with a getter only.
    for (const getter of [
      'get-tdp-limit-max',
      'get-gpu-performance-level',
      'get-performance-profile'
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

  test('the self-test request the bundle writes is one the app takes as written', () => {
    const bundle = unpackLikeTheBridge(built())
    const home = mkdtempSync(join(tmpdir(), 'bundle-testhome-'))
    const results = mkdtempSync(join(tmpdir(), 'bundle-appresults-'))
    execFileSync('python3', [
      join(bundle, 'selftestrequest.py'),
      'write',
      '--home',
      home,
      '--sha',
      SHA,
      '--version',
      VERSION,
      '--budget',
      '600',
      '--deadline',
      '1791892800',
      '--results',
      results,
      '--handshake',
      join(home, 'handshake'),
      '--check',
      'selftest.complete',
      '--check',
      'grid.scroll',
      '--profile',
      'performance',
      '--profile',
      'balanced',
      '--payload',
      'retroarch=payloads/snes/hello.sfc',
      '--saving',
      'retroarch',
      '--screenshot',
      'settings',
      '--fake-romm-url',
      'http://127.0.0.1:40123',
      '--fake-romm-token-file',
      join(home, 'fake-romm/token')
    ])
    const taken = parseRequest(JSON.parse(readFileSync(join(home, REQUEST_FILE), 'utf8')))
    assert.deepEqual(taken, {
      kind: 'request',
      request: {
        schema: 1,
        sha: SHA,
        version: VERSION,
        budgetSeconds: 600,
        deadline: '2026-10-13T12:00:00Z',
        resultsDir: results,
        handshakeDir: join(home, 'handshake'),
        checks: ['selftest.complete', 'grid.scroll'],
        profiles: ['performance', 'balanced'],
        payloads: { retroarch: 'payloads/snes/hello.sfc' },
        savingPayloads: ['retroarch'],
        steamTarget: null,
        fakeRomm: { baseUrl: 'http://127.0.0.1:40123', tokenFile: join(home, 'fake-romm/token') },
        readOnlyServer: true,
        privacy: true,
        abortOnInput: true,
        screenshots: ['settings']
      }
    })
  })

  test('the command line writes both files, and refuses a short sha', () => {
    const out = mkdtempSync(join(tmpdir(), 'bundle-cli-'))
    const script = join(ROOT, 'scripts/device-bundle.mjs')
    const ok = spawnSync(process.execPath, [script, '--sha', SHA, '--out', out], {
      encoding: 'utf8'
    })
    assert.equal(ok.status, 0, ok.stderr)
    assert.equal(JSON.parse(readFileSync(join(out, BUILD_INFO_NAME), 'utf8')).sha, SHA)
    const bad = spawnSync(process.execPath, [script, '--sha', 'abc', '--out', out], {
      encoding: 'utf8'
    })
    assert.equal(bad.status, 1)
    assert.match(bad.stderr, /40-character/)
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
