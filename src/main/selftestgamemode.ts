import { join } from 'node:path'
import type { WebContents } from 'electron'
import { SKIP, type CheckResult, type Scenario } from './selftest.ts'
import { writeWhole } from './selftestshots.ts'

/**
 * `gamemode.detect` (M3-05): in Steam's Game Mode, the quit dialog offers Back
 * to Steam and Switch to Desktop, and none of the machine's own power actions.
 *
 * The dialog is opened by a push to the page (`selftest:quit`) rather than by
 * pressing B, so the screen the run happens to be on does not decide whether
 * it opens, and nothing in it is pressed: what it offers is read, its panel is
 * captured, and it is put away again. Nothing is executed.
 */

export const GAMEMODE_CHECK = 'gamemode.detect'

/** How long the page is given to draw the dialog and learn what it offers. */
export const SHOW_WAIT_MS = 5_000

export const GAMEMODE_SHOT = 'shots/quit-gamemode.png'

/** What the dialog offered once it knew. */
export interface QuitOffer {
  /** `steam` for Back to Steam, `app` for Quit Galleon. */
  quit: string
  /** The power actions drawn, by name (`desktop`, `suspend`, ...). */
  power: string[]
}

/**
 * Which of the marks `inGameMode` reads were present: names only, so the
 * results say what the session looked like without carrying any value.
 */
export interface GameModeMarks {
  steamId: boolean
  gamescopeDisplay: boolean
  sessionDesktop: boolean
}

export interface GameModeDeps {
  gameMode: () => boolean
  marks: () => GameModeMarks
  /** Open the quit dialog, or put it away. */
  show: (open: boolean) => Promise<void>
  /** What the dialog offers once it has asked, or null when it never drew. */
  read: (waitMs: number) => Promise<QuitOffer | null>
  /** The dialog's panel as a PNG, or null. */
  capture: () => Promise<Buffer | null>
  resultsDir: string
  waitMs?: number
}

/** The power actions that belong to Steam's menu under Game Mode. */
const MACHINE_ACTIONS = ['suspend', 'reboot', 'poweroff']

/**
 * Passes when Game Mode is detected and the dialog offers Back to Steam,
 * Switch to Desktop and no machine power action. Outside Game Mode it is a
 * skip, never a pass, since that is not what the check is about.
 */
export function gameModeScenario(deps: GameModeDeps): Scenario {
  return async ({ signal }) => {
    const marks = deps.marks()
    const base: CheckResult['metrics'] = {
      gameMode: deps.gameMode() ? 1 : 0,
      steamId: marks.steamId ? 1 : 0,
      gamescopeDisplay: marks.gamescopeDisplay ? 1 : 0,
      sessionDesktop: marks.sessionDesktop ? 1 : 0
    }
    const result = (
      outcome: CheckResult['result'],
      reason: string | null,
      metrics: CheckResult['metrics'] = base,
      evidence: string[] = []
    ): CheckResult => ({
      id: GAMEMODE_CHECK,
      result: outcome,
      metrics,
      thresholds: {},
      reason,
      evidence
    })
    if (signal.aborted) return result('skip', SKIP.aborted)
    if (!base.gameMode) return result('skip', 'not-game-mode')
    await deps.show(true)
    try {
      const offer = await deps.read(deps.waitMs ?? SHOW_WAIT_MS)
      if (!offer) return result('fail', 'not-shown')
      const machine = offer.power.filter((action) => MACHINE_ACTIONS.includes(action))
      const metrics: CheckResult['metrics'] = {
        ...base,
        backToSteam: offer.quit === 'steam' ? 1 : 0,
        desktopOffered: offer.power.includes('desktop') ? 1 : 0,
        machineActions: machine.length,
        offered: offer.power.join(' ')
      }
      const evidence: string[] = []
      const png = await deps.capture()
      if (png) {
        writeWhole(join(deps.resultsDir, GAMEMODE_SHOT), png)
        evidence.push(GAMEMODE_SHOT)
      }
      const failed = [
        ...(metrics.backToSteam ? [] : ['no-back-to-steam']),
        ...(metrics.desktopOffered ? [] : ['no-switch-to-desktop']),
        ...(machine.length ? ['machine-actions-offered'] : []),
        ...(png ? [] : ['not-captured'])
      ]
      if (failed.length) return result('fail', failed.join(','), metrics, evidence)
      return result('pass', null, metrics, evidence)
    } finally {
      await deps.show(false)
    }
  }
}

/** The quit dialog's panel, once it has learnt what to offer. */
const PANEL = `document.querySelector('[data-quit-offers="ready"]')?.closest('[role="dialog"]')`

/** `show`, `read` and `capture` against the app's page. */
export function gameModePage(
  contents: Pick<WebContents, 'send' | 'executeJavaScript' | 'capturePage'>
): Pick<GameModeDeps, 'show' | 'read' | 'capture'> {
  return {
    show: async (open) => {
      // The page listens from its shell, which a self-test can reach before
      // the shell is drawn; a push before then would be lost.
      if (open)
        await contents.executeJavaScript(
          `(async () => {
            const until = Date.now() + ${SHOW_WAIT_MS}
            while (Date.now() < until && !document.querySelector('.topbar')) {
              await new Promise((resolve) => setTimeout(resolve, 100))
            }
          })()`,
          true
        )
      contents.send('selftest:quit', open)
    },
    read: (waitMs) =>
      contents.executeJavaScript(
        `(async () => {
          const until = Date.now() + ${Number(waitMs)}
          while (Date.now() < until && !(${PANEL})) {
            await new Promise((resolve) => setTimeout(resolve, 100))
          }
          const panel = ${PANEL}
          if (!panel) return null
          // Read once a frame with it has been drawn, so the capture matches.
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          return {
            quit: panel.querySelector('[data-quit]')?.dataset.quit ?? '',
            power: [...panel.querySelectorAll('[data-action^="power-"]')].map((el) =>
              el.dataset.action.slice('power-'.length)
            )
          }
        })()`,
        true
      ) as Promise<QuitOffer | null>,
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
