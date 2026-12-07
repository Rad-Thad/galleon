import { open } from 'node:fs/promises'

/**
 * The title id a PSP disc image carries, read from its `PARAM.SFO`.
 *
 * DLC on a PSP lives on the memory stick under `PSP/GAME/<title id>/`, and the
 * folder has to carry the id of the game's own release (a US disc's DLC is
 * not found under the European id), so the id is read from the disc rather
 * than guessed from the ROM's name or the server's metadata.
 *
 * Everything here reads through a `RangeRead`, so the same walk serves a disc
 * on disk and one still on the server (a Range request each): a few sectors
 * in, never the image. Every read is bounded by `READ_CAP`, and the total by
 * `TOTAL_CAP`, so a damaged or hostile image cannot make it read more.
 */

/** Read `length` bytes at `offset`; fewer only at the end of the image. */
export type RangeRead = (offset: number, length: number) => Promise<Uint8Array>

/** Why no title id came out of an image. */
export type DiscIdFailure =
  'not-iso' | 'no-param-sfo' | 'not-sfo' | 'no-disc-id' | 'bad-disc-id' | 'too-large'

export type DiscIdResult = { ok: true; titleId: string } | { ok: false; reason: DiscIdFailure }

/** ISO 9660's sector, which a UMD image keeps. */
const SECTOR = 2048
/** The primary volume descriptor's place: after the system area. */
const PVD_SECTOR = 16
/** The most one read may ask for: a directory, or `PARAM.SFO`. */
export const READ_CAP = 64 * 1024
/** The most one title id may cost in all. */
export const TOTAL_CAP = 4 * READ_CAP

/**
 * A title id as Sony issues them: four letters (the region and kind of
 * release) and five digits. Anything else is refused, since the id becomes a
 * folder name on the memory stick.
 */
const TITLE_ID = /^[A-Z]{4}\d{5}$/

class Exceeded extends Error {}

/** `read` with each call and the running total held to the caps above. */
export function capped(read: RangeRead): RangeRead {
  let spent = 0
  return async (offset, length) => {
    if (length > READ_CAP || spent + length > TOTAL_CAP) throw new Exceeded()
    spent += length
    return read(offset, length)
  }
}

interface DirRecord {
  name: string
  extent: number
  size: number
  directory: boolean
}

const view = (bytes: Uint8Array): DataView =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

/**
 * The records of one directory's extent. A record never crosses a sector, so
 * a zero length byte means the rest of that sector is padding.
 */
function parseDirectory(bytes: Uint8Array): DirRecord[] {
  const records: DirRecord[] = []
  const data = view(bytes)
  let at = 0
  while (at < bytes.length) {
    const length = bytes[at]
    if (length === 0) {
      at = (Math.floor(at / SECTOR) + 1) * SECTOR
      continue
    }
    if (length < 34 || at + length > bytes.length) break
    const nameLength = bytes[at + 32]
    const raw = bytes.subarray(at + 33, at + 33 + nameLength)
    records.push({
      // `;1` is the file's version and a trailing dot an empty extension;
      // neither is part of the name a path uses.
      name: new TextDecoder('latin1')
        .decode(raw)
        .replace(/;\d+$/, '')
        .replace(/\.$/, '')
        .toUpperCase(),
      extent: data.getUint32(at + 2, true),
      size: data.getUint32(at + 10, true),
      directory: (bytes[at + 25] & 0x02) !== 0
    })
    at += length
  }
  return records
}

async function readExtent(read: RangeRead, record: DirRecord): Promise<Uint8Array> {
  if (record.size > READ_CAP) throw new Exceeded()
  return read(record.extent * SECTOR, record.size)
}

/** The values of a `PARAM.SFO`, keyed by name; null when it is not one. */
export function parseSfo(bytes: Uint8Array): Map<string, string | number> | null {
  if (bytes.length < 20 || new TextDecoder('latin1').decode(bytes.subarray(0, 4)) !== '\0PSF') {
    return null
  }
  const data = view(bytes)
  const keyTable = data.getUint32(8, true)
  const dataTable = data.getUint32(12, true)
  const count = data.getUint32(16, true)
  if (20 + count * 16 > bytes.length) return null
  const values = new Map<string, string | number>()
  for (let i = 0; i < count; i++) {
    const entry = 20 + i * 16
    const keyAt = keyTable + data.getUint16(entry, true)
    const format = data.getUint16(entry + 2, true)
    const length = data.getUint32(entry + 4, true)
    const valueAt = dataTable + data.getUint32(entry + 12, true)
    if (keyAt >= bytes.length || valueAt + length > bytes.length) return null
    const keyEnd = bytes.indexOf(0, keyAt)
    if (keyEnd < 0) return null
    const key = new TextDecoder('latin1').decode(bytes.subarray(keyAt, keyEnd))
    if (format === 0x0404) {
      if (length !== 4) return null
      values.set(key, data.getUint32(valueAt, true))
    } else {
      // Text, with or without its terminating NUL (formats 0x0204 and 0x0004).
      const text = new TextDecoder('utf-8').decode(bytes.subarray(valueAt, valueAt + length))
      values.set(key, text.replace(/\0+$/, ''))
    }
  }
  return values
}

/**
 * The title id in `PSP_GAME/PARAM.SFO` of the ISO 9660 image `read` reads.
 *
 * `DISC_ID` is the key the PSP itself files a disc's extras under. A
 * compressed image (CSO, CHD) is not ISO 9660 and comes back `not-iso`.
 */
export async function readDiscId(read: RangeRead): Promise<DiscIdResult> {
  const bounded = capped(read)
  try {
    const pvd = await bounded(PVD_SECTOR * SECTOR, SECTOR)
    const magic = new TextDecoder('latin1').decode(pvd.subarray(1, 6))
    if (pvd.length < SECTOR || pvd[0] !== 1 || magic !== 'CD001') {
      return { ok: false, reason: 'not-iso' }
    }
    // The root's own record sits inside the descriptor.
    const [rootRecord] = parseDirectory(pvd.subarray(156, 190))
    if (!rootRecord) return { ok: false, reason: 'not-iso' }
    const root: DirRecord = { ...rootRecord, directory: true }
    const game = parseDirectory(await readExtent(bounded, root)).find(
      (record) => record.name === 'PSP_GAME' && record.directory
    )
    const file =
      game &&
      parseDirectory(await readExtent(bounded, game)).find(
        (record) => record.name === 'PARAM.SFO' && !record.directory
      )
    if (!file) return { ok: false, reason: 'no-param-sfo' }
    const sfo = parseSfo(await readExtent(bounded, file))
    if (!sfo) return { ok: false, reason: 'not-sfo' }
    const id = sfo.get('DISC_ID')
    if (id === undefined) return { ok: false, reason: 'no-disc-id' }
    if (typeof id !== 'string' || !TITLE_ID.test(id)) return { ok: false, reason: 'bad-disc-id' }
    return { ok: true, titleId: id }
  } catch (error) {
    if (error instanceof Exceeded) return { ok: false, reason: 'too-large' }
    throw error
  }
}

/** A `RangeRead` over a file on disk, open only for the one walk. */
export async function readDiscIdFromFile(path: string): Promise<DiscIdResult> {
  const handle = await open(path, 'r')
  try {
    return await readDiscId(async (offset, length) => {
      const buffer = new Uint8Array(length)
      const { bytesRead } = await handle.read(buffer, 0, length, offset)
      return buffer.subarray(0, bytesRead)
    })
  } finally {
    await handle.close()
  }
}
