import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { atHome, standInEmulator, startApp, type App, type StartOptions } from './driver.ts'
import { startFakeRomm, type FakeRomm } from './server.ts'

/**
 * A session's upload, cut off by the process dying, finished by the next start.
 *
 * Its own file because it is its own server and its own home, which outlive
 * the application they started with: the home is what a restart finds, and the
 * server is what has to end up holding the save.
 *
 * RetroArch, as in `games.test.ts`'s session, because its save is one file
 * named after the ROM: the simplest shape whose arrival can be asserted.
 */

const CORE = 'genesis_plus_gx'
const WROTE = 'what the session wrote'
/** How long the next start may take to finish the upload. */
const RESUME_MS = 45_000

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

async function until(what: string, check: () => boolean, timeoutMs: number): Promise<void> {
  const end = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await sleep(100)
  }
}

/** The games the store has noted as owing the server their saves. */
function unsent(home: string): number[] {
  const path = join(home, 'config', 'unsent_saves.json')
  if (!existsSync(path)) return []
  const { games } = JSON.parse(readFileSync(path, 'utf8')) as { games: { romId: number }[] }
  return games.map((one) => one.romId)
}

describe('a session whose upload the process did not live to finish', () => {
  let server: FakeRomm
  let first: App
  let second: App | undefined
  let options: StartOptions

  before(async () => {
    server = await startFakeRomm()
    const retroarch = standInEmulator()
    const configHome = mkdtempSync(join(tmpdir(), 'rommix-xdg-'))
    // Present, so the launch does not stop to fetch the core; never loaded.
    const coreDir = join(configHome, 'retroarch', 'cores')
    mkdirSync(coreDir, { recursive: true })
    writeFileSync(join(coreDir, `${CORE}_libretro.so`), '')
    options = {
      baseUrl: server.baseUrl,
      token: server.token,
      settings: {
        systemEmulators: { genesis: 'retroarch' },
        emulatorPaths: { retroarch: retroarch.path },
        confirmSavePush: false
      },
      env: {
        XDG_CONFIG_HOME: configHome,
        ROMMIX_STAND_IN_SAVE: join(configHome, 'retroarch', 'saves', 'cavestory.srm'),
        ROMMIX_STAND_IN_SAVE_CONTENT: WROTE
      }
    }
    first = await startApp(options)
  })

  after(async () => {
    // The second start runs in the first one's home, and stopping either
    // removes it, so only the one still running is stopped.
    await (second ?? first)?.stop()
    await server?.close().catch(() => undefined)
  })

  test('is noted on disk before it goes, and still there after a kill', async () => {
    await atHome(first)
    await first.goTo('library')
    await first.choose('[data-rom="1"]')
    await first.waitFor(`document.querySelector('[data-screen="game"]')`, 'the game screen')
    await first.choose('[data-action="download"]')
    await first.waitFor(
      `(await window.rommix.library.installed()).some((one) => one.romId === 1)`,
      'the game to arrive'
    )

    const release = server.holdUploads()
    await first.choose('[data-action="play"]')
    await until(
      'the session to start its upload',
      () => server.asked.some((one) => one.method === 'POST' && one.path.startsWith('/api/saves?')),
      RESUME_MS
    )
    assert.deepEqual(unsent(first.home), [1], 'the upload in flight should be noted on disk')

    await first.crash()
    release()
    assert.deepEqual(server.uploaded, [], 'nothing should have arrived before the kill')
    assert.deepEqual(unsent(first.home), [1], 'the note should outlive the process')
  })

  test('and the next start sends it and clears the note', async () => {
    second = await startApp({ ...options, resume: first.home })
    await until(
      'the save to arrive',
      () => server.uploaded.some((one) => one.romId === 1),
      RESUME_MS
    )
    const sent = server.uploaded.filter((one) => one.romId === 1)
    assert.equal(sent.length, 1, `uploads: ${JSON.stringify(server.uploaded)}`)
    assert.ok(sent[0].body.includes('cavestory.srm'), sent[0].body.slice(0, 200))
    assert.ok(sent[0].body.includes(WROTE), sent[0].body.slice(0, 200))
    assert.equal(sent[0].emulator, CORE)
    // Never forced: the drain asks the server the way the session would have.
    assert.equal(sent[0].overwrite, false)
    await until('the note to clear', () => unsent(second!.home).length === 0, RESUME_MS)
  })
})
