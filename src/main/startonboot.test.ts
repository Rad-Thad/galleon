import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import {
  readStartOnBoot,
  sessionFile,
  setStartOnBoot,
  START_ON_BOOT_MARK,
  startOnBootLine,
  startOnBootState,
  steamGameId,
  withoutStartOnBoot,
  withStartOnBoot
} from './startonboot.ts'

const dirs: string[] = []
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function home(): string {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-boot-'))
  dirs.push(dir)
  return dir
}

const ID = '3000000000123456789'
const STEAM = { SteamGameId: ID }
const FOREIGN = '# the user\'s own\nexport STEAMCMD="steam -gamepadui"\nCLIENTCMD+=" -other"\n'

describe('the session file', () => {
  test("is the user's own Game Mode session file, under the home", () => {
    assert.equal(
      sessionFile('/home/deck'),
      '/home/deck/.config/gamescope-session-plus/sessions.d/steam'
    )
  })

  test('the line adds the game to the client command, quoted, and carries the mark', () => {
    assert.equal(startOnBootLine(ID), `CLIENTCMD+=" steam://rungameid/${ID}" ${START_ON_BOOT_MARK}`)
  })
})

describe('the text', () => {
  test('creates a file holding only the line', () => {
    assert.equal(withStartOnBoot(null, ID), `${startOnBootLine(ID)}\n`)
    assert.equal(withStartOnBoot('', ID), `${startOnBootLine(ID)}\n`)
  })

  test('keeps every foreign line as it was, and adds the line after them', () => {
    assert.equal(withStartOnBoot(FOREIGN, ID), `${FOREIGN}${startOnBootLine(ID)}\n`)
    // A file with no final newline keeps its last line whole.
    assert.equal(withStartOnBoot('A=1', ID), `A=1\n${startOnBootLine(ID)}\n`)
  })

  test('never holds the line twice, and takes a new id over the old', () => {
    const once = withStartOnBoot(FOREIGN, '111') as string
    const twice = withStartOnBoot(once, ID)
    assert.equal(twice, `${FOREIGN}${startOnBootLine(ID)}\n`)
  })

  test('removes only the marked line', () => {
    const on = withStartOnBoot(FOREIGN, ID) as string
    assert.equal(withoutStartOnBoot(on), FOREIGN)
    // The user's own CLIENTCMD line has no mark and stays.
    assert.match(withoutStartOnBoot(on), /CLIENTCMD\+=" -other"/)
    assert.equal(withoutStartOnBoot(withStartOnBoot(null, ID) as string), '')
    assert.equal(withoutStartOnBoot(FOREIGN), FOREIGN)
  })

  test('reads whether it is on and which game it names', () => {
    assert.deepEqual(startOnBootState(null), { on: false, gameId: null })
    assert.deepEqual(startOnBootState(FOREIGN), { on: false, gameId: null })
    assert.deepEqual(startOnBootState(withStartOnBoot(FOREIGN, ID)), { on: true, gameId: ID })
  })

  test('refuses an id that is not digits, so nothing can leave the quotes', () => {
    for (const bad of ['', '12"; rm -rf ~; "', '12 34', 'abc']) {
      assert.equal(withStartOnBoot(null, bad), null, bad)
    }
  })
})

describe('the game id Steam gave', () => {
  test('is SteamGameId when it is digits, else none', () => {
    assert.equal(steamGameId(STEAM), ID)
    assert.equal(steamGameId({ SteamGameId: ` ${ID}\n` }), ID)
    assert.equal(steamGameId({}), null)
    assert.equal(steamGameId({ SteamGameId: '' }), null)
    assert.equal(steamGameId({ SteamGameId: '12;x' }), null)
    // SteamAppId alone is not enough: the shortcut is started by its game id.
    assert.equal(steamGameId({ SteamAppId: '0' }), null)
  })
})

describe('turning it on and off', () => {
  test('on creates the file and its folders, off leaves the foreign lines', () => {
    const file = sessionFile(home())
    assert.deepEqual(setStartOnBoot(true, { env: STEAM, file }), { kind: 'done', on: true })
    assert.equal(readFileSync(file, 'utf8'), `${startOnBootLine(ID)}\n`)
    assert.deepEqual(readStartOnBoot(file), { on: true, gameId: ID })
    assert.deepEqual(setStartOnBoot(false, { env: {}, file }), { kind: 'done', on: false })
    assert.equal(readFileSync(file, 'utf8'), '')
    assert.deepEqual(readStartOnBoot(file), { on: false, gameId: null })
  })

  test("preserves the user's file around it", () => {
    const file = sessionFile(home())
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, FOREIGN)
    setStartOnBoot(true, { env: STEAM, file })
    assert.equal(readFileSync(file, 'utf8'), `${FOREIGN}${startOnBootLine(ID)}\n`)
    setStartOnBoot(false, { file })
    assert.equal(readFileSync(file, 'utf8'), FOREIGN)
  })

  test("keeps the file's permissions, and leaves nothing beside it", () => {
    const file = sessionFile(home())
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, FOREIGN, { mode: 0o600 })
    setStartOnBoot(true, { env: STEAM, file })
    assert.equal(statSync(file).mode & 0o777, 0o600)
    assert.deepEqual(readdirSync(join(file, '..')), ['steam'])
  })

  test('refuses to turn it on when SteamGameId is unknown, and writes nothing', () => {
    const file = sessionFile(home())
    assert.deepEqual(setStartOnBoot(true, { env: {}, file }), {
      kind: 'refused',
      reason: 'no-steam-game-id'
    })
    assert.equal(existsSync(file), false)
  })

  test('off with no file leaves no file', () => {
    const file = sessionFile(home())
    assert.deepEqual(setStartOnBoot(false, { file }), { kind: 'done', on: false })
    assert.equal(existsSync(file), false)
  })

  test('never writes under /etc or /usr, whatever it is pointed at', () => {
    for (const file of [
      '/etc/gamescope-session-plus/sessions.d/steam',
      '/usr/share/gamescope-session-plus/sessions.d/steam',
      '/home/deck/../../etc/x'
    ]) {
      assert.deepEqual(
        setStartOnBoot(true, { env: STEAM, file }),
        { kind: 'refused', reason: 'system-path' },
        file
      )
    }
  })

  test('says why when the file cannot be written, and leaves nothing beside it', () => {
    const dir = home()
    // A folder where the file's folder should be.
    writeFileSync(join(dir, '.config'), 'not a folder')
    const file = sessionFile(dir)
    const answer = setStartOnBoot(true, { env: STEAM, file })
    assert.equal(answer.kind, 'failed')
    assert.equal(readStartOnBoot(file).on, false)
  })

  test('a session file that cannot be read is off, and is not written over', () => {
    const file = sessionFile(home())
    mkdirSync(file, { recursive: true })
    assert.deepEqual(readStartOnBoot(file), { on: false, gameId: null })
    assert.equal(setStartOnBoot(true, { env: STEAM, file }).kind, 'failed')
    assert.equal(setStartOnBoot(false, { file }).kind, 'failed')
  })
})
