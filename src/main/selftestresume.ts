import { stat } from 'node:fs/promises'
import type { DownloadItem, PendingDownload, RommRom } from '@shared/types'
import { isStopped } from '@shared/types'
import { WAKE_RETRY_MS } from './connection.ts'
import { log } from './log.ts'
import type { CheckResult, Scenario } from './selftest.ts'
import { TransferFaults, type Leg, type Send } from './selftestfaults.ts'
import { partPaths, smallestLargeGame, type ProgressDeps } from './selftestprogress.ts'

/**
 * `network.resume`: a download survives a network that drops it and a sleep
 * that wakes into no server (M3-04).
 *
 * The large game `download.progress` measures is fetched through the real
 * queue, with the run's own faults between the client and the server
 * (`selftestfaults.ts`): its first legs are cut part-way, as a dropped
 * connection cuts them, and each must be taken up again with `Range` from
 * what reached the disk and `If-Range` naming the file the first leg began.
 * Then a sleep: the queue is told one is coming, as logind tells it, and the
 * wake is a jump of the wall clock past the monotonic one, which the wake
 * detector meets as it meets a real one. The server cannot be reached for the
 * first asks after it, so the connection's capped back-off is what brings it
 * back, each wait logged, and the transfer goes on from the same place.
 *
 * Never fetched whole: the run calls the transfer off once the leg after the
 * wake has carried `RESUMED_BYTES`, and at `CAP_BYTES` whatever happened.
 */

export const RESUME_CHECK = 'network.resume'

/** How many legs are cut short, and how far into each. */
export const DROPS = 2
export const DROP_BYTES = 2 * 1024 * 1024

/** What a leg that was taken up again must carry before the next step. */
export const RESUMED_BYTES = 1024 * 1024

/** The most one run may fetch, every leg together. */
export const CAP_BYTES = 32 * 1024 * 1024

/** How far the wall clock jumps for the sleep: well past `WAKE_GAP_MS`. */
export const SLEEP_MS = 60_000

/**
 * The asks after the wake that find no server. Fewer than `WAKE_RETRY_MS`
 * holds waits, so the back-off brings the server back rather than handing
 * over to the usual probe.
 */
export const OUTAGE_ASKS = 2

/** How long the first byte may take: RomM may build a zip first. */
export const FIRST_BYTE_MS = 60_000

/** How long each later step is waited for. */
export const STEP_MS = 30_000

/** How often the queue and the faults are looked at. */
export const LOOK_MS = 100

/**
 * How much sooner than its wait an ask after the wake may come: a timer is
 * never early, so this is only the clocks' rounding.
 */
export const EARLY_MS = 50

/** Why the check failed or skipped. Codes, not prose: they are read by the agent. */
export const RESUME_FAILED = {
  listing: 'listing-failed',
  noGame: 'no-title-over-500mb',
  installed: 'already-installed',
  notResumable: 'not-resumable',
  aborted: 'aborted-by-user',
  noFirstByte: 'no-first-byte',
  noValidator: 'no-validator',
  notDropped: 'not-dropped',
  notResumed: 'not-resumed',
  notStopped: 'not-stopped-for-sleep',
  serverNotBack: 'server-not-back',
  notResumedAfterWake: 'not-resumed-after-wake',
  range: 'range-off',
  ifRange: 'if-range-off',
  noBackOff: 'back-off-not-logged',
  storm: 'retry-storm',
  noWake: 'wake-not-noticed',
  cap: 'cap-reached'
} as const

/** The line the log is read from, so only this run's lines are judged. */
export const MARK = 'network.resume: the sleep starts'

export interface ResumeDeps {
  client: ProgressDeps['client'] & {
    supportsRange(rom: RommRom): Promise<boolean>
    sendThrough(send: Send | null): void
  }
  downloads: ProgressDeps['downloads'] & { resumeAfterOutage(): Promise<number> }
  library: ProgressDeps['library']
  store: ProgressDeps['store']
  /** The app's wake detector. See `WakeDetector`. */
  wake: { signalled(sleeping: boolean): void; clockJumped(ms: number): void }
  /** The log as written so far. */
  logText(): Promise<string>
  /** What the faults send through once they let a request go. */
  send?: Send
  /** The clock and the wait, given so a test can run the scenario's seconds at once. */
  clock?: { now(): number; sleep(ms: number): Promise<void> }
}

