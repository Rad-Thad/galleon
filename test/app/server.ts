import { createHash } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type {
  RommCollection,
  RommDeviceAuthInit,
  RommDeviceAuthToken,
  RommDevice,
  RommDeviceCreated,
  RommFirmware,
  RommPlatform,
  RommRom,
  RommRomPage,
  RommRomUser,
  RommSave,
  RommTokenResponse,
  RommState,
  RommUser,
  RommVirtualCollection
} from '@shared/types'

/**
 * A RomM that only exists for the duration of a test.
 *
 * Enough of the API to sign in, draw a library, download a game and report a
 * session — which is the path everything else in RomMix hangs off. It is not a
 * reimplementation of RomM and is not trying to be: what it is for is the
 * wiring on RomMix's own side, where a channel renamed in `src/main/ipc/` and
 * not in `src/preload/` lives, and none of that cares whether the answers came
 * from a real server.
 *
 * The bodies are typed as the same `@shared/types` the app reads, so a field
 * this file forgets is a compile error rather than an `undefined` three screens
 * later — and a field RomM renames breaks the fake at the same moment it breaks
 * the client. What it cannot check is whether those types describe RomM at all;
 * that is `src/shared/types/romm.test.ts`, against the real schema.
 *
 * Ranges are answered properly, because a transfer that can be resumed is a
 * different code path in `transfer.ts` from one that cannot, and the resumable
 * one is what a real RomM offers for a single-file game.
 */

/** One request, as the test can ask about it afterwards. */
export interface Asked {
  method: string
  /** Path with the query string, which is most of what RomMix says. */
  path: string
  authorization: string | null
  /** The range asked for, where one was — how a resumed transfer shows itself. */
  range: string | null
  /** The `If-Range` sent with it, where one was. */
  ifRange: string | null
  body: string
}

export interface FakeRomm {
  baseUrl: string
  /**
   * Put a save on the server, as another device would have.
   *
   * `emulator` is what decides whether RomMix will take it: a save tagged for
   * one emulator is never dropped into another's folder, so a tag that does not
   * match is a pull that correctly does nothing.
   */
  holdSave: (save: {
    romId: number
    fileName: string
    emulator: string
    content: string
    /** The slot RomM pairs it under. Omitted, it is a save that pairs with none. */
    slot?: string
    /**
     * A device holding a record of this save older than the save itself: one
     * that took an earlier copy and has not seen this one, which is what has
     * RomM refuse that device's upload under the same name.
     */
    staleFor?: string
  }) => void
  /**
   * Put time already played on the server, as another device would have.
   *
   * Seconds, one call per session: what RomMix draws is the sum, so two of
   * these on one game is the thing worth being able to set up.
   */
  holdPlaySession: (session: { romId: number; seconds: number }) => void
  /**
   * Answer every listing of saves this much later, for a scenario that needs
   * the app caught between asking and hearing back. Zero answers at once.
   */
  slowSaveListings: (ms: number) => void
  /** The same for every listing of games, which is what home's shelves wait on. */
  slowRomListings: (ms: number) => void
  /** The same for the list of platforms, which the Emulators screen waits on. */
  slowPlatformListings: (ms: number) => void
  /** The same for a save state, which RomM keeps at its own endpoint. */
  holdState: (state: { romId: number; fileName: string; emulator: string; content: string }) => void
  /** Saves and states this server was sent, in order. */
  uploaded: {
    kind: 'save' | 'state'
    romId: number
    emulator: string | null
    slot: string | null
    deviceId: string | null
    /** Whether the upload asked RomM to replace a slot another device moved on. */
    overwrite: boolean
    body: string
  }[]
  /** Every request, in order. */
  asked: Asked[]
  /** The token a client must present. See `seedCredentials`. */
  token: string
  /** What the sign-in screen's other two modes need typed into them. */
  signIn: { username: string; password: string }
  /** The access token the password grant hands out, which is not `token`. */
  grantedToken: string
  /** The library it serves, for a test that wants to assert against it. */
  roms: RommRom[]
  /** The platforms it serves, likewise. */
  platforms: RommPlatform[]
  /** The shelves it serves, for a test that wants to assert against them. */
  collections: RommCollection[]
  /** The ones RomM derives from metadata, likewise. */
  virtualCollections: RommVirtualCollection[]
  /** The RomM version it reports, which is what a client shows as the server's. */
  version: string
  /**
   * Play the part of the person approving the code on their phone.
   *
   * Until this is called `/api/auth/device/token` answers as RomM does while
   * nobody has said yes, which is what the screen polls against.
   */
  approvePairing: () => void
  /** The person at RomM says no: polls are answered `access_denied` from now on. */
  denyPairing: () => void
  /** The code the screen should be showing, once pairing has been started. */
  pairing: () => { userCode: string; deviceCode: string } | null
  /**
   * Take the server away, keeping its address.
   *
   * A handheld carried out of the room, rather than a server that has been
   * decommissioned: what makes the offline path worth testing is that it ends,
   * and it can only end if the same address answers again. `close` is the other
   * one — it gives the port up for good.
   */
  goAway: () => Promise<void>
  /** And back into range, on the address it had. */
  comeBack: () => Promise<void>
  /**
   * How much of the slow game goes out, and when.
   *
   * Left alone it runs to the end at the pace `serveSlowly` sets, which is a
   * window, not a state: a scenario that waits for it to be part-way, or back
   * on the wire after something overtook it, is betting that the poll lands
   * inside that window, and on a loaded runner it does not. Held, the transfer
   * stays exactly where it is, connected and `downloading`, until it is let
   * through.
   */
  slowGame: {
    /**
     * Let this many more bytes out, then hold the connection open with
     * nothing more on it. Zero holds it where it is.
     */
    allow: (bytes: number) => void
    /** Back to running to the end at its own pace, which is how it starts. */
    flow: () => void
  }
  /**
   * Answer nothing for this game's content until the returned function is
   * called: a transfer that stays in flight for as long as a test needs the
   * app busy with it.
   */
  holdContent: (romId: number) => () => void
  /**
   * Answer no save upload until the returned function is called. One that
   * arrives while held is never stored and is closed on release: what RomM
   * makes of an upload whose client went away before it was answered.
   */
  holdUploads: () => () => void
  /**
   * Answer no "now playing" mark until the returned function is called, when
   * each held one is answered as usual: a launch that stays in the moment
   * before its emulator runs for as long as a test needs it there.
   */
  holdNowPlaying: () => () => void
  /**
   * Send half of every save asked for and the rest only once the returned
   * function is called: a pull caught in the middle of writing a file, for as
   * long as a test needs it there.
   */
  holdSaveDownloads: () => () => void
  close: () => Promise<void>
}

const VERSION = '5.1.0'
const TOKEN = 'rmm_fake_token_for_tests'

/**
 * What signing in with a username and password produces.
 *
 * A different string from the client token on purpose: the grant is the only
 * thing that could have handed it out, so a request carrying it is a request
 * carrying what the sign-in returned rather than something already on disk.
 */
const PASSWORD_TOKEN = 'rmm_fake_access_token_from_the_password_grant'
const PASSWORD = 'hunter2'

/** The bytes of the one game that can be downloaded, and its digest. */
const ROM_BYTES = Buffer.from('RomMix integration test ROM\n'.repeat(64))
const ROM_MD5 = createHash('md5').update(ROM_BYTES).digest('hex')

/**
 * A game big enough, and served slowly enough, to be caught half-way.
 *
 * Everything else here answers instantly, which is right for a test about what
 * RomMix does with an answer and useless for one about interrupting it: a
 * transfer that is over before the first key press cannot be paused. Two
 * megabytes in small pieces is a couple of seconds — long enough to press
 * something, short enough that nobody waits for it.
 */
const SLOW_ROM_BYTES = Buffer.alloc(2 * 1024 * 1024, 'RomMix slow transfer test\n')
const SLOW_ROM_MD5 = createHash('md5').update(SLOW_ROM_BYTES).digest('hex')

/** How the slow game is broken up, and the pause between pieces. */
const SLOW_CHUNK = 32 * 1024
const SLOW_CHUNK_MS = 30

