import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  DATA,
  DISC_FILL,
  DISC_SECTORS,
  LOAD,
  NAMES,
  SECTOR,
  discImage,
  edc,
  executable,
  payload,
  program,
  rawSector,
  writeEcc
} from './ps1disc.mjs'

/**
 * The two-disc PS1 payload (M6-08): what a PS1 emulator's reader looks for on
 * each disc, and that the committed files are what the builder makes.
 */

const HERE = join(import.meta.dirname, '../test/fixtures/homebrew/ps1-twodisc')

/** The user data of logical sector `lba` of a raw image. */
function data(image: Buffer, lba: number): Buffer {
  return image.subarray(lba * SECTOR + 24, lba * SECTOR + 24 + DATA)
}

/** A directory's records, by name. */
function records(dir: Buffer): Map<string, { extent: number; size: number }> {
  const out = new Map<string, { extent: number; size: number }>()
  for (let at = 0; dir[at] > 0; at += dir[at]) {
    const name = dir.subarray(at + 33, at + 33 + dir[at + 32]).toString('latin1')
    out.set(name, { extent: dir.readUInt32LE(at + 2), size: dir.readUInt32LE(at + 10) })
  }
  return out
}

test('the error detection code is the CRC ECMA-130 names, bit by bit', () => {
  // The reference: the polynomial x^32+x^31+x^16+x^15+x^4+x^3+x+1, reflected.
  const slow = (bytes: Buffer): number => {
    let crc = 0
    for (const byte of bytes) {
      crc ^= byte
      for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xd8018001 : crc >>> 1
    }
    return crc >>> 0
  }
  const sample = Buffer.from(Array.from({ length: 2056 }, (_, i) => (i * 37 + 11) & 0xff))
  assert.equal(edc(sample), slow(sample))
  assert.equal(edc(Buffer.alloc(0)), 0)
})

test('a sector carries the sync, its address, mode 2, form 1 subheaders, EDC and parity', () => {
  const payloadData = Buffer.alloc(DATA, 0x5a)
  const s = rawSector(16, payloadData, false)
  assert.equal(s.length, SECTOR)
  assert.deepEqual([...s.subarray(0, 12)], [0, ...Array(10).fill(0xff), 0])
  // LBA 16 is 00:02:16 with the two-second lead-in.
  assert.deepEqual([...s.subarray(12, 16)], [0x00, 0x02, 0x16, 2])
  assert.deepEqual([...s.subarray(16, 24)], [0, 0, 0x08, 0, 0, 0, 0x08, 0])
  assert.deepEqual(s.subarray(24, 24 + DATA), payloadData)
  assert.equal(s.readUInt32LE(0x818), edc(s.subarray(16, 0x818)))
  // The parity is a function of the header-less sector: computed again it
  // changes nothing, and a changed data byte changes both P and Q.
  const again = Buffer.from(s)
  writeEcc(again)
  assert.deepEqual(again, s)
  const changed = Buffer.from(s)
  changed[100] ^= 1
  writeEcc(changed)
  assert.notDeepEqual(changed.subarray(0x81c, 0x8c8), s.subarray(0x81c, 0x8c8))
  assert.notDeepEqual(changed.subarray(0x8c8, SECTOR), s.subarray(0x8c8, SECTOR))
  // The last sector of a file says so.
  assert.equal(rawSector(16, payloadData, true)[18], 0x89)
  // Minutes past the first: LBA 4350 is 00:59:75 + 150 = 01:00:00.
  assert.deepEqual([...rawSector(4350, payloadData, false).subarray(12, 15)], [0x01, 0x00, 0x00])
})

for (const disc of [1, 2] as const) {
  test(`disc ${disc}: an ISO 9660 volume whose SYSTEM.CNF boots its PS-EXE`, () => {
    const image = discImage(disc)
    assert.equal(image.length, DISC_SECTORS * SECTOR)
    const pvd = data(image, 16)
    assert.equal(pvd[0], 1)
    assert.equal(pvd.subarray(1, 6).toString('latin1'), 'CD001')
    assert.equal(pvd.subarray(8, 40).toString('latin1').trim(), 'PLAYSTATION')
    assert.equal(pvd.subarray(40, 72).toString('latin1').trim(), `GALLEON_DISC${disc}`)
    assert.equal(pvd.readUInt32LE(80), DISC_SECTORS)
    assert.equal(pvd.readUInt16LE(128), DATA)
    assert.equal(data(image, 17)[0], 255)

    const rootExtent = pvd.readUInt32LE(156 + 2)
    const files = records(data(image, rootExtent))
    const cnf = files.get('SYSTEM.CNF;1')
    const exe = files.get('GALLEON.EXE;1')
    assert.ok(cnf && exe)
    const cnfText = data(image, cnf.extent).subarray(0, cnf.size).toString('latin1')
    assert.match(cnfText, /^BOOT = cdrom:\\GALLEON\.EXE;1\r\n/)

    const header = data(image, exe.extent)
    assert.equal(header.subarray(0, 8).toString('latin1'), 'PS-X EXE')
    assert.equal(header.readUInt32LE(0x10), LOAD)
    assert.equal(header.readUInt32LE(0x18), LOAD)
    assert.equal(exe.size, DATA + header.readUInt32LE(0x1c))
    assert.deepEqual(Buffer.concat([header, data(image, exe.extent + 1)]), executable(disc))

    // Every sector's EDC holds.
    for (let lba = 0; lba < DISC_SECTORS; lba++) {
      const s = image.subarray(lba * SECTOR, (lba + 1) * SECTOR)
      assert.equal(s.readUInt32LE(0x818), edc(s.subarray(16, 0x818)), `sector ${lba}`)
    }
  })
}

test("the program fills the screen with its disc's colour and then loops on itself", () => {
  for (const disc of [1, 2] as const) {
    const words = program(disc).map((word: number) => word >>> 0)
    // The fill command's colour, loaded into t1 as an upper and a lower half.
    const fill = DISC_FILL[disc]
    const at = words.findIndex(
      (w: number, i: number) =>
        w === (0x3c090000 | (fill >>> 16)) && words[i + 1] === (0x35290000 | (fill & 0xffff))
    )
    assert.ok(at > 0, `disc ${disc}'s colour`)
    // The last two: a jump to itself, and the delay slot.
    const jump = words[words.length - 2]
    assert.equal(jump >>> 26, 2)
    assert.equal(
      (((jump & 0x3ffffff) << 2) | (LOAD & 0xf0000000)) >>> 0,
      LOAD + (words.length - 2) * 4
    )
    assert.equal(words[words.length - 1], 0)
  }
  assert.notDeepEqual(program(1), program(2))
})

test('the committed payload is what the builder makes, and the playlist names both discs', () => {
  for (const [name, bytes] of Object.entries(payload())) {
    assert.deepEqual(readFileSync(join(HERE, name)), bytes, name)
  }
  assert.equal(
    readFileSync(join(HERE, NAMES.m3u), 'latin1'),
    'galleon-ps1-disc1.cue\ngalleon-ps1-disc2.cue\n'
  )
  assert.match(
    readFileSync(join(HERE, NAMES.cue(2)), 'latin1'),
    /FILE "galleon-ps1-disc2\.bin" BINARY/
  )
})
