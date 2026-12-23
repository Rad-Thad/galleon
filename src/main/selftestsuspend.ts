import type { WebContents } from 'electron'
import type { FocusState } from '@shared/api'
import { SUSPENDED_POLL_MS } from '@shared/pad'
import {
  FOCUS_POLL_MS,
  STEAM_UI_APP,
  gamescopeState,
  type FocusedAppReader,
  type FocusFacts
} from './focusstate.ts'
import { CAPTURE_MS, within } from './selftestchildstate.ts'
import { log } from './log.ts'
import { SKIP, type CheckResult, type Scenario } from './selftest.ts'
import type { ShownCycle } from './selftestnowindow.ts'
import type { SleepWatchDeps } from './sleepwatch.ts'

/**
 * `focus.suspend`: while something else has the screen, Galleon's renderer
 * runs no frame callbacks and no timers, and once Galleon has the screen back
 * it draws again within `REDRAW_MS`, a screen and not a black frame (M3-03).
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
  /** For a Steam target the end sample stops at the first wake, even if the process lives on. */
  read: (target?: 'start' | 'end') => Promise<(Counts & { uncovered?: boolean }) | null>
  /** Resolves once the page has drawn a frame. */
  drawn: () => Promise<void>
  /** What a capture of the window's frame shows; null when it cannot be taken. */
  shot: () => Promise<Frame | null>
}

/**
 * A capture of Galleon's frame, judged on the device. The picture itself is
 * never kept: after a return Galleon shows the game's page or the library,
 * which on the device are the owner's, and a self-test publishes neither
 * (`LIBRARY_SCREENS`). What it shows is published as these numbers instead.
 */
export interface Frame {
  /** False when the capture holds no pixels at all. */
  pixels: boolean
  /** The share of the sampled pixels that are the commonest colour. */
  sameShare: number
  /** Whether that colour is dark enough to read as black. */
  sameDark: boolean
}

/**
 * A frame this much one colour has nothing drawn on it. A screen of Galleon's
 * always has text and a highlight; the contrast theme's background is black
 * itself, so a dark frame is told from a black one by this and not by its
 * darkness.
 */
export const BLANK_SHARE = 0.995

/** The brightest channel at or under which a colour reads as black. */
export const DARK_LEVEL = 16

/** Every this many pixels along a row and down a column is sampled. */
const SAMPLE_STEP = 4

/**
 * `Frame` from a capture's bitmap, four bytes a pixel (BGRA, as
 * `NativeImage.toBitmap` gives it; the order does not matter to either
 * measure). Alpha is left out: a frame is shown opaque.
 */
export function frameOf(bitmap: Uint8Array, width: number, height: number): Frame {
  if (width <= 0 || height <= 0 || bitmap.length < width * height * 4)
    return { pixels: false, sameShare: 1, sameDark: true }
  const seen = new Map<number, number>()
  let sampled = 0
  for (let y = 0; y < height; y += SAMPLE_STEP) {
    for (let x = 0; x < width; x += SAMPLE_STEP) {
      const at = (y * width + x) * 4
      const colour = (bitmap[at]! << 16) | (bitmap[at + 1]! << 8) | bitmap[at + 2]!
      seen.set(colour, (seen.get(colour) ?? 0) + 1)
      sampled += 1
    }
  }
  let common = 0
  let count = 0
  for (const [colour, n] of seen)
    if (n > count) {
      common = colour
      count = n
    }
  const brightest = Math.max(common >> 16, (common >> 8) & 0xff, common & 0xff)
  return { pixels: true, sameShare: count / sampled, sameDark: brightest <= DARK_LEVEL }
}

/** Why the frame after a return is not a drawn screen, or null when it is. */
function blankReason(frame: Frame): string | null {
  if (!frame.pixels) return 'black-frame'
  if (frame.sameShare < BLANK_SHARE) return null
  return frame.sameDark ? 'black-frame' : 'blank-frame'
}

export interface SuspendDeps {
  /**
   * Starts Galleon sleeping as on a normal start, telling `onState` each time
   * it puts the page to sleep or wakes it; the returned function stops it, awake.
   */
  watch: (onState?: (state: FocusState) => void) => () => void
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
  /** Steam gave the screen back before the full count. */
  uncovered?: boolean
}

