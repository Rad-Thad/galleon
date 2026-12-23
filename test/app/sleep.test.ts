import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import type { FocusState } from '@shared/api'
import { atHome, startApp, type App, type Pad } from './driver.ts'
import { startFakeRomm, type FakeRomm } from './server.ts'
import { FOCUS_FACT_ATOMS, FOCUSED_APP_ATOM, STEAM_UI_APP } from '../../src/main/focusstate.ts'
import { openDisplay, type X11 } from '../../src/main/x11.ts'

/**
 * M3-03: Galleon sleeps while another app has the screen, and wakes when it
 * is back, through the same path as under gamescope. The test stands in for
 * gamescope on the run's own display: it writes `GAMESCOPE_FOCUSED_APP`, the
 * app with the input, and `GAMESCOPE_FOCUSED_APP_GFX`, the app shown, on the
 * root window, and the app, started with a `SteamAppId` and a shortcut's
 * `SteamGameId` of its own, reads them as it would in Game Mode.
 *
 * What sleeps is counted at the page's globals rather than inside Galleon:
 * every frame loop asks for its next frame through `requestAnimationFrame`,
 * and every interval is armed again through `setInterval` when it wakes, so
 * after one sleep and wake both counts take in every loop without naming one.
 */

const OWN_APP = 3141592653
const OTHER_APP = 1145360
/** The shortcut's app id that Steam's `SteamGameId` carries in its high bits. */
const SHORTCUT_APP = 2847193715
const SHORTCUT_GAME_ID = String((BigInt(SHORTCUT_APP) << 32n) | 0x02000000n)
/** CARDINAL, the type gamescope writes the property in. */
const CARDINAL = 6
/** How long callbacks are counted for, each time. */
const WINDOW_MS = 2000
/**
 * How long a button stays down once the input is back: past the delay a held
 * direction repeats after (REPEAT_DELAY_MS, input/gamepad.ts). A real wait,
 * since that delay runs on the app's own clock.
 */
const HELD_MS = 700

/** Counts frame callbacks and interval callbacks armed from here on. */
const COUNT = `(() => {
  if (window.__frames !== undefined) return true
  window.__frames = 0
  window.__ticks = 0
  const ask = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = (callback) =>
    ask((timestamp) => { window.__frames += 1; callback(timestamp) })
  const every = window.setInterval.bind(window)
  window.setInterval = (callback, ms, ...rest) =>
    every((...args) => { window.__ticks += 1; callback(...args) }, ms, ...rest)
  return true
})()`

/** Keeps what the page is told of the screen from here on: it is told on changes alone. */
const LISTEN = `(() => {
  window.rommix.focus.onState((state) => { window.__focus = state })
  return true
})()`

/**
 * Frame and interval callbacks the page ran over one window. A frame asked
 * for before a sleep may still run after it, so one goes by before the count.
 */
async function countOver(app: App): Promise<{ frames: number; ticks: number }> {
  const read = (): Promise<{ frames: number; ticks: number }> =>
    app.read('({ frames: window.__frames, ticks: window.__ticks })')
  await app.read('new Promise((done) => requestAnimationFrame(() => done(true)))')
  const first = await read()
  await new Promise((done) => setTimeout(done, WINDOW_MS))
  const last = await read()
  return { frames: last.frames - first.frames, ticks: last.ticks - first.ticks }
}

let server: FakeRomm
let app: App
let display: X11
let atom: number
let gfx: number
let pad: Pad

/** Standard mapping: the D-pad's down, and right along the shelf that reaches. */
const DOWN = 13
const RIGHT = 15

/** Says, as gamescope does, which app has the input and which one is shown. */
async function inFront(appId: number, shown = appId): Promise<void> {
  // The app shown goes first: the other way round, a read between the two would
  // find Steam over Galleon on the way to Steam in front of it.
  assert.equal(await display.setProperty32(display.root, gfx, CARDINAL, [shown]), true)
  assert.equal(await display.setProperty32(display.root, atom, CARDINAL, [appId]), true)
}

/** Waits for the page to be told this, which it is once the watch has asked gamescope again. */
async function told(state: FocusState): Promise<void> {
  await app.waitFor(`window.__focus === '${state}'`, `the page to be told "${state}"`)
}

