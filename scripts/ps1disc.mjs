#!/usr/bin/env node
// Builds the two-disc PS1 test payload (M6-08): two discs, each a raw
// MODE2/2352 image with a cue sheet, and an .m3u playlist naming both.
//
// Everything on the discs is made here, from this file, so the payload is
// the repository's own under its MIT licence (ADR 0008) and needs no
// toolchain: the program is a handful of MIPS instructions encoded below, the
// executable its PS-EXE header, and the disc an ISO 9660 volume written
// sector by sector with the error detection and correction a CD-ROM sector
// carries (ECMA-130, annexes A and B). The dates are fixed, so a rebuild gives
// the same bytes.
//
// What the program does: sets the GPU to a 320x240 screen, fills it with one
// colour per disc, turns the display on and waits forever. The colour is what
// tells the discs apart on screen; the playlist check reads the emulator's
// log, not the screen.
//
// It boots under an emulator's high-level BIOS. A real console BIOS also wants
// the licence text in the system area, which is not ours to write, so the
// system area is left empty.
//
// Usage: node scripts/ps1disc.mjs <output folder>

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const SECTOR = 2352
export const DATA = 2048
/** Where the program is loaded and starts. */
export const LOAD = 0x80010000
/** Every sector before the volume descriptor, empty. */
const SYSTEM_AREA = 16
/** The discs are padded to this many sectors, so a reader that looks a little past the files finds sectors. */
export const DISC_SECTORS = 64
/** The date of everything on the discs, fixed so a rebuild gives the same bytes. */
const DATE = { year: 2026, month: 1, day: 1 }

/** Each disc's colour, as GP0's fill command takes it (0x02, then blue, green, red). */
export const DISC_FILL = { 1: 0x02ff0000, 2: 0x0200ff00 }

// -- the program ---------------------------------------------------------------

const T0 = 8
const T1 = 9
const lui = (rt, imm) => (0x0f << 26) | (rt << 16) | (imm & 0xffff)
const ori = (rt, rs, imm) => (0x0d << 26) | (rs << 21) | (rt << 16) | (imm & 0xffff)
const sw = (rt, offset, base) => (0x2b << 26) | (base << 21) | (rt << 16) | (offset & 0xffff)
const j = (target) => (0x02 << 26) | ((target >>> 2) & 0x3ffffff)
const NOP = 0

/** `word` into t1, then stored at `offset` from the I/O base in t0. */
function put(offset, word) {
  return [lui(T1, word >>> 16), ori(T1, T1, word & 0xffff), sw(T1, offset, T0)]
}

const GP0 = 0x1810
const GP1 = 0x1814

/** The program's instructions, little-endian words from `LOAD`. */
export function program(disc) {
  const words = [
    lui(T0, 0x1f80),
    ...put(GP1, 0x00000000), // reset the GPU
    ...put(GP1, 0x08000001), // 320x240, NTSC, 15-bit colour
    ...put(GP1, 0x06c60260), // a 320-pixel-wide horizontal display range
    ...put(GP1, 0x07042018), // a 240-line vertical display range
    ...put(GP1, 0x05000000), // the display starts at the top left of VRAM
    ...put(GP0, 0xe3000000), // drawing area from the top left
    ...put(GP0, 0xe403bd3f), // to (319, 239)
    ...put(GP0, 0xe5000000), // no drawing offset
    ...put(GP0, DISC_FILL[disc]), // fill a rectangle in the disc's colour
    ...put(GP0, 0x00000000), // from (0, 0)
    ...put(GP0, 0x00f00140), // 320 wide, 240 high
    ...put(GP1, 0x03000000) // display on
  ]
  const loop = LOAD + words.length * 4
  words.push(j(loop), NOP)
  return words
}

