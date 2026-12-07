import { copyFile, link, mkdir, readdir, rename, rm, rmdir, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import type { GameExtras } from '@config/emulators'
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
  launchPath: string
): Promise<{ ok: true; name: string } | { ok: false; reason: ExtrasSkip }> {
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
}): Promise<ExtrasResult> {
  const { gameDir, files, launchPath, rule, root } = options
  const extras = extrasAmong(files, rule)
  if (extras.length === 0) return { ok: false, reason: 'no-extras' }

  const name = await folderName(rule, launchPath)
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
 * come back from the game's index entry, and a damaged entry must not be able
 * to reach a save or anything else of the player's. A folder still holding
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
