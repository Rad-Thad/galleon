import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { TICKS_PER_SECOND } from './jellyfin/library.ts'
import {
  CLIP_BYTES,
  CLIP_HEIGHT,
  CLIP_WIDTH,
  clipFrame,
  FAKE_CHANNEL_ID,
  FAKE_ITEM_ID,
  LIVE_HEAD_START_FRAMES,
  sendLive,
  startFakeJellyfin
} from './selftestfakejellyfin.ts'
import { LIVE_FPS, LiveMuxer } from './selftestlive.ts'

const auth = (token: string): Record<string, string> => ({
  Authorization: `MediaBrowser Client="Galleon", Token="${token}"`
})

describe('the Watch checks’ fake Jellyfin', () => {
  test('serves the clip only to a request with its token in the Authorization header', async () => {
    const fake = await startFakeJellyfin()
    try {
      assert.match(fake.server, /^http:\/\/127\.0\.0\.1:\d+$/)
      const stream = `${fake.server}/Videos/${FAKE_ITEM_ID}/stream?static=true`
      assert.equal((await fetch(stream)).status, 401)
      assert.equal((await fetch(stream, { headers: auth('wrong') })).status, 401)

      const head = await fetch(stream, { method: 'HEAD', headers: auth(fake.token) })
      assert.equal(head.status, 200)
      assert.equal(head.headers.get('content-length'), String(CLIP_BYTES))

      const got = await fetch(stream, { headers: auth(fake.token) })
      const body = Buffer.from(await got.arrayBuffer())
      assert.equal(body.length, CLIP_BYTES)
      assert.ok(body.subarray(0, 40).toString('latin1').startsWith(`YUV4MPEG2 W${CLIP_WIDTH} `))
      assert.deepEqual(fake.seen, {
        streams: 2,
        liveStreams: 0,
        refused: 2,
        tokenInUrl: 0,
        reports: []
      })
    } finally {
      await fake.close()
    }
  })

  test('serves the live channel only with its token, as a transport stream with no length', async () => {
    const fake = await startFakeJellyfin()
    try {
      const stream = `${fake.server}/Videos/${FAKE_CHANNEL_ID}/stream?static=true`
      assert.equal((await fetch(stream)).status, 401)
      const got = await fetch(stream, { headers: auth(fake.token) })
      assert.equal(got.status, 200)
      assert.equal(got.headers.get('content-type'), 'video/mp2t')
      assert.equal(got.headers.get('content-length'), null)
      const first = await got.body!.getReader().read()
      const bytes = Buffer.from(first.value!)
      assert.equal(bytes[0], 0x47)
      await got.body?.cancel().catch(() => {})
      assert.equal(fake.seen.streams, 1)
      assert.equal(fake.seen.liveStreams, 1)
      assert.equal(fake.seen.refused, 1)
    } finally {
      await fake.close()
    }
  })

  test('the live stream sends its head start at once, then each frame as it falls due, until closed', async () => {
    let t = 1000
    const writes: Buffer[] = []
    let closed: (() => void) | null = null
    sendLive(
      {
        write: (chunk: Buffer) => (writes.push(chunk), true),
        on: (_event: string, listener: () => void) => ((closed = listener), undefined as never)
      } as never,
      () => t
    )
    const oneFrame = new LiveMuxer().frame(0).length
    assert.equal(writes.length, 1)
    assert.ok(writes[0].length >= LIVE_HEAD_START_FRAMES * oneFrame)
    t += 1000
    await new Promise((r) => setTimeout(r, 60))
    const after = writes.slice(1).reduce((n, w) => n + w.length, 0)
    // One second's frames, each with its tables; frames differ only a little in size.
    assert.ok(after >= LIVE_FPS * oneFrame * 0.9, `${after}`)
    assert.ok(after <= LIVE_FPS * oneFrame * 1.1, `${after}`)
    closed!()
    const count = writes.length
    t += 1000
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(writes.length, count, 'nothing is sent once the request is closed')
  })

  test('another item is not found', async () => {
    const fake = await startFakeJellyfin()
    try {
      const other = await fetch(`${fake.server}/Videos/other/stream`, { headers: auth(fake.token) })
      assert.equal(other.status, 404)
      assert.equal(fake.seen.streams, 0)
    } finally {
      await fake.close()
    }
  })

  test('a token in the address is counted, since Galleon must never send one there', async () => {
    const fake = await startFakeJellyfin()
    try {
      await fetch(`${fake.server}/Videos/${FAKE_ITEM_ID}/stream?api_key=${fake.token}`)
      assert.equal(fake.seen.tokenInUrl, 1)
      assert.equal(fake.seen.refused, 1)
    } finally {
      await fake.close()
    }
  })

  test('takes the start, progress and stop reports, with their positions', async () => {
    const fake = await startFakeJellyfin()
    try {
      const post = (route: string, body: unknown): Promise<Response> =>
        fetch(`${fake.server}${route}`, {
          method: 'POST',
          headers: { ...auth(fake.token), 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        })
      const ticks = 3 * TICKS_PER_SECOND
      assert.equal((await post('/Sessions/Playing', { ItemId: 'a', PositionTicks: 0 })).status, 204)
      await post('/Sessions/Playing/Progress', { ItemId: 'a', PositionTicks: ticks })
      await post('/Sessions/Playing/Stopped', { ItemId: 'a', PositionTicks: ticks, Failed: false })
      await post('/Sessions/Playing/Stopped', 'not json')
      assert.deepEqual(fake.seen.reports, [
        { route: 'start', itemId: 'a', positionSeconds: 0, failed: null },
        { route: 'progress', itemId: 'a', positionSeconds: 3, failed: null },
        { route: 'stop', itemId: 'a', positionSeconds: 3, failed: false },
        { route: 'stop', itemId: null, positionSeconds: null, failed: null }
      ])
    } finally {
      await fake.close()
    }
  })

  test('closing ends a stream still being read', async () => {
    const fake = await startFakeJellyfin()
    const got = await fetch(`${fake.server}/Videos/${FAKE_ITEM_ID}/stream`, {
      headers: auth(fake.token)
    })
    const reader = got.body!.getReader()
    await reader.read()
    await fake.close()
    await assert.rejects(async () => {
      for (;;) if ((await reader.read()).done) throw new Error('the whole clip arrived')
    })
  })

  test('each frame is whole, and the band moves from one to the next', () => {
    const first = clipFrame(0)
    const next = clipFrame(1)
    assert.equal(first.length, 6 + CLIP_WIDTH * CLIP_HEIGHT * 1.5)
    assert.equal(first.subarray(0, 6).toString('latin1'), 'FRAME\n')
    assert.notDeepEqual(first, next)
  })
})
