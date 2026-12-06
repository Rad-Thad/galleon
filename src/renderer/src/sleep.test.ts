import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, mock, test } from 'node:test'
import { after, eachFrame, every, isAsleep, onSleepChange, setAsleep, whenAwake } from './sleep.ts'

/**
 * The renderer's repeating work stops while another app has the screen and
 * starts again on its return (M3-03). What the device check counts is what
 * these loops do, so each is driven here through a sleep and a wake.
 */

/** A frame clock the test steps by hand, standing in for the browser's. */
function installFrames(): { step: (timestamp: number) => void; pending: () => number } {
  let next = 1
  const waiting = new Map<number, (timestamp: number) => void>()
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    writable: true,
    value: (callback: (timestamp: number) => void): number => {
      const id = next++
      waiting.set(id, callback)
      return id
    }
  })
  Object.defineProperty(globalThis, 'cancelAnimationFrame', {
    configurable: true,
    writable: true,
    value: (id: number): void => {
      waiting.delete(id)
    }
  })
  return {
    step: (timestamp) => {
      const due = [...waiting.values()]
      waiting.clear()
      for (const callback of due) callback(timestamp)
    },
    pending: () => waiting.size
  }
}

beforeEach(() => {
  setAsleep(false)
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] })
})

afterEach(() => {
  setAsleep(false)
  mock.timers.reset()
})

describe('sleep state', () => {
  test('tells listeners each change once, and not a repeat of the same state', () => {
    const heard: boolean[] = []
    const off = onSleepChange((asleep) => heard.push(asleep))
    setAsleep(true)
    setAsleep(true)
    setAsleep(false)
    off()
    setAsleep(true)
    assert.deepEqual(heard, [true, false])
    assert.equal(isAsleep(), true)
  })
})

describe('every', () => {
  test('runs on its period while awake, not at all while asleep, and once at once on waking', () => {
    let runs = 0
    const stop = every(100, () => runs++)
    mock.timers.tick(300)
    assert.equal(runs, 3)

    setAsleep(true)
    mock.timers.tick(1000)
    assert.equal(runs, 3, 'no run while asleep')

    setAsleep(false)
    assert.equal(runs, 4, 'what it shows is current on waking')
    mock.timers.tick(100)
    assert.equal(runs, 5)

    stop()
    mock.timers.tick(1000)
    setAsleep(true)
    setAsleep(false)
    assert.equal(runs, 5, 'stopped for good')
  })

  test('started while asleep, it waits for the wake', () => {
    setAsleep(true)
    let runs = 0
    const stop = every(100, () => runs++)
    mock.timers.tick(500)
    assert.equal(runs, 0)
    setAsleep(false)
    mock.timers.tick(100)
    assert.equal(runs, 2)
    stop()
  })
})

describe('eachFrame', () => {
  test('asks for no frame while asleep, and asks again on waking', () => {
    const frames = installFrames()
    const seen: number[] = []
    const stop = eachFrame((timestamp) => seen.push(timestamp))
    frames.step(16)
    frames.step(32)
    assert.deepEqual(seen, [16, 32])

    setAsleep(true)
    assert.equal(frames.pending(), 0, 'no frame callback while asleep')
    frames.step(48)
    assert.deepEqual(seen, [16, 32])

    setAsleep(false)
    frames.step(5000)
    assert.deepEqual(seen, [16, 32, 5000])

    stop()
    assert.equal(frames.pending(), 0)
    setAsleep(true)
    setAsleep(false)
    assert.equal(frames.pending(), 0, 'stopped for good')
  })

  test('a callback that stops its own loop leaves no frame behind', () => {
    const frames = installFrames()
    let stop = (): void => {}
    stop = eachFrame(() => stop())
    frames.step(16)
    assert.equal(frames.pending(), 0)
  })
})

describe('whenAwake', () => {
  test('runs at once while awake', () => {
    let runs = 0
    whenAwake(() => runs++)
    assert.equal(runs, 1)
  })

  test('waits for the wake while asleep, runs once, and can be cancelled', () => {
    setAsleep(true)
    let runs = 0
    whenAwake(() => runs++)
    const cancel = whenAwake(() => runs++)
    cancel()
    assert.equal(runs, 0)
    setAsleep(false)
    setAsleep(true)
    setAsleep(false)
    assert.equal(runs, 1)
  })
})

describe('a loop started by a wake', () => {
  test('is not told about the wake that started it', () => {
    setAsleep(true)
    let runs = 0
    let stop = (): void => {}
    const off = onSleepChange((asleep) => {
      if (!asleep) stop = every(100, () => runs++)
    })
    setAsleep(false)
    assert.equal(runs, 0, 'started awake, so it waits its period')
    mock.timers.tick(100)
    assert.equal(runs, 1, 'one interval, not two')
    off()
    stop()
  })
})

describe('a loop stopped during a wake', () => {
  test('by an earlier listener stays stopped', () => {
    const frames = installFrames()
    setAsleep(true)
    let runs = 0
    let stopInterval = (): void => {}
    let stopFrames = (): void => {}
    const off = onSleepChange((asleep) => {
      if (asleep) return
      stopInterval()
      stopFrames()
    })
    stopInterval = every(100, () => runs++)
    stopFrames = eachFrame(() => runs++)
    setAsleep(false)
    mock.timers.tick(1000)
    frames.step(16)
    assert.equal(runs, 0)
    assert.equal(frames.pending(), 0)
    off()
  })
})

describe('an interval whose callback throws on waking', () => {
  test('is still running afterwards', () => {
    setAsleep(true)
    let runs = 0
    const stop = every(100, () => {
      runs++
      if (runs === 1) throw new Error('first run')
    })
    assert.throws(() => setAsleep(false), /first run/)
    mock.timers.tick(100)
    assert.equal(runs, 2)
    stop()
  })
})

describe('after', () => {
  test('runs once after its time awake, and the time asleep does not count', () => {
    let runs = 0
    after(500, () => runs++)
    mock.timers.tick(300)
    setAsleep(true)
    mock.timers.tick(10_000)
    assert.equal(runs, 0, 'not while asleep')
    setAsleep(false)
    mock.timers.tick(199)
    assert.equal(runs, 0, 'only the time left once awake')
    mock.timers.tick(1)
    assert.equal(runs, 1)
    setAsleep(true)
    setAsleep(false)
    mock.timers.tick(1000)
    assert.equal(runs, 1, 'once only')
  })

  test('started while asleep, it starts counting on the wake', () => {
    setAsleep(true)
    let runs = 0
    after(100, () => runs++)
    mock.timers.tick(1000)
    assert.equal(runs, 0)
    setAsleep(false)
    mock.timers.tick(100)
    assert.equal(runs, 1)
  })

  test('cancelled, it never runs, asleep or awake', () => {
    let runs = 0
    const cancel = after(100, () => runs++)
    setAsleep(true)
    cancel()
    setAsleep(false)
    mock.timers.tick(1000)
    assert.equal(runs, 0)
  })
})
