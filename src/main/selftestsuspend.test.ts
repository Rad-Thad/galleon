import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { FocusState } from '@shared/api'
import { SUSPENDED_POLL_MS } from '@shared/pad'
import { SKIP, type CheckResult, type ScenarioContext } from './selftest.ts'
import type { ShownCycle } from './selftestnowindow.ts'
import {
  FACT_LIST_MAX,
  namedFacts,
  AWAY_MS,
  BLANK_SHARE,
  COUNT_SCRIPT,
  FOCUS_SUSPEND_CHECK,
  REDRAW_MS,
  SETTLE_MS,
  focusSuspendScenario,
  frameOf,
  nameFocused,
  suspendPage,
  targetHalf,
  RETURN_MS,
  type Counts,
  type Frame,
  type SuspendDeps
} from './selftestsuspend.ts'
import { FOCUS_POLL_MS, STEAM_UI_APP, type FocusFacts } from './focusstate.ts'
import type { SleepWatchDeps } from './sleepwatch.ts'

function pass(id: string): CheckResult {
  return { id, result: 'pass', metrics: {}, thresholds: {}, reason: null, evidence: [] }
}

const context = (signal = new AbortController().signal): ScenarioContext =>
  ({ request: {}, safety: {}, signal }) as unknown as ScenarioContext

interface Fake {
  deps: SuspendDeps
  cycle: ShownCycle
  log: string[]
  /** What the page runs per tick of the fake clock while the game has the screen. */
  away: Partial<Counts>
  /** Whether the page draws once the game has gone. */
  draws: boolean
  /** What the capture after the return shows; null when it cannot be taken. */
  frame: Frame | null
  clock: { at: number }
}

/** A frame with a screen on it: no one colour covers it. */
const DRAWN: Frame = { pixels: true, sameShare: 0.6, sameDark: true }

/** A page and a cycle with a clock that moves only when slept on. */
function fake(options: { shown?: readonly string[]; installs?: boolean } = {}): Fake {
  const shown = new Set(options.shown ?? ['retroarch'])
  const counts: Counts = { frames: 0, intervals: 0, timeouts: 0, heldStart: 0 }
  let covered = false
  const f: Fake = {
    log: [],
    away: {},
    draws: true,
    frame: DRAWN,
    clock: { at: 0 },
    cycle: async (emulator, _signal, whileShown) => {
      f.log.push(`cycle ${emulator}`)
      if (shown.has(emulator)) await whileShown(new AbortController().signal)
      f.log.push(`exit ${emulator}`)
      return [pass(`launch.${emulator}`), pass(`exit.${emulator}`)]
    },
    deps: {
      watch: () => {
        f.log.push('watch')
        return () => f.log.push('unwatch')
      },
      cover: (emulator) => {
        covered = emulator !== null
        f.log.push(`cover ${emulator}`)
      },
      page: {
        install: async () => options.installs ?? true,
        read: async () => ({ ...counts }),
        drawn: () => (f.draws ? Promise.resolve() : new Promise<void>(() => {})), // never draws
        shot: async () => {
          f.log.push('shot')
          return f.frame
        }
      },
      now: () => f.clock.at,
      sleep: async (ms) => {
        f.clock.at += ms
        if (covered) {
          for (const key of Object.keys(f.away) as (keyof Counts)[]) {
            counts[key] += f.away[key] ?? 0
          }
        }
        await Promise.resolve()
      }
    }
  }
  return f
}

const run = async (f: Fake, emulators = ['retroarch']): Promise<CheckResult> =>
  (await focusSuspendScenario(emulators, f.cycle, f.deps)(context())) as CheckResult