/** The PS-EXE: its header sector, then the program padded to whole sectors. */
export function executable(disc) {
  const words = program(disc)
  const text = Buffer.alloc(Math.ceil((words.length * 4) / DATA) * DATA)
  words.forEach((word, i) => text.writeUInt32LE(word >>> 0, i * 4))
  const header = Buffer.alloc(DATA)
  header.write('PS-X EXE', 0, 'latin1')
  header.writeUInt32LE(LOAD, 0x10) // the first instruction
  header.writeUInt32LE(LOAD, 0x18) // where the text is loaded
  header.writeUInt32LE(text.length, 0x1c)
  header.writeUInt32LE(0x801ffff0, 0x30) // the stack, at the top of RAM
  header.write('Galleon test payload, MIT licence', 0x4c, 'latin1')
  return Buffer.concat([header, text])
}

export function systemCnf() {
  return Buffer.from(
    'BOOT = cdrom:\\GALLEON.EXE;1\r\nTCB = 4\r\nEVENT = 10\r\nSTACK = 801FFFF0\r\n',
    'latin1'
  )
}

// -- ISO 9660 ------------------------------------------------------------------

const both16 = (value) => {
  const b = Buffer.alloc(4)
  b.writeUInt16LE(value, 0)
  b.writeUInt16BE(value, 2)
  return b
}
const both32 = (value) => {
  const b = Buffer.alloc(8)
  b.writeUInt32LE(value, 0)
  b.writeUInt32BE(value, 4)
  return b
}
const padded = (text, length) => Buffer.from(text.padEnd(length, ' '), 'latin1')

/** A directory record's seven-byte date. */
function recordDate() {
  return Buffer.from([DATE.year - 1900, DATE.month, DATE.day, 0, 0, 0, 0])
}

/** A volume descriptor's seventeen-byte date. */
function descriptorDate() {
  const digits = `${DATE.year}${String(DATE.month).padStart(2, '0')}${String(DATE.day).padStart(2, '0')}00000000`
  return Buffer.concat([Buffer.from(digits, 'latin1'), Buffer.from([0])])
}

function dirRecord(name, extent, size, isDir) {
  const id = Buffer.isBuffer(name) ? name : Buffer.from(name, 'latin1')
  const length = 33 + id.length + (id.length % 2 === 0 ? 1 : 0)
  const r = Buffer.alloc(length)
  r[0] = length
  both32(extent).copy(r, 2)
  both32(size).copy(r, 10)
  recordDate().copy(r, 18)
  r[25] = isDir ? 2 : 0
  both16(1).copy(r, 28)
  r[32] = id.length
  id.copy(r, 33)
  return r
}

