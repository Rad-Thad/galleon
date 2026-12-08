import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { InstalledRom, Settings } from '@shared/types'
import { PAD_NAMES_KEPT, Store, type Keyring } from './store.ts'

/** A keyring that reverses what it was given, so its ciphertext is still not the token. */
const KEYRING: Keyring = {
  decryptString: (body: Buffer) => [...body.toString()].toReversed().join('')
}

function encrypted(json: string): string {
  return `ENC1${[...json].toReversed().join('')}`
}

function modeOf(path: string): number {
  return statSync(path).mode & 0o777
}

/**
 * What RomMix remembers between runs, and what it does with a file it cannot
 * make sense of.
 *
 * The failure this file exists for is silent and total: a settings file that
 * fails to parse, or an index that comes back empty, presents as an application
 * that has forgotten the server, the emulator choices and every game on the
 * disk — and the user's only evidence is that RomMix looks freshly installed.
 * So each read is checked against a file written by hand, including the ones
 * that are damaged.
 *
 * Credentials are only ever written to the owner-only file (ADR 0009). The
 * keyring is consulted only to open a file an earlier build encrypted; by
 * default that is Electron's `safeStorage`, which throws out here — see
 * `scripts/test-resolve.mjs` — so a session with a keyring is given a stand-in.
 */

const scratches: string[] = []
afterEach(() => {
  for (const dir of scratches.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function scratch(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'rommix-store-test-'))
  scratches.push(dir)
  for (const [name, contents] of Object.entries(files)) writeFileSync(join(dir, name), contents)
  return dir
}

function installed(fields: Partial<InstalledRom>): InstalledRom {
  return {
    romId: 1,
    path: '/roms/nes/game.nes',
    launchPath: '/roms/nes/game.nes',
    name: 'A game',
    coverPath: null,
    files: ['game.nes'],
    system: 'nes',
    platformName: 'Nintendo Entertainment System',
    fileName: 'game.nes',
    sizeBytes: 1024,
    installedAt: '2026-08-01T00:00:00.000Z',
    isDirectory: false,
    emulatorId: 'retrodeck',
    ...fields
  } as InstalledRom
}

describe('settings', () => {
  test('a fresh directory starts from the defaults and writes them when changed', () => {
    const dir = scratch()
    const store = new Store(dir)

    assert.equal(store.settings.setupComplete, false)
    assert.equal(store.settings.romStorage, 'rommix')
    assert.equal(store.server, null)

    store.updateSettings({ setupComplete: true })

    const written = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) as {
      settings: { setupComplete: boolean }
    }
    assert.equal(written.settings.setupComplete, true)
  })

  test('a stored file is read back, and settings added since keep their defaults', () => {
    const dir = scratch({
      'settings.json': JSON.stringify({
        settings: { deviceName: 'The one under the telly', uiScale: 2 },
        server: { baseUrl: 'https://romm.example', authMode: 'device' }
      })
    })

    const store = new Store(dir)

    assert.equal(store.settings.deviceName, 'The one under the telly')
    assert.equal(store.settings.uiScale, 2)
    // Not in the file, because the version that wrote it did not have it.
    assert.equal(store.settings.confirmUninstall, true)
    assert.equal(store.server?.baseUrl, 'https://romm.example')
  })

  test('only a directory with no settings file is fresh, and its library starts in the root', () => {
    const dir = scratch()
    const first = new Store(dir)
    assert.equal(first.fresh, true)
    assert.equal(first.settings.libraryRoot, '')

    // The first start wrote its defaults, so the next one is not fresh.
    assert.equal(new Store(dir).fresh, false)
  })

  test('a file written before the library folder existed keeps its games in the root', () => {
    const dir = scratch({
      'settings.json': JSON.stringify({ settings: { romStorage: 'rommix', setupComplete: true } })
    })

    const store = new Store(dir)

    assert.equal(store.fresh, false)
    assert.equal(store.settings.libraryRoot, '')
  })

  test('a settings file that is not JSON leaves the defaults standing', () => {
    const store = new Store(scratch({ 'settings.json': '{ this is not json' }))

    assert.equal(store.settings.romStorage, 'rommix')
    assert.equal(store.server, null)
  })

  test('a setting of the wrong shape keeps its default, and the rest are read', () => {
    // A hand edit: `null` where a map goes is the one that throws inside
    // `resolveEmulator` on every call, and a theme nobody ships is a blank
    // screen with nothing to say why.
    const dir = scratch({
      'settings.json': JSON.stringify({
        settings: {
          systemEmulators: null,
          uiScale: 'big',
          theme: 'neon',
          emulatorPriority: ['eden', 7],
          deviceName: 'kept'
        },
        server: 'https://romm.example'
      })
    })
    const store = new Store(dir)

    assert.deepEqual(store.settings.systemEmulators, {})
    assert.equal(store.settings.uiScale, 0)
    assert.equal(store.settings.theme, 'midnight')
    assert.deepEqual(store.settings.emulatorPriority, [])
    assert.equal(store.settings.deviceName, 'kept')
    // A server that is not one is no server, rather than a string with no
    // `baseUrl` on it.
    assert.equal(store.server, null)
    // Repaired on the disk as well, so the next start reads what this one
    // settled on rather than repairing again — with a new device id each time.
    assert.equal(new Store(dir).settings.deviceId, store.settings.deviceId)
  })

  test('a change of the wrong shape is refused, and the rest of the patch taken', () => {
    const dir = scratch()
    const store = new Store(dir)

    store.updateSettings({
      confirmUninstall: false,
      systemEmulators: null as unknown as Record<string, string>,
      unknown: true
    } as Partial<Settings>)

    assert.equal(store.settings.confirmUninstall, false)
    assert.deepEqual(store.settings.systemEmulators, {})
    // A key this build has no shape for is a newer build's, and rides through
    // untouched rather than being erased by the next write.
    assert.equal((store.settings as unknown as Record<string, unknown>).unknown, true)
    assert.equal(new Store(dir).settings.confirmUninstall, false)
  })

  test('signing out is a server of null, written through to the file', () => {
    const dir = scratch()
    const store = new Store(dir)
    store.setServer({ baseUrl: 'https://romm.example', authMode: 'token' })

    store.setServer(null)

    assert.equal(new Store(dir).server, null)
  })

  test('the settings survive a crash mid-write, because the write is a rename', () => {
    const dir = scratch()
    const store = new Store(dir)
    store.updateSettings({ deviceName: 'first' })
    store.updateSettings({ deviceName: 'second' })

    assert.equal(new Store(dir).settings.deviceName, 'second')
  })
})

