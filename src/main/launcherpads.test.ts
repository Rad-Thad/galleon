import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EmulatorState, RommRom } from '@shared/types'
import { Launcher } from './launcher.ts'
import { launcherDir } from './launchfiles.ts'
import type { PlayReporter } from './playtime.ts'
import type { RommClient } from './romm/index.ts'
import type { SaveSync } from './saves.ts'
import type { Store } from './store.ts'

/**
 * The pads an emulator's output names are kept, and the next launch's
 * per-pad files are built for them (ADR 0019, point 5).
 *
 * Flycast is named because its descriptor is the one that reads its output
 * for pads; the "emulator" is a shell that prints Flycast's log line, split
 * over two writes as a pipe may deliver it.
 */

const STEAM_PAD =
  '03000000de280000ff11000001000000,Steam Virtual Gamepad,a:b0,b:b1,back:b6,dpdown:h0.4,dpleft:h0.8,dpright:h0.2,dpup:h0.1,guide:b8,leftshoulder:b4,leftstick:b9,lefttrigger:a2,leftx:a0,lefty:a1,rightshoulder:b5,rightstick:b10,righttrigger:a5,rightx:a3,righty:a4,start:b7,x:b2,y:b3,platform:Linux,'

const LINE =
  "N[INPUT]: SDL: Opened joystick 0 on port 0: 'Steam Virtual Gamepad' unique_id=sdl_steam_virtual_gamepad"

interface Made {
  root: string
  launcher: Launcher
  noted: { emulatorId: string; names: readonly string[] }[]
  known: string[]
}

function made(script: string): Made {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'galleon-launcher-pads-')))
  process.env.GALLEON_HOME = join(root, 'home')
  const noted: Made['noted'] = []
  const known: string[] = []
  const store = {
    settings: { syncSavesUp: false, confirmSavePush: false },
    playedThisBoot: () => [],
    notePlayed: () => {},
    unsentSaves: [],
    noteUnsentSaves: () => {},
    clearUnsentSavesNoted: () => {},
    getInstalled: () => undefined,
    padNames: () => known,
    notePadNames: (emulatorId: string, names: readonly string[]) => {
      noted.push({ emulatorId, names })
    }
  } as unknown as Store
  const client = { setNowPlaying: async () => {} } as unknown as RommClient
  const saveSync = {
    pull: async () => ({ saves: 0, states: 0 }),
    push: async () => ({ saves: 0, states: 0, failed: 0 })
  } as unknown as SaveSync
  const launcher = new Launcher(store, client, saveSync, {} as PlayReporter)
  launcher.buildCommand = () => ['/bin/sh', '-c', script]
  return { root, launcher, noted, known }
}

async function play(m: Made): Promise<void> {
  await m.launcher.launch({
    rom: { id: 3, fs_name: 'game.chd' } as RommRom,
    romPath: join(m.root, 'game.chd'),
    system: 'dreamcast',
    emulator: {
      id: 'flycast',
      name: 'Flycast',
      install: null,
      configDir: null,
      dataDir: null
    } as unknown as EmulatorState
  })
}

function done(m: Made): void {
  delete process.env.GALLEON_HOME
  delete process.env.SDL_GAMECONTROLLERCONFIG
  rmSync(m.root, { recursive: true, force: true })
}

test("the pads Flycast's output names are kept once each", async () => {
  const half = LINE.length >> 1
  const m = made(
    `printf '%s' "${LINE.slice(0, half)}"; sleep 0.1; printf '%s\\n%s\\n' "${LINE.slice(half)}" "${LINE}"; echo other >&2`
  )
  try {
    await play(m)
    assert.deepEqual(m.noted, [{ emulatorId: 'flycast', names: ['Steam Virtual Gamepad'] }])
  } finally {
    done(m)
  }
})

test('a session that names no pad keeps nothing', async () => {
  const m = made('echo nothing here')
  try {
    await play(m)
    assert.deepEqual(m.noted, [])
  } finally {
    done(m)
  }
})

test('a kept pad gets its file in the session mapping folder', async () => {
  const m = made('true')
  try {
    process.env.SDL_GAMECONTROLLERCONFIG = STEAM_PAD
    await play(m)
    assert.ok(
      !existsSync(join(launcherDir('flycast'), 'mappings', 'SDL_Steam Virtual Gamepad.cfg'))
    )
    m.known.push('Steam Virtual Gamepad')
    await play(m)
    assert.deepEqual(readdirSync(join(launcherDir('flycast'), 'mappings')), [
      'SDL_Steam Virtual Gamepad.cfg'
    ])
  } finally {
    done(m)
  }
})
