import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import {
  parseRommixSignin,
  readRommixSignin,
  rommixImportable,
  rommixRoot,
  type RommixImport
} from './rommiximport.ts'

const dirs: string[] = []
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function home(): string {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-rommix-import-'))
  dirs.push(dir)
  return dir
}

const SERVER = { baseUrl: 'http://romm.test:8080', authMode: 'device' }

/** RomMix's two files under `root`, as RomMix v0.20.0 writes them. */
function rommix(root: string, credentials: Buffer, server: object = SERVER): void {
  mkdirSync(join(root, 'config'), { recursive: true })
  writeFileSync(
    join(root, 'config', 'settings.json'),
    JSON.stringify({ settings: { syncSavesUp: true }, server })
  )
  writeFileSync(join(root, 'config', 'credentials.bin'), credentials, { mode: 0o600 })
}

const raw = (tokens: object): Buffer =>
  Buffer.concat([Buffer.from('RAW1'), Buffer.from(JSON.stringify(tokens))])

const CLIENT = raw({
  clientToken: 'rmm_client',
  accessToken: null,
  refreshToken: null,
  deviceId: 'rommix-device'
})
const OAUTH = raw({
  clientToken: null,
  accessToken: 'jwt-access',
  refreshToken: 'jwt-refresh',
  deviceId: 'rommix-device'
})

describe('parseRommixSignin', () => {
  test('a RAW1 client token is found, with its server', () => {
    const parsed = parseRommixSignin(JSON.stringify({ server: SERVER }), CLIENT)
    assert.deepEqual(parsed, {
      kind: 'found',
      signin: {
        server: { baseUrl: 'http://romm.test:8080', authMode: 'device' },
        credentials: { clientToken: 'rmm_client', accessToken: null, refreshToken: null }
      }
    })
  })

  test('a RAW1 OAuth pair is found, with the username', () => {
    const parsed = parseRommixSignin(
      JSON.stringify({
        server: { baseUrl: 'https://romm.test', authMode: 'password', username: 'player' }
      }),
      OAUTH
    )
    assert.equal(parsed.kind, 'found')
    if (parsed.kind !== 'found') return
    assert.deepEqual(parsed.signin.server, {
      baseUrl: 'https://romm.test',
      authMode: 'password',
      username: 'player'
    })
    assert.deepEqual(parsed.signin.credentials, {
      clientToken: null,
      accessToken: 'jwt-access',
      refreshToken: 'jwt-refresh'
    })
  })

  test("RomMix's device id is never carried over", () => {
    for (const credentials of [CLIENT, OAUTH]) {
      const parsed = parseRommixSignin(JSON.stringify({ server: SERVER }), credentials)
      assert.ok(!JSON.stringify(parsed).includes('rommix-device'))
    }
  })

  test('ENC1 is the keyring, which only pairing gets past', () => {
    const enc = Buffer.concat([Buffer.from('ENC1'), Buffer.from([1, 2, 3, 4])])
    assert.deepEqual(parseRommixSignin(JSON.stringify({ server: SERVER }), enc), {
      kind: 'encrypted'
    })
  })

  test('a truncated credentials file, or none with a token, is nothing to import', () => {
    const truncated = CLIENT.subarray(0, CLIENT.length - 6)
    for (const [credentials, reason] of [
      [truncated, 'credentials-unreadable'],
      [Buffer.from('RA'), 'credentials-unreadable'],
      [raw({ clientToken: '', accessToken: null }), 'no-token']
    ] as const) {
      assert.deepEqual(parseRommixSignin(JSON.stringify({ server: SERVER }), credentials), {
        kind: 'none',
        reason
      })
    }
  })

  test('settings without a usable server, or not JSON, are nothing to import', () => {
    assert.deepEqual(parseRommixSignin('{"settings":{}}', CLIENT), {
      kind: 'none',
      reason: 'no-server'
    })
    assert.deepEqual(
      parseRommixSignin(JSON.stringify({ server: { baseUrl: 'romm.test' } }), CLIENT),
      {
        kind: 'none',
        reason: 'no-server'
      }
    )
    assert.deepEqual(parseRommixSignin('{"server":', CLIENT), {
      kind: 'none',
      reason: 'settings-unreadable'
    })
  })

  test('an auth mode RomMix never wrote is inferred from the token', () => {
    const client = parseRommixSignin(
      JSON.stringify({ server: { baseUrl: 'http://r', authMode: 'x' } }),
      CLIENT
    )
    const oauth = parseRommixSignin(JSON.stringify({ server: { baseUrl: 'http://r' } }), OAUTH)
    assert.equal(client.kind === 'found' && client.signin.server.authMode, 'token')
    assert.equal(oauth.kind === 'found' && oauth.signin.server.authMode, 'password')
  })
})

