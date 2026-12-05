import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { log } from './log.ts'
import { homeFromEnvironment } from './root.ts'
import { isFakeRomm, type FakeRomm } from './selftest.ts'

/**
 * A Galleon the device self-test starts beside itself, in a home of its own,
 * to be played, killed and started again (`saves.journal`, M2-17).
 *
 * The self-test's own Galleon cannot be that process: it is the one keeping
 * the run, and it holds the owner's sign-in under the read-only guard, so its
 * catch-up is held back and nothing it plays is ever sent. This one knows only
 * the on-device fake RomM (M2-20), and every start reads the fake's address
 * and token again from this file, so a restart after a kill is the same
 * process the journal was written by, finishing what it began.
 *
 * Unlike the self-test's request the file is not taken: the restart has to
 * find it.
 */
export const CHILD_FILE = 'self-test-child.json'

/**
 * Written in the child's home as its requested game starts, so a restart
 * after the kill finishes what the first start began rather than playing the
 * game again over the save still waiting to be sent.
 */
export const PLAYED_FILE = 'self-test-child.played'

export interface ChildRequest {
  schema: 1
  fakeRomm: FakeRomm
  /**
   * The game to download and play once the child is up. The self-test's own
   * Galleon cannot press Play in the child's window, so it asks here.
   */
  play?: { romId: number }
  /**
   * The owner's install as the parent sees it, which the sandbox reads from
   * and never writes; the child's own environment is the parent's to point
   * elsewhere. Without it the child plays nothing (`childSandbox`).
   */
  owner?: ChildOwner
}

export interface ChildOwner {
  /** The owner's home. */
  home: string
  /** Where the owner's per-user flatpaks are; see `SandboxRequest.flatpakUserDir`. */
  flatpakUserDir: string
}

export type ChildTaken =
  { kind: 'child'; request: ChildRequest; token: string } | { kind: 'refused'; reason: string }

/** The child's request in the home, or null when this is not a child's home. */
export function readChildRequest(
  home = homeFromEnvironment(),
  read: (path: string) => string = (path) => readFileSync(path, 'utf8')
): ChildTaken | null {
  if (!home) return null
  const path = join(home, CHILD_FILE)
  if (!existsSync(path)) return null
  let raw: unknown
  try {
    raw = JSON.parse(read(path))
  } catch {
    return refused('child-unreadable')
  }
  const parsed = parseChildRequest(raw)
  if (parsed.kind === 'refused') return parsed
  let token: string
  try {
    token = read(parsed.request.fakeRomm.tokenFile).trim()
  } catch {
    return refused('child-token-unreadable')
  }
  if (!token) return refused('child-no-token')
  return { kind: 'child', request: parsed.request, token }
}

/**
 * The request, or why it is refused. The fake is held to loopback the way the
 * self-test's own request holds it (`isFakeRomm`): this process writes saves
 * wherever the file points, so the file is not trusted to point anywhere else.
 */
export function parseChildRequest(
  raw: unknown
): { kind: 'request'; request: ChildRequest } | { kind: 'refused'; reason: string } {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  if (r.schema !== 1) return refused('child-schema')
  if (!isFakeRomm(r.fakeRomm)) return refused('child-fake-romm')
  // Only the fields read here, so nothing else written beside them travels on.
  const { baseUrl, tokenFile } = r.fakeRomm
  const request: ChildRequest = { schema: 1, fakeRomm: { baseUrl, tokenFile } }
  if (r.play !== undefined) {
    const play = (typeof r.play === 'object' && r.play !== null ? r.play : {}) as Record<
      string,
      unknown
    >
    const romId = play.romId
    if (typeof romId !== 'number' || !Number.isSafeInteger(romId) || romId <= 0) {
      return refused('child-play')
    }
    request.play = { romId }
  }
  if (r.owner !== undefined) {
    const owner = (typeof r.owner === 'object' && r.owner !== null ? r.owner : {}) as Record<
      string,
      unknown
    >
    const { home, flatpakUserDir } = owner
    if (!absolute(home) || !absolute(flatpakUserDir)) return refused('child-owner')
    request.owner = { home, flatpakUserDir }
  }
  return { kind: 'request', request }
}

/** What the child did with its request to play. */
export type PlayOutcome = 'none' | 'already-played' | 'played' | 'not-installed' | 'failed'

export interface PlayDeps {
  home: string
  /** Queue the game's download, or find it already on disk. */
  download: (romId: number) => Promise<unknown>
  /** Resolves once the download queue has stopped moving. */
  whenIdle: () => Promise<void>
  installed: (romId: number) => boolean
  /** Play the game, resolving when its session has ended. */
  launch: (romId: number) => Promise<unknown>
}

/**
 * Download and play the requested game, once per home.
 *
 * The session's upload is the launcher's, as after any game, so the journal it
 * leaves behind is the one an ordinary session leaves. Nothing here is thrown:
 * the self-test reads what happened from the fake's state and the child's log.
 */
export async function playRequested(request: ChildRequest, deps: PlayDeps): Promise<PlayOutcome> {
  if (!request.play) return 'none'
  const { romId } = request.play
  const marker = join(deps.home, PLAYED_FILE)
  if (existsSync(marker)) {
    log.info('selftest', 'the requested game was played by an earlier start', { romId })
    return 'already-played'
  }
  try {
    // Before anything is fetched: a start killed at any point after this one
    // must not begin a second session.
    writeFileSync(marker, `${romId}\n`)
    await deps.download(romId)
    await deps.whenIdle()
    if (!deps.installed(romId)) {
      log.warn('selftest', 'the requested game did not arrive', { romId })
      return 'not-installed'
    }
    log.info('selftest', 'playing the requested game', { romId })
    await deps.launch(romId)
    return 'played'
  } catch (error) {
    log.warn('selftest', 'the requested game could not be played', {
      romId,
      error: error instanceof Error ? error.message : String(error)
    })
    return 'failed'
  }
}

function absolute(value: unknown): value is string {
  return typeof value === 'string' && isAbsolute(value) && !value.includes('\0')
}

function refused(reason: string): { kind: 'refused'; reason: string } {
  log.warn('selftest', 'refused the child request', { reason })
  return { kind: 'refused', reason }
}
