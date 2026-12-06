import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, describe, test } from 'node:test'
import { en } from '@shared/i18n/en.ts'
import { START_ON_BOOT_MARK, sessionFile } from '../../src/main/startonboot.ts'
import type { App } from './driver.ts'
import { startScenario, type Scenario } from './harness.ts'

/**
 * M3-02: Settings → System → Start on boot, in the built app.
 *
 * Each case has a HOME of its own, since the session file the toggle writes
 * is the user's own (`sessionFile`), and `SteamGameId` set or not as Steam
 * would set it.
 */
const homes: string[] = []
const scenarios: Scenario[] = []
after(async () => {
  for (const scenario of scenarios) await scenario.stop()
  for (const home of homes) rmSync(home, { recursive: true, force: true })
})

async function start(steamGameId: string): Promise<{ app: App; home: string }> {
  const home = mkdtempSync(join(tmpdir(), 'galleon-startonboot-home-'))
  homes.push(home)
  const scenario = await startScenario({ env: { HOME: home, SteamGameId: steamGameId } })
  scenarios.push(scenario)
  return { app: scenario.app, home }
}

async function openSystemTab(app: App): Promise<void> {
  await app.goTo('settings')
  await app.waitFor(`document.querySelector('[data-tab="system"]')`, 'the settings tabs')
  await app.choose('[data-tab="system"]')
  // Drawn after the pre-flight check, which the toggle's section follows.
  await app.waitFor(`document.querySelector('[data-setting="perfOverlay"]')`, 'the System tab')
}

describe('Start on boot', () => {
  test('is not offered to a Galleon Steam did not start', async () => {
    const { app, home } = await start('')
    await openSystemTab(app)
    assert.equal(
      await app.read<boolean>(`!!document.querySelector('[data-setting="startOnBoot"]')`),
      false
    )
    assert.equal(
      await app.read<boolean>(`!!document.querySelector('[data-start-on-boot-recovery]')`),
      false
    )
    await assert.rejects(app.read(`await window.rommix.system.setStartOnBoot(true)`))
    assert.equal(existsSync(sessionFile(home)), false)
  })

  test("writes its one line beside the user's own, says the way back, and removes only its line", async () => {
    const { app, home } = await start('3141592653')
    const file = sessionFile(home)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, 'export STEAM_EXTRA=1\n')

    await openSystemTab(app)
    await app.waitFor(`document.querySelector('[data-setting="startOnBoot"]')`, 'the toggle')
    assert.equal(
      await app.read<string>(`document.querySelector('[data-start-on-boot-recovery]').textContent`),
      en['system.startOnBootRecovery']
    )

    await app.choose('[data-setting="startOnBoot"] [data-option="on"]')
    await app.waitFor(
      `(await window.rommix.system.startOnBoot()).on === true`,
      'the line to be written'
    )
    const written = readFileSync(file, 'utf8')
    assert.ok(written.includes('export STEAM_EXTRA=1'), written)
    assert.ok(written.includes('CLIENTCMD+=" steam://rungameid/3141592653"'), written)
    assert.ok(written.includes(START_ON_BOOT_MARK), written)

    await app.choose('[data-setting="startOnBoot"] [data-option="off"]')
    await app.waitFor(
      `(await window.rommix.system.startOnBoot()).on === false`,
      'the line to be removed'
    )
    assert.equal(readFileSync(file, 'utf8'), 'export STEAM_EXTRA=1\n')
  })
})
