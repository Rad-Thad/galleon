import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { RUN_CHECKS, SUMMARY_FILE, type Summary } from '../../src/main/selftest.ts'
import { ROLLBACK_CHECK, ROLLBACK_DIR } from '../../src/main/selftestrollback.ts'
import { EXIT_TIMEOUT_MS, REQUEST, runWithRequest } from './selftestrun.ts'

/**
 * `update.rollback` (M6-11) in the built app's self-test, as run.sh asks for
 * it: this build's image and the build tested before stand where the bridge
 * keeps them, outside the test home. The rehearsal must offer going back and
 * go back on copies, and leave both images as they were.
 */

const IMAGE = 'Galleon-x86_64.AppImage'
const BEFORE = 'c'.repeat(40)

const places: string[] = []
after(() => {
  for (const dir of places) rmSync(dir, { recursive: true, force: true })
})

function place(name: string, body: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-rollback-run-'))
  places.push(dir)
  const path = join(dir, name)
  writeFileSync(path, body, { mode: 0o755 })
  return path
}

const look = (path: string): string => {
  const { size, ctimeMs, mtimeMs, ino } = statSync(path)
  return `${size}:${ctimeMs}:${mtimeMs}:${ino}`
}

async function runCheck(previousBuild: Record<string, string> | null, appimage: string | null) {
  const { code, home, results } = await runWithRequest(
    { ...REQUEST, checks: [RUN_CHECKS.complete, ROLLBACK_CHECK], previousBuild },
    undefined,
    EXIT_TIMEOUT_MS,
    appimage ? { APPIMAGE: appimage } : {}
  )
  assert.equal(code, 0)
  const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
  const check = summary.checks.find((c) => c.id === ROLLBACK_CHECK)
  assert.ok(check, 'the check was reported')
  return { check, home }
}

test('a double crash offers going back, and going back restores the build before, on copies', async () => {
  const installed = place(IMAGE, 'this build '.repeat(4096))
  const before = place(IMAGE, 'the build before '.repeat(4096))
  const seen = [look(installed), look(before)]

  const { check, home } = await runCheck(
    { commit: BEFORE, image: before, builtAt: '2026-12-08T02:00:00.000Z' },
    installed
  )

  assert.deepEqual([check.result, check.reason], ['pass', null], JSON.stringify(check))
  assert.equal(check.metrics.previousCommit, BEFORE)
  assert.match(String(check.metrics.runningCommit), /^[0-9a-f]{40}$/)
  assert.equal(check.metrics.offered, 1)
  assert.equal(check.metrics.restored, 1)
  assert.equal(check.metrics.declined, 1)
  assert.deepEqual([look(installed), look(before)], seen, 'a real image changed')
  assert.equal(existsSync(join(home, ROLLBACK_DIR)), false, 'the rehearsal was left')
  // The app's own start log and declined build are not the rehearsal's.
  assert.equal(existsSync(join(home, 'config', 'declined-build.json')), false)
})

test('with no build tested before, the check is a skip', async () => {
  const { check } = await runCheck(null, place(IMAGE, 'this build'))
  assert.deepEqual([check.result, check.reason], ['skip', 'no-previous-build'])
})
