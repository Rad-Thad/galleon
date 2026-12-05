import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import { TICKS_PER_SECOND } from './jellyfin/library.ts'
import { LIVE_FPS, LiveMuxer } from './selftestlive.ts'

/**
 * The Watch checks' Jellyfin: a server in Galleon's own process, on loopback
 * only, that serves one clip and takes the playback reports Galleon sends.
 *
 * The clip is made here, frame by frame, rather than shipped: raw YUV4MPEG2
 * video that every mpv build reads without a codec, with no sound to unmute
 * and no licence beyond the repository's own. Each stream request is held to
 * the token in its `Authorization` header, as Jellyfin holds it, so a check
 * that passes has shown the token reaching mpv the way Galleon sends it.
 *
 * It is also a tuner: one channel whose stream never ends and is sent as it
 * is made, in real time (see `selftestlive.ts`).
 */

/** The item the fake knows; any id Galleon accepts from the renderer would do. */
export const FAKE_ITEM_ID = 'galleonselftestclip'

/** The live channel the fake's tuner carries. */
export const FAKE_CHANNEL_ID = 'galleonselftestlive'

/**
 * How much of the live stream goes out at once when it is asked for, as a
 * tuner's buffer gives a player; after it, frames go out as they fall due.
 */
export const LIVE_HEAD_START_FRAMES = 2 * LIVE_FPS
/** How often the live stream sends the frames that have fallen due. */
const LIVE_TICK_MS = 20

/** Small, since mpv scales it to the screen and every byte crosses loopback. */
export const CLIP_WIDTH = 160
export const CLIP_HEIGHT = 120
export const CLIP_FPS = 10
/** Longer than any check plays it, so a pass is never the clip ending on its own. */
export const CLIP_SECONDS = 120

const HEADER = `YUV4MPEG2 W${CLIP_WIDTH} H${CLIP_HEIGHT} F${CLIP_FPS}:1 Ip A1:1 C420jpeg\n`
const FRAME_MARK = 'FRAME\n'
const LUMA = CLIP_WIDTH * CLIP_HEIGHT
const FRAME_BYTES = FRAME_MARK.length + LUMA + LUMA / 2
const FRAMES = CLIP_SECONDS * CLIP_FPS

/** The clip's length in bytes, as `Content-Length` says it. */
export const CLIP_BYTES = HEADER.length + FRAMES * FRAME_BYTES

/**
 * Frame `n`: a band that moves across a grey field, so a screenshot or a
 * look at the screen tells a playing clip from a frozen one.
 */
export function clipFrame(n: number): Buffer {
  const frame = Buffer.alloc(FRAME_BYTES, 128)
  frame.write(FRAME_MARK, 0, 'latin1')
  const band = Math.floor((n * 4) % CLIP_WIDTH)
  for (let y = 0; y < CLIP_HEIGHT; y++) {
    const row = FRAME_MARK.length + y * CLIP_WIDTH
    frame.fill(16, row, row + CLIP_WIDTH)
    frame.fill(235, row + band, row + Math.min(CLIP_WIDTH, band + 16))
  }
  return frame
}

function* clip(): Generator<Buffer> {
  yield Buffer.from(HEADER, 'latin1')
  for (let n = 0; n < FRAMES; n++) yield clipFrame(n)
}

/** One playback report as the fake took it. */
export interface TakenReport {
  route: 'start' | 'progress' | 'stop'
  itemId: string | null
  positionSeconds: number | null
  failed: boolean | null
}

/** What the fake saw, as counts and positions only; nothing here is a secret. */
export interface FakeJellyfinLog {
  /** Stream requests that carried the token in their `Authorization` header. */
  streams: number
  /** Live stream requests that carried the token; also counted in `streams`. */
  liveStreams: number
  /** Requests refused for a missing or wrong token. */
  refused: number
  /** Requests whose address carried the token, which Galleon must never send. */
  tokenInUrl: number
  reports: TakenReport[]
}

export interface FakeJellyfin {
  /** `http://127.0.0.1:<port>`, with no trailing slash. */
  readonly server: string
  /** Made fresh for each fake; it lives only in this process. */
  readonly token: string
  readonly seen: FakeJellyfinLog
  close(): Promise<void>
}

