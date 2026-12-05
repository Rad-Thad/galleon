/**
 * The live stream `watch.live` plays: MPEG-1 video in an MPEG transport
 * stream, the shape a TV tuner hands Jellyfin, made here frame by frame.
 *
 * Every frame is an intra picture whose 8x8 blocks are flat, so each block is
 * its DC value and an end of block, with no transform to compute and nothing
 * shipped. Every frame also carries its own sequence header, GOP header and
 * the stream's tables, so a player can join at any frame, as it joins a
 * broadcast.
 */

/** A multiple of the macroblock size both ways, so no edge is cropped. */
export const LIVE_WIDTH = 160
export const LIVE_HEIGHT = 128
/** MPEG-1 offers a fixed set of rates; this is one of them (`PICTURE_RATE_CODE`). */
export const LIVE_FPS = 25
const PICTURE_RATE_CODE = 3

const TS_PACKET = 188
const PMT_PID = 0x1000
const VIDEO_PID = 0x100
/** MPEG-1 video, as a transport stream names it. */
const STREAM_TYPE_MPEG1_VIDEO = 0x01
const PTS_HZ = 90_000
const PTS_PER_FRAME = PTS_HZ / LIVE_FPS
/** The clock reference runs ahead of the timestamps by this, as a decoder needs time to decode. */
const PCR_LEAD = PTS_HZ / 2
const FIRST_PTS = PTS_HZ

/** Luma values of the background and of the band that moves across it. */
const DARK = 16
const BRIGHT = 235
const NEUTRAL_CHROMA = 128
const BLOCKS_ACROSS = LIVE_WIDTH / 8

class Bits {
  private readonly bytes: number[] = []
  private current = 0
  private used = 0

  put(value: number, count: number): void {
    for (let i = count - 1; i >= 0; i--) {
      this.current = (this.current << 1) | ((value >>> i) & 1)
      if (++this.used === 8) {
        this.bytes.push(this.current)
        this.current = 0
        this.used = 0
      }
    }
  }

  /** Puts a code written as a string of 0s and 1s. */
  code(bits: string): void {
    this.put(parseInt(bits, 2), bits.length)
  }

  /** Pads with zeros to a byte; a start code always begins on one. */
  align(): void {
    if (this.used > 0) this.put(0, 8 - this.used)
  }

  startCode(code: number): void {
    this.align()
    this.put(0x000001, 24)
    this.put(code, 8)
  }

  done(): Buffer {
    this.align()
    return Buffer.from(this.bytes)
  }
}

/** `dct_dc_size_luminance` and `dct_dc_size_chrominance`, by size (ISO 11172-2, 2.4.4.2). */
const DC_SIZE_LUMA = ['100', '00', '01', '101', '110', '1110', '11110', '111110', '1111110']
const DC_SIZE_CHROMA = ['00', '01', '10', '110', '1110', '11110', '111110', '1111110', '11111110']
const END_OF_BLOCK = '10'

/** One intra block that is its DC value alone; answers the new predictor. */
function flatBlock(bits: Bits, value: number, predictor: number, sizes: string[]): number {
  const diff = value - predictor
  const size = diff === 0 ? 0 : Math.floor(Math.log2(Math.abs(diff))) + 1
  bits.code(sizes[size])
  if (size > 0) bits.put(diff > 0 ? diff : diff + (1 << size) - 1, size)
  bits.code(END_OF_BLOCK)
  return value
}

/** The luma of the 8x8 block at column `x` in frame `n`: dark, with a bright band that moves. */
function blockLuma(n: number, x: number): number {
  return x === n % BLOCKS_ACROSS ? BRIGHT : DARK
}

/** Frame `n` as an MPEG-1 video elementary stream, headers included. */
export function liveFrame(n: number): Buffer {
  const bits = new Bits()
  bits.startCode(0xb3)
  bits.put(LIVE_WIDTH, 12)
  bits.put(LIVE_HEIGHT, 12)
  bits.put(1, 4) // square pixels
  bits.put(PICTURE_RATE_CODE, 4)
  bits.put(0x3ffff, 18) // variable bit rate
  bits.put(1, 1) // marker
  bits.put(20, 10) // VBV buffer, far above any frame made here
  bits.put(0, 3) // not constrained; default quantiser matrices

  bits.startCode(0xb8)
  const seconds = Math.floor(n / LIVE_FPS)
  bits.put(0, 1) // no drop frame
  bits.put(Math.floor(seconds / 3600) % 24, 5)
  bits.put(Math.floor(seconds / 60) % 60, 6)
  bits.put(1, 1) // marker
  bits.put(seconds % 60, 6)
  bits.put(n % LIVE_FPS, 6)
  bits.put(1, 1) // closed GOP
  bits.put(0, 1) // no broken link

  bits.startCode(0x00)
  bits.put(0, 10) // the only picture of its GOP
  bits.put(1, 3) // intra
  bits.put(0xffff, 16) // no VBV delay
  bits.put(0, 1)

  for (let row = 0; row < LIVE_HEIGHT / 16; row++) {
    bits.startCode(row + 1)
    bits.put(8, 5) // quantiser scale; DC is coded apart from it
    bits.put(0, 1)
    // Each slice starts its predictors afresh.
    let luma = 128
    let cb = 128
    let cr = 128
    for (let column = 0; column < LIVE_WIDTH / 16; column++) {
      bits.code('1') // the next macroblock
      bits.code('1') // intra, same quantiser
      for (const half of [0, 1, 0, 1]) {
        luma = flatBlock(bits, blockLuma(n, column * 2 + half), luma, DC_SIZE_LUMA)
      }
      cb = flatBlock(bits, NEUTRAL_CHROMA, cb, DC_SIZE_CHROMA)
      cr = flatBlock(bits, NEUTRAL_CHROMA, cr, DC_SIZE_CHROMA)
    }
  }
  return bits.done()
}

