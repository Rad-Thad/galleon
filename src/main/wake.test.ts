import assert from 'node:assert/strict'
import { afterEach, describe, mock, test } from 'node:test'
import { log } from './log.ts'
import { WAKE_GAP_MS, WAKE_TICK_MS, WakeDetector } from './wake.ts'

afterEach(() => {
  mock.restoreAll()
  mock.timers.reset()
})

/** Two clocks the test moves: `run` moves both, `sleep` only the wall clock. */
function clocks(): {
  wall: () => number
  mono: () => number
  run: (ms: number) => void
  sleep: (ms: number) => void
} {
  const at = { wall: 1_700_000_000_000, mono: 0 }
  return {
    wall: () => at.wall,
    mono: () => at.mono,
    run: (ms) => {
      at.wall += ms
      at.mono += ms
    },
    sleep: (ms) => {
      at.wall += ms
    }
  }
}

describe('the wake detector', () => {
  test('reports a sleep when the wall clock ran ahead of the monotonic one', () => {
    const c = clocks()
    const wakes: (number | null)[] = []
    const detector = new WakeDetector((ms) => wakes.push(ms), { clocks: c })
    c.run(WAKE_TICK_MS)
    detector.check()
    assert.deepEqual(wakes, [])
    c.run(WAKE_TICK_MS)
    c.sleep(60_000)
    detector.check()
    assert.deepEqual(wakes, [60_000])
    // The same sleep once.
    c.run(WAKE_TICK_MS)
    detector.check()
    assert.deepEqual(wakes, [60_000])
  })

  test("a jump of the wall clock is met as a sleep, once, with the clocks' own reading", () => {
    const c = clocks()
    const wakes: (number | null)[] = []
    const detector = new WakeDetector((ms) => wakes.push(ms), { clocks: c })
    c.run(WAKE_TICK_MS)
    detector.clockJumped(60_000)
    assert.deepEqual(wakes, [60_000])
    c.run(WAKE_TICK_MS)
    detector.check()
    assert.deepEqual(wakes, [60_000])
    // Short of a sleep, as a late tick is.
    detector.clockJumped(WAKE_GAP_MS - 1)
    assert.deepEqual(wakes, [60_000])
  })

  test('takes neither a late tick nor a wall clock set back for a sleep', () => {
    const c = clocks()
    const wakes: (number | null)[] = []
    const detector = new WakeDetector((ms) => wakes.push(ms), { clocks: c })
    c.run(WAKE_TICK_MS * 3)
    c.sleep(WAKE_GAP_MS - 1)
    detector.check()
    c.sleep(-3_600_000)
    detector.check()
    assert.deepEqual(wakes, [])
  })

  test("logind's word comes first, and the clocks do not report the same sleep again", () => {
    const c = clocks()
    const wakes: (number | null)[] = []
    const lines: unknown[][] = []
    mock.method(log, 'info', (...args: unknown[]) => lines.push(args))
    const detector = new WakeDetector((ms) => wakes.push(ms), { clocks: c })
    detector.signalled(true)
    c.sleep(120_000)
    detector.signalled(false)
    assert.deepEqual(wakes, [null])
    c.run(WAKE_TICK_MS)
    detector.check()
    assert.deepEqual(wakes, [null])
    assert.deepEqual(
      lines.map((line) => [line[1], (line[2] as { by: string }).by]),
      [
        ['going to sleep', 'logind'],
        ['woke from a sleep', 'logind']
      ]
    )
  })

  test('looks on its own timer until stopped, also from inside a wake', () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const c = clocks()
    const wakes: (number | null)[] = []
    const detector = new WakeDetector(
      (ms) => {
        wakes.push(ms)
        detector.stop()
      },
      { clocks: c }
    )
    // Started afresh: a gap from before the start is not a sleep it saw.
    c.sleep(60_000)
    detector.start()
    c.run(WAKE_TICK_MS)
    mock.timers.tick(WAKE_TICK_MS)
    assert.deepEqual(wakes, [])
    c.sleep(60_000)
    c.run(WAKE_TICK_MS)
    mock.timers.tick(WAKE_TICK_MS)
    assert.deepEqual(wakes, [60_000])
    c.sleep(60_000)
    c.run(WAKE_TICK_MS)
    mock.timers.tick(WAKE_TICK_MS * 2)
    assert.deepEqual(wakes, [60_000], 'stopped by the wake it reported')
  })
})

