import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { lstatSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  duckstation,
  ppsspp,
  type EmulatorDescriptor,
  type SessionSetting
} from '@config/emulators'
import type { EmulatorState, RommRom } from '@shared/types'
import { overlayJournal } from './inioverlay.ts'
import { launchPlayer } from './launchfiles.ts'
import { appliedSettings } from './ipc/game.ts'
import { Launcher, type SandboxedStart } from './launcher.ts'
import type { PlayReporter } from './playtime.ts'
import type { RommClient } from './romm/index.ts'
import type { SaveSync } from './saves.ts'
import type { Store } from './store.ts'

/**
 * A launch of an emulator that reads its settings only from its own file
 * (`sessionIni`): the session's settings are in that file while the emulator
 * runs, and the player's file is as it was once the launch is over, whichever
 * way it ends. A self-test's sandboxed launch never touches it.
 *
 * PPSSPP is named because its descriptor declares a `sessionIni`; nothing of
 * it is started. Its table is empty until its tuning lands, so the test gives
 * it one for the duration.
 */

const PLAYER_INI = '[Graphics]\r\nInternalResolution = 1\r\n[General]\r\nLanguage = en_US\r\n'
const SESSION: SessionSetting[] = [
  { section: 'Graphics', key: 'InternalResolution', value: '2' },
  { section: 'Graphics', key: 'FrameSkip', value: '0' }
]

interface Made {
  root: string
  home: string
  ini: string
  launcher: Launcher
}

function made(pull: (launcher: Launcher) => void = () => {}): Made {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'galleon-launcher-overlay-')))
  const home = join(root, 'home')
  process.env.GALLEON_HOME = home
  const ini = join(root, 'config', 'ppsspp', 'PSP', 'SYSTEM', 'ppsspp.ini')
  mkdirSync(join(ini, '..'), { recursive: true })
  writeFileSync(ini, PLAYER_INI)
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
  let launcher: Launcher | null = null
  const saveSync = {
    pull: async () => {
      if (launcher) pull(launcher)
      return { saves: 0, states: 0 }
    },
    push: async () => ({ saves: 0, states: 0, failed: 0 })
  } as unknown as SaveSync
  const play = { record: async () => {} } as unknown as PlayReporter
  launcher = new Launcher(store, client, saveSync, play)
  // What the "emulator" reads when it starts: its own settings file.
  launcher.buildCommand = () => ['/bin/sh', '-c', `cp "${ini}" "${join(root, 'seen')}"`]
  return { root, home, ini, launcher }
}

const EMULATOR = (root: string): EmulatorState =>
  ({
    id: 'ppsspp',
    name: 'PPSSPP',
    install: null,
    configDir: join(root, 'config'),
    dataDir: null
  }) as unknown as EmulatorState

async function withSession(run: () => Promise<void>): Promise<void> {
  const descriptor = ppsspp as { -readonly [K in keyof EmulatorDescriptor]: EmulatorDescriptor[K] }
  const before = descriptor.sessionSettings
  descriptor.sessionSettings = () => SESSION
  try {
    await run()
  } finally {
    descriptor.sessionSettings = before
    delete process.env.GALLEON_HOME
  }
}

function launch(m: Made): Promise<unknown> {
  return m.launcher.launch({
    rom: { id: 7, fs_name: 'Game.iso' } as RommRom,
    romPath: join(m.root, 'Game.iso'),
    system: 'psp',
    emulator: EMULATOR(m.root)
  })
}

test("the session's settings are in the emulator's file while it runs, and gone after", async () => {
  await withSession(async () => {
    const m = made()
    try {
      await launch(m)
      const seen = readFileSync(join(m.root, 'seen'), 'utf8')
      assert.match(seen, /InternalResolution = 2/)
      assert.match(seen, /FrameSkip = 0/)
      assert.match(seen, /Language = en_US/)
      // Byte for byte the player's, and nothing left to put back.
      assert.equal(readFileSync(m.ini, 'utf8'), PLAYER_INI)
      assert.ok(!existsSync(overlayJournal('ppsspp', join(m.home, 'saves'))))
    } finally {
      rmSync(m.root, { recursive: true, force: true })
    }
  })
})

