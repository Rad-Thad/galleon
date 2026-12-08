import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { EMULATORS, supportsSystem } from '@config/emulators'
import type {
  InstalledRom,
  RommPlatform,
  RommRom,
  RommRomFile,
  RommRomPage,
  RomQuery
} from '@shared/types'
import { hasMorePages } from '@shared/types'
import { extrasAmong, extrasRoot, placeGameExtras } from './gameextras.ts'
import { log } from './log.ts'
import { readDiscId, type RangeRead } from './pspdisc.ts'
import { RangeRefusedError } from './romm/index.ts'
import type { DownloadProgress } from './romm/transfer.ts'
import type { CheckResult, Scenario } from './selftest.ts'
import { sandboxFolders } from './selftestsandbox.ts'

/**
 * `psp.dlc` (M6-06): a PSP game's DLC goes where the emulator reads it, under
 * the title id of the game's own disc, and goes again with the game.
 *
 * The disc stays on the server: its title id is read from its PARAM.SFO by a
 * few capped Range reads, which is the point of reading it that way, and only
 * the DLC files come down, into the test home. They are placed in the
 * emulator's sandbox below the test home, as a sandboxed launch places them,
 * and the game is then uninstalled as the player would, which has to take
 * them away again. Nothing reaches the owner's own memory stick.
 */

export const PSP_DLC_CHECK = 'psp.dlc'

const SYSTEM = 'psp'

/** The disc images a title id can be read from; a compressed one cannot. */
const DISC_EXTENSIONS = new Set(['.iso'])

/**
 * The most DLC a run may fetch. The self-test reads the owner's real library,
 * and a nightly that pulls a large add-on costs the owner's bandwidth and the
 * run's budget.
 */
export const DLC_MAX_BYTES = 64 * 1024 * 1024

/** How many listings a page asks for while looking for the row. */
const PAGE = 250

/** Where the DLC is fetched to, below the test home. */
const FOLDER = 'psp-dlc'

export interface PspDlcDeps {
  client: {
    platforms(): Promise<RommPlatform[]>
    roms(query: RomQuery): Promise<RommRomPage>
    fileRangeRead(file: RommRomFile): RangeRead
    downloadRomFile(
      file: RommRomFile,
      destination: string,
      onProgress: (progress: DownloadProgress) => void,
      signal: AbortSignal
    ): Promise<void>
  }
  library: { uninstall(romId: number): Promise<void> }
  store: {
    getInstalled(romId: number): InstalledRom | undefined
    addInstalled(entry: InstalledRom): void
  }
  /** The test home. Nothing is written outside it. */
  home: string
}

interface Candidate {
  rom: RommRom
  disc: RommRomFile
  dlc: RommRomFile[]
}

/** A row's disc and its DLC files, or null when it has not both. */
function candidateOf(rom: RommRom, extensions: readonly string[]): Candidate | null {
  const files = rom.files ?? []
  const disc = files.find((file) => DISC_EXTENSIONS.has(extname(file.file_name).toLowerCase()))
  const dlc = files.filter((file) => extensions.includes(extname(file.file_name).toLowerCase()))
  return disc && dlc.length > 0 ? { rom, disc, dlc } : null
}

/** The smallest PSP row that carries both a disc image and DLC. */
export async function smallestDlcRow(
  client: PspDlcDeps['client'],
  extensions: readonly string[]
): Promise<Candidate | null> {
  const platforms = (await client.platforms()).filter(
    (platform) => platform.slug === SYSTEM || platform.fs_slug === SYSTEM
  )
  let best: Candidate | null = null
  for (const platform of platforms) {
    for (let offset = 0; ; offset += PAGE) {
      const page = await client.roms({ platform_ids: [platform.id], limit: PAGE, offset })
      for (const rom of page.items) {
        const candidate = candidateOf(rom, extensions)
        if (candidate && (best === null || rom.fs_size_bytes < best.rom.fs_size_bytes)) {
          best = candidate
        }
      }
      if (!hasMorePages(page)) break
    }
  }
  return best
}

function inside(home: string, path: string): boolean {
  const rel = relative(resolve(home), resolve(path))
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false
  )
}

/** `read`, counting the requests and the bytes asked for. */
function counted(read: RangeRead, spent: { reads: number; bytes: number }): RangeRead {
  return async (offset, length) => {
    spent.reads += 1
    spent.bytes += length
    return read(offset, length)
  }
}