/** One half of the check: behind an emulator, or behind the Steam target. */
interface Half {
  result: CheckResult['result']
  reason: string | null
  metrics: CheckResult['metrics']
}

/**
 * The target shortcut's half, measured while `steam.launch` has it up
 * (`whileStarted`) and read once `focus.suspend` runs, which run.sh asks for
 * after `steam.launch`. Null when the target never started this run.
 */
export type TargetHalf = () => Half | null

/**
 * Tries the emulators in order until one is shown. Each is a cycle of its
 * own, as for `focus.no-new-window`, so what is counted behind it cannot
 * change what `launch.<emulator>` measures. The target's half is added from
 * `target` when given; without it the check is about the emulators alone.
 */
export function focusSuspendScenario(
  emulators: readonly string[],
  cycle: ShownCycle,
  deps: SuspendDeps,
  target?: TargetHalf
): Scenario {
  return async (context) => {
    const emulator = await emulatorHalf(emulators, cycle, deps, context.signal)
    if (target === undefined) return result(emulator.result, emulator.reason, emulator.metrics)
    return combine(emulator, target() ?? { result: 'skip', reason: 'not-started', metrics: {} })
  }
}

/**
 * A fail in either half fails the check, and a pass needs both. Otherwise the
 * first skip says why. The target's reason and metrics carry `target.`.
 */
function combine(emulator: Half, target: Half): CheckResult {
  const named: Half = {
    ...target,
    reason: target.reason === null ? null : `target.${target.reason}`
  }
  const metrics: CheckResult['metrics'] = { ...emulator.metrics }
  for (const [key, value] of Object.entries(target.metrics)) metrics[`target.${key}`] = value
  const first = [emulator, named].find((half) => half.result === 'fail') ??
    [emulator, named].find((half) => half.result !== 'pass') ?? { result: 'pass', reason: null }
  return result(first.result, first.reason, metrics)
}

async function emulatorHalf(
  emulators: readonly string[],
  cycle: ShownCycle,
  deps: SuspendDeps,
  signal: AbortSignal
): Promise<Half> {
  const now = deps.now ?? Date.now
  const sleep = deps.sleep ?? defaultSleep
  const half = (
    outcome: Half['result'],
    reason: string | null,
    metrics: Half['metrics'] = {}
  ): Half => ({ result: outcome, reason, metrics })
  if (!(await deps.page.install())) return half('skip', 'page-unreadable')
  const stopWatch = deps.watch()
  try {
    for (const emulator of emulators) {
      if (signal.aborted) return half('skip', SKIP.aborted)
      const held: { task: Promise<Away> | null } = { task: null }
      try {
        await cycle(emulator, signal, (shown) => {
          deps.cover(emulator)
          held.task = countAway(deps.page, shown, now, sleep)
          return held.task
        })
      } finally {
        if (held.task) deps.cover(null)
      }
      const away = held.task ? await held.task : null
      if (away === null) continue
      if (signal.aborted) return half('skip', SKIP.aborted)
      // From the moment the app is told the game has gone, which is when a
      // player's Galleon is told too.
      const redrawMs = await timeToDraw(deps.page, now, sleep)
      const frame = redrawMs === null ? null : await deps.page.shot()
      return judge(away, { redrawMs, frame }, { emulator }, 'game-gone-early')
    }
    return half('skip', 'no-game-shown')
  } finally {
    stopWatch()
  }
}

/** How Galleon came back: the time to its first frame, and that frame. */
interface Back {
  redrawMs: number | null
  /** Taken only once the page has drawn; null when it could not be. */
  frame: Frame | null
}

/**
 * The verdict on the return alone: a fail when Galleon has not drawn, or drew
 * nothing; a skip when its frame could not be captured, since a pass needs
 * the frame seen; null when it came back drawn.
 */
function backVerdict(back: Back): Pick<Half, 'result' | 'reason'> | null {
  if (back.redrawMs === null) return { result: 'fail', reason: 'not-redrawn' }
  if (back.frame === null) return { result: 'skip', reason: 'shot-failed' }
  const blank = blankReason(back.frame)
  return blank === null ? null : { result: 'fail', reason: blank }
}

