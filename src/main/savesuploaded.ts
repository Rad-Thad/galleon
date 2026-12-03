import { readFileSync } from 'node:fs'
import { uptime } from 'node:os'
import type { PlayedThisBoot, SavesUploadState, UnsentSaves } from '@shared/types'

/**
 * Whether every save this boot produced is on RomM: the answer to "may I
 * reboot into Android now?".
 *
 * Both halves are needed. The queue (`unsent_saves.json`) holds what a push
 * tried to send and could not; the games played this boot also hold what no
 * push was ever asked to send, such as a session's files the player has not
 * yet approved under asking first. Either one outstanding is a save that
 * Argosy, on the other side of the reboot, would not find.
 */
export function savesUploadState(input: {
  syncSavesUp: boolean
  unsent: UnsentSaves[]
  played: PlayedThisBoot[]
}): SavesUploadState {
  if (!input.syncSavesUp) return 'off'
  if (input.unsent.length > 0) return 'waiting'
  return input.played.every((game) => game.settled) ? 'all-uploaded' : 'waiting'
}

/** How finely the fallback's start time is kept. See `bootId`. */
const BOOT_ROUNDING_MS = 60_000

/** Where Linux names the current boot. */
const BOOT_ID_PATH = '/proc/sys/kernel/random/boot_id'

/**
 * A name for the current boot, the same for every process started within it.
 *
 * The kernel's own boot id where there is one. Elsewhere the moment the
 * machine started, worked out from its uptime and rounded so two processes a
 * moment apart agree; a clock change between them can split one boot in two,
 * which only ever forgets games played, never invents them.
 */
export function bootId(
  read: (path: string) => string = (path) => readFileSync(path, 'utf8')
): string {
  try {
    const id = read(BOOT_ID_PATH).trim()
    if (id) return id
  } catch {
    // Not Linux, or no /proc: the fallback below.
  }
  const startedAt = Date.now() - uptime() * 1000
  return `started-${Math.round(startedAt / BOOT_ROUNDING_MS)}`
}
