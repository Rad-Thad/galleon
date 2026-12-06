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