describe('focus.suspend', () => {
  test('passes when nothing runs behind the game and the page draws once it is gone', async () => {
    const f = fake()
    const result = await run(f)
    assert.equal(result.id, FOCUS_SUSPEND_CHECK)
    assert.equal(result.result, 'pass', JSON.stringify(result))
    assert.equal(result.metrics.emulator, 'retroarch')
    assert.equal(result.metrics.frames, 0)
    assert.equal(result.metrics.intervals, 0)
    assert.equal(result.metrics.timeouts, 0)
    assert.ok((result.metrics.awayMs as number) >= AWAY_MS)
    assert.equal(result.thresholds.redrawMs, REDRAW_MS)
    // The watch runs only for the check, and is stopped once the game is gone.
    assert.deepEqual(f.log, [
      'watch',
      'cycle retroarch',
      'cover retroarch',
      'exit retroarch',
      'cover null',
      'shot',
      'unwatch'
    ])
    assert.equal(result.metrics.shotPixels, 1)
    assert.equal(result.metrics.shotSameShare, 0.6)
  })

  test('fails on a black or blank frame after the return, and skips without one', async () => {
    for (const [frame, outcome, reason] of [
      [{ pixels: false, sameShare: 1, sameDark: true }, 'fail', 'black-frame'],
      [{ pixels: true, sameShare: 1, sameDark: true }, 'fail', 'black-frame'],
      [{ pixels: true, sameShare: BLANK_SHARE, sameDark: false }, 'fail', 'blank-frame'],
      [null, 'skip', 'shot-failed']
    ] as const) {
      const f = fake()
      f.frame = frame
      const result = await run(f)
      assert.equal(result.result, outcome, JSON.stringify(frame))
      assert.equal(result.reason, reason)
    }
  })

  test('fails on a frame callback behind the game', async () => {
    const f = fake()
    f.away = { frames: 1 }
    const result = await run(f)
    assert.equal(result.result, 'fail')
    assert.equal(result.reason, 'frames-while-away')
    assert.ok((result.metrics.frames as number) > 0)
  })

  test('fails on an interval or any timer other than the held-Start read', async () => {
    for (const away of [{ intervals: 1 }, { timeouts: 1 }]) {
      const f = fake()
      f.away = away
      const result = await run(f)
      assert.equal(result.result, 'fail', JSON.stringify(away))
      assert.equal(result.reason, 'timers-while-away')
    }
  })

  test('counts the held-Start read apart, without failing on it', async () => {
    const f = fake()
    f.away = { heldStart: 1 }
    const result = await run(f)
    assert.equal(result.result, 'pass', JSON.stringify(result))
    assert.ok((result.metrics.heldStartReads as number) > 0)
  })

  test('fails when the page has not drawn within the limit of the game going', async () => {
    const f = fake()
    f.draws = false
    const result = await run(f)
    assert.equal(result.result, 'fail')
    assert.equal(result.reason, 'not-redrawn')
    assert.equal(result.metrics.redrawMs, null)
    // Nothing is captured of a page that has not drawn.
    assert.equal(f.log.includes('shot'), false)
    assert.equal(result.metrics.shotPixels, null)
  })

  test('tries the emulators in order until one is shown', async () => {
    const f = fake({ shown: ['melonds'] })
    const result = await run(f, ['retroarch', 'melonds'])
    assert.equal(result.result, 'pass')
    assert.equal(result.metrics.emulator, 'melonds')
    // The page is told of a game only once one is shown.
    assert.deepEqual(
      f.log.filter((l) => l.startsWith('cover')),
      ['cover melonds', 'cover null']
    )
  })

  test('skips when no game is shown, and still stops the watch', async () => {
    const f = fake({ shown: [] })
    const result = await run(f)
    assert.equal(result.result, 'skip')
    assert.equal(result.reason, 'no-game-shown')
    assert.equal(f.log.at(-1), 'unwatch')
  })

  test('skips without a page to count in, and starts nothing', async () => {
    const f = fake({ installs: false })
    const result = await run(f)
    assert.equal(result.reason, 'page-unreadable')
    assert.deepEqual(f.log, [])
  })

  test('skips a run stopped by the player', async () => {
    const f = fake()
    const stopped = new AbortController()
    stopped.abort()
    const result = (await focusSuspendScenario(
      ['retroarch'],
      f.cycle,
      f.deps
    )(context(stopped.signal))) as CheckResult
    assert.equal(result.result, 'skip')
    assert.equal(result.reason, SKIP.aborted)
    assert.equal(f.log.at(-1), 'unwatch')
  })

  test('skips, never passes, when the game goes before the count is over', async () => {
    const f = fake()
    f.cycle = async (emulator, _signal, whileShown) => {
      // The cycle stops waiting at once, as it does for an emulator that exits.
      const gone = new AbortController()
      gone.abort()
      await whileShown(gone.signal)
      return [pass(`launch.${emulator}`), pass(`exit.${emulator}`)]
    }
    const result = await run(f)
    assert.equal(result.result, 'skip', JSON.stringify(result))
    assert.equal(result.reason, 'game-gone-early')
    assert.equal(f.log.at(-1), 'unwatch')
  })

  test('takes the game back from the page even when the cycle throws', async () => {
    const f = fake()
    f.cycle = async (_emulator, _signal, whileShown) => {
      void whileShown(new AbortController().signal)
      throw new Error('broken')
    }
    await assert.rejects(run(f))
    assert.deepEqual(f.log.slice(-2), ['cover null', 'unwatch'])
  })
})

