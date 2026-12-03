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

/** The games played this boot, and whether each has nothing left to send. */
function played(home: string): { romId: number; settled: boolean }[] {
  const path = join(home, 'config', 'played_this_boot.json')
  if (!existsSync(path)) return []
  const { games } = JSON.parse(readFileSync(path, 'utf8')) as {
    games: { romId: number; settled: boolean }[]
  }
  return games.map(({ romId, settled }) => ({ romId, settled }))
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
      crashable: true,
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
    assert.deepEqual(played(first.home), [{ romId: 1, settled: false }])

    await first.crash()
    release()
    assert.deepEqual(server.uploaded, [], 'nothing should have arrived before the kill')
    assert.deepEqual(unsent(first.home), [1], 'the note should outlive the process')
    assert.deepEqual(played(first.home), [{ romId: 1, settled: false }])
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
    // Sent by the drain, which leaves the game played this boot settled.
    assert.deepEqual(played(second!.home), [{ romId: 1, settled: true }])
  })
})

/**
 * The same cut, with the default of asking before sending: the files the
 * player approved go up through `saves:pushSelected`, not the session's push.
 *
 * The approval is made through the bridge the dialog uses, with the path the
 * dialog would hand it; the dialog itself is `games.test.ts`'s to drive.
 */
describe('an approved upload the process did not live to finish', () => {
  let server: FakeRomm
  let first: App
  let second: App | undefined
  let options: StartOptions
  let savePath: string

  before(async () => {
    server = await startFakeRomm()
    const retroarch = standInEmulator()
    const configHome = mkdtempSync(join(tmpdir(), 'rommix-xdg-'))
    const coreDir = join(configHome, 'retroarch', 'cores')
    mkdirSync(coreDir, { recursive: true })
    writeFileSync(join(coreDir, `${CORE}_libretro.so`), '')
    savePath = join(configHome, 'retroarch', 'saves', 'cavestory.srm')
    options = {
      crashable: true,
      baseUrl: server.baseUrl,
      token: server.token,
      settings: {
        systemEmulators: { genesis: 'retroarch' },
        emulatorPaths: { retroarch: retroarch.path },
        confirmSavePush: true
      },
      env: {
        XDG_CONFIG_HOME: configHome,
        ROMMIX_STAND_IN_SAVE: savePath,
        ROMMIX_STAND_IN_SAVE_CONTENT: WROTE
      }
    }
    first = await startApp(options)
  })

  after(async () => {
    await (second ?? first)?.stop()
    await server?.close().catch(() => undefined)
  })

  test('is noted on disk before it goes, and kept for the player after a restart', async () => {
    await atHome(first)
    await first.goTo('library')
    await first.choose('[data-rom="1"]')
    await first.waitFor(`document.querySelector('[data-screen="game"]')`, 'the game screen')
    await first.choose('[data-action="download"]')
    await first.waitFor(
      `(await window.rommix.library.installed()).some((one) => one.romId === 1)`,
      'the game to arrive'
    )
    await first.choose('[data-action="play"]')
    // Over: the play session is told to RomM after the session's save is
    // listed for approval, so the approval below comes after the emulator has
    // closed, never while it has the file open.
    await until(
      'the session to end',
      () =>
        server.asked.some(
          (one) => one.method === 'POST' && one.path.startsWith('/api/play-sessions')
        ),
      RESUME_MS
    )
    await first.waitFor(
      `(await window.rommix.saves.pushPreview(1)).files.some((one) => one.path === ${JSON.stringify(savePath)})`,
      'the session to leave its save waiting to be approved',
      RESUME_MS
    )
    // Asked first, nothing sent and nothing noted: the question is the record.
    assert.deepEqual(server.uploaded, [])
    // But it is not uploaded, so the game played this boot is outstanding.
    assert.deepEqual(played(first.home), [{ romId: 1, settled: false }])

    const release = server.holdUploads()
    await first.read(
      `(() => { void window.rommix.saves.pushSelected(1, [${JSON.stringify(savePath)}]); return true })()`
    )
    await until(
      'the approved upload to start',
      () => server.asked.some((one) => one.method === 'POST' && one.path.startsWith('/api/saves?')),
      RESUME_MS
    )
    assert.deepEqual(unsent(first.home), [1], 'the approved upload should be noted on disk')

    await first.crash()
    release()
    assert.deepEqual(unsent(first.home), [1], 'the note should outlive the process')

    // Sending unasked is what the setting is about, so the restart leaves the
    // file waiting on the game's screen rather than sending it.
    second = await startApp({ ...options, resume: first.home })
    await atHome(second)
    await second.waitFor(
      `(await window.rommix.saves.pushPreview(1)).files.some((one) => one.path === ${JSON.stringify(savePath)})`,
      'the save to be offered again'
    )
    assert.deepEqual(unsent(second.home), [1])
    assert.deepEqual(server.uploaded, [])
    assert.deepEqual(played(second.home), [{ romId: 1, settled: false }])
  })
})
