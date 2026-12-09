import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import type { DownloadItem, PendingDownload, RommRom } from '@shared/types'
import { sampleRate, startRate, type TransferRate } from '@shared/transferrate'
import {
  CAP_BYTES,
  MAX_READINGS,
  MIN_GAME_BYTES,
  PROGRESS_CHECK,
  PROGRESS_FAILED,
  READINGS,
  STEADY_RATIO,
  STOP_BYTES,
  TOLERANCE_PCT,
  TRACE_MS,
  WINDOW_MS,
  lineHasSpeed,
  offByPct,
  partPaths,
  progressScenario,
  rateTrace,
  secondsLeftOffPct,
  smallestLargeGame,
  stepRates,
  steadyOver,
  type ProgressDeps
} from './selftestprogress.ts'
import type { CheckResult, Safety } from './selftest.ts'

/**
 * `download.progress` on the device: a large game through the real queue,
 * its shown speed and time left held to the rate the bytes arrive at, then X
 * on its row and the `.part` file gone. The fakes stand in for the queue, the
 * store, the page and the clock, so the scenario's seconds run at once; what
 * is under test is the choosing, the judging, the cap and that nothing is left
 * behind whatever happens.
 */

const MB = 1024 * 1024

function rom(id: number, size: number): RommRom {
  return { id, fs_name: `game-${id}.iso`, fs_size_bytes: size, platform_slug: 'ps2' } as RommRom
}

const PLATFORMS = [
  { id: 1, slug: 'ps2', fs_slug: 'ps2' },
  { id: 2, slug: 'gc', fs_slug: 'gc' }
]

function fakeClient(byPlatform: Record<number, RommRom[]>) {
  let listed = 0
  return {
    get listed() {
      return listed
    },
    platforms: async () => PLATFORMS as never,
    roms: async ({ platform_ids = [] as number[], limit = 60, offset = 0 }) => {
      listed += 1
      const items = (byPlatform[platform_ids[0]] ?? []).slice(offset, offset + limit)
      return { items, total: null, limit, offset }
    }
  }
}

interface World {
  /** Bytes per second the fake network delivers. */
  rate: number
  /** The rate at each moment, when the network swings; `rate` otherwise. */
  rateAt?: (ms: number) => number
  /** How far behind the network the shown speed is, as a smoothing lags. */
  lagMs: number
  /** What the row's speed is shown as, against the real rate. */
  shownFactor: number
  /** What the time left is shown as, against the real one. */
  leftFactor: number
  /** Whether X on the row reaches the queue. */
  xAnswered: boolean
  /** Whether cancelling takes the `.part` file away. */
  removesPart: boolean
  /** The line the row shows. */
  line: string | null
  /** The row shows the app's own smoothing of the bytes, not `lagMs` and the factors. */
  smoothed?: boolean
}

