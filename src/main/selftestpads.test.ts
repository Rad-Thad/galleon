import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EmulatorState } from '@config/emulators'
import { SKIP, type CheckResult } from './selftest.ts'
import { PADS_PREFIX, padsEmulatorOf, padsScenarios, type PadsDeps } from './selftestpads.ts'
import type { SandboxPlan } from './selftestsandbox.ts'

/**
 * `pads.<emulator>` against a stand-in for Flycast, the one descriptor that
 * reads its output for pads: each start prints the line Flycast prints as it
 * opens the pad, and its line for a pad given its own default unless the
 * start's files hold a mapping named for that pad.
 */

const PAYLOAD = 'roms/dreamcast/galleon-dc-hello.elf'
const PAD = 'Steam Virtual Gamepad'
const STEAM_PAD =
  '03000000de280000ff11000001000000,Steam Virtual Gamepad,a:b0,b:b1,back:b6,dpdown:h0.4,dpleft:h0.8,dpright:h0.2,dpup:h0.1,guide:b8,leftshoulder:b4,leftstick:b9,lefttrigger:a2,leftx:a0,lefty:a1,rightshoulder:b5,rightstick:b10,righttrigger:a5,rightx:a3,righty:a4,start:b7,x:b2,y:b3,platform:Linux,'
const OPENED = `00:00:01.234 sdl/sdl_gamepad.cpp:221 N[INPUT]: SDL: Opened joystick 0 on port 0: '${PAD}' unique_id=x`
const RESET = '00:00:01.300 sdl/sdl_gamepad.cpp:652 N[INPUT]: Resetting SDL gamepad to default: 0 0'
const ID = `${PADS_PREFIX}flycast`

interface Rig {
  home: string
  root: string
  starts: SandboxPlan[]
  removed: string[]
  deps: PadsDeps
  run: (signal?: AbortSignal) => Promise<CheckResult>
  close: () => void
}

function launched(result: CheckResult['result'], reason: string | null = null): CheckResult {
  return { id: 'launch.flycast', result, metrics: {}, thresholds: {}, reason, evidence: [] }
}

/** Flycast's output for a start: the pad opened, then a reset unless a file for it is given. */
function flycastLines(plan: SandboxPlan, pads: readonly string[] = [PAD]): string[] {
  const files = plan.kind === 'run' ? plan.files.map((file) => file.path) : []
  return pads.flatMap((pad) => [
    OPENED.replace(PAD, pad),
    ...(files.some((path) => path.endsWith(`/mappings/SDL_${pad}.cfg`)) ? [] : [RESET])
  ])
}

function rig(overrides: Partial<PadsDeps> = {}): Rig {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'galleon-pads-')))
  mkdirSync(join(home, 'roms', 'dreamcast'), { recursive: true })
  writeFileSync(join(home, PAYLOAD), 'elf')
  const root = join(home, 'sandbox', 'flycast')
  const starts: SandboxPlan[] = []
  const removed: string[] = []
  const state = { id: 'flycast', available: true, install: { kind: 'flatpak', ref: 'x' } }
  const deps: PadsDeps = {
    home,
    payloads: { flycast: PAYLOAD },
    emulators: async () => [state as unknown as EmulatorState],
    plan: () => ({
      kind: 'run',
      argv: ['flycast'],
      env: { XDG_CONFIG_HOME: join(root, 'config'), XDG_CACHE_HOME: join(root, 'cache') },
      unset: [],
      strays: [],
      cwd: root,
      bios: join(root, 'data', 'flycast'),
      needsBios: false,
      folders: {
        root,
        config: join(root, 'config'),
        data: join(root, 'data'),
        saves: join(root, 'saves'),
        states: join(root, 'states'),
        bios: join(root, 'bios')
      },
      files: [{ path: join(root, 'config', 'flycast', 'emu.cfg'), content: '' }]
    }),
    cycle: async (_emulator, plan, _state, _signal, _save, _shown, onLine) => {
      starts.push(plan)
      for (const line of flycastLines(plan)) onLine?.(line)
      return [launched('pass'), launched('pass')]
    },
    sdlControllerConfig: STEAM_PAD,
    removeFolder: (path) => removed.push(path),
    ...overrides
  }
  return {
    home,
    root,
    starts,
    removed,
    deps,
    run: async (signal = new AbortController().signal) => {
      const scenario = padsScenarios([ID], deps).get(ID)
      assert.ok(scenario)
      const out = await scenario({ signal } as Parameters<typeof scenario>[0])
      return out as CheckResult
    },
    close: () => rmSync(home, { recursive: true, force: true })
  }
}

