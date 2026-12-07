import { open, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { LaunchLog, LaunchProblem } from '@config/emulators'
import { log } from './log.ts'

/**
 * What an emulator's launch log says went wrong that the player should hear
 * about (see `EmulatorDescriptor.launchLog`): each problem once, in the order
 * its first line came.
 */
export function launchProblems(text: string, launchLog: LaunchLog): LaunchProblem[] {
  const patterns = launchLog.problems.map(({ problem, pattern }) => ({
    problem,
    matches: new RegExp(pattern)
  }))
  const found: LaunchProblem[] = []
  for (const line of text.split(/\r?\n/)) {
    for (const { problem, matches } of patterns) {
      if (!found.includes(problem) && matches.test(line)) found.push(problem)
    }
  }
  return found
}

/**
 * How much of the end of a log is read. A verbose log of a long session can
 * be large, and a shader that fails does so as the game starts, but the file
 * may also hold a shader changed in the emulator's own menu later on.
 */
export const LOG_READ_BYTES = 4 * 1024 * 1024

/** The log's path in the launch folder, its name held to a plain file name. */
function logPath(dir: string, launchLog: LaunchLog): string | null {
  const name = launchLog.file
  if (name === '' || basename(name) !== name || name.startsWith('.')) return null
  return join(dir, name)
}

/**
 * Takes away the log an earlier launch left, so one that never starts its
 * emulator is never read for what another session wrote.
 */
export async function clearLaunchLog(dir: string, launchLog: LaunchLog): Promise<void> {
  const path = logPath(dir, launchLog)
  if (path) await rm(path, { force: true })
}

/**
 * The problems in the log the session left in `dir`, read from its last
 * `LOG_READ_BYTES`. A log that is not there, or cannot be read, has none to
 * tell: the game was played either way.
 */
export async function readLaunchProblems(
  dir: string,
  launchLog: LaunchLog,
  limit = LOG_READ_BYTES
): Promise<LaunchProblem[]> {
  const path = logPath(dir, launchLog)
  if (!path) return []
  try {
    const handle = await open(path, 'r')
    try {
      const { size } = await handle.stat()
      const length = Math.min(size, limit)
      const buffer = Buffer.alloc(length)
      await handle.read(buffer, 0, length, size - length)
      return launchProblems(buffer.toString('utf8'), launchLog)
    } finally {
      await handle.close()
    }
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') {
      log.warn('launch', "the emulator's log could not be read", { path, cause })
    }
    return []
  }
}