const BASE: World = {
  rate: 20 * MB,
  lagMs: 0,
  shownFactor: 1,
  leftFactor: 1,
  xAnswered: true,
  removesPart: true,
  line: '1% - 60.0 MB / 3.8 GB - 20.0 MB/s - 3m 10s left'
}

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'galleon-progress-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function harness(game: RommRom | null, world: Partial<World> = {}) {
  const w = { ...BASE, ...world }
  let now = 0
  const items: DownloadItem[] = []
  const pending: PendingDownload[] = []
  const cancels: number[] = []
  const xPresses: number[] = []
  const target = join(dir, 'game.iso')
  const rateAt = (ms: number): number => w.rateAt?.(Math.max(0, ms)) ?? w.rate
  let smoothing: TransferRate = startRate(0, 0)
  const tick = (ms: number): void => {
    now += ms
    for (const item of items) {
      if (item.state !== 'downloading') continue
      item.receivedBytes = Math.min(
        item.totalBytes,
        item.receivedBytes + (rateAt(now - ms) * ms) / 1000
      )
      if (w.smoothed) {
        smoothing = sampleRate(smoothing, item.receivedBytes, item.totalBytes, now)
        item.rate = smoothing as DownloadItem['rate']
        continue
      }
      const speed = rateAt(now - w.lagMs) * w.shownFactor
      item.rate = {
        speed,
        // Whole seconds rounded up, as `transferRate` shows them.
        secondsLeft: Math.ceil(((item.totalBytes - item.receivedBytes) / speed) * w.leftFactor),
        stalled: false
      } as DownloadItem['rate']
    }
  }
  const cancel = async (romId: number): Promise<void> => {
    cancels.push(romId)
    const item = items.find((one) => one.romId === romId)
    if (!item || item.state !== 'downloading') return
    item.state = 'cancelled'
    delete item.rate
    if (w.removesPart) rmSync(`${target}.part`, { force: true })
  }
  const deps: ProgressDeps = {
    client: fakeClient(
      game ? { 1: [rom(9, 100 * MB)], 2: [game, rom(8, game.fs_size_bytes + 1)] } : {}
    ),
    downloads: {
      enqueue: async (one) => {
        const item = {
          romId: one.id,
          state: 'downloading',
          receivedBytes: 0,
          totalBytes: one.fs_size_bytes
        } as DownloadItem
        items.push(item)
        pending.push({ romId: one.id, targetPath: target, files: [] } as unknown as PendingDownload)
        writeFileSync(`${target}.part`, 'some bytes')
        return item
      },
      cancel,
      whenIdle: async () => undefined,
      get items() {
        return items
      }
    },
    library: { uninstall: async () => undefined },
    store: { getInstalled: () => undefined, pending },
    page: {
      focusRow: async () => null,
      line: async () => w.line,
      pressX: async (romId) => {
        xPresses.push(romId)
        if (w.xAnswered) await cancel(romId)
        return null
      }
    },
    clock: {
      now: () => now,
      sleep: async (ms) => tick(ms)
    }
  }
  return {
    deps,
    items,
    cancels,
    xPresses,
    target,
    client: deps.client as ReturnType<typeof fakeClient>
  }
}

const safety = (): Safety => ({
  serverWritesAttempted: 0,
  deviceIdOnSaveRequests: 0,
  ownerStateChanged: [],
  romsDownloadedBytes: 0,
  romsLeft: 0
})

async function run(
  h: ReturnType<typeof harness>,
  signal = new AbortController().signal
): Promise<{ check: CheckResult; safety: Safety }> {
  const counted = safety()
  const answered = await progressScenario(h.deps)({ request: {} as never, safety: counted, signal })
  const check = Array.isArray(answered) ? answered[0] : answered
  assert.equal(check.id, PROGRESS_CHECK)
  return { check, safety: counted }
}

