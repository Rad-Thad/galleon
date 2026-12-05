import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { EmulatorState, RommRom } from '@shared/types'
import { Launcher } from './launcher.ts'
import type { PlayReporter } from './playtime.ts'
import type { RommClient } from './romm/index.ts'
import type { SaveSync } from './saves.ts'
import type { Store } from './store.ts'

/**
 * A launch that reaches the launcher while mpv has the screen. The IPC layer
 * refuses one up front, but Watch can start during that layer's awaits, so
 * the launcher's own claim on the session is what has to hold.
 */
test('a launch while something else has the screen is refused, and nothing is built or started', async () => {
  let built = 0
  const launcher = new Launcher({} as Store, {} as RommClient, {} as SaveSync, {} as PlayReporter)
  launcher.buildCommand = () => {
    built++
    return ['never-run']
  }
  launcher.screenTaken = () => true
  const result = await launcher.launch({
    rom: { id: 7 } as RommRom,
    romPath: '/games/x.bin',
    system: 'psx',
    emulator: { id: 'stand-in', name: 'Stand-in' } as EmulatorState
  })
  assert.equal(result.ok, false)
  assert.equal(built, 0)
  assert.equal(launcher.playing, null)
})