const ROUTES: Record<string, TakenReport['route']> = {
  '/Sessions/Playing': 'start',
  '/Sessions/Playing/Progress': 'progress',
  '/Sessions/Playing/Stopped': 'stop'
}

/** Reports are a few hundred bytes; anything past this is not one. */
const REPORT_LIMIT = 64 * 1024

export async function startFakeJellyfin(): Promise<FakeJellyfin> {
  const token = randomBytes(16).toString('hex')
  const seen: FakeJellyfinLog = {
    streams: 0,
    liveStreams: 0,
    refused: 0,
    tokenInUrl: 0,
    reports: []
  }
  const http = createServer((request, response) => {
    void answer(request, response, token, seen).catch(() => {
      if (!response.headersSent) response.writeHead(500)
      response.end()
    })
  })
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject)
    http.listen(0, '127.0.0.1', () => resolve())
  })
  const { port } = http.address() as AddressInfo
  return {
    server: `http://127.0.0.1:${port}`,
    token,
    seen,
    close: () =>
      new Promise<void>((resolve) => {
        http.closeAllConnections()
        http.close(() => resolve())
      })
  }
}

async function answer(
  request: IncomingMessage,
  response: ServerResponse,
  token: string,
  seen: FakeJellyfinLog
): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1')
  if (url.search.includes(token)) seen.tokenInUrl++
  if (!(request.headers.authorization ?? '').includes(`Token="${token}"`)) {
    seen.refused++
    response.writeHead(401).end()
    return
  }
  const route = ROUTES[url.pathname]
  if (route && request.method === 'POST') {
    seen.reports.push(takeReport(route, await body(request)))
    response.writeHead(204).end()
    return
  }
  const stream = `/Videos/${FAKE_ITEM_ID}/stream`
  if (url.pathname === stream && (request.method === 'GET' || request.method === 'HEAD')) {
    seen.streams++
    response.writeHead(200, {
      'Content-Type': 'video/x-yuv4mpeg',
      'Content-Length': String(CLIP_BYTES)
    })
    if (request.method === 'HEAD') {
      response.end()
      return
    }
    const source = Readable.from(clip())
    response.on('close', () => source.destroy())
    source.pipe(response)
    return
  }
  if (url.pathname === `/Videos/${FAKE_CHANNEL_ID}/stream` && request.method === 'GET') {
    seen.streams++
    seen.liveStreams++
    response.writeHead(200, { 'Content-Type': 'video/mp2t' })
    sendLive(response)
    return
  }
  response.writeHead(404).end()
}

/**
 * The live stream, with no length and no end: the head start at once, then
 * each frame once it is due by the clock, so a player that keeps up with it
 * never waits and one that falls behind is seen to.
 */
export function sendLive(response: Pick<ServerResponse, 'write' | 'on'>, now = Date.now): void {
  const muxer = new LiveMuxer()
  const began = now()
  let sent = 0
  const send = (): void => {
    const due = LIVE_HEAD_START_FRAMES + Math.floor(((now() - began) * LIVE_FPS) / 1000)
    const frames: Buffer[] = []
    for (; sent < due; sent++) frames.push(muxer.frame(sent))
    if (frames.length > 0) response.write(Buffer.concat(frames))
  }
  send()
  const timer = setInterval(send, LIVE_TICK_MS)
  response.on('close', () => clearInterval(timer))
}

async function body(request: IncomingMessage): Promise<unknown> {
  let text = ''
  for await (const chunk of request) {
    text += String(chunk)
    if (text.length > REPORT_LIMIT) return null
  }
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function takeReport(route: TakenReport['route'], raw: unknown): TakenReport {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  return {
    route,
    itemId: typeof r.ItemId === 'string' ? r.ItemId : null,
    positionSeconds:
      typeof r.PositionTicks === 'number' ? r.PositionTicks / TICKS_PER_SECOND : null,
    failed: typeof r.Failed === 'boolean' ? r.Failed : null
  }
}