/**
 * The verdict on one count and the return after it. `returned` is false when
 * Galleon never got the screen back, so its return says nothing.
 */
function judge(
  away: Away,
  back: Back,
  extra: CheckResult['metrics'],
  goneEarly: string,
  returned = true
): Half {
  const counts = away.counts
  const metrics = {
    ...extra,
    awayMs: away.awayMs,
    frames: counts?.frames ?? null,
    intervals: counts?.intervals ?? null,
    timeouts: counts?.timeouts ?? null,
    heldStartReads: counts?.heldStart ?? null,
    redrawMs: back.redrawMs,
    shotPixels: back.frame === null ? null : back.frame.pixels ? 1 : 0,
    shotSameShare: back.frame === null ? null : Math.round(back.frame.sameShare * 1000) / 1000,
    shotSameDark: back.frame === null ? null : back.frame.sameDark ? 1 : 0
  }
  const half = (outcome: Half['result'], reason: string | null): Half => ({
    result: outcome,
    reason,
    metrics
  })
  if (away.cut) return half('skip', goneEarly)
  if (counts === null) return half('skip', 'page-unreadable')
  if (counts.frames > 0) return half('fail', 'frames-while-away')
  if (counts.intervals > 0 || counts.timeouts > 0) return half('fail', 'timers-while-away')
  if (away.uncovered) return half('skip', 'not-in-front')
  if (!returned) return half('skip', 'not-returned')
  const verdict = backVerdict(back)
  return verdict === null ? half('pass', null) : half(verdict.result, verdict.reason)
}

/**
 * What gamescope named in front, as published: Galleon's own app, the
 * target's, Steam's own interface, another, nothing, or no answer. The ids
 * themselves stay on the device: the target's is derived from its path.
 */
export type FocusedName = 'galleon' | 'target' | 'steam' | 'other' | 'none' | 'unreadable'

interface FocusSample {
  focused: FocusedName
  gfx: FocusedName
  overlay: boolean
}

export function nameFocused(
  focused: number | null,
  ownApps: readonly number[],
  targetApp: number | null
): FocusedName {
  if (focused === null) return 'unreadable'
  if (focused === 0) return 'none'
  if (ownApps.includes(focused)) return 'galleon'
  if (focused === targetApp) return 'target'
  if (focused === STEAM_UI_APP) return 'steam'
  return 'other'
}

/** The most ids of one list published; Steam's lists are short. */
export const FACT_LIST_MAX = 8

/**
 * `FocusFacts` as published, as `before.<fact>`: each list's ids named as
 * `nameFocused` names them, space-separated in order, `none` when empty and
 * `unreadable` when not read.
 */
export function namedFacts(
  facts: FocusFacts,
  ownApps: readonly number[],
  targetApp: number | null
): CheckResult['metrics'] {
  const metrics: CheckResult['metrics'] = {}
  for (const [key, ids] of Object.entries(facts) as [keyof FocusFacts, number[] | null][]) {
    metrics[`before.${key}`] =
      ids === null
        ? 'unreadable'
        : ids.length === 0
          ? 'none'
          : ids
              .slice(0, FACT_LIST_MAX)
              .map((id) => nameFocused(id, ownApps, targetApp))
              .join(' ')
  }
  return metrics
}