test('a managed DuckStation settings link stays out of the game page and the launch', async () => {
  const m = made()
  try {
    const emulator: EmulatorState = {
      ...EMULATOR(m.root),
      id: 'duckstation',
      name: 'DuckStation',
      install: { kind: 'flatpak', ref: 'org.duckstation.DuckStation' }
    }
    const path = join(m.root, 'config', 'duckstation', 'settings.ini')
    mkdirSync(join(path, '..'), { recursive: true })
    const original = '[Main]\nConfirmPowerOff = true\n'
    writeFileSync(m.ini, original)
    symlinkSync(m.ini, path)
    const romPath = join(m.root, 'Game.m3u')
    assert.deepEqual(
      appliedSettings(duckstation, 'psx', undefined, launchPlayer(emulator, romPath)),
      []
    )
    const seen = join(m.root, 'seen')
    m.launcher.buildCommand = () => ['/bin/sh', '-c', `cp "${path}" "${seen}"`]
    await m.launcher.launch({
      rom: { id: 7, fs_name: 'Game.m3u' } as RommRom,
      romPath,
      system: 'psx',
      emulator
    })
    assert.equal(readFileSync(seen, 'utf8'), original)
    assert.ok(lstatSync(path).isSymbolicLink())
    assert.equal(readFileSync(m.ini, 'utf8'), original)
  } finally {
    delete process.env.GALLEON_HOME
    rmSync(m.root, { recursive: true, force: true })
  }
})

test('only the active DuckStation profile skips exit confirmation, and only during play', async () => {
  const before = process.env
  process.env = { ...before }
  const m = made()
  try {
    process.env.HOME = m.root
    const config = join(m.root, 'config')
    const local = join(m.root, '.local', 'share')
    const data = join(m.root, 'other-data')
    process.env.XDG_DATA_HOME = data
    const image = join(m.root, 'DuckStation.AppImage')
    writeFileSync(image, '')
    for (const [kind, xdg, folder] of [
      ['appimage', undefined, local],
      ['appimage', config, config],
      ['appimage', 'relative', local],
      ['flatpak', undefined, config],
      ['appimage', undefined, null]
    ] as const) {
      if (xdg) process.env.XDG_CONFIG_HOME = xdg
      else delete process.env.XDG_CONFIG_HOME
      if (!folder) writeFileSync(join(m.root, 'portable.txt'), '')
      const player = '[Main]\nConfirmPowerOff = true\nLanguage = en\n'
      const file = (base: string) => join(base, 'duckstation', 'settings.ini')
      for (const base of [config, local, data]) {
        mkdirSync(join(base, 'duckstation'), { recursive: true })
        writeFileSync(file(base), player)
      }
      const seen = join(m.root, 'during')
      // The child just snapshots all three files and exits immediately.
      rmSync(seen, { force: true })
      m.launcher.buildCommand = () => [
        '/bin/sh',
        '-c',
        `cat "${file(config)}" "${file(local)}" "${file(data)}" > "${seen}"`
      ]
      await m.launcher.launch({
        rom: { id: 7, fs_name: 'Game.m3u' } as RommRom,
        romPath: join(m.root, 'Game.m3u'),
        system: 'psx',
        emulator: {
          ...EMULATOR(m.root),
          id: 'duckstation',
          name: 'DuckStation',
          install: { kind, ref: kind === 'flatpak' ? 'org.duckstation.DuckStation' : image },
          configDir: config,
          dataDir: data
        }
      })
      const expected = [config, local, data].map((base) =>
        base === folder ? player.replace('true', 'false') : player
      )
      assert.equal(readFileSync(seen, 'utf8'), expected.join(''))
      for (const base of [config, local, data])
        assert.equal(readFileSync(file(base), 'utf8'), player)
    }
  } finally {
    process.env = before
    rmSync(m.root, { recursive: true, force: true })
  }
})

test('a launch stopped before its emulator started puts the settings back too', async () => {
  await withSession(async () => {
    const m = made((launcher) => launcher.stop())
    try {
      const result = (await launch(m)) as { ok: boolean }
      assert.equal(result.ok, false)
      assert.ok(!existsSync(join(m.root, 'seen')))
      assert.equal(readFileSync(m.ini, 'utf8'), PLAYER_INI)
      assert.ok(!existsSync(overlayJournal('ppsspp', join(m.home, 'saves'))))
    } finally {
      rmSync(m.root, { recursive: true, force: true })
    }
  })
})