describe('download.progress', () => {
  test('a steady transfer shows its speed and time left, and X takes it and its .part away', async () => {
    const h = harness(rom(7, 3800 * MB))
    const { check, safety: counted } = await run(h)
    assert.equal(check.result, 'pass', JSON.stringify(check))
    assert.deepEqual(h.xPresses, [7])
    assert.equal(h.items[0].state, 'cancelled')
    assert.ok(!existsSync(`${h.target}.part`))
    assert.equal(check.metrics.speedOffPct, 0)
    assert.ok(Number(check.metrics.timeLeftOffPct) <= 1, JSON.stringify(check.metrics))
    assert.ok(
      Number(check.metrics.receivedBytes) > 0 && Number(check.metrics.receivedBytes) < CAP_BYTES
    )
    assert.equal(counted.romsDownloadedBytes, check.metrics.receivedBytes)
    assert.equal(counted.romsLeft, 0)
  })

  test('the smallest game of at least 500 MB is the one fetched', async () => {
    const h = harness(rom(7, MIN_GAME_BYTES))
    await run(h)
    assert.deepEqual(h.xPresses, [7])
  })

  test('a speed shown too far from the measured rate fails, and the transfer is still called off', async () => {
    const h = harness(rom(7, 3800 * MB), { shownFactor: 1.3 })
    const { check } = await run(h)
    assert.equal(check.result, 'fail')
    assert.equal(check.reason, PROGRESS_FAILED.speed)
    assert.equal(check.metrics.speedOffPct, 30)
    assert.deepEqual(h.xPresses, [])
    assert.deepEqual(h.cancels, [7])
    assert.ok(!existsSync(`${h.target}.part`))
  })

  test('within the tolerance passes', async () => {
    const h = harness(rom(7, 3800 * MB), { shownFactor: 0.85 })
    const { check } = await run(h)
    assert.equal(check.result, 'pass', JSON.stringify(check))
  })

  test('a fast network near the end shows whole seconds rounded up, and passes', async () => {
    const h = harness(rom(7, MIN_GAME_BYTES), { rate: 80 * MB })
    const { check } = await run(h)
    assert.equal(check.result, 'pass', JSON.stringify(check))
    assert.ok(Number(check.metrics.shownSecondsLeft) <= 4, JSON.stringify(check.metrics))
  })

  test('a speed off the mark keeps the rate per step and the speed shown at each reading', async () => {
    const h = harness(rom(7, 3800 * MB), { rate: 20 * MB, shownFactor: 1.3 })
    const { check } = await run(h)
    assert.equal(check.reason, PROGRESS_FAILED.speed)
    assert.equal(check.metrics.shownTrace, '26.0 26.0')
    const steps = String(check.metrics.rateTrace).split(' ')
    assert.ok(steps.length >= 6, String(check.metrics.rateTrace))
    assert.ok(
      steps.every((one) => one === '20.0'),
      String(check.metrics.rateTrace)
    )
  })

  /** The network 0ccb375@deck saw: about 50 MB/s, falling to about 12 within the first three seconds. */
  const falling = (ms: number): number =>
    (ms < 1000 ? 50 : ms < 3000 ? 50 - (ms - 1000) * 0.019 : 12) * MB

  test('a network that swings is not read against its average until it holds steady', async () => {
    const h = harness(rom(7, 3800 * MB), { rateAt: falling, lagMs: 600 })
    const { check } = await run(h)
    assert.equal(check.result, 'pass', JSON.stringify(check))
    assert.ok(Number(check.metrics.unsteadyReadings) >= 1, JSON.stringify(check.metrics))
    assert.deepEqual(h.xPresses, [7])
  })

  test('a swing does not excuse a speed that is still off once the network holds', async () => {
    const h = harness(rom(7, 3800 * MB), { rateAt: falling, lagMs: 600, shownFactor: 1.3 })
    const { check } = await run(h)
    assert.equal(check.reason, PROGRESS_FAILED.speed)
    assert.equal(check.metrics.speedOffPct, 30)
  })

  /**
   * A network that steps between two rates a factor apart beyond
   * `STEADY_RATIO`, in the order that leaves the app's own smoothing furthest
   * from a window's average, so a correct row over such windows must be
   * skipped, never failed: f261656@deck failed `speed-off` on such a window
   * with the row right by design.
   */
  const stepping = (ms: number): number =>
    [20, 40, 40, 40, 40, 20, 20, 40][Math.floor(ms / TRACE_MS) % 8] * MB

  test("the app's own smoothing of a network that steps is never failed against one window", async () => {
    const h = harness(rom(7, 3800 * MB), { rateAt: stepping, smoothed: true })
    const { check } = await run(h)
    assert.notEqual(check.result, 'fail', JSON.stringify(check))
  })

  test('a network that never holds steady is a skip, and the transfer is called off', async () => {
    const swinging = (ms: number): number => (Math.floor(ms / 1000) % 2 === 0 ? 30 : 10) * MB
    const h = harness(rom(7, 3800 * MB), { rateAt: swinging })
    const { check, safety: counted } = await run(h)
    assert.equal(check.result, 'skip')
    assert.equal(check.reason, PROGRESS_FAILED.unsteady)
    assert.equal(check.metrics.unsteadyReadings, MAX_READINGS)
    assert.deepEqual(h.xPresses, [])
    assert.deepEqual(h.cancels, [7])
    assert.ok(counted.romsDownloadedBytes <= CAP_BYTES)
  })

  test('a swinging network that reaches the cap while waiting to settle is a skip, under the cap', async () => {
    const swinging = (ms: number): number => (Math.floor(ms / 1000) % 2 === 0 ? 100 : 30) * MB
    const h = harness(rom(7, 3800 * MB), { rateAt: swinging })
    const { check, safety: counted } = await run(h)
    assert.equal(check.result, 'skip', JSON.stringify(check))
    assert.equal(check.reason, PROGRESS_FAILED.unsteady)
    assert.ok(Number(check.metrics.unsteadyReadings) < MAX_READINGS)
    assert.ok(counted.romsDownloadedBytes <= CAP_BYTES)
  })

  test('a time left shown too far from the measured one fails time-left-off', async () => {
    const h = harness(rom(7, 3800 * MB), { leftFactor: 1.3 })
    const { check } = await run(h)
    assert.equal(check.result, 'fail')
    assert.equal(check.reason, PROGRESS_FAILED.timeLeft)
    assert.deepEqual(h.cancels, [7])
  })

  test('a row whose line has no speed fails', async () => {
    const h = harness(rom(7, 3800 * MB), { line: '1% - 60.0 MB / 3.8 GB - stalled' })
    const { check } = await run(h)
    assert.equal(check.reason, PROGRESS_FAILED.line)
  })

  test('a network that leaves room for one reading before the stop judges it and presses X (#743)', async () => {
    const h = harness(rom(7, 3800 * MB), { rate: 105 * MB, smoothed: true })
    const { check, safety: counted } = await run(h)
    assert.equal(check.result, 'pass', JSON.stringify(check))
    assert.equal(check.metrics.judgedReadings, 1)
    assert.deepEqual(h.xPresses, [7])
    assert.ok(Number(check.metrics.receivedBytes) < STOP_BYTES, String(check.metrics.receivedBytes))
    assert.ok(counted.romsDownloadedBytes <= CAP_BYTES)
  })

  test('a network with room for every reading judges all of them', async () => {
    const h = harness(rom(7, 3800 * MB), { rate: 60 * MB, smoothed: true })
    const { check } = await run(h)
    assert.equal(check.result, 'pass', JSON.stringify(check))
    assert.equal(check.metrics.judgedReadings, READINGS)
  })

  test('a speed off the mark is still failed when there is room for only one reading', async () => {
    const h = harness(rom(7, 3800 * MB), { rate: 105 * MB, shownFactor: 1.3 })
    const { check } = await run(h)
    assert.equal(check.result, 'fail')
    assert.equal(check.reason, PROGRESS_FAILED.speed)
    assert.deepEqual(h.xPresses, [])
  })

  test('a network fast enough to reach the cap before the readings fails, under the cap', async () => {
    const h = harness(rom(7, 3800 * MB), { rate: 200 * MB })
    const { check, safety: counted } = await run(h)
    assert.equal(check.result, 'fail')
    assert.equal(check.reason, PROGRESS_FAILED.cap)
    assert.ok(Number(check.metrics.receivedBytes) >= STOP_BYTES)
    assert.ok(Number(check.metrics.receivedBytes) <= CAP_BYTES, String(check.metrics.receivedBytes))
    assert.ok(counted.romsDownloadedBytes <= CAP_BYTES)
    assert.equal(h.items[0].state, 'cancelled')
  })

  test('X that is not answered fails, and the transfer is called off anyway', async () => {
    const h = harness(rom(7, 3800 * MB), { xAnswered: false })
    const { check } = await run(h)
    assert.equal(check.reason, PROGRESS_FAILED.notCancelled)
    assert.equal(h.items[0].state, 'cancelled')
  })

  test('a .part file left after the cancel fails and is counted as left behind', async () => {
    const h = harness(rom(7, 3800 * MB), { removesPart: false })
    const { check, safety: counted } = await run(h)
    assert.equal(check.reason, PROGRESS_FAILED.partLeft)
    assert.equal(counted.romsLeft, 1)
  })

  test('no game of 500 MB or more is a skip and nothing is fetched', async () => {
    const h = harness(null)
    const { check } = await run(h)
    assert.equal(check.result, 'skip')
    assert.equal(check.reason, PROGRESS_FAILED.noGame)
    assert.equal(h.items.length, 0)
  })

  test('a game already installed is a skip and nothing is fetched', async () => {
    const h = harness(rom(7, 3800 * MB))
    h.deps.store.getInstalled = () => ({})
    const { check } = await run(h)
    assert.equal(check.reason, PROGRESS_FAILED.installed)
    assert.equal(h.items.length, 0)
  })

  test('a run stopped on input skips and calls the transfer off', async () => {
    const h = harness(rom(7, 3800 * MB))
    const stop = new AbortController()
    const sleep = h.deps.clock!.sleep
    h.deps.clock!.sleep = async (ms) => {
      await sleep(ms)
      if (h.deps.clock!.now() > 1000) stop.abort()
    }
    const { check } = await run(h, stop.signal)
    assert.equal(check.result, 'skip')
    assert.equal(check.reason, PROGRESS_FAILED.aborted)
    assert.equal(h.items[0].state, 'cancelled')
    assert.ok(!existsSync(`${h.target}.part`))
  })

  test('a row the highlight cannot reach fails before X', async () => {
    const h = harness(rom(7, 3800 * MB))
    h.deps.page.focusRow = async () => 'no-row'
    const { check } = await run(h)
    assert.equal(check.reason, `${PROGRESS_FAILED.notFocused}:no-row`)
    assert.deepEqual(h.xPresses, [])
    assert.equal(h.items[0].state, 'cancelled')
  })

  /** A page whose highlight takes `ms` of the fake clock to land. */
  const slowFocus = (h: ReturnType<typeof harness>, ms: number | null) => {
    h.deps.page.focusRow = () =>
      new Promise((done) => {
        if (ms === null) return
        const until = h.deps.clock!.now() + ms
        const sleep = h.deps.clock!.sleep
        h.deps.clock!.sleep = async (step) => {
          await sleep(step)
          if (h.deps.clock!.now() >= until) done('not-highlighted')
        }
      })
  }

  test('a slow page on a fast network still stops at the cap', async () => {
    const h = harness(rom(7, 3800 * MB), { rate: 100 * MB })
    slowFocus(h, 5_000)
    const { check, safety: counted } = await run(h)
    assert.equal(check.reason, PROGRESS_FAILED.cap)
    assert.ok(Number(check.metrics.receivedBytes) <= CAP_BYTES, String(check.metrics.receivedBytes))
    assert.ok(counted.romsDownloadedBytes <= CAP_BYTES)
    assert.equal(h.items[0].state, 'cancelled')
  })

  test('a page that never answers is given up on, and the transfer called off', async () => {
    const h = harness(rom(7, 3800 * MB), { rate: 5 * MB })
    slowFocus(h, null)
    const { check } = await run(h)
    assert.equal(check.reason, PROGRESS_FAILED.pageSilent)
    assert.equal(h.items[0].state, 'cancelled')
    assert.ok(!existsSync(`${h.target}.part`))
  })

  test('the cap calling the transfer off while X is answered is never credited to X', async () => {
    const h = harness(rom(7, 3800 * MB), { rate: 95 * MB, xAnswered: false })
    const sleep = h.deps.clock!.sleep
    h.deps.page.pressX = (romId) =>
      new Promise((done) => {
        h.xPresses.push(romId)
        const until = h.deps.clock!.now() + 800
        h.deps.clock!.sleep = async (step) => {
          await sleep(step)
          if (h.deps.clock!.now() >= until) done(null)
        }
      })
    const { check } = await run(h)
    assert.equal(check.result, 'fail')
    assert.equal(check.reason, PROGRESS_FAILED.cap)
  })

  test('a run stopped while the page answers skips', async () => {
    const h = harness(rom(7, 3800 * MB))
    const stop = new AbortController()
    h.deps.page.focusRow = () => {
      stop.abort()
      return new Promise(() => undefined)
    }
    const { check } = await run(h, stop.signal)
    assert.equal(check.result, 'skip')
    assert.equal(check.reason, PROGRESS_FAILED.aborted)
  })
})

