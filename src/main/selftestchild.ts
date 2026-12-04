import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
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

export interface ChildRequest {
  schema: 1
  fakeRomm: FakeRomm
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
  // Only the two fields, so nothing else written beside them travels on.
  const { baseUrl, tokenFile } = r.fakeRomm
  return { kind: 'request', request: { schema: 1, fakeRomm: { baseUrl, tokenFile } } }
}

function refused(reason: string): { kind: 'refused'; reason: string } {
  log.warn('selftest', 'refused the child request', { reason })
  return { kind: 'refused', reason }
}