describe('credentials', () => {
  test('a changed server address takes the device id with it', () => {
    /**
     * A device id belongs to one server, and only one.
     *
     * RomM resolves `device_id` against its own devices table and refuses an
     * upload naming one that is not in it — so an id carried across to another
     * server is every pushed save turned down, on a client that looks signed
     * in. `RommClient.deviceId` registers this machine again the first time a
     * save has one to name, which is what closes the gap the drop opens.
     */
    const dir = scratch()
    const store = new Store(dir)
    store.setServer({ baseUrl: 'https://one.example', authMode: 'token' })
    store.setCredentials({ clientToken: 'rmm_token', deviceId: 'device-9' })

    store.setServer({ baseUrl: 'https://two.example', authMode: 'token' })

    assert.equal(store.credentials.deviceId, null)
    // And not otherwise: a record rewritten for the same address is a rename or
    // a change of sign-in method, and re-registering the machine for one of
    // those is a second device on the server for no reason.
    store.setCredentials({ deviceId: 'device-10' })
    store.setServer({ baseUrl: 'https://two.example', authMode: 'password', username: 'player' })
    assert.equal(store.credentials.deviceId, 'device-10')
  })

  test('with no keyring they are written as plain text, and read back', () => {
    const dir = scratch()
    new Store(dir).setCredentials({ clientToken: 'rmm_token', deviceId: 'device-9' })

    const stored = new Store(dir).credentials
    assert.equal(stored.clientToken, 'rmm_token')
    assert.equal(stored.deviceId, 'device-9')
    // The marker says which decoder read it, and is what lets a machine that
    // gains a keyring later still open what it wrote without one.
    assert.equal(readFileSync(join(dir, 'credentials.bin')).subarray(0, 4).toString(), 'RAW1')
  })

  test('the file is owner-only, including when one written encrypted is rewritten', () => {
    /**
     * The sequence worth a test, because it is the one where the mode is not
     * applied at all: a machine with a keyring writes `ENC1`, the keyring is
     * unreachable on a later boot — a flatpak whose portal did not come up —
     * and the fallback rewrites that same file in plain text. `writeFileSync`
     * consults its `mode` only when it creates the file, so on the second write
     * it does nothing, and the tokens would be left in whatever the first write
     * created.
     */
    const dir = scratch({ 'credentials.bin': 'ENC1 written when there was a keyring' })
    chmodSync(join(dir, 'credentials.bin'), 0o644)

    new Store(dir).setCredentials({ clientToken: 'rmm_token' })

    assert.equal(statSync(join(dir, 'credentials.bin')).mode & 0o777, 0o600)
  })

  test('the file is 0600 in a folder that is 0700', () => {
    const dir = join(scratch(), 'config')
    new Store(dir).setCredentials({ clientToken: 'rmm_token' })

    assert.equal(modeOf(dir), 0o700)
    assert.equal(modeOf(join(dir, 'credentials.bin')), 0o600)
  })

  test('both are put back at start when something loosened them', () => {
    const dir = scratch({ 'credentials.bin': 'RAW1{"clientToken":"rmm_token"}' })
    chmodSync(dir, 0o755)
    chmodSync(join(dir, 'credentials.bin'), 0o644)

    // Nothing written: a client token never refreshes, so the start is all
    // there is to correct them.
    const store = new Store(dir)

    assert.equal(store.credentials.clientToken, 'rmm_token')
    assert.equal(modeOf(dir), 0o700)
    assert.equal(modeOf(join(dir, 'credentials.bin')), 0o600)
  })

  test('a token written in a session with a keyring is read in one without', () => {
    const dir = scratch()
    new Store(dir, KEYRING).setCredentials({ clientToken: 'rmm_token' })

    // Game Mode: no keyring, so the default stand-in that throws on use.
    assert.equal(new Store(dir).credentials.clientToken, 'rmm_token')
    assert.equal(readFileSync(join(dir, 'credentials.bin')).subarray(0, 4).toString(), 'RAW1')
  })

  test('a token written in a session without a keyring is read in one with', () => {
    const dir = scratch()
    new Store(dir).setCredentials({ clientToken: 'rmm_token' })

    assert.equal(new Store(dir, KEYRING).credentials.clientToken, 'rmm_token')
  })

  test('a file an earlier build encrypted is moved to the plain file when opened', () => {
    const dir = scratch({ 'credentials.bin': encrypted('{"clientToken":"rmm_token"}') })

    assert.equal(new Store(dir, KEYRING).credentials.clientToken, 'rmm_token')

    // Without that move, the next start in Game Mode would find it unreadable.
    assert.equal(readFileSync(join(dir, 'credentials.bin')).subarray(0, 4).toString(), 'RAW1')
    assert.equal(modeOf(join(dir, 'credentials.bin')), 0o600)
    assert.equal(new Store(dir).credentials.clientToken, 'rmm_token')
  })

  test('nothing stored is empty credentials rather than a failure', () => {
    const credentials = new Store(scratch()).credentials

    assert.equal(credentials.clientToken, null)
    assert.equal(credentials.accessToken, null)
  })

  test('clearing them empties the file rather than leaving the tokens in it', () => {
    const dir = scratch()
    const store = new Store(dir)
    store.setCredentials({ accessToken: 'jwt', refreshToken: 'again' })

    store.clearCredentials()

    assert.equal(readFileSync(join(dir, 'credentials.bin'), 'utf8').includes('jwt'), false)
    assert.equal(new Store(dir).credentials.accessToken, null)
  })

  test('a file written with a marker nothing understands is read as no credentials', () => {
    const dir = scratch({ 'credentials.bin': 'WHAT{"clientToken":"rmm_token"}' })

    assert.equal(new Store(dir).credentials.clientToken, null)
  })

  test('a file that cannot be read is not remembered as "signed out"', () => {
    const dir = scratch({ 'credentials.bin': 'RAW1{ not json' })
    const store = new Store(dir)

    assert.equal(store.credentials.clientToken, null)
    // The distinction the cache makes: a failed read is retried, so credentials
    // that become readable again — a keyring that came back — are picked up
    // without a restart.
    writeFileSync(join(dir, 'credentials.bin'), 'RAW1{"clientToken":"rmm_token"}')
    assert.equal(store.credentials.clientToken, 'rmm_token')
  })
})