export interface TargetDeps {
  watch: (onState?: SleepWatchDeps['onState'], onPoll?: SleepWatchDeps['onPoll']) => () => void
  page: SuspendPage
  /** What gamescope names in front; null when it cannot be asked. */
  focused: FocusedAppReader
  /** Galleon's own app ids (`ownSteamApps`). */
  ownApps: readonly number[]
  /** What else gamescope publishes about the screen, read with `focusedBefore`. */
  facts?: () => Promise<FocusFacts>
  /** The target's app id, when its game id gives one. */
  targetApp: number | null
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

/**
 * The target's half. `whileStarted` goes to `steam.launch`; `half` is
 * `focus.suspend`'s `target`.
 *
 * Galleon is told nothing of a Steam game, so only gamescope can put it to
 * sleep behind the target. The target maps no window of its own, and whether
 * gamescope then names it in front is the device's to say: unless gamescope
 * names something other than Galleon while the callbacks are counted, the
 * target never had the screen, and that is `not-in-front`, never a pass
 * or a fail, unless Galleon has not drawn after it. What gamescope named,
 * then and after the target ended, is published as `focused` and
 * `focusedAfter`.
 *
 * `beforeLaunch` goes to `steam.launch` too: what gamescope names while
 * Galleon is in front, before the target starts, is `focusedBefore`. Check
 * the watch's decision, not just the input id. Steam can hold input while
 * gamescope still shows Galleon. If another app was shown before launch,
 * there was no transition to prove (`not-in-front-before`). The graphics
 * reading taken with input comes first: `facts` is a later snapshot.
 *
 * After the target a pass needs gamescope to name Galleon again within
 * `RETURN_MS` (`returnMs`). Steam's own interface may come back instead, and
 * a frame Galleon draws behind it proves nothing: that is `not-returned`.
 * After a return, `redrawMs` runs from it to the watch waking the page
 * (`wakeMs`) and the page's next frame, the two within `REDRAW_MS` or
 * `not-redrawn`.
 */
export function targetHalf(deps: TargetDeps): {
  beforeLaunch: () => Promise<void>
  whileStarted: (ended: AbortSignal) => Promise<void>
  half: TargetHalf
} {
  const now = deps.now ?? Date.now
  const sleep = deps.sleep ?? defaultSleep
  let measured: Half | null = null
  let focusedBefore: FocusedName = 'unreadable'
  let before: CheckResult['metrics'] = {}
  let shownElsewhere = false
  let overlayBefore = false
  const sample = (reading: Awaited<ReturnType<FocusedAppReader>>): FocusSample => {
    const focused = nameFocused(reading?.focusedApp ?? null, deps.ownApps, deps.targetApp)
    const gfx = nameFocused(reading?.shownApp ?? null, deps.ownApps, deps.targetApp)
    const overlay =
      reading !== null && gamescopeState({ ...reading, ownApps: deps.ownApps }) === 'overlay'
    return { focused, gfx, overlay }
  }
  const snapshot = async () => sample(await deps.focused().catch(() => null))
  // Steam's own menu covers Galleon but is not evidence that the target
  // did. An unreadable display under Steam proves neither.
  const coverage = ({ focused, gfx }: FocusSample) => {
    const shown = focused === 'steam' ? gfx : focused
    if (shown === 'target' || shown === 'other') return 'target'
    return shown === 'steam' ? 'menu' : 'unconfirmed'
  }
  // A visible page under Steam's overlay still does not have its input back.
  const returned = async () => {
    const from = now()
    for (;;) {
      const { focused: focusedAfter, gfx: gfxAfter } = await snapshot()
      if (focusedAfter === 'galleon') return { returnMs: now() - from, focusedAfter, gfxAfter }
      if (now() - from >= RETURN_MS) return { returnMs: null, focusedAfter, gfxAfter }
      await sleep(POLL_MS)
    }
  }
  return {
    beforeLaunch: async () => {
      const initial = await snapshot()
      focusedBefore = initial.focused
      overlayBefore = initial.overlay
      const facts = await deps.facts?.().catch(() => null)
      if (facts) {
        before = namedFacts(facts, deps.ownApps, deps.targetApp)
        shownElsewhere =
          facts.gfx !== null &&
          facts.gfx.some((id) => id !== 0) &&
          !facts.gfx.some((id) => deps.ownApps.includes(id))
      }
      if (focusedBefore === 'steam') {
        before['before.gfx'] = initial.gfx
        shownElsewhere =
          initial.gfx === 'steam' || initial.gfx === 'target' || initial.gfx === 'other'
      }
    },
    whileStarted: async (ended) => {
      if (!(await deps.page.install())) {
        measured = { result: 'skip', reason: 'page-unreadable', metrics: {} }
        return
      }
      // The watch starts awake, as the page does.
      const watched: { state: FocusState } = { state: 'foreground' }
      let seen!: FocusSample
      let last = sample(null)
      let counting = false
      let polls = 0
      let startedCovered = false
      let stayedCovered = true
      let stayedOnTarget = true
      let asleepUnderOverlay = false
      const stopWatch = deps.watch(
        (state) => {
          watched.state = state
        },
        (signal, state) => {
          last = sample(signal)
          if (!counting || ended.aborted) return
          polls++
          const shown = coverage(last)
          stayedOnTarget &&= shown === 'target'
          stayedCovered &&= shown !== 'unconfirmed'
          if (last.overlay && state === 'background') asleepUnderOverlay = true
        }
      )
      try {
        const away = await countAway(deps.page, ended, now, sleep, async () => {
          seen = await snapshot()
          // Corroborate the opening snapshot with the watch, then require
          // every poll in the interval, even when the state never changes.
          startedCovered = coverage(seen) !== 'unconfirmed' && coverage(last) !== 'unconfirmed'
          stayedOnTarget = coverage(seen) === 'target' && coverage(last) === 'target'
          counting = true
        })
        counting = false
        const { focused, gfx } = seen
        const inFront = polls > 0 && stayedOnTarget && !away.uncovered
        // A wake freezes the counts before callbacks can resume. A leak
        // from the preceding covered interval must still fail.
        const covered = startedCovered && ((polls > 0 && stayedCovered) || away.uncovered)
        // The count is over; the target may still be up. The redraw is timed
        // from its end, as a player's return is.
        while (!ended.aborted) await sleep(POLL_MS)
        const { returnMs, focusedAfter, gfxAfter } = await returned()
        // A frame proves the return only once the watch has woken the page:
        // the page draws for a capture whether or not it is asleep. Without a
        // return there is no wake to wait for, and the half cannot pass.
        const wakeMs = returnMs === null ? null : await awake(() => watched.state, now, sleep)
        // The wake and the frame share one `REDRAW_MS`, counted from the return.
        const drawMs =
          returnMs !== null && wakeMs === null
            ? null
            : await timeToDraw(deps.page, now, sleep, REDRAW_MS - (wakeMs ?? 0))
        const redrawMs = drawMs === null ? null : (wakeMs ?? 0) + drawMs
        const back: Back = { redrawMs, frame: redrawMs === null ? null : await deps.page.shot() }
        const judged = judge(
          away,
          back,
          {
            focusedBefore,
            ...before,
            focused,
            gfx,
            polls,
            focusedAfter,
            gfxAfter,
            returnMs,
            wakeMs
          },
          'gone-early',
          returnMs !== null
        )
        const failedBack = backVerdict(back)
        // Without an app id of its own the watch never asks gamescope, and
        // nothing in front leaves it to the window's own focus.
        const namedOther =
          !overlayBefore &&
          deps.ownApps.length > 0 &&
          (focusedBefore === 'other' || focusedBefore === 'target' || focusedBefore === 'steam')
        if ((!away.cut && asleepUnderOverlay) || (namedOther && !shownElsewhere)) {
          measured = { ...judged, result: 'fail', reason: 'asleep-in-front' }
        } else if (covered && judged.result === 'fail') {
          measured = judged
        } else if (!inFront && failedBack?.result === 'fail') {
          measured = { ...judged, ...failedBack }
        } else if (namedOther) {
          measured = { ...judged, result: 'skip', reason: 'not-in-front-before' }
        } else if (inFront || (judged.result === 'skip' && judged.reason !== 'not-returned')) {
          measured = judged
        } else {
          measured = { ...judged, result: 'skip', reason: 'not-in-front' }
        }
      } finally {
        stopWatch()
      }
    },
    half: () => measured
  }
}

const POLL_MS = 250

/** How long gamescope is given to name Galleon in front again after the target. */
export const RETURN_MS = REDRAW_MS

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/**
 * The page's callbacks over `AWAY_MS`, once the sleep has had time to take
 * hold. Cut short when the cycle stops waiting, with the counts so far.
 */
async function countAway(
  page: SuspendPage,
  shown: AbortSignal,
  now: () => number,
  sleep: (ms: number) => Promise<void>,
  atStart?: () => Promise<void>
): Promise<Away> {
  const wait = async (ms: number): Promise<void> => {
    const until = now() + ms
    while (!shown.aborted && now() < until) await sleep(Math.min(POLL_MS, until - now()))
  }
  await wait(SETTLE_MS)
  // The display read may span a change of focus. A callback that ran
  // before it established coverage is not a callback behind the target.
  if (atStart) await atStart()
  const first = await page.read(atStart ? 'start' : undefined)
  const from = now()
  await wait(AWAY_MS)
  const last = await page.read(atStart ? 'end' : undefined)
  const awayMs = now() - from
  const cut = shown.aborted
  if (first === null || last === null) return { counts: null, awayMs, cut }
  return {
    uncovered: last.uncovered,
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

/** How long until the watch says Galleon is awake, or null past `REDRAW_MS`. */
async function awake(
  state: () => FocusState,
  now: () => number,
  sleep: (ms: number) => Promise<void>
): Promise<number | null> {
  const from = now()
  for (;;) {
    if (state() === 'foreground') return now() - from
    if (now() - from >= REDRAW_MS) return null
    await sleep(POLL_MS)
  }
}

/** How long the page took to draw, or null past `withinMs` (`REDRAW_MS` unless given). */
async function timeToDraw(
  page: SuspendPage,
  now: () => number,
  sleep: (ms: number) => Promise<void>,
  withinMs = REDRAW_MS
): Promise<number | null> {
  const asked = now()
  const drawn = page.drawn().then(
    () => true,
    () => false
  )
  const late = sleep(withinMs).then(() => false)
  if (!(await Promise.race([drawn, late]))) return null
  // A frame that came only after the time it had is as good as none.
  const took = now() - asked
  return took <= withinMs ? took : null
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
 * page draws is not itself a frame counted. Steam may give the screen back
 * while its target is still running. Freeze the count in that same renderer
 * event, before the resumed loops can run, not on a later main-process poll.
 */
export const COUNT_SCRIPT = `(() => {
  if (window.__galleonSuspend) return true
  const counts = { frames: 0, intervals: 0, timeouts: 0, heldStart: 0 }
  const frame = window.requestAnimationFrame.bind(window)
  const interval = window.setInterval.bind(window)
  const timeout = window.setTimeout.bind(window)
  let unsubscribe
  let atWake
  const read = (target) => {
    if (target === 'start') {
      unsubscribe?.()
      atWake = null
      unsubscribe = window.rommix.focus.onState((state) => {
        if (state !== 'background' && !atWake) atWake = { ...counts, uncovered: true }
      })
    } else if (target === 'end') {
      unsubscribe?.()
      unsubscribe = undefined
      if (atWake) return atWake
    }
    return { ...counts }
  }
  window.__galleonSuspend = { counts, frame, read }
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
export function suspendPage(
  contents: Pick<WebContents, 'executeJavaScript' | 'capturePage'>,
  /** See `CAPTURE_MS`: a capture that never comes back must not hold the check, or `steam.launch`. */
  captureMs = CAPTURE_MS
): SuspendPage {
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
    read: (target) =>
      ask<unknown>(`window.__galleonSuspend?.read(${JSON.stringify(target)}) ?? null`, null).then(
        (counts) => (isCounts(counts) ? counts : null)
      ),
    drawn: () =>
      contents
        .executeJavaScript(
          'new Promise((done) => window.__galleonSuspend.frame(() => done(true)))',
          true
        )
        .then(() => undefined),
    shot: async () => {
      try {
        const image = await within(contents.capturePage(), captureMs, null)
        if (image === null) {
          log.warn('selftest', 'the frame after a return was not captured in time')
          return null
        }
        const { width, height } = image.getSize()
        return frameOf(image.toBitmap(), width, height)
      } catch (cause) {
        log.warn('selftest', 'the frame after a return could not be captured', { cause })
        return null
      }
    }
  }
}

function isCounts(value: unknown): value is Counts {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return ['frames', 'intervals', 'timeouts', 'heldStart'].every(
    (key) => typeof v[key] === 'number' && Number.isFinite(v[key])
  )
}