/** A stand-in for Electron's `powerMonitor`, which a test fires by hand. */
function signals(): {
  on: (event: 'suspend' | 'resume', listener: () => void) => void
  removeListener: (event: 'suspend' | 'resume', listener: () => void) => void
  fire: (event: 'suspend' | 'resume') => void
  count: () => number
} {
  const listeners = new Map<string, Set<() => void>>()
  return {
    on: (event, listener) => {
      if (!listeners.has(event)) listeners.set(event, new Set())
      listeners.get(event)!.add(listener)
    },
    removeListener: (event, listener) => void listeners.get(event)?.delete(listener),
    fire: (event) => {
      for (const listener of listeners.get(event) ?? []) listener()
    },
    count: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0)
  }
}

describe("the wake detector and logind's signals", () => {
  test('hears suspend and resume once started, and nothing once stopped', () => {
    const c = clocks()
    const s = signals()
    const wakes: (number | null)[] = []
    const lines: unknown[][] = []
    mock.method(log, 'info', (...args: unknown[]) => lines.push(args))
    const detector = new WakeDetector((ms) => wakes.push(ms), { clocks: c })
    s.fire('resume')
    assert.deepEqual(wakes, [], 'not listening before the start')
    detector.start(s)
    s.fire('suspend')
    c.sleep(90_000)
    s.fire('resume')
    assert.deepEqual(wakes, [null])
    assert.deepEqual(
      lines.map((line) => line[1]),
      ['going to sleep', 'woke from a sleep']
    )
    detector.stop()
    assert.equal(s.count(), 0)
    s.fire('resume')
    assert.deepEqual(wakes, [null])
  })

  test('a wake the clocks just reported is not reported again by logind', () => {
    const c = clocks()
    const s = signals()
    const wakes: (number | null)[] = []
    const detector = new WakeDetector((ms) => wakes.push(ms), { clocks: c })
    detector.start(s)
    s.fire('suspend')
    c.sleep(90_000)
    c.run(WAKE_TICK_MS)
    // The tick due during the sleep fires before logind's word arrives.
    detector.check()
    s.fire('resume')
    assert.deepEqual(wakes, [90_000])
    // A later sleep that only logind hears is still reported.
    c.run(WAKE_TICK_MS)
    s.fire('suspend')
    s.fire('resume')
    assert.deepEqual(wakes, [90_000, null])
    detector.stop()
  })

  test('a sleep logind hears soon after a wake the clocks reported is a sleep of its own', () => {
    const c = clocks()
    const s = signals()
    const wakes: (number | null)[] = []
    const detector = new WakeDetector((ms) => wakes.push(ms), { clocks: c })
    detector.start(s)
    c.sleep(90_000)
    c.run(WAKE_TICK_MS)
    detector.check()
    // Put to sleep again a moment after waking: the monotonic clock stops,
    // so less than a tick has passed on it when logind says it woke.
    c.run(1_000)
    s.fire('suspend')
    c.sleep(3_600_000)
    s.fire('resume')
    assert.deepEqual(wakes, [90_000, null])
    detector.stop()
  })

  test("logind's suspend is passed on while the sleep waits, and only it", () => {
    const c = clocks()
    const s = signals()
    const order: string[] = []
    const detector = new WakeDetector(() => order.push('wake'), {
      clocks: c,
      onSleep: () => order.push('sleep')
    })
    detector.start(s)
    // The clocks notice a sleep only after it, with nothing left to stop.
    c.run(WAKE_TICK_MS)
    c.sleep(60_000)
    detector.check()
    assert.deepEqual(order, ['wake'])
    s.fire('suspend')
    assert.deepEqual(order, ['wake', 'sleep'], 'told before the listener returns')
    c.sleep(60_000)
    s.fire('resume')
    assert.deepEqual(order, ['wake', 'sleep', 'wake'])
    detector.stop()
  })

  test('starting twice listens once', () => {
    const s = signals()
    const detector = new WakeDetector(() => {}, { clocks: clocks() })
    detector.start(s)
    detector.start(s)
    assert.equal(s.count(), 2)
    detector.stop()
  })
})
