import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import {
  READ_CAP,
  TOTAL_CAP,
  capped,
  parseSfo,
  readDiscId,
  readDiscIdFromFile,
  type RangeRead
} from './pspdisc.ts'

/** Images genisoimage made (test/fixtures/psp-disc/make.sh). */
const disc = (name: string): Uint8Array =>
  gunzipSync(
    readFileSync(join(import.meta.dirname, '../../test/fixtures/psp-disc', `${name}.iso.gz`))
  )

interface Reads {
  read: RangeRead
  calls: Array<[number, number]>
}

function reader(bytes: Uint8Array): Reads {
  const calls: Array<[number, number]> = []
  return {
    calls,
    read: async (offset, length) => {
      calls.push([offset, length])
      return bytes.subarray(offset, offset + length)
    }
  }
}

test('reads DISC_ID from a UMD-shaped image', async () => {
  const { read, calls } = reader(disc('umd'))
  assert.deepEqual(await readDiscId(read), { ok: true, titleId: 'ULUS10041' })
  // The descriptor, the root, PSP_GAME and PARAM.SFO: four small reads.
  assert.equal(calls.length, 4)
  assert.ok(calls.every(([, length]) => length <= READ_CAP))
})

test('finds PSP_GAME past the root directory first sector', async () => {
  const { read, calls } = reader(disc('deep'))
  assert.deepEqual(await readDiscId(read), { ok: true, titleId: 'NPJH50001' })
  // The root's extent spans more than one sector.
  assert.ok(calls[1][1] > 2048)
})

test('a disc with no PSP_GAME folder has no PARAM.SFO', async () => {
  assert.deepEqual(await readDiscId(reader(disc('nogame')).read), {
    ok: false,
    reason: 'no-param-sfo'
  })
})

test('a PARAM.SFO without DISC_ID is no-disc-id', async () => {
  assert.deepEqual(await readDiscId(reader(disc('noid')).read), {
    ok: false,
    reason: 'no-disc-id'
  })
})

test('a DISC_ID that is not a title id is refused, never a folder name', async () => {
  assert.deepEqual(await readDiscId(reader(disc('badid')).read), {
    ok: false,
    reason: 'bad-disc-id'
  })
})

test('an image that is not ISO 9660 is not-iso', async () => {
  // A CSO's header, then nothing ISO 9660 would have at sector 16.
  const cso = new Uint8Array(64 * 1024)
  cso.set(new TextEncoder().encode('CISO'))
  assert.deepEqual(await readDiscId(reader(cso).read), { ok: false, reason: 'not-iso' })
  // The descriptor's magic with no root record after it.
  const bare = new Uint8Array(17 * 2048)
  bare.set([1, ...new TextEncoder().encode('CD001')], 16 * 2048)
  assert.deepEqual(await readDiscId(reader(bare).read), { ok: false, reason: 'not-iso' })
  assert.deepEqual(await readDiscId(reader(new Uint8Array(100)).read), {
    ok: false,
    reason: 'not-iso'
  })
})

test('a PARAM.SFO record larger than one read allows is too-large', async () => {
  const bytes = disc('umd').slice()
  const sfo = indexOfText(bytes, 'PARAM.SFO;1')
  // The record's size field (both-endian; the little-endian half is read)
  // sits 23 bytes before the name: 33 - 10.
  new DataView(bytes.buffer).setUint32(sfo - 23, READ_CAP + 1, true)
  assert.deepEqual(await readDiscId(reader(bytes).read), { ok: false, reason: 'too-large' })
})

test('a damaged SFO is not-sfo', async () => {
  const bytes = disc('umd').slice()
  const at = indexOfText(bytes, '\0PSF')
  bytes[at + 1] = 0x58
  assert.deepEqual(await readDiscId(reader(bytes).read), { ok: false, reason: 'not-sfo' })
})

test('capped refuses past one read and past the total', async () => {
  const { read } = reader(new Uint8Array(TOTAL_CAP + 10))
  const bounded = capped(read)
  await assert.rejects(bounded(0, READ_CAP + 1))
  for (let spent = 0; spent < TOTAL_CAP; spent += READ_CAP) await bounded(spent, READ_CAP)
  await assert.rejects(bounded(0, 1))
})

test('parseSfo reads text and int32 values, and refuses what is not one', () => {
  const bytes = gunzipSync(
    readFileSync(join(import.meta.dirname, '../../test/fixtures/psp-disc/umd.iso.gz'))
  )
  const at = indexOfText(bytes, '\0PSF')
  const values = parseSfo(bytes.subarray(at, at + 2048))
  assert.equal(values?.get('DISC_ID'), 'ULUS10041')
  assert.equal(values?.get('CATEGORY'), 'UG')
  assert.equal(values?.get('REGION'), 32768)
  assert.equal(values?.get('BOOTABLE'), 1)
  assert.equal(parseSfo(new Uint8Array(10)), null)
  // An entry count running past the end of the bytes.
  const short = bytes.slice(at, at + 24)
  assert.equal(parseSfo(short), null)
})

test('readDiscIdFromFile reads a disc on disk', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pspdisc-'))
  try {
    const path = join(dir, 'game.iso')
    await writeFile(path, disc('umd'))
    assert.deepEqual(await readDiscIdFromFile(path), { ok: true, titleId: 'ULUS10041' })
    await writeFile(path, new Uint8Array(1000))
    assert.deepEqual(await readDiscIdFromFile(path), { ok: false, reason: 'not-iso' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

function indexOfText(bytes: Uint8Array, text: string): number {
  const at = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).indexOf(
    text,
    0,
    'latin1'
  )
  assert.ok(at >= 0, `${text} is in the image`)
  return at
}
