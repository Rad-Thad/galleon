/**
 * The games the on-device fake RomM serves, so the self-test's child Galleon
 * can download one the way it downloads from RomM and play it (`saves.journal`,
 * M2-17).
 *
 * A game is a payload file the bundle already carries. Its platform is the
 * name of the folder it is in (`payloads/snes/hello.sfc` is `snes`), as the
 * self-test reads a payload's system (`payloadFor`), so the two cannot name
 * different systems for the same file.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { basename, dirname, extname } from 'node:path'
import type { RommRom } from '../../../src/shared/types/romm.ts'

export interface FakeGame {
  romId: number
  /** The file served as the game. */
  path: string
}

interface Served {
  rom: RommRom
  bytes: Buffer
}

/**
 * The games, read once: a payload is small, and a file that changed under a
 * running fake would be served with a digest it no longer has.
 */
export function loadGames(games: readonly FakeGame[]): ReadonlyMap<number, Served> {
  const platforms = new Map<string, number>()
  const served = new Map<number, Served>()
  for (const { romId, path } of games) {
    if (served.has(romId)) throw new Error(`game ${romId} is given twice`)
    const bytes = readFileSync(path)
    const slug = basename(dirname(path))
    if (!platforms.has(slug)) platforms.set(slug, platforms.size + 1)
    served.set(romId, { rom: romOf(romId, path, slug, platforms.get(slug)!, bytes), bytes })
  }
  return served
}

/**
 * Answers `GET /api/roms/{id}` and `GET /api/roms/{id}/content/{fs_name}`, or
 * returns false for any other request.
 *
 * Ranges are answered with a 206, as RomM does for a single-file game, so the
 * download takes its resumable path (`RommClient.supportsRange`).
 */
export function answerGame(
  games: ReadonlyMap<number, Served>,
  req: IncomingMessage,
  res: ServerResponse,
  path: string
): boolean {
  if (req.method !== 'GET') return false
  const page = /^\/api\/roms\/(\d+)$/.exec(path)
  if (page) {
    const game = games.get(Number(page[1]))
    if (!game) notFound(res)
    else send(res, 200, 'application/json', Buffer.from(JSON.stringify(game.rom)))
    return true
  }
  const content = /^\/api\/roms\/(\d+)\/content\/([^/]+)$/.exec(path)
  if (!content) return false
  const game = games.get(Number(content[1]))
  if (!game || safeDecode(content[2]) !== game.rom.fs_name) {
    notFound(res)
    return true
  }
  const { bytes } = game
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')
  if (!range) {
    send(res, 200, 'application/octet-stream', bytes, { 'Accept-Ranges': 'bytes' })
    return true
  }
  const from = Number(range[1])
  const to = Math.min(range[2] ? Number(range[2]) : bytes.length - 1, bytes.length - 1)
  if (from > to) {
    res.writeHead(416, { 'Content-Range': `bytes */${bytes.length}` })
    res.end()
    return true
  }
  send(res, 206, 'application/octet-stream', bytes.subarray(from, to + 1), {
    'Accept-Ranges': 'bytes',
    'Content-Range': `bytes ${from}-${to}/${bytes.length}`
  })
  return true
}

function send(
  res: ServerResponse,
  status: number,
  type: string,
  bytes: Buffer,
  headers: Record<string, string> = {}
): void {
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': bytes.length, ...headers })
  res.end(bytes)
}

function notFound(res: ServerResponse): void {
  send(res, 404, 'application/json', Buffer.from(JSON.stringify({ detail: 'Rom not found' })))
}

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

/**
 * The game as RomM 5.2.0 describes a scanned single-file ROM with no metadata
 * provider: no artwork, no manual, and the digest of what is served, so the
 * download's check passes because the bytes arrived whole.
 */
function romOf(id: number, path: string, slug: string, platformId: number, bytes: Buffer): RommRom {
  const fsName = basename(path)
  const stem = fsName.slice(0, fsName.length - extname(fsName).length)
  const md5 = createHash('md5').update(bytes).digest('hex')
  const sha1 = createHash('sha1').update(bytes).digest('hex')
  return {
    id,
    name: stem,
    slug: stem.toLowerCase().replace(/\W+/g, '-'),
    summary: null,
    platform_id: platformId,
    platform_slug: slug,
    platform_fs_slug: slug,
    platform_display_name: slug,
    fs_name: fsName,
    fs_name_no_ext: stem,
    fs_name_no_tags: stem,
    fs_extension: extname(fsName).slice(1),
    fs_path: slug,
    fs_size_bytes: bytes.length,
    path_cover_small: null,
    path_cover_large: null,
    url_cover: null,
    path_video: null,
    has_manual: false,
    path_manual: null,
    url_manual: null,
    regions: [],
    languages: [],
    tags: [],
    revision: null,
    crc_hash: null,
    md5_hash: md5,
    sha1_hash: sha1,
    has_simple_single_file: true,
    has_nested_single_file: false,
    has_multiple_files: false,
    missing_from_fs: false,
    metadatum: {
      genres: [],
      franchises: [],
      companies: [],
      game_modes: [],
      age_ratings: [],
      player_count: '1',
      first_release_date: null,
      average_rating: null
    },
    hltb_metadata: null,
    ra_id: null,
    merged_ra_metadata: null,
    rom_user: {
      id,
      rom_id: id,
      last_played: null,
      now_playing: false,
      backlogged: false,
      hidden: false,
      rating: 0,
      difficulty: 0,
      completion: 0,
      status: null
    },
    files: [
      {
        id,
        rom_id: id,
        file_name: fsName,
        file_path: slug,
        file_size_bytes: bytes.length,
        full_path: `${slug}/${fsName}`,
        category: null,
        crc_hash: null,
        md5_hash: md5,
        sha1_hash: sha1
      }
    ],
    merged_screenshots: [],
    sibling_roms: [],
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z'
  }
}
