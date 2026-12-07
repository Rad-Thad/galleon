import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import type { CheckResult, Safety, SelfTestRequest } from './selftest.ts'
import {
  GAMEMODE_CHECK,
  GAMEMODE_SHOT,
  gameModeScenario,
  type GameModeDeps,
  type QuitOffer
} from './selftestgamemode.ts'

const dirs: string[] = []
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

const OFFERED: QuitOffer = { quit: 'steam', power: ['desktop'] }
const ALL_MARKS = { steamId: true, gamescopeDisplay: true, sessionDesktop: false }

function fake(
  offer: QuitOffer | null,
  { gameMode = true, png = Buffer.from('png') as Buffer | null } = {}
) {
  const resultsDir = mkdtempSync(join(tmpdir(), 'galleon-gamemode-'))
  dirs.push(resultsDir)
  const shown: boolean[] = []
  const deps: GameModeDeps = {
    gameMode: () => gameMode,
    marks: () => (gameMode ? ALL_MARKS : { ...ALL_MARKS, gamescopeDisplay: false }),
    show: async (open) => {
      shown.push(open)
    },
    read: async () => offer,
    capture: async () => png,
    resultsDir
  }
  return { deps, shown, resultsDir }
}

async function run(deps: GameModeDeps, signal = new AbortController().signal) {
  return (await gameModeScenario(deps)({
    request: {} as SelfTestRequest,
    safety: {} as Safety,
    signal
  })) as CheckResult
}

describe('gamemode.detect', () => {
  test('passes on Back to Steam and Switch to Desktop alone, captured, and puts the dialog away', async () => {
    const f = fake(OFFERED)
    const check = await run(f.deps)
    assert.equal(check.id, GAMEMODE_CHECK)
    assert.deepEqual([check.result, check.reason], ['pass', null])
    assert.deepEqual(check.evidence, [GAMEMODE_SHOT])
    assert.ok(existsSync(join(f.resultsDir, GAMEMODE_SHOT)))
    assert.deepEqual(f.shown, [true, false])
    assert.deepEqual(check.metrics, {
      gameMode: 1,
      steamId: 1,
      gamescopeDisplay: 1,
      sessionDesktop: 0,
      backToSteam: 1,
      desktopOffered: 1,
      machineActions: 0,
      offered: 'desktop'
    })
  })

  test('outside Game Mode it is a skip that says which marks were seen, and opens nothing', async () => {
    const f = fake(OFFERED, { gameMode: false })
    const check = await run(f.deps)
    assert.deepEqual([check.result, check.reason], ['skip', 'not-game-mode'])
    assert.deepEqual(check.metrics, {
      gameMode: 0,
      steamId: 1,
      gamescopeDisplay: 0,
      sessionDesktop: 0
    })
    assert.deepEqual(f.shown, [])
  })

  test('the machine’s own power actions offered under Game Mode fail it', async () => {
    const f = fake({ quit: 'steam', power: ['suspend', 'reboot', 'poweroff', 'desktop'] })
    const check = await run(f.deps)
    assert.deepEqual([check.result, check.reason], ['fail', 'machine-actions-offered'])
    assert.equal(check.metrics.machineActions, 3)
  })

  test('Quit Galleon in place of Back to Steam, and no session switch, each fail it', async () => {
    const f = fake({ quit: 'app', power: [] })
    const check = await run(f.deps)
    assert.deepEqual(
      [check.result, check.reason],
      ['fail', 'no-back-to-steam,no-switch-to-desktop']
    )
  })

  test('a dialog that never drew fails, and is still put away', async () => {
    const f = fake(null)
    const check = await run(f.deps)
    assert.deepEqual([check.result, check.reason], ['fail', 'not-shown'])
    assert.deepEqual(f.shown, [true, false])
  })

  test('a dialog that could not be captured fails, with what it offered', async () => {
    const f = fake(OFFERED, { png: null })
    const check = await run(f.deps)
    assert.deepEqual([check.result, check.reason], ['fail', 'not-captured'])
    assert.deepEqual(check.evidence, [])
    assert.equal(check.metrics.desktopOffered, 1)
  })

  test('an abort before it starts is a skip, and opens nothing', async () => {
    const f = fake(OFFERED)
    const controller = new AbortController()
    controller.abort()
    const check = await run(f.deps, controller.signal)
    assert.deepEqual([check.result, check.reason], ['skip', 'aborted-by-user'])
    assert.deepEqual(f.shown, [])
  })
})
