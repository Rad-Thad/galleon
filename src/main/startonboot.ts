import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { realHome } from './xdg.ts'

/**
 * Start on boot (M3-02): Steam's Game Mode session starts Galleon by itself,
 * through one line Galleon adds to the user's own gamescope-session-plus
 * session file and takes out again.
 *
 * The user's file and not the system's: the session reads the one under the
 * home after its own defaults, so a line there extends Steam's command
 * without replacing Steam, and the system's files are never written. Not
 * `environment.d` either, where the same variable would reach every session
 * the user starts, Desktop Mode's included.
 *
 * The line carries a marker, so turning it off takes out Galleon's line and
 * nothing the user or another tool wrote.
 */

/** What makes a line Galleon's own; a comment, so the shell reading the file ignores it. */
export const START_ON_BOOT_MARK = '# galleon:start-on-boot'

/**
 * A Steam game id as Steam sets `SteamGameId` for a launch: digits only, so
 * nothing in it can end the quoted word it is written into.
 */
const GAME_ID = /^[0-9]+$/

/** The user's session file for Steam's Game Mode session. */
export function sessionFile(home = realHome()): string {
  return join(home, '.config', 'gamescope-session-plus', 'sessions.d', 'steam')
}

/** The line that starts this game after Steam is up. */
export function startOnBootLine(gameId: string): string {
  return `CLIENTCMD+=" steam://rungameid/${gameId}" ${START_ON_BOOT_MARK}`
}

function isMarked(line: string): boolean {
  return line.trimEnd().endsWith(START_ON_BOOT_MARK)
}

/** The file's lines without Galleon's, keeping how the rest is written. */
function foreign(text: string): string[] {
  const lines = text.split('\n')
  // A final newline splits off an empty last element, which is not a line.
  if (lines.at(-1) === '') lines.pop()
  return lines.filter((line) => !isMarked(line))
}

/**
 * The file with Galleon's line, and only one of it, after everything else;
 * null for an id that is not one Steam sets.
 */
export function withStartOnBoot(text: string | null, gameId: string): string | null {
  if (!GAME_ID.test(gameId)) return null
  return [...foreign(text ?? ''), startOnBootLine(gameId)].join('\n') + '\n'
}

/** The file without Galleon's line; everything else as it was. */
export function withoutStartOnBoot(text: string): string {
  const lines = foreign(text)
  return lines.length === 0 ? '' : lines.join('\n') + '\n'
}

/** Whether the file starts Galleon, and which game id it names. */
export function startOnBootState(text: string | null): { on: boolean; gameId: string | null } {
  const line = (text ?? '').split('\n').find(isMarked)
  if (!line) return { on: false, gameId: null }
  return { on: true, gameId: /rungameid\/([0-9]+)"/.exec(line)?.[1] ?? null }
}

/** The game id Steam gave this launch, or null when it was not started from Steam. */
export function steamGameId(env: NodeJS.ProcessEnv = process.env): string | null {
  const id = env.SteamGameId?.trim()
  return id && GAME_ID.test(id) ? id : null
}

export type StartOnBootAnswer =
  | { kind: 'done'; on: boolean }
  | { kind: 'refused'; reason: 'no-steam-game-id' | 'system-path' }
  | { kind: 'failed'; reason: string }

/** Folders that belong to the system, which nothing here writes under. */
const SYSTEM_ROOTS = ['/etc', '/usr']

function underSystem(path: string): boolean {
  const resolved = resolve(path)
  return SYSTEM_ROOTS.some((root) => resolved === root || resolved.startsWith(`${root}/`))
}

function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw cause
  }
}

/**
 * Turn start on boot on or off in the session file.
 *
 * Written beside and renamed over, so the session never reads half a file:
 * a torn one at boot is a Game Mode that does not start. Turning it off when
 * the file does not exist leaves it not existing.
 */
export function setStartOnBoot(
  on: boolean,
  deps: { env?: NodeJS.ProcessEnv; file?: string } = {}
): StartOnBootAnswer {
  const file = deps.file ?? sessionFile()
  if (underSystem(file)) return { kind: 'refused', reason: 'system-path' }
  const gameId = steamGameId(deps.env)
  if (on && gameId === null) return { kind: 'refused', reason: 'no-steam-game-id' }
  const part = `${file}.galleon-${process.pid}`
  try {
    const text = readOrNull(file)
    if (!on && text === null) return { kind: 'done', on: false }
    // `steamGameId` answers only an id `withStartOnBoot` takes.
    const next = on
      ? (withStartOnBoot(text, gameId as string) as string)
      : withoutStartOnBoot(text as string)
    if (next === text) return { kind: 'done', on }
    mkdirSync(dirname(file), { recursive: true })
    // The user's own permissions on the file outlive the rename.
    const mode = text === null ? undefined : statSync(file).mode & 0o7777
    writeFileSync(part, next, { flag: 'w', ...(mode === undefined ? {} : { mode }) })
    renameSync(part, file)
    return { kind: 'done', on }
  } catch (cause) {
    try {
      rmSync(part, { force: true })
    } catch {
      // Its folder could not be made either, so there is nothing beside it.
    }
    return { kind: 'failed', reason: (cause as Error).message }
  }
}

/** Whether start on boot is on, read from the session file. */
export function readStartOnBoot(file = sessionFile()): { on: boolean; gameId: string | null } {
  try {
    return startOnBootState(readOrNull(file))
  } catch {
    return { on: false, gameId: null }
  }
}