/** The CRC that ends every table section (MPEG-2's: not reflected, no final xor). */
export function crc32Mpeg(data: Buffer): number {
  let crc = 0xffffffff
  for (const byte of data) {
    crc ^= byte << 24
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1
    }
  }
  return crc >>> 0
}

function section(tableId: number, idField: number, body: number[]): Buffer {
  const length = 5 + body.length + 4
  const head = Buffer.from([
    tableId,
    0xb0 | (length >> 8),
    length & 0xff,
    idField >> 8,
    idField & 0xff,
    0xc1, // version 0, current
    0,
    0
  ])
  const content = Buffer.concat([head, Buffer.from(body)])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32Mpeg(content))
  return Buffer.concat([content, crc])
}

const PAT = section(0x00, 1, [0x00, 0x01, 0xe0 | (PMT_PID >> 8), PMT_PID & 0xff])
const PMT = section(0x02, 1, [
  0xe0 | (VIDEO_PID >> 8),
  VIDEO_PID & 0xff,
  0xf0,
  0x00,
  STREAM_TYPE_MPEG1_VIDEO,
  0xe0 | (VIDEO_PID >> 8),
  VIDEO_PID & 0xff,
  0xf0,
  0x00
])

function timestamp(prefix: number, value: number): Buffer {
  const out = Buffer.alloc(5)
  out[0] = (prefix << 4) | ((Math.floor(value / 2 ** 30) & 0x07) * 2) | 1
  const mid = Math.floor(value / 2 ** 15) & 0x7fff
  out.writeUInt16BE((mid << 1) | 1, 1)
  out.writeUInt16BE(((value & 0x7fff) << 1) | 1, 3)
  return out
}

function pcrField(base: number): Buffer {
  const out = Buffer.alloc(6)
  out.writeUInt32BE(Math.floor(base / 2) >>> 0, 0)
  out[4] = ((base & 1) << 7) | 0x7e
  out[5] = 0
  return out
}

/**
 * Makes the transport stream, packet by packet. Continuity counters run on
 * from frame to frame, so the stream reads as one unbroken broadcast.
 */
export class LiveMuxer {
  private readonly counters = new Map<number, number>()

  /** Frame `n` with the stream's tables before it, in whole transport packets. */
  frame(n: number): Buffer {
    const pts = FIRST_PTS + n * PTS_PER_FRAME
    const es = liveFrame(n)
    const pesHead = Buffer.concat([
      Buffer.from([0x00, 0x00, 0x01, 0xe0]),
      lengthField(3 + 5 + es.length),
      Buffer.from([0x84, 0x80, 0x05]),
      timestamp(0x2, pts)
    ])
    return Buffer.concat([
      this.packets(0, Buffer.concat([Buffer.from([0]), PAT]), null),
      this.packets(PMT_PID, Buffer.concat([Buffer.from([0]), PMT]), null),
      this.packets(VIDEO_PID, Buffer.concat([pesHead, es]), pts - PCR_LEAD)
    ])
  }

  private packets(pid: number, payload: Buffer, pcr: number | null): Buffer {
    const out: Buffer[] = []
    let offset = 0
    let first = true
    while (offset < payload.length) {
      const counter = this.counters.get(pid) ?? 0
      this.counters.set(pid, (counter + 1) & 0x0f)
      const header = Buffer.from([
        0x47,
        (first ? 0x40 : 0) | (pid >> 8),
        pid & 0xff,
        0 // adaptation and counter, set below
      ])
      const pcrBytes = first && pcr !== null ? pcrField(pcr) : null
      // Adaptation field: its length byte, then flags and the PCR when present.
      const minimumField = pcrBytes ? 2 + pcrBytes.length : 0
      const room = TS_PACKET - header.length - minimumField
      const take = Math.min(room, payload.length - offset)
      const fieldLength = TS_PACKET - header.length - take
      header[3] = (fieldLength > 0 ? 0x30 : 0x10) | counter
      const packet = Buffer.alloc(TS_PACKET, 0xff)
      header.copy(packet, 0)
      let at = header.length
      if (fieldLength > 0) {
        packet[at] = fieldLength - 1
        if (fieldLength > 1) {
          packet[at + 1] = pcrBytes ? 0x10 : 0x00
          if (pcrBytes) pcrBytes.copy(packet, at + 2)
        }
        at += fieldLength
      }
      payload.copy(packet, at, offset, offset + take)
      out.push(packet)
      offset += take
      first = false
    }
    return Buffer.concat(out)
  }
}

function lengthField(length: number): Buffer {
  const out = Buffer.alloc(2)
  // Zero is "unbounded", which a transport stream allows for video.
  out.writeUInt16BE(length > 0xffff ? 0 : length)
  return out
}
