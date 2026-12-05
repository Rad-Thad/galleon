import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  crc32Mpeg,
  LIVE_FPS,
  LIVE_HEIGHT,
  LIVE_WIDTH,
  liveFrame,
  LiveMuxer
} from './selftestlive.ts'

/** Reads bits from a buffer, most significant first. */
function reader(data: Buffer, start: number): { bit: () => number; bits: (n: number) => number } {
  let at = start * 8
  const bit = (): number => (data[at >> 3] >> (7 - (at++ & 7))) & 1
  return {
    bit,
    bits: (n) => {
      let v = 0
      for (let i = 0; i < n; i++) v = v * 2 + bit()
      return v
    }
  }
}

/** The DC size codes as ISO 11172-2 table 2-D.12 gives them, matched bit by bit. */
const LUMA_SIZES: Record<string, number> = {
  '100': 0,
  '00': 1,
  '01': 2,
  '101': 3,
  '110': 4,
  '1110': 5,
  '11110': 6,
  '111110': 7,
  '1111110': 8
}
const CHROMA_SIZES: Record<string, number> = {
  '00': 0,
  '01': 1,
  '10': 2,
  '110': 3,
  '1110': 4,
  '11110': 5,
  '111110': 6,
  '1111110': 7,
  '11111110': 8
}

function readDc(r: ReturnType<typeof reader>, sizes: Record<string, number>, pred: number): number {
  let code = ''
  while (!(code in sizes)) {
    code += String(r.bit())
    assert.ok(code.length <= 8, `no DC size code starts ${code}`)
  }
  const size = sizes[code]
  let diff = 0
  if (size > 0) {
    const raw = r.bits(size)
    diff = raw >= 1 << (size - 1) ? raw : raw - (1 << size) + 1
  }
  assert.equal(`${r.bit()}${r.bit()}`, '10', 'each block ends at its DC')
  return pred + diff
}

/** Decodes frame `n`'s slices back to one luma value per 8x8 block, row by row. */
function decodeLuma(frame: Buffer): number[][] {
  const rows: number[][] = []
  for (let i = 0; i + 3 < frame.length; i++) {
    if (frame[i] !== 0 || frame[i + 1] !== 0 || frame[i + 2] !== 1) continue
    const code = frame[i + 3]
    if (code < 0x01 || code > 0xaf) continue
    const r = reader(frame, i + 4)
    r.bits(5)
    assert.equal(r.bit(), 0)
    const top: number[] = []
    const bottom: number[] = []
    let luma = 128
    let chroma = [128, 128]
    for (let column = 0; column < LIVE_WIDTH / 16; column++) {
      assert.equal(r.bit(), 1, 'the next macroblock')
      assert.equal(r.bit(), 1, 'intra')
      const blocks: number[] = []
      for (let b = 0; b < 4; b++) blocks.push((luma = readDc(r, LUMA_SIZES, luma)))
      chroma = chroma.map((c) => readDc(r, CHROMA_SIZES, c))
      assert.deepEqual(chroma, [128, 128])
      top.push(blocks[0], blocks[1])
      bottom.push(blocks[2], blocks[3])
    }
    rows.push(top, bottom)
    i += 3
  }
  return rows
}

describe('the live stream', () => {
  test('each frame starts with a sequence header for the stream’s size and rate', () => {
    const frame = liveFrame(0)
    assert.deepEqual([...frame.subarray(0, 4)], [0, 0, 1, 0xb3])
    const r = reader(frame, 4)
    assert.equal(r.bits(12), LIVE_WIDTH)
    assert.equal(r.bits(12), LIVE_HEIGHT)
    assert.equal(r.bits(4), 1)
    assert.equal(r.bits(4), 3, '25 frames a second')
    assert.equal(LIVE_FPS, 25)
  })

  test('decoded, every block is dark but the band, which moves one block each frame', () => {
    for (const n of [0, 1, 7, LIVE_WIDTH / 8 + 2]) {
      const rows = decodeLuma(liveFrame(n))
      assert.equal(rows.length, LIVE_HEIGHT / 8)
      const band = n % (LIVE_WIDTH / 8)
      for (const row of rows) {
        assert.deepEqual(
          row,
          row.map((_, x) => (x === band ? 235 : 16))
        )
      }
    }
  })

  test('the CRC is MPEG-2’s', () => {
    assert.equal(crc32Mpeg(Buffer.from('123456789')), 0x0376e6e7)
  })

  test('the transport stream is whole packets, counted without a gap, with valid tables', () => {
    const muxer = new LiveMuxer()
    const stream = Buffer.concat([muxer.frame(0), muxer.frame(1), muxer.frame(2)])
    assert.equal(stream.length % 188, 0)
    const counters = new Map<number, number>()
    let tables = 0
    let pes = 0
    for (let at = 0; at < stream.length; at += 188) {
      const packet = stream.subarray(at, at + 188)
      assert.equal(packet[0], 0x47)
      const pid = ((packet[1] & 0x1f) << 8) | packet[2]
      const counter = packet[3] & 0x0f
      const last = counters.get(pid)
      if (last !== undefined) assert.equal(counter, (last + 1) & 0x0f, `pid ${pid}`)
      counters.set(pid, counter)
      const start = (packet[1] & 0x40) !== 0
      const payloadAt = packet[3] & 0x20 ? 5 + packet[4] : 4
      if (start && (pid === 0 || pid === 0x1000)) {
        const sectionAt = payloadAt + 1 + packet[payloadAt]
        const length = ((packet[sectionAt + 1] & 0x0f) << 8) | packet[sectionAt + 2]
        // A section followed by its CRC checks to zero.
        assert.equal(crc32Mpeg(packet.subarray(sectionAt, sectionAt + 3 + length)), 0)
        tables++
      }
      if (start && pid === 0x100) {
        assert.ok(packet[3] & 0x20, 'the first packet of a frame carries the clock')
        assert.equal(packet[5] & 0x10, 0x10)
        assert.deepEqual([...packet.subarray(payloadAt, payloadAt + 4)], [0, 0, 1, 0xe0])
        const pts = packet.subarray(payloadAt + 9, payloadAt + 14)
        const value =
          ((pts[0] >> 1) & 0x07) * 2 ** 30 +
          (((pts[1] << 8) | pts[2]) >> 1) * 2 ** 15 +
          (((pts[3] << 8) | pts[4]) >> 1)
        assert.equal(value, 90_000 + pes * (90_000 / LIVE_FPS))
        pes++
      }
    }
    assert.equal(tables, 6)
    assert.equal(pes, 3)
  })
})
