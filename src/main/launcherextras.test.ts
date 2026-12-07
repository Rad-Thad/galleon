import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { EmulatorState, InstalledRom, RommRom } from '@shared/types'
import { Launcher } from './launcher.ts'
import type { PlayReporter } from './playtime.ts'
import type { RommClient } from './romm/index.ts'
import type { SaveSync } from './saves.ts'
import type { Store } from './store.ts'

/**
 * A launch of a game with extras: they are in the emulator's folder for them
 * before it starts (the install's, or the sandbox's own in the self-test),
 * the game's index entry names them, and a placement that fails does not stop
 * the game.
 *
 * PPSSPP is named because its descriptor is the one that declares extras;
 * nothing of it is started; the command is a shell that reports what it finds.
 */

const UMD = gunzipSync(
  readFileSync(join(import.meta.dirname, '../../test/fixtures/psp-disc/umd.iso.gz'))
)

interface Made {
  root: string
  launcher: Launcher
  index: Map<number, InstalledRom>
  launchPath: string
  configDir: string
}

function made(extraFiles: Record<string, string> = {}): Made {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'galleon-launcher-extras-')))
  const gameDir = join(root, 'library', 'psp', 'Test Game')
  mkdirSync(gameDir, { recursive: true })
  writeFileSync(join(gameDir, 'Test Game.iso'), UMD)
  writeFileSync(join(gameDir, 'DLC1.EDAT'), 'dlc')
  for (const [name, content] of Object.entries(extraFiles)) {
    if (content === '<dir>') mkdirSync(join(gameDir, name), { recursive: true })
    else writeFileSync(join(gameDir, name), content)
  }
  const index = new Map<number, InstalledRom>()
  index.set(7, {
    romId: 7,
    name: 'Test Game',
    path: gameDir,
    launchPath: join(gameDir, 'Test Game.iso'),
    coverPath: null,
    files: ['DLC1.EDAT', 'Test Game.iso', ...Object.keys(extraFiles)].sort(),
    system: 'psp',
    platformName: 'PlayStation Portable',
    sizeBytes: 0,
    installedAt: '2026-12-07T00:00:00.000Z',
    isDirectory: true,
    emulatorId: 'ppsspp'
  })
  const store = {
    settings: { syncSavesUp: false, confirmSavePush: false },
    playedThisBoot: () => [],
    notePlayed: () => {},
    unsentSaves: [],
    noteUnsentSaves: () => {},
    clearUnsentSavesNoted: () => {},
    getInstalled: (romId: number) => index.get(romId),
    addInstalled: (entry: InstalledRom) => void index.set(entry.romId, entry)
  } as unknown as Store
  const client = { setNowPlaying: async () => {} } as unknown as RommClient
  const saveSync = {
    pull: async () => ({ saves: 0, states: 0 }),
    push: async () => ({ saves: 0, states: 0, failed: 0 })
  } as unknown as SaveSync
  const play = { record: async () => {} } as unknown as PlayReporter
  const launcher = new Launcher(store, client, saveSync, play)
  const configDir = join(root, 'config')
  // What the "emulator" finds when it starts: the folder its DLC should be in.
  launcher.buildCommand = () => [
    '/bin/sh',
    '-c',
    `ls "${join(configDir, 'ppsspp', 'PSP', 'GAME', 'ULUS10041')}" > "${join(root, 'seen')}" 2>&1`
  ]
  return { root, launcher, index, launchPath: join(gameDir, 'Test Game.iso'), configDir }
}

function emulator(configDir: string): EmulatorState {
  return {
    id: 'ppsspp',
    name: 'PPSSPP',
    install: null,
    configDir,
    dataDir: null
  } as unknown as EmulatorState
}

test('the DLC is where the emulator reads it before it starts, and the game names it', async () => {
  const m = made()
  try {
    await m.launcher.launch({
      rom: { id: 7, fs_name: 'Test Game.iso' } as RommRom,
      romPath: m.launchPath,
      system: 'psp',
      emulator: emulator(m.configDir)
    })
    assert.equal(readFileSync(join(m.root, 'seen'), 'utf8').trim(), 'DLC1.EDAT')
    const folder = join(m.configDir, 'ppsspp', 'PSP', 'GAME', 'ULUS10041')
    assert.deepEqual(m.index.get(7)?.extras, {
      root: join(m.configDir, 'ppsspp', 'PSP', 'GAME'),
      placed: [join(folder, 'DLC1.EDAT')]
    })
  } finally {
    rmSync(m.root, { recursive: true, force: true })
  }
})

