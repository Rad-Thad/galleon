import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { en } from '@shared/i18n/en.ts'
import { atHome, standInEmulator, startApp, type App, type StartOptions } from './driver.ts'
import { startFakeRomm, type FakeRomm } from './server.ts'
import { CHILD_STATE_FILE } from '../../src/main/selftestchildstate.ts'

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

/**
 * The state in the self-test child's record, if a process other than
 * `stale` wrote it. A killed start's record stays in the home its restart
 * shares, so the restart's is told apart by its pid, as the device check
 * does. The killed start's pid is read from its own record rather than from
 * the driver, which may start Electron through a wrapper with a pid of its own.
 */
function restartState(home: string, stale: number): string | null {
  try {
    const record = JSON.parse(readFileSync(join(home, CHILD_STATE_FILE), 'utf8')) as {
      pid: number
      state: string
    }
    return record.pid === stale ? null : record.state
  } catch {
    return null
  }
}

/** The pid in the self-test child's record, or null when there is none. */
function recordedPid(home: string): number | null {
  try {
    return (JSON.parse(readFileSync(join(home, CHILD_STATE_FILE), 'utf8')) as { pid: number }).pid
  } catch {
    return null
  }
}

/** Waits until Home's line on the saves says `state`, in words as well as by name. */
async function homeSays(app: App, state: 'all-uploaded' | 'waiting'): Promise<void> {
  const words = state === 'all-uploaded' ? en['home.savesUploaded'] : en['home.savesWaiting']
  await app.waitFor(
    `document.querySelector('[data-saves-upload="${state}"]')?.textContent === ${JSON.stringify(words)}`,
    `Home to say ${state}`
  )
}

/**
 * The games played this boot, whether each has nothing left to send, and
 * whether a running session's emulator is noted against it.
 */
function played(home: string): { romId: number; settled: boolean; session?: true }[] {
  const path = join(home, 'config', 'played_this_boot.json')
  if (!existsSync(path)) return []
  const { games } = JSON.parse(readFileSync(path, 'utf8')) as {
    games: { romId: number; settled: boolean; session?: unknown }[]
  }
  return games.map(({ romId, settled, session }) =>
    session ? { romId, settled, session: true } : { romId, settled }
  )
}

/** Start noting what the launch overlay is told about each stage of a launch. */
async function recordStages(app: App): Promise<void> {
  await app.read(`(() => {
    window.__stages = []
    window.__stopStages?.()
    window.__stopStages = window.rommix.running.onState((state) => {
      if (state.running) window.__stages.push(state.stage ?? null)
    })
    return true
  })()`)
}

/** The stages noted since `recordStages`, each once however often it was resent. */
async function stagesSeen(app: App): Promise<(string | null)[]> {
  const all = await app.read<(string | null)[]>(`window.__stages`)
  return all.filter((stage, at) => at === 0 || stage !== all[at - 1])
}

/** Whether the app's log has said this. */
function logged(home: string, message: string): boolean {
  const path = join(home, 'logs', 'app.log')
  return existsSync(path) && readFileSync(path, 'utf8').includes(message)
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
    // Sent by the drain, which leaves the game played this boot settled. The
    // note clears first and the game settles once the drain has looked for an
    // emulator still running (`App.settleUnsentSaves`), so it is waited for.
    await until(
      'the game to settle',
      () => played(second!.home).every((row) => row.settled),
      RESUME_MS
    )
    assert.deepEqual(played(second!.home), [{ romId: 1, settled: true }])
  })
})

/**
 * The same cut, in the Galleon the device self-test starts beside itself
 * (`saves.journal`): its home names no server, only the child request, which
 * points it at the fake on loopback and is found again by the restart.
 */
