import { log } from './log.ts'

/**
 * Notices that the machine slept, so what the network dropped meanwhile is
 * asked after at once rather than at the next poll (M3-04).
 *
 * Two signals. The monotonic clock stops while the machine sleeps and the
 * wall clock does not, so a tick that finds the wall clock run ahead of the
 * monotonic one by more than `WAKE_GAP_MS` comes after a sleep. That works
 * everywhere and needs nothing but a timer. Where logind can be heard, its
 * `PrepareForSleep` says so outright, and sooner: Electron's `powerMonitor`
 * relays it as `suspend` and `resume`, which `start` listens to and hands to
 * `signalled`. A wake heard from logind starts the clocks afresh, so the next
 * tick does not report the same sleep again, and one the clocks have just
 * reported is not reported again when logind's word arrives after them.
 *
 * A wall clock set forward by hand or by NTP reads as a sleep too. That costs
 * one early check of the server, which is harmless.
 */

/** How often the clocks are compared. */
export const WAKE_TICK_MS = 5_000

/**
 * The least gap between the clocks taken for a sleep: well above a tick that
 * is merely late on a busy machine.
 */
export const WAKE_GAP_MS = 15_000

export interface WakeClocks {
  /** The wall clock, which runs on through a sleep. */
  wall: () => number
  /** The monotonic clock, which stops for one. */
  mono: () => number
}

const SYSTEM_CLOCKS: WakeClocks = { wall: Date.now, mono: () => performance.now() }

/** The part of Electron's `powerMonitor` that carries logind's `PrepareForSleep`. */
export interface SleepSignals {
  on(event: 'suspend' | 'resume', listener: () => void): unknown
  removeListener(event: 'suspend' | 'resume', listener: () => void): unknown
}

export class WakeDetector {
  private timer: NodeJS.Timeout | null = null
  private running = false
  private last: { wall: number; mono: number }
  /** The monotonic time the clocks last reported a sleep. See `signalled`. */
  private clocksWokeAt: number | null = null
  private signals: SleepSignals | null = null
  private readonly onSuspend = (): void => this.signalled(true)
  private readonly onResume = (): void => this.signalled(false)
  private readonly clocks: WakeClocks
  /**
   * Told when logind says the machine is going to sleep, while the sleep
   * still waits on it. Only logind can say so beforehand; the clocks notice a
   * sleep after it.
   */
  private readonly onSleep: (() => void) | null
  private readonly tickMs: number

  constructor(
    private readonly onWake: (asleepMs: number | null) => void,
    deps: { clocks?: WakeClocks; tickMs?: number; onSleep?: () => void } = {}
  ) {
    this.onSleep = deps.onSleep ?? null
    this.clocks = deps.clocks ?? SYSTEM_CLOCKS
    this.tickMs = deps.tickMs ?? WAKE_TICK_MS
    this.last = this.now()
  }

  /**
   * Starts comparing the clocks, and listens to `signals` where given. Only
   * after the app is ready: Electron's `powerMonitor` cannot be used before.
   */
  start(signals?: SleepSignals): void {
    if (this.running) return
    this.running = true
    this.last = this.now()
    this.clocksWokeAt = null
    if (signals) {
      this.signals = signals
      signals.on('suspend', this.onSuspend)
      signals.on('resume', this.onResume)
    }
    this.arm()
  }

  stop(): void {
    this.running = false
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.signals?.removeListener('suspend', this.onSuspend)
    this.signals?.removeListener('resume', this.onResume)
    this.signals = null
  }

  /**
   * Compares the clocks since the last look, and reports a sleep when the
   * wall clock ran ahead. The timer calls it; so can a test.
   */
  check(): void {
    const now = this.now()
    const gap = now.wall - this.last.wall - (now.mono - this.last.mono)
    this.last = now
    if (gap < WAKE_GAP_MS) return
    this.clocksWokeAt = now.mono
    log.info('power', 'woke from a sleep', { asleepMs: Math.round(gap), by: 'clocks' })
    this.onWake(Math.round(gap))
  }

  /**
   * Reads the clocks as though the wall clock had run `ms` ahead of the
   * monotonic one since the last look: the self-test's sleep
   * (`network.resume`), met by the same comparison a real wake is.
   */
  clockJumped(ms: number): void {
    this.last = { wall: this.last.wall - ms, mono: this.last.mono }
    this.check()
  }

  /** logind's `PrepareForSleep`: true going to sleep, false on waking. */
  signalled(sleeping: boolean): void {
    if (sleeping) {
      // Whatever the clocks saw before this was another sleep.
      this.clocksWokeAt = null
      log.info('power', 'going to sleep', { by: 'logind' })
      this.onSleep?.()
      return
    }
    this.last = this.now()
    // A timer that was due during the sleep can fire before logind's word is
    // delivered, and the clocks then reported this same wake.
    if (this.clocksWokeAt !== null && this.last.mono - this.clocksWokeAt < this.tickMs) {
      log.info('power', 'logind confirms the wake the clocks saw', { by: 'logind' })
      return
    }
    log.info('power', 'woke from a sleep', { asleepMs: null, by: 'logind' })
    this.onWake(null)
  }

  private now(): { wall: number; mono: number } {
    return { wall: this.clocks.wall(), mono: this.clocks.mono() }
  }

  private arm(): void {
    this.timer = setTimeout(() => {
      this.timer = null
      this.check()
      // `onWake` may have stopped it.
      if (this.running) this.arm()
    }, this.tickMs)
    // Housekeeping: it must never be the reason a quit waits.
    this.timer.unref()
  }
}
