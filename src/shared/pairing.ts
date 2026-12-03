import type { RommDeviceAuthInit } from './types/romm.ts'

/**
 * Device pairing, as the screen and the main process both see it (M1-22).
 *
 * The page RomM's pairing approval lives on is `/pair/device?user_code=…`.
 * Approving through a login redirect to it was confusing on the Nova's first
 * pairing, while the page itself, opened in a browser already signed in to
 * RomM, worked; so the address shown and put in the QR code is always the
 * page itself, on the server pairing started on.
 */

/** A pairing as started: RomM's answer, and the address it was started on. */
export interface PairingStarted extends RommDeviceAuthInit {
  /** The server's address with its scheme, as the main process resolved it. */
  baseUrl: string
}

const USER_CODE = 'user_code'

/** The approval page, where the server gives nothing usable. */
const APPROVAL_PATH = '/pair/device'

/**
 * The direct approval address for a pairing on the server at `baseUrl`.
 *
 * `verification_path_complete` is used when it names the page, unwrapped when
 * it is a login redirect to it (`/login?next=…`), and the code is added when
 * the path RomM gave carries none. Whatever it says, the address stays on the
 * server pairing started on and on http or https: the QR code is followed by a
 * phone the owner trusts with their RomM session.
 */
export function pairingUrl(
  baseUrl: string,
  init: Pick<RommDeviceAuthInit, 'user_code' | 'verification_path' | 'verification_path_complete'>
): string {
  const server = new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`)
  // Resolved under the server's own path: RomM's paths start at its root, and
  // an address saved with a path (a RomM behind a prefix) keeps it.
  const base = server.pathname.replace(/\/+$/, '')
  const onServer = (path: string): URL | null => {
    const url = new URL(path.startsWith(`${base}/`) && base ? path : `${base}${path}`, server)
    return url.origin === server.origin ? url : null
  }
  const resolve = (path: string): URL | null => {
    try {
      if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('//')) {
        const url = new URL(path, server)
        return url.origin === server.origin ? url : null
      }
      return onServer(path.startsWith('/') ? path : `/${path}`)
    } catch {
      return null
    }
  }
  let url = resolve(init.verification_path_complete || init.verification_path || APPROVAL_PATH)
  const next = url?.pathname.endsWith('/login') ? url.searchParams.get('next') : null
  if (next) url = resolve(next)
  if (!url || url.pathname.endsWith('/login')) url = onServer(APPROVAL_PATH) as URL
  if (!url.searchParams.get(USER_CODE)) url.searchParams.set(USER_CODE, init.user_code)
  url.hash = ''
  return url.toString()
}

/** What one poll of `/api/auth/device/token` came back as. */
export type PairingPoll = 'approved' | 'pending' | 'slow_down' | 'denied' | 'expired'

/** RFC 8628's step for `slow_down`: every later poll waits this much longer. */
export const SLOW_DOWN_SECONDS = 5

/** The shortest wait between polls, whatever the server says. */
const MIN_INTERVAL_SECONDS = 1

/** Where polling stands after a poll: wait and poll again, or stop. */
export type PairingStep =
  | { kind: 'poll'; intervalSeconds: number }
  | { kind: 'paired' }
  | { kind: 'stopped'; reason: 'denied' | 'expired' }

/** The first wait, from RomM's `interval`. */
export function firstStep(interval: number): PairingStep {
  return {
    kind: 'poll',
    intervalSeconds: Math.max(Number.isFinite(interval) ? interval : 0, MIN_INTERVAL_SECONDS)
  }
}

/**
 * The step after a poll answered `poll`, while polling every `intervalSeconds`
 * (RFC 8628, section 3.5): pending keeps the interval, `slow_down` lengthens
 * it for every later poll, and a denial or an expired code ends the pairing.
 */
export function nextStep(intervalSeconds: number, poll: PairingPoll): PairingStep {
  switch (poll) {
    case 'approved':
      return { kind: 'paired' }
    case 'pending':
      return { kind: 'poll', intervalSeconds }
    case 'slow_down':
      return { kind: 'poll', intervalSeconds: intervalSeconds + SLOW_DOWN_SECONDS }
    case 'denied':
    case 'expired':
      return { kind: 'stopped', reason: poll }
  }
}
