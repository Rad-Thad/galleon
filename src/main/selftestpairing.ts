import { join } from 'node:path'
import type { WebContents } from 'electron'
import type { PairingStarted } from '@shared/pairing'
import { SKIP, type CheckResult, type Scenario } from './selftest.ts'
import { writeWhole } from './selftestshots.ts'

/**
 * `pairing.screen` (M1-22): the pairing screen, given a made-up code and asking
 * no server anything, shows the code, the QR code and the address together on
 * the Nova's 4:3 screen without scrolling.
 *
 * The code is pushed to the page (`selftest:pairing`), which draws the same
 * overlay the sign-in screen does in its preview mode, so nothing is polled.
 * The screen behind it is the owner's library, so only the dialog's own panel
 * is captured.
 */

export const PAIRING_SCREEN_CHECK = 'pairing.screen'

/** The screen the check is about, in device pixels; any other is a skip. */
export const NOVA_SCREEN = { width: 1280, height: 960 }

/** A pairing no server issued, on an address that cannot resolve. */
export const FAKE_PAIRING: PairingStarted = {
  device_code: 'self-test-device-code',
  user_code: 'TEST-CODE',
  verification_path: '/pair/device',
  verification_path_complete: '/pair/device?user_code=TEST-CODE',
  expires_in: 600,
  interval: 5,
  baseUrl: 'http://romm.invalid'
}

/** How long the page is given to draw the pairing screen. */
export const SHOW_WAIT_MS = 5_000

export const PAIRING_SHOT = 'shots/pairing-screen.png'

/** What the page measured of the pairing screen once it was drawn. */
export interface PairingLayout {
  /** The display in device pixels: the Nova's panel, which the app fills there. */
  screen: { width: number; height: number }
  /** The window the screen was drawn in, in device pixels. */
  window: { width: number; height: number }
  /** Which of the code, the QR code and the address were drawn whole inside the panel and the window. */
  inside: { code: boolean; qr: boolean; url: boolean }
  /** Whether the panel's content runs past it, so that it scrolls. */
  scrolls: boolean
  /** The code as drawn, to tell the made-up one from anything else. */
  code: string
}

export interface PairingScreenDeps {
  /** Push the pairing to the page once it can draw it, or null to put the screen away. */
  show: (pairing: PairingStarted | null) => Promise<void>
  /** The layout once the screen with `code` is drawn, or null when it never was. */
  measure: (code: string, waitMs: number) => Promise<PairingLayout | null>
  /** The dialog's panel as a PNG, or null. */
  capture: () => Promise<Buffer | null>
  resultsDir: string
  waitMs?: number
}

/**
 * Passes when the screen drew the made-up code with its QR code and address
 * whole inside the panel and the window, the panel does not scroll, and the
 * display is the Nova's. On any other display it is a skip, never a pass: this
 * is about the 4:3 screen. The window's own size is reported beside it, since
 * the app fills the display only where something makes it fullscreen.
 */
export function pairingScreenScenario(deps: PairingScreenDeps): Scenario {
  return async ({ signal }) => {
    const result = (
      outcome: CheckResult['result'],
      reason: string | null,
      metrics: CheckResult['metrics'],
      evidence: string[] = []
    ): CheckResult => ({
      id: PAIRING_SCREEN_CHECK,
      result: outcome,
      metrics,
      thresholds: { ...NOVA_SCREEN },
      reason,
      evidence
    })
    if (signal.aborted) return result('skip', SKIP.aborted, {})
    await deps.show(FAKE_PAIRING)
    try {
      const layout = await deps.measure(FAKE_PAIRING.user_code, deps.waitMs ?? SHOW_WAIT_MS)
      if (!layout) return result('fail', 'not-shown', {})
      const metrics: CheckResult['metrics'] = {
        width: layout.screen.width,
        height: layout.screen.height,
        windowWidth: layout.window.width,
        windowHeight: layout.window.height,
        codeInside: layout.inside.code ? 1 : 0,
        qrInside: layout.inside.qr ? 1 : 0,
        urlInside: layout.inside.url ? 1 : 0,
        scrolls: layout.scrolls ? 1 : 0
      }
      const evidence: string[] = []
      const png = await deps.capture()
      if (png) {
        writeWhole(join(deps.resultsDir, PAIRING_SHOT), png)
        evidence.push(PAIRING_SHOT)
      }
      if (layout.screen.width !== NOVA_SCREEN.width || layout.screen.height !== NOVA_SCREEN.height)
        return result('skip', 'not-the-nova-screen', metrics, evidence)
      const missing = (['code', 'qr', 'url'] as const).filter((part) => !layout.inside[part])
      const failed = [
        ...(layout.code === FAKE_PAIRING.user_code ? [] : ['wrong-code']),
        ...missing.map((part) => `${part}-not-inside`),
        ...(layout.scrolls ? ['scrolls'] : []),
        ...(png ? [] : ['not-captured'])
      ]
      if (failed.length) return result('fail', failed.join(','), metrics, evidence)
      return result('pass', null, metrics, evidence)
    } finally {
      await deps.show(null)
    }
  }
}