describe('the Jellyfin session', () => {
  const SESSION = {
    server: 'http://127.0.0.1:8096',
    serverId: 'server-1',
    userId: 'user-1',
    userName: 'viewer',
    token: 'jf_token'
  }

  test('is kept owner-only in a file of its own, and read back', () => {
    const dir = join(scratch(), 'config')
    new Store(dir).setJellyfinSession({ ...SESSION })

    assert.deepEqual(new Store(dir).jellyfinSession, SESSION)
    assert.equal(modeOf(dir), 0o700)
    assert.equal(modeOf(join(dir, 'jellyfin.bin')), 0o600)
    assert.equal(readFileSync(join(dir, 'jellyfin.bin')).subarray(0, 4).toString(), 'RAW1')
  })

  test('its file is put back to owner-only at start when something loosened it', () => {
    const dir = scratch()
    new Store(dir).setJellyfinSession(SESSION)
    chmodSync(join(dir, 'jellyfin.bin'), 0o644)

    assert.deepEqual(new Store(dir).jellyfinSession, SESSION)
    assert.equal(modeOf(join(dir, 'jellyfin.bin')), 0o600)
  })

  test("outlives signing out of RomM, and RomM's tokens outlive forgetting it", () => {
    const dir = scratch()
    const store = new Store(dir)
    store.setCredentials({ clientToken: 'rmm_token' })
    store.setJellyfinSession(SESSION)

    store.clearCredentials()
    assert.deepEqual(new Store(dir).jellyfinSession, SESSION)

    store.setCredentials({ clientToken: 'rmm_token' })
    store.clearJellyfinSession()
    assert.equal(existsSync(join(dir, 'jellyfin.bin')), false)
    assert.equal(new Store(dir).jellyfinSession, null)
    assert.equal(new Store(dir).credentials.clientToken, 'rmm_token')
  })

  test('none kept, or one that is not a session, is no session', () => {
    assert.equal(new Store(scratch()).jellyfinSession, null)
    for (const contents of [
      'RAW1{ not json',
      'WHAT{"token":"jf_token"}',
      `RAW1${JSON.stringify({ ...SESSION, token: '' })}`,
      `RAW1${JSON.stringify({ ...SESSION, userId: 7 })}`
    ]) {
      assert.equal(new Store(scratch({ 'jellyfin.bin': contents })).jellyfinSession, null, contents)
    }
  })

  test('keeps only what a session is, whatever else the object carried', () => {
    const dir = scratch()
    new Store(dir).setJellyfinSession({ ...SESSION, password: 'never' } as typeof SESSION)
    assert.equal(readFileSync(join(dir, 'jellyfin.bin'), 'utf8').includes('never'), false)
  })
})

