import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { startApp, type App } from './driver.ts'
import { startFakeRomm, type FakeRomm } from './server.ts'

/**
 * Stock RomMix's sign-in, imported through the bridge the sign-in screen uses
 * (M1-30): offered while Galleon has no server, carried over as a client
 * token, checked against the server, and RomMix's own files left as they were.
 */

let server: FakeRomm
let app: App
let rommixRoot: string
const files: string[] = []

before(async () => {
  server = await startFakeRomm()
  rommixRoot = mkdtempSync(join(tmpdir(), 'galleon-rommix-root-'))
  mkdirSync(join(rommixRoot, 'config'))
  writeFileSync(
    join(rommixRoot, 'config', 'settings.json'),
    JSON.stringify({ settings: {}, server: { baseUrl: server.baseUrl, authMode: 'device' } })
  )
  writeFileSync(
    join(rommixRoot, 'config', 'credentials.bin'),
    Buffer.concat([
      Buffer.from('RAW1'),
      Buffer.from(
        JSON.stringify({
          clientToken: server.token,
          accessToken: null,
          refreshToken: null,
          deviceId: 'rommix-own-device'
        })
      )
    ]),
    { mode: 0o600 }
  )
  files.push(
    join(rommixRoot, 'config', 'settings.json'),
    join(rommixRoot, 'config', 'credentials.bin')
  )
  app = await startApp({
    baseUrl: server.baseUrl,
    token: server.token,
    signedOut: true,
    env: { ROMMIX_HOME: rommixRoot }
  })
})

after(async () => {
  await app?.stop()
  await server?.close()
  rmSync(rommixRoot, { recursive: true, force: true })
})

describe("importing stock RomMix's sign-in", () => {
  test('the sign-in screen offers it before the form, naming its address', async () => {
    await app.waitFor(`document.querySelector('[data-offer="rommix"]')`, 'the offer')
    assert.equal(
      await app.read<boolean>(`Boolean(document.querySelector('[data-field="server"]'))`),
      false,
      'the form waits behind the offer'
    )
    assert.ok(
      (
        await app.read<string>(`document.querySelector('[data-offer="rommix"]').textContent`)
      ).includes(server.baseUrl)
    )
  })

  test('declining it leads to the normal sign-in form', async () => {
    await app.choose('[data-action="decline-rommix"]')
    await app.waitFor(`document.querySelector('[data-field="server"]')`, 'the sign-in form')
    assert.equal(
      await app.read<boolean>(`Boolean(document.querySelector('[data-offer="rommix"]'))`),
      false
    )
  })

  test('is offered by its address alone while no server is set', async () => {
    assert.deepEqual(await app.read(`window.rommix.server.rommixOffer()`), {
      baseUrl: server.baseUrl
    })
  })

  test("signs in with RomMix's token, leaves RomMix's files as they were, and keeps no device id of RomMix's", async () => {
    const untouched = files.map((path) => ({
      bytes: readFileSync(path),
      mtime: statSync(path).mtimeMs
    }))
    const status = await app.read<{ connected: boolean; baseUrl: string | null }>(
      `window.rommix.server.importRommix()`
    )
    assert.equal(status.connected, true)
    assert.equal(status.baseUrl, server.baseUrl)
    files.forEach((path, i) => {
      assert.deepEqual(readFileSync(path), untouched[i].bytes)
      assert.equal(statSync(path).mtimeMs, untouched[i].mtime)
    })
    // Checked against the server with reads, and every request since carries the token.
    const me = server.asked.filter((one) => one.path.startsWith('/api/users/me'))
    assert.ok(me.length > 0, 'the sign-in was checked')
    assert.equal(me[me.length - 1].authorization, `Bearer ${server.token}`)
    assert.ok(
      !server.asked.some((one) => JSON.stringify(one).includes('rommix-own-device')),
      "RomMix's device id never reached the server"
    )
  })

  test('is offered no longer once a server is set', async () => {
    assert.equal(await app.read(`window.rommix.server.rommixOffer()`), null)
    await assert.rejects(app.read(`window.rommix.server.importRommix()`))
  })
})

describe("accepting stock RomMix's sign-in on the screen", () => {
  let accepting: App

  before(async () => {
    accepting = await startApp({
      baseUrl: server.baseUrl,
      token: server.token,
      signedOut: true,
      env: { ROMMIX_HOME: rommixRoot }
    })
  })

  after(async () => {
    await accepting?.stop()
  })

  test("one press signs in and reaches Home, with RomMix's token", async () => {
    await accepting.waitFor(`document.querySelector('[data-offer="rommix"]')`, 'the offer')
    const askedBefore = server.asked.length
    await accepting.choose('[data-action="import-rommix"]')
    await accepting.waitFor(`document.querySelector('[data-screen="home"]')`, 'Home')
    const since = server.asked.slice(askedBefore)
    assert.ok(
      since.some((one) => one.path.startsWith('/api/users/me')),
      'the sign-in was checked'
    )
    assert.ok(
      since.every(
        (one) => one.authorization === null || one.authorization === `Bearer ${server.token}`
      )
    )
  })
})
