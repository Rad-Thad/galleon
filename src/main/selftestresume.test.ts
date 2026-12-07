import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import type { DownloadItem, PendingDownload, RommRom } from '@shared/types'
import { WAKE_RETRY_MS } from './connection.ts'
import type { CheckResult, Safety } from './selftest.ts'
import type { Leg, Send } from './selftestfaults.ts'
import {
  DROPS,
  MARK,
  OUTAGE_ASKS,
  RESUME_CHECK,
  RESUME_FAILED,
  judgeAsks,
  judgeLegs,
  loggedBackOff,
  resumeScenario,
  type ResumeDeps
} from './selftestresume.ts'

/**
 * `network.resume` on the device: the large game through the real queue,
 * two of its legs cut and a sleep into no server, each taken up from what
 * was on the disk. The fakes stand in for the queue, the server, the wake
 * detector's connection and the clock, so the scenario's seconds run at once;
 * the faults themselves are the real ones (`selftestfaults.ts`).
 */

const MB = 1024 * 1024
const BASE = 'http://romm.test'
const ROM_ID = 9
const ETAG = '"game-9"'

const BIG: RommRom = {
  id: ROM_ID,
  fs_name: 'game.iso',
  fs_size_bytes: 600 * MB,
  platform_slug: 'ps2',
  files: [{ id: 90 }]
} as unknown as RommRom

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'galleon-resume-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function leg(over: Partial<Leg>): Leg {
  return {
    range: null,
    ifRange: null,
    partBytes: 0,
    status: 200,
    validator: ETAG,
    dropped: false,
    ...over
  }
}

test('judgeLegs: each later leg carries on from the disk, past the one before, naming the file', () => {
  const first = leg({ dropped: true })
  const good = [
    first,
    leg({ range: 'bytes=10-', ifRange: ETAG, partBytes: 10, status: 206 }),
    leg({ range: 'bytes=25-', ifRange: ETAG, partBytes: 25, status: 206 })
  ]
  assert.equal(judgeLegs(good), null)
  assert.equal(judgeLegs([leg({ range: 'bytes=0-' })]), RESUME_FAILED.range)
  // Asked for from somewhere other than what was on the disk.
  assert.equal(
    judgeLegs([first, leg({ range: 'bytes=12-', ifRange: ETAG, partBytes: 10, status: 206 })]),
    RESUME_FAILED.range
  )
  // Going backwards, or nowhere.
  assert.equal(
    judgeLegs([good[0], good[1], leg({ range: 'bytes=10-', ifRange: ETAG, partBytes: 10 })]),
    RESUME_FAILED.range
  )
  // Answered whole: the range was not honoured.
  assert.equal(
    judgeLegs([first, leg({ range: 'bytes=10-', ifRange: ETAG, partBytes: 10, status: 200 })]),
    RESUME_FAILED.range
  )
  assert.equal(
    judgeLegs([first, leg({ range: 'bytes=10-', ifRange: null, partBytes: 10, status: 206 })]),
    RESUME_FAILED.ifRange
  )
})

test('judgeAsks: the asks while the server was gone kept their waits; those after are not judged', () => {
  const kept = [
    { at: 0, sent: false },
    { at: WAKE_RETRY_MS[0], sent: false },
    { at: WAKE_RETRY_MS[0] + 300, sent: true },
    { at: WAKE_RETRY_MS[0] + 310, sent: true }
  ]
  assert.equal(judgeAsks(kept), null)
  assert.equal(judgeAsks(kept.slice(0, 1)), RESUME_FAILED.noBackOff)
  assert.equal(
    judgeAsks([
      { at: 0, sent: false },
      { at: 10, sent: false }
    ]),
    RESUME_FAILED.storm
  )
  assert.equal(
    judgeAsks([
      { at: 0, sent: false },
      { at: WAKE_RETRY_MS[0], sent: false },
      { at: WAKE_RETRY_MS[0] * 2, sent: false }
    ]),
    RESUME_FAILED.storm
  )
})

test('loggedBackOff: only the lines after the mark, the wake and each wait', () => {
  const text = [
    'INFO server no server since waking; asking again {"attempt":0,"waitMs":9}',
    `INFO selftest ${MARK} {"romId":9}`,
    'INFO power woke from a sleep {"asleepMs":60000,"by":"clocks"}',
    'INFO server no server since waking; asking again {"attempt":0,"waitMs":1000}',
    'INFO server no server since waking; asking again {"attempt":1,"waitMs":2000}'
  ].join('\n')
  assert.deepEqual(loggedBackOff(text), { woke: true, waits: [1000, 2000] })
  assert.deepEqual(loggedBackOff('nothing here'), { woke: false, waits: [] })
})