describe('the index of what is downloaded', () => {
  test('an entry is kept by ROM id and survives a restart', () => {
    const dir = scratch()
    const store = new Store(dir)

    store.addInstalled(installed({ romId: 7, name: 'Sonic' }))
    store.addInstalled(installed({ romId: 8, name: 'Streets of Rage' }))

    const reopened = new Store(dir)
    assert.equal(reopened.installed.length, 2)
    assert.equal(reopened.getInstalled(7)?.name, 'Sonic')
    assert.equal(reopened.getInstalled(99), undefined)
  })

  test('installing the same game twice replaces the entry rather than doubling it', () => {
    const store = new Store(scratch())

    store.addInstalled(installed({ romId: 7, emulatorId: 'retrodeck' }))
    store.addInstalled(installed({ romId: 7, emulatorId: 'emudeck' }))

    assert.equal(store.installed.length, 1)
    assert.equal(store.getInstalled(7)?.emulatorId, 'emudeck')
  })

  test('removing a game takes it out of the file too', () => {
    const dir = scratch()
    const store = new Store(dir)
    store.addInstalled(installed({ romId: 7 }))

    store.removeInstalled(7)

    assert.deepEqual(new Store(dir).installed, [])
  })

  test('an entry the file would not take is not kept in memory either', () => {
    const dir = scratch()
    const store = new Store(dir)
    store.addInstalled(installed({ romId: 7, name: 'Sonic' }))
    // Something in the way of the index's own temporary file: its write throws.
    mkdirSync(join(dir, 'downloaded_roms.json.tmp'))

    assert.throws(() =>
      store.addInstalledMany([
        installed({ romId: 7, name: 'Sonic 2' }),
        installed({ romId: 8, name: 'Streets of Rage' })
      ])
    )
    assert.equal(store.getInstalled(7)?.name, 'Sonic')
    assert.equal(store.getInstalled(8), undefined)
  })

  test('an index file that is damaged is an empty library, not a crash on start', () => {
    const store = new Store(scratch({ 'downloaded_roms.json': '{"roms": [' }))

    assert.deepEqual(store.installed, [])
  })
})

