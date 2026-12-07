import assert from 'node:assert/strict'
import { after, describe, test } from 'node:test'
import { atHome, startApp, type App, type Pad } from './driver.ts'
import { startScenario, type Scenario } from './harness.ts'
import { startFakeRomm, type FakeRomm } from './server.ts'

/**
 * M3-06: every text box picked with the pad opens Galleon's own keyboard, and
 * the sign-in and the library's search are typed with the pad alone.
 *
 * Nothing here presses a key on a keyboard: the d-pad walks the highlight to
 * each key, A types it, B deletes and Start is Done, as a player does it.
 */

/** The standard mapping's buttons, as `input/gamepad.ts` reads them. */
const A = 0
const B = 1
const Y = 3
const START = 9
const UP = 12
const DOWN = 13
const LEFT = 14
const RIGHT = 15

const servers: FakeRomm[] = []
const apps: App[] = []
const scenarios: Scenario[] = []
after(async () => {
  for (const app of apps) await app.stop()
  for (const scenario of scenarios) await scenario.stop()
  for (const server of servers) await server.close().catch(() => undefined)
})

/** Where the highlight is, and where a key is, in the page's own pixels. */
async function place(app: App, selector: string): Promise<{ x: number; y: number } | null> {
  return app.read(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  })()`)
}

/** Walk the highlight to one key with the d-pad, then press A on it. */
async function pressKey(app: App, pad: Pad, name: string): Promise<void> {
  const target = `.osk [data-key=${JSON.stringify(name)}]`
  for (let step = 0; step < 40; step += 1) {
    const here = await place(app, '.osk [data-focused="true"]')
    const there = await place(app, target)
    assert.ok(here && there, `the keyboard to show ${name} and a highlight`)
    const dx = there.x - here.x
    const dy = there.y - here.y
    if (Math.abs(dx) < 2 && Math.abs(dy) < 2) {
      await pad.tap(A)
      return
    }
    // A row at a time first, then along it: rows are where the keys line up.
    const button = Math.abs(dy) > 10 ? (dy > 0 ? DOWN : UP) : dx > 0 ? RIGHT : LEFT
    const before = JSON.stringify(here)
    await pad.tap(button)
    await app.waitFor(
      `JSON.stringify((() => {
        const r = document.querySelector('.osk [data-focused="true"]')?.getBoundingClientRect()
        return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null
      })()) !== ${JSON.stringify(before)}`,
      `the highlight to move towards ${name}`
    )
  }
  assert.fail(`the highlight never reached ${name}`)
}

/** Type text on the keyboard that is open, key by key. */
async function typeWithPad(app: App, pad: Pad, text: string): Promise<void> {
  let rest = text
  for (const scheme of ['https://', 'http://']) {
    if (rest.startsWith(scheme)) {
      await pressKey(app, pad, `insert:${scheme}`)
      rest = rest.slice(scheme.length)
    }
  }
  for (const char of rest) await pressKey(app, pad, `char:${char}`)
}

async function oskText(app: App): Promise<string> {
  return app.read(`document.querySelector('[data-osk-text]')?.textContent ?? null`)
}

async function fieldValue(app: App, field: string): Promise<string> {
  return app.read(`document.querySelector('[data-field=${JSON.stringify(field)}]')?.value ?? null`)
}

/** Walk the highlight onto a field with the d-pad. */
async function reachField(app: App, pad: Pad, field: string): Promise<void> {
  const target = `[data-field=${JSON.stringify(field)}]`
  for (let step = 0; step < 20; step += 1) {
    if (
      await app.read<boolean>(
        `document.querySelector(${JSON.stringify(target)})?.dataset.focused === 'true'`
      )
    )
      return
    const here = await place(app, '[data-focused="true"]')
    const there = await place(app, target)
    assert.ok(here && there, `the field ${field} and a highlight`)
    await pad.tap(there.y > here.y ? DOWN : UP)
    await new Promise((done) => setTimeout(done, 150))
  }
  assert.fail(`the highlight never reached ${field}`)
}

describe('the on-screen keyboard at sign-in', () => {
  test('the address, the user name and the password are typed with the pad alone', async () => {
    const server = await startFakeRomm()
    servers.push(server)
    const app = await startApp({ baseUrl: server.baseUrl, token: server.token, signedOut: true })
    apps.push(app)
    await app.waitFor(`document.querySelector('[data-field="server"]')`, 'the address field')
    const pad = await app.plugInPad()

    // The address field has the highlight on arrival; A opens the keyboard on it,
    // with the keys an address is made of.
    await reachField(app, pad, 'server')
    await pad.tap(A)
    await app.waitFor(`document.querySelector('.osk[data-osk-layout="url"]')`, 'the url keyboard')
    assert.notEqual(
      await app.read<string>(`document.activeElement?.tagName`),
      'INPUT',
      'the box itself takes no caret: nothing could type into it'
    )
    await typeWithPad(app, pad, `${server.baseUrl}x`)
    // B deletes the last character, Start is Done.
    await pad.tap(B)
    await app.waitFor(
      `document.querySelector('[data-osk-text]')?.textContent === ${JSON.stringify(server.baseUrl)}`,
      'B to delete the stray x'
    )
    await pad.tap(START)
    await app.waitFor(`!document.querySelector('.osk')`, 'Start to close the keyboard')
    assert.equal(await fieldValue(app, 'server'), server.baseUrl)

    // The password way in, chosen with the pad, then its two boxes.
    await app.waitFor(`document.querySelector('[data-option="password"]')`, 'the sign-in choice')
    for (let step = 0; step < 10; step += 1) {
      if (
        await app.read<boolean>(
          `document.querySelector('[data-option="password"]')?.dataset.focused === 'true'`
        )
      )
        break
      const here = await place(app, '[data-focused="true"]')
      const there = await place(app, '[data-option="password"]')
      assert.ok(here && there)
      await pad.tap(
        Math.abs(there.y - here.y) > 10
          ? there.y > here.y
            ? DOWN
            : UP
          : there.x > here.x
            ? RIGHT
            : LEFT
      )
      await new Promise((done) => setTimeout(done, 150))
    }
    await pad.tap(A)
    await app.waitFor(`document.querySelector('[data-field="password"]')`, 'the password boxes')

    await reachField(app, pad, 'username')
    await pad.tap(A)
    await app.waitFor(`document.querySelector('.osk[data-osk-layout="text"]')`, 'the text keyboard')
    await typeWithPad(app, pad, 'owner')
    await pad.tap(START)
    await app.waitFor(`!document.querySelector('.osk')`, 'the keyboard to close')
    assert.equal(await fieldValue(app, 'username'), 'owner')

    await reachField(app, pad, 'password')
    await pad.tap(A)
    await app.waitFor(`document.querySelector('.osk')`, 'the keyboard for the password')
    await typeWithPad(app, pad, 'hunter2')
    // Drawn as the box draws it, never in the clear.
    assert.equal(await oskText(app), '•'.repeat('hunter2'.length))
    await pressKey(app, pad, 'done')
    await app.waitFor(`!document.querySelector('.osk')`, 'Done to close the keyboard')
    assert.equal(await fieldValue(app, 'password'), 'hunter2')
  })

  test('B with nothing left to delete puts the keyboard away', async () => {
    const app = apps[0]
    const pad = await app.plugInPad()
    await reachField(app, pad, 'username')
    await pad.tap(A)
    await app.waitFor(`document.querySelector('.osk')`, 'the keyboard')
    for (let i = 0; i < 'owner'.length; i += 1) await pad.tap(B)
    await app.waitFor(
      `document.querySelector('[data-osk-text]')?.textContent === ''`,
      'all deleted'
    )
    await pad.tap(B)
    await app.waitFor(`!document.querySelector('.osk')`, 'the keyboard to go')
    assert.equal(await fieldValue(app, 'username'), '')
  })
})

describe('a box picked from a keyboard or the mouse after the pad', () => {
  for (const [how, pick] of [
    ['Enter', (app: App) => app.choose('[data-field="username"]')],
    ['a click', (app: App) => app.click('[data-field="username"]')]
  ] as const) {
    test(`${how} gives the box the caret, not the on-screen keyboard`, async () => {
      const app = apps[0]
      const pad = await app.plugInPad()
      // The pad was the last thing used, as on a device whose own pad is built in.
      await reachField(app, pad, 'username')
      const before = await fieldValue(app, 'username')
      await pick(app)
      await app.waitFor(
        `document.activeElement?.dataset?.field === 'username'`,
        'the caret in the box'
      )
      assert.equal(await app.read<boolean>(`!!document.querySelector('.osk')`), false)
      await app.type('typed')
      assert.equal(await fieldValue(app, 'username'), `${before}typed`)
      await app.press('Escape')
      await app.waitFor(`document.activeElement?.tagName !== 'INPUT'`, 'the caret to come back')
    })
  }
})

describe('the on-screen keyboard in the library', () => {
  test('Y from Home opens the search on the keyboard, and the pad narrows the library', async () => {
    const scenario = await startScenario()
    scenarios.push(scenario)
    const { app } = scenario
    await atHome(app)
    const pad = await app.plugInPad()
    await pad.tap(Y)
    await app.waitFor(`document.querySelector('[data-screen="library"]')`, 'the library')
    // Y in the library takes the search box, which the pad opens on the keyboard.
    await pad.tap(Y)
    await app.waitFor(`document.querySelector('.osk')`, 'the keyboard over the search')
    await typeWithPad(app, pad, 'tobu')
    await pad.tap(START)
    await app.waitFor(`!document.querySelector('.osk')`, 'the keyboard to close')
    await app.waitFor(`document.querySelector('[data-rom="2"]')`, 'the game that matches')
    await app.waitFor(`!document.querySelector('[data-rom="1"]')`, 'the ones that do not')
  })
})