test('the pad check id names its emulator, and only pad ids get a scenario', () => {
  assert.equal(padsEmulatorOf('pads.flycast'), 'flycast')
  assert.equal(padsEmulatorOf('pads.'), null)
  assert.equal(padsEmulatorOf('launch.flycast'), null)
  const r = rig()
  try {
    assert.deepEqual([...padsScenarios(['launch.flycast', ID], r.deps).keys()], [ID])
  } finally {
    r.close()
  }
})

test("the second start reads the session's file for the pad the first named, and passes", async () => {
  const r = rig()
  try {
    const result = await r.run()
    assert.equal(result.result, 'pass', JSON.stringify(result))
    assert.deepEqual(result.metrics, {
      sdlConfig: 1,
      padsNamed: 1,
      sessionFiles: 1,
      padIdsKnown: 0,
      defaulted: 0
    })
    assert.deepEqual(result.thresholds, { defaulted: 0 })
    assert.equal(r.starts.length, 2)
    const [first, second] = r.starts as Extract<SandboxPlan, { kind: 'run' }>[]
    assert.equal(first.files.length, 1)
    const mapping = second.files.find((f) => f.path === join(r.root, 'mappings', `SDL_${PAD}.cfg`))
    assert.ok(mapping, 'the session file is in the folder Flycast is told to read')
    assert.match(mapping.content, /mapping_name = Steam Virtual Gamepad/)
    assert.doesNotMatch(mapping.content, /= 6:btn_menu/, 'Select opens no menu')
    assert.deepEqual(r.removed, [join(r.root, 'mappings')], 'the folder written is removed again')
  } finally {
    r.close()
  }
})

test('an emulator that falls back to its default with the file in place fails', async () => {
  const r = rig({
    cycle: async (_emulator, _plan, _state, _signal, _save, _shown, onLine) => {
      onLine?.(OPENED)
      onLine?.(RESET)
      return [launched('pass'), launched('pass')]
    }
  })
  try {
    const result = await r.run()
    assert.equal(result.result, 'fail')
    assert.equal(result.reason, 'pad-defaulted')
    assert.equal(result.metrics.defaulted, 1)
    assert.deepEqual(r.removed, [join(r.root, 'mappings')])
  } finally {
    r.close()
  }
})

/** Steam Input's virtual pad as the Deck's input devices name it (DEVICE-FACTS.md). */
const DECK_PAD = 'Microsoft X-Box 360 pad 0'

/** A cycle in which the emulator names `pad`, and takes the session's file for it when there is one. */
function naming(pad: string, starts: SandboxPlan[]): PadsDeps['cycle'] {
  return async (_emulator, plan, _state, _signal, _save, _shown, onLine) => {
    starts.push(plan)
    for (const line of flycastLines(plan, [pad])) onLine?.(line)
    return [launched('pass'), launched('pass')]
  }
}

test("on the Deck, with no SDL mapping from Steam, the virtual pad takes SDL's own entry and passes", async () => {
  const starts: SandboxPlan[] = []
  const r = rig({
    sdlControllerConfig: undefined,
    cycle: naming(DECK_PAD, starts),
    padIds: () => new Map([[DECK_PAD, { vendor: 0x28de, product: 0x11ff }]])
  })
  try {
    const result = await r.run()
    assert.equal(result.result, 'pass', JSON.stringify(result))
    assert.deepEqual(result.metrics, {
      sdlConfig: 0,
      padsNamed: 1,
      sessionFiles: 1,
      padIdsKnown: 1,
      defaulted: 0
    })
    assert.equal(starts.length, 2)
  } finally {
    r.close()
  }
})

test("a pad no SDL mapping knows gets no file, which fails as ADR 0019's point 6", async () => {
  const starts: SandboxPlan[] = []
  const r = rig({ sdlControllerConfig: undefined, cycle: naming(DECK_PAD, starts) })
  try {
    const result = await r.run()
    assert.equal(result.result, 'fail')
    assert.equal(result.reason, 'no-session-file')
    assert.deepEqual(result.metrics, {
      sdlConfig: 0,
      padsNamed: 1,
      sessionFiles: 0,
      padIdsKnown: 0,
      defaulted: null
    })
    assert.equal(starts.length, 1, 'no second start is made')
  } finally {
    r.close()
  }
})