interface World {
  /** Whether the server names the file it sends. */
  etag: boolean
  /** The waits the connection keeps after a wake; a storm keeps none. */
  waits: readonly number[]
  /** Whether the queue stops for the sleep. */
  stopsForSleep: boolean
  /** Whether `resumeAfterOutage` takes a stalled row up. */
  resumes: boolean
  /** Whether a break is taken up again at all. */
  retries: boolean
  /** Whether cancelling takes the `.part` away. */
  removesPart: boolean
  /** Whether a leg after the wake is refused, which leaves the row paused. */
  refusedAfterWake: boolean
  /** Whether the game is already on the device, and whether ranges work. */
  installed: boolean
  ranged: boolean
  /** The games listed. */
  games: RommRom[]
}

function world(over: Partial<World> = {}): World {
  return {
    etag: true,
    waits: WAKE_RETRY_MS,
    stopsForSleep: true,
    resumes: true,
    retries: true,
    removesPart: true,
    refusedAfterWake: false,
    installed: false,
    ranged: true,
    games: [BIG],
    ...over
  }
}

/** Run the scenario against the fakes; what came back, and what was left. */
async function run(w: World): Promise<{ check: CheckResult; safety: Safety; lines: string[] }> {
  // Virtual time, moved on by every wait; each wait still gives up the
  // thread for a real moment, so the files the faults read have answered
  // long before the scenario's virtual deadlines come round.
  let now = 0
  const clock = {
    now: () => now,
    sleep: async (ms: number) => {
      now += ms
      await new Promise((done) => setTimeout(done, 1))
    }
  }
  const lines: string[] = []
  let installed: Send | null = null
  const target = join(dir, 'game.iso')
  const part = `${target}.part`
  const items: DownloadItem[] = []
  const pending: PendingDownload[] = []
  let controller: AbortController | null = null
  let sleeping = false
  let woken = false
  let running: Promise<void> = Promise.resolve()

  /** The server: the game's bytes from a range, in pieces, for as long as they are read. */
  const server: Send = async (url, init) => {
    const path = new URL(url).pathname
    if (!path.includes('/content/')) return new Response('{}')
    const range = /^bytes=(\d+)-$/.exec(new Headers(init?.headers).get('range') ?? '')
    const from = range ? Number(range[1]) : 0
    const body = new ReadableStream<Uint8Array>({
      pull: (stream) => stream.enqueue(new Uint8Array(256 * 1024))
    })
    if (woken && w.refusedAfterWake) return new Response('busy', { status: 503 })
    return new Response(body, {
      status: from > 0 ? 206 : 200,
      headers: w.etag ? { ETag: ETAG } : {}
    })
  }
  const send = (path: string, init?: RequestInit): Promise<Response> => {
    if (!installed) throw new Error('nothing installed')
    return installed(`${BASE}${path}`, init)
  }
  const item = (): DownloadItem => items[0]

  /** One transfer as `fetchToFile` makes it: legs until done, stopped or out of attempts. */
  const transfer = async (): Promise<void> => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      controller = new AbortController()
      const have = existsSync(part) ? statSync(part).size : 0
      try {
        const res = await send(`/api/roms/${ROM_ID}/content/game.iso`, {
          signal: controller.signal,
          headers:
            have > 0 ? { Range: `bytes=${have}-`, ...(w.etag ? { 'If-Range': ETAG } : {}) } : {}
        })
        if (!res.ok) {
          item().state = 'paused'
          return
        }
        const reader = res.body!.getReader()
        for (;;) {
          if (controller.signal.aborted) {
            await reader.cancel()
            throw new Error('aborted')
          }
          const { value } = await reader.read()
          appendFileSync(part, value!)
          item().receivedBytes = statSync(part).size
          await clock.sleep(10)
        }
      } catch (cause) {
        if (item().state === 'cancelled') return
        if (sleeping || (cause as Error).message === 'fetch failed' || !w.retries) {
          item().state = w.retries ? 'stalled' : 'error'
          return
        }
      }
    }
  }

  const downloads: ResumeDeps['downloads'] = {
    items,
    enqueue: async (game) => {
      items.push({ romId: game.id, state: 'downloading', receivedBytes: 0 } as DownloadItem)
      pending.push({ romId: game.id, targetPath: target, files: [] } as unknown as PendingDownload)
      running = transfer()
      return item()
    },
    cancel: async () => {
      item().state = 'cancelled'
      controller?.abort()
      await running
      if (w.removesPart) rmSync(part, { force: true })
    },
    whenIdle: () => running,
    resumeAfterOutage: async () => {
      if (!w.resumes || item().state !== 'stalled') return 0
      item().state = 'downloading'
      running = transfer()
      return 1
    }
  }

  /** The connection's asks after a wake, as `ConnectionWatch.afterWake` makes them. */
  const afterWake = async (): Promise<void> => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await send('/api/heartbeat')
        return
      } catch {
        const waitMs = w.waits[attempt]
        if (waitMs === undefined) return
        lines.push(`no server since waking; asking again {"attempt":${attempt},"waitMs":${waitMs}}`)
        await clock.sleep(waitMs)
      }
    }
  }
  const wake: ResumeDeps['wake'] = {
    signalled: (going) => {
      sleeping = going
      if (going && w.stopsForSleep) controller?.abort()
    },
    clockJumped: () => {
      sleeping = false
      woken = true
      lines.push('woke from a sleep {"by":"clocks"}')
      void afterWake()
    }
  }

  const safety = { romsDownloadedBytes: 0, romsLeft: 0 } as Safety
  const scenario = resumeScenario({
    client: {
      platforms: async () => [{ id: 1, slug: 'ps2' }] as never,
      roms: async ({ offset = 0 }) => ({
        items: offset === 0 ? w.games : [],
        total: null,
        limit: 250,
        offset
      }),
      supportsRange: async () => w.ranged,
      sendThrough: (faults) => {
        installed = faults
      }
    },
    downloads,
    library: { uninstall: async () => undefined },
    store: { getInstalled: () => (w.installed ? {} : undefined), pending },
    wake,
    logText: async () => [MARK, ...lines].join('\n'),
    send: server,
    clock
  })
  const check = (await scenario({
    safety,
    signal: new AbortController().signal
  } as never)) as CheckResult
  assert.equal(installed, null, 'the faults are taken away whatever happened')
  return { check, safety, lines }
}