describe('pruning the index against the disk', () => {
  test('a game whose file was deleted is forgotten', () => {
    const dir = scratch()
    const roms = join(dir, 'roms', 'nes')
    mkdirSync(roms, { recursive: true })
    writeFileSync(join(roms, 'kept.nes'), 'rom')
    const store = new Store(dir)
    store.addInstalled(installed({ romId: 1, path: join(roms, 'kept.nes') }))
    store.addInstalled(installed({ romId: 2, path: join(roms, 'deleted.nes') }))

    assert.equal(store.pruneInstalled(), 1)
    assert.deepEqual(
      store.installed.map((entry) => entry.romId),
      [1]
    )
  })

  test('a whole folder that has gone is an unplugged card, and is kept', () => {
    const dir = scratch()
    const store = new Store(dir)
    store.addInstalled(installed({ romId: 3, path: '/run/media/sdcard/roms/snes/game.sfc' }))

    assert.equal(store.pruneInstalled(), 0)
    assert.equal(store.installed.length, 1)
  })

  test('a game recorded as a folder with nothing in it is not installed', () => {
    const dir = scratch()
    const empty = join(dir, 'roms', 'psx', 'Castlevania - Symphony of the Night (Europe)')
    const full = join(dir, 'roms', 'psx', 'Final Fantasy VII')
    mkdirSync(empty, { recursive: true })
    mkdirSync(full, { recursive: true })
    writeFileSync(join(full, 'disc1.cue'), 'x')
    const store = new Store(dir)
    store.addInstalled(installed({ romId: 1, path: empty, isDirectory: true }))
    store.addInstalled(installed({ romId: 2, path: full, isDirectory: true }))

    assert.equal(store.pruneInstalled(), 1)
    assert.deepEqual(
      store.installed.map((entry) => entry.romId),
      [2]
    )
    // The claim goes; the folder itself is left where it is.
    assert.equal(existsSync(empty), true)
  })

  test('a game on a card that is not mounted is kept, whatever is left at its mount point', () => {
    // An unmount can leave the mount point behind as a folder on internal
    // storage, and a folder made under it there would make the game look
    // deleted from a folder still present.
    const dir = scratch()
    const card = join(dir, 'media', 'NovaSD')
    const roms = join(card, 'galleon', 'roms', 'gc')
    mkdirSync(roms, { recursive: true })
    const store = new Store(dir)
    store.addInstalled(installed({ romId: 4, path: join(roms, 'game.iso') }))

    assert.equal(
      store.pruneInstalled((path) => path.startsWith(card)),
      0
    )
    assert.equal(store.installed.length, 1)
    // The same game on a card that is mounted is pruned as any other.
    assert.equal(
      store.pruneInstalled(() => false),
      1
    )
  })

  test('nothing to prune leaves the file alone', () => {
    const store = new Store(scratch())

    assert.equal(store.pruneInstalled(), 0)
  })
})

describe('a state file that is not what RomMix wrote', () => {
  /**
   * These are RomMix's own files, so every way they come back wrong is a way it
   * did not write them: a truncated write, an edit by hand, a restore of the
   * wrong file. None of those is a reason to refuse to start — the index is a
   * record of what was downloaded, and the disk still has the games.
   */
  const shapes = {
    'a null where the list should be': '{"roms": null}',
    'the key holding an object': '{"roms": {"1": {"romId": 1}}}',
    'the key holding a string': '{"roms": "none"}',
    'a document of the wrong kind': '[]',
    'a bare value': '4',
    'nothing at all': '',
    'a truncated write': '{"roms": [{"romId": 1,'
  }

  for (const [what, contents] of Object.entries(shapes)) {
    test(`the index survives ${what}`, () => {
      const dir = scratch({ 'downloaded_roms.json': contents })

      const store = new Store(dir)

      assert.deepEqual(store.installed, [])
      // And still works: the file is replaced by the next thing written.
      store.addInstalled(installed({ romId: 7 }))
      assert.deepEqual(
        new Store(dir).installed.map((entry) => entry.romId),
        [7]
      )
    })

    test(`the pending list survives ${what.replace('roms', 'downloads')}`, () => {
      const dir = scratch({ 'pending_downloads.json': contents.replace('roms', 'downloads') })

      assert.deepEqual(new Store(dir).pending, [])
    })
  }

  test('entries that are not records are skipped, and the rest are kept', () => {
    // A half-written list is still worth what is readable in it.
    const dir = scratch({
      'downloaded_roms.json':
        '{"roms": [null, {"romId": 1, "path": "/a"}, 5, {"nope": true}, {"romId": 3}, {"romId": 2, "path": "/b"}]}'
    })

    // Three is a record with no path, which the prune at start-up cannot walk
    // the disk by, so it goes with the ones that are not records at all.
    assert.deepEqual(
      new Store(dir).installed.map((entry) => entry.romId),
      [1, 2]
    )
  })

  test('settings fall back rather than taking the shape of whatever is there', () => {
    const dir = scratch({ 'settings.json': '["not", "an", "object"]' })

    const store = new Store(dir)

    assert.equal(store.settings.romStorage, 'rommix')
    assert.equal(store.server, null)
  })
})

