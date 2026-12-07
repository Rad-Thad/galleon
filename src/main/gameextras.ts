import { copyFile, mkdir, rename, rm, rmdir, stat } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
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
 * Each file is written whole under a temporary name and renamed, so the
 * emulator never finds half a file, and a file of the same name already
 * there is left alone and reported as present.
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

  const placed: string[] = []
  const present: string[] = []
  for (const file of extras) {
    const source = await safeJoin(gameDir, file)
    const target = join(folder, basename(file))
    if (!source || basename(file).startsWith('.')) continue
    if (await exists(target)) {
      present.push(target)
      continue
    }
    const partial = join(folder, `.${basename(file)}.galleon-tmp`)
    await copyFile(source, partial)
    await rename(partial, target)
    placed.push(target)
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
 * A folder still holding something after that holds something this did not
 * put there, and stays.
 */
export async function removeExtras(placed: readonly string[]): Promise<void> {
  for (const path of placed) await rm(path, { force: true })
  for (const dir of new Set(placed.map((path) => dirname(path)))) {
    await rmdir(dir).catch(() => undefined)
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}
