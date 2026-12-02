import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { SESSION_LIMIT_MINUTES, planErrors, readyItems, render, type Plan } from './acceptance.mjs'

/**
 * The owner gives the project one session of limited length (ADR 0003, ADR 0010).
 * A script that runs long, names a step nobody can follow, or leaves out a
 * ready feature wastes the only time there is, so the generator refuses the
 * first two and the repository's own script is held to its output.
 */

const root = fileURLToPath(new URL('../../', import.meta.url))
const readJson = (path: string): unknown => JSON.parse(readFileSync(root + path, 'utf8'))

function feature(id: string, acceptance: string[], passes = false): Record<string, unknown> {
  return { id, title: `Title ${id}`, acceptance, passes }
}

const FEATURES = [
  feature('M3-01', ['Unit tests.', 'Acceptance session: open Quick Access and quit.']),
  feature('M3-02', ['Acceptance session: reboot twice.']),
  feature('M3-04', ['Acceptance session (informational): sleep mid-download.']),
  feature('M8-07', ['Acceptance session: the whole script.']),
  feature('M0-01', ['CI is green.'], true)
]

function plan(overrides: Partial<Plan> = {}): Plan {
  return {
    places: [
      { id: 'mac', title: 'At the Mac' },
      { id: 'nova', title: 'The Nova' },
      { id: 'android', title: 'Android' }
    ],
    before: [{ title: 'Back up', place: 'mac', minutes: 10, text: 'Copy the saves.' }],
    after: [{ title: 'Record', place: 'mac', minutes: 5, text: 'Write results.json.' }],
    wholeSession: 'M8-07',
    items: [
      {
        feature: 'M3-01',
        place: 'nova',
        minutes: 6,
        passWhen: 'Quit returns to Galleon.',
        steps: ['Press the ... button.', 'Choose Quit game.']
      },
      { feature: 'M3-02', place: 'nova', minutes: 8, passWhen: 'Galleon opens by itself.' },
      {
        feature: 'M3-04',
        place: 'android',
        minutes: 3,
        informational: true,
        steps: ['Press power during a download.']
      }
    ],
    ...overrides
  }
}

describe('the acceptance plan', () => {
  test('a plan that covers every session line and fits the session has no errors', () => {
    assert.deepEqual(planErrors(plan(), FEATURES), [])
  })

  test('a plan over the session limit is refused, counting items not ready yet', () => {
    const long = plan()
    long.items[1].minutes = SESSION_LIMIT_MINUTES
    assert.deepEqual(planErrors(long, FEATURES), [
      `the plan totals ${SESSION_LIMIT_MINUTES + 24} minutes, over the ${SESSION_LIMIT_MINUTES}-minute session`
    ])
  })

  test('a feature with a session line and no item is named', () => {
    const missing = plan({ items: plan().items.slice(0, 2) })
    assert.deepEqual(planErrors(missing, FEATURES), [
      'M3-04: has an acceptance-session line but no item in the plan'
    ])
  })

  test('items that name no feature, the wrong kind of line, a twin or a bad place are named', () => {
    const bad = plan()
    bad.items.push(
      { feature: 'M9-99', place: 'nova', minutes: 1, passWhen: 'x' },
      { feature: 'M3-01', place: 'nova', minutes: 1, passWhen: 'x' },
      { feature: 'M0-01', place: 'moon', minutes: 0, informational: true }
    )
    bad.items[1] = { ...bad.items[1], passWhen: undefined }
    assert.deepEqual(planErrors(bad, FEATURES), [
      'M0-01: unknown place "moon"',
      'M0-01: minutes must be a positive whole number',
      'M3-02: no passWhen',
      'M9-99: no such feature',
      'M3-01: planned twice',
      'M0-01: has no "Acceptance session (informational):" line'
    ])
  })

  test('an item done during a longer one adds nothing to the total', () => {
    const overlapping = plan()
    overlapping.items[0].minutes = SESSION_LIMIT_MINUTES - 24
    overlapping.items[2] = { ...overlapping.items[2], during: 'M3-01' }
    assert.deepEqual(planErrors(overlapping, FEATURES), [])

    overlapping.items[2] = { ...overlapping.items[2], during: undefined }
    assert.deepEqual(planErrors(overlapping, FEATURES), [
      `the plan totals ${SESSION_LIMIT_MINUTES + 2} minutes, over the ${SESSION_LIMIT_MINUTES}-minute session`
    ])
  })

  test('items done during one must fit inside it, and it must be an earlier item of its own', () => {
    const tooMuch = plan()
    tooMuch.items[1] = { ...tooMuch.items[1], during: 'M3-01' }
    assert.deepEqual(planErrors(tooMuch, FEATURES), [
      'M3-01: the items done during it take 8 minutes, longer than its 6'
    ])

    const later = plan()
    later.items[0] = { ...later.items[0], during: 'M3-02' }
    later.items[2] = { ...later.items[2], during: 'M9-99' }
    assert.deepEqual(planErrors(later, FEATURES), [
      'M3-01: during "M3-02", which is no earlier item of its own',
      'M3-04: during "M9-99", which is no earlier item of its own'
    ])
  })
})

