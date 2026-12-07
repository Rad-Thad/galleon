import { copyFile, link, mkdir, readdir, rename, rm, rmdir, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import type { GameExtras } from '@config/emulators'
import type { EmulatorState, InstalledRom } from '@shared/types'
import { log } from './log.ts'
import { readDiscIdFromFile, type DiscIdFailure } from './pspdisc.ts'
import { safeJoin } from './safepath.ts'

/**
 * A game's extras put where its emulator reads them (see `GameExtras`).
 *
 * Copied rather than moved: the game's own folder stays what was downloaded,
 * which is what its index entry records and what a later check of it reads.
 * Extras are small beside the game they belong to.
 *
 * Only what is placed here is ever removed again, by the paths this returns.
 * A file already in the game's folder that this did not write is the
 * player's own (bought on a PSP, copied over by hand) and is never replaced
 * or deleted.
 */

export type ExtrasSkip = 'no-extras' | 'no-folder' | `title-id-${DiscIdFailure}`

export type ExtrasResult =
  | {
      ok: true
      /** The game's folder under the extras folder. */
      folder: string
      /** What this call wrote, absolute: the paths to remove with the game. */
      placed: string[]
      /** Extras already there, left as they were. */
      present: string[]
    }
  | { ok: false; reason: ExtrasSkip }

/** Which of a game's files, relative to its folder, are extras. */
export function extrasAmong(files: readonly string[], rule: GameExtras): string[] {
  return files.filter((file) => rule.extensions.includes(extname(file).toLowerCase()))
}

/** The name of the game's folder under the extras folder. */
async function folderName(
  rule: GameExtras,
  launchPath: string,
  known: string | undefined
): Promise<{ ok: true; name: string } | { ok: false; reason: ExtrasSkip }> {
  if (known !== undefined) return { ok: true, name: known }
  switch (rule.folder) {
    case 'psp-title-id': {
      const id = await readDiscIdFromFile(launchPath)
      return id.ok ? { ok: true, name: id.titleId } : { ok: false, reason: `title-id-${id.reason}` }
    }
  }
}

/**
 * Copy the extras among `files` (relative to `gameDir`) into `root`, under
 * the folder `rule` names for the game `launchPath` starts.
 *
 * Each file is written whole under a temporary name and then linked into
 * place, so the emulator never finds half a file, and a file of the same name
 * already there is left alone and reported as present.
 */
export async function placeExtras(options: {
  gameDir: string
  files: readonly string[]
  launchPath: string
  rule: GameExtras
  root: string
  /**
   * Told the paths about to be written, before any is: whoever records what
   * to remove with the game writes them down first, so a crash part-way
   * leaves nothing that reads as the player's own (see `placeGameExtras`).
   */
  claim?: (targets: string[]) => void
  /**
   * The game's folder name when it was read already, from the disc still on
   * the server (`psp.dlc`), in place of reading it from `launchPath`.
   */
  folder?: string
}): Promise<ExtrasResult> {
  const { gameDir, files, launchPath, rule, root, claim } = options
  const extras = extrasAmong(files, rule)
  if (extras.length === 0) return { ok: false, reason: 'no-extras' }

  const name = await folderName(rule, launchPath, options.folder)
  if (!name.ok) {
    log.info('extras', 'the game has extras but no folder for them', {
      launchPath,
      reason: name.reason
    })
    return name
  }
  const folder = await safeJoin(root, name.name)
  if (!folder) return { ok: false, reason: 'no-folder' }
  await mkdir(folder, { recursive: true })

  // What a crash left half-written last time is this module's own, and goes.
  await sweepPartials(folder)

  const targets: string[] = []
  for (const file of extras) {
    const target = join(folder, basename(file))
    if (!basename(file).startsWith('.') && !(await exists(target))) targets.push(target)
  }
  claim?.(targets)

  const placed: string[] = []
  const present: string[] = []
  try {
    for (const file of extras) {
      const source = await safeJoin(gameDir, file)
      if (!source || basename(file).startsWith('.')) continue
      const target = join(folder, basename(file))
      const partial = join(folder, `.${basename(file)}${PARTIAL}`)
      await copyFile(source, partial)
      try {
        if (await putInPlace(partial, target)) placed.push(target)
        else present.push(target)
      } finally {
        await rm(partial, { force: true })
      }
    }
  } catch (error) {
    // All or nothing: a placement that failed part-way returns no paths, so
    // whatever it had written would never be removed with the game, and the
    // next placement would take it for the player's own.
    await removeExtras(root, placed)
    await sweepPartials(folder)
    await rmdir(folder).catch(() => undefined)
    throw error
  }
  log.info('extras', 'placed the game extras', {
    folder,
    placed: placed.length,
    present: present.length
  })
  return { ok: true, folder, placed, present }
}

/**
 * Remove what `placeExtras` wrote, then each folder it leaves empty.
 *
 * Only files directly in a game's folder under `root` are touched: the paths
 * come back from the game's index entry, and a damaged path must not be able
 * to reach past the extras folder that entry names, into a save beside it. A folder still holding
 * something afterwards holds something this did not put there, and stays.
 */
export async function removeExtras(root: string, placed: readonly string[]): Promise<void> {
  const top = resolve(root)
  const ours = placed.map((path) => resolve(path)).filter((path) => dirname(dirname(path)) === top)
  for (const path of ours) await rm(path, { force: true })
  for (const dir of new Set(ours.map((path) => dirname(path)))) {
    await sweepPartials(dir)
    await rmdir(dir).catch(() => undefined)
  }
}

/** The suffix of a file being copied in, never one the emulator reads. */
const PARTIAL = '.galleon-tmp'

async function sweepPartials(dir: string): Promise<void> {
  const names = await readdir(dir).catch(() => [])
  for (const name of names) {
    if (name.startsWith('.') && name.endsWith(PARTIAL)) await rm(join(dir, name), { force: true })
  }
}

/**
 * Move a finished copy to `target` unless something is there; false when it is.
 *
 * A link rather than a rename, because a rename replaces a file that appeared
 * at the target since it was looked at, and a link refuses. A filesystem with
 * no links (FAT, as some cards are) gets the rename after a look instead.
 */
export async function putInPlace(
  partial: string,
  target: string,
  hardLink: (from: string, to: string) => Promise<void> = link
): Promise<boolean> {
  try {
    await hardLink(partial, target)
    return true
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EEXIST') return false
    if (!NO_LINKS.has(code ?? '')) throw error
  }
  if (await exists(target)) return false
  await rename(partial, target)
  return true
}

/** What a filesystem that cannot hard-link answers `link` with. */
const NO_LINKS = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'])

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/** The folder a rule's extras go in for the install found; null where none is known. */
export function extrasRoot(
  rule: GameExtras,
  emulator: Pick<EmulatorState, 'configDir' | 'dataDir'>
): string | null {
  const base =
    rule.dir.base === 'config'
      ? emulator.configDir
      : rule.dir.base === 'data'
        ? emulator.dataDir
        : null
  return base ? join(base, rule.dir.path) : null
}

/** The index entries `placeGameExtras` reads and writes. */
export interface ExtrasIndex {
  getInstalled(romId: number): InstalledRom | undefined
  addInstalled(entry: InstalledRom): void
}

/**
 * Place an installed game's extras for a launch, and keep what to remove with
 * it in the game's index entry.
 *
 * The paths are written down before any file is (`claim`), then narrowed to
 * what was written: a crash in between leaves a record naming at most a file
 * that was never made, which removal passes over, rather than a file nothing
 * names. What earlier launches placed stays recorded. A different emulator's
 * folder replaces the record only once what was there is gone.
 */
export async function placeGameExtras(options: {
  index: ExtrasIndex
  romId: number
  rule: GameExtras
  root: string
  launchPath: string
  /** See `placeExtras`. */
  folder?: string
}): Promise<ExtrasResult | null> {
  const { index, romId, rule, root, launchPath, folder } = options
  const entry = index.getInstalled(romId)
  if (!entry) return null
  const gameDir = entry.isDirectory ? entry.path : dirname(entry.path)
  const files = entry.isDirectory
    ? entry.files
    : entry.files.length > 0
      ? entry.files
      : [basename(entry.path)]

  if (entry.extras && resolve(entry.extras.root) !== resolve(root)) {
    await removeExtras(entry.extras.root, entry.extras.placed)
  }
  const earlier =
    entry.extras && resolve(entry.extras.root) === resolve(root) ? entry.extras.placed : []
  const record = (placed: readonly string[]): void => {
    const current = index.getInstalled(romId)
    if (!current) return
    const all = [...new Set([...earlier, ...placed])].sort()
    const { extras: previous, ...rest } = current
    // Unchanged is not written: the whole index is rewritten for any change.
    if (
      (previous?.root ?? root) === root &&
      JSON.stringify(previous?.placed ?? []) === JSON.stringify(all)
    ) {
      return
    }
    index.addInstalled(all.length > 0 ? { ...rest, extras: { root, placed: all } } : rest)
  }

  try {
    const result = await placeExtras({
      gameDir,
      files,
      launchPath,
      rule,
      root,
      claim: (targets) => record(targets),
      folder
    })
    record(result.ok ? result.placed : [])
    return result
  } catch (error) {
    // Rolled back by `placeExtras`: nothing new is on disk to name.
    record([])
    throw error
  }
}