const realClock = {
  now: () => performance.now(),
  sleep: (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
}

/** What the `.part` files hold now, every one together. */
async function partBytesOf(record: PendingDownload | undefined): Promise<number> {
  let bytes = 0
  for (const path of record ? partPaths(record) : []) {
    bytes += (await stat(path).catch(() => null))?.size ?? 0
  }
  return bytes
}

/**
 * Whether every leg after the first carried on from what was on the disk,
 * past the leg before it, naming the file the first began. Null when they
 * did, else why not.
 */
export function judgeLegs(legs: readonly Leg[]): string | null {
  const first = legs[0]
  for (const [index, leg] of legs.entries()) {
    if (index === 0) {
      if (leg.range !== null) return RESUME_FAILED.range
      continue
    }
    const before = legs[index - 1]
    if (leg.partBytes <= before.partBytes || leg.range !== `bytes=${leg.partBytes}-`) {
      return RESUME_FAILED.range
    }
    if (leg.status !== 206) return RESUME_FAILED.range
    if (leg.ifRange !== first.validator) return RESUME_FAILED.ifRange
  }
  return null
}

/**
 * Whether the asks while the network was down kept the connection's back-off:
 * `OUTAGE_ASKS` of them, none sooner after the one before than its wait in
 * `WAKE_RETRY_MS`. Asks once it is back are the connection's ordinary ones,
 * which any request that gets through may prompt, and are not judged. Null
 * when they kept it, else why not.
 */
export function judgeAsks(asks: readonly { at: number; sent: boolean }[]): string | null {
  const outage = asks.filter((ask) => !ask.sent)
  if (outage.length < OUTAGE_ASKS) return RESUME_FAILED.noBackOff
  if (outage.length > OUTAGE_ASKS) return RESUME_FAILED.storm
  for (let index = 1; index < outage.length; index += 1) {
    const wait = WAKE_RETRY_MS[index - 1]
    if (outage[index].at - outage[index - 1].at < wait - EARLY_MS) return RESUME_FAILED.storm
  }
  return null
}

/**
 * The waits the log gave after `MARK`, one per ask that found no server, and
 * whether it says the wake was noticed. See `ConnectionWatch.afterWake`.
 */
export function loggedBackOff(text: string): { woke: boolean; waits: number[] } {
  const at = text.lastIndexOf(MARK)
  const lines = (at < 0 ? '' : text.slice(at)).split('\n')
  return {
    woke: lines.some((line) => line.includes('woke from a sleep')),
    waits: lines
      .filter((line) => line.includes('no server since waking; asking again'))
      .map((line) => Number(/"waitMs":(\d+)/.exec(line)?.[1] ?? NaN))
  }
}

export function resumeScenario(deps: ResumeDeps): Scenario {
  const clock = deps.clock ?? realClock
  return async ({ safety, signal }) => {
    const metrics: CheckResult['metrics'] = {}
    const result = (outcome: CheckResult['result'], reason: string | null): CheckResult => ({
      id: RESUME_CHECK,
      result: outcome,
      metrics,
      thresholds: {
        drops: DROPS,
        dropBytes: DROP_BYTES,
        maxBytes: CAP_BYTES,
        outageAsks: OUTAGE_ASKS,
        firstRetryMs: WAKE_RETRY_MS[0]
      },
      reason,
      evidence: []
    })

    let rom: RommRom | null
    try {
      rom = await smallestLargeGame(deps.client)
    } catch (cause) {
      log.info('selftest', 'listing the games for network.resume failed', { cause })
      return result('error', RESUME_FAILED.listing)
    }
    if (rom === null) return result('skip', RESUME_FAILED.noGame)
    metrics.platform = rom.platform_slug
    metrics.bytes = rom.fs_size_bytes
    // A game already here is not one this run may take away afterwards.
    if (deps.store.getInstalled(rom.id)) return result('skip', RESUME_FAILED.installed)
    if (signal.aborted) return result('skip', RESUME_FAILED.aborted)
    if (!(await deps.client.supportsRange(rom))) return result('skip', RESUME_FAILED.notResumable)

    const id = rom.id
    let record: PendingDownload | undefined
    const item = (): DownloadItem | undefined => {
      record ??= deps.store.pending.find((entry) => entry.romId === id)
      return deps.downloads.items.find((one) => one.romId === id)
    }
    const faults = new TransferFaults({
      romId: id,
      fileIds: rom.files.map((file) => file.id),
      drops: DROPS,
      dropAfterBytes: DROP_BYTES,
      partBytes: () => {
        item()
        return partBytesOf(record)
      },
      now: () => clock.now()
    })
    const send: Send = deps.send ?? ((url, init) => fetch(url, init))
    deps.client.sendThrough(faults.around(send))

    type Verdict = [CheckResult['result'], string | null]
    let capped = false
    /**
     * Look every `LOOK_MS` until `done` holds or `ms` has passed: null once
     * it holds, else the verdict that stopped the wait.
     */
    const until = async (done: () => boolean, ms: number, why: string): Promise<Verdict | null> => {
      const end = clock.now() + ms
      for (;;) {
        if (signal.aborted) return ['skip', RESUME_FAILED.aborted]
        if (faults.passedBytes >= CAP_BYTES) {
          capped = true
          return ['fail', RESUME_FAILED.cap]
        }
        if (done()) return null
        const state = item()?.state
        if (state === 'error' || state === 'cancelled' || state === 'done') {
          return ['fail', `download-${state}`]
        }
        if (clock.now() >= end) return ['fail', why]
        await clock.sleep(LOOK_MS)
      }
    }
    const answered = (count: number) => (): boolean =>
      faults.legs.length >= count && faults.legs[count - 1].status !== null
    const carried = (): boolean => {
      const last = faults.legs.at(-1)
      return last !== undefined && (item()?.receivedBytes ?? 0) >= last.partBytes + RESUMED_BYTES
    }

    let slept = false
    let wokeAt: number | null = null
    const verdict = await (async (): Promise<Verdict> => {
      try {
        await deps.downloads.enqueue(rom)
        const first = await until(answered(1), FIRST_BYTE_MS, RESUME_FAILED.noFirstByte)
        if (first) return first
        // Without one there is nothing to send as `If-Range`: the server's to
        // say, not the transfer's.
        if (faults.legs[0].validator === null) return ['skip', RESUME_FAILED.noValidator]

        const resumed = await until(answered(DROPS + 1), STEP_MS, RESUME_FAILED.notResumed)
        if (resumed) return resumed
        if (!faults.legs.slice(0, DROPS).every((leg) => leg.dropped)) {
          return ['fail', RESUME_FAILED.notDropped]
        }
        const flowing = await until(carried, STEP_MS, RESUME_FAILED.notResumed)
        if (flowing) return flowing

        // The sleep: the queue is told first, as logind's delay lets it be,
        // and the network is gone by the time the machine wakes.
        log.info('selftest', MARK, { romId: id })
        slept = true
        deps.wake.signalled(true)
        const stopped = await until(
          () => item()?.state === 'stalled',
          STEP_MS,
          RESUME_FAILED.notStopped
        )
        if (stopped) return stopped
        faults.goOffline(OUTAGE_ASKS)
        wokeAt = clock.now()
        deps.wake.clockJumped(SLEEP_MS)
        const back = await until(
          () => !faults.isOffline,
          WAKE_RETRY_MS.slice(0, OUTAGE_ASKS).reduce((sum, ms) => sum + ms, 0) + STEP_MS,
          RESUME_FAILED.serverNotBack
        )
        if (back) return back
        // What the app's catch-up does on reconnecting, which the self-test
        // holds back since the rest of it sends (`RomMixApp.readOnly`).
        const legs = faults.legs.length
        if (item()?.state === 'stalled') await deps.downloads.resumeAfterOutage()
        const after = await until(answered(legs + 1), STEP_MS, RESUME_FAILED.notResumedAfterWake)
        if (after) return after
        const goingOn = await until(carried, STEP_MS, RESUME_FAILED.notResumedAfterWake)
        if (goingOn) return goingOn

        const legsOff = judgeLegs(faults.legs)
        if (legsOff) return ['fail', legsOff]
        const asks = faults.heartbeats.filter((ask) => ask.at >= (wokeAt ?? Infinity))
        const storm = judgeAsks(asks)
        if (storm) return ['fail', storm]
        const logged = loggedBackOff(await deps.logText().catch(() => ''))
        metrics.loggedWaitsMs = logged.waits.join(' ')
        if (!logged.woke) return ['fail', RESUME_FAILED.noWake]
        const expected = WAKE_RETRY_MS.slice(0, OUTAGE_ASKS)
        if (logged.waits.join(' ') !== expected.join(' ')) return ['fail', RESUME_FAILED.noBackOff]
        return ['pass', null]
      } catch (cause) {
        log.info('selftest', 'network.resume stopped', { cause })
        return ['error', (cause as Error).message]
      }
    })()

    // Whatever the outcome: the faults go, the queue moves again, and a run
    // leaves no game behind it, and no part of one.
    deps.client.sendThrough(null)
    // A sleep the run began and never woke from would hold the queue for good.
    if (slept && wokeAt === null) deps.wake.signalled(false)
    try {
      const state = item()?.state
      if (state === 'queued' || state === 'downloading' || (state && isStopped(state))) {
        await deps.downloads.cancel(id)
      }
      await deps.downloads.whenIdle()
      if (deps.store.getInstalled(id)) await deps.library.uninstall(id)
    } catch (cause) {
      log.info('selftest', 'removing the network.resume download failed', { cause })
    }
    metrics.legs = faults.legs.length
    metrics.ranges = faults.legs.map((leg) => leg.range ?? '-').join(' ')
    metrics.statuses = faults.legs.map((leg) => leg.status ?? '-').join(' ')
    metrics.ifRangeSent = faults.legs.filter((leg) => leg.ifRange !== null).length
    const asks = wokeAt === null ? [] : faults.heartbeats.filter((ask) => ask.at >= (wokeAt ?? 0))
    metrics.asksAfterWake = asks.length
    metrics.askGapsMs = asks
      .slice(1)
      .map((ask, index) => Math.round(ask.at - asks[index].at))
      .join(' ')
    metrics.receivedBytes = faults.passedBytes
    if (capped) metrics.capped = 1
    safety.romsDownloadedBytes += faults.passedBytes
    if ((record && (await partBytesOf(record)) > 0) || deps.store.getInstalled(id)) {
      safety.romsLeft += 1
    }
    return result(verdict[0], verdict[1])
  }
}
