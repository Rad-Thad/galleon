import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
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

function launcher(
  asked: { pulled: SaveTarget[]; pushed: SaveTarget[] },
  onPull: () => void = () => {}
): Launcher {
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
      onPull()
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
      exited: () => void exited++,
      signal: () => assert.fail('nothing asked it to stop'),
      extrasRoot: null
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

test('Stop reaches a sandboxed game through the sandbox, aimed at the group its spawn leads', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'galleon-launcher-sandbox-')))
  try {
    const made = launcher({ pulled: [], pushed: [] })
    const signalled: { group: number; signal: NodeJS.Signals }[] = []
    made.sandbox = (): SandboxedStart => ({
      kind: 'run',
      argv: ['/bin/sh', '-c', 'echo $$ > pid; exec sleep 30'],
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
      cwd: root,
      exited: () => {},
      signal: (group, signal) => {
        signalled.push({ group, signal })
        process.kill(-group, signal)
      },
      extrasRoot: null
    })
    assert.equal(made.running, null)
    const session = made.launch(OPTIONS)
    const deadline = Date.now() + 5000
    while (made.running === null && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    assert.equal(made.running, 7)
    while (!existsSync(join(root, 'pid')) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    const spawned = Number(readFileSync(join(root, 'pid'), 'utf8').trim())

    assert.equal(made.stop(), true)
    await session

    assert.deepEqual(signalled, [{ group: spawned, signal: 'SIGTERM' }])
    assert.equal(made.running, null)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('while a launch holds the session it is named, by RomM’s name or else its file name', async () => {
  for (const [rom, name] of [
    [{ id: 7, fs_name: 'game.sfc', name: 'Ys Origin' }, 'Ys Origin'],
    [{ id: 7, fs_name: 'game.sfc', name: null }, 'game.sfc']
  ] as const) {
    const seen: [number | null, string | null][] = []
    // The save pull is the first thing a claimed session does.
    const made: Launcher = launcher({ pulled: [], pushed: [] }, () =>
      seen.push([made.playing, made.playingName])
    )
    made.sandbox = (): SandboxedStart => ({
      kind: 'run',
      argv: ['/bin/sh', '-c', 'exit 0'],
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
      cwd: tmpdir(),
      exited: () => {},
      signal: () => assert.fail('nothing asked it to stop'),
      extrasRoot: null
    })
    await made.launch({ ...OPTIONS, rom: rom as unknown as RommRom })
    assert.deepEqual(seen, [[7, name]])
    assert.equal(made.playingName, null)
  }
})