describe('the page probe', () => {
  /** Runs the count script in a page made of the globals it wraps. */
  function page(): {
    window: Record<string, unknown>
    frames: ((at: number) => void)[]
    timers: { fn: () => void; ms: number }[]
  } {
    const frames: ((at: number) => void)[] = []
    const timers: { fn: () => void; ms: number }[] = []
    const window: Record<string, unknown> = {
      requestAnimationFrame: (fn: (at: number) => void) => frames.push(fn),
      setInterval: (fn: () => void, ms: number) => timers.push({ fn, ms }),
      setTimeout: (fn: () => void, ms: number) => timers.push({ fn, ms })
    }
    new Function('window', `return ${COUNT_SCRIPT}`)(window)
    return { window, frames, timers }
  }

  test('counts frames, intervals and timeouts, the held-Start read apart', () => {
    const p = page()
    const w = p.window as Record<string, (fn: () => void, ms?: number) => void>
    w.requestAnimationFrame(() => {})
    w.setInterval(() => {}, 1000)
    w.setTimeout(() => {}, 30)
    w.setTimeout(() => {}, SUSPENDED_POLL_MS)
    p.frames.forEach((fn) => fn(0))
    p.timers.forEach(({ fn }) => fn())
    const counts = (p.window['__galleonSuspend'] as { counts: Counts }).counts
    // setInterval and setTimeout are told apart by which global armed them.
    assert.deepEqual(counts, { frames: 1, intervals: 1, timeouts: 1, heldStart: 1 })
  })

  test('Steam gives the page back mid-count: keep only callbacks before that event', async () => {
    const p = page()
    let focus: ((state: FocusState) => void) | undefined
    p.window.rommix = {
      focus: {
        onState: (listener: (state: FocusState) => void) => {
          focus = listener
          return () => {
            focus = undefined
          }
        }
      }
    }
    const probe = suspendPage({
      executeJavaScript: async (code) => new Function('window', `return ${code}`)(p.window),
      capturePage: async () => {
        throw new Error('unused')
      }
    })
    const w = p.window as Record<string, (fn: () => void, ms?: number) => void>
    w.requestAnimationFrame(() => {})
    w.setTimeout(() => {}, 30)
    for (const state of ['foreground', 'overlay'] as const) {
      const first = await probe.read('start')
      assert.ok(first)
      focus?.('background')
      p.frames[0](0)
      focus?.(state)
      p.frames[0](0)
      p.timers[0].fn()
      const end = await probe.read('end')
      assert.ok(end?.uncovered)
      assert.equal(end.frames - first.frames, 1)
      assert.equal(end.timeouts - first.timeouts, 0)
      assert.equal(focus, undefined)
    }
  })

  test('a second install changes nothing', () => {
    const p = page()
    const wrapped = p.window.requestAnimationFrame
    assert.equal(new Function('window', `return ${COUNT_SCRIPT}`)(p.window), true)
    assert.equal(p.window.requestAnimationFrame, wrapped)
  })

  test('answers null or false when the page cannot be asked', async () => {
    const probe = suspendPage({
      executeJavaScript: () => Promise.reject(new Error('gone')),
      capturePage: () => Promise.reject(new Error('gone'))
    })
    assert.equal(await probe.install(), false)
    assert.equal(await probe.read(), null)
    await assert.rejects(probe.drawn())
    assert.equal(await probe.shot(), null)
  })

  test("judges the window's capture by its pixels", async () => {
    const width = 8
    const bitmap = new Uint8Array(width * width * 4)
    const probe = suspendPage({
      executeJavaScript: async () => null,
      capturePage: async () =>
        ({
          getSize: () => ({ width, height: width }),
          toBitmap: () => Buffer.from(bitmap)
        }) as never
    })
    assert.deepEqual(await probe.shot(), { pixels: true, sameShare: 1, sameDark: true })
  })

  test('a capture that never comes back is no frame, in time', async () => {
    const probe = suspendPage(
      { executeJavaScript: async () => null, capturePage: () => new Promise(() => {}) },
      1
    )
    assert.equal(await probe.shot(), null)
  })

  test('reads only well-formed counts', async () => {
    const answers: unknown[] = [
      { frames: 1, intervals: 2, timeouts: 3, heldStart: 4 },
      { frames: 'x' }
    ]
    const probe = suspendPage({
      executeJavaScript: async () => answers.shift(),
      capturePage: async () => {
        throw new Error('unused')
      }
    })
    assert.deepEqual(await probe.read(), { frames: 1, intervals: 2, timeouts: 3, heldStart: 4 })
    assert.equal(await probe.read(), null)
  })
})

