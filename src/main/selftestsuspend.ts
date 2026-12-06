import type { WebContents } from 'electron'
import { SUSPENDED_POLL_MS } from '@shared/pad'
import { FOCUS_POLL_MS } from './focusstate.ts'
import { log } from './log.ts'
import { SKIP, type CheckResult, type Scenario } from './selftest.ts'
import type { ShownCycle } from './selftestnowindow.ts'

/**
 * `focus.suspend`: while something else has the screen, Galleon's renderer
 * runs no frame callbacks and no timers, and once Galleon has the screen back
 * it draws again within `REDRAW_MS` (M3-03).
 *
 * The sleep is the one a normal start runs (`watchSleep`), started for the
 * check alone: a self-test run otherwise keeps it off, because its screens
 * are probed and photographed and must draw whatever is in front of them.
 *
 * Callbacks are counted at the page's globals, as `test/app/sleep.test.ts`
 * counts them, so every loop is taken in without naming one. Counting starts
 * before the game does: a frame loop or a chain of timeouts asks the globals
 * again at each step, so it is counted from its next step on, and an interval
 * is armed only through `every` (oxlint holds the renderer to that), which
 * stops it for the sleep and arms it again through the counted global.
 *
 * The held-Start read is counted apart (`heldStartReads`): it is the way back
 * from a hung emulator and the one timer kept while a game of Galleon's has
 * the screen (decision #579). It is told apart by its period.
 */

export const FOCUS_SUSPEND_CHECK = 'focus.suspend'

/** The longest Galleon may take to draw once it has the screen back. */
export const REDRAW_MS = 5000

/** How long the callbacks are counted while the game has the screen. */
export const AWAY_MS = 3000

/** Ample for the watch to have heard of the game and the page of the watch. */
export const SETTLE_MS = FOCUS_POLL_MS * 2 + 500

/** What the page ran since its count began. */
export interface Counts {
  frames: number
  intervals: number
  /** Timers other than the held-Start read. */
  timeouts: number
  heldStart: number
}

export interface SuspendPage {
  /** Starts counting; false when the page cannot be asked. */
  install: () => Promise<boolean>
  /** Null when the page cannot be asked this time. */
  read: () => Promise<Counts | null>
  /** Resolves once the page has drawn a frame. */
  drawn: () => Promise<void>
}

