import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, describe, test } from 'node:test'
import { startApp, type App } from './driver.ts'
import { startFakeRomm } from './server.ts'
import { ARMADA_ROOT_VARIABLE } from '../../src/main/armadaroot.ts'

/**
 * M1-16's power profile hint at a normal launch, and M9-02's fixture root,
 * which only a self-test honours (`armadaRoot`): a normal launch handed a
 * Nova's files on Balanced reads the machine it runs on, which is not
 * armadaOS, so no hint is due. The hint on the Nova's files is the self-test's
 * `power.hint` (`selftest.test.ts`), and when it is due is `askPowerHint`'s.
 */

const FIXTURES = join(import.meta.dirname, '..', '..', 'src', 'main', 'fixtures', 'armada')
const POLICY = 'sys/devices/system/cpu/cpufreq/policy7'
const roots: string[] = []
const stops: (() => Promise<void>)[] = []

after(async () => {
  for (const stop of stops) await stop()
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

function write(root: string, path: string, body: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), body)
}

/** A Nova's power files on one profile. */
function nova(profile: 'balanced' | 'performance'): string {
  const root = mkdtempSync(join(tmpdir(), 'galleon-power-root-'))
  roots.push(root)
  mkdirSync(join(root, 'usr/share/armada'), { recursive: true })
  cpSync(join(FIXTURES, 'power-profiles.conf'), join(root, 'usr/share/armada/power-profiles.conf'))
  setProfile(root, profile)
  return root
}

function setProfile(root: string, profile: 'balanced' | 'performance'): void {
  const balanced = profile === 'balanced'
  write(root, `${POLICY}/scaling_governor`, balanced ? 'conservative\n' : 'performance\n')
  write(root, `${POLICY}/scaling_cur_freq`, balanced ? '595200\n' : '2956800\n')
  write(root, `${POLICY}/scaling_max_freq`, balanced ? '2092800\n' : '2956800\n')
}

/**
 * Not `startScenario`: it waits for Home to take the focus, and on Balanced
 * the hint has it. Kept for `after` before anything is waited on, so a wait
 * that fails still shuts the app down.
 */
async function start(root: string | null): Promise<{ app: App }> {
  const server = await startFakeRomm()
  stops.push(() => server.close().catch(() => undefined))
  const app = await startApp({
    baseUrl: server.baseUrl,
    token: server.token,
    ...(root ? { env: { [ARMADA_ROOT_VARIABLE]: root } } : {})
  })
  stops.push(() => app.stop())
  await app.waitFor(`document.querySelector('[data-screen="home"]')`, 'the home screen')
  return { app }
}

const HINT = `document.querySelector('[data-power-hint]')`

describe('the power profile hint at a normal launch', () => {
  test("ignores the fixture root, which only a self-test honours: no hint on a Nova's Balanced", async () => {
    const root = nova('balanced')
    const { app } = await start(root)
    await app.waitFor(`document.querySelector('[data-screen]')`, 'a screen')
    assert.deepEqual(await app.read(`await window.rommix.system.powerHint()`), {
      show: false,
      profile: 'unknown'
    })
    // Asked again as a return to the front asks, on the Nova's files still.
    setProfile(root, 'performance')
    setProfile(root, 'balanced')
    await app.read(`window.dispatchEvent(new Event('focus')), true`)
    assert.equal(await app.read<boolean>(`!!${HINT}`), false)
    const settings = JSON.parse(readFileSync(join(app.home, 'config', 'settings.json'), 'utf8'))
    assert.equal(settings.settings.powerProfileSeen ?? '', '')
  })

  test('never outside Armada', async () => {
    const { app } = await start(null)
    await app.waitFor(`document.querySelector('[data-screen]')`, 'a screen')
    assert.deepEqual(await app.read(`await window.rommix.system.powerHint()`), {
      show: false,
      profile: 'unknown'
    })
    assert.equal(await app.read<boolean>(`!!${HINT}`), false)
  })
})
