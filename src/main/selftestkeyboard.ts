import { join } from 'node:path'
import type { WebContents } from 'electron'
import { SKIP, type CheckResult, type Scenario } from './selftest.ts'
import { SELF_TEST_PAD } from './selftestidle.ts'
import { writeWhole } from './selftestshots.ts'

/**
 * `keyboard.osk` (M3-06): the in-app keyboard types a search and a server
 * address when driven through the app's own pad reading.
 *
 * The pad is a scripted one inside the page, read by the same poll that reads
 * a real controller (`useGamepad`), beside any real one. Nothing reaches the
 * device's input devices; the pad carries `SELF_TEST_PAD`, so the run's abort
 * on input passes over it, and a real controller touched meanwhile still ends
 * the run. The keyboard is
 * opened by a push to the page (`selftest:keyboard`) over a value of its own,
 * not over a real box, so the owner's server is asked nothing and none of the
 * owner's settings is written. Only the keyboard's panel is captured.
 */

export const KEYBOARD_CHECK = 'keyboard.osk'

/** What is typed, and on which layout; fixed, so the results carry nothing of the owner's. */
export const TYPINGS = [
  { name: 'search', layout: 'text', text: 'tobu tobu' },
  { name: 'address', layout: 'url', text: 'https://romm.invalid:8080' }
] as const

export type Typing = (typeof TYPINGS)[number]

/** How long one typing is given, d-pad walks and presses together. */
export const TYPE_WAIT_MS = 60_000

export const keyboardShot = (name: string): string => `shots/keyboard-${name}.png`

/** What one typing came to. */
export interface Typed {
  /** The keyboard's text line once the last key was pressed, or null when it never drew. */
  text: string | null
  /** Pad presses it took, d-pad and A together. */
  presses: number
  /** Whether Start put the keyboard away. */
  closed: boolean
  ms: number
}

export interface KeyboardDeps {
  /** Open the keyboard for one typing, or put it away. */
  show: (typing: Typing | null) => Promise<void>
  /** Drive the scripted pad: walk to each key, press A, then Start. The PNG is the panel before Start. */
  type: (
    typing: Typing,
    waitMs: number,
    signal: AbortSignal
  ) => Promise<Typed & { png: Buffer | null }>
  resultsDir: string
  waitMs?: number
}

/**
 * Passes when both typings come out exactly as asked, Start closes the
 * keyboard each time, and both panels are captured.
 */
export function keyboardScenario(deps: KeyboardDeps): Scenario {
  return async ({ signal }) => {
    const metrics: CheckResult['metrics'] = {}
    const evidence: string[] = []
    const failed: string[] = []
    const result = (outcome: CheckResult['result'], reason: string | null): CheckResult => ({
      id: KEYBOARD_CHECK,
      result: outcome,
      metrics,
      thresholds: {},
      reason,
      evidence
    })
    for (const typing of TYPINGS) {
      if (signal.aborted) return result('skip', SKIP.aborted)
      await deps.show(typing)
      let typed: Typed & { png: Buffer | null }
      try {
        typed = await deps.type(typing, deps.waitMs ?? TYPE_WAIT_MS, signal)
      } finally {
        await deps.show(null)
      }
      if (signal.aborted) return result('skip', SKIP.aborted)
      metrics[`${typing.name}.typed`] = typed.text === typing.text ? 1 : 0
      metrics[`${typing.name}.presses`] = typed.presses
      metrics[`${typing.name}.ms`] = typed.ms
      metrics[`${typing.name}.closed`] = typed.closed ? 1 : 0
      if (typed.png) {
        writeWhole(join(deps.resultsDir, keyboardShot(typing.name)), typed.png)
        evidence.push(keyboardShot(typing.name))
      }
      if (typed.text === null) failed.push(`${typing.name}-not-shown`)
      else if (typed.text !== typing.text) failed.push(`${typing.name}-mistyped`)
      if (typed.text !== null && !typed.closed) failed.push(`${typing.name}-not-closed`)
      if (typed.text !== null && !typed.png) failed.push(`${typing.name}-not-captured`)
    }
    if (signal.aborted) return result('skip', SKIP.aborted)
    return failed.length ? result('fail', failed.join(',')) : result('pass', null)
  }
}