/** The volume's logical sectors, 2048 bytes each, from sector 0. */
export function volume(disc) {
  const cnf = systemCnf()
  const exe = executable(disc)
  const PVD = SYSTEM_AREA
  const TERMINATOR = PVD + 1
  const PATH_L = PVD + 2
  const PATH_M = PVD + 3
  const ROOT = PVD + 4
  const CNF = ROOT + 1
  const EXE = CNF + Math.ceil(cnf.length / DATA)
  const used = EXE + exe.length / DATA
  if (used > DISC_SECTORS) throw new Error('the disc is too small for its files')

  const sectors = Array.from({ length: DISC_SECTORS }, () => Buffer.alloc(DATA))

  const root = Buffer.concat([
    dirRecord(Buffer.from([0]), ROOT, DATA, true),
    dirRecord(Buffer.from([1]), ROOT, DATA, true),
    dirRecord('GALLEON.EXE;1', EXE, exe.length, false),
    dirRecord('SYSTEM.CNF;1', CNF, cnf.length, false)
  ])
  root.copy(sectors[ROOT])

  const pathTable = (big) => {
    const t = Buffer.alloc(10)
    t[0] = 1
    if (big) {
      t.writeUInt32BE(ROOT, 2)
      t.writeUInt16BE(1, 6)
    } else {
      t.writeUInt32LE(ROOT, 2)
      t.writeUInt16LE(1, 6)
    }
    return t
  }
  pathTable(false).copy(sectors[PATH_L])
  pathTable(true).copy(sectors[PATH_M])

  const pvd = sectors[PVD]
  pvd[0] = 1
  pvd.write('CD001', 1, 'latin1')
  pvd[6] = 1
  padded('PLAYSTATION', 32).copy(pvd, 8)
  padded(`GALLEON_DISC${disc}`, 32).copy(pvd, 40)
  both32(DISC_SECTORS).copy(pvd, 80)
  both16(1).copy(pvd, 120)
  both16(1).copy(pvd, 124)
  both16(DATA).copy(pvd, 128)
  both32(10).copy(pvd, 132)
  pvd.writeUInt32LE(PATH_L, 140)
  pvd.writeUInt32BE(PATH_M, 148)
  dirRecord(Buffer.from([0]), ROOT, DATA, true).copy(pvd, 156)
  padded('', 128 * 4 + 37 * 3).copy(pvd, 190)
  for (const offset of [813, 830]) descriptorDate().copy(pvd, offset)
  for (const offset of [847, 864]) Buffer.from('0000000000000000\0', 'latin1').copy(pvd, offset)
  pvd[881] = 1
  // What marks the volume as CD-XA, which a PlayStation disc is.
  pvd.write('CD-XA001', 1024, 'latin1')

  const terminator = sectors[TERMINATOR]
  terminator[0] = 255
  terminator.write('CD001', 1, 'latin1')
  terminator[6] = 1

  cnf.copy(sectors[CNF])
  for (let i = 0; i < exe.length / DATA; i++)
    exe.copy(sectors[EXE + i], 0, i * DATA, (i + 1) * DATA)

  /** Sectors that end a file or a descriptor set, flagged so in their subheader. */
  const ends = new Set([TERMINATOR, PATH_L, PATH_M, ROOT, EXE - 1, used - 1])
  return { sectors, ends }
}

// -- CD-ROM sectors ------------------------------------------------------------

/** ECMA-130's error detection code over `bytes`. */
export function edc(bytes) {
  // The polynomial x^32 + x^31 + x^16 + x^15 + x^4 + x^3 + x + 1, least
  // significant bit first.
  let value = 0
  for (const byte of bytes) {
    value ^= byte
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xd8018001 : value >>> 1
  }
  return value >>> 0
}

// GF(2^8) with the field polynomial x^8 + x^4 + x^3 + x^2 + 1 and the
// primitive element alpha = x, which is ECMA-130's (annex A).
const EXP = new Uint8Array(512)
const LOG = new Uint8Array(256)
for (let power = 0, x = 1; power < 255; power++) {
  EXP[power] = x
  EXP[power + 255] = x
  LOG[x] = power
  x <<= 1
  if (x & 0x100) x ^= 0x11d
}
const mul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]])
const div = (a, b) => (a === 0 ? 0 : EXP[LOG[a] + 255 - LOG[b]])

/**
 * The two parity symbols that end a codeword `symbols` long whose first
 * symbols are `data`. ECMA-130's parity-check matrix asks two sums of the
 * whole codeword c to be zero: the sum of every symbol, and the sum of each
 * c[i] times alpha to the power (length - 1 - i). With the parity symbols p0
 * and p1 last, that is p0 + p1 = A and alpha p0 + p1 = B, where A and B are
 * the same sums over the data, so p0 = (A + B) / (alpha + 1) and p1 = A + p0.
 */
export function parity(data, symbols) {
  let a = 0
  let b = 0
  data.forEach((symbol, i) => {
    a ^= symbol
    b ^= mul(symbol, EXP[symbols - 1 - i])
  })
  const p0 = div(a ^ b, EXP[1] ^ 1)
  return [p0, a ^ p0]
}

