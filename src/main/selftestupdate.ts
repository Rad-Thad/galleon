import { mkdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { WebContents } from 'electron'
import { log } from './log.ts'
import type { CheckResult, Scenario } from './selftest.ts'
import { writeWhole } from './selftestshots.ts'
import type { Rehearsal } from './update.ts'

/**
 * `update.verify`: the updater, on the device, reads the live channel and its
 * `SHA256SUMS`, takes the image that matches and refuses one that does not,
 * all inside the test home. See `Updater.rehearse`.
 */

export const UPDATE_CHECK = 'update.verify'

/** Where the staged update's notice is captured, within the results. */
export const READY_SHOT = 'shots/update-ready.png'

/** What Settings showed once the update was staged (`UpdateDeps.showReady`). */
export interface ReadyShown {
  /** Whether Steam started the app, which is when restarting is the player's to do. */
  steam: boolean
  /** Whether the notice said to quit and press Play again. */
  quitExplained: boolean
  /** Whether the panel offered to restart into the update. */
  restartOffered: boolean
  /** Whether the panel offered to quit in its place. */
  quitOffered: boolean
  /** The notice as a PNG, or null. */
  png: Buffer | null
}

/** The variable that names a release to rehearse in place of the canary. */
export const UPDATE_SOURCE_VARIABLE = 'GALLEON_UPDATE_SOURCE'

/**
 * The release `update.verify` rehearses, or null for the canary channel.
 *
 * Honoured only in a self-test, like the armadaOS root (ADR 0015): it lets CI
 * serve a release of its own, and outside a self-test it would be a way to
 * hand the updater an image nobody published.
 */
export function updateSource(env: NodeJS.ProcessEnv, selfTest: boolean): string | null {
  if (!selfTest) return null
  return env[UPDATE_SOURCE_VARIABLE]?.trim() || null
}

/** Where in the test home the rehearsal writes, emptied after the check. */
export const REHEARSAL_DIR = 'update-verify'

export interface UpdateDeps {
  rehearse: (dir: string, signal: AbortSignal) => Promise<Rehearsal>
  /** The test home, `GALLEON_HOME`. */
  home: string
  /** The AppImage this run started from, `APPIMAGE`, or null outside one. */
  installed: string | null
  /**
   * Show Settings as it is once an update is staged, capture its notice, and
   * put the real status back (M3-09). Null when the notice was never drawn.
   */
  showReady?: () => Promise<ReadyShown | null>
  resultsDir?: string
}

/**
 * The installed image is looked at before and after: the rehearsal never
 * writes to it, and this is the check that would notice if it ever did.
 *
 * Once the image is verified, Settings is shown as it is when one is staged.
 * Started by Steam, the app cannot restart itself, and the notice has to say
 * to quit and press Play again; elsewhere it offers a restart, and that is
 * recorded without being judged.
 */
export function updateScenario(deps: UpdateDeps): Scenario {
  return async ({ signal }) => {
    const metrics: CheckResult['metrics'] = { image: null, bytes: 0 }
    const evidence: string[] = []
    const result = (outcome: CheckResult['result'], reason: string | null): CheckResult => ({
      id: UPDATE_CHECK,
      result: outcome,
      metrics,
      thresholds: {},
      reason,
      evidence
    })
    if (signal.aborted) return result('skip', 'aborted')
    const before = await fingerprint(deps.installed)
    const dir = join(deps.home, REHEARSAL_DIR)
    let rehearsal: Rehearsal
    try {
      await mkdir(dir, { recursive: true })
      rehearsal = await deps.rehearse(dir, signal)
    } catch (cause) {
      if (signal.aborted) return result('skip', 'aborted')
      log.info('selftest', 'the update rehearsal failed', { cause })
      return result('fail', 'channel-unreadable')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
    metrics.image = rehearsal.name
    metrics.bytes = rehearsal.bytes
    if ((await fingerprint(deps.installed)) !== before) {
      return result('fail', 'installed-image-changed')
    }
    if (rehearsal.failure) return result('fail', rehearsal.failure)
    if (!deps.showReady) return result('pass', null)
    if (signal.aborted) return result('skip', 'aborted')
    const shown = await deps.showReady()
    if (!shown) return result('fail', 'ready-not-shown')
    metrics.steam = shown.steam ? 1 : 0
    metrics.quitExplained = shown.quitExplained ? 1 : 0
    metrics.restartOffered = shown.restartOffered ? 1 : 0
    metrics.quitOffered = shown.quitOffered ? 1 : 0
    if (shown.png && deps.resultsDir) {
      writeWhole(join(deps.resultsDir, READY_SHOT), shown.png)
      evidence.push(READY_SHOT)
    }
    if (shown.steam && !shown.quitExplained) return result('fail', 'quit-not-explained')
    if (shown.steam && shown.restartOffered) return result('fail', 'restart-offered')
    if (shown.steam && !shown.quitOffered) return result('fail', 'quit-not-offered')
    if (!shown.png) return result('fail', 'ready-not-captured')
    return result('pass', null)
  }
}

/** Size, change time and inode: what a write or a rename onto it changes. */
async function fingerprint(path: string | null): Promise<string | null> {
  if (!path) return null
  try {
    const { size, ctimeMs, ino } = await stat(path)
    return `${size}:${ctimeMs}:${ino}`
  } catch {
    return 'missing'
  }
}

/** How long Settings, its System tab and then the notice are each given to draw. */
export const READY_WAIT_MS = 10_000

/** The page script's wait for one element, `look`, up to `READY_WAIT_MS`. */
function waiting(look: string): string {
  return `(async () => {
    const until = Date.now() + ${READY_WAIT_MS}
    while (Date.now() < until) {
      const found = (${look})()
      if (found) return found
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    return null
  })()`
}

/** Settings, then its System tab, where `UpdatePanel` is. True once both opened. */
export const OPEN_SYSTEM_SCRIPT = `(async () => {
  const menu = await ${waiting(`() => document.querySelector('.topbar__nav [data-route="settings"]')`)}
  if (!menu) return false
  menu.click()
  const tab = await ${waiting(`() => document.querySelector('[data-screen="settings"] [data-tab="system"]')`)}
  if (!tab) return false
  tab.click()
  return true
})()`

/** The staged update's notice, measured, with its text; null when it never drew. */
/**
 * How many frames in a row the notice has to keep its place before it is
 * measured: the tab's focus scrolls the page smoothly, and a box measured
 * mid-scroll is captured somewhere the notice no longer is.
 */
export const SETTLED_FRAMES = 8

/** Where the notice is now, in whole pixels, or null when it is not drawn; read again after a capture. */
export const NOTICE_BOX_SCRIPT = `(() => {
  const r = document.querySelector('[data-update-ready]')?.getBoundingClientRect()
  return r ? { x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.width), height: Math.ceil(r.height) } : null
})()`

/**
 * The staged update's notice, scrolled to and measured once it has held still,
 * with its text and the buttons beside it; null when it never drew or never
 * held still.
 */
export const NOTICE_SCRIPT = `(async () => {
  const notice = await ${waiting(`() => document.querySelector('[data-update-ready]')`)}
  if (!notice) return null
  notice.scrollIntoView({ block: 'center', behavior: 'instant' })
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()))
  const until = Date.now() + ${READY_WAIT_MS}
  let box = null
  let still = 0
  while (still < ${SETTLED_FRAMES}) {
    if (Date.now() > until) return null
    await frame()
    const now = ${NOTICE_BOX_SCRIPT}
    if (!now) return null
    still = box && JSON.stringify(box) === JSON.stringify(now) ? still + 1 : 0
    box = now
  }
  return {
    ...box,
    text: notice.textContent ?? '',
    restart: Boolean(document.querySelector('[data-screen="settings"] [data-action="update-restart"]')),
    quit: Boolean(document.querySelector('[data-screen="settings"] [data-action="update-quit"]'))
  }
})()`

/** How many times a capture is taken again when the notice moved during it. */
export const CAPTURE_TRIES = 3

interface Box {
  x: number
  y: number
  width: number
  height: number
}

const sameBox = (a: Box, b: Box | null): boolean =>
  b !== null && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height

/**
 * The page's side of `showReady`: Settings, its System tab, and the notice of
 * a staged update, measured and captured. `staged` is sent to the page as the
 * updater's own status would be; `restore` sends the real one back however
 * it went. `quitText` is the sentence a Steam-started app shows in place of a
 * restart (`UpdateStatus.restartBlocked`), null when the app can restart.
 *
 * The staged status is sent only once Settings is open: the page asks for the
 * updater's status once as it starts, and an answer arriving after a push
 * would draw the real status over the staged one.
 */
export function readyPage(
  contents: Pick<WebContents, 'send' | 'executeJavaScript' | 'capturePage'>,
  staged: () => unknown,
  restore: () => unknown,
  quitText: string | null
): () => Promise<ReadyShown | null> {
  return async () => {
    if (!(await contents.executeJavaScript(OPEN_SYSTEM_SCRIPT, true))) return null
    contents.send('update:status', staged())
    try {
      let rect: (Box & { text: string; restart: boolean; quit: boolean }) | null = null
      let png: Buffer | null = null
      // Measured, captured, and measured again: a capture counts only when the
      // notice was where it was measured on both sides of it.
      for (let attempt = 0; attempt < CAPTURE_TRIES && !png; attempt += 1) {
        rect = await contents.executeJavaScript(NOTICE_SCRIPT, true)
        if (!rect) return null
        if (rect.width <= 0 || rect.height <= 0) break
        const area = { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
        const image = (await contents.capturePage(area)).toPNG()
        const after = (await contents.executeJavaScript(NOTICE_BOX_SCRIPT, true)) as Box | null
        if (image.length && sameBox(area, after)) png = image
      }
      if (!rect) return null
      return {
        steam: quitText !== null,
        quitExplained: quitText !== null && rect.text.includes(quitText),
        restartOffered: rect.restart,
        quitOffered: rect.quit,
        png
      }
    } finally {
      contents.send('update:status', restore())
    }
  }
}