describe('focus.suspend behind the Steam target', () => {
  const OWN = 111
  const TARGET = 222

  interface TargetFake {
    log: string[]
    counts: Counts
    /** What the page runs per tick while the target is up. */
    away: Partial<Counts>
    draws: boolean
    /** How long the page takes to draw once asked, on the fake clock. */
    drawsAfterMs: number
    frame: Frame | null
    installs: boolean
    /** What gamescope names in front before the launch, while the target is up, and after. */
    focusedBefore: number | null
    /** The rest gamescope publishes before the launch; null when reading it throws. */
    facts: FocusFacts | null
    launched: boolean
    /** How long after gamescope names Galleon again the watch wakes the page. */
    wakesAfterMs: number
    onState: ((state: FocusState) => void) | null
    /** How long after the target ends gamescope still names something else. */
    returnsAfterMs: number
    endedAt: number | null
    ownApps: number[]
    focused: number | null
    shown: number | null
    countState: FocusState
    nextPollState?: FocusState
    pollShown?: (at: number) => number | null
    uncovered?: boolean
    focusedAfter: number | null
    ended: AbortController
    /** Ticks of the fake clock until the target ends. */
    holdMs: number
    clock: { at: number }
  }

  function targetFake(
    duringOpening?: (f: TargetFake) => void
  ): TargetFake & { half: ReturnType<typeof targetHalf> } {
    const f: TargetFake = {
      log: [],
      counts: { frames: 0, intervals: 0, timeouts: 0, heldStart: 0 },
      away: {},
      draws: true,
      drawsAfterMs: 0,
      frame: DRAWN,
      installs: true,
      focusedBefore: OWN,
      facts: { gfx: [OWN], baselayer: [OWN, STEAM_UI_APP], focusable: [], window: null },
      launched: false,
      returnsAfterMs: 0,
      endedAt: null,
      ownApps: [OWN],
      focused: TARGET,
      shown: null,
      countState: 'background',
      focusedAfter: OWN,
      wakesAfterMs: 0,
      onState: null,
      ended: new AbortController(),
      holdMs: 10_000,
      clock: { at: 0 }
    }
    let poll: SleepWatchDeps['onPoll']
    const observe = (state: FocusState): void => {
      f.onState?.(state)
      const shownApp = f.pollShown ? f.pollShown(f.clock.at) : f.shown
      poll?.(
        f.focused === null ? null : { focusedApp: f.focused, shownApp, ownApps: f.ownApps },
        state
      )
    }
    const half = targetHalf({
      watch: (onState, onPoll) => {
        poll = onPoll
        f.log.push('watch')
        // What the real watch reports when the count starts.
        f.onState = onState ?? null
        observe(f.countState)
        return () => f.log.push('unwatch')
      },
      page: {
        install: async () => f.installs,
        read: async (target) => ({ ...f.counts, uncovered: target === 'end' && f.uncovered }),
        drawn: () => {
          if (!f.draws) return new Promise<void>(() => {})
          f.clock.at += f.drawsAfterMs
          return Promise.resolve()
        },
        shot: async () => f.frame
      },
      focused: async () => {
        const before = !f.launched
        if (!before && !f.ended.signal.aborted && duringOpening) {
          duringOpening(f)
          observe(f.countState)
        }
        const focusedApp = before
          ? f.focusedBefore
          : !f.ended.signal.aborted
            ? f.focused
            : f.clock.at - (f.endedAt ?? 0) < f.returnsAfterMs
              ? 444
              : f.focusedAfter
        if (focusedApp === null) return null
        if (focusedApp !== STEAM_UI_APP) return { focusedApp }
        return { focusedApp, shownApp: before ? (f.facts?.gfx?.[0] ?? null) : f.shown }
      },
      get ownApps() {
        return f.ownApps
      },
      facts: async () => {
        if (f.facts === null) throw new Error('no display')
        // Read while Galleon is in front, before Steam is asked for the target.
        assert.equal(f.launched, false)
        return f.facts
      },
      targetApp: TARGET,
      now: () => f.clock.at,
      sleep: async (ms) => {
        f.clock.at += ms
        if (!f.ended.signal.aborted) {
          for (const key of Object.keys(f.away) as (keyof Counts)[]) {
            f.counts[key] += f.away[key] ?? 0
          }
          if (f.clock.at >= f.holdMs) {
            f.endedAt = f.clock.at
            f.ended.abort()
          } else if (f.clock.at > SETTLE_MS && f.clock.at % FOCUS_POLL_MS === 0) {
            observe(f.nextPollState ?? f.countState)
          }
        } else if (
          f.focusedAfter !== null &&
          f.ownApps.includes(f.focusedAfter) &&
          f.clock.at - (f.endedAt ?? 0) >= f.returnsAfterMs + f.wakesAfterMs
        ) {
          f.onState?.('foreground')
        }
        await Promise.resolve()
      }
    })
    return Object.assign(f, { half })
  }

  /** The target's half, through the whole check with an emulator half that passes. */
  async function measure(f: ReturnType<typeof targetFake>): Promise<CheckResult> {
    await f.half.beforeLaunch()
    f.launched = true
    await f.half.whileStarted(f.ended.signal)
    const emulators = fake()
    return (await focusSuspendScenario(
      ['retroarch'],
      emulators.cycle,
      emulators.deps,
      f.half.half
    )(context())) as CheckResult
  }

  test('a visible frame while the opening read waits for the target is outside the count', async () => {
    const f = targetFake((page) => {
      page.clock.at += 50
      page.counts.frames++
      page.clock.at += 450
      page.focused = TARGET
      page.countState = 'background'
    })
    f.focused = STEAM_UI_APP
    f.shown = OWN
    f.countState = 'overlay'
    const result = await measure(f)
    assert.equal(result.result, 'pass', JSON.stringify(result))
    assert.equal(result.metrics['target.frames'], 0)
    assert.equal(result.metrics['target.awayMs'], AWAY_MS)
  })

  test('passes when both halves do, with the target half under target.', async () => {
    const f = targetFake()
    const result = await measure(f)
    assert.equal(result.result, 'pass', JSON.stringify(result))
    assert.equal(result.metrics.emulator, 'retroarch')
    assert.equal(result.metrics['target.focused'], 'target')
    assert.equal(result.metrics['target.focusedBefore'], 'galleon')
    assert.equal(result.metrics['target.focusedAfter'], 'galleon')
    assert.equal(result.metrics['target.returnMs'], 0)
    assert.equal(result.metrics['target.frames'], 0)
    assert.equal(typeof result.metrics['target.redrawMs'], 'number')
    assert.ok((result.metrics['target.awayMs'] as number) >= AWAY_MS)
    assert.deepEqual(f.log, ['watch', 'unwatch'])
  })

  test('times the redraw from the return to the watch waking the page', async () => {
    const f = targetFake()
    f.wakesAfterMs = 1_000
    const result = await measure(f)
    assert.equal(result.result, 'pass', JSON.stringify(result))
    const wakeMs = result.metrics['target.wakeMs'] as number
    assert.ok(wakeMs >= 1_000, JSON.stringify(result))
    assert.ok((result.metrics['target.redrawMs'] as number) >= wakeMs)
  })

  test('fails not-redrawn when the watch never wakes the page after a return', async () => {
    // The page draws for a capture whether or not it is asleep, so only the
    // watch's own wake proves Galleon came back.
    const f = targetFake()
    f.wakesAfterMs = Number.POSITIVE_INFINITY
    const result = await measure(f)
    assert.equal(result.result, 'fail', JSON.stringify(result))
    assert.equal(result.reason, 'target.not-redrawn')
    assert.equal(result.metrics['target.wakeMs'], null)
    assert.equal(result.metrics['target.redrawMs'], null)
    // A wake and a frame that together take past REDRAW_MS are no better.
    const slow = targetFake()
    slow.wakesAfterMs = REDRAW_MS - 1_000
    slow.drawsAfterMs = 2_000
    const late2 = await measure(slow)
    assert.equal(late2.reason, 'target.not-redrawn', JSON.stringify(late2))
    // A wake past REDRAW_MS is no better.
    const late = targetFake()
    late.wakesAfterMs = REDRAW_MS + 1_000
    assert.equal((await measure(late)).reason, 'target.not-redrawn')
  })

  test('fails on frames or timers behind a target gamescope names in front', async () => {
    for (const [away, reason] of [
      [{ frames: 1 }, 'target.frames-while-away'],
      [{ timeouts: 1 }, 'target.timers-while-away']
    ] as const) {
      const f = targetFake()
      f.away = away
      const result = await measure(f)
      assert.equal(result.result, 'fail', JSON.stringify(result))
      assert.equal(result.reason, reason)
    }
  })

  test('losing the target for even one watch poll invalidates the count without a wake', async () => {
    for (const shown of [STEAM_UI_APP, null]) {
      const f = targetFake()
      f.focused = STEAM_UI_APP
      f.shown = TARGET
      f.pollShown = (at) => (at === 4 * FOCUS_POLL_MS ? shown : TARGET)
      const result = await measure(f)
      assert.equal(result.result, 'skip')
      assert.equal(result.reason, 'target.not-in-front')
    }
  })

  test('Steam input and an unreadable graphics snapshot cannot indict a visible page', async () => {
    const f = targetFake()
    f.focused = STEAM_UI_APP
    f.shown = null
    f.pollShown = () => OWN
    f.countState = 'overlay'
    f.away = { frames: 1 }
    assert.equal((await measure(f)).reason, 'target.not-in-front')
    const menu = targetFake()
    menu.focused = STEAM_UI_APP
    menu.shown = STEAM_UI_APP
    menu.away = { frames: 1 }
    assert.equal((await measure(menu)).reason, 'target.frames-while-away')
  })

  test('anything but Galleon named in front counts as the target having the screen', async () => {
    const f = targetFake()
    f.focused = 333
    f.away = { frames: 1 }
    const result = await measure(f)
    assert.equal(result.reason, 'target.frames-while-away')
    assert.equal(result.metrics['target.focused'], 'other')
  })

  test('skips, never fails or passes, when gamescope never named the target in front', async () => {
    for (const focused of [OWN, 0, null]) {
      for (const away of [{ frames: 1 }, {}]) {
        const f = targetFake()
        f.focused = focused
        f.away = away
        const result = await measure(f)
        assert.equal(result.result, 'skip', JSON.stringify(result))
        assert.equal(result.reason, 'target.not-in-front')
      }
    }
  })

  test('skips, never passes, when gamescope does not name Galleon again after the target', async () => {
    // Steam's own interface back after the target, or nothing named.
    for (const after of [444, 0, null]) {
      const f = targetFake()
      f.focusedAfter = after
      const result = await measure(f)
      assert.equal(result.result, 'skip', JSON.stringify(result))
      assert.equal(result.reason, 'target.not-returned')
      assert.equal(result.metrics['target.returnMs'], null)
    }
  })

  test('a return gamescope names after a while is timed, and one past RETURN_MS is not-returned', async () => {
    for (const [lateMs, outcome] of [
      [1_000, 'pass'],
      [RETURN_MS + 1_000, 'skip']
    ] as const) {
      const f = targetFake()
      f.returnsAfterMs = lateMs
      const result = await measure(f)
      assert.equal(result.result, outcome, JSON.stringify(result))
      if (outcome === 'pass') assert.ok(Number(result.metrics['target.returnMs']) >= lateMs)
      else assert.equal(result.reason, 'target.not-returned')
    }
  })

  test('fails asleep-in-front when gamescope names another app before the launch', async () => {
    const f = targetFake()
    f.focusedBefore = 444
    const result = await measure(f)
    assert.equal(result.result, 'fail', JSON.stringify(result))
    assert.equal(result.reason, 'target.asleep-in-front')
    assert.equal(result.metrics['target.focusedBefore'], 'other')
    // Steam can own input while the launcher remains visible.
    const steam = targetFake()
    steam.focusedBefore = STEAM_UI_APP
    const behindSteam = await measure(steam)
    assert.equal(behindSteam.result, 'pass', JSON.stringify(behindSteam))
    assert.equal(behindSteam.metrics['target.focusedBefore'], 'steam')
    // Named by its shortcut's id rather than SteamAppId, Galleon is still in front.
    const byShortcut = targetFake()
    byShortcut.ownApps = [OWN, 555]
    byShortcut.focusedBefore = 555
    byShortcut.focusedAfter = 555
    const shortcut = await measure(byShortcut)
    assert.equal(shortcut.result, 'pass', JSON.stringify(shortcut))
    assert.equal(shortcut.metrics['target.focusedBefore'], 'galleon')
    // Nothing in front leaves the watch to the window's own focus.
    const none = targetFake()
    none.focusedBefore = 0
    const nothing = await measure(none)
    assert.equal(nothing.result, 'pass', JSON.stringify(nothing))
    assert.equal(nothing.metrics['target.focusedBefore'], 'none')
    // Without an app id of its own the watch never asks gamescope, so it cannot sleep in front.
    const noId = targetFake()
    noId.ownApps = []
    noId.focusedBefore = 444
    noId.focusedAfter = 444
    const unowned = await measure(noId)
    assert.notEqual(unowned.reason, 'target.asleep-in-front', JSON.stringify(unowned))
    const unread = targetFake()
    unread.focusedBefore = null
    const unknown = await measure(unread)
    assert.equal(unknown.result, 'pass', JSON.stringify(unknown))
    assert.equal(unknown.metrics['target.focusedBefore'], 'unreadable')
  })

  test('Steam input alone cannot prove the target covered Galleon or that input returned', async () => {
    const f = targetFake()
    f.focusedBefore = f.focused = f.focusedAfter = STEAM_UI_APP
    f.shown = OWN
    f.countState = 'overlay'
    f.away = { frames: 1 }
    const overlay = await measure(f)
    assert.equal(overlay.result, 'skip')
    assert.equal(overlay.reason, 'target.not-in-front')
    assert.equal(overlay.metrics['target.gfx'], 'galleon')
    assert.equal(overlay.metrics['target.gfxAfter'], 'galleon')
    const unseen = targetFake()
    unseen.focused = STEAM_UI_APP
    unseen.shown = OWN
    assert.equal((await measure(unseen)).reason, 'target.asleep-in-front')
    for (const shown of [null, 0, STEAM_UI_APP]) {
      const menu = targetFake()
      menu.focused = STEAM_UI_APP
      menu.shown = shown
      assert.equal((await measure(menu)).reason, 'target.not-in-front')
    }
    const noInput = targetFake()
    noInput.focusedAfter = STEAM_UI_APP
    noInput.shown = OWN
    assert.equal((await measure(noInput)).reason, 'target.not-returned')
    const covered = targetFake()
    covered.focused = STEAM_UI_APP
    covered.shown = TARGET
    covered.away = { frames: 1 }
    assert.equal((await measure(covered)).reason, 'target.frames-while-away')
  })

  test('a return during the count cannot pass or excuse callbacks from before the return', async () => {
    for (const shown of [STEAM_UI_APP, TARGET]) {
      const f = targetFake()
      f.focused = STEAM_UI_APP
      f.shown = shown
      f.nextPollState = 'foreground'
      f.uncovered = true
      assert.equal((await measure(f)).reason, 'target.not-in-front')
      const leaking = targetFake()
      leaking.focused = STEAM_UI_APP
      leaking.shown = shown
      leaking.away = { intervals: 1 }
      leaking.uncovered = true
      assert.equal((await measure(leaking)).reason, 'target.timers-while-away')
    }
  })

  test('Steam exposes Galleon between polls, before the watch wakes it', async () => {
    const f = targetFake()
    f.focused = STEAM_UI_APP
    f.shown = OWN
    f.nextPollState = 'overlay'
    f.away = { frames: 1 }
    const result = await measure(f)
    assert.equal(result.result, 'skip')
    assert.equal(result.reason, 'target.not-in-front')
  })

  test('a split reading after the target exited is not an asleep verdict', async () => {
    const f = targetFake()
    f.holdMs = SETTLE_MS - 500
    f.focusedAfter = STEAM_UI_APP
    f.shown = OWN
    assert.equal((await measure(f)).reason, 'target.gone-early')
  })

  test('Steam covered the launcher before launch, not while its callbacks ran', async () => {
    for (const focused of [OWN, STEAM_UI_APP]) {
      const f = targetFake()
      f.focusedBefore = STEAM_UI_APP
      f.facts = { gfx: [STEAM_UI_APP], baselayer: [], focusable: [], window: [] }
      f.focused = focused
      f.shown = OWN
      f.countState = focused === OWN ? 'foreground' : 'overlay'
      f.away = { frames: 1, timeouts: 1 }
      const result = await measure(f)
      assert.equal(result.result, 'skip')
      assert.equal(result.reason, 'target.not-in-front-before')
    }
  })

  test('skips not-in-front-before when gamescope showed another app before the launch', async () => {
    // As the Deck's run of 0cde21a: Steam's interface shown and named, Galleon behind it.
    const behind = targetFake()
    behind.focusedBefore = STEAM_UI_APP
    behind.facts = {
      gfx: [STEAM_UI_APP],
      baselayer: [444, STEAM_UI_APP, OWN],
      focusable: [OWN, STEAM_UI_APP],
      window: []
    }
    const shownSteam = await measure(behind)
    assert.equal(shownSteam.result, 'skip', JSON.stringify(shownSteam))
    assert.equal(shownSteam.reason, 'target.not-in-front-before')
    assert.equal(shownSteam.metrics['target.before.gfx'], 'steam')
    // Callbacks counted behind the target still fail.
    const counted = targetFake()
    counted.focusedBefore = STEAM_UI_APP
    counted.facts = { gfx: [STEAM_UI_APP], baselayer: [], focusable: [], window: [] }
    counted.away = { frames: 1 }
    assert.equal((await measure(counted)).reason, 'target.frames-while-away')
    // A screen Galleon drew dark, or never drew, still fails.
    for (const [frame, draws, reason] of [
      [{ pixels: true, sameShare: 1, sameDark: true }, true, 'target.black-frame'],
      [DRAWN, false, 'target.not-redrawn']
    ] as const) {
      const unseen = targetFake()
      unseen.focusedBefore = STEAM_UI_APP
      unseen.facts = { gfx: [STEAM_UI_APP], baselayer: [], focusable: [], window: [] }
      unseen.focused = OWN
      unseen.focusedAfter = STEAM_UI_APP
      unseen.frame = frame
      unseen.draws = draws
      const result = await measure(unseen)
      assert.equal(result.reason, reason, JSON.stringify(result))
    }
    // Without a displayed app, the name for the input decides.
    for (const facts of [
      { gfx: [0], baselayer: [], focusable: [], window: [] },
      { gfx: [], baselayer: [], focusable: [], window: [] },
      { gfx: null, baselayer: null, focusable: null, window: null },
      null
    ]) {
      const f = targetFake()
      f.focusedBefore = STEAM_UI_APP
      f.facts = facts
      const result = await measure(f)
      assert.equal(result.reason, 'target.asleep-in-front', JSON.stringify(facts))
    }
  })

  test('publishes the rest of what gamescope said before the launch, by name', async () => {
    const f = targetFake()
    f.focusedBefore = STEAM_UI_APP
    f.facts = { gfx: [OWN], baselayer: [TARGET, OWN, 444], focusable: [], window: null }
    const result = await measure(f)
    assert.equal(result.result, 'pass')
    assert.equal(result.metrics['target.before.gfx'], 'galleon')
    assert.equal(result.metrics['target.before.baselayer'], 'target galleon other')
    assert.equal(result.metrics['target.before.focusable'], 'none')
    assert.equal(result.metrics['target.before.window'], 'unreadable')
    const failing = targetFake()
    failing.facts = null
    const without = await measure(failing)
    assert.equal(without.result, 'pass', JSON.stringify(without))
    assert.equal(without.metrics['target.before.gfx'], undefined)
  })

  test('fails when Galleon has not drawn after the target, in front or not', async () => {
    const f = targetFake()
    f.focused = OWN
    f.focusedAfter = 444
    f.away = { frames: 1 }
    f.draws = false
    const result = await measure(f)
    assert.equal(result.result, 'fail')
    assert.equal(result.reason, 'target.not-redrawn')
    assert.equal(result.metrics['target.focusedAfter'], 'other')
  })

  test('fails on a black frame after the target, in front or not', async () => {
    for (const focused of [TARGET, OWN]) {
      const f = targetFake()
      f.focused = focused
      f.frame = { pixels: true, sameShare: 1, sameDark: true }
      const result = await measure(f)
      assert.equal(result.result, 'fail', JSON.stringify(result))
      assert.equal(result.reason, 'target.black-frame')
      assert.equal(result.metrics['target.shotSameShare'], 1)
    }
  })

  test('a frame that could not be captured is a skip, never a pass', async () => {
    const f = targetFake()
    f.frame = null
    const result = await measure(f)
    assert.equal(result.result, 'skip')
    assert.equal(result.reason, 'target.shot-failed')
  })

  test('skips when the target ends before the count is over', async () => {
    const f = targetFake()
    f.holdMs = AWAY_MS
    const result = await measure(f)
    assert.equal(result.result, 'skip')
    assert.equal(result.reason, 'target.gone-early')
  })

  test('skips when the target never started, or the page could not be counted in', async () => {
    const emulators = fake()
    const never = (await focusSuspendScenario(
      ['retroarch'],
      emulators.cycle,
      emulators.deps,
      () => null
    )(context())) as CheckResult
    assert.equal(never.result, 'skip')
    assert.equal(never.reason, 'target.not-started')
    const f = targetFake()
    f.installs = false
    const result = await measure(f)
    assert.equal(result.reason, 'target.page-unreadable')
    assert.deepEqual(f.log, [])
  })

  test("the emulator half's fail comes first, and a target fail beats an emulator skip", async () => {
    const f = targetFake()
    f.away = { frames: 1 }
    f.launched = true
    await f.half.whileStarted(f.ended.signal)
    const failing = fake()
    failing.away = { intervals: 1 }
    const both = (await focusSuspendScenario(
      ['retroarch'],
      failing.cycle,
      failing.deps,
      f.half.half
    )(context())) as CheckResult
    assert.equal(both.reason, 'timers-while-away')
    const none = fake({ shown: [] })
    const targetOnly = (await focusSuspendScenario(
      ['retroarch'],
      none.cycle,
      none.deps,
      f.half.half
    )(context())) as CheckResult
    assert.equal(targetOnly.result, 'fail')
    assert.equal(targetOnly.reason, 'target.frames-while-away')
  })
})

