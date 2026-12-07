import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { retroarch } from '../config/emulators/retroarch/index.ts'
import type { EmulatorDescriptor } from '../config/emulators/types.ts'
import type { EmulatorState, LaunchResult, RommRom } from '@shared/types'
import { Launcher } from './launcher.ts'
import { launcherDir } from './launchfiles.ts'
import type { PlayReporter } from './playtime.ts'
import type { RommClient } from './romm/index.ts'
import type { SaveSync } from './saves.ts'
import type { Store } from './store.ts'

/**
 * A launch whose session sets a libretro core option (ADR 0018): the launch
 * folder gets an options file built from the one RetroArch would have read
 * for this game, from the player's install, and the player's own file is left
 * as it was.
 *
 * RetroArch is named because its descriptor is the one that takes core
 * options; its `sessionSettings` is replaced for the test, a core file stands
 * in where its cores live, and the "emulator" is `true`.
 */
interface Run {
  root: string
  configDir: string
  gameOptions: string
  launch: () => Promise<LaunchResult>
}

const PLAYER_OPTIONS = 'snes9x_region = "auto"\nsnes9x_layer_1 = "enabled"\n'
const HELD_NOTICE =
  'RetroAchievements hardcore mode is on, so settings it does not allow were left out of this game.'

/**
 * A launch of a SNES game in RetroArch whose session sets `snes9x_region` to
 * `pal`, with the player's `retroarch.cfg` holding `cfg`. Its
 * `sessionSettings` is replaced for the test and put back by `done`.
 */
function setUp(cfg: string): Run {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'galleon-launcher-coreoptions-')))
  process.env.GALLEON_HOME = join(root, 'home')
  const configDir = join(root, 'config')
  const raDir = join(configDir, 'retroarch')
  mkdirSync(join(raDir, 'cores'), { recursive: true })
  writeFileSync(join(raDir, 'cores', 'snes9x_libretro.so'), '')
  writeFileSync(join(raDir, 'retroarch.cfg'), cfg)
  const gameOptions = join(raDir, 'config', 'Snes9x', 'game.opt')
  mkdirSync(join(raDir, 'config', 'Snes9x'), { recursive: true })
  writeFileSync(gameOptions, PLAYER_OPTIONS)
  descriptor.sessionSettings = () => [
    { section: 'core-option', key: 'snes9x_region', value: 'pal' },
    { section: 'core-option', key: 'snes9x_audio_interpolation', value: 'none' }
  ]
  const store = {
    settings: { syncSavesUp: false, confirmSavePush: false },
    playedThisBoot: () => [],
    notePlayed: () => {},
    unsentSaves: [],
    noteUnsentSaves: () => {},
    clearUnsentSavesNoted: () => {},
    getInstalled: () => undefined
  } as unknown as Store
  const launcher = new Launcher(
    store,
    { setNowPlaying: async () => {} } as unknown as RommClient,
    {
      pull: async () => ({ saves: 0, states: 0 }),
      push: async () => ({ saves: 0, states: 0, failed: 0 })
    } as unknown as SaveSync,
    {} as PlayReporter
  )
  launcher.buildCommand = () => ['/bin/sh', '-c', 'true']
  const emulator = {
    id: 'retroarch',
    name: 'RetroArch',
    install: null,
    configDir,
    dataDir: null
  } as unknown as EmulatorState
  // The files are written before the spawn, so a process that ends at once,
  // read as a crash, still shows them.
  const launch = () =>
    launcher.launch({
      rom: { id: 3, fs_name: 'game.sfc' } as RommRom,
      romPath: join(root, 'snes', 'game.sfc'),
      system: 'snes',
      emulator
    })
  return { root, configDir, gameOptions, launch }
}

function done(run: Run): void {
  descriptor.sessionSettings = own
  delete process.env.GALLEON_HOME
  rmSync(run.root, { recursive: true, force: true })
}

const descriptor = retroarch as {
  -readonly [K in keyof EmulatorDescriptor]: EmulatorDescriptor[K]
}
const own = descriptor.sessionSettings

const sessionOptions = (): string =>
  readFileSync(join(launcherDir('retroarch'), 'retroarch-core-options.cfg'), 'utf8')

test("a session's core options are built on the game's own options file, which is only read", async () => {
  const run = setUp('video_smooth = "false"\n')
  try {
    const result = await run.launch()
    const dir = launcherDir('retroarch')
    assert.equal(
      sessionOptions(),
      'snes9x_layer_1 = "enabled"\nsnes9x_region = "pal"\nsnes9x_audio_interpolation = "none"\n'
    )
    assert.ok(
      readFileSync(join(dir, 'retroarch-append.cfg'), 'utf8').includes(
        `core_options_path = "${join(dir, 'retroarch-core-options.cfg')}"`
      )
    )
    assert.equal(readFileSync(run.gameOptions, 'utf8'), PLAYER_OPTIONS)
    assert.ok(!result.error?.includes(HELD_NOTICE))
  } finally {
    done(run)
  }
})

test('with hardcore on, an option it forbids is left out and the player is told', async () => {
  const run = setUp('cheevos_enable = "true"\ncheevos_hardcore_mode_enable = "true"\n')
  try {
    const result = await run.launch()
    assert.equal(
      sessionOptions(),
      'snes9x_region = "auto"\nsnes9x_layer_1 = "enabled"\nsnes9x_audio_interpolation = "none"\n'
    )
    assert.ok(result.error?.includes(HELD_NOTICE), result.error ?? '')
    assert.equal(readFileSync(run.gameOptions, 'utf8'), PLAYER_OPTIONS)
  } finally {
    done(run)
  }
})
