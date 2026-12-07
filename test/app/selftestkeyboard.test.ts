import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { RUN_CHECKS, SUMMARY_FILE, type Summary } from '../../src/main/selftest.ts'
import { KEYBOARD_CHECK, TYPINGS, keyboardShot } from '../../src/main/selftestkeyboard.ts'
import { REQUEST, runWithRequest } from './selftestrun.ts'
import { startFakeRomm } from './server.ts'

/**
 * `keyboard.osk` (M3-06) in the built app's self-test: the scripted pad types
 * a search and an address on the in-app keyboard, and the server is asked
 * nothing for it.
 */
test('keyboard.osk types a search and an address with the pad, and captures both', async () => {
  const server = await startFakeRomm()
  try {
    const { code, results } = await runWithRequest(
      { ...REQUEST, checks: [RUN_CHECKS.complete, KEYBOARD_CHECK] },
      server
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    const check = summary.checks.find((c) => c.id === KEYBOARD_CHECK)
    assert.ok(check, 'the check was reported')
    assert.deepEqual([check.result, check.reason], ['pass', null], JSON.stringify(check))
    for (const typing of TYPINGS) {
      assert.equal(check.metrics[`${typing.name}.typed`], 1)
      assert.equal(check.metrics[`${typing.name}.closed`], 1)
      assert.ok(Number(check.metrics[`${typing.name}.presses`]) > typing.text.length)
      const png = readFileSync(join(results, keyboardShot(typing.name)))
      assert.equal(png.subarray(1, 4).toString(), 'PNG')
    }
    assert.deepEqual(
      check.evidence,
      TYPINGS.map((typing) => keyboardShot(typing.name))
    )
    // Typed into a value of its own: no search reached the server.
    assert.ok(
      !server.asked.some((one) => one.path.includes('search_term=')),
      'a search went to the server'
    )
  } finally {
    await server.close()
  }
})
