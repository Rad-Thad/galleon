import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { SLOW_DOWN_SECONDS, firstStep, nextStep, pairingUrl } from './pairing.ts'

/** `POST /api/auth/device/init` as RomM 5.2.0 answered it (DEVICE-FACTS.md). */
const INIT_520 = {
  user_code: 'WXYZ-1234',
  verification_path: '/pair/device',
  verification_path_complete: '/pair/device?user_code=WXYZ-1234'
}

describe('pairingUrl', () => {
  test("5.2.0's complete path, on the address pairing started on", () => {
    assert.equal(
      pairingUrl('http://romm.lan:8080', INIT_520),
      'http://romm.lan:8080/pair/device?user_code=WXYZ-1234'
    )
  })

  test('a login redirect to the page is unwrapped to the page itself', () => {
    for (const next of [
      '/pair/device?user_code=WXYZ-1234',
      '%2Fpair%2Fdevice%3Fuser_code%3DWXYZ-1234'
    ]) {
      assert.equal(
        pairingUrl('http://romm.lan:8080', {
          ...INIT_520,
          verification_path_complete: `/login?next=${next}`
        }),
        'http://romm.lan:8080/pair/device?user_code=WXYZ-1234'
      )
    }
  })

  test('a path without the code gets it, and one with it keeps it', () => {
    assert.equal(
      pairingUrl('https://romm.example', { ...INIT_520, verification_path_complete: '' }),
      'https://romm.example/pair/device?user_code=WXYZ-1234'
    )
    assert.equal(
      pairingUrl('https://romm.example', {
        ...INIT_520,
        verification_path_complete: '/login?next=/pair/device'
      }),
      'https://romm.example/pair/device?user_code=WXYZ-1234'
    )
  })

  test('a RomM behind a path prefix keeps it', () => {
    assert.equal(
      pairingUrl('https://home.example/romm/', INIT_520),
      'https://home.example/romm/pair/device?user_code=WXYZ-1234'
    )
  })

  test('an absolute address on the same server is kept', () => {
    assert.equal(
      pairingUrl('http://10.0.0.2:8080', {
        ...INIT_520,
        verification_path_complete: 'http://10.0.0.2:8080/pair/device?user_code=WXYZ-1234'
      }),
      'http://10.0.0.2:8080/pair/device?user_code=WXYZ-1234'
    )
  })

  test('an address off the server, or not http, falls back to the page on the server', () => {
    for (const given of [
      'https://elsewhere.example/pair/device?user_code=WXYZ-1234',
      '//elsewhere.example/pair/device',
      '/login?next=//elsewhere.example/x',
      'javascript:alert(1)',
      '/login?next=javascript:alert(1)',
      '/login'
    ]) {
      assert.equal(
        pairingUrl('http://10.0.0.2:8080', { ...INIT_520, verification_path_complete: given }),
        'http://10.0.0.2:8080/pair/device?user_code=WXYZ-1234',
        given
      )
    }
  })

  test('a path that already carries the prefix is not given it twice', () => {
    assert.equal(
      pairingUrl('http://h:8080/romm', {
        ...INIT_520,
        verification_path_complete: '/romm/pair/device?user_code=WXYZ-1234'
      }),
      'http://h:8080/romm/pair/device?user_code=WXYZ-1234'
    )
  })

  test('never a login page', () => {
    const url = pairingUrl('http://romm.lan:8080', {
      ...INIT_520,
      verification_path_complete: '/login?next=/pair/device?user_code=WXYZ-1234'
    })
    assert.doesNotMatch(url, /login/)
  })
})

describe('polling', () => {
  test("the first wait is RomM's interval, never under a second", () => {
    assert.deepEqual(firstStep(5), { kind: 'poll', intervalSeconds: 5 })
    assert.deepEqual(firstStep(0), { kind: 'poll', intervalSeconds: 1 })
    assert.deepEqual(firstStep(Number.NaN), { kind: 'poll', intervalSeconds: 1 })
  })

  test('pending keeps the interval', () => {
    assert.deepEqual(nextStep(5, 'pending'), { kind: 'poll', intervalSeconds: 5 })
  })

  test('slow_down adds its step for every later poll', () => {
    const once = nextStep(5, 'slow_down')
    assert.deepEqual(once, { kind: 'poll', intervalSeconds: 5 + SLOW_DOWN_SECONDS })
    assert.equal(SLOW_DOWN_SECONDS, 5)
    const twice = nextStep(5 + SLOW_DOWN_SECONDS, 'slow_down')
    assert.deepEqual(twice, { kind: 'poll', intervalSeconds: 5 + 2 * SLOW_DOWN_SECONDS })
    // A pending answer afterwards keeps the longer wait.
    assert.deepEqual(nextStep(5 + SLOW_DOWN_SECONDS, 'pending'), once)
  })

  test('a denial or an expired code stops polling, and approval ends it', () => {
    assert.deepEqual(nextStep(5, 'denied'), { kind: 'stopped', reason: 'denied' })
    assert.deepEqual(nextStep(5, 'expired'), { kind: 'stopped', reason: 'expired' })
    assert.deepEqual(nextStep(5, 'approved'), { kind: 'paired' })
  })
})
