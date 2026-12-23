import { randomUUID } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { mkdir, open, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  editSetting,
  readSetting,
  removeSetting,
  type EmulatorState,
  type SessionIniSpec
} from '@config/emulators'
import { log } from './log.ts'
import { rootPaths } from './root.ts'
import { discardStaged, replaceSave, stageBeside } from './savewriter.ts'

/**
 * Settings put into an emulator's own ini file for one session, and taken out
 * again after it (M7-02).
 *
 * Some emulators read their settings only from their own file. What Galleon
 * sets there for a game is an overlay over the player's: before the file is
 * touched, a journal records each key's value as the player had it (or that
 * the key was absent) and the value set, so the session's end puts it back,
 * and so does the next start when the session never reached its end (a crash,
 * a forced quit, a power cut). Only keys that still hold the value Galleon set
 * are put back: a key the player changed during the session, in the
 * emulator's own menu, is theirs and stays as they left it.
 *
 * Every write to the emulator's file goes through `replaceSave`, which keeps a
 * copy of the file it replaces first.
 */

/** One key Galleon sets for a session. */
export interface OverlayKey {
  readonly section: string
  readonly key: string
  readonly value: string
}

/** The keys set in one ini file, by its absolute path. */
export interface OverlayFile {
  readonly path: string
  readonly keys: readonly OverlayKey[]
}

/** What the journal remembers of one key: the player's value, and Galleon's. */
interface JournalKey {
  section: string
  key: string
  /** The player's value, or null when the file did not have the key. */
  original: string | null
  set: string
}

interface Journal {
  version: 1
  files: { path: string; keys: JournalKey[] }[]
}

/** Where the journals live, one per emulator. */
export function overlayJournals(root = rootPaths().saves): string {
  return join(root, 'settings-overlay')
}

/** One emulator's journal. */
export function overlayJournal(emulatorId: string, root = rootPaths().saves): string {
  return join(overlayJournals(root), `${emulatorId}.json`)
}

async function readText(path: string): Promise<string | null> {
  return readFile(path, 'utf8').catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') return null
    throw cause
  })
}

async function readJournal(path: string): Promise<Journal | null> {
  const text = await readText(path)
  if (text === null) return null
  try {
    const parsed = JSON.parse(text) as Journal
    return parsed.version === 1 && Array.isArray(parsed.files) ? parsed : null
  } catch {
    return null
  }
}

/** The journal written whole under another name and renamed into place. */
async function writeJournal(path: string, journal: Journal): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const partial = `${path}.partial`
  await writeFile(partial, JSON.stringify(journal, null, 2))
  await rename(partial, path)
}

/** Renaming over a link would disconnect the player's managed profile. */
export function overlayMode(path: string): number | null {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  return stat?.isFile() && stat.nlink === 1 ? stat.mode & 0o777 : null
}

/** `text` written over the emulator's file, the one it replaces kept first. */
async function replaceIni(path: string, text: string, backups: string): Promise<void> {
  const mode = overlayMode(path)
  if (mode === null) return
  // Never follow or reuse an existing .part file. A restrictive umask must
  // not silently discard the player's group permissions on restoration.
  const staged = await stageBeside(`${path}.${randomUUID()}`)
  const file = await open(staged, 'wx', 0o600)
  try {
    try {
      await file.writeFile(text)
      await file.chmod(mode)
    } finally {
      await file.close()
    }
    await replaceSave(path, staged, backups)
  } catch (cause) {
    await discardStaged(staged)
    throw cause
  }
}

/** `text` with one key set to `value`, or removed when `value` is null. */
function withValue(text: string, section: string, key: string, value: string | null): string {
  const next =
    value === null
      ? removeSetting(text, section, key)
      : editSetting(text, { file: '', section, key, value, whenAbsent: 'add', folder: undefined })
  return next ?? text
}

/**
 * Whether a key still holds what the session set. A key set empty is still
 * the session's when it has gone: an emulator that rewrites its file can
 * leave out a binding that is not bound, and what the player sees is the
 * same, so the value from before the session comes back.
 */
function stillSet(now: string | null, set: string): boolean {
  return now === set || (set === '' && now === null)
}