test('a launch file in a folder the sandbox itself uses is refused, and nothing is written', async () => {
  const r = rig()
  const plan = r.deps.plan
  r.deps.plan = (...args) => {
    const planned = plan(...args) as Extract<SandboxPlan, { kind: 'run' }>
    return { ...planned, env: { ...planned.env, XDG_STATE_HOME: join(r.root, 'mappings') } }
  }
  try {
    const result = await r.run()
    assert.equal(result.result, 'error')
    assert.equal(result.reason, 'bad-launch-file')
    assert.equal(r.starts.length, 1)
    assert.deepEqual(r.removed, [])
  } finally {
    r.close()
  }
})

test('a start that names no pad cannot measure, and is a skip', async () => {
  const r = rig({
    cycle: async () => [launched('pass'), launched('pass')]
  })
  try {
    const result = await r.run()
    assert.equal(result.result, 'skip')
    assert.equal(result.reason, 'no-pad-named')
    assert.deepEqual(result.thresholds, {})
  } finally {
    r.close()
  }
})

test('a second start that names no pad is a skip too, its folder still removed', async () => {
  const r = rig()
  r.deps.cycle = async (_emulator, plan, _state, _signal, _save, _shown, onLine) => {
    r.starts.push(plan)
    if (r.starts.length === 1) onLine?.(OPENED)
    return [launched('pass'), launched('pass')]
  }
  try {
    const result = await r.run()
    assert.equal(result.result, 'skip')
    assert.equal(result.reason, 'no-pad-named')
    assert.equal(result.metrics.defaulted, 0)
    assert.equal(r.removed.length, 1)
  } finally {
    r.close()
  }
})

test('a launch that failed, erred or was skipped says nothing about pads', async () => {
  const cases: [CheckResult, string, string][] = [
    [launched('fail', 'no-window'), 'skip', 'launch-no-window'],
    [launched('error', 'spawn-failed'), 'error', 'spawn-failed'],
    [launched('skip', 'cannot-sandbox'), 'skip', 'cannot-sandbox']
  ]
  for (const [launch, outcome, reason] of cases) {
    const r = rig({ cycle: async () => [launch, launch] })
    try {
      const result = await r.run()
      assert.equal(result.result, outcome)
      assert.equal(result.reason, reason)
    } finally {
      r.close()
    }
  }
})

test('a second start that failed is not a pass, and its folder is removed', async () => {
  const r = rig()
  r.deps.cycle = async (_emulator, plan, _state, _signal, _save, _shown, onLine) => {
    r.starts.push(plan)
    if (r.starts.length === 1) {
      onLine?.(OPENED)
      return [launched('pass'), launched('pass')]
    }
    throw new Error('the window list broke')
  }
  try {
    await assert.rejects(r.run(), /window list/)
    assert.deepEqual(r.removed, [join(r.root, 'mappings')])
  } finally {
    r.close()
  }
})

test('the check is skipped before anything starts when it cannot be asked', async () => {
  const aborted = new AbortController()
  aborted.abort()
  const cases: [Partial<PadsDeps>, string, AbortSignal?][] = [
    [{}, SKIP.aborted, aborted.signal],
    [{ payloads: {} }, 'no-payload'],
    [{ emulators: async () => [] }, 'not-installed'],
    [
      { plan: () => ({ kind: 'skip', reason: 'cannot-sandbox', detail: 'no-recipe' }) },
      'cannot-sandbox'
    ]
  ]
  for (const [overrides, reason, signal] of cases) {
    const r = rig(overrides)
    try {
      const result = await r.run(signal)
      assert.equal(result.result, 'skip')
      assert.equal(result.reason, reason)
      assert.equal(r.starts.length, 0)
    } finally {
      r.close()
    }
  }
})

test('an emulator whose output is not read for pads is skipped', async () => {
  const r = rig({ payloads: { retroarch: PAYLOAD } })
  try {
    const scenario = padsScenarios(['pads.retroarch'], r.deps).get('pads.retroarch')
    assert.ok(scenario)
    const result = (await scenario({
      signal: new AbortController().signal
    } as Parameters<typeof scenario>[0])) as CheckResult
    assert.equal(result.result, 'skip')
    assert.equal(result.reason, 'no-pad-files')
  } finally {
    r.close()
  }
})

test('an abort during either start is a skip', async () => {
  const controller = new AbortController()
  const r = rig()
  r.deps.cycle = async (_emulator, plan, _state, _signal, _save, _shown, onLine) => {
    r.starts.push(plan)
    for (const line of flycastLines(plan)) onLine?.(line)
    if (r.starts.length === 2) controller.abort()
    return [launched('pass'), launched('pass')]
  }
  try {
    const result = await r.run(controller.signal)
    assert.equal(result.result, 'skip')
    assert.equal(result.reason, SKIP.aborted)
  } finally {
    r.close()
  }
})
