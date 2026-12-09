import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { startApp, type App, type StartOptions } from './driver.ts'
import { startFakeRomm, type FakeRomm } from './server.ts'

/**
 * Updates that can be undone (M6-11), in the built app: its starts killed the
 * way a crash kills them, the offer the next start makes, and going back.
 *
 * The image is a stand-in file the app is told it started from (`APPIMAGE`),
 * with an older build kept beside it as an update keeps one. Nothing starts
 * either: going back is tested under Steam, where it quits rather than
 * relaunching. The rules beneath (`StartLog`, `rollBack`, the declined build)
 * are unit-tested in rollback.test.ts and updater.test.ts.
 */

const KEPT = { commit: '0123456789abcdef0123456789abcdef01234567', builtAt: '2026-11-30T09:00:00Z' }
const OFFER = `document.querySelector('[data-rollback-offer]')`

const cleanups: (() => Promise<void> | void)[] = []
after(async () => {
  for (const cleanup of cleanups.toReversed()) await cleanup()
})

let server: FakeRomm | null = null

async function fake(): Promise<FakeRomm> {
  if (!server) {
    const started = await startFakeRomm()
    cleanups.push(() => started.close().catch(() => undefined))
    server = started
  }
  return server
}

/** A folder with an image in it and the build before it kept beside it. */
function images(): string {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-rollback-images-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  const image = join(dir, 'Galleon-x86_64.AppImage')
  writeFileSync(image, 'this build')
  writeFileSync(`${image}.previous`, 'the build before')
  writeFileSync(`${image}.previous.json`, JSON.stringify(KEPT))
  return image
}

async function options(image: string, env: Record<string, string> = {}): Promise<StartOptions> {
  const romm = await fake()
  return {
    crashable: true,
    baseUrl: romm.baseUrl,
    token: romm.token,
    env: { APPIMAGE: image, ...env }
  }
}

/** Started, kept for `after`, and given the time to write its start down. */
async function start(given: StartOptions): Promise<App> {
  const app = await startApp(given)
  cleanups.push(() => app.stop())
  await app.waitFor(`document.querySelector('[data-screen]')`, 'a screen')
  return app
}

/** Once the process is gone. */
function gone(pid: number): Promise<void> {
  return new Promise((resolve) => {
    const poll = setInterval(() => {
      try {
        process.kill(pid, 0)
      } catch {
        clearInterval(poll)
        resolve()
      }
    }, 100)
  })
}

describe('a build that crashes soon after starting', () => {
  test('two killed starts in a row: the third offers the build before, named by date and commit', async () => {
    const image = images()
    const given = await options(image)
    const first = await start(given)
    assert.equal(await first.read<boolean>(`Boolean(${OFFER})`), false)
    await first.crash()
    const second = await start({ ...given, resume: first.home })
    assert.equal(await second.read<boolean>(`Boolean(${OFFER})`), false)
    await second.crash()

    const third = await start({ ...given, resume: first.home })
    await third.waitFor(OFFER, 'the offer to go back')
    const named = await third.read<{ running: string; previous: string }>(
      `({
        running: document.querySelector('[data-build="running"]')?.textContent ?? '',
        previous: document.querySelector('[data-build="previous"]')?.textContent ?? ''
      })`
    )
    assert.match(named.previous, /0123456/)
    assert.match(named.previous, /2026/)
    const status = await third.read<{ rollback: { running: { commit: string } } }>(
      `await window.rommix.updates.status()`
    )
    assert.ok(named.running.includes(status.rollback.running.commit.slice(0, 7)), named.running)

    // Keep this build, which is what is focused: the offer goes, nothing moves.
    await third.waitFor(
      `document.querySelector('[data-action="rollback-keep"]')?.dataset.focused === 'true'`,
      'Keep this build to hold the highlight'
    )
    await third.choose('[data-action="rollback-keep"]')
    await third.waitFor(`!${OFFER}`, 'the offer to close')
    assert.equal(readFileSync(image, 'utf8'), 'this build')
    assert.ok(existsSync(`${image}.previous`))
  })

  test('starts that quit as asked are not crashes, however soon', async () => {
    const image = images()
    const given = await options(image)
    const first = await start(given)
    await first.quit(30_000)
    const second = await start({ ...given, resume: first.home })
    await second.quit(30_000)
    const third = await start({ ...given, resume: first.home })
    // As long as the offer would take to be drawn.
    await new Promise((resolve) => setTimeout(resolve, 2_000))
    assert.equal(await third.read<boolean>(`Boolean(${OFFER})`), false)
  })

  test('starts ended by SIGTERM, as Steam ends a game, are not crashes either', async () => {
    const image = images()
    const given = await options(image)
    let home = ''
    for (let ended = 0; ended < 2; ended += 1) {
      const app = await start(home ? { ...given, resume: home } : given)
      home = app.home
      process.kill(app.pid, 'SIGTERM')
      await gone(app.pid)
    }
    const third = await start({ ...given, resume: home })
    await new Promise((resolve) => setTimeout(resolve, 2_000))
    assert.equal(await third.read<boolean>(`Boolean(${OFFER})`), false)
  })

  test('under Steam going back restores the build before and quits, writing the one left down', async () => {
    const image = images()
    const given = await options(image, { SteamGameId: '3141592653' })
    const first = await start(given)
    await first.crash()
    const second = await start({ ...given, resume: first.home })
    await second.crash()
    const third = await start({ ...given, resume: first.home })
    await third.waitFor(OFFER, 'the offer to go back')
    const steam = await third.read<string>(`${OFFER}.textContent`)
    assert.match(steam, /Press Play again in Steam/)

    const exited = gone(third.pid)
    // Reached with the pad like any other control, and a failure to reach it
    // fails here; only the press may lose its answer, as the app exits on it.
    await third.reach('[data-action="rollback-go-back"]')
    await third.press('Enter').catch(() => undefined)
    await exited

    assert.equal(readFileSync(image, 'utf8'), 'the build before')
    assert.equal(existsSync(`${image}.previous`), false)
    const declined = JSON.parse(
      readFileSync(join(first.home, 'config', 'declined-build.json'), 'utf8')
    ) as { commit: string }
    assert.notEqual(declined.commit, KEPT.commit)
    assert.match(declined.commit, /^[0-9a-f]{40}$/)
  })
})
