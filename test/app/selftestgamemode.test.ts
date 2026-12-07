import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { RUN_CHECKS, SUMMARY_FILE, type Summary } from '../../src/main/selftest.ts'
import { GAMEMODE_CHECK, GAMEMODE_SHOT } from '../../src/main/selftestgamemode.ts'
import { EXIT_TIMEOUT_MS, REQUEST, runWithRequest } from './selftestrun.ts'
import { startFakeRomm } from './server.ts'

/**
 * `gamemode.detect` (M3-05) in the built app's self-test. The session switch
 * on PATH is a stand-in that writes down that it ran, which the check must
 * never make it do.
 */
const bins: string[] = []
after(() => {
  for (const dir of bins) rmSync(dir, { recursive: true, force: true })
})

function sessionSwitch(): string {
  const bin = mkdtempSync(join(tmpdir(), 'galleon-selftest-gamemode-bin-'))
  bins.push(bin)
  writeFileSync(join(bin, 'steamos-session-select'), `#!/bin/sh\necho "$@" > "${bin}/ran"\n`)
  chmodSync(join(bin, 'steamos-session-select'), 0o755)
  return bin
}

async function runCheck(env: Record<string, string>) {
  const server = await startFakeRomm()
  try {
    const { code, results } = await runWithRequest(
      { ...REQUEST, checks: [RUN_CHECKS.complete, GAMEMODE_CHECK] },
      server,
      EXIT_TIMEOUT_MS,
      env
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    const check = summary.checks.find((c) => c.id === GAMEMODE_CHECK)
    assert.ok(check, 'the check was reported')
    return { check, results }
  } finally {
    await server.close()
  }
}

test('in Game Mode, gamemode.detect reads Back to Steam and Switch to Desktop and runs neither', async () => {
  const bin = sessionSwitch()
  const { check, results } = await runCheck({
    PATH: `${bin}:${process.env.PATH ?? ''}`,
    SteamGameId: '13497234567891234567',
    XDG_SESSION_DESKTOP: 'gamescope',
    GAMESCOPE_WAYLAND_DISPLAY: 'gamescope-0'
  })
  assert.deepEqual([check.result, check.reason], ['pass', null], JSON.stringify(check))
  assert.equal(check.metrics.offered, 'desktop')
  assert.equal(check.metrics.machineActions, 0)
  assert.deepEqual(check.evidence, [GAMEMODE_SHOT])
  const png = readFileSync(join(results, GAMEMODE_SHOT))
  assert.equal(png.subarray(1, 4).toString(), 'PNG')
  assert.equal(existsSync(join(bin, 'ran')), false, 'the session switch was run')
})

test('outside Game Mode, gamemode.detect is a skip, never a pass', async () => {
  const { check } = await runCheck({ SteamGameId: '13497234567891234567' })
  assert.deepEqual([check.result, check.reason], ['skip', 'not-game-mode'])
  assert.equal(check.metrics.steamId, 1)
  assert.equal(check.metrics.gamescopeDisplay, 0)
})