/**
 * How long the first press is held and let go, beyond two frames: long enough
 * for the pad's idle reading to see it (`IDLE_POLL_MS` in the page's
 * `input/gamepad.ts`), after which it reads every frame.
 */
const FIRST_PRESS_MS = 100

/**
 * Set in the page when the run is stopped, so a typing under way ends at its
 * next step rather than pressing on into a person's hands.
 */
const STOP_FLAG = '__galleonKeyboardStop'

/** The standard mapping's buttons, as the app's pad reading numbers them. */
const PAD = { A: 0, START: 9, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 }

/**
 * The page's side: a scripted pad put where the app's poll looks, walked to
 * each key by where the keys are drawn, then taken away again.
 *
 * Kept as one script run in the page, so a typing is one round trip and the
 * presses are timed by the page's own frames, as a real pad's are read.
 */
function typingScript(text: string, waitMs: number): string {
  return `(async () => {
    const PAD = ${JSON.stringify(PAD)}
    const started = performance.now()
    const until = Date.now() + ${Number(waitMs)}
    const frame = () => new Promise((done) => requestAnimationFrame(() => done(true)))
    const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
    const real = navigator.getGamepads
    window.${STOP_FLAG} = false
    const pad = {
      ${SELF_TEST_PAD}: true,
      id: 'Galleon self-test pad',
      index: 0,
      mapping: 'standard',
      connected: true,
      timestamp: performance.now(),
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
      axes: [0, 0, 0, 0]
    }
    let presses = 0
    const set = (index, pressed) => {
      pad.buttons[index] = { pressed, touched: pressed, value: pressed ? 1 : 0 }
      pad.timestamp = performance.now()
    }
    const tap = async (index) => {
      presses += 1
      // The first press may meet the poll at its idle pace, which is slower
      // than a frame; once it has seen a press it reads every frame.
      const idle = presses === 1 ? ${FIRST_PRESS_MS} : 0
      set(index, true)
      await frame(); await frame(); await sleep(idle)
      set(index, false)
      await frame(); await frame(); await sleep(idle)
    }
    const centre = (el) => {
      const r = el.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    }
    let text = null
    let closed = false
    let png = false
    try {
      navigator.getGamepads = () => [pad, ...Array.from(real.call(navigator)).filter(Boolean)]
      await frame(); await frame()
      while (!window.${STOP_FLAG} && Date.now() < until && !document.querySelector('.osk [data-focused="true"]')) await sleep(50)
      if (!document.querySelector('.osk')) return { text, presses, closed, ms: 0, png }
      let rest = ${JSON.stringify(text)}
      const plan = []
      for (const scheme of ['https://', 'http://']) {
        if (rest.startsWith(scheme)) { plan.push('insert:' + scheme); rest = rest.slice(scheme.length) }
      }
      for (const char of rest) plan.push(char === ' ' ? 'space' : 'char:' + char)
      for (const name of plan) {
        for (;;) {
          if (window.${STOP_FLAG} || Date.now() > until) throw 'stopped'
          const here = document.querySelector('.osk [data-focused="true"]')
          const there = document.querySelector('.osk [data-key="' + name + '"]')
          if (!here || !there) throw 'no-key'
          if (here === there) { await tap(PAD.A); break }
          const a = centre(here), b = centre(there)
          const dy = b.y - a.y, dx = b.x - a.x
          await tap(Math.abs(dy) > 10 ? (dy > 0 ? PAD.DOWN : PAD.UP) : dx > 0 ? PAD.RIGHT : PAD.LEFT)
        }
      }
      await frame(); await frame()
      text = document.querySelector('[data-osk-text]')?.textContent ?? null
      png = true
      return { text, presses, closed, ms: Math.round(performance.now() - started), png }
    } catch {
      text = document.querySelector('[data-osk-text]')?.textContent ?? null
      return { text, presses, closed, ms: Math.round(performance.now() - started), png: false }
    } finally {
      navigator.getGamepads = real
    }
  })()`
}

