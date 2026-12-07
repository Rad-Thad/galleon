import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BACK_AFTER_MS, TransferFaults, isContentOf, type Send } from './selftestfaults.ts'

const BASE = 'http://romm.test'
const ROM = 7

function bytes(count: number): Uint8Array {
  return new Uint8Array(count).fill(1)
}

/** A server that answers the game's bytes in pieces of `piece`, honouring a range. */
function server(size: number, piece: number, headers: Record<string, string> = {}): Send {
  return (url, init) => {
    const range = /^bytes=(\d+)-$/.exec(new Headers(init?.headers).get('range') ?? '')
    const from = range ? Number(range[1]) : 0
    if (!new URL(url).pathname.includes('/content/')) return Promise.resolve(new Response('{}'))
    let at = from
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (at >= size) return controller.close()
        const next = Math.min(piece, size - at)
        at += next
        controller.enqueue(bytes(next))
      }
    })
    return Promise.resolve(
      new Response(body, { status: from > 0 ? 206 : 200, headers: { ETag: '"one"', ...headers } })
    )
  }
}

async function drain(res: Response): Promise<{ bytes: number; error: string | null }> {
  const reader = res.body!.getReader()
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return { bytes: total, error: null }
      total += value.length
    }
  } catch (cause) {
    return { bytes: total, error: (cause as Error).message }
  }
}

function faults(now = { at: 0 }, part = { bytes: 0 }): TransferFaults {
  return new TransferFaults({
    romId: ROM,
    fileIds: [],
    drops: 2,
    dropAfterBytes: 10,
    partBytes: () => Promise.resolve(part.bytes),
    now: () => now.at
  })
}

test("isContentOf: the game's own bytes, by its path or a file's, and nothing else", () => {
  assert.equal(isContentOf(`/api/roms/${ROM}/content/game.iso`, ROM, []), true)
  assert.equal(isContentOf(`/api/roms/70/files/content/disc1.bin`, ROM, [70, 71]), true)
  assert.equal(isContentOf(`/api/roms/${ROM}/files/content/disc1.bin`, ROM, [70]), false)
  assert.equal(isContentOf(`/api/roms/${ROM}`, ROM, []), false)
  assert.equal(isContentOf(`/api/roms/${ROM + 1}/content/game.iso`, ROM, []), false)
})

test('the first legs are cut after their bytes, with every byte before the cut delivered', async () => {
  const part = { bytes: 0 }
  const injected = faults(undefined, part)
  const send = injected.around(server(100, 4))
  const first = await drain(await send(`${BASE}/api/roms/${ROM}/content/game.iso`))
  assert.deepEqual(first, { bytes: 10, error: 'terminated' })
  part.bytes = 10
  const second = await drain(
    await send(`${BASE}/api/roms/${ROM}/content/game.iso`, {
      headers: { Range: 'bytes=10-', 'If-Range': '"one"' }
    })
  )
  assert.deepEqual(second, { bytes: 10, error: 'terminated' })
  part.bytes = 20
  const third = await drain(
    await send(`${BASE}/api/roms/${ROM}/content/game.iso`, {
      headers: { Range: 'bytes=20-', 'If-Range': '"one"' }
    })
  )
  assert.deepEqual(third, { bytes: 80, error: null })
  assert.equal(injected.passedBytes, 100)
  assert.deepEqual(
    injected.legs.map((leg) => [leg.range, leg.ifRange, leg.partBytes, leg.status, leg.dropped]),
    [
      [null, null, 0, 200, true],
      ['bytes=10-', '"one"', 10, 206, true],
      ['bytes=20-', '"one"', 20, 206, false]
    ]
  )
  assert.equal(injected.legs[0].validator, '"one"')
})

test('the probe for a range with an end and other requests pass untouched and uncounted', async () => {
  const injected = faults()
  const send = injected.around(server(100, 4))
  const probe = await drain(
    await send(`${BASE}/api/roms/${ROM}/content/game.iso`, { headers: { Range: 'bytes=0-0' } })
  )
  assert.equal(probe.error, null)
  await send(`${BASE}/api/roms/${ROM}`)
  assert.deepEqual(injected.legs, [])
})

test('a refused leg is recorded and passed on as it came', async () => {
  const injected = faults()
  const send = injected.around(() => Promise.resolve(new Response('no', { status: 404 })))
  const res = await send(`${BASE}/api/roms/${ROM}/content/game.iso`)
  assert.equal(res.status, 404)
  assert.equal(injected.legs[0].status, 404)
  assert.equal(injected.legs[0].dropped, false)
})

test('offline: nothing is sent until the asks have found no server and the grace has passed', async () => {
  const now = { at: 0 }
  const injected = faults(now)
  let sent = 0
  const send = injected.around(() => {
    sent += 1
    return Promise.resolve(new Response('{}'))
  })
  injected.goOffline(2)
  await assert.rejects(send(`${BASE}/api/heartbeat`), /fetch failed/)
  now.at = 1000
  await assert.rejects(send(`${BASE}/api/users/me`), /fetch failed/)
  await assert.rejects(send(`${BASE}/api/heartbeat`), /fetch failed/)
  // The rest of the last ask's requests still find nothing.
  await assert.rejects(send(`${BASE}/api/users/me`), /fetch failed/)
  assert.equal(injected.isOffline, true)
  now.at = 1000 + BACK_AFTER_MS
  assert.equal(injected.isOffline, false)
  await send(`${BASE}/api/heartbeat`)
  assert.equal(sent, 1)
  assert.deepEqual(injected.heartbeats, [
    { at: 0, sent: false },
    { at: 1000, sent: false },
    { at: 1000 + BACK_AFTER_MS, sent: true }
  ])
})

test('offline for no asks is no outage at all', () => {
  const injected = faults()
  injected.goOffline(0)
  assert.equal(injected.isOffline, false)
})

test('a body cancelled by its reader lets go of the reply underneath', async () => {
  const injected = faults()
  let cancelled = false
  const send = injected.around(() =>
    Promise.resolve(
      new Response(
        new ReadableStream<Uint8Array>({
          pull: (controller) => controller.enqueue(bytes(1)),
          cancel: () => {
            cancelled = true
          }
        }),
        { status: 200 }
      )
    )
  )
  const res = await send(`${BASE}/api/roms/${ROM}/content/game.iso`)
  await res.body!.cancel()
  assert.equal(cancelled, true)
})
