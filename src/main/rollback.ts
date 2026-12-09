import { copyFile, link, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import type { Build } from '@shared/types'
import { t } from './i18n.ts'

/**
 * Updates that can be undone (M6-11).
 *
 * The updater renames the new image onto the running one, so the build being
 * replaced would otherwise have no name left once the session ends. Before the
 * swap it is kept beside the image under `previousImagePath`, with the build it
 * is recorded in `previousRecordPath`: its commit and the date it was built,
 * which name it on screen. The date it was kept says nothing about which build
 * it is, so it is not what names it.
 *
 * A new build that cannot stay up is noticed through the start log: each start
 * is written down with the time it began, and marked once the build is seen
 * still up `CRASH_WINDOW_MS` after it, or quits. A start still unmarked when the next one begins
 * ended early without quitting, which is a crash. `CRASHES_TO_OFFER` of them in
 * a row by the same build is when going back is offered; one alone may be the
 * power going or the player pulling the card.
 *
 * Going back is the same rename the update was, the other way: the kept image
 * takes the running one's name, so every shortcut aimed at that path starts
 * the older build.
 */

/** How long after start a build must stay up for its start not to count as a crash. */
export const CRASH_WINDOW_MS = 60_000

/** How many crashes in a row, each within `CRASH_WINDOW_MS` of starting, before going back is offered. */
export const CRASHES_TO_OFFER = 2

/** How many starts the log keeps: enough to see the crashes in a row, and no more. */
const STARTS_KEPT = 8

export type { Build }

/** Where the build before this one is kept, beside the image so the swap back is a rename. */
export function previousImagePath(image: string): string {
  return `${image}.previous`
}

/** The record of which build `previousImagePath` holds. */
export function previousRecordPath(image: string): string {
  return `${image}.previous.json`
}

/**
 * Keep the image about to be replaced, and the build it is.
 *
 * A hard link where the filesystem allows one, which costs no space and keeps
 * the very bytes; a copy where it does not, as on the FAT-family cards some
 * players keep their games and images on. Made under a temporary name and
 * renamed on, so `previousImagePath` never holds half an image. The record is
 * taken away before the image changes and written only after it, so a record
 * only ever names the image beside it.
 */
export async function keepPrevious(image: string, build: Build): Promise<void> {
  const kept = previousImagePath(image)
  const staging = `${kept}.part`
  await rm(staging, { force: true })
  try {
    await link(image, staging)
  } catch {
    await copyFile(image, staging)
  }
  // The old record goes before the image it names does: a record left over a
  // newer image would name a build that going back does not restore.
  await rm(previousRecordPath(image), { force: true })
  await rename(staging, kept)
  await writeAtomic(previousRecordPath(image), JSON.stringify(build))
}

/** The build kept beside `image`, or null when there is none to go back to. */
export async function previousBuild(image: string): Promise<Build | null> {
  const record = await readJson(previousRecordPath(image))
  if (!isBuild(record)) return null
  try {
    if (!(await stat(previousImagePath(image))).isFile()) return null
  } catch {
    return null
  }
  return record
}

/**
 * Put the kept build back in the image's place, and say which build that was.
 *
 * The kept image is renamed onto the image's path, which the running build
 * keeps open by its inode and carries on from, as an update does. The record
 * goes after it: there is nothing left to go back to.
 */
export async function rollBack(image: string): Promise<Build> {
  const build = await previousBuild(image)
  if (!build) throw new Error(t('update.nothingToGoBackTo'))
  await rename(previousImagePath(image), image)
  await rm(previousRecordPath(image), { force: true })
  return build
}

/**
 * The build the player went back from, so the updater does not hand it
 * straight back. Named both ways a channel names a build: the canary by its
 * commit, the releases by their version.
 */
export interface Declined {
  commit: string
  version: string
}

/** Write down the build gone back from. See `Declined`. */
export async function decline(path: string, build: Declined): Promise<void> {
  await writeAtomic(path, JSON.stringify(build))
}

/** The build gone back from, or null when there is none. */
export async function declined(path: string): Promise<Declined | null> {
  const value = await readJson(path)
  if (typeof value !== 'object' || value === null) return null
  const { commit, version } = value as Partial<Declined>
  if (typeof commit !== 'string' || typeof version !== 'string') return null
  return { commit, version }
}

/** One start in the log. */
interface Start {
  commit: string
  at: number
  /** Set once the start lived through `CRASH_WINDOW_MS`, or quit. */
  settled?: true
}

/**
 * The start log, in the data root: written at every start, so it is the
 * running build's own account of how its starts ended.
 */
export class StartLog {
  constructor(private readonly path: string) {}

  /**
   * Write this start down, and say whether going back should be offered: the
   * last `CRASHES_TO_OFFER` starts before it were this build's and each
   * ended early without quitting.
   */
  async started(commit: string, at: number): Promise<boolean> {
    const starts = await this.read()
    const recent = starts.slice(-CRASHES_TO_OFFER)
    const offer =
      recent.length === CRASHES_TO_OFFER &&
      recent.every((one) => one.commit === commit && !one.settled)
    await this.write([...starts, { commit, at }].slice(-STARTS_KEPT))
    return offer
  }

  /**
   * The running build is still up at `at`: once that is `CRASH_WINDOW_MS` or
   * more after this start, the start is not a crash. Says whether it is
   * settled now, so a caller looking on a timer knows to stop.
   */
  async alive(at: number): Promise<boolean> {
    const starts = await this.read()
    const last = starts.at(-1)
    if (!last) return false
    if (last.settled) return true
    if (at - last.at < CRASH_WINDOW_MS) return false
    last.settled = true
    await this.write(starts)
    return true
  }

  /** This start quit as asked, which is not a crash however soon it came. */
  async quit(): Promise<void> {
    const starts = await this.read()
    const last = starts.at(-1)
    if (!last || last.settled) return
    last.settled = true
    await this.write(starts)
  }

  private async read(): Promise<Start[]> {
    const value = await readJson(this.path)
    if (!Array.isArray(value)) return []
    return value.filter(
      (one): one is Start =>
        typeof one === 'object' &&
        one !== null &&
        typeof (one as Start).commit === 'string' &&
        typeof (one as Start).at === 'number'
    )
  }

  private write(starts: Start[]): Promise<void> {
    return writeAtomic(this.path, JSON.stringify(starts))
  }
}

function isBuild(value: unknown): value is Build {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Build).commit === 'string' &&
    (value as Build).commit !== '' &&
    typeof (value as Build).builtAt === 'string'
  )
}

/** The file's JSON, or null when it is missing or not JSON: either way, nothing recorded. */
async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as unknown
  } catch {
    return null
  }
}

/** Written aside and renamed on, so a crash mid-write leaves the last whole file. */
async function writeAtomic(path: string, text: string): Promise<void> {
  const partial = `${path}.part`
  await writeFile(partial, text)
  await rename(partial, path)
}