before(async () => {
  const opened = await openDisplay(process.env)
  assert.ok(opened, 'the test display should open')
  display = opened
  const interned = await display.internAtom(FOCUSED_APP_ATOM)
  assert.ok(interned)
  atom = interned
  const shown = await display.internAtom(FOCUS_FACT_ATOMS.gfx)
  assert.ok(shown)
  gfx = shown
  // Before the app starts: its reader gives up for good on a display where
  // gamescope never set the property.
  await inFront(OWN_APP)
  server = await startFakeRomm()
  app = await startApp({
    env: { SteamAppId: String(OWN_APP), SteamGameId: SHORTCUT_GAME_ID },
    baseUrl: server.baseUrl,
    token: server.token,
    // On, so the overlay's frame loop and its power read are among those
    // that must stop.
    settings: { perfOverlay: true }
  })
})

after(async () => {
  // Nothing with the input and nothing shown, which says nothing, for whatever
  // the display runs next. First, so an app that has crashed leaves neither set.
  if (display) {
    await inFront(0)
    display.close()
  }
  await pad?.unplug()
  await app?.stop()
  await server?.close().catch(() => undefined)
})

describe('sleeping while another app has the screen', () => {
  test('awake at Home, it draws and its timers run', async () => {
    await atHome(app)
    await app.waitFor(`document.querySelector('[data-perf-overlay]')`, 'the perf overlay')
    await app.read(COUNT)
    await app.read(LISTEN)
    pad = await app.plugInPad()
    // One sleep and wake, so every interval is armed again where it is counted.
    await inFront(OTHER_APP)
    await told('background')
    await inFront(OWN_APP)
    await told('foreground')
    const awake = await countOver(app)
    assert.ok(awake.frames > 0, 'frames while it has the screen')
    assert.ok(awake.ticks > 0, 'interval callbacks while it has the screen')
  })

  test('with another app in front, no frame and no timer runs', async () => {
    await inFront(OTHER_APP)
    await told('background')
    assert.deepEqual(await countOver(app), { frames: 0, ticks: 0 })
    // Nothing reads the pad either: a press meant for the other app moves nothing.
    const highlighted = await app.focused()
    await pad.tap(DOWN)
    await new Promise((done) => setTimeout(done, WINDOW_MS))
    assert.equal(await app.focused(), highlighted)
  })

  test('back in front, it draws and its timers run again', async () => {
    await inFront(OWN_APP)
    await told('foreground')
    const back = await countOver(app)
    assert.ok(back.frames > 0, 'frames again once it is back')
    assert.ok(back.ticks > 0, 'interval callbacks again once it is back')
    // And the pad is read again: a press moves the highlight.
    const highlighted = await app.focused()
    await pad.tap(DOWN)
    let now = highlighted
    for (let i = 0; i < 50 && now === highlighted; i += 1) {
      await new Promise((done) => setTimeout(done, 100))
      now = await app.focused()
    }
    assert.notEqual(now, highlighted, 'the highlight should move on a press once it is back')
  })

  test("named by its shortcut's app id rather than SteamAppId, it stays awake", async () => {
    await inFront(OTHER_APP)
    await told('background')
    await inFront(SHORTCUT_APP)
    await told('foreground')
    const awake = await countOver(app)
    assert.ok(awake.frames > 0, 'frames while gamescope names its shortcut')
    assert.ok(awake.ticks > 0, 'interval callbacks while gamescope names its shortcut')
  })
})

describe('while Steam has the input', () => {
  test('still shown, it draws on and leaves the pad to Steam until the input is back', async () => {
    await inFront(STEAM_UI_APP, SHORTCUT_APP)
    await told('overlay')
    const highlighted = await app.focused()
    await pad.hold(RIGHT)
    const shown = await countOver(app)
    assert.ok(shown.frames > 0, 'frames while it is still shown')
    assert.ok(shown.ticks > 0, 'interval callbacks while it is still shown')
    assert.equal(await app.focused(), highlighted, 'a press meant for Steam should move nothing')

    // The press that closes Steam's menu is still down as the input comes
    // back, and is Steam's to its end: no press here, and no repeat of one.
    await inFront(SHORTCUT_APP)
    await told('foreground')
    await new Promise((done) => setTimeout(done, HELD_MS))
    assert.equal(await app.focused(), highlighted, 'nor should it once the input is back')

    await pad.release(RIGHT)
    await pad.tap(RIGHT)
    await app.waitFor(
      `document.querySelector('[data-rom="2"][data-focused="true"]')`,
      'the next press to step right'
    )
  })

  test('with its own interface shown as well, no frame and no timer runs', async () => {
    await inFront(STEAM_UI_APP)
    await told('background')
    assert.deepEqual(await countOver(app), { frames: 0, ticks: 0 })
  })
})