test("a sandboxed launch never touches the emulator's own file", async () => {
  await withSession(async () => {
    const m = made()
    try {
      m.launcher.sandbox = (): SandboxedStart => ({
        kind: 'run',
        argv: ['/bin/sh', '-c', `cp "${m.ini}" "${join(m.root, 'seen')}"`],
        env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
        cwd: m.root,
        exited: () => {},
        signal: () => {},
        extrasRoot: null
      })
      await launch(m)
      assert.equal(readFileSync(join(m.root, 'seen'), 'utf8'), PLAYER_INI)
      assert.ok(!existsSync(join(m.home, 'saves', 'settings-overlay')))
    } finally {
      rmSync(m.root, { recursive: true, force: true })
    }
  })
})

test('what an earlier session left is put back before the next one sets its own', async () => {
  await withSession(async () => {
    const m = made()
    try {
      // A session that never ended: its journal, and its value in the file.
      const journal = overlayJournal('ppsspp', join(m.home, 'saves'))
      mkdirSync(join(journal, '..'), { recursive: true })
      writeFileSync(
        journal,
        JSON.stringify({
          version: 1,
          files: [
            {
              path: m.ini,
              keys: [{ section: 'General', key: 'Language', original: 'en_US', set: 'ja_JP' }]
            }
          ]
        })
      )
      writeFileSync(m.ini, PLAYER_INI.replace('en_US', 'ja_JP'))
      await launch(m)
      assert.match(readFileSync(join(m.root, 'seen'), 'utf8'), /Language = en_US/)
      assert.equal(readFileSync(m.ini, 'utf8'), PLAYER_INI)
    } finally {
      rmSync(m.root, { recursive: true, force: true })
    }
  })
})

test('a launch whose session takes no file still puts back what an earlier one left', async () => {
  await withSession(async () => {
    const descriptor = ppsspp as {
      -readonly [K in keyof EmulatorDescriptor]: EmulatorDescriptor[K]
    }
    const before = descriptor.sessionIni
    // As a manager's launcher whose emulator takes its session on the command line.
    descriptor.sessionIni = () => null
    const m = made()
    try {
      const journal = overlayJournal('ppsspp', join(m.home, 'saves'))
      mkdirSync(join(journal, '..'), { recursive: true })
      writeFileSync(
        journal,
        JSON.stringify({
          version: 1,
          files: [
            {
              path: m.ini,
              keys: [{ section: 'General', key: 'Language', original: 'en_US', set: 'ja_JP' }]
            }
          ]
        })
      )
      writeFileSync(m.ini, PLAYER_INI.replace('en_US', 'ja_JP'))
      await launch(m)
      // The earlier session's key is back, and this session's are not in the file.
      assert.equal(readFileSync(join(m.root, 'seen'), 'utf8'), PLAYER_INI)
      assert.equal(readFileSync(m.ini, 'utf8'), PLAYER_INI)
      assert.ok(!existsSync(journal))
    } finally {
      descriptor.sessionIni = before
      rmSync(m.root, { recursive: true, force: true })
    }
  })
})

test('a key with a space inside it goes into the file, where a key reads up to its `=`', async () => {
  await withSession(async () => {
    const descriptor = ppsspp as {
      -readonly [K in keyof EmulatorDescriptor]: EmulatorDescriptor[K]
    }
    // As EmuDeck's PPSSPP launcher clears `Exit App` in `controls.ini`.
    descriptor.sessionSettings = () => [{ section: 'General', key: 'Exit App', value: '' }]
    const m = made()
    try {
      await launch(m)
      assert.match(
        readFileSync(join(m.root, 'seen'), 'utf8'),
        /Language = en_US\r\nExit App = \r\n/
      )
      assert.equal(readFileSync(m.ini, 'utf8'), PLAYER_INI)
    } finally {
      rmSync(m.root, { recursive: true, force: true })
    }
  })
})