describe("a self-test child's session cut off mid-upload", () => {
  let server: FakeRomm
  let first: App
  let second: App | undefined
  let options: StartOptions
  let tokenDir: string
  let ownerSaves: string
  let ownerDir: string | undefined
  let release: (() => void) | undefined
  let killedPid: number | null = null

  before(async () => {
    server = await startFakeRomm()
    const retroarch = standInEmulator()
    const configHome = mkdtempSync(join(tmpdir(), 'rommix-xdg-'))
    const coreDir = join(configHome, 'retroarch', 'cores')
    mkdirSync(coreDir, { recursive: true })
    writeFileSync(join(coreDir, `${CORE}_libretro.so`), '')
    tokenDir = mkdtempSync(join(tmpdir(), 'galleon-child-token-'))
    const tokenFile = join(tokenDir, 'token')
    writeFileSync(tokenFile, `${server.token}\n`)
    ownerSaves = join(configHome, 'retroarch', 'saves')
    // Known before the start, so the stand-in can be told where the sandbox
    // keeps its saves: the child plays only inside it (`childSandbox`).
    const home = mkdtempSync(join(tmpdir(), 'galleon-child-home-'))
    const owner = (ownerDir = mkdtempSync(join(tmpdir(), 'galleon-child-owner-')))
    options = {
      home,
      crashable: true,
      signedOut: true,
      baseUrl: server.baseUrl,
      token: server.token,
      settings: {
        systemEmulators: { genesis: 'retroarch' },
        // Asking first is left at its default: the child sends unasked by
        // itself, since nobody is at its window to approve.
        emulatorPaths: { retroarch: retroarch.path }
      },
      env: {
        XDG_CONFIG_HOME: configHome,
        ROMMIX_STAND_IN_SAVE: join(home, 'sandbox', 'retroarch', 'saves', 'cavestory.srm'),
        ROMMIX_STAND_IN_SAVE_CONTENT: WROTE
      },
      files: {
        'self-test-child.json': JSON.stringify({
          schema: 1,
          fakeRomm: { baseUrl: server.baseUrl, tokenFile },
          // The self-test cannot press Play in the child's window, so the
          // child is asked to play here, from the main process.
          play: { romId: 1 },
          owner: { home: owner, flatpakUserDir: join(owner, '.local', 'share', 'flatpak') }
        })
      }
    }
    // Held from the start: the child plays as soon as it is up.
    release = server.holdUploads()
    first = await startApp(options)
  })

  after(async () => {
    await (second ?? first)?.stop()
    await server?.close().catch(() => undefined)
    rmSync(tokenDir, { recursive: true, force: true })
    if (ownerDir) rmSync(ownerDir, { recursive: true, force: true })
    release?.()
  })

  test('signs in to the fake from the request alone, and plays the game it names', async () => {
    // Not Home: the game is already being played over it.
    await until(
      'the session to start its upload',
      () => server.asked.some((one) => one.method === 'POST' && one.path.startsWith('/api/saves?')),
      RESUME_MS
    )
    assert.ok(logged(first.home, 'ready as a self-test child'))
    assert.ok(!logged(first.home, 'core socket'), 'a child should start no core socket')
    assert.ok(logged(first.home, 'playing the requested game'))
    assert.ok(logged(first.home, 'the child plays in the sandbox'))
    // The owner's save folder is never written, the sandbox's is.
    assert.equal(existsSync(ownerSaves), false)
    assert.deepEqual(unsent(first.home), [1])
    await first.crash()
    release?.()
    release = undefined
    assert.deepEqual(server.uploaded, [], 'nothing should have arrived before the kill')
  })

  test('its restart with the server gone records that the save is waiting', async () => {
    // As saves.journal does on the device: the fake is stopped before the
    // restart, as after a reboot out of range.
    await server.goAway()
    // The killed start may have died before it recorded anything, and once
    // dead it records nothing more; any record then is the restart's.
    killedPid = recordedPid(first.home) ?? -1
    second = await startApp({ ...options, resume: first.home })
    await until(
      'the restart to record its saves as waiting',
      () => restartState(second!.home, killedPid!) === 'waiting',
      RESUME_MS
    )
    assert.deepEqual(server.uploaded, [], 'nothing can arrive while the server is gone')
  })

  test('and once the server is back it finishes the upload from the journal, and Home says so', async () => {
    await server.comeBack()
    assert.ok(second, 'the restart is running')
    await until(
      'the save to arrive',
      () => server.uploaded.some((one) => one.romId === 1),
      RESUME_MS
    )
    const sent = server.uploaded.filter((one) => one.romId === 1)
    assert.equal(sent.length, 1, `uploads: ${JSON.stringify(server.uploaded)}`)
    assert.ok(sent[0].body.includes(WROTE), sent[0].body.slice(0, 200))
    assert.equal(sent[0].overwrite, false)
    await until('the note to clear', () => unsent(second!.home).length === 0, RESUME_MS)
    await atHome(second)
    await homeSays(second, 'all-uploaded')
    await until(
      'the restart to record its saves as all uploaded',
      () => restartState(second!.home, killedPid!) === 'all-uploaded',
      RESUME_MS
    )
    // The request still names the game, and the restart plays nothing.
    assert.ok(logged(second.home, 'the requested game was played by an earlier start'))
    assert.equal(
      readFileSync(join(second.home, 'logs', 'app.log'), 'utf8').split('launch requested').length,
      2,
      'the game should have been launched once, by the first start'
    )
  })
})

