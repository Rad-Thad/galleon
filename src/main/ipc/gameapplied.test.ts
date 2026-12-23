import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckstation, retrodeck, type EmulatorState } from '@config/emulators'
import { launchPlayer } from '../launchfiles.ts'
import { fileSystemEnvironment } from '../saveenv.ts'
import { appliedSettings } from './game.ts'

/** What `game:variants` tells the game's page the launcher applies (M7-02). */

test("the descriptor's settings for the system and the variant the launch runs", () => {
  const asked: unknown[] = []
  const descriptor = {
    sessionSettings: (ctx: { system: string; variant?: string }) => {
      asked.push(ctx)
      return [{ section: 'Video', key: 'Shader', value: 'crt' }]
    },
    sessionHeldBack: undefined
  }
  assert.deepEqual(appliedSettings(descriptor, 'snes', 'snes9x'), [
    { section: 'Video', key: 'Shader', value: 'crt' }
  ])
  assert.deepEqual(appliedSettings(descriptor, 'snes', undefined), [
    { section: 'Video', key: 'Shader', value: 'crt' }
  ])
  assert.deepEqual(asked, [
    { system: 'snes', variant: 'snes9x' },
    { system: 'snes', variant: undefined }
  ])
})

test('nothing for an emulator that takes no session settings, or none known', () => {
  assert.deepEqual(
    appliedSettings({ sessionSettings: undefined, sessionHeldBack: undefined }, 'snes', undefined),
    []
  )
  assert.deepEqual(appliedSettings(null, 'snes', undefined), [])
})

test('the game page only lists the exit choice for an existing, non-portable profile', () => {
  const files = new Set<string>()
  const player = {
    home: '/h',
    configDir: '/x/config',
    configHomeSet: true,
    install: { kind: 'appimage' as const, ref: '/apps/game.AppImage' },
    installTarget: '/real/game.AppImage',
    env: { ...fileSystemEnvironment(), exists: (path: string) => files.has(path) },
    overlayPath: ({ path }: { path: string }) =>
      files.has('/x/config/' + path) ? '/x/config/' + path : null,
    romPath: '/roms/game.cue'
  }
  const applied = () => appliedSettings(duckstation, 'psx', undefined, player)
  assert.deepEqual(applied(), [])
  files.add('/x/config/duckstation/settings.ini')
  assert.deepEqual(applied(), [{ section: 'Main', key: 'ConfirmPowerOff', value: 'false' }])
  for (const path of [
    '/real/settings.ini',
    '/apps/portable.txt',
    '/real/game.AppImage.home',
    '/apps/game.AppImage.config'
  ]) {
    files.add(path)
    assert.deepEqual(applied(), [], path)
    files.delete(path)
  }
})

test('RetroDECK does not promise a cleared quit combo for a linked RetroArch profile', (t) => {
  const configDir = mkdtempSync(join(tmpdir(), 'galleon-retrodeck-'))
  t.after(() => rmSync(configDir, { recursive: true, force: true }))
  const folder = join(configDir, 'retroarch')
  mkdirSync(folder)
  const cfg = join(folder, 'retroarch.cfg')
  const managed = join(configDir, 'managed.cfg')
  writeFileSync(managed, 'input_quit_gamepad_combo = "4"\n')
  symlinkSync(managed, cfg)
  const player = launchPlayer({ configDir, install: null } as EmulatorState, '/roms/game.sfc')
  const applied = () => appliedSettings(retrodeck, 'snes', undefined, player)
  assert.deepEqual(applied(), [])
  rmSync(cfg)
  writeFileSync(cfg, 'input_quit_gamepad_combo = "4"\n')
  assert.deepEqual(applied(), [{ section: '', key: 'input_quit_gamepad_combo', value: '0' }])
})

test("what the player's install would have the launch leave out is not listed (M7-11)", () => {
  const settings = [
    { section: 'core-option', key: 'snes9x_region', value: 'pal' },
    { section: '', key: 'video_smooth', value: 'true' }
  ]
  const player = { home: '/h', configDir: null, env: {} as never, romPath: '/r/g.sfc' }
  const told: unknown[] = []
  const descriptor = {
    sessionSettings: () => settings,
    sessionHeldBack: (ctx: { session?: readonly unknown[]; player?: unknown }) => {
      told.push(ctx.player)
      return [settings[0]]
    }
  }
  assert.deepEqual(appliedSettings(descriptor, 'snes', undefined, player), [
    { section: '', key: 'video_smooth', value: 'true' }
  ])
  assert.deepEqual(told, [player])
})