/**
 * The P and Q parity of a mode 2 form 1 sector, computed with its header as
 * zero (ECMA-130, annex A).
 *
 * The bytes from the header on are read as 16-bit words, and the high and low
 * bytes of each word belong to separate codewords. P: 43 columns of 24 words,
 * column c holding words c, c + 43, ..., each followed by its two parity
 * words, which go in the two rows after the data. Q: 26 diagonals of 43 words
 * over those 1118 words, P included, diagonal d holding word (43 d + 44 k)
 * mod 1118 for k = 0..42, followed by its two parity words after P's.
 */
export function writeEcc(sector) {
  const header = Buffer.from(sector.subarray(0x0c, 0x10))
  sector.fill(0, 0x0c, 0x10)
  const byteOf = (word, half) => 0x0c + 2 * word + half
  for (let half = 0; half < 2; half++) {
    for (let column = 0; column < 43; column++) {
      const data = Array.from({ length: 24 }, (_, row) => sector[byteOf(column + 43 * row, half)])
      const [p0, p1] = parity(data, 26)
      sector[byteOf(1032 + column, half)] = p0
      sector[byteOf(1032 + 43 + column, half)] = p1
    }
    for (let diagonal = 0; diagonal < 26; diagonal++) {
      const data = Array.from(
        { length: 43 },
        (_, k) => sector[byteOf((43 * diagonal + 44 * k) % 1118, half)]
      )
      const [q0, q1] = parity(data, 45)
      sector[byteOf(1118 + diagonal, half)] = q0
      sector[byteOf(1118 + 26 + diagonal, half)] = q1
    }
  }
  header.copy(sector, 0x0c)
}

const bcd = (value) => ((value / 10) << 4) | (value % 10)

/** The raw MODE2/2352 sector at `lba` holding `data` (mode 2 form 1). */
export function rawSector(lba, data, end) {
  const s = Buffer.alloc(SECTOR)
  s[0] = 0
  s.fill(0xff, 1, 11)
  s[11] = 0
  const address = lba + 150
  s[12] = bcd(Math.floor(address / 4500))
  s[13] = bcd(Math.floor(address / 75) % 60)
  s[14] = bcd(address % 75)
  s[15] = 2
  const submode = end ? 0x89 : 0x08
  for (const at of [16, 20]) {
    s[at] = 0
    s[at + 1] = 0
    s[at + 2] = submode
    s[at + 3] = 0
  }
  data.copy(s, 24)
  s.writeUInt32LE(edc(s.subarray(16, 0x818)), 0x818)
  writeEcc(s)
  return s
}

/** One disc's whole image. */
export function discImage(disc) {
  const { sectors, ends } = volume(disc)
  return Buffer.concat(sectors.map((data, lba) => rawSector(lba, data, ends.has(lba))))
}

export const NAMES = {
  bin: (disc) => `galleon-ps1-disc${disc}.bin`,
  cue: (disc) => `galleon-ps1-disc${disc}.cue`,
  m3u: 'galleon-ps1-twodisc.m3u'
}

export function cueSheet(disc) {
  return `FILE "${NAMES.bin(disc)}" BINARY\r\n  TRACK 01 MODE2/2352\r\n    INDEX 01 00:00:00\r\n`
}

export function playlist() {
  return `${NAMES.cue(1)}\n${NAMES.cue(2)}\n`
}

/** Every file of the payload, by name. */
export function payload() {
  const files = {}
  for (const disc of [1, 2]) {
    files[NAMES.bin(disc)] = discImage(disc)
    files[NAMES.cue(disc)] = Buffer.from(cueSheet(disc), 'latin1')
  }
  files[NAMES.m3u] = Buffer.from(playlist(), 'latin1')
  return files
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = process.argv[2]
  if (!out) {
    console.error('usage: node scripts/ps1disc.mjs <output folder>')
    process.exit(64)
  }
  mkdirSync(out, { recursive: true })
  for (const [name, bytes] of Object.entries(payload())) writeFileSync(join(out, name), bytes)
}