/**
 * Put back what a journal recorded and remove it: each key that still holds
 * the value Galleon set takes the player's again. Nothing to do when there is
 * no journal. Returns how many keys were put back and how many the player had
 * changed and kept.
 */
export async function restoreOverlay(
  journalPath: string,
  backups: string
): Promise<{ restored: number; kept: number }> {
  const journal = await readJournal(journalPath)
  let restored = 0
  let kept = 0
  if (journal) {
    for (const file of journal.files) {
      // A directory remains a recovery error; a profile the player has
      // replaced with a link belongs to its manager now.
      const stat = lstatSync(file.path, { throwIfNoEntry: false })
      if (stat && !stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1)) continue
      const text = await readText(file.path)
      // The file has gone since: there is nothing of the player's left to
      // put back into, and writing one fresh would be Galleon's, not theirs.
      if (text === null) continue
      let next = text
      for (const entry of file.keys) {
        if (!stillSet(readSetting(next, entry.section, entry.key), entry.set)) {
          kept += 1
          continue
        }
        next = withValue(next, entry.section, entry.key, entry.original)
        restored += 1
      }
      if (next !== text) await replaceIni(file.path, next, backups)
    }
    log.info('launch', "the emulator's own settings put back after the session", {
      journal: journalPath,
      restored,
      kept
    })
  }
  // Last, so a restore cut short is done again by the next start.
  await rm(journalPath, { force: true })
  await rm(`${journalPath}.partial`, { force: true })
  return { restored, kept }
}

/**
 * Set `files`' keys for a session, after recording in the journal what each
 * was. A journal a session left behind is restored first. A file that is not
 * there is left missing: starting one fresh brings back the emulator's
 * first-run dialogs (ADR 0005). A key already holding its value is not
 * journalled, so the session's end leaves it as it is.
 */
export async function applyOverlay(
  journalPath: string,
  files: readonly OverlayFile[],
  backups: string
): Promise<void> {
  await restoreOverlay(journalPath, backups)

  const planned: { path: string; text: string; next: string; keys: JournalKey[] }[] = []
  for (const file of files) {
    if (overlayMode(file.path) === null) continue
    const text = await readText(file.path)
    if (text === null) {
      log.info('launch', 'settings file not there yet, no overlay for it', { path: file.path })
      continue
    }
    let next = text
    const keys: JournalKey[] = []
    for (const { section, key, value } of file.keys) {
      const original = readSetting(next, section, key)
      if (original === value) continue
      keys.push({ section, key, original, set: value })
      next = withValue(next, section, key, value)
    }
    if (keys.length > 0) planned.push({ path: file.path, text, next, keys })
  }
  if (planned.length === 0) return

  // Written before any file is touched, so a crash part-way leaves a journal
  // naming at most a key not yet set, which the restore passes over.
  await writeJournal(journalPath, {
    version: 1,
    files: planned.map(({ path, keys }) => ({ path, keys }))
  })
  for (const { path, next } of planned) await replaceIni(path, next, backups)
}

/**
 * Restore every journal a session left behind, as Galleon starts: the
 * emulators that played then are not running now. A journal that cannot be
 * restored is logged and left for the next start.
 */
export async function recoverOverlays(
  dir: string,
  backupsFor: (emulatorId: string) => string
): Promise<number> {
  const names = await readdir(dir).catch(() => [] as string[])
  let recovered = 0
  for (const name of names.filter((n) => n.endsWith('.json'))) {
    try {
      await restoreOverlay(join(dir, name), backupsFor(name.slice(0, -'.json'.length)))
      recovered += 1
    } catch (cause) {
      log.error('launch', 'could not put back the settings a session left', cause, { name })
    }
  }
  return recovered
}

/**
 * Where an emulator's `sessionIni` is for this install, or null when the
 * install has no folder of that kind.
 */
export function sessionIniPath(
  spec: SessionIniSpec,
  emulator: Pick<EmulatorState, 'configDir' | 'dataDir'>,
  home: string
): string | null {
  if (spec.base === 'localShare') return join(home, '.local', 'share', spec.path)
  const base =
    spec.base === 'config'
      ? emulator.configDir
      : spec.base === 'data'
        ? emulator.dataDir
        : spec.base === 'home'
          ? home
          : null
  return base ? join(base, spec.path) : null
}
