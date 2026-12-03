import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs'
import { join } from 'node:path'
import type { WebContents } from 'electron'
import { log } from './log.ts'
import type { RommixImport } from './rommiximport.ts'
import type { CheckResult, Scenario } from './selftest.ts'
import type { Store } from './store.ts'

/**
 * `import.rommix` (M1-30): stock RomMix's sign-in, accepted on the sign-in
 * screen the way the owner accepts it, reaches a signed-in Home, and RomMix's
 * own files are as they were.
 *
 * The test home starts signed in (run.sh's import), so the page signs out
 * first, through Settings, which is what puts a player on that screen with no
 * server. The import's requests go through the read-only guard like every
 * other, and `safety.server-readonly` holds them to GET and HEAD; with the
 * guard on no device is registered, so none may be stored. The run's own
 * sign-in is put back afterwards, so the checks after this one run as before.
 * Only codes, times and yes/no reach the summary, never the address or token.
 */

export const IMPORT_CHECK = 'import.rommix'

/** How long the page has for each step: sign out, the offer, then Home. */
export const IMPORT_TIMEOUT_MS = 30_000

/** Why the check was skipped or failed. Codes, not prose: they are read by the agent. */
export const IMPORT_REASON = {
  noRommix: 'no-rommix',
  encrypted: 'rommix-encrypted',
  notClientToken: 'rommix-not-client-token',
  notOffered: 'not-offered',
  noHome: 'no-home',
  otherToken: 'not-rommix-token',
  deviceStored: 'device-id-stored',
  rommixChanged: 'rommix-changed',
  aborted: 'aborted-by-user'
} as const

/** The files of RomMix's the import reads, under its root. */
const ROMMIX_FILES = [join('config', 'settings.json'), join('config', 'credentials.bin')]

/**
 * What RomMix's files are, to compare before and after: each one's kind, mode,
 * size, modification time and contents, never through a link. Compared, never
 * published, since it is a digest of the owner's credentials.
 */
export function rommixFingerprint(root: string): string {
  const hash = createHash('sha256')
  for (const file of ROMMIX_FILES) {
    hash.update(`${file}\0`)
    let fd: number
    try {
      fd = openSync(
        join(root, file),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
      )
    } catch (cause) {
      hash.update(`missing:${(cause as NodeJS.ErrnoException).code ?? 'unknown'}\0`)
      continue
    }
    try {
      const stat = fstatSync(fd)
      hash.update(`${stat.mode}:${stat.size}:${stat.mtimeMs}\0`)
      if (stat.isFile()) {
        const chunk = Buffer.alloc(64 * 1024)
        let at = 0
        for (;;) {
          const got = readSync(fd, chunk, 0, chunk.length, at)
          if (got === 0) break
          hash.update(chunk.subarray(0, got))
          at += got
        }
      }
    } finally {
      closeSync(fd)
    }
  }
  return hash.digest('hex')
}

export interface ImportDeps {
  /** Stock RomMix's sign-in as the offer reads it. */
  found: () => RommixImport
  fingerprint: (root: string) => string
  /** The running app's store, whose sign-in the page changes and this puts back. */
  store: Pick<Store, 'server' | 'credentials' | 'setServer' | 'setCredentials'>
  /** Sign out, accept the offer and reach a signed-in Home; null, or what went wrong. */
  press: (signal: AbortSignal) => Promise<string | null>
}

