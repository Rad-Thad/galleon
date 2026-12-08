import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { RommClient } from './romm/index.ts'
import type { OfflineCache } from './offline.ts'
import type { InstalledRom, RommPlatform, RommRom, RommRomFile } from '@shared/types'
import { Library } from './library.ts'
import { TOTAL_CAP, type RangeRead } from './pspdisc.ts'
import { RangeRefusedError } from './romm/index.ts'
import type { Safety } from './selftest.ts'
import { DLC_MAX_BYTES, PSP_DLC_CHECK, pspDlcScenario, type PspDlcDeps } from './selftestpspdlc.ts'
import { Store } from './store.ts'

/**
 * `psp.dlc` against a fake server holding the UMD fixture: the title id read
 * by Range, only the DLC fetched and placed on the emulator sandbox's memory
 * stick in the test home, and the player's own uninstall taking it away.
 */

const UMD = gunzipSync(
  readFileSync(join(import.meta.dirname, '../../test/fixtures/psp-disc/umd.iso.gz'))
)
/** The fixture's title id, which names the DLC's folder. */
const TITLE_ID = 'ULUS10041'

let home: string
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'galleon-selftest-pspdlc-')))
})
afterEach(() => {
  rmSync(home, { recursive: true, force: true })
})

function safety(): Safety {
  return {
    serverWritesAttempted: 0,
    deviceIdOnSaveRequests: 0,
    ownerStateChanged: [],
    romsDownloadedBytes: 0,
    romsLeft: 0
  }
}

let nextFile = 100
function file(romId: number, name: string, size: number): RommRomFile {
  return {
    id: nextFile++,
    rom_id: romId,
    file_name: name,
    file_path: `psp/${romId}`,
    file_size_bytes: size,
    full_path: `psp/${romId}/${name}`,
    category: null
  } as unknown as RommRomFile
}

function rom(id: number, files: RommRomFile[]): RommRom {
  return {
    id,
    name: `Game ${id}`,
    fs_name: `Game ${id}`,
    fs_size_bytes: files.reduce((sum, f) => sum + f.file_size_bytes, 0),
    platform_slug: 'psp',
    platform_display_name: 'PlayStation Portable',
    files
  } as unknown as RommRom
}

/** A row with the fixture disc and two DLC files. */
function dlcRow(id = 7): RommRom {
  return rom(id, [
    file(id, 'Game.iso', UMD.length),
    file(id, 'DLC1.EDAT', 3),
    file(id, 'dlc2.edat', 5),
    file(id, 'README.txt', 2)
  ])
}

interface Server {
  rows: RommRom[]
  /** What each file's content is; the disc is the fixture unless named. */
  content?: Record<string, Uint8Array>
  /** Every ranged read, as offset and length. */
  reads: [number, number][]
  fetched: string[]
  /** The rows the fetched files belong to. */
  fetchedRows: number[]
  refuse?: boolean
  /** Fail the download of this file, after writing part of it. */
  failOn?: string
}

function client(server: Server): PspDlcDeps['client'] {
  const platforms = [
    { id: 1, slug: 'psp', fs_slug: 'psp' },
    { id: 2, slug: 'snes', fs_slug: 'snes' }
  ] as RommPlatform[]
  const bytesOf = (f: RommRomFile): Uint8Array =>
    server.content?.[f.file_name] ??
    (f.file_name.endsWith('.iso') ? UMD : new Uint8Array(f.file_size_bytes).fill(f.id % 256))
  return {
    platforms: async () => platforms,
    roms: async (query) => {
      const items = query.platform_ids?.[0] === 1 ? server.rows : [rom(99, [file(99, 'x.sfc', 1)])]
      const page = items.slice(query.offset ?? 0, (query.offset ?? 0) + (query.limit ?? 60))
      return { items: page, total: items.length, limit: query.limit, offset: query.offset } as never
    },
    fileRangeRead:
      (f): RangeRead =>
      async (offset, length) => {
        server.reads.push([offset, length])
        if (server.refuse) throw new RangeRefusedError(200)
        return bytesOf(f).subarray(offset, offset + length)
      },
    downloadRomFile: async (f, destination) => {
      server.fetched.push(f.file_name)
      server.fetchedRows.push(f.rom_id)
      // The real client writes into the folder it is given and makes none, so
      // a folder the scenario has not made fails here as it does on a device.
      if (!existsSync(dirname(destination))) {
        throw Object.assign(new Error(`ENOENT: ${destination}.part`), { code: 'ENOENT' })
      }
      if (server.failOn === f.file_name) {
        writeFileSync(`${destination}.part`, 'x')
        throw new Error('terminated')
      }
      writeFileSync(destination, bytesOf(f))
    }
  }
}

