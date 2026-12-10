import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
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
  selfTestApp,
  runHarness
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
      './steamtdp.py',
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
      return JSON.parse(readFileSync(ready, 'utf8')) as {
        baseUrl: string
        controlUrl: string
        pid: number
      }
    })()
    assert.equal(pid.pid, child.pid)
    assert.match(pid.baseUrl, /^http:\/\/127\.0\.0\.1:\d+$/)
    assert.match(pid.controlUrl, /^http:\/\/127\.0\.0\.1:\d+$/)
    assert.notEqual(pid.controlUrl, pid.baseUrl)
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

    const state = await fetch(`${pid.controlUrl}/state`, {
      headers: { Authorization: 'Bearer tok' }
    })
    assert.deepEqual(
      ((await state.json()) as { uploads: { fileName: string }[] }).uploads.map((u) => u.fileName),
      ['card.zip']
    )

    child.kill('SIGTERM')
    assert.equal(await exited, 0)
    await assert.rejects(fetch(`${pid.baseUrl}/api/heartbeat`))
    await assert.rejects(fetch(`${pid.controlUrl}/state`))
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
      ready: '/r',
      games: []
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
        playlist: null,
        steamTarget: null,
        previousBuild: null,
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