test('passes: two legs cut and a sleep into no server, each taken up from the disk', async () => {
  const { check, safety } = await run(world())
  assert.equal(check.id, RESUME_CHECK)
  assert.equal(check.result, 'pass', JSON.stringify(check))
  assert.equal(check.metrics.legs, DROPS + 2)
  assert.equal(check.metrics.ifRangeSent, DROPS + 1)
  assert.equal(check.metrics.loggedWaitsMs, WAKE_RETRY_MS.slice(0, OUTAGE_ASKS).join(' '))
  assert.ok(safety.romsDownloadedBytes > 0)
  assert.equal(safety.romsLeft, 0)
})

test('a server that names no file skips: there is nothing to send as If-Range', async () => {
  const { check, safety } = await run(world({ etag: false }))
  assert.equal(check.result, 'skip')
  assert.equal(check.reason, RESUME_FAILED.noValidator)
  assert.equal(safety.romsLeft, 0)
})

test('a connection that asks again without waiting is a retry storm', async () => {
  const { check } = await run(world({ waits: [0, 0, 0, 0] }))
  assert.equal(check.result, 'fail')
  assert.equal(check.reason, RESUME_FAILED.storm)
})

test('a queue that does not stop for the sleep fails, at the cap if not before', async () => {
  const { check, safety } = await run(world({ stopsForSleep: false }))
  assert.equal(check.result, 'fail')
  assert.equal(check.reason, RESUME_FAILED.cap)
  assert.equal(check.metrics.capped, 1)
  assert.equal(safety.romsLeft, 0)
})

test('a stalled row nothing takes up again fails', async () => {
  const { check } = await run(world({ resumes: false }))
  assert.equal(check.reason, RESUME_FAILED.notResumedAfterWake)
})

test('a break that is not taken up fails as the row it leaves', async () => {
  const { check } = await run(world({ retries: false }))
  assert.equal(check.result, 'fail')
  assert.equal(check.reason, 'download-error')
})

test('a leg refused after the wake fails, and the paused row it leaves is still called off', async () => {
  const { check, safety } = await run(world({ refusedAfterWake: true }))
  assert.equal(check.result, 'fail')
  assert.equal(check.reason, RESUME_FAILED.notResumedAfterWake)
  assert.equal(safety.romsLeft, 0)
})

test('a part left behind is counted against the run', async () => {
  const { safety } = await run(world({ removesPart: false }))
  assert.equal(safety.romsLeft, 1)
})

test('skips: no large game, one already here, one that cannot be resumed', async () => {
  assert.equal((await run(world({ games: [] }))).check.reason, RESUME_FAILED.noGame)
  assert.equal((await run(world({ installed: true }))).check.reason, RESUME_FAILED.installed)
  assert.equal((await run(world({ ranged: false }))).check.reason, RESUME_FAILED.notResumable)
})