interface Ran {
  result: Awaited<ReturnType<ReturnType<typeof pspDlcScenario>>>
  sums: Safety
  store: Store
  /** The DLC folder as it stood when the uninstall was asked for. */
  seen: string[] | null
}

const stick = (): string => join(home, 'sandbox', 'ppsspp', 'config', 'ppsspp', 'PSP', 'GAME')

async function run(
  server: Server,
  options: {
    installed?: number[]
    signal?: AbortSignal
    uninstall?: (library: Library, romId: number) => Promise<void>
  } = {}
): Promise<Ran> {
  const store = new Store(join(home, 'config'))
  for (const id of options.installed ?? []) {
    store.addInstalled({ romId: id, path: join(home, 'x'), files: [] } as unknown as InstalledRom)
  }
  const offline = { forget: async () => {} } as unknown as OfflineCache
  const library = new Library(store, {} as RommClient, offline, () => null)
  let seen: string[] | null = null
  const sums = safety()
  const result = await pspDlcScenario({
    client: client(server),
    library: {
      uninstall: async (romId) => {
        const folder = join(stick(), TITLE_ID)
        seen = existsSync(folder) ? readdirSync(folder).sort() : null
        await (options.uninstall ?? ((l, id) => l.uninstall(id)))(library, romId)
      }
    },
    store,
    home
  })({
    request: {} as never,
    safety: sums,
    signal: options.signal ?? new AbortController().signal
  })
  return { result, sums, store, seen }
}

function serverOf(rows: RommRom[], extra: Partial<Server> = {}): Server {
  return { rows, reads: [], fetched: [], fetchedRows: [], ...extra }
}

test('the DLC is placed under the disc’s title id in the sandbox, then goes with the game', async () => {
  const s = serverOf([dlcRow()])
  const { result, sums, store, seen } = await run(s)
  assert.ok(!Array.isArray(result))
  assert.equal(result.id, PSP_DLC_CHECK)
  assert.equal(result.result, 'pass', String(result.reason))
  // Only the DLC, and both of its files, whatever case their extension.
  assert.deepEqual(seen, ['DLC1.EDAT', 'dlc2.edat'])
  assert.deepEqual(s.fetched.sort(), ['DLC1.EDAT', 'dlc2.edat'])
  // The disc stayed on the server: a few reads, within the cap.
  const asked = s.reads.reduce((sum, [, length]) => sum + length, 0)
  assert.ok(asked <= TOTAL_CAP, `${asked} bytes`)
  assert.equal(result.metrics.rangeReads, s.reads.length)
  assert.equal(result.metrics.rangeBytes, asked)
  assert.equal(result.metrics.dlcFiles, 2)
  assert.equal(result.metrics.dlcBytes, 8)
  assert.equal(sums.romsDownloadedBytes, 8)
  assert.equal(sums.romsLeft, 0)
  // Gone again: the placed files, the game's fetched folder and its entry.
  assert.equal(existsSync(join(stick(), TITLE_ID)), false)
  assert.equal(existsSync(join(home, 'psp-dlc', '7')), false)
  assert.equal(store.getInstalled(7), undefined)
})

test('the smallest row with a disc and DLC is the one used', async () => {
  const big = dlcRow(8)
  big.fs_size_bytes += 1
  const noDlc = rom(9, [file(9, 'Plain.iso', 10)])
  const compressed = rom(10, [file(10, 'Small.cso', 1), file(10, 'DLC.EDAT', 1)])
  const s = serverOf([big, noDlc, compressed, dlcRow(7)])
  const { result } = await run(s)
  assert.ok(!Array.isArray(result))
  assert.equal(result.result, 'pass', String(result.reason))
  assert.ok(s.fetched.every((name) => name.toLowerCase().endsWith('.edat')))
  assert.equal(s.fetched.length, 2)
  assert.deepEqual(s.fetchedRows, [7, 7])
})