test('a placement that fails is no reason not to play', async () => {
  // An extra that cannot be copied: a folder by the name.
  const m = made({ 'BROKEN.EDAT': '<dir>' })
  try {
    await m.launcher.launch({
      rom: { id: 7, fs_name: 'Test Game.iso' } as RommRom,
      romPath: m.launchPath,
      system: 'psp',
      emulator: emulator(m.configDir)
    })
    // The emulator ran, and found no DLC: the placement was rolled back.
    assert.ok(existsSync(join(m.root, 'seen')))
    assert.equal(m.index.get(7)?.extras, undefined)
  } finally {
    rmSync(m.root, { recursive: true, force: true })
  }
})

test('an install with no config folder places nothing and still plays', async () => {
  const m = made()
  try {
    await m.launcher.launch({
      rom: { id: 7, fs_name: 'Test Game.iso' } as RommRom,
      romPath: m.launchPath,
      system: 'psp',
      emulator: { ...emulator(m.configDir), configDir: null }
    })
    assert.ok(existsSync(join(m.root, 'seen')))
    assert.equal(m.index.get(7)?.extras, undefined)
  } finally {
    rmSync(m.root, { recursive: true, force: true })
  }
})

test('a sandboxed launch leaves the install’s folder alone', async () => {
  const m = made()
  try {
    m.launcher.sandbox = () => ({ kind: 'skip', reason: 'cannot-sandbox: test' })
    await m.launcher.launch({
      rom: { id: 7, fs_name: 'Test Game.iso' } as RommRom,
      romPath: m.launchPath,
      system: 'psp',
      emulator: emulator(m.configDir)
    })
    assert.equal(existsSync(join(m.configDir, 'ppsspp')), false)
  } finally {
    rmSync(m.root, { recursive: true, force: true })
  }
})

test('a sandboxed launch places the DLC in the sandbox’s folder, never the install’s', async () => {
  const m = made()
  try {
    const sandboxRoot = join(m.root, 'sandbox', 'config', 'ppsspp', 'PSP', 'GAME')
    m.launcher.sandbox = () => ({
      kind: 'run',
      argv: [
        '/bin/sh',
        '-c',
        `ls "${join(sandboxRoot, 'ULUS10041')}" > "${join(m.root, 'seen')}" 2>&1`
      ],
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
      cwd: m.root,
      exited: () => {},
      signal: () => assert.fail('nothing asked it to stop'),
      extrasRoot: sandboxRoot
    })
    await m.launcher.launch({
      rom: { id: 7, fs_name: 'Test Game.iso' } as RommRom,
      romPath: m.launchPath,
      system: 'psp',
      emulator: emulator(m.configDir)
    })
    assert.equal(readFileSync(join(m.root, 'seen'), 'utf8').trim(), 'DLC1.EDAT')
    assert.equal(existsSync(join(m.configDir, 'ppsspp')), false)
    assert.deepEqual(m.index.get(7)?.extras, {
      root: sandboxRoot,
      placed: [join(sandboxRoot, 'ULUS10041', 'DLC1.EDAT')]
    })
  } finally {
    rmSync(m.root, { recursive: true, force: true })
  }
})

test('a sandbox with no folder for extras places none', async () => {
  const m = made()
  try {
    m.launcher.sandbox = () => ({
      kind: 'run',
      argv: ['/bin/sh', '-c', `: > "${join(m.root, 'seen')}"`],
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
      cwd: m.root,
      exited: () => {},
      signal: () => assert.fail('nothing asked it to stop'),
      extrasRoot: null
    })
    await m.launcher.launch({
      rom: { id: 7, fs_name: 'Test Game.iso' } as RommRom,
      romPath: m.launchPath,
      system: 'psp',
      emulator: emulator(m.configDir)
    })
    assert.ok(existsSync(join(m.root, 'seen')))
    assert.equal(existsSync(join(m.configDir, 'ppsspp')), false)
    assert.equal(m.index.get(7)?.extras, undefined)
  } finally {
    rmSync(m.root, { recursive: true, force: true })
  }
})