export function pspDlcScenario(deps: PspDlcDeps): Scenario {
  return async ({ safety, signal }) => {
    const result = (
      outcome: CheckResult['result'],
      reason: string | null,
      metrics: CheckResult['metrics'] = {}
    ): CheckResult => ({
      id: PSP_DLC_CHECK,
      result: outcome,
      metrics,
      thresholds: { maxDlcBytes: DLC_MAX_BYTES },
      reason,
      evidence: []
    })

    // Whichever emulator the configuration says takes a PSP game's extras.
    const descriptor = EMULATORS.find(
      (candidate) => candidate.extras && supportsSystem(candidate, SYSTEM)
    )
    const rule = descriptor?.extras
    if (!descriptor || !rule) return result('skip', 'no-emulator-takes-extras')
    const folders = sandboxFolders(deps.home, descriptor.id)
    const root = extrasRoot(rule, { configDir: folders.config, dataDir: folders.data })
    if (!root || !inside(deps.home, root)) return result('skip', 'no-sandbox-folder')

    let row: Candidate | null
    try {
      row = await smallestDlcRow(deps.client, rule.extensions)
    } catch (cause) {
      log.info('selftest', 'listing the PSP games failed', { cause })
      return result('error', 'listing-failed')
    }
    if (row === null) return result('skip', 'no-psp-row-with-dlc')
    const { rom, disc, dlc } = row
    const dlcBytes = dlc.reduce((sum, file) => sum + file.file_size_bytes, 0)
    const metrics: CheckResult['metrics'] = { dlcFiles: dlc.length, dlcBytes }
    // Judged by the sizes RomM lists, before anything is fetched.
    if (dlcBytes > DLC_MAX_BYTES) return result('skip', 'dlc-too-large', metrics)
    // A game already here is not one this run may take away afterwards.
    if (deps.store.getInstalled(rom.id)) return result('skip', 'already-installed', metrics)
    if (signal.aborted) return result('skip', 'aborted', metrics)

    const spent = { reads: 0, bytes: 0 }
    let titleId: string
    try {
      const id = await readDiscId(counted(deps.client.fileRangeRead(disc), spent))
      Object.assign(metrics, { rangeReads: spent.reads, rangeBytes: spent.bytes })
      if (!id.ok) {
        // A disc that is not a plain image has no title id to read; any other
        // reason is a disc the reader should have understood.
        return id.reason === 'not-iso'
          ? result('skip', 'title-id-not-iso', metrics)
          : result('fail', `title-id-${id.reason}`, metrics)
      }
      titleId = id.titleId
    } catch (cause) {
      Object.assign(metrics, { rangeReads: spent.reads, rangeBytes: spent.bytes })
      if (cause instanceof RangeRefusedError) return result('fail', 'range-refused', metrics)
      log.info('selftest', 'reading the title id failed', { cause })
      return result('error', 'title-id-read-failed', metrics)
    }

    const gameDir = join(deps.home, FOLDER, String(rom.id))
    const names = dlc.map((file) => basename(file.file_name))
    let recorded = false
    const outcome = await (async (): Promise<[CheckResult['result'], string | null]> => {
      try {
        // The client writes into the folder it is given and makes none, which
        // the download queue allows for too; see `DownloadManager`.
        await mkdir(gameDir, { recursive: true })
        for (const file of dlc) {
          if (signal.aborted) return ['skip', 'aborted']
          await deps.client.downloadRomFile(
            file,
            join(gameDir, basename(file.file_name)),
            () => {},
            signal
          )
          safety.romsDownloadedBytes += file.file_size_bytes
        }
      } catch (cause) {
        log.info('selftest', 'fetching the DLC failed', { cause })
        return signal.aborted ? ['skip', 'aborted'] : ['error', 'dlc-download-failed']
      }
      // Recorded as a downloaded game is, so the uninstall below is the one
      // the player's own goes through.
      deps.store.addInstalled({
        romId: rom.id,
        name: rom.name ?? rom.fs_name,
        path: gameDir,
        launchPath: join(gameDir, basename(disc.file_name)),
        coverPath: null,
        files: [...names].sort(),
        system: SYSTEM,
        platformName: rom.platform_display_name ?? SYSTEM,
        sizeBytes: dlcBytes,
        installedAt: new Date().toISOString(),
        isDirectory: true,
        emulatorId: descriptor.id
      })
      recorded = true
      const placed = await placeGameExtras({
        index: deps.store,
        romId: rom.id,
        rule,
        root,
        launchPath: join(gameDir, basename(disc.file_name)),
        folder: titleId
      }).catch((cause: unknown) => {
        log.info('selftest', 'placing the DLC failed', { cause })
        return null
      })
      if (!placed?.ok) return ['fail', placed ? `not-placed-${placed.reason}` : 'not-placed']
      const folder = join(root, titleId)
      const there = (await readdir(folder).catch(() => [] as string[])).sort()
      // Only the DLC: the disc and nothing else of the game's.
      if (JSON.stringify(there) !== JSON.stringify(extrasAmong(names, rule).sort())) {
        return ['fail', 'wrong-files-placed']
      }
      for (const name of there) {
        const [copy, fetched] = await Promise.all([
          stat(join(folder, name)),
          stat(join(gameDir, name))
        ])
        if (copy.size !== fetched.size) return ['fail', 'placed-copy-differs']
      }
      return ['pass', null]
    })()

    // Whatever the outcome: the game goes as the player's uninstall takes it,
    // and that is what has to take the DLC with it.
    try {
      if (recorded) await deps.library.uninstall(rom.id)
      // A fetch that failed part-way left files no entry names, all of them
      // this run's own, below the test home.
      else await rm(gameDir, { recursive: true, force: true })
    } catch (cause) {
      log.info('selftest', 'uninstalling the DLC game failed', { cause })
    }
    const left =
      (await exists(gameDir)) ||
      (await exists(join(root, titleId))) ||
      deps.store.getInstalled(rom.id) !== undefined
    if (left) {
      safety.romsLeft += 1
      return result('fail', outcome[0] === 'pass' ? 'not-removed' : outcome[1], metrics)
    }
    return result(outcome[0], outcome[1], metrics)
  }
}