test('with no PSP row carrying DLC it is a skip, and nothing is read', async () => {
  const s = serverOf([rom(9, [file(9, 'Plain.iso', 10)])])
  const { result } = await run(s)
  assert.ok(!Array.isArray(result))
  assert.deepEqual([result.result, result.reason], ['skip', 'no-psp-row-with-dlc'])
  assert.deepEqual([s.reads, s.fetched], [[], []])
})

test('DLC over the cap is a skip before anything is read or fetched', async () => {
  const row = dlcRow()
  row.files[1].file_size_bytes = DLC_MAX_BYTES
  const s = serverOf([row])
  const { result } = await run(s)
  assert.ok(!Array.isArray(result))
  assert.deepEqual([result.result, result.reason], ['skip', 'dlc-too-large'])
  assert.deepEqual([s.reads, s.fetched], [[], []])
})

test('a game already installed is left alone', async () => {
  const s = serverOf([dlcRow()])
  const { result, store } = await run(s, { installed: [7] })
  assert.ok(!Array.isArray(result))
  assert.deepEqual([result.result, result.reason], ['skip', 'already-installed'])
  assert.ok(store.getInstalled(7))
  assert.deepEqual(s.fetched, [])
})

test('a server that does not honour the range fails the check, and nothing is fetched', async () => {
  const s = serverOf([dlcRow()], { refuse: true })
  const { result } = await run(s)
  assert.ok(!Array.isArray(result))
  assert.deepEqual([result.result, result.reason], ['fail', 'range-refused'])
  assert.deepEqual(s.fetched, [])
})

test('a disc that is not a plain image is a skip; a broken one a failure', async () => {
  const notIso = serverOf([dlcRow()], { content: { 'Game.iso': new Uint8Array(64 * 1024) } })
  const skipped = (await run(notIso)).result
  assert.ok(!Array.isArray(skipped))
  assert.deepEqual([skipped.result, skipped.reason], ['skip', 'title-id-not-iso'])
  assert.deepEqual(notIso.fetched, [])

  // The fixture with its PARAM.SFO's magic overwritten.
  const broken = new Uint8Array(UMD)
  const at = Buffer.from(broken).indexOf(Buffer.from('\0PSF'))
  broken.set([0x58, 0x58, 0x58, 0x58], at)
  const failed = (await run(serverOf([dlcRow()], { content: { 'Game.iso': broken } }))).result
  assert.ok(!Array.isArray(failed))
  assert.deepEqual([failed.result, failed.reason], ['fail', 'title-id-not-sfo'])
})

test('a fetch that fails part-way leaves nothing behind', async () => {
  const s = serverOf([dlcRow()], { failOn: 'dlc2.edat' })
  const { result, sums, store } = await run(s)
  assert.ok(!Array.isArray(result))
  assert.deepEqual([result.result, result.reason], ['error', 'dlc-download-failed'])
  assert.equal(existsSync(join(home, 'psp-dlc', '7')), false)
  assert.equal(existsSync(join(stick(), TITLE_ID)), false)
  assert.equal(store.getInstalled(7), undefined)
  assert.equal(sums.romsLeft, 0)
})

test('an uninstall that leaves the DLC fails the check and counts it in safety', async () => {
  const s = serverOf([dlcRow()])
  const { result, sums } = await run(s, {
    // The game's own folder goes, its entry with it, and the DLC stays.
    uninstall: async (library, romId) => {
      rmSync(join(home, 'psp-dlc', String(romId)), { recursive: true, force: true })
      void library
    }
  })
  assert.ok(!Array.isArray(result))
  assert.deepEqual([result.result, result.reason], ['fail', 'not-removed'])
  assert.equal(sums.romsLeft, 1)
})

test('an aborted run fetches nothing', async () => {
  const controller = new AbortController()
  controller.abort()
  const s = serverOf([dlcRow()])
  const { result } = await run(s, { signal: controller.signal })
  assert.ok(!Array.isArray(result))
  assert.deepEqual([result.result, result.reason], ['skip', 'aborted'])
  assert.deepEqual(s.fetched, [])
})