/**
 * Dribble the bytes out, stopping if the other end goes away.
 *
 * `from` is where a resumed transfer left off, and it is served just as slowly
 * as the first attempt: this is the one game that can be caught in the middle,
 * and a scenario that pauses it, picks it up and then cancels it has to be able
 * to catch it twice.
 */
function serveSlowly(
  res: ServerResponse,
  bytes: Buffer,
  from: number,
  take: (wanted: number) => number
): void {
  const rest = bytes.subarray(from)
  res.writeHead(from > 0 ? 206 : 200, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': rest.length,
    'Accept-Ranges': 'bytes',
    ...(from > 0 ? { 'Content-Range': `bytes ${from}-${bytes.length - 1}/${bytes.length}` } : {})
  })
  let at = 0
  const timer = setInterval(() => {
    if (at >= rest.length) {
      clearInterval(timer)
      res.end()
      return
    }
    // Whatever `FakeRomm.slowGame` allows, which may be nothing this time.
    const size = take(Math.min(SLOW_CHUNK, rest.length - at))
    if (size === 0) return
    res.write(rest.subarray(at, at + size))
    at += size
  }, SLOW_CHUNK_MS)
  // The response, not the request: a GET's request body ends the moment it
  // arrives, so watching that stops the timer before a single chunk goes out.
  // A pause aborts the transfer, and a timer still writing into a closed socket
  // is an unhandled error that takes the fake down with it.
  res.on('close', () => clearInterval(timer))
}

/**
 * A cover, as a picture rather than as a path that answers nothing.
 *
 * A real PNG, because the screens do not merely reference these: `assetUrl`
 * builds a `rommix-img://` URL, the main process answers it through
 * `registerImageProtocol`, and what comes back has to decode or the tile is
 * blank in exactly the way a broken path would be. One pixel is enough to tell
 * those two apart.
 *
 * A different colour per game, derived from its id. Nothing asserts the colour
 * — what it is for is the screenshot a failure leaves behind, where a wall of
 * identical tiles says nothing about which row the highlight is on and a wall
 * of different ones says it at a glance.
 */
function coverPng(romId: number): Buffer {
  // Spread around the wheel by a turn that shares no factor with it, so
  // consecutive ids land nowhere near each other.
  const hue = (romId * 137) % 360
  const [r, g, b] = hueToRgb(hue)

  const chunk = (type: string, body: Buffer): Buffer => {
    const head = Buffer.alloc(8)
    head.writeUInt32BE(body.length, 0)
    head.write(type, 4, 'ascii')
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0)
    return Buffer.concat([head, body, crc])
  }

  const header = Buffer.alloc(13)
  header.writeUInt32BE(1, 0)
  header.writeUInt32BE(1, 4)
  // Eight bits a channel, colour type 2: plain RGB, no palette and no alpha.
  header[8] = 8
  header[9] = 2
  // One scanline, led by the filter byte every PNG row carries.
  const pixels = deflateSync(Buffer.from([0, r, g, b]))

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', pixels),
    chunk('IEND', Buffer.alloc(0))
  ])
}

/** A saturated colour at that angle, which is all the wheel is wanted for. */
function hueToRgb(hue: number): [number, number, number] {
  const section = hue / 60
  const fade = Math.round(255 * (1 - Math.abs((section % 2) - 1)))
  const wheel: [number, number, number][] = [
    [255, fade, 0],
    [fade, 255, 0],
    [0, 255, fade],
    [0, fade, 255],
    [fade, 0, 255],
    [255, 0, fade]
  ]
  return wheel[Math.floor(section) % 6]
}

/** PNG's own CRC, which every chunk carries and no decoder will skip. */
function crc32(bytes: Buffer): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** Where the fake keeps a game's artwork, in the shape RomM's own paths take. */
function coverPath(romId: number, size: 'small' | 'big'): string {
  return `/assets/romm/resources/roms/${romId}/cover/${size}.png`
}

/** And its screenshots, which RomM keys by number under the same game. */
function shotPath(romId: number, index: number): string {
  return `/assets/romm/resources/roms/${romId}/screenshots/${index}.png`
}

/** What How Long To Beat says a matched game takes, in seconds: nine hours. */
const HLTB_MAIN_STORY = 9 * 3600

/**
 * The game RetroAchievements covers, by its id there rather than RomM's — the
 * two are unrelated, and a fake that used one number for both would let a
 * screen matching on the wrong one pass.
 */
const RA_GAME = 900

/**
 * And which RomM game that is: the one the launch scenarios actually play, so
 * that what a session does about achievements can be watched from here.
 */
const RA_ROM = 2

/** The achievements it has, and the one the user has already earned. */
const RA_ACHIEVEMENTS = [
  { ra_id: 11, title: 'First steps', points: 5, order: 0 },
  { ra_id: 12, title: 'Half way', points: 10, order: 1 },
  { ra_id: 13, title: 'All the way', points: 25, order: 2 }
]
const RA_EARNED = '11'

/** Where a badge lives, which is an asset path like any other. */
function badgePath(achievementId: number, locked: boolean): string {
  return `/assets/romm/resources/ra/${achievementId}${locked ? '-lock' : ''}.png`
}

/**
 * The one game the fake has that figure for.
 *
 * One rather than all of them, because the Details tab is as much about the
 * rows it leaves out: a library where every game carried a time would leave
 * nothing to read the absent row off.
 */
const HLTB_ROM = 1

/**
 * The play sessions this server holds, by the game they belong to.
 *
 * Kept as a list rather than a total, which is what RomM does and why the
 * client adds them up: two evenings on two devices are two rows here.
 */
const PLAY_SESSIONS = new Map<number, number[]>()

/** How many screenshots a game with artwork gets. More than one, so the
 * viewer's walk from one to the next has somewhere to go. */
const SHOTS_PER_ROM = 3

/**
 * And where its manual lives, as RomM 5.2.0 hands it out: relative to its
 * resources folder, which its static mount serves under `/assets/romm/resources/`.
 */
function manualPath(platformId: number, romId: number): string {
  return `roms/${platformId}/${romId}/manual/${romId}.pdf`
}

/** How many pages that manual has. More than one, for the same reason. */
const MANUAL_PAGES = 3

/**
 * A manual, as a PDF a real viewer will open.
 *
 * Written out by hand rather than fetched from a fixture, because the only
 * thing that makes this test worth running is that Chromium's own viewer
 * accepts the bytes: a file it refuses draws an empty frame, which is exactly
 * what a wrong content type or a blocked `frame-src` also draws.
 *
 * The oldest shape a PDF can take — one object per page, uncompressed content,
 * a plain cross-reference table — so that nothing here depends on a library.
 * Every offset in that table is counted from the bytes as they are built, which
 * is the one part a reader will not forgive being wrong.
 */