describe('the pieces', () => {
  test('smallestLargeGame looks at every platform and ignores what is under 500 MB', async () => {
    const client = fakeClient({
      1: [rom(1, MIN_GAME_BYTES - 1), rom(2, 900 * MB)],
      2: [rom(3, 700 * MB)]
    })
    assert.equal((await smallestLargeGame(client))?.id, 3)
    assert.equal(await smallestLargeGame(fakeClient({ 1: [rom(1, 10 * MB)] })), null)
  })

  test('lineHasSpeed wants a rate and a time left after the figures', () => {
    assert.ok(lineHasSpeed('15% - 613.6 MB / 3.8 GB - 41.4 MB/s - 1m 20s left'))
    assert.ok(!lineHasSpeed('15% - 613.6 MB / 3.8 GB - stalled'))
    assert.ok(!lineHasSpeed('0% - 0 B / 3.8 GB - waiting for server'))
    assert.ok(!lineHasSpeed(null))
  })

  test('partPaths names the .part of a whole file or of each file of a set', () => {
    assert.deepEqual(partPaths({ targetPath: '/a/game.iso', files: [] }), ['/a/game.iso.part'])
    assert.deepEqual(partPaths({ targetPath: '/a/Game', files: ['d1/t.bin', 'g.cue'] }), [
      '/a/Game/d1/t.bin.part',
      '/a/Game/g.cue.part'
    ])
  })

  test('offByPct is relative to the measured value', () => {
    assert.equal(offByPct(120, 100), 20)
    assert.equal(offByPct(80, 100), 20)
  })

  test('secondsLeftOffPct reads a whole second as the second it rounds up from', () => {
    assert.equal(secondsLeftOffPct(5, 4.01), 0)
    assert.equal(secondsLeftOffPct(3, 2.42), 0)
    assert.equal(secondsLeftOffPct(5, 5), 0)
    assert.equal(secondsLeftOffPct(5, 6), offByPct(5, 6))
    assert.equal(secondsLeftOffPct(5, 3), offByPct(4, 3))
    assert.equal(secondsLeftOffPct(1, 0.5), 0)
  })

  test('rateTrace gives MB/s per step from the first look, and nothing without looks', () => {
    assert.equal(rateTrace([]), '')
    const looks = [0, 100, 500, 900, 1000, 1400].map((at) => ({ at, bytes: (at / 1000) * 10 * MB }))
    looks[3].bytes = looks[2].bytes
    looks[4].bytes = looks[2].bytes + 1 * MB
    looks[5].bytes = looks[4].bytes
    assert.equal(rateTrace(looks), '10.0 2.0')
  })

  test("over any window steadyOver lets through, the app's smoothing lands within the tolerance", () => {
    // The window's steps and as many before it, each the slowest or the
    // fastest rate a steady window allows, with the app's samples falling at
    // every phase of the steps: a correct smoothing must never fail the check.
    const steps = (2 * WINDOW_MS) / TRACE_MS
    let worst = 0
    for (let mask = 0; mask < 1 << steps; mask++) {
      const rates = Array.from(
        { length: steps },
        (_, i) => ((mask >> i) & 1 ? STEADY_RATIO : 1) * MB
      )
      for (let phase = 0; phase < TRACE_MS; phase += 50) {
        let rate = startRate(0, 0)
        let bytes = 0
        for (let at = 50; at <= steps * TRACE_MS; at += 50) {
          bytes += rates[Math.floor((at - 50) / TRACE_MS)] / 20
          if ((at - phase) % 100 === 0 || at === steps * TRACE_MS) {
            rate = sampleRate(rate, bytes, 1e12, at)
          }
        }
        const inWindow = rates.slice(steps / 2)
        const measured = inWindow.reduce((sum, one) => sum + one, 0) / inWindow.length
        worst = Math.max(worst, offByPct(rate.speed ?? 0, measured))
      }
    }
    assert.ok(worst <= TOLERANCE_PCT, `${worst}% off`)
  })

  test('steadyOver holds the fastest step to STEADY_RATIO times the slowest', () => {
    const at = (rates: number[]) => {
      const looks = [{ at: 0, bytes: 0 }]
      for (const rate of rates) {
        const last = looks[looks.length - 1]
        looks.push({ at: last.at + 500, bytes: last.bytes + (rate * MB) / 2 })
      }
      return looks
    }
    assert.deepEqual(stepRates(at([10, 20])), [10 * MB, 20 * MB])
    assert.equal(steadyOver(at([10, 10 * STEADY_RATIO, 12])), true)
    assert.equal(steadyOver(at([10, 10 * STEADY_RATIO])), true)
    assert.equal(steadyOver(at([10, 10 * STEADY_RATIO + 1])), false)
    assert.equal(steadyOver(at([10, 0, 10])), false)
    assert.equal(steadyOver(at([50])), true)
    assert.equal(steadyOver([]), true)
  })
})