describe('writing a state file', () => {
  test('the name never points at a partial document', () => {
    // Written beside and renamed over, so a reader sees the previous version
    // or the new one. The scratch file is not left behind either way.
    const dir = scratch()
    const store = new Store(dir)

    store.addInstalled(installed({ romId: 1 }))
    store.addInstalled(installed({ romId: 2 }))

    assert.equal(existsSync(join(dir, 'downloaded_roms.json.tmp')), false)
    assert.deepEqual(
      new Store(dir).installed.map((entry) => entry.romId),
      [1, 2]
    )
  })

  test('a write into a directory that has gone is reported, not swallowed', () => {
    // The record of an unfinished transfer is what a restart reads; a write
    // that quietly did nothing would lose it with nothing said.
    const dir = scratch()
    const store = new Store(dir)
    rmSync(dir, { recursive: true, force: true })

    assert.throws(() => store.addInstalled(installed({ romId: 1 })))
  })
})

describe('games played since the machine started', () => {
  const BOOT = 'boot-a'

  test('nothing recorded is an empty list rather than a missing file', () => {
    assert.deepEqual(new Store(scratch()).playedThisBoot(BOOT), [])
  })

  test('a record from an earlier boot counts for nothing', () => {
    const dir = scratch()
    new Store(dir).notePlayed('boot-before', { romId: 7, since: 1_000, settled: false })

    const store = new Store(dir)
    assert.deepEqual(store.playedThisBoot(BOOT), [])
    // And the first game of this boot starts a record of its own.
    store.notePlayed(BOOT, { romId: 8, since: 2_000, settled: true })
    assert.deepEqual(store.playedThisBoot(BOOT), [{ romId: 8, since: 2_000, settled: true }])
    assert.deepEqual(store.playedThisBoot('boot-before'), [])
  })

  test('a game is one entry, and its latest session decides whether it is settled', () => {
    const store = new Store(scratch())
    store.notePlayed(BOOT, { romId: 7, since: 1_000, settled: false })
    store.notePlayed(BOOT, { romId: 8, since: 1_000, settled: true })
    store.notePlayed(BOOT, { romId: 7, since: 3_000, settled: true })

    assert.deepEqual(store.playedThisBoot(BOOT), [
      { romId: 8, since: 1_000, settled: true },
      { romId: 7, since: 1_000, settled: true }
    ])
  })

  test('while outstanding the earliest session wins; once settled the next starts afresh', () => {
    const store = new Store(scratch())
    store.notePlayed(BOOT, { romId: 7, since: 1_000, settled: false })
    store.notePlayed(BOOT, { romId: 7, since: 3_000, settled: false })
    assert.deepEqual(store.playedThisBoot(BOOT), [{ romId: 7, since: 1_000, settled: false }])

    store.settlePlayed(BOOT, 7)
    store.notePlayed(BOOT, { romId: 7, since: 5_000, settled: false })
    assert.deepEqual(store.playedThisBoot(BOOT), [{ romId: 7, since: 5_000, settled: false }])
  })

  test("a session's emulator is kept while it runs and goes with the session's end", () => {
    const store = new Store(scratch())
    const session = { leader: 4_321, started: 99_000, flatpak: 'org.example.Emu' }
    store.notePlayed(BOOT, { romId: 7, since: 1_000, settled: false })
    store.notePlayed(BOOT, { romId: 7, since: 1_000, settled: false, session })
    assert.deepEqual(store.playedThisBoot(BOOT), [
      { romId: 7, since: 1_000, settled: false, session }
    ])

    store.notePlayed(BOOT, { romId: 7, since: 1_000, settled: false })
    assert.deepEqual(store.playedThisBoot(BOOT), [{ romId: 7, since: 1_000, settled: false }])
  })

  test('a session that does not read back is dropped, and its game kept outstanding', () => {
    const dir = scratch()
    const store = new Store(dir)
    store.notePlayed(BOOT, { romId: 7, since: 1_000, settled: false })
    const path = join(dir, 'played_this_boot.json')
    const onDisk = JSON.parse(readFileSync(path, 'utf8')) as { games: Record<string, unknown>[] }
    onDisk.games[0].session = { leader: 'four', started: 1 }
    writeFileSync(path, JSON.stringify(onDisk))

    assert.deepEqual(store.playedThisBoot(BOOT), [{ romId: 7, since: 1_000, settled: false }])
  })

  test('settling marks a game played this boot, and adds none that was not', () => {
    const store = new Store(scratch())
    store.notePlayed(BOOT, { romId: 7, since: 1_000, settled: false })

    store.settlePlayed(BOOT, 7)
    store.settlePlayed(BOOT, 9)

    assert.deepEqual(store.playedThisBoot(BOOT), [{ romId: 7, since: 1_000, settled: true }])
  })

  test('every write behind the upload state is announced', () => {
    const store = new Store(scratch())
    let calls = 0
    store.onSavesRecordChange = () => {
      calls += 1
    }
    store.notePlayed(BOOT, { romId: 7, since: 1_000, settled: false })
    assert.equal(calls, 1, 'noting a game played')
    store.settlePlayed(BOOT, 7)
    assert.equal(calls, 2, 'settling it')
    store.noteUnsentSaves({ romId: 7, since: 1_000 })
    assert.equal(calls, 3, 'queueing its saves')
    store.clearUnsentSaves(7)
    assert.equal(calls, 4, 'clearing the queue')
    store.updateSettings({ syncSavesUp: false })
    assert.equal(calls, 5, 'a settings change')
    // Nothing written, nothing announced.
    store.settlePlayed(BOOT, 9)
    assert.equal(calls, 5)
  })

  test('entries of the wrong shape are left out', () => {
    const store = new Store(
      scratch({
        'played_this_boot.json': JSON.stringify({
          bootId: BOOT,
          games: [
            { romId: 7, since: 1_000, settled: 'yes' },
            { romId: 8, settled: true },
            { romId: 9, since: 1_000, settled: false }
          ]
        })
      })
    )
    assert.deepEqual(store.playedThisBoot(BOOT), [{ romId: 9, since: 1_000, settled: false }])
  })
})