describe('what gamescope names in front', () => {
  test('is published by whose it is, never by its id', () => {
    assert.equal(nameFocused(null, [1], 2), 'unreadable')
    assert.equal(nameFocused(0, [1], 2), 'none')
    assert.equal(nameFocused(1, [1], 2), 'galleon')
    // Either of Galleon's ids is Galleon.
    assert.equal(nameFocused(5, [1, 5], 2), 'galleon')
    assert.equal(nameFocused(2, [1], 2), 'target')
    assert.equal(nameFocused(STEAM_UI_APP, [1], 2), 'steam')
    assert.equal(nameFocused(3, [1], 2), 'other')
    assert.equal(nameFocused(3, [], null), 'other')
  })
})

describe("the rest of gamescope's facts", () => {
  test('are named in order, never published by id, and capped', () => {
    const many = Array.from({ length: FACT_LIST_MAX + 3 }, () => 3)
    assert.deepEqual(
      namedFacts(
        { gfx: [0], baselayer: [STEAM_UI_APP, 1], focusable: many, window: [5] },
        [1, 5],
        2
      ),
      {
        'before.gfx': 'none',
        'before.baselayer': 'steam galleon',
        'before.focusable': Array.from({ length: FACT_LIST_MAX }, () => 'other').join(' '),
        'before.window': 'galleon'
      }
    )
  })
})