describe('rommixRoot', () => {
  test('ROMMIX_HOME, then the pointer, then ~/rommix', () => {
    const h = home()
    assert.equal(rommixRoot(h, { ROMMIX_HOME: '/elsewhere' }), '/elsewhere')
    // Trimmed, and blank is unset, as RomMix reads it.
    assert.equal(rommixRoot(h, { ROMMIX_HOME: ' /elsewhere\n' }), '/elsewhere')
    assert.equal(rommixRoot(h, { ROMMIX_HOME: '  ' }), join(h, 'rommix'))
    mkdirSync(join(h, '.config', 'rommix'), { recursive: true })
    writeFileSync(join(h, '.config', 'rommix', 'root'), '/run/media/nova/NovaSD/rommix\n')
    assert.equal(rommixRoot(h, {}), '/run/media/nova/NovaSD/rommix')
  })

  test('a missing or relative pointer falls back to ~/rommix', () => {
    const h = home()
    assert.equal(rommixRoot(h, {}), join(h, 'rommix'))
    mkdirSync(join(h, '.config', 'rommix'), { recursive: true })
    writeFileSync(join(h, '.config', 'rommix', 'root'), 'relative/path\n')
    assert.equal(rommixRoot(h, {}), join(h, 'rommix'))
  })
})

describe('readRommixSignin', () => {
  test('both layouts are read from where RomMix keeps them', () => {
    const h = home()
    rommix(join(h, 'rommix'), CLIENT)
    const found = readRommixSignin(h, {})
    assert.equal(found.kind, 'found')
    assert.equal(found.kind === 'found' && found.root, join(h, 'rommix'))

    const moved = home()
    const card = join(moved, 'card', 'rommix')
    rommix(card, OAUTH)
    mkdirSync(join(moved, '.config', 'rommix'), { recursive: true })
    writeFileSync(join(moved, '.config', 'rommix', 'root'), `${card}\n`)
    const pointed = readRommixSignin(moved, {})
    assert.equal(pointed.kind === 'found' && pointed.signin.credentials.accessToken, 'jwt-access')
  })

  test("RomMix's files are only read: their bytes and times are as they were", () => {
    const h = home()
    const config = join(h, 'rommix', 'config')
    rommix(join(h, 'rommix'), OAUTH)
    const files = ['settings.json', 'credentials.bin'].map((name) => join(config, name))
    const before = files.map((path) => ({
      bytes: readFileSync(path),
      mtime: statSync(path).mtimeMs,
      mode: statSync(path).mode
    }))
    readRommixSignin(h, {})
    readRommixSignin(h, {})
    files.forEach((path, i) => {
      assert.deepEqual(readFileSync(path), before[i].bytes)
      assert.equal(statSync(path).mtimeMs, before[i].mtime)
      assert.equal(statSync(path).mode, before[i].mode)
    })
  })

  test('nothing there, or files that are links, is nothing to import', () => {
    const h = home()
    assert.deepEqual(readRommixSignin(h, {}), { kind: 'none', reason: 'no-rommix' })
    const real = home()
    rommix(join(real, 'rommix'), CLIENT)
    mkdirSync(join(h, 'rommix', 'config'), { recursive: true })
    symlinkSync(
      join(real, 'rommix', 'config', 'settings.json'),
      join(h, 'rommix', 'config', 'settings.json')
    )
    assert.deepEqual(readRommixSignin(h, {}), { kind: 'none', reason: 'no-rommix' })
  })

  test('settings without credentials, or credentials in the keyring', () => {
    const h = home()
    rommix(join(h, 'rommix'), CLIENT)
    rmSync(join(h, 'rommix', 'config', 'credentials.bin'))
    assert.deepEqual(readRommixSignin(h, {}), { kind: 'none', reason: 'no-credentials' })
    rommix(join(h, 'rommix'), Buffer.concat([Buffer.from('ENC1'), Buffer.from('x')]))
    assert.deepEqual(readRommixSignin(h, {}), { kind: 'encrypted', root: join(h, 'rommix') })
  })
})

describe('rommixImportable', () => {
  const found = (credentials: Buffer): RommixImport => {
    const parsed = parseRommixSignin(JSON.stringify({ server: SERVER }), credentials)
    assert.equal(parsed.kind, 'found')
    return { ...(parsed as Extract<typeof parsed, { kind: 'found' }>), root: '/r' }
  }

  test('a client token is offered, by its address alone, while no server is set', () => {
    assert.deepEqual(rommixImportable(found(CLIENT), false), {
      offer: { baseUrl: 'http://romm.test:8080' },
      token: 'rmm_client'
    })
  })

  test('never once a server is set', () => {
    assert.equal(rommixImportable(found(CLIENT), true), null)
  })

  test('an OAuth pair is left to pairing, as is a keyring or nothing at all', () => {
    assert.equal(rommixImportable(found(OAUTH), false), null)
    assert.equal(rommixImportable({ kind: 'encrypted', root: '/r' }, false), null)
    assert.equal(rommixImportable({ kind: 'none', reason: 'no-rommix' }, false), null)
  })
})
