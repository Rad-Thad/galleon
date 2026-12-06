/**
 * The network faults `network.resume` puts between the client and the server.
 *
 * Installed on the client by the self-test alone (`RommClient.sendThrough`),
 * and only for the scenario's own run. Every fault is one the real network
 * gives: a reply whose body stops part-way, as a dropped connection leaves it,
 * and requests that cannot be sent at all, as after a wake into no Wi-Fi.
 * Neither changes what is asked of the server, so the guard sees the same
 * reads it would see without them.
 */

import { validatorOf } from './romm/transfer.ts'

/** The `fetch` the client sends through. */
export type Send = (url: string, init?: RequestInit) => Promise<Response>

/** One leg of the transfer: a request for the game's bytes that carried them. */
export interface Leg {
  /** The `Range` asked for, or null for the first leg. */
  range: string | null
  /** The `If-Range` sent with it, or null. */
  ifRange: string | null
  /** What the `.part` held as the leg was asked for, read by `partBytes`. */
  partBytes: number
  /** The status it was answered with, or null when it could not be sent. */
  status: number | null
  /** The validator the answer carried, as `validatorOf` reads it, or null. */
  validator: string | null
  /** Whether this run cut its body short. */
  dropped: boolean
}

export interface FaultPlan {
  /** The game whose bytes are cut. */
  romId: number
  /** Its files' ids, which a transfer file by file is addressed by. */
  fileIds: readonly number[]
  /** How many legs are cut short, the first ones. */
  drops: number
  /** How far into its own body each of those is cut. */
  dropAfterBytes: number
  /** What the `.part` files hold now; read as each leg is asked for. */
  partBytes: () => Promise<number>
  /** The clock asks are stamped with. */
  now: () => number
}

/** The error a dropped connection surfaces as, which the transfer reads as a break. */
const DROPPED = 'terminated'
/** And one that could not be sent. */
const NO_ROUTE = 'fetch failed'

/**
 * How long after the last ask that finds no server the network comes back:
 * past the rest of that ask's requests, and well short of the next ask's
 * wait (`WAKE_RETRY_MS`).
 */
export const BACK_AFTER_MS = 250

/**
 * Whether `path` asks for the game's bytes: the whole game under its own id,
 * or one of its files under the file's (`RommClient.fileContentPath`).
 */
export function isContentOf(path: string, romId: number, fileIds: readonly number[]): boolean {
  if (path.startsWith(`/api/roms/${romId}/content/`)) return true
  return fileIds.some((id) => path.startsWith(`/api/roms/${id}/files/content/`))
}

/**
 * A request for a range with an end: `supportsRange`'s probe, which asks
 * whether the file can be resumed and carries no bytes worth cutting.
 */
function isProbe(range: string | null): boolean {
  return range !== null && /^bytes=\d+-\d+$/.test(range)
}

function header(init: RequestInit | undefined, name: string): string | null {
  return new Headers(init?.headers).get(name)
}

export class TransferFaults {
  /** Every leg of the game's transfer, in the order asked. */
  readonly legs: Leg[] = []
  /** When each heartbeat was asked, by `now`, and whether it went out. */
  readonly heartbeats: { at: number; sent: boolean }[] = []
  /** Bytes of the game this run let through, every leg together. */
  passedBytes = 0
  private offline = false
  /** Asks that find no server before it is back. See `goOffline`. */
  private offlineFor = 0
  /** When the network is back, once the last of those asks has gone. */
  private backAt: number | null = null
  /**
   * The one file whose legs are cut and recorded: the first asked for. A game
   * fetched file by file starts each later file afresh, which is no resume.
   */
  private path: string | null = null

  constructor(private readonly plan: FaultPlan) {}

  /**
   * From now on nothing can be sent, until `asks` heartbeats have found no
   * server and `BACK_AFTER_MS` more has passed: a wake into a network that is
   * not back yet. The rest of the last ask's requests go out with its
   * heartbeat, so they find no server either, and the next ask finds one.
   */
  goOffline(asks: number): void {
    this.offline = asks > 0
    this.offlineFor = asks
    this.backAt = null
  }

  get isOffline(): boolean {
    if (this.offline && this.backAt !== null && this.plan.now() >= this.backAt) {
      this.offline = false
    }
    return this.offline
  }

  /** The `fetch` to send through, around `real`. */
  around(real: Send): Send {
    return async (url, init) => {
      const path = new URL(url).pathname
      const heartbeat = path === '/api/heartbeat'
      const offline = this.isOffline
      if (heartbeat) this.heartbeats.push({ at: this.plan.now(), sent: !offline })
      if (offline) {
        if (heartbeat && --this.offlineFor === 0) this.backAt = this.plan.now() + BACK_AFTER_MS
        throw new TypeError(NO_ROUTE)
      }
      const range = header(init, 'range')
      if (!isContentOf(path, this.plan.romId, this.plan.fileIds) || isProbe(range)) {
        return real(url, init)
      }
      this.path ??= path
      if (path !== this.path) return real(url, init)

      const leg: Leg = {
        range,
        ifRange: header(init, 'if-range'),
        partBytes: await this.plan.partBytes(),
        status: null,
        validator: null,
        dropped: false
      }
      this.legs.push(leg)
      const res = await real(url, init)
      leg.status = res.status
      leg.validator = validatorOf(res.headers)
      if (!res.ok || !res.body) return res
      const cut = this.legs.length <= this.plan.drops ? this.plan.dropAfterBytes : null
      return new Response(this.counted(res.body, leg, cut), {
        status: res.status,
        statusText: res.statusText,
        headers: res.headers
      })
    }
  }

  /**
   * The body, counted as it is read, and cut after `cut` bytes where given.
   * Pulled rather than piped, so a chunk reaches the reader before the break
   * after it: an error raised with chunks still queued would take them too.
   */
  private counted(
    body: ReadableStream<Uint8Array>,
    leg: Leg,
    cut: number | null
  ): ReadableStream<Uint8Array> {
    const reader = body.getReader()
    let passed = 0
    return new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        if (cut !== null && passed >= cut) {
          leg.dropped = true
          await reader.cancel().catch(() => undefined)
          controller.error(new TypeError(DROPPED))
          return
        }
        const { done, value } = await reader.read()
        if (done) {
          controller.close()
          return
        }
        const piece = cut !== null ? value.subarray(0, cut - passed) : value
        passed += piece.length
        this.passedBytes += piece.length
        controller.enqueue(piece)
      },
      cancel: (reason) => reader.cancel(reason)
    })
  }
}