function manualPdf(pages = MANUAL_PAGES): Buffer {
  const objects: string[] = []
  const kids = Array.from({ length: pages }, (_, index) => `${3 + index * 2} 0 R`)

  objects.push('<< /Type /Catalog /Pages 2 0 R >>')
  objects.push(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages} >>`)

  for (let page = 0; page < pages; page += 1) {
    const contents = 4 + page * 2
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
        `/Resources << /Font << /F1 ${3 + pages * 2} 0 R >> >> /Contents ${contents} 0 R >>`
    )
    // Large type in the middle of the page: what this is read back by is a
    // screenshot of a television, where anything smaller is a smudge.
    const text = `BT /F1 48 Tf 72 400 Td (Page ${page + 1} of ${pages}) Tj ET`
    objects.push(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`)
  }

  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')

  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')]
  const offsets: number[] = []
  let at = parts[0].length

  objects.forEach((body, index) => {
    const object = Buffer.from(`${index + 1} 0 obj\n${body}\nendobj\n`)
    offsets.push(at)
    at += object.length
    parts.push(object)
  })

  const table = [
    `xref`,
    `0 ${objects.length + 1}`,
    '0000000000 65535 f ',
    ...offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n `),
    'trailer',
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    'startxref',
    String(at),
    '%%EOF'
  ]
  parts.push(Buffer.from(`${table.join('\n')}\n`))

  return Buffer.concat(parts)
}

/** The bytes of one file of a game made of several. */
function bytesFor(fileName: string): Buffer {
  return Buffer.from(`RomMix integration test — ${fileName}\n`.repeat(16))
}

function platform(id: number, slug: string, name: string, folder = slug): RommPlatform {
  return {
    id,
    slug,
    fs_slug: folder,
    name,
    display_name: name,
    custom_name: null,
    rom_count: 1,
    fs_size_bytes: ROM_BYTES.length,
    url_logo: null,
    missing_from_fs: false
  }
}

function rom(
  id: number,
  name: string,
  host: RommPlatform,
  fsName: string,
  /**
   * Whether RomM has artwork for it.
   *
   * Not every game: a library with a cover for everything cannot tell the
   * screens that draw one apart from the screens that fall back, and the
   * running overlay picks between two entirely different layouts on exactly
   * this. See `RunningOverlay`.
   */
  art = true
): RommRom {
  return {
    id,
    name,
    slug: name.toLowerCase().replace(/\W+/g, '-'),
    summary: `${name}, served by the fake RomM.`,
    platform_id: host.id,
    platform_slug: host.slug,
    platform_fs_slug: host.fs_slug,
    platform_display_name: host.display_name,
    fs_name: fsName,
    fs_name_no_ext: fsName.replace(/\.[^.]+$/, ''),
    fs_name_no_tags: fsName.replace(/\.[^.]+$/, ''),
    fs_extension: fsName.split('.').pop() ?? '',
    fs_path: `${host.fs_slug}/${fsName}`,
    fs_size_bytes: ROM_BYTES.length,
    path_cover_small: art ? coverPath(id, 'small') : null,
    path_cover_large: art ? coverPath(id, 'big') : null,
    url_cover: null,
    path_video: null,
    // Seconds, the unit HowLongToBeat answers in. See `HLTB_ROM`.
    hltb_metadata: id === HLTB_ROM ? { main_story: HLTB_MAIN_STORY } : null,
    // One game, for the same reason the figure above is on one: the tab has to
    // be absent somewhere for its absence to be worth asserting. See `RA_ROM`.
    ra_id: id === RA_ROM ? RA_GAME : null,
    merged_ra_metadata:
      id === RA_ROM
        ? {
            achievements: RA_ACHIEVEMENTS.map((one) => ({
              ra_id: one.ra_id,
              title: one.title,
              description: `${one.title}, as the fake RomM tells it`,
              points: one.points,
              num_awarded: 100,
              num_awarded_hardcore: 10,
              badge_id: String(one.ra_id),
              badge_url: null,
              badge_url_lock: null,
              badge_path: badgePath(one.ra_id, false),
              badge_path_lock: badgePath(one.ra_id, true),
              display_order: one.order,
              type: null
            }))
          }
        : null,
    // On whatever has artwork, so a library has games with a manual and games
    // without — the tab is drawn for one and not the other.
    has_manual: art,
    path_manual: art ? manualPath(host.id, id) : null,
    url_manual: null,
    regions: ['USA'],
    languages: ['en'],
    tags: [],
    revision: null,
    crc_hash: null,
    // The digest of what this server actually serves, so the check in
    // `transfer.ts` passes for the right reason rather than being skipped.
    md5_hash: ROM_MD5,
    sha1_hash: null,
    has_simple_single_file: true,
    has_nested_single_file: false,
    has_multiple_files: false,
    missing_from_fs: false,
    metadatum: {
      genres: ['Platform'],
      franchises: [],
      companies: [],
      game_modes: ['Single player'],
      age_ratings: [],
      player_count: '1',
      first_release_date: Date.UTC(1991, 5, 23),
      average_rating: null
    },
    rom_user: {
      id: id * 100,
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
        id: id * 10,
        rom_id: id,
        file_name: fsName,
        file_path: `${host.fs_slug}/`,
        file_size_bytes: ROM_BYTES.length,
        full_path: `${host.fs_slug}/${fsName}`,
        category: null,
        crc_hash: null,
        md5_hash: ROM_MD5,
        sha1_hash: null
      }
    ],
    merged_screenshots: art
      ? Array.from({ length: SHOTS_PER_ROM }, (_, at) => shotPath(id, at))
      : [],
    // No game in this library is a second dump of another, so nothing here is
    // grouped and every scenario counts the tiles it puts on screen.
    sibling_roms: [],
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z'
  }
}

/**
 * A game RomM holds as several files.
 *
 * Faithful in the part that matters: RomMix asks for these one at a time,
 * through the per-file endpoint, because they are ordinary files on the
 * server's disk. Every version under `schema/` has that endpoint, so this is
 * the path a supported RomM actually takes.
 */
function discSet(id: number, name: string, host: RommPlatform, folder: string): RommRom {
  const parts = [`${folder}.cue`, `${folder} (Track 1).bin`]
  const whole = rom(id, name, host, `${folder}.cue`)
  return {
    ...whole,
    fs_name_no_ext: folder,
    has_simple_single_file: false,
    has_multiple_files: true,
    // No digest on the game itself: what the content endpoint would serve for
    // one of these is an archive, and the hashes RomM holds describe neither
    // that archive nor any one file in it. Each file carries its own below.
    md5_hash: null,
    fs_size_bytes: parts.reduce((sum, part) => sum + bytesFor(part).length, 0),
    files: parts.map((fileName, at) => ({
      id: id * 10 + at,
      rom_id: id,
      file_name: fileName,
      file_path: `${host.fs_slug}/${folder}/`,
      file_size_bytes: bytesFor(fileName).length,
      full_path: `${host.fs_slug}/${folder}/${fileName}`,
      category: null,
      crc_hash: null,
      md5_hash: createHash('md5').update(bytesFor(fileName)).digest('hex'),
      sha1_hash: null
    }))
  }
}

/** A BIOS file the server holds, with the digest of what it will serve. */
function firmware(
  id: number,
  fileName: string,
  verified = true
): { item: RommFirmware; content: Buffer } {
  const content = Buffer.from(`RomMix integration test firmware — ${fileName}\n`)
  return {
    content,
    item: {
      id,
      file_name: fileName,
      file_name_no_ext: fileName.replace(/\.[^.]+$/, ''),
      file_extension: fileName.split('.').pop() ?? '',
      file_size_bytes: content.length,
      is_verified: verified,
      // Checked before the file is allowed to stand: a BIOS that is the wrong
      // bytes is a console that hangs on a black screen, and nothing on the way
      // to that names the file.
      md5_hash: createHash('md5').update(content).digest('hex'),
      missing_from_fs: false,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z'
    }
  }
}

const user: RommUser = {
  id: 1,
  username: 'tester',
  email: null,
  enabled: true,
  role: 'admin',
  oauth_scopes: [],
  // Nothing uploaded, which is what most RomM accounts have: the top bar then
  // asks for the server's own default, served below. It goes through the same
  // authenticated protocol a cover does, and that protocol serves asset paths
  // and refuses everything else — so a shape it turns down is a blank face.
  avatar_path: '',
  // Linked, and one achievement in. Both halves matter: the screen says
  // something different for an account with no RetroAchievements name against
  // it, and a progression with nothing earned cannot tell a badge that is drawn
  // as earned from one that is drawn as locked.
  ra_username: 'tester-on-ra',
  ra_progression: {
    total: 1,
    results: [
      {
        rom_ra_id: RA_GAME,
        max_possible: RA_ACHIEVEMENTS.length,
        num_awarded: 1,
        num_awarded_hardcore: 0,
        // Ids as strings, which is how RomM sends them and the whole reason
        // `achievementsOf` builds its set out of strings.
        earned_achievements: [{ id: RA_EARNED, date: '2026-01-02 21:15:00', date_hardcore: '' }]
      }
    ]
  }
}

/**
 * Answer a content request, honouring a range if one was asked for.
 *
 * The 206 is the point: `RommClient.supportsRange` probes for it before every
 * transfer, and what it answers decides whether the screen offers Pause at all.
 * A fake that always sent 200 would quietly test only the path RomMix takes
 * against an old server.
 */
function serveBytes(req: IncomingMessage, res: ServerResponse, bytes: Buffer): void {
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')
  if (!range) {
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': bytes.length
    })
    res.end(bytes)
    return
  }
  const from = Number(range[1])
  const to = range[2] ? Number(range[2]) : bytes.length - 1
  const slice = bytes.subarray(from, to + 1)
  res.writeHead(206, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': slice.length,
    'Content-Range': `bytes ${from}-${to}/${bytes.length}`
  })
  res.end(slice)
}

/** How the big game is broken up, and the pause between pieces: steady, and slow enough for CI's disks. */
const STEADY_CHUNK = 64 * 1024
const STEADY_CHUNK_MS = 20

/** The entity tag the big game is served under, so a resume can name it. */
export const STEADY_ETAG = '"bigone-1"'

/**
 * A file of `size` zeros, sent at a steady rate for as long as the other end
 * listens. A range with an end, the probe that asks whether the file can be
 * resumed, is answered at once. A range whose `If-Range` names another file
 * is answered whole, as RFC 9110 says.
 */
function serveSteadily(req: IncomingMessage, res: ServerResponse, size: number): void {
  const ifRange = req.headers['if-range']
  const stale = ifRange !== undefined && ifRange !== STEADY_ETAG
  const range = stale ? null : /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')
  const from = range ? Number(range[1]) : 0
  if (range?.[2]) {
    const to = Number(range[2])
    res.writeHead(206, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': to - from + 1,
      'Content-Range': `bytes ${from}-${to}/${size}`,
      ETag: STEADY_ETAG
    })
    res.end(Buffer.alloc(to - from + 1))
    return
  }
  res.writeHead(from > 0 ? 206 : 200, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': size - from,
    'Accept-Ranges': 'bytes',
    ETag: STEADY_ETAG,
    ...(from > 0 ? { 'Content-Range': `bytes ${from}-${size - 1}/${size}` } : {})
  })
  const chunk = Buffer.alloc(STEADY_CHUNK)
  let at = from
  const timer = setInterval(() => {
    if (at >= size) {
      clearInterval(timer)
      res.end()
      return
    }
    const piece = Math.min(STEADY_CHUNK, size - at)
    res.write(piece === STEADY_CHUNK ? chunk : chunk.subarray(0, piece))
    at += piece
  }, STEADY_CHUNK_MS)
  res.on('close', () => clearInterval(timer))
}

export interface FakeRommOptions {
  /**
   * Games on one more platform of their own, generated rather than written out.
   *
   * A library the size of a real one, for a scenario that measures how the
   * screens hold up under it; the games every other scenario names stay as
   * they are beside it. See `BULK_PLATFORM`.
   */
  bulk?: number
  /**
   * A GameCube and a Wii U platform under the slugs RomM gives library folders
   * it matched to nothing, `gc` and `wii-u`: the two whose icons a real server
   * answered 404 for (docs/DEVICE-FACTS.md). This server has no icons at all,
   * so every platform on screen falls back.
   */
  iconless?: boolean
  /**
   * Other devices RomM lists, which is where a save's origin gets its name.
   * None by default: the device a client registers is told its id, not listed.
   */
  devices?: RommDevice[]
  /**
   * A Game Boy Advance platform with one game: a platform the self-test's
   * `download.small` picks its game from, which none of the others is.
   */
  gba?: boolean
  /**
   * A game past the self-test's `MIN_GAME_BYTES`, served steadily and never
   * stored: `download.progress` measures its first seconds and cancels it.
   */
  big?: boolean
}

/** The game `FakeRommOptions.gba` adds, by id. */
export const GBA_ROM = 40

/** The game `FakeRommOptions.big` adds, by id, and its size. */
export const BIG_ROM = 41
export const BIG_ROM_BYTES = 600 * 1024 * 1024

/** The platform `FakeRommOptions.bulk` fills, by id. */
export const BULK_PLATFORM = 5

/** Start it on a port the operating system picks, so tests can run at once. */
export async function startFakeRomm(options: FakeRommOptions = {}): Promise<FakeRomm> {
  const asked: Asked[] = []
  /** Games whose content waits. See `FakeRomm.holdContent`. */
  const contentHeld = new Map<number, Promise<void>>()
  const held: { save: RommSave; content: string }[] = []
  /** States this server holds, seeded by `holdState` or left by a push. */
  const heldStates: { state: RommState; content: string }[] = []
  const uploaded: FakeRomm['uploaded'] = []
  /**
   * Each device's record of each save, as RomM keeps it: save id, then device
   * id, then when that device last took or sent it.
   *
   * What the 409 is decided from (docs/save-sync/SPEC.md section 7), and what
   * a listing that names a device reads back as `device_syncs`.
   */
  const deviceSyncs = new Map<number, Map<string, string>>()
  const recordSync = (saveId: number, deviceId: string): void => {
    const records = deviceSyncs.get(saveId) ?? new Map<string, string>()
    records.set(deviceId, new Date().toISOString())
    deviceSyncs.set(saveId, records)
  }
  /** Whether this device's record of a save is missing or older than the save. */
  const behind = (save: RommSave, deviceId: string): boolean => {
    const record = deviceSyncs.get(save.id)?.get(deviceId)
    return !record || Date.parse(record) < Date.parse(save.updated_at)
  }
  const megadrive = platform(1, 'genesis', 'Sega Mega Drive', 'genesis')
  const gameboy = platform(2, 'gb', 'Game Boy')
  // A Switch game because Eden is the emulator a launch can be tested with:
  // one system, one way to run it, and no core to fetch off the internet
  // first — which is what running a libretro game through RetroArch would do.
  const nintendoSwitch = platform(3, 'switch', 'Nintendo Switch')
  const segacd = platform(4, 'segacd', 'Sega CD')
  /** What the slow game may still send. See `FakeRomm.slowGame`. */
  let slowAllowance = Infinity
  const takeSlowBytes = (wanted: number): number => {
    const size = Math.min(wanted, slowAllowance)
    slowAllowance -= size
    return size
  }
  const slow = { ...rom(5, 'The Long Haul', megadrive, 'longhaul.md') }
  slow.fs_size_bytes = SLOW_ROM_BYTES.length
  slow.md5_hash = SLOW_ROM_MD5
  slow.files = [
    { ...slow.files[0], file_size_bytes: SLOW_ROM_BYTES.length, md5_hash: SLOW_ROM_MD5 }
  ]
  // Held for the Sega CD alone, so a test can tell a platform that needs
  // something from one that does not. The required file and one of the
  // optional ones, verified, and the third as RomM holds a dump it could not
  // match: installing everything leaves it out, and it goes in only once the
  // player has confirmed it.
  const held_firmware = new Map<number, { item: RommFirmware; content: Buffer }[]>([
    [
      4,
      [
        firmware(70, 'bios_CD_U.bin'),
        firmware(71, 'bios_CD_E.bin'),
        firmware(72, 'bios_CD_J.bin', false)
      ]
    ]
  ])
  const roms = [
    rom(1, 'Cave Story MD', megadrive, 'cavestory.md'),
    rom(2, 'Tobu Tobu Girl', gameboy, 'tobutobugirl.gb'),
    // The one without artwork, so both halves of the running overlay are drawn
    // by something: this game gets the panel, and the others get the cover.
    rom(3, 'Test Chamber', nintendoSwitch, 'testchamber.nsp', false),
    discSet(4, 'Disc Adventure', segacd, 'Disc Adventure'),
    slow
  ]
  const platforms = [megadrive, gameboy, nintendoSwitch, segacd]
  if (options.iconless) {
    const gamecube = platform(6, 'gc', 'Nintendo GameCube')
    const wiiu = platform(7, 'wii-u', 'Nintendo Wii U')
    platforms.push(gamecube, wiiu)
    roms.push(rom(30, 'Cube Homebrew', gamecube, 'cubehomebrew.iso'))
    roms.push(rom(31, 'Wii U Homebrew', wiiu, 'wiiuhomebrew.wua'))
  }
  if (options.gba) {
    const gba = platform(8, 'gba', 'Game Boy Advance')
    platforms.push(gba)
    roms.push(rom(GBA_ROM, 'Pocket Homebrew', gba, 'pockethomebrew.gba'))
  }
  if (options.big) {
    const big = { ...rom(BIG_ROM, 'The Big One', megadrive, 'bigone.md') }
    big.fs_size_bytes = BIG_ROM_BYTES
    big.files = [{ ...big.files[0], file_size_bytes: BIG_ROM_BYTES }]
    roms.push(big)
  }
  if (options.bulk) {
    const nes = { ...platform(BULK_PLATFORM, 'nes', 'Nintendo Entertainment System') }
    nes.rom_count = options.bulk
    nes.fs_size_bytes = options.bulk * ROM_BYTES.length
    platforms.push(nes)
    // Ids well clear of the hand-written games, which scenarios name by id.
    for (let n = 1; n <= options.bulk; n += 1)
      roms.push(rom(10_000 + n, `Homebrew ${String(n).padStart(4, '0')}`, nes, `homebrew${n}.nes`))
  }

  /**
   * One shelf somebody made, holding games from two different platforms.
   *
   * Across platforms on purpose: it is the one grouping RomM has that RomMix
   * could not have worked out for itself, and a collection whose games all
   * shared a platform would be indistinguishable from the platform.
   */
  const collections: RommCollection[] = [
    {
      id: 10,
      name: 'Rainy Sunday',
      description: 'Short ones.',
      rom_ids: [1, 2],
      rom_count: 2,
      path_cover_small: null,
      path_cover_large: null,
      path_covers_small: [],
      path_covers_large: [],
      is_virtual: false,
      is_favorite: false
    }
  ]

  /**
   * The shelves RomM works out for itself, which are a different kind of thing.
   *
   * Two of them, and one deliberately empty: a collection with nothing on it is
   * one RomM keeps and the screen drops, so a list where every entry is stocked
   * cannot tell a working filter from a missing one.
   *
   * The id is a string here and a number on a collection somebody made, and it
   * goes to `/api/roms` under a different name — which is the whole reason the
   * two are separate types rather than one with a flag.
   */
  const virtualCollections: RommVirtualCollection[] = [
    {
      id: 'genre/platform',
      type: 'genre',
      name: 'Platform',
      description: 'Derived from what RomM knows about them.',
      rom_ids: [1, 3],
      rom_count: 2,
      path_cover_small: null,
      path_cover_large: null,
      path_covers_small: [],
      path_covers_large: [],
      is_virtual: true,
      is_favorite: false
    },
    {
      id: 'company/nobody',
      type: 'company',
      name: 'Nobody',
      description: 'Derived, and holding nothing.',
      rom_ids: [],
      rom_count: 0,
      path_cover_small: null,
      path_cover_large: null,
      path_covers_small: [],
      path_covers_large: [],
      is_virtual: true,
      is_favorite: false
    }
  ]

  /**
   * The pairing in progress, if a screen has asked for one.
   *
   * A single one rather than a table: there is one device here, and a fake that
   * kept several would be modelling RomM's bookkeeping rather than answering
   * the question a scenario asks it.
   */
  let pairing: {
    userCode: string
    deviceCode: string
    approved: boolean
    denied?: boolean
  } | null = null

  let saveListingDelay = 0
  let romListingDelay = 0
  let platformListingDelay = 0
  /** Uploads waiting while `holdUploads` holds them; null when they flow. */
  let uploadsHeld: ServerResponse[] | null = null
  /** "Now playing" marks waiting while `holdNowPlaying` holds them; null when they flow. */
  let nowPlayingHeld: (() => void)[] | null = null
  /** The second halves of saves `holdSaveDownloads` is holding; null when they flow. */
  let saveDownloadsHeld: (() => void)[] | null = null
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const path = req.url ?? '/'
      const url = new URL(path, 'http://fake')
      asked.push({
        method: req.method ?? 'GET',
        path,
        authorization: req.headers.authorization ?? null,
        range: req.headers.range ?? null,
        ifRange: (req.headers['if-range'] as string | undefined) ?? null,
        body: Buffer.concat(chunks).toString()
      })

      const json = (body: unknown, status = 200): void => {
        res.writeHead(status, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(body))
      }

      if (uploadsHeld && req.method === 'POST' && url.pathname === '/api/saves') {
        uploadsHeld.push(res)
        return
      }
      if (
        nowPlayingHeld &&
        req.method === 'PUT' &&
        /^\/api\/roms\/\d+\/props$/.test(url.pathname) &&
        Buffer.concat(chunks).toString().includes('"now_playing":true')
      ) {
        nowPlayingHeld.push(() => json({}))
        return
      }

      // The one endpoint that answers before there are credentials: it is how
      // the connect screen decides whether an address is a RomM at all.
      if (url.pathname === '/api/heartbeat') return json({ SYSTEM: { VERSION: VERSION } })

      // Pairing is how a client gets a token, so neither of these can be behind
      // one. That is the whole point of the flow: nothing secret is typed on
      // the television.
      if (url.pathname === '/api/auth/device/init') {
        pairing = { userCode: 'WXYZ-1234', deviceCode: 'device-code-for-tests', approved: false }
        const answer: RommDeviceAuthInit = {
          device_code: pairing.deviceCode,
          user_code: pairing.userCode,
          // As RomM 5.2.0 answers it (docs/DEVICE-FACTS.md).
          verification_path: '/pair/device',
          verification_path_complete: `/pair/device?user_code=${pairing.userCode}`,
          expires_in: 600,
          // Seconds between polls. Small, because a scenario waiting out RomM's
          // real interval would be a scenario about waiting.
          interval: 1
        }
        return json(answer)
      }

      if (url.pathname === '/api/auth/device/token') {
        const sent = Buffer.concat(chunks).toString()
        // Checked rather than assumed: the code the screen polls with has to be
        // the one this server issued, or the scenario would go green over a
        // client that sent anything at all.
        if (!pairing || !sent.includes(pairing.deviceCode)) {
          return json({ detail: 'No such device code' }, 400)
        }
        // 428 is what RomM answers while the code is still waiting to be
        // approved, and the client reads it as "not yet" rather than as a
        // failure — see `pollDevicePairing`.
        if (pairing.denied) return json({ detail: 'access_denied' }, 400)
        if (!pairing.approved) return json({ detail: 'Not approved yet' }, 428)
        const answer: RommDeviceAuthToken = {
          access_token: TOKEN,
          device_id: 'paired-device',
          scopes: ['roms.read'],
          expires_at: null
        }
        return json(answer)
      }

      /**
       * The OAuth2 password grant, which is one of the three ways in.
       *
       * Form-encoded rather than JSON, as the grant is specified and as RomM
       * takes it. A refusal is a 401 and nothing else: that is the one status
       * the sign-in screen has its own sentence for, and any other is reported
       * as the server having gone wrong.
       */
      if (url.pathname === '/api/token') {
        const form = new URLSearchParams(Buffer.concat(chunks).toString())
        if (form.get('username') !== user.username || form.get('password') !== PASSWORD) {
          return json({ detail: 'Invalid credentials' }, 401)
        }
        const granted: RommTokenResponse = {
          access_token: PASSWORD_TOKEN,
          expires: 3600,
          refresh_token: 'rmm_fake_refresh_token'
        }
        return json(granted)
      }

      // Everything else is behind a token, so a harness that seeds credentials
      // wrongly fails here rather than three screens later with an empty
      // library and no explanation. Either token is one: what a device was
      // paired with, and what the grant above handed out.
      const bearer = req.headers.authorization
      if (bearer !== `Bearer ${TOKEN}` && bearer !== `Bearer ${PASSWORD_TOKEN}`) {
        return json({ detail: 'Not authenticated' }, 401)
      }

      // Artwork, on the paths the rows above hand out. Authenticated like
      // everything else RomM serves, which is the whole reason the renderer
      // cannot ask for one directly and goes through the main process instead.
      const cover = /^\/assets\/romm\/resources\/roms\/(\d+)\/cover\/(small|big)\.png$/.exec(
        url.pathname
      )
      if (cover) {
        const png = coverPng(Number(cover[1]))
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png.length })
        return res.end(png)
      }

      // The face RomM draws for an account with no picture of its own. An SVG
      // on the real server; the bytes are nobody's business here, only that
      // the path is served and served as an image.
      if (url.pathname === '/assets/default/user.svg') {
        const svg = Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">' +
            '<circle cx="12" cy="9" r="4" /><path d="M4 21a8 8 0 0 1 16 0z" /></svg>'
        )
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Content-Length': svg.length })
        return res.end(svg)
      }

      // Keyed on the game and the shot together, so no two pictures in one
      // set share a colour. Nothing asserts it, for the same reason a cover's
      // colour is not asserted: it is what makes a failure's screenshot say
      // which shot the viewer had reached.
      const shot = /^\/assets\/romm\/resources\/roms\/(\d+)\/screenshots\/(\d+)\.png$/.exec(
        url.pathname
      )
      if (shot) {
        const png = coverPng(Number(shot[1]) * 100 + Number(shot[2]) + 1)
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png.length })
        return res.end(png)
      }

      // The manual, served as the PDF the viewer in the Manual tab opens. The
      // content type is the point of the route: the bytes arrive at Chromium's
      // viewer through the same authenticated protocol as a cover, and a
      // manual sent as an image draws a blank frame and nothing else.
      const manual = /^\/assets\/romm\/resources\/roms\/\d+\/(\d+)\/manual\/\1\.pdf$/.exec(
        url.pathname
      )
      if (manual) {
        const pdf = manualPdf()
        res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': pdf.length })
        return res.end(pdf)
      }

      // The history RomMix adds up. Paged the way RomM pages it, because the
      // client walks the pages and stops on the first short one — a fake that
      // answered with everything at once would never exercise that walk.
      if (url.pathname === '/api/play-sessions' && req.method === 'GET') {
        const romId = Number(url.searchParams.get('rom_id'))
        const limit = Number(url.searchParams.get('limit') ?? 50)
        const offset = Number(url.searchParams.get('offset') ?? 0)
        const all = PLAY_SESSIONS.get(romId) ?? []
        return json(
          all.slice(offset, offset + limit).map((durationMs, index) => ({
            id: offset + index + 1,
            user_id: user.id,
            device_id: 'some-other-device',
            rom_id: romId,
            duration_ms: durationMs
          }))
        )
      }

      // The badges, as pictures: the tab draws two per achievement depending on
      // whether it has been earned, and a path that answers nothing looks the
      // same as a row correctly drawn as locked.
      const badge = /^\/assets\/romm\/resources\/ra\/(\d+)(-lock)?\.png$/.exec(url.pathname)
      if (badge) {
        const png = coverPng(Number(badge[1]) * (badge[2] ? 3 : 7))
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png.length })
        return res.end(png)
      }

      if (url.pathname === '/api/users/me') return json(user)
      if (url.pathname === '/api/platforms') {
        if (platformListingDelay > 0) setTimeout(() => json(platforms), platformListingDelay)
        else json(platforms)
        return
      }
      /**
       * The shelves, and the one RomM makes on its own.
       *
       * A favourite is not a flag on a game — RomM keeps one ordinary
       * collection flagged as the favourites, so the first press of the heart
       * creates one. Multipart, because the create call takes artwork on the
       * same request, with the flags in the query.
       */
      if (url.pathname === '/api/collections') {
        if (req.method !== 'POST') return json(collections)
        const name = /name="name"\r\n\r\n([^\r]*)/.exec(Buffer.concat(chunks).toString())?.[1]
        const made: RommCollection = {
          id: 20 + collections.length,
          name: name ?? 'Untitled',
          description: '',
          rom_ids: [],
          rom_count: 0,
          path_cover_small: null,
          path_cover_large: null,
          path_covers_small: [],
          path_covers_large: [],
          is_virtual: false,
          // Stored as the create call gives it, the way RomM stores it: the
          // name has no say.
          is_favorite: url.searchParams.get('is_favorite') === 'true'
        }
        collections.push(made)
        return json(made)
      }

      /**
       * A game put on a shelf, or taken off it.
       *
       * Two verbs on one path — POST to add, DELETE to remove — which is a
       * shape easy to get the wrong way round and impossible to notice from
       * the screen, since it draws what it believes rather than what the
       * server did. So the shelf here really changes, and the dialog is read
       * back from it.
       */
      const shelfRoms = /^\/api\/collections\/(\d+)\/roms$/.exec(url.pathname)
      if (shelfRoms) {
        const shelf = collections.find((one) => one.id === Number(shelfRoms[1]))
        if (!shelf) return json({ detail: 'No such collection' }, 404)
        const { rom_ids: ids = [] } = JSON.parse(Buffer.concat(chunks).toString() || '{}') as {
          rom_ids?: number[]
        }
        for (const id of ids) {
          const at = shelf.rom_ids.indexOf(id)
          if (req.method === 'DELETE') {
            if (at >= 0) shelf.rom_ids.splice(at, 1)
          } else if (at < 0) {
            shelf.rom_ids.push(id)
          }
        }
        shelf.rom_count = shelf.rom_ids.length
        return json(shelf)
      }
      if (url.pathname === '/api/collections/virtual') return json(virtualCollections)
      if (url.pathname === '/api/devices') {
        // A client that paired arrives holding an id; one signed in with a
        // token registers for one before its first push. Both end up naming a
        // device on an upload, and a list is not an answer to the second.
        if (req.method === 'POST') {
          return json({ device_id: 'a-registered-device' } satisfies RommDeviceCreated)
        }
        return json(options.devices ?? ([] as RommDevice[]))
      }
      if (url.pathname === '/api/firmware') {
        const wanted = url.searchParams.get('platform_id')
        const all = [...held_firmware.values()].flat()
        const forPlatform = wanted ? (held_firmware.get(Number(wanted)) ?? []) : all
        return json(forPlatform.map((one) => one.item))
      }

      const firmwareContent = /^\/api\/firmware\/(\d+)\/content\//.exec(url.pathname)
      if (firmwareContent) {
        const found = [...held_firmware.values()]
          .flat()
          .find((one) => one.item.id === Number(firmwareContent[1]))
        if (!found) return json({ detail: 'No such firmware' }, 404)
        return serveBytes(req, res, found.content)
      }
      const saveContent = /^\/api\/saves\/(\d+)\/content$/.exec(url.pathname)
      if (saveContent) {
        const found = held.find((one) => one.save.id === Number(saveContent[1]))
        if (!found) return json({ detail: 'No such save' }, 404)
        const bytes = Buffer.from(found.content)
        if (saveDownloadsHeld) {
          const half = Math.floor(bytes.length / 2)
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': bytes.length
          })
          res.write(bytes.subarray(0, half))
          saveDownloadsHeld.push(() => res.end(bytes.subarray(half)))
          return
        }
        return serveBytes(req, res, bytes)
      }
      // RomM's record that a device holds a save; this server keeps none, so
      // the request itself is what a test reads.
      const saveDownloaded = /^\/api\/saves\/(\d+)\/downloaded$/.exec(url.pathname)
      if (saveDownloaded && req.method === 'POST') {
        const found = held.find((one) => one.save.id === Number(saveDownloaded[1]))
        if (!found) return json({ detail: 'No such save' }, 404)
        const { device_id: deviceId } = JSON.parse(Buffer.concat(chunks).toString() || '{}') as {
          device_id?: string
        }
        if (deviceId) recordSync(found.save.id, deviceId)
        return json(found.save)
      }

      // The same for a state, on its own path: RomM keeps the two kinds apart
      // all the way down, and a pull that asked for a state where saves live
      // would come back with somebody else's file.
      const stateContent = /^\/api\/states\/(\d+)\/content$/.exec(url.pathname)
      if (stateContent) {
        const found = heldStates.find((one) => one.state.id === Number(stateContent[1]))
        if (!found) return json({ detail: 'No such state' }, 404)
        return serveBytes(req, res, Buffer.from(found.content))
      }

      if (url.pathname === '/api/saves') {
        // Uploaded rather than listed. A session that wrote something ends with
        // a multipart POST here, and answering it is what lets the push be
        // asserted rather than merely not crashing.
        if (req.method === 'POST') {
          const romId = Number(url.searchParams.get('rom_id') ?? 0)
          const slot = url.searchParams.get('slot')
          const deviceId = url.searchParams.get('device_id')
          const overwrite = url.searchParams.get('overwrite') === 'true'
          const body = Buffer.concat(chunks).toString()
          const fileName = /filename="([^"]*)"/.exec(body)?.[1] ?? 'uploaded'
          const content = /\r\n\r\n([\s\S]*?)\r\n--/.exec(body)?.[1] ?? ''

          /**
           * RomM 5.2.0's refusal, before anything is written: the newest save in
           * the slot is one this device has no record of, or an older record
           * than the save itself (docs/save-sync/SPEC.md section 7). Without a
           * slot only an existing, older record refuses. Never with `overwrite`.
           */
          const mine = held.filter((one) => one.save.rom_id === romId)
          const newest = (
            slot
              ? mine.filter((one) => one.save.slot === slot)
              : mine.filter((one) => one.save.file_name === fileName)
          ).sort((a, b) => b.save.updated_at.localeCompare(a.save.updated_at))[0]
          if (!overwrite && deviceId && newest) {
            const refused = slot
              ? behind(newest.save, deviceId)
              : deviceSyncs.get(newest.save.id)?.has(deviceId) === true &&
                behind(newest.save, deviceId)
            if (refused) return json({ detail: 'Save conflict: another device moved it on' }, 409)
          }

          uploaded.push({
            kind: 'save',
            romId,
            emulator: url.searchParams.get('emulator'),
            slot,
            deviceId,
            overwrite,
            body
          })
          const saved: RommSave = {
            id: 900 + asked.length,
            rom_id: romId,
            user_id: user.id,
            file_name: overwrite ? fileName : 'uploaded',
            file_name_no_ext: overwrite ? fileName.replace(/\.[^.]+$/, '') : 'uploaded',
            file_extension: overwrite ? (fileName.split('.').pop() ?? '') : '',
            file_size_bytes: overwrite ? Buffer.byteLength(content) : 0,
            download_path: overwrite ? fileName : 'uploaded',
            emulator: url.searchParams.get('emulator'),
            slot,
            content_hash: createHash('md5').update(content).digest('hex'),
            origin_device_id: deviceId,
            created_at: overwrite ? new Date().toISOString() : '2026-01-01T00:00:00Z',
            updated_at: overwrite ? new Date().toISOString() : '2026-01-01T00:00:00Z'
          }
          /**
           * Only a chosen overwrite is kept, as RomM keeps it, so the conflict
           * it settled stays settled: a slot is a history and takes a new copy,
           * and a save under no slot is one file that a same-named upload
           * replaces in place.
           *
           * Every other upload is answered and not listed back. Kept, it would
           * carry the moment it arrived as its time, and a scenario that writes
           * the save again a moment later would find the two within the sync
           * tolerance and read them as the same copy.
           */
          if (overwrite && !slot && newest) {
            Object.assign(newest.save, { ...saved, id: newest.save.id })
            newest.content = content
            if (deviceId) recordSync(newest.save.id, deviceId)
            return json(newest.save)
          }
          if (overwrite) {
            held.push({ save: saved, content })
            if (deviceId) recordSync(saved.id, deviceId)
          }
          return json(saved)
        }
        const romId = Number(url.searchParams.get('rom_id') ?? 0)
        const asking = url.searchParams.get('device_id')
        const listing = (body: unknown): void => {
          if (saveListingDelay > 0) setTimeout(() => json(body), saveListingDelay)
          else json(body)
        }
        return listing(
          held
            .filter((one) => one.save.rom_id === romId)
            .map((one) =>
              asking
                ? {
                    ...one.save,
                    device_syncs: [
                      {
                        device_id: asking,
                        device_name: null,
                        last_synced_at:
                          deviceSyncs.get(one.save.id)?.get(asking) ?? one.save.updated_at,
                        is_untracked: false,
                        is_current: !behind(one.save, asking)
                      }
                    ]
                  }
                : one.save
            )
        )
      }
      /**
       * States, which are the other half of what a session leaves behind.
       *
       * Their own endpoint rather than a flag on a save — RomM keeps the two
       * apart all the way down, and a push sends each to its own path. What
       * arrives here is listed back, so a scenario that sends one can see the
       * server holding it afterwards.
       */
      if (url.pathname === '/api/states') {
        const romId = Number(url.searchParams.get('rom_id') ?? 0)
        if (req.method !== 'POST') {
          return json(
            heldStates.filter((one) => one.state.rom_id === romId).map((one) => one.state)
          )
        }
        uploaded.push({
          kind: 'state',
          romId,
          emulator: url.searchParams.get('emulator'),
          // States carry none: RomM keeps no slot for them.
          slot: null,
          deviceId: url.searchParams.get('device_id'),
          overwrite: false,
          body: Buffer.concat(chunks).toString()
        })
        const kept: RommState = {
          id: 950 + heldStates.length,
          rom_id: romId,
          user_id: user.id,
          file_name: 'uploaded',
          file_name_no_ext: 'uploaded',
          file_extension: '',
          file_size_bytes: 0,
          download_path: 'uploaded',
          emulator: url.searchParams.get('emulator'),
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z'
        }
        // Kept without its bytes: what a scenario asserts about an upload is
        // in `uploaded`, and nothing pulls a state back down that this device
        // has just sent up.
        heldStates.push({ state: kept, content: '' })
        return json(kept)
      }

      /**
       * Saves and states taken off the server.
       *
       * A POST with a list rather than a DELETE per id, which is RomM's own
       * shape — see `RommClient.deleteSaves`. The ids are read back out rather
       * than ignored, so a screen that deleted the wrong one is a scenario that
       * finds the wrong one still here.
       */
      if (url.pathname === '/api/saves/delete' || url.pathname === '/api/states/delete') {
        const sent = Buffer.concat(chunks).toString()
        const { saves = [], states = [] } = JSON.parse(sent || '{}') as {
          saves?: number[]
          states?: number[]
        }
        for (const id of [...saves, ...states]) {
          const at = held.findIndex((one) => one.save.id === id)
          if (at >= 0) held.splice(at, 1)
          const state = heldStates.findIndex((one) => one.state.id === id)
          if (state >= 0) heldStates.splice(state, 1)
        }
        return json({})
      }

      if (url.pathname === '/api/roms') {
        const limit = Number(url.searchParams.get('limit') ?? 60)
        const offset = Number(url.searchParams.get('offset') ?? 0)
        const wanted = url.searchParams.getAll('platform_ids').map(Number)
        const shelf = url.searchParams.get('collection_id')
        const derived = url.searchParams.get('virtual_collection_id')
        // The favourites shelf under another name: RomM answers this by the
        // collection it derives `is_favorite` from, so a library with no such
        // collection answers with nothing rather than with everything.
        const favourites = url.searchParams.get('favorite') === 'true'
        const onShelf = shelf
          ? (collections.find((one) => one.id === Number(shelf))?.rom_ids ?? [])
          : derived
            ? (virtualCollections.find((one) => one.id === derived)?.rom_ids ?? [])
            : favourites
              ? (collections.find((one) => one.is_favorite)?.rom_ids ?? [])
              : null
        const narrowed = onShelf
          ? roms.filter((one) => onShelf.includes(one.id))
          : wanted.length
            ? roms.filter((one) => wanted.includes(one.platform_id))
            : roms
        // Substring and case-insensitive, which is what RomM does with it and
        // what a screen typing a word at a time depends on. A ROM RomM has not
        // named matches nothing, rather than matching everything.
        const term = url.searchParams.get('search_term')?.toLowerCase()
        const matching = term
          ? narrowed.filter((one) => (one.name ?? '').toLowerCase().includes(term))
          : narrowed
        const page: RommRomPage = {
          items: matching.slice(offset, offset + limit),
          total: matching.length,
          limit,
          offset
        }
        if (romListingDelay > 0) setTimeout(() => json(page), romListingDelay)
        else json(page)
        return
      }

      const content = /^\/api\/roms\/(\d+)\/content\//.exec(url.pathname)
      if (content) {
        const found = roms.find((one) => one.id === Number(content[1]))
        if (!found) return json({ detail: 'No such ROM' }, 404)
        const waiting = contentHeld.get(found.id)
        if (waiting) {
          void waiting.then(() => serveBytes(req, res, ROM_BYTES))
          return
        }
        if (found.id === BIG_ROM) return serveSteadily(req, res, BIG_ROM_BYTES)
        if (found.id !== 5) return serveBytes(req, res, ROM_BYTES)
        // The probe that asks whether this can be resumed wants one byte rather
        // than two megabytes of it, and is answered at once. Everything else is
        // a transfer, including one picking itself up from where it stopped,
        // and every transfer of this game is slow. See `serveSlowly`.
        const askedFor = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')
        if (askedFor && askedFor[2]) return serveBytes(req, res, SLOW_ROM_BYTES)
        return serveSlowly(res, SLOW_ROM_BYTES, Number(askedFor?.[1] ?? 0), takeSlowBytes)
      }

      const fileContent = /^\/api\/roms\/(\d+)\/files\/content\/(.+)$/.exec(url.pathname)
      if (fileContent) {
        const wanted = Number(fileContent[1])
        const file = roms.flatMap((one) => one.files).find((one) => one.id === wanted)
        if (!file) return json({ detail: 'No such file' }, 404)
        // Its own bytes, keyed by the file's id rather than the game's — which
        // is what the per-file endpoint is, and what makes each file's hash
        // check mean something.
        return serveBytes(req, res, file.rom_id === 4 ? bytesFor(file.file_name) : ROM_BYTES)
      }

      const one = /^\/api\/roms\/(\d+)$/.exec(url.pathname)
      if (one) {
        const found = roms.find((entry) => entry.id === Number(one[1]))
        return found ? json(found) : json({ detail: 'No such ROM' }, 404)
      }

      // Written to, and answered without keeping anything: what these are here
      // for is that RomMix sends them at all, and with a body RomM would take.
      /**
       * What the player has said about a game, kept rather than acknowledged.
       *
       * A patch in all but name: RomMix sends the one property it is changing
       * and expects the rest left alone, so a fake that replaced the object
       * would let a screen resetting a rating while marking a game finished
       * pass unnoticed.
       */
      const props = /^\/api\/roms\/(\d+)\/props$/.exec(url.pathname)
      if (props) {
        const found = roms.find((entry) => entry.id === Number(props[1]))
        if (!found) return json({ detail: 'No such ROM' }, 404)
        const patch = JSON.parse(Buffer.concat(chunks).toString() || '{}') as Partial<RommRomUser>
        found.rom_user = { ...found.rom_user, ...patch }
        return json(found.rom_user)
      }
      if (url.pathname === '/api/play-sessions') return json({})

      return json({ detail: `the fake RomM has no ${url.pathname}` }, 404)
    })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    asked,
    platforms,
    uploaded,
    slowSaveListings: (ms) => {
      saveListingDelay = ms
    },
    slowRomListings: (ms) => {
      romListingDelay = ms
    },
    slowPlatformListings: (ms) => {
      platformListingDelay = ms
    },
    holdPlaySession: ({ romId, seconds }) => {
      PLAY_SESSIONS.set(romId, [...(PLAY_SESSIONS.get(romId) ?? []), seconds * 1000])
    },
    holdSave: ({ romId, fileName, emulator, content, slot, staleFor }) => {
      if (staleFor) {
        deviceSyncs.set(
          500 + held.length,
          new Map([[staleFor, new Date(Date.now() - 3_600_000).toISOString()]])
        )
      }
      held.push({
        content,
        save: {
          id: 500 + held.length,
          rom_id: romId,
          user_id: user.id,
          file_name: fileName,
          file_name_no_ext: fileName.replace(/\.[^.]+$/, ''),
          file_extension: fileName.split('.').pop() ?? '',
          file_size_bytes: Buffer.byteLength(content),
          download_path: fileName,
          emulator,
          slot: slot ?? null,
          // As RomM states it: md5 of what it holds, which is what lets a client
          // tell a save it already has from one it needs.
          content_hash: createHash('md5').update(content).digest('hex'),
          // Another device's, which is what makes it worth bringing down.
          origin_device_id: 'some-other-device',
          created_at: '2026-01-01T00:00:00Z',
          // A minute ago rather than this instant. A pulled file is stamped
          // with this, and two stamps within `SYNC_TOLERANCE_MS` are the same
          // file — so a copy held at "now" is one a scenario cannot then get
          // ahead of without waiting out the tolerance.
          updated_at: new Date(Date.now() - 60_000).toISOString()
        }
      })
    },
    holdState: ({ romId, fileName, emulator, content }) => {
      heldStates.push({
        content,
        state: {
          id: 800 + heldStates.length,
          rom_id: romId,
          user_id: user.id,
          file_name: fileName,
          file_name_no_ext: fileName.replace(/\.[^.]+$/, ''),
          file_extension: fileName.split('.').pop() ?? '',
          file_size_bytes: Buffer.byteLength(content),
          download_path: fileName,
          emulator,
          created_at: '2026-01-01T00:00:00Z',
          // Older than this instant, for the reason `holdSave` gives.
          updated_at: new Date(Date.now() - 60_000).toISOString()
        }
      })
    },
    token: TOKEN,
    signIn: { username: user.username, password: PASSWORD },
    grantedToken: PASSWORD_TOKEN,
    version: VERSION,
    slowGame: {
      allow: (bytes) => {
        slowAllowance = bytes
      },
      flow: () => {
        slowAllowance = Infinity
      }
    },
    holdUploads: () => {
      const waiting: ServerResponse[] = []
      uploadsHeld = waiting
      return () => {
        if (uploadsHeld === waiting) uploadsHeld = null
        for (const res of waiting) res.destroy()
      }
    },
    holdNowPlaying: () => {
      const waiting: (() => void)[] = []
      nowPlayingHeld = waiting
      return () => {
        if (nowPlayingHeld === waiting) nowPlayingHeld = null
        for (const answer of waiting) answer()
      }
    },
    holdSaveDownloads: () => {
      const waiting: (() => void)[] = []
      saveDownloadsHeld = waiting
      return () => {
        if (saveDownloadsHeld === waiting) saveDownloadsHeld = null
        for (const finish of waiting) finish()
      }
    },
    holdContent: (romId) => {
      let release = (): void => undefined
      contentHeld.set(
        romId,
        new Promise<void>((resolve) => {
          release = () => {
            contentHeld.delete(romId)
            resolve()
          }
        })
      )
      return () => release()
    },
    approvePairing: () => {
      if (pairing) pairing.approved = true
    },
    denyPairing: () => {
      if (pairing) pairing.denied = true
    },
    pairing: () =>
      pairing ? { userCode: pairing.userCode, deviceCode: pairing.deviceCode } : null,
    roms,
    collections,
    virtualCollections,
    goAway: () =>
      new Promise<void>((resolve, reject) =>
        server.close((cause) => (cause ? reject(cause) : resolve()))
      ),
    comeBack: () =>
      new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        // The same port it had. Nothing else was listening on it a moment ago,
        // and RomMix is still holding the address in its settings — which is
        // the whole of what "back in range" means to it.
        server.listen(port, '127.0.0.1', () => {
          server.removeListener('error', reject)
          resolve()
        })
      }),
    close: () =>
      new Promise<void>((resolve, reject) => {
        if (!server.listening) return resolve()
        server.close((cause) => (cause ? reject(cause) : resolve()))
      })
  }
}

/** What a downloaded game should hash to, for a test that checks the file. */
export const ROM_CONTENT = ROM_BYTES