describe('the frame after a return', () => {
  /** A width-by-height BGRA bitmap of one colour, with `drawn` pixels of another. */
  function bitmap(width: number, height: number, background: number[], drawn = 0): Uint8Array {
    const pixels = new Uint8Array(width * height * 4)
    for (let i = 0; i < width * height; i += 1) {
      const colour = i < drawn ? [240, 240, 240] : background
      pixels.set([...colour, 255], i * 4)
    }
    return pixels
  }

  test('a frame of one dark colour is black, of one light colour blank', () => {
    assert.deepEqual(frameOf(bitmap(64, 48, [0, 0, 0]), 64, 48), {
      pixels: true,
      sameShare: 1,
      sameDark: true
    })
    const light = frameOf(bitmap(64, 48, [220, 220, 220]), 64, 48)
    assert.equal(light.sameShare, 1)
    assert.equal(light.sameDark, false)
  })

  test('the darkest themes still read as drawn once something is on them', () => {
    // The contrast theme's background is black itself; its text is not.
    const contrast = frameOf(bitmap(64, 48, [0, 0, 0], 64 * 8), 64, 48)
    assert.equal(contrast.sameDark, true)
    assert.ok(contrast.sameShare < BLANK_SHARE, String(contrast.sameShare))
  })

  test('a capture with no pixels, or fewer than its size says, has nothing drawn', () => {
    assert.equal(frameOf(new Uint8Array(0), 0, 0).pixels, false)
    assert.equal(frameOf(new Uint8Array(4), 64, 48).pixels, false)
  })
})
