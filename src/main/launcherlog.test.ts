import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EmulatorState, LaunchResult, RommRom } from '@shared/types'
import { Launcher, type SandboxedStart } from './launcher.ts'
import { launcherDir } from './launchfiles.ts'
import type { PlayReporter } from './playtime.ts'
import type { RommClient } from './romm/index.ts'
import type { SaveSync } from './saves.ts'
import type { Store } from './store.ts'

/**
 * A launch whose emulator's log names a shader it could not use (M7-11): the
 * result carries the notice the player sees as the game closes, a log an
 * earlier launch left is never read for this one, and a sandboxed run's log
 * is not read at all.
 *
 * RetroArch is named because its descriptor is the one whose log is read; a
 * core file stands in where RetroArch's cores live, so no core is installed,
 * and the "emulator" is a shell that writes a fixture log where RetroArch
 * would.
 */

const FIXTURES = join(import.meta.dirname, '../../test/fixtures/launch-logs')
const MISSING = 'A shader set for this game could not be found, so it played without one.'
const FAILED = 'A shader set for this game failed to load, so it played without one.'

interface Made {
  root: string
  launcher: Launcher
  emulator: EmulatorState
  logFile: string
}

function made(fixture: string | null): Made {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'galleon-launcher-log-')))
  process.env.GALLEON_HOME = join(root, 'home')
  const configDir = join(root, 'config')
  mkdirSync(join(configDir, 'retroarch', 'cores'), { recursive: true })
  writeFileSync(join(configDir, 'retroarch', 'cores', 'snes9x_libretro.so'), '')
  const logFile = join(launcherDir('retroarch'), 'retroarch.log')
  const store = {
    settings: { syncSavesUp: false, confirmSavePush: false },
    playedThisBoot: () => [],
    notePlayed: () => {},
    unsentSaves: [],
    noteUnsentSaves: () => {},
    clearUnsentSavesNoted: () => {},
    getInstalled: () => undefined
  } as unknown as Store
  const client = { setNowPlaying: async () => {} } as unknown as RommClient
  const saveSync = {
    pull: async () => ({ saves: 0, states: 0 }),
    push: async () => ({ saves: 0, states: 0, failed: 0 })
  } as unknown as SaveSync
  const launcher = new Launcher(store, client, saveSync, {} as PlayReporter)
  const write = fixture === null ? 'true' : `cp "${join(FIXTURES, fixture)}" "${logFile}"`
  launcher.buildCommand = () => ['/bin/sh', '-c', write]
  const emulator = {
    id: 'retroarch',
    name: 'RetroArch',
    install: null,
    configDir,
    dataDir: null
  } as unknown as EmulatorState
  return { root, launcher, emulator, logFile }
}

async function play(m: Made): Promise<LaunchResult> {
  return m.launcher.launch({
    rom: { id: 3, fs_name: 'game.sfc' } as RommRom,
    romPath: join(m.root, 'game.sfc'),
    system: 'snes',
    emulator: m.emulator
  })
}

function done(m: Made): void {
  delete process.env.GALLEON_HOME
  rmSync(m.root, { recursive: true, force: true })
}

test('a fixture log naming a missing shader produces its notice', async () => {
  const m = made('shader-missing.log')
  try {
    const result = await play(m)
    assert.ok(result.error?.includes(MISSING), result.error ?? '')
    assert.ok(!result.error?.includes(FAILED))
    // The launch's appended config turned the log on, into that folder.
    const append = readFileSync(join(launcherDir('retroarch'), 'retroarch-append.cfg'), 'utf8')
    assert.match(append, /^log_dir = ".*"$/m)
    assert.ok(append.includes(`log_dir = "${launcherDir('retroarch')}"`))
  } finally {
    done(m)
  }
})

test('a log naming both problems produces both notices, and a clean one none', async () => {
  const both = made('shader-failed-glsl.log')
  try {
    const result = await play(both)
    assert.ok(result.error?.includes(FAILED), result.error ?? '')
    assert.ok(result.error?.includes(MISSING), result.error ?? '')
  } finally {
    done(both)
  }
  const clean = made('clean.log')
  try {
    const result = await play(clean)
    assert.ok(!result.error?.includes(FAILED) && !result.error?.includes(MISSING))
  } finally {
    done(clean)
  }
})

test("an earlier launch's log is never read for this one", async () => {
  const m = made(null)
  try {
    mkdirSync(launcherDir('retroarch'), { recursive: true })
    writeFileSync(m.logFile, readFileSync(join(FIXTURES, 'shader-missing.log')))
    const result = await play(m)
    assert.ok(!result.error?.includes(MISSING), result.error ?? '')
    assert.ok(!existsSync(m.logFile))
  } finally {
    done(m)
  }
})

test("a sandboxed run's log is not read", async () => {
  const m = made(null)
  try {
    mkdirSync(launcherDir('retroarch'), { recursive: true })
    m.launcher.sandbox = (): SandboxedStart => ({
      kind: 'run',
      argv: ['/bin/sh', '-c', `cp "${join(FIXTURES, 'shader-missing.log')}" "${m.logFile}"`],
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
      cwd: m.root,
      exited: () => {},
      signal: () => {},
      extrasRoot: null
    })
    const result = await play(m)
    assert.ok(!result.error?.includes(MISSING), result.error ?? '')
  } finally {
    done(m)
  }
})
