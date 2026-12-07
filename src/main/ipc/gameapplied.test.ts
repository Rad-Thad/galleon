import assert from 'node:assert/strict'
import { test } from 'node:test'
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
