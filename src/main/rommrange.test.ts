import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { RommRomFile } from '@shared/types'
import { readDiscId, READ_CAP, TOTAL_CAP } from './pspdisc.ts'
import { RangeRefusedError, RommClient, RommError } from './romm/index.ts'
import type { Store } from './store.ts'

/**
 * `RommClient.fileRangeRead`: a PSP disc's title id read from the server a
 * few sectors at a time, and never more taken off the wire than was asked,
 * whatever the server answers.
 */

const UMD = gunzipSync(
  readFileSync(join(import.meta.dirname, '../../test/fixtures/psp-disc/umd.iso.gz'))
)

const FILE = {
  id: 41,
  rom_id: 7,
  file_name: 'Test Game.iso',
  file_path: 'psp/Test Game',
  file_size_bytes: UMD.length,
  full_path: 'psp/Test Game/Test Game.iso',
  category: null
} as unknown as RommRomFile

const real = globalThis.fetch
afterEach(() => {
  globalThis.fetch = real
})

function client(): RommClient {
  const store = {
    server: { baseUrl: 'https://romm.example' },
    settings: { deviceId: 'this-device', deviceName: 'test' },
    credentials: { accessToken: null, refreshToken: null, clientToken: 'rmm_t', deviceId: null },
    setCredentials() {},
    clearCredentials() {}
  } as unknown as Store
  return new RommClient(store)
}

interface Asked {
  url: string
  method: string
  range: string | null
}

/** A body that hands out `bytes` in small chunks, counting what was pulled. */
function chunked(bytes: Uint8Array, pulled: { bytes: number }): ReadableStream<Uint8Array> {
  let at = 0
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) return controller.close()
      const chunk = bytes.subarray(at, at + 4096)
      at += chunk.length
      pulled.bytes += chunk.length
      controller.enqueue(chunk)
    }
  })
}

/** A server holding `image`, answering each request with `reply`. */
function serve(reply: (range: [number, number] | null) => Response): Asked[] {
  const asked: Asked[] = []
  globalThis.fetch = (async (input: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers as Record<string, string> | undefined)
    const range = headers.get('range')
    asked.push({ url: String(input), method: init.method ?? 'GET', range })
    const match = range ? /^bytes=(\d+)-(\d+)$/.exec(range) : null
    return reply(match ? [Number(match[1]), Number(match[2])] : null)
  }) as typeof globalThis.fetch
  return asked
}

/** As RomM's file endpoint answers a range. */
function ranged(image: Uint8Array, pulled = { bytes: 0 }) {
  return (range: [number, number] | null): Response => {
    if (!range) return new Response(chunked(image, pulled), { status: 200 })
    const [start, askedEnd] = range
    if (start >= image.length) return new Response(null, { status: 416 })
    const end = Math.min(askedEnd, image.length - 1)
    return new Response(chunked(image.subarray(start, end + 1), pulled), {
      status: 206,
      headers: { 'Content-Range': `bytes ${start}-${end}/${image.length}` }
    })
  }
}

test('the title id comes from a few ranged reads of the disc on the server, within the caps', async () => {
  const asked = serve(ranged(UMD))
  const result = await readDiscId(client().fileRangeRead(FILE))
  assert.deepEqual(result, { ok: true, titleId: 'ULUS10041' })

  let total = 0
  for (const request of asked) {
    assert.equal(request.method, 'GET')
    assert.equal(request.url, 'https://romm.example/api/roms/41/files/content/Test%20Game.iso')
    const [start, end] = request.range!.slice('bytes='.length).split('-').map(Number)
    assert.ok(end - start + 1 <= READ_CAP, request.range!)
    total += end - start + 1
  }
  assert.ok(asked.length >= 4, `${asked.length} reads`)
  assert.ok(total <= TOTAL_CAP, `${total} bytes`)
  assert.ok(total < UMD.length / 4, `${total} of ${UMD.length} bytes`)
})

test('a reply that ignores the range is cut at the length asked, and the rest is left unread', async () => {
  const big = new Uint8Array(4 * 1024 * 1024).fill(7)
  const pulled = { bytes: 0 }
  serve(() => new Response(chunked(big, pulled), { status: 200 }))
  const bytes = await client().fileRangeRead(FILE)(0, 2048)
  assert.equal(bytes.length, 2048)
  // A chunk or two past what was asked, while the stream ran ahead of the
  // cancel; nothing like the whole file.
  assert.ok(pulled.bytes < 64 * 1024, `${pulled.bytes} bytes pulled`)
})

test('a reply that ignores the range is refused for a read anywhere but the start', async () => {
  serve(() => new Response(new Uint8Array(UMD), { status: 200 }))
  await assert.rejects(() => client().fileRangeRead(FILE)(16 * 2048, 2048), RangeRefusedError)
  // So the disc's id is not read from the wrong bytes.
  await assert.rejects(() => readDiscId(client().fileRangeRead(FILE)), RangeRefusedError)
})

test('a partial reply from somewhere other than the offset asked is refused', async () => {
  serve(
    () =>
      new Response(UMD.subarray(0, 2048), {
        status: 206,
        headers: { 'Content-Range': `bytes 0-2047/${UMD.length}` }
      })
  )
  await assert.rejects(() => client().fileRangeRead(FILE)(4096, 2048), RangeRefusedError)
})

test('a partial reply with no readable Content-Range is refused', async () => {
  serve(() => new Response(UMD.subarray(4096, 6144), { status: 206 }))
  await assert.rejects(() => client().fileRangeRead(FILE)(4096, 2048), RangeRefusedError)
})

test('a partial reply longer than asked is cut at the length asked', async () => {
  serve(
    () =>
      new Response(UMD.subarray(4096, 4096 + 8192), {
        status: 206,
        headers: { 'Content-Range': `bytes 4096-12287/${UMD.length}` }
      })
  )
  const bytes = await client().fileRangeRead(FILE)(4096, 2048)
  assert.deepEqual(bytes, new Uint8Array(UMD.subarray(4096, 6144)))
})

test('a read past the end of the file is empty, and one across it is short', async () => {
  serve(ranged(UMD))
  const read = client().fileRangeRead(FILE)
  assert.equal((await read(UMD.length + 2048, 2048)).length, 0)
  assert.equal((await read(UMD.length - 100, 2048)).length, 100)
  assert.equal((await read(0, 0)).length, 0)
})

test('a failed request is the server’s error', async () => {
  serve(() => new Response('{"detail":"Not found"}', { status: 404 }))
  const failure = await client()
    .fileRangeRead(FILE)(0, 2048)
    .then(
      () => null,
      (cause: unknown) => cause
    )
  assert.ok(failure instanceof RommError)
  assert.equal(failure.status, 404)
})

test('an answer that is neither whole nor partial is refused', async () => {
  serve(() => new Response(null, { status: 204 }))
  await assert.rejects(() => client().fileRangeRead(FILE)(0, 2048), RangeRefusedError)
})