describe('saves this device owes the server', () => {
  test('nothing recorded is an empty list rather than a missing file', () => {
    const store = new Store(scratch())
    assert.deepEqual(store.unsentSaves, [])
  })

  test('a game is noted once, however many sessions it took', () => {
    const store = new Store(scratch())

    store.noteUnsentSaves({ romId: 7, since: 2_000 })
    store.noteUnsentSaves({ romId: 7, since: 5_000 })

    // The earliest moment wins: two sessions played out of range are one span
    // of files to send, and the later one would leave the first session's
    // saves outside what the drain looks at.
    assert.deepEqual(store.unsentSaves, [{ romId: 7, since: 2_000 }])
  })

  test('a later session does not push the span forward', () => {
    const store = new Store(scratch())

    store.noteUnsentSaves({ romId: 7, since: 5_000 })
    store.noteUnsentSaves({ romId: 7, since: 2_000 })

    assert.deepEqual(store.unsentSaves, [{ romId: 7, since: 2_000 }])
  })

  test('games are kept apart, and cleared one at a time', () => {
    const store = new Store(scratch())
    store.noteUnsentSaves({ romId: 7, since: 1_000 })
    store.noteUnsentSaves({ romId: 8, since: 1_000 })

    store.clearUnsentSaves(7)

    assert.deepEqual(
      store.unsentSaves.map((row) => row.romId),
      [8]
    )
  })

  test("an upload's own note is cleared, and one moved on by a failure meanwhile is kept", () => {
    const store = new Store(scratch())
    store.noteUnsentSaves({ romId: 7, since: 5_000 })
    store.noteUnsentSaves({ romId: 8, since: 5_000 })
    // A push of game 8 failed while its upload ran, noting everything on disk.
    store.noteUnsentSaves({ romId: 8, since: 0 })

    store.clearUnsentSavesNoted({ romId: 7, since: 5_000 })
    store.clearUnsentSavesNoted({ romId: 8, since: 5_000 })
    // Nothing noted is nothing to clear.
    store.clearUnsentSavesNoted({ romId: 9, since: 5_000 })

    assert.deepEqual(store.unsentSaves, [{ romId: 8, since: 0 }])
  })

  test('it survives being written and read again', () => {
    const dir = scratch()
    new Store(dir).noteUnsentSaves({ romId: 7, since: 1_000 })

    // The whole point of the record: the outage that made it easily outlives
    // the run of RomMix that wrote it.
    assert.deepEqual(new Store(dir).unsentSaves, [{ romId: 7, since: 1_000 }])
  })
})

