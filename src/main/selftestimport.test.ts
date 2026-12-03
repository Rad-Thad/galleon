import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { RommixImport } from './rommiximport.ts'
import {
  IMPORT_CHECK,
  IMPORT_REASON,
  importProbe,
  importScenario,
  pressImport,
  rommixFingerprint,
  type ImportDeps
} from './selftestimport.ts'
import type { CheckResult, ScenarioContext } from './selftest.ts'

const dirs: string[] = []
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })))

function rommixRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'galleon-import-check-'))
  dirs.push(root)
  mkdirSync(join(root, 'config'))
  writeFileSync(join(root, 'config', 'settings.json'), '{"server":{}}')
  writeFileSync(join(root, 'config', 'credentials.bin'), 'RAW1{"clientToken":"rmm_x"}')
  return root
}

const RUN_SERVER = { baseUrl: 'http://run.invalid', authMode: 'token' as const }
interface Credentials {
  accessToken: string | null
  refreshToken: string | null
  clientToken: string | null
  deviceId: string | null
}
const RUN_CREDENTIALS: Credentials = {
  accessToken: 'run-access',
  refreshToken: null,
  clientToken: null,
  deviceId: null
}

/** A store as the running app holds it, with the run's own sign-in. */
function fakeStore() {
  const state = {
    server: RUN_SERVER as typeof RUN_SERVER | null,
    credentials: { ...RUN_CREDENTIALS }
  }
  return {
    state,
    store: {
      get server() {
        return state.server
      },
      get credentials() {
        return state.credentials
      },
      setServer(server: typeof RUN_SERVER | null) {
        state.server = server
      },
      setCredentials(patch: Partial<Credentials>) {
        state.credentials = { ...state.credentials, ...patch }
      }
    } as unknown as ImportDeps['store']
  }
}

function found(root: string, clientToken: string | null = 'rmm_from_rommix'): RommixImport {
  return {
    kind: 'found',
    root,
    signin: {
      server: { baseUrl: 'http://rommix.invalid', authMode: 'token' },
      credentials: { clientToken, accessToken: null, refreshToken: null }
    }
  }
}

const context = (signal = new AbortController().signal): ScenarioContext =>
  ({ request: {}, safety: {}, signal }) as unknown as ScenarioContext

async function run(deps: Partial<ImportDeps> & Pick<ImportDeps, 'found'>): Promise<CheckResult> {
  const { store } = fakeStore()
  return (await importScenario({
    fingerprint: rommixFingerprint,
    store,
    press: async () => null,
    ...deps
  })(context())) as CheckResult
}

test('accepted on the screen, the import passes and puts the run’s own sign-in back', async () => {
  const root = rommixRoot()
  const { state, store } = fakeStore()
  const outcome = (await importScenario({
    found: () => found(root),
    fingerprint: rommixFingerprint,
    store,
    press: async () => {
      // What the page does: sign out, then sign in with RomMix's token.
      state.server = { baseUrl: 'http://rommix.invalid', authMode: 'token' }
      state.credentials = { ...RUN_CREDENTIALS, accessToken: null, clientToken: 'rmm_from_rommix' }
      return null
    }
  })(context())) as CheckResult
  assert.equal(outcome.id, IMPORT_CHECK)
  assert.equal(outcome.result, 'pass', outcome.reason ?? '')
  assert.equal(outcome.metrics.tokenFromRommix, 'yes')
  assert.equal(outcome.metrics.deviceIdStored, 'no')
  assert.equal(outcome.metrics.rommixUnchanged, 'yes')
  assert.equal(typeof outcome.metrics.signInMs, 'number')
  assert.deepEqual(state.server, RUN_SERVER)
  assert.deepEqual(state.credentials, RUN_CREDENTIALS)
  assert.ok(!JSON.stringify(outcome).includes('rmm_from_rommix'), 'the token is never published')
  assert.ok(!JSON.stringify(outcome).includes('rommix.invalid'), 'nor the address')
})

test('without RomMix, with its keyring, or with no client token, it is a skip, never a pass', async () => {
  const root = rommixRoot()
  const pressed: string[] = []
  const press = async () => {
    pressed.push('pressed')
    return null
  }
  const none = await run({ found: () => ({ kind: 'none', reason: 'no-rommix' }), press })
  assert.deepEqual([none.result, none.reason], ['skip', IMPORT_REASON.noRommix])
  const keyring = await run({ found: () => ({ kind: 'encrypted', root }), press })
  assert.deepEqual([keyring.result, keyring.reason], ['skip', IMPORT_REASON.encrypted])
  const oauth = await run({ found: () => found(root, null), press })
  assert.deepEqual([oauth.result, oauth.reason], ['skip', IMPORT_REASON.notClientToken])
  assert.deepEqual(pressed, [], 'nothing is signed out for a skip')
})