/** Start, through the same scripted pad, and whether the keyboard went. */
function closingScript(waitMs: number): string {
  return `(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => done(true)))
    const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
    const real = navigator.getGamepads
    const pad = {
      ${SELF_TEST_PAD}: true,
      id: 'Galleon self-test pad',
      index: 0, mapping: 'standard', connected: true, timestamp: performance.now(),
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
      axes: [0, 0, 0, 0]
    }
    try {
      navigator.getGamepads = () => [pad, ...Array.from(real.call(navigator)).filter(Boolean)]
      await frame(); await frame()
      pad.buttons[${PAD.START}] = { pressed: true, touched: true, value: 1 }
      await frame(); await frame(); await sleep(40)
      pad.buttons[${PAD.START}] = { pressed: false, touched: false, value: 0 }
      const until = Date.now() + ${Number(waitMs)}
      while (Date.now() < until && document.querySelector('.osk')) await sleep(50)
      return !document.querySelector('.osk')
    } finally {
      navigator.getGamepads = real
    }
  })()`
}

/** The keyboard's panel. */
const PANEL = `document.querySelector('.osk')?.closest('[role="dialog"]')`

/** How long Start is given to put the keyboard away. */
const CLOSE_WAIT_MS = 5_000

/** `show` and `type` against the app's page. */
export function keyboardPage(
  contents: Pick<WebContents, 'send' | 'executeJavaScript' | 'capturePage'>
): Pick<KeyboardDeps, 'show' | 'type'> {
  return {
    show: async (typing) => {
      // The page listens from its shell, which a self-test can reach before
      // the shell is drawn; a push before then would be lost.
      if (typing)
        await contents.executeJavaScript(
          `(async () => {
            const until = Date.now() + ${CLOSE_WAIT_MS}
            while (Date.now() < until && !document.querySelector('.topbar')) {
              await new Promise((resolve) => setTimeout(resolve, 100))
            }
          })()`,
          true
        )
      contents.send(
        'selftest:keyboard',
        typing ? { name: typing.name, layout: typing.layout } : null
      )
    },
    type: async (typing, waitMs, signal) => {
      const stop = (): void => {
        void contents.executeJavaScript(`window.${STOP_FLAG} = true`, true).catch(() => undefined)
      }
      signal.addEventListener('abort', stop, { once: true })
      // The flag is cleared as the typing starts, so a stop that came first is
      // answered here instead.
      if (signal.aborted) {
        signal.removeEventListener('abort', stop)
        return { text: null, presses: 0, closed: false, ms: 0, png: null }
      }
      let typed: { text: string | null; presses: number; closed: boolean; ms: number; png: boolean }
      try {
        typed = (await contents.executeJavaScript(
          typingScript(typing.text, waitMs),
          true
        )) as typeof typed
      } finally {
        signal.removeEventListener('abort', stop)
      }
      // Stopped by a person: nothing more is pressed, and the caller puts the
      // keyboard away.
      if (signal.aborted) return { ...typed, closed: false, png: null }
      let png: Buffer | null = null
      if (typed.png) {
        const rect = (await contents.executeJavaScript(
          `(() => {
            const r = ${PANEL}?.getBoundingClientRect()
            return r ? { x: Math.floor(r.x), y: Math.floor(r.y), width: Math.ceil(r.width), height: Math.ceil(r.height) } : null
          })()`,
          true
        )) as { x: number; y: number; width: number; height: number } | null
        if (rect && rect.width > 0 && rect.height > 0) {
          const image = (await contents.capturePage(rect)).toPNG()
          png = image.length ? image : null
        }
      }
      const closed =
        typed.text !== null &&
        ((await contents.executeJavaScript(closingScript(CLOSE_WAIT_MS), true)) as boolean)
      return { ...typed, closed, png }
    }
  }
}
