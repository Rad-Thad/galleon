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

/**
 * The direct approval address for a pairing on the server at `baseUrl`.
 *
 * `verification_path_complete` is used when it names the page, unwrapped when
 * it is a login redirect to it (`/login?next=…`), and the code is added when
 * the path RomM gave carries none.
 */
export function pairingUrl(
  baseUrl: string,
  init: Pick<RommDeviceAuthInit, 'user_code' | 'verification_path' | 'verification_path_complete'>
): string {
  const server = new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`)
  const given = init.verification_path_complete || init.verification_path
  // Resolved against the server's root, never its own path: RomM's paths are
  // absolute, and an address saved with a path (a RomM behind a prefix) keeps
  // it through `base`.
  const base = server.pathname.replace(/\/+$/, '')
  const resolve = (path: string): URL =>
    /^https?:\/\//i.test(path) ? new URL(path) : new URL(`${base}${path}`, server.origin)
  let url = resolve(given)
  const next = url.pathname.endsWith('/login') ? url.searchParams.get('next') : null
  if (next) url = resolve(next.startsWith('/') ? next : `/${next}`)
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