describe('how an interrupted transfer stopped', () => {
  const pending = {
    romId: 7,
    name: 'Sonic the Hedgehog',
    coverPath: null,
    system: 'genesis',
    platformName: 'Sega Mega Drive',
    targetPath: '/roms/genesis/sonic.md',
    files: [],
    ownsFolder: false,
    fileName: 'sonic.md',
    totalBytes: 1024
  }

  test('a record written before the first byte says nothing about how it ended', () => {
    const store = new Store(scratch())
    store.setPending(pending)
    assert.equal(store.pending[0].stoppedAs, undefined)
  })

  test('the network stopping it, and then the user, is the user', () => {
    const store = new Store(scratch())
    store.setPending(pending)

    store.markPendingStopped(7, 'stalled')
    assert.equal(store.pending[0].stoppedAs, 'stalled')

    // Anything else is a Pause button the next start undoes.
    store.markPendingStopped(7, 'paused')
    assert.equal(store.pending[0].stoppedAs, 'paused')
  })

  test("a file's validator is patched onto the record, and null forgets it", () => {
    const store = new Store(scratch())
    store.setPending(pending)
    store.setPendingValidator(7, '', '"one"')
    store.markPendingStopped(7, 'stalled')
    assert.deepEqual(store.pending[0].validators, { '': '"one"' })
    store.setPendingValidator(7, '', null)
    assert.deepEqual(store.pending[0].validators, {})
    // Nothing to patch without a record.
    store.setPendingValidator(8, '', '"one"')
    assert.equal(store.pending.length, 1)
  })

  test('a transfer with no record is nothing to mark', () => {
    const store = new Store(scratch())
    store.markPendingStopped(7, 'stalled')
    assert.deepEqual(store.pending, [])
  })
})

describe('the pads an emulator named', () => {
  test("a session's pads come first, each once, and each emulator keeps its own", () => {
    const dir = scratch()
    const store = new Store(dir)
    assert.deepEqual(store.padNames('flycast'), [])
    store.notePadNames('flycast', ['Pad A'])
    store.notePadNames('flycast', ['Pad B', 'Pad A'])
    store.notePadNames('other', ['Pad C'])
    store.notePadNames('flycast', [])
    assert.deepEqual(new Store(dir).padNames('flycast'), ['Pad B', 'Pad A'])
    assert.deepEqual(store.padNames('other'), ['Pad C'])
  })

  test('only the latest are kept', () => {
    const store = new Store(scratch())
    const names = Array.from({ length: PAD_NAMES_KEPT + 2 }, (_, n) => `Pad ${n}`)
    store.notePadNames('flycast', names.slice(0, 2))
    store.notePadNames('flycast', names.slice(2))
    assert.deepEqual(store.padNames('flycast'), names.slice(2))
  })

  test('a damaged file is no pads, and the next session writes it again', () => {
    const dir = scratch({
      'pad_names.json': JSON.stringify({ emulators: { flycast: ['Pad A', 7, null], other: 'x' } })
    })
    const store = new Store(dir)
    assert.deepEqual(store.padNames('flycast'), ['Pad A'])
    assert.deepEqual(store.padNames('other'), [])
    assert.deepEqual(store.padNames('toString'), [])
    writeFileSync(join(dir, 'pad_names.json'), '{"emulators": [')
    assert.deepEqual(store.padNames('flycast'), [])
    store.notePadNames('flycast', ['Pad B'])
    assert.deepEqual(store.padNames('flycast'), ['Pad B'])
  })
})
