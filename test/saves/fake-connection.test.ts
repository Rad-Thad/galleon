/**
 * The app's connection check against the fake RomM the device bundle runs
 * (M2-20). A restart catches up only once that check says the server is
 * there (`RomMixApp.catchUp`), so a fake that answers the saves API but not
 * the check leaves `saves.journal` waiting on the device for ever while every
 * fixture in CI, which answers both, passes.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { connectionStatus } from '../../src/main/connection.ts'
import { RommClient } from '../../src/main/romm/client.ts'
import type { Store } from '../../src/main/store.ts'
import { startFakeRomm } from '../device/fake-romm/server.ts'

const TOKEN = 'rmm_fake_token_for_the_connection_check'

test('the connection check finds the fake there, gone while stopped, and back on its start', async (t) => {
  const fake = await startFakeRomm({ token: TOKEN, romIds: [1], scratch: tmpdir() })
  t.after(() => fake.close())
  const credentials = { accessToken: null, refreshToken: null, clientToken: TOKEN }
  const store = {
    server: { baseUrl: fake.baseUrl },
    settings: { deviceId: '', deviceName: 'connection check' },
    credentials,
    setCredentials: (patch: object) => Object.assign(credentials, patch),
    clearCredentials: () => undefined
  } as unknown as Store
  const client = new RommClient(store)

  const up = await connectionStatus(store, client)
  assert.equal(up.connected, true, `first check: ${up.error}`)
  assert.equal(up.serverVersion, '5.2.0')
  assert.deepEqual(up.missingScopes, [])

  await fake.stop()
  const away = await connectionStatus(store, client)
  assert.equal(away.connected, false)
  assert.equal(away.offline, true, 'a stopped fake reads as out of range, not as a refusal')

  await fake.start()
  const back = await connectionStatus(store, client)
  assert.equal(back.connected, true, `after the start: ${back.error}`)
})

test('the fake refuses the connection check without its token', async (t) => {
  const fake = await startFakeRomm({ token: TOKEN, romIds: [1], scratch: tmpdir() })
  t.after(() => fake.close())
  const res = await fetch(`${fake.baseUrl}/api/users/me`, {
    headers: { Authorization: 'Bearer wrong' }
  })
  assert.equal(res.status, 401)
})