/** The dialog the pairing screen is drawn in. */
const PANEL = `document.querySelector('.pair-code')?.closest('[role="dialog"]')`

/** `show`, `measure` and `capture` against the app's page. */
export function pairingPage(
  contents: Pick<WebContents, 'send' | 'executeJavaScript' | 'capturePage'>
): Pick<PairingScreenDeps, 'show' | 'measure' | 'capture'> {
  return {
    show: async (pairing) => {
      // The page listens from its shell, which a self-test can reach before
      // the shell is drawn; a push before then would be lost.
      if (pairing)
        await contents.executeJavaScript(
          `(async () => {
            const until = Date.now() + ${SHOW_WAIT_MS}
            while (Date.now() < until && !document.querySelector('.topbar')) {
              await new Promise((resolve) => setTimeout(resolve, 100))
            }
          })()`,
          true
        )
      contents.send('selftest:pairing', pairing)
    },
    measure: (code, waitMs) =>
      contents.executeJavaScript(
        `(async () => {
          const until = Date.now() + ${Number(waitMs)}
          while (Date.now() < until) {
            if (document.querySelector('.pair-code')?.textContent === ${JSON.stringify(code)}) break
            await new Promise((resolve) => setTimeout(resolve, 100))
          }
          const panel = ${PANEL}
          if (!panel) return null
          // Measured once a frame with it has been drawn.
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const box = panel.getBoundingClientRect()
          const inside = (selector) => {
            const r = panel.querySelector(selector)?.getBoundingClientRect()
            return !!r && r.width > 0 && r.height > 0 &&
              r.left >= box.left - 1 && r.right <= box.right + 1 &&
              r.top >= box.top - 1 && r.bottom <= box.bottom + 1 &&
              r.left >= -1 && r.top >= -1 &&
              r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1
          }
          const scroller = [panel, ...panel.querySelectorAll('*')].some(
            (node) => node.scrollHeight > node.clientHeight + 1 &&
              ['auto', 'scroll'].includes(getComputedStyle(node).overflowY)
          )
          return {
            screen: {
              width: Math.round(screen.width * devicePixelRatio),
              height: Math.round(screen.height * devicePixelRatio)
            },
            window: {
              width: Math.round(innerWidth * devicePixelRatio),
              height: Math.round(innerHeight * devicePixelRatio)
            },
            inside: { code: inside('.pair-code'), qr: inside('.pair-qr svg'), url: inside('.pair-url') },
            scrolls: scroller,
            code: document.querySelector('.pair-code')?.textContent ?? ''
          }
        })()`,
        true
      ) as Promise<PairingLayout | null>,
    capture: async () => {
      const rect = (await contents.executeJavaScript(
        `(() => {
          const r = ${PANEL}?.getBoundingClientRect()
          return r ? { x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.width), height: Math.ceil(r.height) } : null
        })()`,
        true
      )) as { x: number; y: number; width: number; height: number } | null
      if (!rect || rect.width <= 0 || rect.height <= 0) return null
      const png = (await contents.capturePage(rect)).toPNG()
      return png.length ? png : null
    }
  }
}
