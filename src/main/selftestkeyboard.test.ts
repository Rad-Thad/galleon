import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import type { CheckResult, Safety, SelfTestRequest } from './selftest.ts'
import {
  KEYBOARD_CHECK,
  TYPINGS,
  keyboardScenario,
  keyboardShot,
  type KeyboardDeps,
  type Typed,
  type Typing
} from './selftestkeyboard.ts'

const dirs: string[] = []
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

type Outcome = Typed & { png: Buffer | null }

const good = (typing: Typing): Outcome => ({
  text: typing.text,
  presses: 40,
  closed: true,
  ms: 2000,
  png: Buffer.from('png')
})

function fake(outcome: (typing: Typing) => Outcome = good) {
  const resultsDir = mkdtempSync(join(tmpdir(), 'galleon-keyboard-'))
  dirs.push(resultsDir)
  const shown: (string | null)[] = []
  const deps: KeyboardDeps = {
    show: async (typing) => {
      shown.push(typing ? typing.name : null)
    },
    type: async (typing) => outcome(typing),
    resultsDir
  }
  return { deps, shown, resultsDir }
}

async function run(deps: KeyboardDeps, signal = new AbortController().signal) {
  return (await keyboardScenario(deps)({
    request: {} as SelfTestRequest,
    safety: {} as Safety,
    signal
  })) as CheckResult
}

describe('keyboard.osk', () => {
  test('passes when a search and an address are typed exactly, closed with Start and captured', async () => {
    const f = fake()
    const check = await run(f.deps)
    assert.equal(check.id, KEYBOARD_CHECK)
    assert.deepEqual([check.result, check.reason], ['pass', null])
    assert.deepEqual(f.shown, ['search', null, 'address', null])
    assert.deepEqual(check.evidence, [keyboardShot('search'), keyboardShot('address')])
    for (const shot of check.evidence) assert.ok(existsSync(join(f.resultsDir, shot)))
    assert.equal(check.metrics['search.typed'], 1)
    assert.equal(check.metrics['address.typed'], 1)
    assert.equal(check.metrics['address.presses'], 40)
  })

  test('what is typed is fixed, and nothing of the owner’s', () => {
    assert.deepEqual(
      TYPINGS.map((typing) => typing.layout),
      ['text', 'url']
    )
    assert.ok(TYPINGS[1].text.includes('.invalid'))
  })

  test('a typing that came out wrong fails, naming which', async () => {
    const f = fake((typing) =>
      typing.name === 'address'
        ? { ...good(typing), text: 'https://romm.invalid:808' }
        : good(typing)
    )
    const check = await run(f.deps)
    assert.deepEqual([check.result, check.reason], ['fail', 'address-mistyped'])
    assert.equal(check.metrics['address.typed'], 0)
  })

  test('a keyboard that never drew, one Start did not close and one not captured each fail', async () => {
    const f = fake((typing) =>
      typing.name === 'search'
        ? { text: null, presses: 0, closed: false, ms: 0, png: null }
        : { ...good(typing), closed: false, png: null }
    )
    const check = await run(f.deps)
    assert.deepEqual(
      [check.result, check.reason],
      ['fail', 'search-not-shown,address-not-closed,address-not-captured']
    )
    // Put away whatever happened.
    assert.deepEqual(f.shown, ['search', null, 'address', null])
  })

  test('a keyboard left up by a typing that threw is still put away', async () => {
    const f = fake()
    f.deps.type = async () => {
      throw new Error('page gone')
    }
    await assert.rejects(run(f.deps))
    assert.deepEqual(f.shown, ['search', null])
  })

  test('an abort during a typing ends the check there, with the keyboard put away', async () => {
    const controller = new AbortController()
    const f = fake()
    let seen: AbortSignal | null = null
    f.deps.type = async (typing, _waitMs, signal) => {
      seen = signal
      controller.abort()
      // The page answers the stop with whatever it had typed so far.
      return { text: typing.text.slice(0, 3), presses: 5, closed: false, ms: 100, png: null }
    }
    const check = await run(f.deps, controller.signal)
    assert.equal(seen, controller.signal, 'the typing is handed the run’s signal')
    assert.deepEqual([check.result, check.reason], ['skip', 'aborted-by-user'])
    assert.deepEqual(f.shown, ['search', null])
  })

  test('an abort skips, and stops before the next typing', async () => {
    const controller = new AbortController()
    const f = fake((typing) => {
      controller.abort()
      return good(typing)
    })
    const check = await run(f.deps, controller.signal)
    assert.deepEqual([check.result, check.reason], ['skip', 'aborted-by-user'])
    assert.deepEqual(f.shown, ['search', null])
  })
})
