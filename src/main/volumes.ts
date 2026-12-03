import { readFileSync, realpathSync } from 'node:fs'
import { readdir, readFile, realpath, statfs } from 'node:fs/promises'
import { basename, dirname, join, relative } from 'node:path'
import type { Volume } from '@shared/librarycard'
import type { DriveVolume } from '@shared/types'
import { log } from './log.ts'

/**
 * The mounted volumes `chooseLibraryVolume` picks the library's card from, as
 * the machine reports them.
 *
 * Everything is read from files any user may read: the kernel's mount table,
 * udev's label links and `statfs` on each mount point. Nothing needs root and
 * nothing is written. The parsers are pure and take the files' text, so they
 * are tested against fixtures; `readVolumes` only gathers that text.
 */

/** One line of the kernel's mount table. */
export interface MountEntry {
  device: string
  mountPoint: string
  fsType: string
  readOnly: boolean
}

const MOUNTS_FILE = '/proc/self/mounts'
const BY_LABEL_DIR = '/dev/disk/by-label'

/** Where removable media is mounted, the only place a card can be. */
const MEDIA_ROOT = '/run/media'

/**
 * Where a path of the machine is on disk when a folder stands in for `/`
 * (a self-test's fixture root, `armadaRoot`): under that folder.
 *
 * Paths the mount table names stay the machine's own, so a fixture run takes
 * the same decisions as the Nova does; only reading and writing go under it.
 */
export function onDisk(root: string | null | undefined, path: string): string {
  return root ? join(root, path) : path
}

/** The machine's path for a path on disk under `root`, the reverse of `onDisk`. */
function offDisk(root: string, path: string): string {
  const inside = relative(root, path)
  return inside.startsWith('..') ? path : join('/', inside)
}

/**
 * A field of the mount table with the kernel's escapes undone.
 *
 * The kernel writes a space, tab, newline or backslash in a path as three
 * octal digits after a backslash, so a card labelled `My Card` is listed as
 * `/run/media/deck/My\040Card`.
 */
function unescapeMountField(field: string): string {
  return field.replace(/\\([0-7]{3})/g, (_, octal: string) =>
    String.fromCharCode(parseInt(octal, 8))
  )
}

/**
 * The kernel's mount table, one entry per mount point.
 *
 * A mount point listed twice was mounted over, and the later line is the one
 * in force, so it replaces the earlier. A line too short to be a mount is
 * skipped rather than guessed at.
 */
export function parseMounts(text: string): MountEntry[] {
  const byMountPoint = new Map<string, MountEntry>()
  for (const line of text.split('\n')) {
    const fields = line.trim().split(/\s+/)
    if (fields.length < 4) continue
    const [device, mountPoint, fsType, options] = fields
    const entry = {
      device: unescapeMountField(device),
      mountPoint: unescapeMountField(mountPoint),
      fsType,
      readOnly: options.split(',').includes('ro')
    }
    byMountPoint.delete(entry.mountPoint)
    byMountPoint.set(entry.mountPoint, entry)
  }
  return [...byMountPoint.values()]
}

/**
 * A label as udev names its link in `/dev/disk/by-label`.
 *
 * udev writes a character that cannot go in a file name, a space or a slash
 * among them, as `\x` and two hex digits.
 */
export function decodeLabelLink(name: string): string {
  return name.replace(/\\x([0-9a-fA-F]{2})/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16))
  )
}

/** Whether a mount point is on removable media. See `isCardMount` in librarycard. */
export function isMediaMount(mountPoint: string): boolean {
  return mountPoint.startsWith(`${MEDIA_ROOT}/`)
}

/** A path once its links are followed, or the path itself. */
async function resolvePath(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch {
    return path
  }
}

/**
 * Each labelled device's label, keyed by the device it links to.
 *
 * Read from udev's links rather than from the mount point's name: a card
 * whose label clashes with another mount is mounted under a different name,
 * and only the link still says what the card is called.
 */
async function labelsByDevice(byLabelDir: string): Promise<Map<string, string>> {
  const labels = new Map<string, string>()
  let names: string[]
  try {
    names = await readdir(byLabelDir)
  } catch {
    // No labelled device at all: udev makes the folder only for the first one.
    return labels
  }
  for (const name of names) {
    try {
      labels.set(await realpath(join(byLabelDir, name)), decodeLabelLink(name))
    } catch {
      // A link to a device that left between the listing and this read.
    }
  }
  return labels
}

/**
 * The mount a path is on: the deepest mount point at or above it.
 *
 * The path is taken as already resolved; a link into another volume names the
 * volume it lives on, not the one it points at.
 */
export function mountOf(path: string, mounts: readonly MountEntry[]): MountEntry | null {
  let best: MountEntry | null = null
  for (const mount of mounts) {
    const point = mount.mountPoint
    const covers = point === '/' || path === point || path.startsWith(`${point}/`)
    if (covers && (!best || point.length > best.mountPoint.length)) best = mount
  }
  return best
}

/**
 * Whether a path is on removable media that is not mounted now.
 *
 * A path under `/run/media` whose deepest mount is not itself on removable
 * media is on a card that has gone: what is left at its mount point, if
 * anything, is a folder on internal storage, and nothing in it says anything
 * about the games on the card.
 */
