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
  /** The notice as a PNG, or null. */
  png: Buffer | null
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
    if (shown.png && deps.resultsDir) {
      writeWhole(join(deps.resultsDir, READY_SHOT), shown.png)
      evidence.push(READY_SHOT)
    }
    if (shown.steam && !shown.quitExplained) return result('fail', 'quit-not-explained')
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

/** How long Settings is given to draw the staged update's notice. */
export const READY_WAIT_MS = 10_000

/**
 * The page's side of `showReady`: Settings, its System tab, and the notice of
 * a staged update, measured and captured. `staged` is sent to the page as the
 * updater's own status would be; `restore` sends the real one back however
 * it went. `quitText` is the sentence a Steam-started app shows in place of a
 * restart (`UpdateStatus.restartBlocked`), null when the app can restart.
 */
export function readyPage(
  contents: Pick<WebContents, 'send' | 'executeJavaScript' | 'capturePage'>,
  staged: () => unknown,
  restore: () => unknown,
  quitText: string | null
): () => Promise<ReadyShown | null> {
  return async () => {
    contents.send('update:status', staged())
    try {
      const rect = (await contents.executeJavaScript(
        `(async () => {
          const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
          const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()))
          const until = Date.now() + ${READY_WAIT_MS}
          const waitFor = async (look) => {
            while (Date.now() < until) {
              const found = look()
              if (found) return found
              await sleep(50)
            }
            return null
          }
          const menu = await waitFor(() => document.querySelector('.topbar__nav [data-route="settings"]'))
          if (!menu) return null
          menu.click()
          const tab = await waitFor(() => document.querySelector('[data-tab="system"]'))
          if (!tab) return null
          tab.click()
          const notice = await waitFor(() => document.querySelector('[data-update-ready]'))
          if (!notice) return null
          notice.scrollIntoView({ block: 'center' })
          await frame()
          await frame()
          const r = notice.getBoundingClientRect()
          return {
            x: Math.floor(r.x), y: Math.floor(r.y),
            width: Math.ceil(r.width), height: Math.ceil(r.height),
            text: notice.textContent ?? ''
          }
        })()`,
        true
      )) as { x: number; y: number; width: number; height: number; text: string } | null
      if (!rect) return null
      let png: Buffer | null = null
      if (rect.width > 0 && rect.height > 0) {
        const { text: _text, ...area } = rect
        const image = (await contents.capturePage(area)).toPNG()
        png = image.length ? image : null
      }
      return {
        steam: quitText !== null,
        quitExplained: quitText !== null && rect.text.includes(quitText),
        png
      }
    } finally {
      contents.send('update:status', restore())
    }
  }
}
