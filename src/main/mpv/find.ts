import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { flatpakLocation } from '../host.ts'
import { log } from '../log.ts'

/**
 * Finding the mpv that Watch plays in.
 *
 * mpv is GPL/LGPL, so Galleon never ships it (ADR 0010): it is a program on
 * the device, started like an emulator, and when it is not there the answer
 * is `mpv-missing` with nothing started, never a player of Galleon's own.
 */

/** The system's own mpv. */
export const MPV_PATH = '/usr/bin/mpv'

/** mpv from Flathub, which the user can install where `/usr` is the image's. */
export const MPV_FLATPAK = 'io.mpv.Mpv'

/** The reason Watch gives, and the device checks skip with, when there is no mpv. */
export const MPV_MISSING = 'mpv-missing'

/** How to start mpv: the argv its own arguments follow. */
export type MpvProgram =
  | { kind: 'path'; argv: [typeof MPV_PATH] }
  | { kind: 'flatpak'; argv: ['flatpak', 'run', typeof MPV_FLATPAK] }

export type MpvFound = { kind: 'found'; program: MpvProgram } | { kind: typeof MPV_MISSING }

export interface FindMpvDeps {
  /** Whether `path` is a file this process may run. */
  executable: (path: string) => Promise<boolean>
  /** Where the flatpak is deployed, or null when it is not installed. */
  flatpakLocation: (appId: string) => Promise<string | null>
}

/** `FindMpvDeps.executable` for the real disk. */
export async function isExecutableFile(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK)
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

const DEVICE: FindMpvDeps = { executable: isExecutableFile, flatpakLocation }

/**
 * The mpv to play in, looked for afresh each time: the owner may install it
 * while Galleon runs, and a stale answer would keep Watch saying it is
 * missing. The one in `/usr` is preferred, as it needs no flatpak sandbox
 * between it and the IPC socket.
 */
export async function findMpv(deps: FindMpvDeps = DEVICE): Promise<MpvFound> {
  if (await deps.executable(MPV_PATH)) {
    return { kind: 'found', program: { kind: 'path', argv: [MPV_PATH] } }
  }
  if ((await deps.flatpakLocation(MPV_FLATPAK)) !== null) {
    return { kind: 'found', program: { kind: 'flatpak', argv: ['flatpak', 'run', MPV_FLATPAK] } }
  }
  log.info('watch', 'no mpv on this device', { path: MPV_PATH, flatpak: MPV_FLATPAK })
  return { kind: MPV_MISSING }
}

/** What asking to play answers. */
export type PlayStart<T> = { kind: 'started'; session: T } | { kind: typeof MPV_MISSING }

/**
 * Starts a playback in the mpv found, or answers `mpv-missing` without
 * starting anything, so a missing player is something Watch can say rather
 * than a spawn that fails.
 */
export async function startInMpv<T>(
  start: (program: MpvProgram) => Promise<T>,
  find: () => Promise<MpvFound> = () => findMpv()
): Promise<PlayStart<T>> {
  const found = await find()
  if (found.kind !== 'found') return { kind: MPV_MISSING }
  return { kind: 'started', session: await start(found.program) }
}