export function isOnMissingCard(path: string, mounts: readonly MountEntry[]): boolean {
  if (!isMediaMount(path)) return false
  const mount = mountOf(path, mounts)
  return !mount || !isMediaMount(mount.mountPoint)
}

/**
 * A path with its links followed as far as it exists.
 *
 * A game's folder is often not made yet, and a link anywhere above it decides
 * which volume it will be made on, so the nearest folder that does exist is
 * resolved and the rest kept as written. A link left dangling resolves no
 * further than the folder it sits in.
 */
export function resolveExisting(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    const parent = dirname(path)
    return parent === path ? path : join(resolveExisting(parent), basename(path))
  }
}

/**
 * `isOnMissingCard` against the mount table as it is now, read once.
 *
 * Synchronous, for the index's prune. A table that cannot be read leaves every
 * card counted as missing, so its games are kept rather than forgotten. Each
 * path is resolved first: a library reached through a link onto the card, such
 * as `/run/media/NovaSD`, is on the card while it is mounted.
 */
export function missingCardTest(
  mountsFile = MOUNTS_FILE,
  resolve: (path: string) => string = resolveExisting
): (path: string) => boolean {
  let mounts: MountEntry[] = []
  try {
    mounts = parseMounts(readFileSync(mountsFile, 'utf8'))
  } catch (cause) {
    log.debug('volumes', 'mount table unreadable', { reason: (cause as Error).message })
  }
  return (path) => isOnMissingCard(resolve(path), mounts)
}

/**
 * `missingCardTest` with `root` standing in for `/`: its mount table, and each
 * path resolved on disk under it, then named as the machine's again.
 */
export function missingCardTestUnder(root: string): (path: string) => boolean {
  // Resolved like the paths under it, so a root reached through a link (a
  // linked temporary folder) still contains what they resolve to.
  const real = resolveExisting(root)
  return missingCardTest(onDisk(real, MOUNTS_FILE), (path) =>
    offDisk(real, resolveExisting(onDisk(real, path)))
  )
}

/**
 * Names the volume behind any folder, for pre-flight.
 *
 * The mount table and the labels are read once, and each folder asked about is
 * resolved and matched against them. A folder on no listed mount, or a machine
 * without a mount table, answers null: pre-flight then shows the room alone.
 */
export async function volumeNamer(
  sources: Omit<VolumeSources, 'include' | 'root'> = {}
): Promise<(path: string) => Promise<DriveVolume | null>> {
  let mounts: MountEntry[] = []
  try {
    mounts = parseMounts(await readFile(sources.mountsFile ?? MOUNTS_FILE, 'utf8'))
  } catch (cause) {
    log.debug('volumes', 'mount table unreadable', { reason: (cause as Error).message })
  }
  const labels = mounts.length > 0 ? await labelsByDevice(sources.byLabelDir ?? BY_LABEL_DIR) : null
  return async (path) => {
    if (!labels) return null
    const mount = mountOf(await resolvePath(path), mounts)
    if (!mount) return null
    return {
      mountPoint: mount.mountPoint,
      fsType: mount.fsType,
      label: labels.get(await resolvePath(mount.device)) ?? null
    }
  }
}

/** Where `readVolumes` reads from, replaceable so tests read fixtures. */
export interface VolumeSources {
  /**
   * A folder standing in for `/`. The mount table, the label links and each
   * mount point are read under it, and the volumes keep the machine's paths.
   */
  root?: string | null
  mountsFile?: string
  byLabelDir?: string
  /** Which mount points are measured. Only removable media unless stated. */
  include?: (mountPoint: string) => boolean
}

/**
 * The mounted volumes on removable media, measured.
 *
 * Only removable media by default: `statfs` on every mount would ask network
 * shares and FUSE file systems that can take seconds to answer, for volumes a
 * library is never put on by default. A mount point that cannot be measured
 * is left out, since a card of unknown room is not one to choose.
 *
 * Never throws: without a mount table there is no card to choose, and the
 * library stays on internal storage.
 */
export async function readVolumes(sources: VolumeSources = {}): Promise<Volume[]> {
  const include = sources.include ?? isMediaMount
  let text: string
  try {
    text = await readFile(sources.mountsFile ?? onDisk(sources.root, MOUNTS_FILE), 'utf8')
  } catch (cause) {
    log.debug('volumes', 'mount table unreadable', { reason: (cause as Error).message })
    return []
  }
  const mounts = parseMounts(text).filter((mount) => include(mount.mountPoint))
  if (mounts.length === 0) return []

  const labels = await labelsByDevice(sources.byLabelDir ?? onDisk(sources.root, BY_LABEL_DIR))
  const volumes: Volume[] = []
  for (const mount of mounts) {
    try {
      const fs = await statfs(onDisk(sources.root, mount.mountPoint))
      volumes.push({
        mountPoint: mount.mountPoint,
        fsType: mount.fsType,
        label: labels.get(await resolvePath(onDisk(sources.root, mount.device))) ?? null,
        readOnly: mount.readOnly,
        // See `spaceOf`: free to the user, not to root.
        freeBytes: fs.bavail * fs.bsize,
        totalBytes: fs.blocks * fs.bsize
      })
    } catch (cause) {
      log.debug('volumes', 'could not be measured', {
        mountPoint: mount.mountPoint,
        reason: (cause as Error).message
      })
    }
  }
  return volumes
}
