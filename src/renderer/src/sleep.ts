import type { FocusState } from '@shared/api'

/**
 * The renderer's repeating work, owned in one place so that all of it stops
 * while something else has the screen and starts again when Galleon has it
 * back (M3-03).
 *
 * Freezing the page from the main process would stop the same work without
 * this module, but Chromium leaves a frozen page hidden after it thaws, and
 * only remapping the window draws it again. That costs a black frame under
 * gamescope and must never happen while a game runs. So the renderer stops its
 * own loops instead: an interval or a frame loop is started through `every` or
 * `eachFrame`, never with `setInterval` or a self-rescheduling
 * `requestAnimationFrame` of its own.
 *
 * The main process says who has the screen (`setFocusState`), and only
 * `background` is a sleep. While Steam's own interface has the input and
 * Galleon is still shown (`overlay`), every loop here goes on, so what the
 * player sees stays current; only the pad is left to Steam (`useGamepad`).
 * Waking runs each interval's callback once straight away, so what it shows is
 * current on the first frame back rather than one period later.
 */

type Listener = (state: FocusState) => void

let state: FocusState = 'foreground'
const listeners = new Set<Listener>()

/** Who has the screen and the pad, as the main process last said. */
export function focusState(): FocusState {
  return state
}

export function isAsleep(): boolean {
  return state === 'background'
}

/** Take the main process's word for it. Saying the same thing twice changes nothing. */
export function setFocusState(next: FocusState): void {
  if (next === state) return
  state = next
  // A copy, so a listener that starts a loop does not have that loop told about
  // the change that started it; and each still registered when its turn comes,
  // so a loop stopped by an earlier listener is not started again by its own.
  for (const listener of Array.from(listeners)) {
    if (listeners.has(listener)) listener(next)
  }
}

/** Told on every change from then on; the returned function stops it. */
export function onFocusState(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Told only when a sleep begins or ends; the returned function stops it. */
export function onSleepChange(listener: (asleep: boolean) => void): () => void {
  let asleep = isAsleep()
  return onFocusState(() => {
    if (isAsleep() === asleep) return
    asleep = !asleep
    listener(asleep)
  })
}

/** Runs `fn` every `ms` while awake. The returned function stops it for good. */
export function every(ms: number, fn: () => void): () => void {
  let timer: ReturnType<typeof setInterval> | null = null
  const arm = (): void => {
    timer = setInterval(fn, ms)
  }
  const disarm = (): void => {
    if (timer !== null) clearInterval(timer)
    timer = null
  }
  if (!isAsleep()) arm()
  const off = onSleepChange((now) => {
    if (now) return disarm()
    // Armed first, so a callback that throws still leaves its interval running.
    arm()
    fn()
  })
  return () => {
    off()
    disarm()
  }
}

/**
 * Runs `fn` on every frame while awake. The returned function stops it for
 * good. The first frame after waking follows a gap nobody waited through, so a
 * caller that measures frames listens with `onSleepChange` and starts afresh.
 */
export function eachFrame(fn: (timestamp: number) => void): () => void {
  let frame: number | null = null
  const tick = (timestamp: number): void => {
    frame = requestAnimationFrame(tick)
    fn(timestamp)
  }
  const arm = (): void => {
    frame = requestAnimationFrame(tick)
  }
  const disarm = (): void => {
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
  }
  if (!isAsleep()) arm()
  const off = onSleepChange((now) => (now ? disarm() : arm()))
  return () => {
    off()
    disarm()
  }
}

/**
 * Runs `fn` once, after `ms` of being awake: the time asleep does not count,
 * so what it ends (a notice's time on screen, say) is not used up behind
 * another app. The returned function cancels it.
 */
export function after(ms: number, fn: () => void): () => void {
  let left = ms
  let armedAt = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let off = (): void => {}
  const arm = (): void => {
    armedAt = Date.now()
    timer = setTimeout(() => {
      timer = null
      off()
      fn()
    }, left)
  }
  if (!isAsleep()) arm()
  off = onSleepChange((now) => {
    if (!now) return arm()
    if (timer === null) return
    clearTimeout(timer)
    timer = null
    left = Math.max(0, left - (Date.now() - armedAt))
  })
  return () => {
    off()
    if (timer !== null) clearTimeout(timer)
  }
}