test('a step the page did not reach fails with its code, and the sign-in is put back', async () => {
  const root = rommixRoot()
  const { state, store } = fakeStore()
  const outcome = (await importScenario({
    found: () => found(root),
    fingerprint: rommixFingerprint,
    store,
    press: async () => {
      state.server = null
      state.credentials = { ...RUN_CREDENTIALS, accessToken: null }
      return IMPORT_REASON.notOffered
    }
  })(context())) as CheckResult
  assert.deepEqual([outcome.result, outcome.reason], ['fail', IMPORT_REASON.notOffered])
  assert.deepEqual(state.server, RUN_SERVER)
  assert.deepEqual(state.credentials, RUN_CREDENTIALS)
})

test('a page that throws still gets the run’s sign-in back', async () => {
  const root = rommixRoot()
  const { state, store } = fakeStore()
  await assert.rejects(
    importScenario({
      found: () => found(root),
      fingerprint: rommixFingerprint,
      store,
      press: async () => {
        state.server = null
        throw new Error('gone')
      }
    })(context())
  )
  assert.deepEqual(state.server, RUN_SERVER)
})

test('signed in with another token, or with a device stored, fails', async () => {
  const root = rommixRoot()
  const { state, store } = fakeStore()
  const other = (await importScenario({
    found: () => found(root),
    fingerprint: rommixFingerprint,
    store,
    press: async () => null
  })(context())) as CheckResult
  assert.deepEqual([other.result, other.reason], ['fail', IMPORT_REASON.otherToken])
  const registered = (await importScenario({
    found: () => found(root),
    fingerprint: rommixFingerprint,
    store,
    press: async () => {
      state.credentials = {
        ...state.credentials,
        clientToken: 'rmm_from_rommix',
        deviceId: 'dev-1'
      }
      return null
    }
  })(context())) as CheckResult
  assert.deepEqual([registered.result, registered.reason], ['fail', IMPORT_REASON.deviceStored])
  assert.equal(state.credentials.deviceId, null, 'the run’s own sign-in is back')
})

test('a change to RomMix’s files fails, even in a run that was stopped', async () => {
  const root = rommixRoot()
  const stop = new AbortController()
  const { store } = fakeStore()
  const outcome = (await importScenario({
    found: () => found(root),
    fingerprint: rommixFingerprint,
    store,
    press: async () => {
      writeFileSync(join(root, 'config', 'credentials.bin'), 'RAW1{}')
      stop.abort()
      return null
    }
  })(context(stop.signal))) as CheckResult
  assert.deepEqual([outcome.result, outcome.reason], ['fail', IMPORT_REASON.rommixChanged])
  assert.equal(outcome.metrics.rommixUnchanged, 'no')
})

test('a stopped run is a skip', async () => {
  const root = rommixRoot()
  const stop = new AbortController()
  stop.abort()
  const { store } = fakeStore()
  const outcome = (await importScenario({
    found: () => found(root),
    fingerprint: rommixFingerprint,
    store,
    press: async () => null
  })(context(stop.signal))) as CheckResult
  assert.deepEqual([outcome.result, outcome.reason], ['skip', IMPORT_REASON.aborted])
})

test('the fingerprint changes with contents, time or mode, and never follows a link', () => {
  const root = rommixRoot()
  const first = rommixFingerprint(root)
  assert.equal(rommixFingerprint(root), first, 'reading changes nothing')
  utimesSync(join(root, 'config', 'settings.json'), new Date(0), new Date(0))
  const touched = rommixFingerprint(root)
  assert.notEqual(touched, first)
  writeFileSync(join(root, 'config', 'settings.json'), '{"server":{}}')
  assert.notEqual(rommixFingerprint(root), touched)

  const linked = rommixRoot()
  const target = join(linked, 'elsewhere.json')
  writeFileSync(target, '{"server":{}}')
  rmSync(join(linked, 'config', 'settings.json'))
  symlinkSync(target, join(linked, 'config', 'settings.json'))
  const viaLink = rommixFingerprint(linked)
  writeFileSync(target, '{"server":{"changed":true}}')
  assert.equal(rommixFingerprint(linked), viaLink, 'what a link points at is not read')
})

test('the probe signs out in Settings, presses the offer and waits for Home', () => {
  const probe = importProbe(1000)
  for (const step of [
    '[data-route="settings"]',
    '[data-action="disconnect"]',
    '[data-offer="rommix"] [data-action="import-rommix"]',
    '[data-screen="home"]',
    '.topbar__account'
  ]) {
    assert.ok(probe.includes(step), step)
  }
  assert.doesNotThrow(() => new Function(`return ${probe}`))
})

test('pressImport answers the probe’s code, null once Home is reached, and probe-failed when it throws', async () => {
  const contents = (answer: Promise<unknown>) => ({ executeJavaScript: () => answer })
  assert.equal(await pressImport(contents(Promise.resolve(null))), null)
  assert.equal(
    await pressImport(contents(Promise.resolve(IMPORT_REASON.noHome))),
    IMPORT_REASON.noHome
  )
  assert.equal(await pressImport(contents(Promise.reject(new Error('gone')))), 'probe-failed')
})
