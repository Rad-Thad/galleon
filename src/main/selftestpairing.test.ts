import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import type { PairingStarted } from '@shared/pairing'
import type { CheckResult, Safety, SelfTestRequest } from './selftest.ts'
import {
  FAKE_PAIRING,
  PAIRING_SCREEN_CHECK,
  PAIRING_SHOT,
  pairingScreenScenario,
  type PairingLayout,
  type PairingScreenDeps
} from './selftestpairing.ts'

const dirs: string[] = []
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

const FITS: PairingLayout = {
  screen: { width: 1280, height: 960 },
  window: { width: 1280, height: 960 },
  inside: { code: true, qr: true, url: true },
  scrolls: false,
  code: FAKE_PAIRING.user_code
}

function fake(layout: PairingLayout | null, png: Buffer | null = Buffer.from('png')) {
  const resultsDir = mkdtempSync(join(tmpdir(), 'galleon-pairing-screen-'))
  dirs.push(resultsDir)
  const shown: (PairingStarted | null)[] = []
  const deps: PairingScreenDeps = {
    show: async (pairing) => {
      shown.push(pairing)
    },
    measure: async () => layout,
    capture: async () => png,
    resultsDir
  }
  return { deps, shown, resultsDir }
}

async function run(deps: PairingScreenDeps, signal = new AbortController().signal) {
  return (await pairingScreenScenario(deps)({
    request: {} as SelfTestRequest,
    safety: {} as Safety,
    signal
  })) as CheckResult
}

describe('pairing.screen', () => {
  test('passes when the made-up code, its QR and address fit the Nova screen, and is captured', async () => {
    const f = fake(FITS)
    const check = await run(f.deps)
    assert.equal(check.id, PAIRING_SCREEN_CHECK)
    assert.deepEqual([check.result, check.reason], ['pass', null])
    assert.deepEqual(check.evidence, [PAIRING_SHOT])
    assert.ok(existsSync(join(f.resultsDir, PAIRING_SHOT)))
    assert.equal(check.metrics.width, 1280)
    // Shown with the made-up pairing, and put away afterwards.
    assert.deepEqual(f.shown, [FAKE_PAIRING, null])
  })

  test('the made-up pairing names no real server', () => {
    assert.match(FAKE_PAIRING.baseUrl, /\.invalid$/)
  })

  test('each part not inside, a scrolling panel, a wrong code or no capture fails', async () => {
    const cases: [PairingLayout, Buffer | null, string][] = [
      [
        { ...FITS, inside: { code: true, qr: false, url: true } },
        Buffer.from('png'),
        'qr-not-inside'
      ],
      [
        { ...FITS, inside: { code: true, qr: true, url: false } },
        Buffer.from('png'),
        'url-not-inside'
      ],
      [{ ...FITS, scrolls: true }, Buffer.from('png'), 'scrolls'],
      [{ ...FITS, code: 'WXYZ-1234' }, Buffer.from('png'), 'wrong-code'],
      [FITS, null, 'not-captured']
    ]
    for (const [layout, png, reason] of cases) {
      const check = await run(fake(layout, png).deps)
      assert.deepEqual([check.result, check.reason], ['fail', reason])
    }
  })

  test('a screen that never showed fails, and is still put away', async () => {
    const f = fake(null)
    const check = await run(f.deps)
    assert.deepEqual([check.result, check.reason], ['fail', 'not-shown'])
    assert.deepEqual(f.shown, [FAKE_PAIRING, null])
  })

  test('on any other screen it is a skip, never a pass', async () => {
    const check = await run(fake({ ...FITS, screen: { width: 1920, height: 1080 } }).deps)
    assert.deepEqual([check.result, check.reason], ['skip', 'not-the-nova-screen'])
    assert.equal(check.metrics.width, 1920)
  })

  test('an aborted run shows nothing', async () => {
    const stop = new AbortController()
    stop.abort()
    const f = fake(FITS)
    const check = await run(f.deps, stop.signal)
    assert.deepEqual([check.result, check.reason], ['skip', 'aborted-by-user'])
    assert.deepEqual(f.shown, [])
  })
})
