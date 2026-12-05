import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EmulatorState, RommRom } from '@shared/types'
import { Launcher, type SandboxedStart } from './launcher.ts'
import type { PlayReporter } from './playtime.ts'
import type { RommClient } from './romm/index.ts'
import type { SaveSync, SaveTarget } from './saves.ts'
import type { Store } from './store.ts'

/**
 * `Launcher.sandbox`, which the self-test child sets: the game is started as
 * the sandbox says, in its folder and with its environment, and a launch it
 * will not sandbox plays nothing.
 */

function launcher(asked: { pulled: SaveTarget[]; pushed: SaveTarget[] }): Launcher {
  const store = {
    settings: { syncSavesUp: true, confirmSavePush: false },
    playedThisBoot: () => [],
    notePlayed: () => {},
    unsentSaves: [],
    noteUnsentSaves: () => {},
    clearUnsentSavesNoted: () => {}
  } as unknown as Store
  const client = { setNowPlaying: async () => {} } as unknown as RommClient
  const saveSync = {
    pull: async (target: SaveTarget) => {
      asked.pulled.push(target)
      return { saves: 0, states: 0 }
    },
    push: async (target: SaveTarget) => {
      asked.pushed.push(target)
      return { saves: 0, states: 0, failed: 0 }
    }
  } as unknown as SaveSync
  const play = { record: async () => {} } as unknown as PlayReporter
  const made = new Launcher(store, client, saveSync, play)
  made.buildCommand = () => {
    throw new Error('a sandboxed launch never builds the install’s own command')
  }
  return made
}

const OPTIONS = {
  rom: { id: 7, fs_name: 'game.sfc' } as RommRom,
  romPath: '/games/game.sfc',
  system: 'snes',
  emulator: { id: 'stand-in', name: 'Stand-in', install: null } as unknown as EmulatorState
}

test('a sandboxed launch starts in the sandbox’s folder with its environment, then says it exited', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'galleon-launcher-sandbox-')))
  try {
    const asked = { pulled: [] as SaveTarget[], pushed: [] as SaveTarget[] }
    const made = launcher(asked)
    let exited = 0
    made.sandbox = (): SandboxedStart => ({
      kind: 'run',
      argv: [
        '/bin/sh',
        '-c',
        'pwd > where; printf %s "$SANDBOX_MARK" > mark; printf %s "${HOME-unset}" > home'
      ],
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', SANDBOX_MARK: 'inside' },
      cwd: root,
      exited: () => void exited++
    })

    // A stand-in this quick reads as a crash (see `readExit`); what is asked
    // here is only where and how it was started.
    await made.launch(OPTIONS)

    assert.equal(readFileSync(join(root, 'where'), 'utf8').trim(), root)
    assert.equal(readFileSync(join(root, 'mark'), 'utf8'), 'inside')
    // The sandbox's environment is the whole of it: nothing of Galleon's own
    // is merged back in.
    assert.equal(readFileSync(join(root, 'home'), 'utf8'), 'unset')
    assert.equal(exited, 1)
    // Save sync is asked about the same game either side of the session.
    assert.equal(asked.pulled.length, 1)
    assert.equal(asked.pushed.length, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a launch the sandbox skips plays nothing, moves no save and says why', async () => {
  const asked = { pulled: [] as SaveTarget[], pushed: [] as SaveTarget[] }
  const made = launcher(asked)
  made.sandbox = () => ({ kind: 'skip', reason: 'cannot-sandbox: no-owner' })

  const result = await made.launch(OPTIONS)

  assert.equal(result.ok, false)
  assert.equal(result.error, 'cannot-sandbox: no-owner')
  assert.deepEqual(asked, { pulled: [], pushed: [] })
  assert.equal(made.playing, null)
})