/**
 * A cut earlier still: the process dies while the game runs, before the
 * session's push has started, so nothing is queued and only the record of the
 * games played this boot says the save is not up. The emulator is detached and
 * outlives it, so the next start must wait for it to close before sending or
 * settling anything: until then the save may be half written, and the emulator
 * writes it once more on its way out.
 */
describe('a session the process did not live to end', () => {
  const CLOSED = 'what the emulator wrote as it closed'
  let server: FakeRomm
  let first: App
  let second: App | undefined
  let options: StartOptions
  let savePath: string
  let release: string

  before(async () => {
    server = await startFakeRomm()
    const retroarch = standInEmulator()
    const configHome = mkdtempSync(join(tmpdir(), 'rommix-xdg-'))
    const coreDir = join(configHome, 'retroarch', 'cores')
    mkdirSync(coreDir, { recursive: true })
    writeFileSync(join(coreDir, `${CORE}_libretro.so`), '')
    savePath = join(configHome, 'retroarch', 'saves', 'cavestory.srm')
    release = join(configHome, 'close-the-emulator')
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
        ROMMIX_STAND_IN_SAVE: savePath,
        ROMMIX_STAND_IN_SAVE_CONTENT: WROTE,
        ROMMIX_STAND_IN_HOLD: release,
        ROMMIX_STAND_IN_SAVE_ON_CLOSE: CLOSED
      }
    }
    first = await startApp(options)
  })

  after(async () => {
    // Lets the stand-in go, should a test have stopped before doing so.
    if (release) writeFileSync(release, '')
    await (second ?? first)?.stop()
    await server?.close().catch(() => undefined)
  })

  test('leaves the game outstanding, with nothing queued', async () => {
    await atHome(first)
    await first.read(`(await window.rommix.downloads.start(1), true)`)
    await first.waitFor(
      `(await window.rommix.library.installed()).some((one) => one.romId === 1)`,
      'the game to arrive'
    )
    await first.read(`(() => { window.rommix.game.launch(1); return true })()`)
    await until(
      'the emulator to write its save',
      () => existsSync(savePath) && readFileSync(savePath, 'utf8') === WROTE,
      RESUME_MS
    )
    await until(
      'the session to note its emulator',
      () => played(first.home)[0]?.session === true,
      RESUME_MS
    )

    await first.crash()
    assert.deepEqual(server.uploaded, [], 'nothing should have gone up while the game ran')
    assert.deepEqual(unsent(first.home), [])
    assert.deepEqual(played(first.home), [{ romId: 1, settled: false, session: true }])
  })

  test('the next start sends nothing while the emulator it left still runs', async () => {
    second = await startApp({ ...options, resume: first.home })
    await until(
      'the catch-up to find the emulator running',
      () => logged(second!.home, 'a game waits for its emulator to close'),
      RESUME_MS
    )
    await homeSays(second, 'waiting')
    assert.deepEqual(server.uploaded, [])
    assert.deepEqual(unsent(second.home), [])
    assert.deepEqual(played(second.home), [{ romId: 1, settled: false, session: true }])
  })

  test('nor settles the game when an earlier record of it is found to be up', async () => {
    // An earlier session's record whose files are all on RomM: nothing on this
    // disk is newer than its moment. The game page's look at it clears it,
    // which must not count the session still running as uploaded.
    const record = join(second!.home, 'config', 'unsent_saves.json')
    writeFileSync(record, JSON.stringify({ games: [{ romId: 1, since: Date.now() + 60_000 }] }))
    assert.deepEqual(await second!.read('window.rommix.saves.waiting()'), [])
    assert.deepEqual(unsent(second!.home), [])
    assert.deepEqual(played(second!.home), [{ romId: 1, settled: false, session: true }])
    assert.deepEqual(server.uploaded, [])
    await homeSays(second!, 'waiting')
  })

  test('and once it has closed, sends what it wrote last, and Home says so', async () => {
    writeFileSync(release, '')
    await until(
      'the save to arrive',
      () => server.uploaded.some((one) => one.romId === 1),
      RESUME_MS
    )
    const sent = server.uploaded.filter((one) => one.romId === 1)
    assert.equal(sent.length, 1, `uploads: ${JSON.stringify(server.uploaded)}`)
    assert.ok(sent[0].body.includes(CLOSED), sent[0].body.slice(0, 200))
    assert.equal(sent[0].overwrite, false)
    await until('the game to settle', () => played(second!.home)[0]?.settled === true, RESUME_MS)
    assert.deepEqual(unsent(second!.home), [])
    await homeSays(second!, 'all-uploaded')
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

/**
 * Which games played this boot still have files to send: the record 'All
 * saves uploaded' is read from.
 *
 * Launched through the bridge rather than the Play button, so the test holds
 * the launch's own answer and knows when it is over; the button is
 * `games.test.ts`'s to drive.
 */
describe('the games played this boot', () => {
  let server: FakeRomm
  let app: App
  /** The save the stand-in writes, and the file a pull brings down. */
  let savePath: string

  before(async () => {
    server = await startFakeRomm()
    const retroarch = standInEmulator()
    const configHome = mkdtempSync(join(tmpdir(), 'rommix-xdg-'))
    savePath = join(configHome, 'retroarch', 'saves', 'cavestory.srm')
    const coreDir = join(configHome, 'retroarch', 'cores')
    mkdirSync(coreDir, { recursive: true })
    writeFileSync(join(coreDir, `${CORE}_libretro.so`), '')
    app = await startApp({
      baseUrl: server.baseUrl,
      token: server.token,
      settings: {
        systemEmulators: { genesis: 'retroarch' },
        emulatorPaths: { retroarch: retroarch.path },
        confirmSavePush: false
      },
      env: {
        XDG_CONFIG_HOME: configHome,
        ROMMIX_STAND_IN_SAVE: savePath,
        ROMMIX_STAND_IN_SAVE_CONTENT: WROTE
      }
    })
    await atHome(app)
    await app.read(`(await window.rommix.downloads.start(1), true)`)
    await app.waitFor(
      `(await window.rommix.library.installed()).some((one) => one.romId === 1)`,
      'the game to arrive'
    )
  })

  after(async () => {
    await app?.stop()
    await server?.close().catch(() => undefined)
  })

  test('a launch stopped before its emulator ran counts for nothing', async () => {
    const release = server.holdNowPlaying()
    await app.read(`(() => { window.__launch = window.rommix.game.launch(1); return true })()`)
    await until(
      'the launch to mark the game as playing',
      () => server.asked.some((one) => one.method === 'PUT' && one.path === '/api/roms/1/props'),
      RESUME_MS
    )
    await app.read(`(await window.rommix.running.stop(), true)`)
    release()
    const result = await app.read<{ ok: boolean; error: string | null }>(`window.__launch`)

    // Stopped where the launcher checks for it, before the emulator runs, so
    // no session was ever reported either.
    assert.equal(result.ok, false)
    assert.equal(result.error, en['launch.stoppedBeforeStart'])
    assert.equal(server.asked.filter((one) => one.path === '/api/play-sessions').length, 0)
    assert.deepEqual(played(app.home), [])
    // Nothing played, nothing queued: nothing is only on this device.
    await homeSays(app, 'all-uploaded')
  })

  test('a session played with the server away stays outstanding until its saves go', async () => {
    await server.goAway()
    await recordStages(app)
    const result = await app.read<{ ok: boolean; error: string | null }>(
      `window.rommix.game.launch(1)`
    )
    assert.equal(result.ok, true, result.error ?? '')
    // Checking for a save that could not be had, then launching, then nothing
    // to say once the emulator has the screen.
    assert.deepEqual(await stagesSeen(app), [
      null,
      en['launch.checkingSave'],
      en['launch.launching'],
      null
    ])
    assert.deepEqual(unsent(app.home), [1])
    assert.deepEqual(played(app.home), [{ romId: 1, settled: false }])
    await homeSays(app, 'waiting')

    await server.comeBack()
    await until('the catch-up to send the save', () => unsent(app.home).length === 0, RESUME_MS)
    assert.ok(server.uploaded.some((one) => one.romId === 1))
    // The note clears before the game settles; see the restart's test above.
    await until('the game to settle', () => played(app.home).every((row) => row.settled), RESUME_MS)
    assert.deepEqual(played(app.home), [{ romId: 1, settled: true }])
    await homeSays(app, 'all-uploaded')
  })

  test('asked first, it stays outstanding until the player approves what it wrote', async () => {
    await app.read(`(await window.rommix.system.updateSettings({ confirmSavePush: true }), true)`)
    const sentBefore = server.uploaded.length
    const result = await app.read<{
      ok: boolean
      error: string | null
      pendingPush: { files: { path: string }[] } | null
    }>(`window.rommix.game.launch(1)`)
    assert.equal(result.ok, true, result.error ?? '')
    const paths = (result.pendingPush?.files ?? []).map((one) => one.path)
    assert.ok(paths.length > 0, 'the session should leave its save waiting to be approved')
    // Nothing failed, so nothing is queued: only the record says it is not up.
    assert.deepEqual(unsent(app.home), [])
    assert.deepEqual(played(app.home), [{ romId: 1, settled: false }])
    await homeSays(app, 'waiting')

    // The recheck after the approved push is what finds nothing left.
    await app.read(`(await window.rommix.saves.pushSelected(1, ${JSON.stringify(paths)}), true)`)
    assert.equal(server.uploaded.length, sentBefore + 1)
    assert.deepEqual(played(app.home), [{ romId: 1, settled: true }])
    await homeSays(app, 'all-uploaded')
  })

  test('with sending saves up switched off, Home says nothing about them', async () => {
    await app.read(`(await window.rommix.system.updateSettings({ syncSavesUp: false }), true)`)
    await app.waitFor(`!document.querySelector('[data-saves-upload]')`, 'the line to go')
    await app.read(`(await window.rommix.system.updateSettings({ syncSavesUp: true }), true)`)
    await homeSays(app, 'all-uploaded')
  })

  test('Cancel while a save comes down finishes that save and starts nothing', async () => {
    // A save here that the server's copy is newer than, so the pull has a file
    // to write over and a backup to take on the way.
    mkdirSync(dirname(savePath), { recursive: true })
    writeFileSync(savePath, 'the save this device had')
    // What the stand-in leaves each time it runs, cleared so that its absence
    // afterwards says this launch never started it.
    rmSync(`${savePath}.found`, { force: true })
    const anHourAgo = new Date(Date.now() - 3_600_000)
    utimesSync(savePath, anHourAgo, anHourAgo)
    const newer = 'the save another device sent up, long enough to arrive in two halves'
    server.holdSave({ romId: 1, fileName: 'cavestory.srm', emulator: 'retroarch', content: newer })
    const release = server.holdSaveDownloads()
    const askedBefore = server.asked.length
    const playedBefore = played(app.home)
    await recordStages(app)

    await app.read(`(() => { window.__launch = window.rommix.game.launch(1); return true })()`)
    await until(
      'the pull to start bringing the save down',
      () => server.asked.some((one) => /^\/api\/saves\/\d+\/content(\?|$)/.test(one.path)),
      RESUME_MS
    )
    // The overlay says what the launch is doing, and offers to cancel it rather
    // than to close an emulator there is not yet.
    await app.waitFor(
      `document.body.textContent.includes(${JSON.stringify(en['launch.downloadingSave'])})`,
      'the overlay to say the save is coming down'
    )
    await app.choose('[data-action="cancel-launch"]')
    await app.waitFor(
      `document.body.textContent.includes(${JSON.stringify(en['app.cancellingLaunch'])})`,
      'the overlay to say it is cancelling'
    )

    release()
    const result = await app.read<{ ok: boolean; error: string | null }>(`window.__launch`)
    assert.equal(result.ok, false)
    assert.equal(result.error, en['launch.stoppedBeforeStart'])
    assert.deepEqual(await stagesSeen(app), [
      null,
      en['launch.checkingSave'],
      en['launch.downloadingSave']
    ])

    // The write that was under way was finished, whole, and nothing beside it
    // is left half-written. The emulator never ran: it would have left its
    // `.found` copy and written over the save, and RomM would have been told
    // it was played.
    assert.equal(readFileSync(savePath, 'utf8'), newer)
    assert.deepEqual(readdirSync(dirname(savePath)), ['cavestory.srm'])
    const asked = server.asked.slice(askedBefore)
    assert.ok(
      !asked.some((one) => one.method === 'PUT' && one.path === '/api/roms/1/props'),
      'RomM should not have been told the game is being played'
    )
    assert.equal(asked.filter((one) => one.path === '/api/play-sessions').length, 0)
    assert.deepEqual(played(app.home), playedBefore)
    await app.waitFor(`!document.querySelector('.overlay, .curtain')`, 'the overlay to come down')
    await homeSays(app, 'all-uploaded')
  })
})
