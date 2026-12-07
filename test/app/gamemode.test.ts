import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { en } from '@shared/i18n/en.ts'
import type { App } from './driver.ts'
import { startScenario, type Scenario } from './harness.ts'

/**
 * M3-05: the quit dialog under Steam's Game Mode and outside it.
 *
 * Each case puts a `systemctl` and a `steamos-session-select` of its own in
 * front of PATH. They only write down that they ran, so a press that reached
 * one would show here as a file rather than as the machine going to sleep; no
 * case presses them, and each checks that neither ran.
 */
const scratches: string[] = []
const scenarios: Scenario[] = []
after(async () => {
  for (const scenario of scenarios) await scenario.stop()
  for (const dir of scratches) rmSync(dir, { recursive: true, force: true })
})

/** What a Game Mode launch carries on the devices (docs/DEVICE-FACTS.md). */
const GAME_MODE = {
  SteamGameId: '13497234567891234567',
  XDG_SESSION_DESKTOP: 'gamescope',
  GAMESCOPE_WAYLAND_DISPLAY: 'gamescope-0'
}

async function start(env: Record<string, string>): Promise<{ app: App; bin: string }> {
  const bin = mkdtempSync(join(tmpdir(), 'galleon-gamemode-bin-'))
  scratches.push(bin)
  for (const name of ['systemctl', 'steamos-session-select']) {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "$@" > "${join(bin, `${name}.ran`)}"\n`)
    chmodSync(join(bin, name), 0o755)
  }
  const scenario = await startScenario({
    env: { ...env, PATH: `${bin}:${process.env.PATH ?? ''}` }
  })
  scenarios.push(scenario)
  return { app: scenario.app, bin }
}

/** B from Home until the dialog asks; the first press may only climb into the menu. */
async function openQuitDialog(app: App): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    if (await app.read<boolean>(`!!document.querySelector('[data-action="quit"]')`)) break
    await app.press('Escape')
    await new Promise((done) => setTimeout(done, 200))
  }
  await app.waitFor(`document.querySelector('[data-action="quit"]')`, 'the quit dialog')
  // The offers come from the main process after the dialog opens.
  await app.waitFor(
    `document.querySelectorAll('[data-action^="power-"]').length > 0`,
    'the power row'
  )
}

async function offered(app: App): Promise<{ quit: string; power: string[] }> {
  return app.read(`({
    quit: document.querySelector('[data-action="quit"]').textContent.trim(),
    power: [...document.querySelectorAll('[data-action^="power-"]')].map((el) => el.dataset.action)
  })`)
}

function ran(bin: string): string[] {
  return ['systemctl', 'steamos-session-select'].filter((name) =>
    existsSync(join(bin, `${name}.ran`))
  )
}

describe('the quit dialog and Game Mode', () => {
  test('in Game Mode it offers Back to Steam and Switch to Desktop, and no power actions', async () => {
    const { app, bin } = await start(GAME_MODE)
    await openQuitDialog(app)

    assert.deepEqual(await offered(app), {
      quit: en['app.backToSteam'],
      power: ['power-desktop']
    })
    assert.deepEqual(ran(bin), [])
  })

  test('outside Game Mode it offers Quit and the machine’s own sleep, restart and off', async () => {
    // Steam started it, but in a desktop session: the machine is the player's.
    const { app, bin } = await start({
      SteamGameId: GAME_MODE.SteamGameId,
      XDG_SESSION_DESKTOP: 'KDE'
    })
    await openQuitDialog(app)

    assert.deepEqual(await offered(app), {
      quit: en['app.quitRomMix'],
      power: ['power-suspend', 'power-reboot', 'power-poweroff']
    })
    assert.deepEqual(ran(bin), [])
  })
})