export interface SuspendDeps {
  /** Starts Galleon sleeping as on a normal start; the returned function stops it, awake. */
  watch: () => () => void
  /**
   * Tells the app a game of its own has the screen, as a launch does (see
   * `running:state`): the emulator's id while it does, null once it is gone.
   */
  cover: (emulator: string | null) => void
  page: SuspendPage
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

interface Away {
  counts: Counts | null
  awayMs: number
  /** The cycle stopped waiting before the count was over: the game went early. */
  cut: boolean
}

/**
 * Tries the emulators in order until one is shown. Each is a cycle of its
 * own, as for `focus.no-new-window`, so what is counted behind it cannot
 * change what `launch.<emulator>` measures.
 */
export function focusSuspendScenario(
  emulators: readonly string[],
  cycle: ShownCycle,
  deps: SuspendDeps
): Scenario {
  return async ({ signal }) => {
    const now = deps.now ?? Date.now
    const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
    if (!(await deps.page.install())) return result('skip', 'page-unreadable')
    const stopWatch = deps.watch()
    try {
      for (const emulator of emulators) {
        if (signal.aborted) return result('skip', SKIP.aborted)
        const held: { task: Promise<Away> | null } = { task: null }
        try {
          await cycle(emulator, signal, (shown) => {
            deps.cover(emulator)
            held.task = countAway(deps, shown, now, sleep)
            return held.task
          })
        } finally {
          if (held.task) deps.cover(null)
        }
        const away = held.task ? await held.task : null
        if (away === null) continue
        if (signal.aborted) return result('skip', SKIP.aborted)
        // From the moment the app is told the game has gone, which is when a
        // player's Galleon is told too.
        const redrawMs = await timeToDraw(deps.page, now, sleep)
        const counts = away.counts
        const metrics = {
          emulator,
          awayMs: away.awayMs,
          frames: counts?.frames ?? null,
          intervals: counts?.intervals ?? null,
          timeouts: counts?.timeouts ?? null,
          heldStartReads: counts?.heldStart ?? null,
          redrawMs
        }
        if (away.cut) return result('skip', 'game-gone-early', metrics)
        if (counts === null) return result('skip', 'page-unreadable', metrics)
        if (counts.frames > 0) return result('fail', 'frames-while-away', metrics)
        if (counts.intervals > 0 || counts.timeouts > 0) {
          return result('fail', 'timers-while-away', metrics)
        }
        if (redrawMs === null) return result('fail', 'not-redrawn', metrics)
        return result('pass', null, metrics)
      }
      return result('skip', 'no-game-shown')
    } finally {
      stopWatch()
    }
  }
}

/**
 * The page's callbacks over `AWAY_MS`, once the sleep has had time to take
 * hold. Cut short when the cycle stops waiting, with the counts so far.
 */
async function countAway(
  deps: SuspendDeps,
  shown: AbortSignal,
  now: () => number,
  sleep: (ms: number) => Promise<void>
): Promise<Away> {
  const wait = async (ms: number): Promise<void> => {
    const until = now() + ms
    while (!shown.aborted && now() < until) await sleep(Math.min(250, until - now()))
  }
  await wait(SETTLE_MS)
  const first = await deps.page.read()
  const from = now()
  await wait(AWAY_MS)
  const last = await deps.page.read()
  const awayMs = now() - from
  const cut = shown.aborted
  if (first === null || last === null) return { counts: null, awayMs, cut }
  return {
    counts: {
      frames: last.frames - first.frames,
      intervals: last.intervals - first.intervals,
      timeouts: last.timeouts - first.timeouts,
      heldStart: last.heldStart - first.heldStart
    },
    awayMs,
    cut
  }
}

/** How long the page took to draw, or null past `REDRAW_MS`. */
async function timeToDraw(
  page: SuspendPage,
  now: () => number,
  sleep: (ms: number) => Promise<void>
): Promise<number | null> {
  const asked = now()
  const drawn = page.drawn().then(
    () => true,
    () => false
  )
  const late = sleep(REDRAW_MS).then(() => false)
  return (await Promise.race([drawn, late])) ? now() - asked : null
}

function result(
  outcome: CheckResult['result'],
  reason: string | null,
  metrics: CheckResult['metrics'] = {}
): CheckResult {
  return {
    id: FOCUS_SUSPEND_CHECK,
    result: outcome,
    metrics,
    thresholds: { frames: 0, intervals: 0, timeouts: 0, redrawMs: REDRAW_MS },
    reason,
    evidence: []
  }
}

/**
 * Wraps the page's frame and timer globals so each callback they run is
 * counted. Run once; a second install changes nothing. The page's own
 * `requestAnimationFrame` is kept aside for `drawn`, so asking whether the
 * page draws is not itself a frame counted.
 */
export const COUNT_SCRIPT = `(() => {
  if (window.__galleonSuspend) return true
  const counts = { frames: 0, intervals: 0, timeouts: 0, heldStart: 0 }
  const frame = window.requestAnimationFrame.bind(window)
  const interval = window.setInterval.bind(window)
  const timeout = window.setTimeout.bind(window)
  window.__galleonSuspend = { counts, frame }
  window.requestAnimationFrame = (callback) =>
    frame((at) => { counts.frames += 1; callback(at) })
  window.setInterval = (callback, ms, ...rest) =>
    interval((...args) => { counts.intervals += 1; callback(...args) }, ms, ...rest)
  window.setTimeout = (callback, ms, ...rest) =>
    timeout((...args) => {
      if (ms === ${SUSPENDED_POLL_MS}) counts.heldStart += 1
      else counts.timeouts += 1
      callback(...args)
    }, ms, ...rest)
  return true
})()`

/** `SuspendDeps.page` over the window's page. */
export function suspendPage(contents: Pick<WebContents, 'executeJavaScript'>): SuspendPage {
  const ask = <T>(script: string, fallback: T): Promise<T> =>
    contents.executeJavaScript(script, true).then(
      (answer: unknown) => answer as T,
      (cause: unknown) => {
        log.warn('selftest', 'the page could not be asked for its callbacks', { cause })
        return fallback
      }
    )
  return {
    install: () => ask<unknown>(COUNT_SCRIPT, false).then((done) => done === true),
    read: () =>
      ask<unknown>(
        'window.__galleonSuspend ? { ...window.__galleonSuspend.counts } : null',
        null
      ).then((counts) => (isCounts(counts) ? counts : null)),
    drawn: () =>
      contents
        .executeJavaScript(
          'new Promise((done) => window.__galleonSuspend.frame(() => done(true)))',
          true
        )
        .then(() => undefined)
  }
}

function isCounts(value: unknown): value is Counts {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return ['frames', 'intervals', 'timeouts', 'heldStart'].every(
    (key) => typeof v[key] === 'number' && Number.isFinite(v[key])
  )
}