describe('what the script holds', () => {
  test('an acceptance item joins once PROGRESS.md marks it ready, and the whole session never does', () => {
    assert.deepEqual(readyItems(plan(), FEATURES, 'nothing yet'), [])
    const items = readyItems(
      plan(),
      FEATURES,
      '- READY-FOR-ACCEPTANCE M3-01\n- READY-FOR-ACCEPTANCE M8-07'
    )
    assert.deepEqual(
      items.map((item) => [item.feature, item.title, item.line]),
      [['M3-01', 'Title M3-01', 'open Quick Access and quit.']]
    )
  })

  test('an informational line joins once its code is merged, by either READY marker or a pass', () => {
    const viaDevice = readyItems(plan(), FEATURES, 'READY-FOR-DEVICE M3-04')
    assert.deepEqual(
      viaDevice.map((item) => [item.feature, item.line]),
      [['M3-04', 'sleep mid-download.']]
    )
    const passed = FEATURES.map((f) => (f.id === 'M3-04' ? { ...f, passes: true } : f))
    assert.equal(readyItems(plan(), passed, '').length, 1)
  })

  test('a ready item without steps stops the generator', () => {
    assert.throws(
      () => readyItems(plan(), FEATURES, 'READY-FOR-ACCEPTANCE M3-02'),
      /M3-02 is ready but docs\/acceptance-plan.json gives it no steps/
    )
  })
})

describe('the script', () => {
  const progress = 'READY-FOR-ACCEPTANCE M3-01\nREADY-FOR-DEVICE M3-04'
  const text = render(plan(), readyItems(plan(), FEATURES, progress), '1.0.0')

  test('each item names the build, its steps, what a pass looks like and the feature it decides', () => {
    assert.match(text, /^Build: \*\*Galleon 1\.0\.0\*\*/m)
    assert.match(
      text,
      /### M3-01: Title M3-01 \(about 6 min\)\n\nOn Galleon 1\.0\.0; decides M3-01\.\n\n1\. Press the \.\.\. button\.\n2\. Choose Quit game\.\n\nIt passes when: Quit returns to Galleon\./
    )
    assert.match(
      text,
      /On Galleon 1\.0\.0; informational, decides nothing\.\n\n1\. Press power during a download\.\n\nWhat to notice: sleep mid-download\./
    )
  })

  test('items are grouped by place with a time per group, the backup first and the results last', () => {
    const order = [
      '### Back up',
      '## The Nova (about 6 min)',
      '## Android (about 3 min)',
      '### Record',
      '## Results'
    ].map((heading) => text.indexOf(heading))
    assert.ok(order.every((at) => at >= 0))
    assert.deepEqual(
      order,
      [...order].sort((a, b) => a - b)
    )
    assert.match(text, /About 24 minutes in all/)
    assert.doesNotMatch(text, /## At the Mac/)
  })

  test('the results table has a row per item for the local session to fill in', () => {
    assert.match(
      text,
      /\| Feature \| Item \| Result \| Notes \|\n.*\n\| M3-01 \| Title M3-01 \|  \|  \|\n\| M3-04 \| Title M3-04 \(informational\) \|  \|  \|\n$/
    )
  })

  test('the same inputs write the same script', () => {
    assert.equal(render(plan(), readyItems(plan(), FEATURES, progress), '1.0.0'), text)
  })

  test('an item done during one in the script says so and adds nothing to the time', () => {
    const overlapping = plan()
    overlapping.items[0].minutes = 10
    overlapping.items[2] = { ...overlapping.items[2], during: 'M3-01' }
    const both = render(overlapping, readyItems(overlapping, FEATURES, progress), '1.0.0')
    assert.match(both, /About 25 minutes in all/)
    assert.match(
      both,
      /On Galleon 1\.0\.0; informational, decides nothing\. Done while M3-01 runs\./
    )

    const alone = readyItems(overlapping, FEATURES, 'READY-FOR-DEVICE M3-04')
    assert.match(render(overlapping, alone, '1.0.0'), /About 18 minutes in all/)
  })

  test('with nothing ready it says so', () => {
    assert.match(render(plan(), [], '1.0.0'), /No feature is ready for the session yet/)
  })
})

describe("the repository's own script", () => {
  test('the session is two and a half hours, as ADR 0010 raised it for two devices', () => {
    assert.equal(SESSION_LIMIT_MINUTES, 150)
  })

  test('docs/acceptance-plan.json covers the feature list and fits the session', () => {
    assert.deepEqual(
      planErrors(
        readJson('docs/acceptance-plan.json') as Plan,
        readJson('docs/features.json') as Record<string, unknown>[]
      ),
      []
    )
  })

  test('docs/ACCEPTANCE.md is what the generator writes now', () => {
    const run = spawnSync(process.execPath, [root + 'scripts/agent/acceptance.mjs', '--check'], {
      encoding: 'utf8'
    })
    assert.equal(run.status, 0, run.stderr)
  })
})