export function importScenario(deps: ImportDeps): Scenario {
  return async ({ signal }) => {
    const metrics: CheckResult['metrics'] = {}
    const result = (outcome: CheckResult['result'], reason: string | null): CheckResult => ({
      id: IMPORT_CHECK,
      result: outcome,
      metrics,
      thresholds: {},
      reason,
      evidence: []
    })
    const found = deps.found()
    metrics.rommix = found.kind
    if (found.kind === 'none') return result('skip', IMPORT_REASON.noRommix)
    if (found.kind === 'encrypted') return result('skip', IMPORT_REASON.encrypted)
    const token = found.signin.credentials.clientToken
    if (!token) return result('skip', IMPORT_REASON.notClientToken)
    if (signal.aborted) return result('skip', IMPORT_REASON.aborted)

    const before = deps.fingerprint(found.root)
    const saved = { server: deps.store.server, credentials: { ...deps.store.credentials } }
    const started = performance.now()
    let failed: string | null
    let tokenFromRommix: boolean
    let deviceStored: boolean
    try {
      failed = await deps.press(signal)
      metrics.signInMs = Math.round(performance.now() - started)
      const now = deps.store.credentials
      tokenFromRommix = now.clientToken === token
      deviceStored = now.deviceId !== null
    } finally {
      // The run's own sign-in, whatever the page got to, so the checks after
      // this one are not run on RomMix's token or signed out.
      deps.store.setServer(saved.server)
      deps.store.setCredentials(saved.credentials)
    }
    const unchanged = deps.fingerprint(found.root) === before
    metrics.tokenFromRommix = tokenFromRommix ? 'yes' : 'no'
    metrics.deviceIdStored = deviceStored ? 'yes' : 'no'
    metrics.rommixUnchanged = unchanged ? 'yes' : 'no'
    // RomMix's files first, even in a run that was stopped: a change there is
    // the one thing that outlives the run.
    if (!unchanged) return result('fail', IMPORT_REASON.rommixChanged)
    if (signal.aborted) return result('skip', IMPORT_REASON.aborted)
    if (failed) return result('fail', failed)
    if (!tokenFromRommix) return result('fail', IMPORT_REASON.otherToken)
    if (deviceStored) return result('fail', IMPORT_REASON.deviceStored)
    return result('pass', null)
  }
}

/**
 * Run in the page: Settings from the menu bar, Sign out, then on the sign-in
 * screen the offer's "Use this sign-in", each pressed with A through the focus
 * engine as `reportProbe` presses them, and Home signed in. Resolves with null,
 * or with the code of the step that did not come.
 */
export function importProbe(timeoutMs = IMPORT_TIMEOUT_MS): string {
  return `(async () => {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    const waitFor = async (look) => {
      const until = Date.now() + ${Math.round(timeoutMs)}
      while (Date.now() < until) {
        const found = look()
        if (found) return found
        await sleep(50)
      }
      return null
    }
    const press = async (element) => {
      const box = element.getBoundingClientRect()
      let nudge = 0
      const highlighted = await waitFor(() => {
        if (element.dataset.focused === 'true') return true
        element.dispatchEvent(new MouseEvent('mousemove', {
          bubbles: true,
          clientX: Math.round(box.left + box.width / 2) + nudge,
          clientY: Math.round(box.top + box.height / 2)
        }))
        nudge = 1 - nudge
        return element.dataset.focused === 'true'
      })
      if (!highlighted) return false
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      return true
    }
    const menu = await waitFor(() => document.querySelector('.topbar__nav [data-route="settings"]'))
    if (!menu) return 'no-menu-item'
    menu.click()
    const signOut = await waitFor(() =>
      document.querySelector('[data-screen="settings"] [data-action="disconnect"]')
    )
    if (!signOut) return 'no-sign-out'
    if (!(await press(signOut))) return 'sign-out-not-highlighted'
    const offer = await waitFor(() =>
      document.querySelector('[data-offer="rommix"] [data-action="import-rommix"]')
    )
    if (!offer) return '${IMPORT_REASON.notOffered}'
    if (!(await press(offer))) return 'offer-not-highlighted'
    const home = await waitFor(() =>
      document.querySelector('[data-screen="home"]') && document.querySelector('.topbar__account')
    )
    return home ? null : '${IMPORT_REASON.noHome}'
  })()`
}

/** `importProbe` in the window; a probe that throws is 'probe-failed'. */
export function pressImport(
  contents: Pick<WebContents, 'executeJavaScript'>,
  timeoutMs = IMPORT_TIMEOUT_MS
): Promise<string | null> {
  return contents.executeJavaScript(importProbe(timeoutMs), true).then(
    (failed: unknown) => (typeof failed === 'string' ? failed : null),
    (cause: unknown) => {
      log.warn('selftest', 'accepting the RomMix sign-in failed', { cause })
      return 'probe-failed'
    }
  )
}
