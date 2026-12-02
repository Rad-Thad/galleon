import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { after, describe, test } from 'node:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  acceptanceTitle,
  analyse,
  deviceOf,
  LEGACY_DEVICE,
  ingestedReports,
  ingestedRuns,
  issuesToOpen,
  passedOn,
  progressLines,
  readBranch,
  regressionTitle,
  render,
  reportsIn,
  runOf,
  reportTitle,
  setPasses,
  statusPath,
  statusesOf,
  type IndexEntry,
  type Summary
} from './device-results.mjs'

/**
 * The only way a device feature's `passes` flips (CLAUDE.md, "Device
 * results"), so each rule of docs/TESTING.md's "How a device feature passes"
 * is held here: against plain data first, then against real branches in a
 * scratch repository, the way a session runs it.
 */

const here = dirname(fileURLToPath(import.meta.url))
const script = join(here, 'device-results.mjs')

const SHA = (n: number) => n.toString(16).padStart(40, 'a')
const SAFE = [
  { id: 'safety.owner-state', result: 'pass' },
  { id: 'safety.server-readonly', result: 'pass' }
]

const features = [
  {
    id: 'M9-01',
    verification: 'device',
    acceptance: [
      'Device check `x.one`: does one thing.',
      'Device check `x.two` and device check `x.three`: more.'
    ],
    passes: false
  },
  {
    id: 'M9-02',
    verification: 'device',
    acceptance: ['Device check `y.one`: it works.'],
    passes: true
  },
  {
    id: 'M9-03',
    verification: 'ci',
    acceptance: ['Device check `x.one` is mentioned, gating nothing.'],
    passes: false
  },
  {
    id: 'M9-04',
    verification: 'acceptance',
    acceptance: ['Acceptance session: play it.'],
    passes: false
  },
  {
    id: 'M9-05',
    verification: 'acceptance',
    acceptance: ['Acceptance session: feel it.'],
    passes: true
  }
]

/** An acceptance session's results.json, in docs/TESTING.md's shape. */
function session(items: { feature: string; result: string; system?: string; notes?: string }[]) {
  return { schema: 1, date: '2026-12-01', build: { version: '1.0.0', sha: SHA(9) }, items }
}

function summary(
  status: string,
  checks: { id: string; result: string; reason?: string }[]
): Summary {
  return { status, checks }
}

/** Runs given oldest first, as `{sha number: summary}`; the index lists them newest first. */
function input(runs: [number, Summary | null][], extra: Record<string, unknown> = {}) {
  const index: IndexEntry[] = runs
    .map(([n, s], i) => ({
      sha: SHA(n),
      status: s?.status ?? 'error',
      finishedAt: `2026-10-0${i + 1}T10:00:00Z`
    }))
    .toReversed()
  return {
    features,
    index,
    summaries: new Map(runs.map(([n, s]) => [SHA(n), s])),
    progress: '',
    now: '2026-10-09T12:00:00Z',
    readyIsAncestor: () => true,
    ...extra
  }
}

const allPass = [
  ...SAFE,
  { id: 'x.one', result: 'pass' },
  { id: 'x.two', result: 'pass' },
  { id: 'x.three', result: 'pass' },
  { id: 'y.one', result: 'pass' }
]

describe('device-results: the rules', () => {
  test('a feature flips when every check it names and both safety checks pass', () => {
    const a = analyse(input([[1, summary('complete', allPass)]]))
    assert.deepEqual(a.flips, [{ id: 'M9-01', sha: SHA(1), run: SHA(1) }])
    assert.deepEqual(a.changes, [{ id: 'M9-01', passes: true }])
    assert.deepEqual(progressLines(a), [
      `DEVICE-RESULTS ${SHA(1)} complete`,
      `PASSES M9-01 device:${SHA(1)}`
    ])
  })

  test('a flip needs the READY-FOR-DEVICE commit to be an ancestor of the tested sha', () => {
    const asked: string[] = []
    const a = analyse(
      input([[1, summary('complete', allPass)]], {
        readyIsAncestor: (id: string, sha: string) => {
          asked.push(`${id}@${sha}`)
          return false
        }
      })
    )
    assert.deepEqual(a.flips, [])
    assert.deepEqual(a.changes, [])
    assert.deepEqual(asked, [`M9-01@${SHA(1)}`])
  })

  test('one check missing, skipped or failing, or a safety check absent, flips nothing', () => {
    const without = (id: string) => allPass.filter((c) => c.id !== id)
    for (const checks of [
      without('x.three'),
      [...without('x.two'), { id: 'x.two', result: 'skip', reason: 'missing-bios' }],
      without('safety.server-readonly')
    ])
      assert.deepEqual(analyse(input([[1, summary('partial', checks)]])).flips, [])
  })

  test('report.bundle counts only when the sanitiser published its bundle whole', () => {
    const reported = (passes: boolean) => [
      ...features,
      {
        id: 'M9-06',
        verification: 'device',
        acceptance: ['Device check `report.bundle`: published whole.'],
        passes
      }
    ]
    const bundled = summary('complete', [...allPass, { id: 'report.bundle', result: 'pass' }])
    const kept = (sanitizer: unknown, passes = false) =>
      analyse(
        input([[1, bundled]], {
          features: reported(passes),
          bridges: new Map([[SHA(1), sanitizer === undefined ? null : { sanitizer }]])
        })
      )
    const flipped = (a: ReturnType<typeof analyse>) => a.flips.map((f) => f.id)

    assert.deepEqual(
      flipped(kept({ withheld: ['app/selftest.log'], dropped: ['logs/run.sh.log.gz'] })),
      ['M9-01', 'M9-06']
    )
    assert.deepEqual(flipped(kept({ withheld: ['app/report.bundle/logs/app.log'], dropped: [] })), [
      'M9-01'
    ])
    assert.deepEqual(flipped(kept({ withheld: [], dropped: ['app/report.bundle/power.bin'] })), [
      'M9-01'
    ])
    assert.deepEqual(
      flipped(kept(undefined)),
      ['M9-01'],
      'no bridge.json: nothing says it was whole'
    )
    assert.deepEqual(flipped(kept({ withheld: [] })), ['M9-01'], 'half a sanitiser report')

    const reverted = kept({ withheld: ['app/report.bundle/logs/app.log'], dropped: [] }, true)
    assert.deepEqual(reverted.reverts, [
      {
        id: 'M9-06',
        sha: SHA(1),
        run: SHA(1),
        device: 'nova',
        checks: [{ id: 'report.bundle', result: 'fail', reason: 'sanitiser:logs/app.log' }]
      }
    ])
    assert.deepEqual(
      kept(undefined, true).reverts,
      [],
      'an unconfirmed pass is a skip, which reverts nothing'
    )
  })

  test('a safety failure blocks every flip from that run and is reported first', () => {
    const checks = [
      ...allPass.filter((c) => c.id !== 'safety.owner-state'),
      { id: 'safety.owner-state', result: 'pass' },
      { id: 'safety.audio-muted', result: 'fail', reason: 'volume changed' }
    ]
    const a = analyse(input([[1, summary('complete', checks)]]))
    assert.deepEqual(a.flips, [])
    assert.deepEqual(a.safety, [
      {
        sha: SHA(1),
        run: SHA(1),
        id: 'safety.audio-muted',
        result: 'fail',
        reason: 'volume changed',
        device: 'nova'
      }
    ])
    const text = render(a)
    assert.match(text, /SAFETY FAILURES/)
    assert.ok(text.indexOf('safety.audio-muted') < text.indexOf('Newly failing'))
    assert.deepEqual(
      issuesToOpen(a, []).map((i) => [i.title, i.labels]),
      [[regressionTitle('safety.audio-muted'), ['regression', 'save-sync']]]
    )
  })

  test('a withheld, error, skipped or aborted summary flips nothing and reverts nothing', () => {
    for (const status of ['withheld', 'error', 'skipped', 'aborted-by-user']) {
      const failing = [...allPass.filter((c) => c.id !== 'y.one'), { id: 'y.one', result: 'fail' }]
      const a = analyse(input([[1, summary(status, failing)]]))
      assert.deepEqual([a.flips, a.reverts, a.changes, a.regressions], [[], [], [], []], status)
      assert.deepEqual(progressLines(a), [`DEVICE-RESULTS ${SHA(1)} ${status}`])
    }
    assert.deepEqual(analyse(input([[1, null]])).flips, [])
  })

  test('a later failure reverts the flip and opens exactly one regression issue', () => {
    const failing = (reason: string) => [
      ...allPass.filter((c) => c.id !== 'x.two'),
      { id: 'x.two', result: 'fail', reason }
    ]
    const a = analyse(
      input([
        [1, summary('complete', allPass)],
        [2, summary('complete', failing('first'))],
        [3, summary('partial', failing('second'))]
      ])
    )
    assert.deepEqual(a.flips, [{ id: 'M9-01', sha: SHA(1), run: SHA(1) }])
    assert.deepEqual(
      a.reverts.map((r) => [r.id, r.sha]),
      [['M9-01', SHA(2)]]
    )
    assert.deepEqual(a.changes, [], 'it ends where it started')
    assert.deepEqual(
      progressLines(a).filter((l) => l.startsWith('PASSES')),
      []
    )
    assert.deepEqual(
      a.regressions.map((r) => [r.id, r.sha, r.features]),
      [['x.two', SHA(2), ['M9-01']]]
    )
    const issues = issuesToOpen(a, [])
    assert.equal(issues.length, 1)
    assert.equal(issues[0].title, regressionTitle('M9-01'))
    assert.match(issues[0].body, /`x\.two`: fail \(first\)/)
    assert.deepEqual(issuesToOpen(a, [regressionTitle('M9-01')]), [], 'not again while one is open')
  })

  test('a passed feature failing on a newer build goes back to false', () => {
    const failing = [...allPass.filter((c) => c.id !== 'y.one'), { id: 'y.one', result: 'error' }]
    const a = analyse(input([[1, summary('complete', failing)]]))
    assert.deepEqual(a.changes, [
      { id: 'M9-01', passes: true },
      { id: 'M9-02', passes: false }
    ])
    assert.deepEqual(
      issuesToOpen(a, []).map((i) => i.title),
      [regressionTitle('M9-02')]
    )
  })

  test('only results PROGRESS.md has not recorded are new; they are compared with the run before', () => {
    const progress = `- DEVICE-RESULTS ${SHA(1)} complete\n`
    assert.deepEqual([...ingestedRuns(progress)], [SHA(1)])
    const before = [...SAFE, { id: 'x.one', result: 'pass' }, { id: 'x.two', result: 'fail' }]
    const now = [...SAFE, { id: 'x.one', result: 'fail' }, { id: 'x.two', result: 'pass' }]
    const a = analyse(
      input(
        [
          [1, summary('complete', before)],
          [2, summary('withheld', [])],
          [3, summary('complete', now)]
        ],
        { progress }
      )
    )
    assert.deepEqual(
      a.fresh.map((r) => r.sha),
      [SHA(2), SHA(3)]
    )
    assert.deepEqual(
      a.regressions.map((r) => [r.id, r.features]),
      [['x.one', ['M9-01', 'M9-03']]]
    )
    assert.deepEqual(
      a.newPasses.map((p) => p.id),
      ['x.two']
    )
  })

  test('a run is compared only with earlier runs of the same device', () => {
    const passing = [...SAFE, { id: 'x.one', result: 'pass' }]
    const failing = [...SAFE, { id: 'x.one', result: 'fail' }]
    const on = (profile: string) => ({ device: { profile, machine: 'x86_64' } })
    // Oldest first: a legacy run (no device: the Nova), a Nova run, the Deck's
    // first run, then a Nova run and a Deck run that both fail.
    const a = analyse(
      input(
        [
          [1, summary('complete', passing)],
          [2, summary('complete', passing)],
          [3, summary('complete', failing)],
          [4, summary('complete', failing)],
          [5, summary('partial', failing)]
        ],
        {
          bridges: new Map([
            [SHA(2), on('nova')],
            [SHA(3), on('deck')],
            [SHA(4), on('nova')],
            [SHA(5), on('deck')]
          ])
        }
      )
    )
    assert.deepEqual(
      a.fresh.map((r) => [r.sha, r.device]),
      [
        [SHA(1), 'nova'],
        [SHA(2), 'nova'],
        [SHA(3), 'deck'],
        [SHA(4), 'nova'],
        [SHA(5), 'deck']
      ]
    )
    // The Deck's first failure is a baseline, and its second has nothing
    // passing before it on the Deck; the Nova's is a regression of the Nova's.
    assert.deepEqual(
      a.regressions.map((r) => [r.id, r.sha, r.device]),
      [['x.one', SHA(4), 'nova']]
    )
    const text = render(a)
    assert.match(text, new RegExp(`${SHA(3).slice(0, 7)} complete on deck`))
    assert.match(text, new RegExp(`${SHA(1).slice(0, 7)} complete on nova`))
    assert.match(text, /x\.one fail on aaaaaaa \(nova\)/)
  })

  test('a Deck run that passed before and fails now is a regression of the Deck', () => {
    const passing = [...SAFE, { id: 'x.one', result: 'pass' }]
    const failing = [...SAFE, { id: 'x.one', result: 'fail' }]
    const deck = { device: { profile: 'deck' } }
    const a = analyse(
      input(
        [
          [1, summary('complete', passing)],
          [2, summary('complete', passing)],
          [3, summary('complete', failing)]
        ],
        {
          bridges: new Map([
            [SHA(1), deck],
            [SHA(3), deck]
          ])
        }
      )
    )
    assert.deepEqual(
      a.regressions.map((r) => [r.sha, r.device]),
      [[SHA(3), 'deck']],
      'compared with the Deck pass, past the Nova run in between'
    )
    const index = input([]).index
    const b = analyse({
      ...input([]),
      index: [
        { sha: SHA(3), status: 'complete', finishedAt: '2026-10-03T10:00:00Z', ...deck },
        { sha: SHA(2), status: 'complete', finishedAt: '2026-10-02T10:00:00Z' },
        { sha: SHA(1), status: 'complete', finishedAt: '2026-10-01T10:00:00Z', ...deck },
        ...index
      ],
      // A Deck run's results are published under its own key.
      summaries: new Map([
        [`${SHA(1)}@deck`, summary('complete', passing)],
        [SHA(2), summary('complete', failing)],
        [`${SHA(3)}@deck`, { ...summary('complete', failing) }]
      ])
    })
    assert.deepEqual(
      b.regressions.map((r) => [r.sha, r.device]),
      [[SHA(3), 'deck']],
      'the index entry names the device when bridge.json is gone'
    )
  })

  test('a run is known by its commit and its device, so each device keeps its own', () => {
    const deck = { device: { profile: 'deck', machine: 'x86_64' } }
    const nova = { device: { profile: 'nova', machine: 'aarch64' } }
    assert.equal(runOf({ sha: SHA(1) }), SHA(1))
    assert.equal(runOf({ sha: SHA(1), ...nova }), SHA(1))
    assert.equal(runOf({ sha: SHA(1), ...deck }), `${SHA(1)}@deck`)
    assert.equal(
      runOf({ sha: SHA(1), path: `results/${SHA(1)}@deck/summary.json` }),
      `${SHA(1)}@deck`
    )
    assert.equal(
      runOf({ sha: SHA(1), ...deck, path: `results/${SHA(2)}@deck/summary.json` }),
      `${SHA(1)}@deck`,
      'a path naming another commit is not taken'
    )
    assert.deepEqual(
      [
        ...ingestedRuns(
          `- DEVICE-RESULTS ${SHA(1)}@deck complete\n- DEVICE-RESULTS ${SHA(2)} partial`
        )
      ],
      [`${SHA(1)}@deck`, SHA(2)]
    )

    // The Deck tested the nightly and a session ingested it; the Nova then
    // tests the same nightly at acceptance.
    const checks = [...SAFE, { id: 'storage.sdcard', result: 'pass' }]
    const sdcard = {
      id: 'M1-10',
      verification: 'device',
      acceptance: ['Device check `storage.sdcard`: the card.'],
      passes: false
    }
    const a = analyse({
      features: [sdcard],
      index: [
        { sha: SHA(1), status: 'complete', finishedAt: '2026-12-03T10:00:00Z', ...nova },
        { sha: SHA(1), status: 'complete', finishedAt: '2026-12-02T10:00:00Z', ...deck }
      ],
      summaries: new Map([
        [SHA(1), summary('complete', checks)],
        [`${SHA(1)}@deck`, summary('complete', [...SAFE, { id: 'storage.sdcard', result: 'fail' }])]
      ]),
      bridges: new Map([
        [SHA(1), nova],
        [`${SHA(1)}@deck`, deck]
      ]),
      progress: `- DEVICE-RESULTS ${SHA(1)}@deck complete\n`,
      now: '2026-12-03T12:00:00Z',
      readyIsAncestor: () => true
    })
    assert.deepEqual(
      a.fresh.map((r) => [r.run, r.device]),
      [[SHA(1), 'nova']],
      "the Nova's run is new although the Deck's of the same commit was ingested"
    )
    assert.deepEqual(a.flips, [{ id: 'M1-10', sha: SHA(1), run: SHA(1) }])
    assert.deepEqual(progressLines(a), [
      `DEVICE-RESULTS ${SHA(1)} complete`,
      `PASSES M1-10 device:${SHA(1)}`
    ])
  })

  test('an armadaOS-only check flips and reverts a feature only from a Nova run', () => {
    const controllers = {
      id: 'M3-08',
      verification: 'device',
      acceptance: ['Device check `controllers.listed`: the pads.'],
      passes: false
    }
    const sdcard = {
      id: 'M1-10',
      verification: 'device',
      acceptance: ['Device check `storage.sdcard`: the card.'],
      passes: true
    }
    const mixed = {
      id: 'M1-16',
      verification: 'device',
      acceptance: ['Device check `x.one` and device check `power.read`: both.'],
      passes: false
    }
    const deckRun = [
      ...SAFE,
      { id: 'controllers.listed', result: 'pass' },
      { id: 'storage.sdcard', result: 'fail' },
      { id: 'x.one', result: 'pass' },
      { id: 'power.read', result: 'pass' }
    ]
    const deck = {
      sha: SHA(1),
      status: 'complete',
      finishedAt: '2026-12-02T10:00:00Z',
      device: { profile: 'deck' }
    }
    const fromDeck = analyse({
      features: [controllers, sdcard, mixed],
      index: [deck],
      summaries: new Map([[`${SHA(1)}@deck`, summary('complete', deckRun)]]),
      progress: '',
      now: '2026-12-02T12:00:00Z',
      readyIsAncestor: () => true
    })
    assert.deepEqual(
      [fromDeck.flips, fromDeck.reverts, fromDeck.changes],
      [[], [], []],
      'a Deck run neither flips controllers.listed nor reverts storage.sdcard'
    )

    const novaRun = deckRun.map((c) => (c.id === 'storage.sdcard' ? { ...c, result: 'pass' } : c))
    const fromNova = analyse({
      features: [controllers, sdcard, mixed],
      index: [
        {
          sha: SHA(2),
          status: 'complete',
          finishedAt: '2026-12-03T10:00:00Z',
          device: { profile: 'nova' }
        },
        deck
      ],
      summaries: new Map([
        [`${SHA(1)}@deck`, summary('complete', deckRun)],
        [SHA(2), summary('complete', novaRun)]
      ]),
      progress: `- DEVICE-RESULTS ${SHA(1)}@deck complete`,
      now: '2026-12-03T12:00:00Z',
      readyIsAncestor: () => true
    })
    assert.deepEqual(
      fromNova.flips.map((f) => f.id),
      ['M3-08', 'M1-16']
    )
    const novaFails = novaRun.map((c) => (c.id === 'storage.sdcard' ? { ...c, result: 'fail' } : c))
    const reverted = analyse({
      features: [sdcard],
      index: [{ sha: SHA(2), status: 'complete', finishedAt: '2026-12-03T10:00:00Z' }],
      summaries: new Map([[SHA(2), summary('complete', novaFails)]]),
      progress: '',
      now: '2026-12-03T12:00:00Z',
      readyIsAncestor: () => true
    })
    assert.deepEqual(
      reverted.reverts.map((r) => r.id),
      ['M1-10'],
      'a Nova run, here a legacy one with no device, reverts it'
    )
  })

  test('the device comes from summary.json, bridge.json, the index entry, else the Nova', () => {
    const deck = { device: { profile: 'deck' } }
    const nova = { device: { profile: 'nova' } }
    assert.equal(deviceOf({ sha: SHA(1) }, null, deck), 'deck')
    assert.equal(deviceOf({ sha: SHA(1), ...deck }, nova, null), 'nova', "summary.json's first")
    assert.equal(deviceOf({ sha: SHA(1), ...nova }, deck, nova), 'deck', "summary.json's first")
    assert.equal(deviceOf({ sha: SHA(1), ...nova }, {}, deck), 'deck', "then bridge.json's")
    assert.equal(deviceOf({ sha: SHA(1), ...deck }, {}, {}), 'deck', "then the index entry's")
    assert.equal(
      deviceOf({ sha: SHA(1) }, { device: { profile: 'deck', model: 'x' } }, null),
      'deck'
    )
    assert.equal(
      deviceOf({ sha: SHA(1) }, { device: { model: 'Retroid Pocket Nova' } }, {}),
      'nova'
    )
    assert.equal(deviceOf({ sha: SHA(1) }, null, { device: { profile: '' } }), LEGACY_DEVICE)
    assert.equal(LEGACY_DEVICE, 'nova')
  })

  test('the bridge line names the device its status came from', () => {
    const a = analyse(
      input([], {
        status: { lastSeen: '2026-10-09T10:00:00Z', bridgeVersion: 2, device: { profile: 'deck' } }
      })
    )
    assert.match(render(a), /version 2 \(device: deck\)/)
    assert.deepEqual(
      a.seen.map((s) => s.device),
      ['deck']
    )
  })

  // M9-03, from here to the fixture branches: a run on one device is never
  // judged by another device's results.
  const oneCheck = {
    id: 'M1-05',
    verification: 'device',
    acceptance: ['Device check `x.one`: on any device.'],
    passes: true
  }
  const passing = [...SAFE, { id: 'x.one', result: 'pass' }]
  const failing = [...SAFE, { id: 'x.one', result: 'fail' }]
  type Run = [key: string, device: 'nova' | 'deck' | null, checks: typeof passing]
  /** Runs oldest first, each published under its run key with the device in bridge.json. */
  function analyseRuns(list: Run[], progress = '', feature = oneCheck) {
    const index: IndexEntry[] = list
      .map(([key, device], i) => ({
        sha: key.slice(0, 40),
        status: 'complete',
        finishedAt: `2026-12-0${i + 1}T10:00:00Z`,
        ...(device === null ? {} : { device: { profile: device } })
      }))
      .toReversed()
    return analyse({
      features: [feature],
      index,
      summaries: new Map(list.map(([key, , checks]) => [key, summary('complete', checks)])),
      bridges: new Map(
        list.flatMap(([key, device]) =>
          device === null ? [] : [[key, { device: { profile: device } }]]
        )
      ),
      progress,
      now: '2026-12-09T12:00:00Z',
      readyIsAncestor: () => true
    })
  }

  test('a Deck run failing a check the last Nova run passed reports no regression and reverts no feature', () => {
    // The Nova made M1-05 pass; the Deck then fails its device-neutral check.
    const nova = SHA(1)
    const deck = `${SHA(2)}@deck`
    const progress = `- DEVICE-RESULTS ${nova} complete\n- PASSES M1-05 device:${nova}\n`
    const a = analyseRuns(
      [
        [nova, 'nova', passing],
        [deck, 'deck', failing]
      ],
      progress
    )
    assert.deepEqual(a.regressions, [])
    assert.deepEqual(a.reverts, [])
    assert.deepEqual(a.changes, [])
    assert.deepEqual(issuesToOpen(a, []), [])

    // Nor when the Deck keeps failing it, nor when no PASSES line says which
    // device made it pass (a pass from before there were two is the Nova's).
    for (const lines of [progress, `- DEVICE-RESULTS ${nova} complete\n`]) {
      const again = analyseRuns(
        [
          [nova, 'nova', passing],
          [`${SHA(2)}@deck`, 'deck', failing],
          [`${SHA(3)}@deck`, 'deck', failing]
        ],
        lines
      )
      assert.deepEqual([again.regressions, again.reverts, again.changes], [[], [], []], lines)
    }
  })

  test('a Deck run failing a check the previous Deck run passed reports the regression and reverts the feature', () => {
    const progress = `- DEVICE-RESULTS ${SHA(1)} complete\n- PASSES M1-05 device:${SHA(1)}\n`
    const a = analyseRuns(
      [
        [SHA(1), 'nova', passing],
        [`${SHA(2)}@deck`, 'deck', passing],
        [SHA(3), 'nova', passing],
        [`${SHA(4)}@deck`, 'deck', failing]
      ],
      progress
    )
    assert.deepEqual(
      a.regressions.map((r) => [r.id, r.sha, r.device]),
      [['x.one', SHA(4), 'deck']]
    )
    assert.deepEqual(
      a.reverts.map((r) => [r.id, r.run]),
      [['M1-05', `${SHA(4)}@deck`]]
    )
    assert.deepEqual(a.changes, [{ id: 'M1-05', passes: false }])
    assert.deepEqual(
      issuesToOpen(a, []).map((i) => i.title),
      [regressionTitle('M1-05')]
    )
  })

  test('a feature reverts on any failure of the device that made it pass, and not of the other', () => {
    // The Deck made M1-05 pass. A Deck run without the check, then one failing
    // it: the Deck's own pass is undone, as a Nova's always was.
    const deckPass = `- DEVICE-RESULTS ${SHA(1)}@deck complete\n- PASSES M1-05 device:${SHA(1)}@deck\n`
    const own = analyseRuns(
      [
        [`${SHA(1)}@deck`, 'deck', passing],
        [`${SHA(2)}@deck`, 'deck', [...SAFE]],
        [`${SHA(3)}@deck`, 'deck', failing]
      ],
      deckPass
    )
    assert.deepEqual(
      own.reverts.map((r) => r.run),
      [`${SHA(3)}@deck`]
    )
    // The Nova, which never passed it, failing it at acceptance is a difference
    // between the devices.
    const nova = analyseRuns(
      [
        [`${SHA(1)}@deck`, 'deck', passing],
        [SHA(2), 'nova', failing]
      ],
      deckPass
    )
    assert.deepEqual([nova.regressions, nova.reverts, nova.changes], [[], [], []])
    // A pass the Deck makes within this ingestion is the Deck's too.
    const fresh = analyseRuns(
      [
        [`${SHA(1)}@deck`, 'deck', passing],
        [SHA(2), 'nova', failing]
      ],
      '',
      { ...oneCheck, passes: false }
    )
    assert.deepEqual(
      fresh.flips.map((f) => f.run),
      [`${SHA(1)}@deck`]
    )
    assert.deepEqual([fresh.reverts, fresh.changes], [[], [{ id: 'M1-05', passes: true }]])
  })

  test('a feature reverted on one device and passed again on another names the new passer, across ingestions', () => {
    // The Nova made M1-05 pass. In one ingestion the Nova fails the check it
    // passed before (a revert), and a later Deck run passes it (a flip): the
    // feature ends where it started, and its PASSES line names the Deck.
    let progress = `- DEVICE-RESULTS ${SHA(1)} complete\n- PASSES M1-05 device:${SHA(1)}\n`
    const runs: Run[] = [
      [SHA(1), 'nova', passing],
      [SHA(2), 'nova', failing],
      [`${SHA(3)}@deck`, 'deck', passing]
    ]
    const first = analyseRuns(runs, progress)
    assert.deepEqual(
      [first.reverts.map((r) => r.run), first.flips.map((f) => f.run), first.changes],
      [[SHA(2)], [`${SHA(3)}@deck`], []]
    )
    assert.deepEqual(
      progressLines(first).filter((l) => l.startsWith('PASSES')),
      [`PASSES M1-05 device:${SHA(3)}@deck`]
    )
    progress += progressLines(first)
      .map((l) => `- ${l}\n`)
      .join('')
    assert.equal(passedOn(progress).get('M1-05'), 'deck')
    // Next ingestion: the Nova fails it again. The Nova last decided it as a
    // fail and the Deck made it pass, so it is a difference between devices.
    const second = analyseRuns([...runs, [SHA(4), 'nova', failing]], progress)
    assert.deepEqual([second.reverts, second.changes], [[], []])
    assert.deepEqual(issuesToOpen(second, []), [])
    // A flip that a later revert in the same ingestion undid writes no line.
    const undone = analyseRuns(
      [
        [SHA(1), 'nova', passing],
        [SHA(2), 'nova', failing],
        [`${SHA(3)}@deck`, 'deck', passing],
        [`${SHA(4)}@deck`, 'deck', failing]
      ],
      `- DEVICE-RESULTS ${SHA(1)} complete\n- PASSES M1-05 device:${SHA(1)}\n`
    )
    assert.deepEqual(undone.changes, [{ id: 'M1-05', passes: false }])
    assert.deepEqual(
      progressLines(undone).filter((l) => l.startsWith('PASSES')),
      []
    )
  })

  test('the first Deck run is reported as a new baseline', () => {
    const a = analyseRuns([
      [SHA(1), null, passing],
      [`${SHA(2)}@deck`, 'deck', failing],
      [`${SHA(3)}@deck`, 'deck', failing],
      [SHA(4), 'nova', passing]
    ])
    assert.deepEqual(a.baselines, [
      { sha: SHA(1), run: SHA(1), device: 'nova' },
      { sha: SHA(2), run: `${SHA(2)}@deck`, device: 'deck' }
    ])
    // Each fresh run's line, and whether a baseline line follows it.
    const lines = render(a).split('\n')
    const nextLine = (finished: string) =>
      lines[lines.findIndex((line) => line.endsWith(finished)) + 1]
    assert.equal(
      nextLine('complete on deck 2026-12-02T10:00:00Z'),
      "    new baseline: the first counting run on deck, compared with no other device's"
    )
    assert.match(nextLine('complete on nova 2026-12-01T10:00:00Z'), /new baseline: .* on nova,/)
    assert.doesNotMatch(nextLine('complete on deck 2026-12-03T10:00:00Z'), /new baseline/)
    assert.doesNotMatch(nextLine('complete on nova 2026-12-04T10:00:00Z'), /new baseline/)
  })

  test('a check is compared with the last Deck run that decided it, past one that skipped or left it out', () => {
    // The Nova made M1-05 pass; the Deck passed x.one, then skipped it or
    // left it out, then fails it.
    const progress = `- DEVICE-RESULTS ${SHA(1)} complete\n- PASSES M1-05 device:${SHA(1)}\n`
    for (const between of [
      [...SAFE, { id: 'x.one', result: 'skip', reason: 'not-ready' }],
      [...SAFE]
    ]) {
      const a = analyseRuns(
        [
          [SHA(1), 'nova', passing],
          [`${SHA(2)}@deck`, 'deck', passing],
          [`${SHA(3)}@deck`, 'deck', between],
          [`${SHA(4)}@deck`, 'deck', failing]
        ],
        progress
      )
      assert.deepEqual(
        a.regressions.map((r) => [r.id, r.sha, r.device]),
        [['x.one', SHA(4), 'deck']]
      )
      assert.deepEqual(
        a.reverts.map((r) => [r.id, r.run, r.device]),
        [['M1-05', `${SHA(4)}@deck`, 'deck']]
      )
      assert.deepEqual(a.changes, [{ id: 'M1-05', passes: false }])
      // A pass after the skip is no new pass, since the Deck passed it last.
      const back = analyseRuns(
        [
          [`${SHA(2)}@deck`, 'deck', passing],
          [`${SHA(3)}@deck`, 'deck', between],
          [`${SHA(4)}@deck`, 'deck', passing]
        ],
        `- DEVICE-RESULTS ${SHA(2)}@deck complete\n- DEVICE-RESULTS ${SHA(3)}@deck complete\n`
      )
      assert.deepEqual(back.newPasses, [])
    }
    // The check decided last as a failure, with a skip after it: no regression.
    const a = analyseRuns([
      [`${SHA(2)}@deck`, 'deck', passing],
      [`${SHA(3)}@deck`, 'deck', failing],
      [`${SHA(4)}@deck`, 'deck', [...SAFE, { id: 'x.one', result: 'skip' }]],
      [`${SHA(5)}@deck`, 'deck', failing]
    ])
    assert.deepEqual(
      a.regressions.map((r) => r.sha),
      [SHA(3)]
    )
  })

  test('a run recorded as skipped and replaced by a counting run of the same commit is new again', () => {
    const deck = { device: { profile: 'deck' } }
    const progress = [
      `- DEVICE-RESULTS ${SHA(1)}@deck complete`,
      `- PASSES M1-05 device:${SHA(1)}@deck`,
      `- DEVICE-RESULTS ${SHA(2)}@deck skipped`
    ].join('\n')
    const ingest = (status: string, checks: typeof passing) =>
      analyse({
        features: [oneCheck],
        index: [
          { sha: SHA(2), status, finishedAt: '2026-12-02T12:00:00Z', ...deck },
          { sha: SHA(1), status: 'complete', finishedAt: '2026-12-01T10:00:00Z', ...deck }
        ],
        summaries: new Map([
          [`${SHA(1)}@deck`, summary('complete', passing)],
          [`${SHA(2)}@deck`, summary(status, checks)]
        ]),
        bridges: new Map([
          [`${SHA(1)}@deck`, deck],
          [`${SHA(2)}@deck`, deck]
        ]),
        progress,
        now: '2026-12-02T13:00:00Z',
        readyIsAncestor: () => true
      })
    // Still the skip that was recorded: nothing new.
    assert.deepEqual(ingest('skipped', []).fresh, [])
    // The bridge ran the commit again and published a complete run over it.
    const a = ingest('complete', failing)
    assert.deepEqual(
      a.fresh.map((r) => [r.run, r.status]),
      [[`${SHA(2)}@deck`, 'complete']]
    )
    assert.deepEqual(
      a.regressions.map((r) => [r.id, r.sha, r.device]),
      [['x.one', SHA(2), 'deck']]
    )
    assert.deepEqual(
      a.reverts.map((r) => r.id),
      ['M1-05']
    )
    assert.deepEqual(progressLines(a), [`DEVICE-RESULTS ${SHA(2)}@deck complete`])
    // Once that line is recorded too, it is not new a third time.
    const recorded = analyse({
      ...input([]),
      features: [oneCheck],
      index: [{ sha: SHA(2), status: 'complete', finishedAt: '2026-12-02T12:00:00Z', ...deck }],
      summaries: new Map([[`${SHA(2)}@deck`, summary('complete', failing)]]),
      progress: `${progress}\n- DEVICE-RESULTS ${SHA(2)}@deck complete`
    })
    assert.deepEqual(recorded.fresh, [])
    // A run is not new again under a status a line recorded, nor under any
    // status when its line names none.
    for (const line of [`DEVICE-RESULTS ${SHA(2)}@deck complete`, `DEVICE-RESULTS ${SHA(2)}@deck`])
      assert.deepEqual(
        analyse({
          ...input([]),
          index: [{ sha: SHA(2), status: 'complete', ...deck }],
          summaries: new Map([[`${SHA(2)}@deck`, summary('complete', failing)]]),
          progress: line
        }).fresh,
        [],
        line
      )
  })

  test('a run recorded as skipped and replaced by an error run is new again, its safety failure reported', () => {
    const deck = { device: { profile: 'deck' } }
    const key = `${SHA(2)}@deck`
    const unsafe = [
      { id: 'safety.owner-state', result: 'fail', reason: 'shortcuts.vdf changed' },
      { id: 'safety.server-readonly', result: 'pass' }
    ]
    const at = (progress: string, status: string, checks: { id: string; result: string }[]) =>
      analyse({
        ...input([]),
        features: [oneCheck],
        index: [{ sha: SHA(2), status, finishedAt: '2026-12-02T12:00:00Z', ...deck }],
        summaries: new Map([[key, summary(status, checks)]]),
        bridges: new Map([[key, deck]]),
        progress
      })
    const skipped = `- DEVICE-RESULTS ${key} skipped`
    const a = at(skipped, 'error', unsafe)
    assert.deepEqual(
      a.fresh.map((r) => [r.run, r.status]),
      [[key, 'error']]
    )
    assert.deepEqual(
      a.safety.map((s) => [s.id, s.result, s.run, s.device]),
      [['safety.owner-state', 'fail', key, 'deck']]
    )
    assert.deepEqual(
      issuesToOpen(a, []).map((i) => i.title),
      [regressionTitle('safety.owner-state')]
    )
    assert.deepEqual(progressLines(a), [`DEVICE-RESULTS ${key} error`])
    // Once the error is recorded, it is not new again, however often it is read.
    const both = `${skipped}\n- DEVICE-RESULTS ${key} error`
    assert.deepEqual(at(both, 'error', unsafe).fresh, [])
    // skipped then withheld, and error then complete, are new again as well.
    assert.deepEqual(
      at(skipped, 'withheld', unsafe).fresh.map((r) => r.status),
      ['withheld']
    )
    assert.deepEqual(
      at(both, 'complete', passing).fresh.map((r) => r.status),
      ['complete']
    )
    assert.deepEqual(at(`${both}\n- DEVICE-RESULTS ${key} complete`, 'complete', passing).fresh, [])
    // An entry whose status no line could record is never new again.
    assert.deepEqual(at(skipped, '', unsafe).fresh, [])
  })

  test('--summary and the issues name the device of each safety failure, revert and new pass', () => {
    const progress = `- DEVICE-RESULTS ${SHA(1)}@deck complete\n- PASSES M1-05 device:${SHA(1)}@deck\n`
    const unsafe = [
      { id: 'safety.owner-state', result: 'fail', reason: 'moved' },
      { id: 'safety.server-readonly', result: 'pass' },
      { id: 'x.one', result: 'fail' },
      { id: 'x.two', result: 'pass' }
    ]
    const a = analyseRuns(
      [
        [`${SHA(1)}@deck`, 'deck', passing],
        [`${SHA(2)}@deck`, 'deck', unsafe]
      ],
      progress
    )
    const text = render(a)
    const short = SHA(2).slice(0, 7)
    assert.match(text, new RegExp(`safety\\.owner-state fail on ${short} \\(deck\\): moved`))
    assert.match(text, new RegExp(`-> M1-05 goes back to false \\(${short} on deck\\)`))
    assert.match(text, new RegExp(`\\n  x\\.two on ${short} \\(deck\\)\\n`))
    const bodies = new Map(issuesToOpen(a, []).map((i) => [i.title, i.body]))
    assert.match(
      bodies.get(regressionTitle('M1-05')) ?? '',
      new RegExp(`fails on ${SHA(2)} \\(device: deck\\):`)
    )
    assert.match(
      bodies.get(regressionTitle('safety.owner-state')) ?? '',
      new RegExp(`device run for ${SHA(2)} \\(device: deck\\): moved`)
    )
  })

  test("a report is opened once by its DEVICE-REPORT line, whatever the other device's clock", () => {
    // The Deck's run finished at 12:00 and was ingested; the Nova's bridge
    // then published a report it collected at 11:00.
    const contents = new Map([
      ['20261202T110000Z', [{ name: 'galleon-report-a', files: ['versions.json'], versions: {} }]]
    ])
    const at = (progress: string) =>
      analyse({
        ...input([]),
        index: [
          {
            sha: SHA(1),
            status: 'complete',
            finishedAt: '2026-12-02T12:00:00Z',
            device: { profile: 'deck' }
          }
        ],
        summaries: new Map([[`${SHA(1)}@deck`, summary('complete', SAFE)]]),
        progress,
        reports: ['20261202T110000Z'],
        reportContents: contents
      })
    const first = at(`- DEVICE-RESULTS ${SHA(1)}@deck complete`)
    assert.deepEqual(first.reports, ['20261202T110000Z'])
    assert.deepEqual(
      issuesToOpen(first, []).map((i) => i.title),
      [reportTitle('20261202T110000Z', 'galleon-report-a')]
    )
    assert.ok(progressLines(first).includes('DEVICE-REPORT 20261202T110000Z/galleon-report-a'))
    const later = at(
      `- DEVICE-RESULTS ${SHA(1)}@deck complete\n- DEVICE-REPORT 20261202T110000Z/galleon-report-a`
    )
    assert.deepEqual([later.reports, later.problemReports], [[], []])
  })

  test('a DEVICE-REPORT line names its report whether quoted in backticks or ending a sentence', () => {
    const id = '20261202T110000Z/galleon-report-a'
    for (const line of [
      `- DEVICE-REPORT ${id}`,
      `- \`DEVICE-REPORT ${id}\``,
      `- \`DEVICE-REPORT ${id}\`;`,
      `- DEVICE-REPORT ${id};`,
      `- DEVICE-REPORT ${id}.`,
      `- DEVICE-REPORT \`${id}\`, opened as a bug`,
      `(DEVICE-REPORT ${id})`
    ]) {
      assert.deepEqual([...ingestedReports(line)], [id], line)
      const contents = new Map([
        ['20261202T110000Z', [{ name: 'galleon-report-a', files: ['versions.json'], versions: {} }]]
      ])
      const a = analyse({
        ...input([]),
        progress: line,
        reports: ['20261202T110000Z'],
        reportContents: contents
      })
      assert.deepEqual([a.reports, a.problemReports], [[], []], line)
    }
    assert.deepEqual([...ingestedReports('DEVICE-REPORT 20261202T110000Z')], ['20261202T110000Z'])
  })

  test('--summary names the bridge last seen on each device', () => {
    const a = analyse({
      ...input([]),
      index: [
        {
          sha: SHA(2),
          status: 'complete',
          finishedAt: '2026-10-09T08:00:00Z',
          device: { profile: 'deck' }
        },
        { sha: SHA(1), status: 'complete', finishedAt: '2026-10-01T10:00:00Z' }
      ],
      summaries: new Map([
        [`${SHA(2)}@deck`, summary('complete', SAFE)],
        [SHA(1), summary('complete', SAFE)]
      ]),
      statuses: statusesOf([
        [
          'bridge/status.json',
          { bridgeVersion: 1, lastSeen: '2026-10-02T12:00:00Z', lastSkip: 'on battery' }
        ],
        [
          'bridge/status@deck.json',
          {
            bridgeVersion: 2,
            lastSeen: '2026-10-09T11:00:00Z',
            lastSkip: 'busy: steam app 1 running',
            device: { profile: 'deck' }
          }
        ]
      ])
    })
    assert.deepEqual(
      a.seen.map((s) => [s.device, s.lastSeen, s.version, s.lastSkip]),
      [
        ['nova', '2026-10-02T12:00:00Z', 1, 'on battery'],
        ['deck', '2026-10-09T11:00:00Z', 2, 'busy: steam app 1 running']
      ]
    )
    assert.equal(a.bridge?.device, 'deck', 'the newest sighting of any device')
    const text = render(a)
    assert.match(
      text,
      /Bridge: last seen 168\.0 h ago \(2026-10-02T12:00:00Z\), version 1, last skip: on battery \(device: nova\)\nBridge: last seen 1\.0 h ago \(2026-10-09T11:00:00Z\), version 2, last skip: busy: steam app 1 running \(device: deck\)$/
    )
  })

  test('each bridge publishes its status under its device, and an old shared one is read by the device it names', () => {
    assert.equal(statusPath('nova'), 'bridge/status.json')
    assert.equal(statusPath('deck'), 'bridge/status@deck.json')
    const statuses = statusesOf([
      ['bridge/status.json', { lastSeen: '2026-10-09T09:00:00Z', device: { profile: 'deck' } }],
      ['bridge/status@deck.json', { lastSeen: '2026-10-09T10:00:00Z' }],
      ['bridge/other.json', { lastSeen: '2026-10-09T11:00:00Z' }],
      ['bridge/status@generic.json', null]
    ])
    assert.deepEqual([...statuses.keys()], ['deck'])
    assert.equal(statuses.get('deck')?.lastSeen, '2026-10-09T10:00:00Z', 'the newer one wins')
    assert.deepEqual(
      [...statusesOf([['bridge/status.json', { lastSeen: '2026-10-09T09:00:00Z' }]]).keys()],
      ['nova']
    )
  })

  test('problem reports no DEVICE-REPORT line names, sessions not yet ingested', () => {
    const a = analyse(
      input([[1, summary('complete', SAFE)]], {
        progress: `DEVICE-RESULTS ${SHA(1)} complete\n- ACCEPTANCE-RESULTS 2026-09-30\n- DEVICE-REPORT 20261001T090000Z/r`,
        reports: ['20261001T100001Z', '20261001T095959Z', '20261001T090000Z'],
        acceptance: ['2026-10-01', '2026-09-30', '2026-09-29']
      })
    )
    assert.deepEqual(a.reports, ['20261001T095959Z', '20261001T100001Z'])
    assert.deepEqual(a.acceptance, ['2026-09-29', '2026-10-01'])
    assert.deepEqual(analyse(input([], { reports: ['20200101T000000Z'] })).reports, [
      '20200101T000000Z'
    ])
  })

  test('each problem report the bridge published is found, with its versions', () => {
    const names = [
      'reports/20261020T010000Z/galleon-report-a/versions.json',
      'reports/20261020T010000Z/galleon-report-a/logs/app.log',
      'reports/20261020T010000Z/galleon-report-b/system.json',
      'reports/20261021T010000Z/report.json',
      'results/index.json'
    ]
    const read: string[] = []
    const found = reportsIn(names, (path) => {
      read.push(path)
      return path.endsWith('galleon-report-a/versions.json') ? { galleon: '0.20.0' } : null
    })
    assert.deepEqual(found.get('20261020T010000Z'), [
      {
        name: 'galleon-report-a',
        files: ['versions.json', 'logs/app.log'],
        versions: { galleon: '0.20.0' }
      },
      { name: 'galleon-report-b', files: ['system.json'], versions: null }
    ])
    assert.deepEqual(found.get('20261021T010000Z'), [
      { name: null, files: ['report.json'], versions: null }
    ])
    assert.equal(found.size, 2)
    assert.ok(read.includes('reports/20261021T010000Z/versions.json'))
  })

  test('one bug per new problem report, quoting only its summary, and not again while open', () => {
    const contents = new Map([
      [
        '20261001T100001Z',
        [
          {
            name: 'galleon-report-a',
            files: ['versions.json', 'logs/app.log'],
            versions: { galleon: '0.20.0 ```injected' }
          },
          { name: 'galleon-report-b', files: ['system.json'], versions: null }
        ]
      ],
      ['20261001T095959Z', [{ name: 'old', files: ['versions.json'], versions: {} }]]
    ])
    const a = analyse(
      input([[1, summary('complete', SAFE)]], {
        progress: `DEVICE-RESULTS ${SHA(1)} complete\n- DEVICE-REPORT 20261001T095959Z/old`,
        reports: ['20261001T095959Z', '20261001T100001Z'],
        reportContents: contents
      })
    )
    const issues = issuesToOpen(a, [])
    assert.deepEqual(
      issues.map((i) => [i.title, i.labels]),
      [
        [reportTitle('20261001T100001Z', 'galleon-report-a'), ['bug', 'device-report']],
        [reportTitle('20261001T100001Z', 'galleon-report-b'), ['bug', 'device-report']]
      ],
      'a report PROGRESS.md records was opened before'
    )
    assert.match(issues[0].body, /reports\/20261001T100001Z\/galleon-report-a\//)
    assert.match(issues[0].body, /galleon: "0\.20\.0 '''injected"/)
    assert.equal(issues[0].body.split('```').length, 3, 'nothing in the report closes its block')
    assert.match(issues[0].body, /- `logs\/app\.log`/)
    assert.match(issues[1].body, /no readable versions\.json/)
    assert.deepEqual(
      issuesToOpen(a, [reportTitle('20261001T100001Z', 'galleon-report-a')]).map((i) => i.title),
      [reportTitle('20261001T100001Z', 'galleon-report-b')]
    )
    assert.equal(reportTitle('20261001T100001Z', null), '[device-report] 20261001T100001Z')
  })

  test('a report recorded in PROGRESS.md is not opened again once its bug is closed', () => {
    const contents = new Map([
      [
        '20261001T100001Z',
        [
          { name: 'galleon-report-a', files: ['versions.json'], versions: {} },
          { name: 'galleon-report-b', files: ['versions.json'], versions: {} }
        ]
      ]
    ])
    const at = (progress: string) =>
      analyse(
        input([[1, summary('complete', SAFE)]], {
          progress,
          reports: ['20261001T100001Z'],
          reportContents: contents
        })
      )
    const first = at(`DEVICE-RESULTS ${SHA(1)} complete`)
    const lines = progressLines(first)
    assert.ok(lines.includes('DEVICE-REPORT 20261001T100001Z/galleon-report-a'))
    assert.ok(lines.includes('DEVICE-REPORT 20261001T100001Z/galleon-report-b'))
    const later = at(
      `DEVICE-RESULTS ${SHA(1)} complete\n- DEVICE-REPORT 20261001T100001Z/galleon-report-a`
    )
    assert.deepEqual(
      issuesToOpen(later, []).map((i) => i.title),
      [reportTitle('20261001T100001Z', 'galleon-report-b')]
    )
  })

  test('a published result is the bridge being seen, since only a skip writes its status', () => {
    // Results at 10:00 on the 1st to the 9th; the status is from a skip before them.
    const runs: [number, Summary][] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [
      n,
      summary('complete', allPass)
    ])
    const stale = { bridgeVersion: 1, lastSeen: '2026-10-01T09:00:00Z', lastSkip: 'on battery' }
    const a = analyse(input(runs, { status: stale }))
    assert.equal(a.bridge?.lastSeen, '2026-10-09T10:00:00Z')
    assert.equal(a.bridge?.hours, 2)
    assert.equal(a.bridge?.lastSkip, 'on battery')
    assert.equal(a.bridge?.version, 1)

    // A skip after the newest result is the newer sighting.
    const later = { ...stale, lastSeen: '2026-10-09T11:00:00Z' }
    assert.equal(analyse(input(runs, { status: later })).bridge?.lastSeen, '2026-10-09T11:00:00Z')

    // Results and no status at all: still seen.
    const bare = analyse(input(runs))
    assert.equal(bare.bridge?.lastSeen, '2026-10-09T10:00:00Z')
    assert.equal(bare.bridge?.version, null)
    assert.match(render(bare), /Bridge: last seen 2\.0 h ago \(2026-10-09T10:00:00Z\), version \?/)
  })

  test('the summary reads in the order a session acts, ending on the bridge', () => {
    const a = analyse(
      input([[1, summary('complete', allPass)]], {
        status: { bridgeVersion: 1, lastSeen: '2026-10-09T09:30:00Z', lastSkip: 'on battery' },
        reports: ['20261009T000000Z']
      })
    )
    const text = render(a)
    const order = [
      'New results',
      'Safety failures',
      'Newly failing',
      'Newly passing',
      'New problem reports',
      'Bridge'
    ]
    const at = order.map((heading) => text.indexOf(heading))
    assert.ok(
      at.every((i, k) => i >= 0 && (k === 0 || i > at[k - 1])),
      text
    )
    assert.match(text, /M9-01 passes: PASSES M9-01 device:/)
    assert.match(text, /Bridge: last seen 2\.5 h ago .*version 1, last skip: on battery/)
    assert.match(render(analyse(input([]))), /Bridge: never seen/)
  })

  test('an acceptance item marked pass flips its feature and is recorded with its date', () => {
    const a = analyse(
      input([], {
        acceptance: ['2026-12-01'],
        acceptanceResults: new Map([
          ['2026-12-01', session([{ feature: 'M9-04', system: 'psp', result: 'pass' }])]
        ])
      })
    )
    assert.deepEqual(a.acceptanceFlips, [{ id: 'M9-04', date: '2026-12-01' }])
    assert.deepEqual(a.changes, [{ id: 'M9-04', passes: true }])
    assert.deepEqual(a.acceptanceFails, [])
    assert.deepEqual(progressLines(a), [
      'ACCEPTANCE-RESULTS 2026-12-01',
      'PASSES M9-04 acceptance:2026-12-01'
    ])
    assert.match(render(a), /M9-04 passes: PASSES M9-04 acceptance:2026-12-01/)
  })

  test('one failed item keeps the feature false, reverts a passed one, and each fail is a bug', () => {
    const a = analyse(
      input([], {
        acceptance: ['2026-12-01'],
        acceptanceResults: new Map([
          [
            '2026-12-01',
            session([
              { feature: 'M9-04', system: 'psp', result: 'pass' },
              { feature: 'M9-04', system: 'ps1', result: 'fail', notes: 'asked to choose' },
              { feature: 'M9-05', result: 'fail' },
              { feature: 'M9-01', result: 'fail', notes: 'informational: it stopped' }
            ])
          ]
        ])
      })
    )
    assert.deepEqual(a.acceptanceFlips, [])
    assert.deepEqual(
      a.changes,
      [{ id: 'M9-05', passes: false }],
      'a device feature is not decided here'
    )
    const issues = issuesToOpen(a, [acceptanceTitle('M9-05')])
    assert.deepEqual(
      issues.map((i) => [i.title, i.labels]),
      [
        ['[acceptance] M9-04 ps1', ['bug', 'acceptance']],
        ['[acceptance] M9-01', ['bug', 'acceptance']]
      ],
      'one bug per failed item, none twice'
    )
    assert.match(issues[0].body, new RegExp(`2026-12-01 \\(build ${SHA(9)}\\)`))
    assert.match(issues[0].body, /> asked to choose/)
    assert.deepEqual(progressLines(a), ['ACCEPTANCE-RESULTS 2026-12-01'])
  })

  test('skipped items decide nothing, and a later session decides over an earlier one', () => {
    const a = analyse(
      input([], {
        acceptance: ['2026-12-08', '2026-12-01'],
        acceptanceResults: new Map([
          [
            '2026-12-01',
            session([
              { feature: 'M9-04', result: 'fail' },
              { feature: 'M9-05', result: 'skip' }
            ])
          ],
          ['2026-12-08', session([{ feature: 'M9-04', result: 'pass' }])]
        ])
      })
    )
    assert.deepEqual(a.changes, [{ id: 'M9-04', passes: true }])
    assert.deepEqual(progressLines(a), [
      'ACCEPTANCE-RESULTS 2026-12-01',
      'ACCEPTANCE-RESULTS 2026-12-08',
      'PASSES M9-04 acceptance:2026-12-08'
    ])
  })

  test('a session without a valid results.json decides nothing and stays new', () => {
    for (const results of [
      undefined,
      null,
      { schema: 2, items: [] },
      { schema: 1 },
      session([{ feature: 'M9-04', result: 'maybe' }])
    ]) {
      const a = analyse(
        input([], {
          acceptance: ['2026-12-01'],
          acceptanceResults: new Map([['2026-12-01', results]])
        })
      )
      assert.deepEqual(a.acceptanceInvalid, ['2026-12-01'])
      assert.deepEqual(a.changes, [])
      assert.deepEqual(progressLines(a), [])
      assert.match(
        render(a),
        /acceptance\/2026-12-01\/ \(no valid results\.json; nothing decided\)/
      )
    }
  })

  test('setPasses changes that one flag and no other byte', () => {
    // Laid out as prettier lays out docs/features.json: short arrays on one line.
    const text = [
      '[',
      '  {',
      '    "id": "M9-01",',
      '    "acceptance": ["Device check `x.one`: \\"passes\\": false is only text here."],',
      '    "passes": false',
      '  },',
      '  { "id": "M9-02", "depends_on": ["M9-01"], "passes": false }',
      ']',
      ''
    ].join('\n')
    const changed = setPasses(text, 'M9-02', true)
    assert.equal(changed.length, text.length - 1)
    assert.deepEqual(
      (JSON.parse(changed) as { id: string; passes: boolean }[]).map((f) => [f.id, f.passes]),
      [
        ['M9-01', false],
        ['M9-02', true]
      ]
    )
    assert.equal(setPasses(changed, 'M9-02', false), text)
    assert.deepEqual(
      (JSON.parse(setPasses(text, 'M9-01', true)) as { passes: boolean }[]).map((f) => f.passes),
      [true, false]
    )
    assert.throws(() => setPasses(text, 'M99-99', true), /not in features\.json/)
  })

  test('the script has no way to write the device-results branch', () => {
    const source = readFileSync(script, 'utf8')
    assert.doesNotMatch(source, /['"`]push['"`]/)
    assert.doesNotMatch(source, /git\s+push/)
    assert.doesNotMatch(source, /['"`](commit|update-ref|hash-object|write-tree)['"`]/)
  })
})

// ---------------------------------------------------------------------------
// Against real branches, through the command.

const scratch: string[] = []
after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
})

// Deaf to the caller's own `GIT_*` settings: under the pre-commit hook,
// GIT_INDEX_FILE names the outer repository's index, which a scratch
// repository would otherwise write into.
function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...Object.fromEntries(
        Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))
      ),
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@t.invalid',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@t.invalid'
    }
  }).trim()
}

function write(dir: string, path: string, text: string) {
  mkdirSync(dirname(join(dir, path)), { recursive: true })
  writeFileSync(join(dir, path), text)
}

/**
 * A repository whose main line has commits `before` (no marker), `ready`
 * (adds `READY-FOR-DEVICE M9-01`) and `later`, and a device-results branch
 * holding one result per name in `tested`, oldest first.
 */
function repository(
  tested: ('before' | 'ready' | 'later')[],
  padding = 0,
  sessions: Record<string, unknown> = {}
) {
  const dir = mkdtempSync(join(tmpdir(), 'device-results-'))
  scratch.push(dir)
  git(dir, 'init', '-q', '-b', 'main')
  write(dir, 'docs/features.json', `${JSON.stringify(features, null, 2)}\n`)
  write(dir, 'docs/PROGRESS.md', '# Progress\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'before')
  const shas: Record<string, string> = { before: git(dir, 'rev-parse', 'HEAD') }
  write(dir, 'docs/PROGRESS.md', '# Progress\n\n- READY-FOR-DEVICE M9-01\n')
  git(dir, 'commit', '-q', '-am', 'ready')
  shas.ready = git(dir, 'rev-parse', 'HEAD')
  write(dir, 'src.txt', 'later\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'later')
  shas.later = git(dir, 'rev-parse', 'HEAD')

  git(dir, 'checkout', '-q', '--orphan', 'device-results')
  git(dir, 'rm', '-rq', '--cached', '.')
  rmSync(join(dir, 'docs'), { recursive: true })
  rmSync(join(dir, 'src.txt'))
  const index: IndexEntry[] = []
  const runs = [
    ...Array.from({ length: padding }, (_, i) => SHA(1000 + i)),
    ...tested.map((name) => shas[name])
  ]
  runs.forEach((sha, i) => {
    write(dir, `results/${sha}/summary.json`, JSON.stringify(summary('complete', allPass)))
    write(dir, `results/${sha}/bridge.json`, JSON.stringify({ sanitizer: { withheld: [sha] } }))
    index.unshift({
      sha,
      status: 'complete',
      finishedAt: new Date(Date.UTC(2026, 9, 1, 0, i)).toISOString()
    })
  })
  write(dir, 'results/index.json', JSON.stringify(index))
  write(
    dir,
    'bridge/status.json',
    JSON.stringify({ bridgeVersion: 1, lastSeen: '2026-10-09T09:00:00Z' })
  )
  write(dir, 'reports/20261009T080000Z/report.json', '{}')
  for (const [date, results] of Object.entries(sessions))
    write(dir, `acceptance/${date}/results.json`, JSON.stringify(results))
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'results')
  git(dir, 'checkout', '-q', 'main')
  return { dir, shas }
}

function run(dir: string, ...args: string[]) {
  return spawnSync(
    process.execPath,
    [script, ...args, '--root', dir, '--ref', 'device-results', '--no-fetch', '--no-issues'],
    { encoding: 'utf8' }
  )
}

describe('device-results: fixture branches', () => {
  test('a result for a commit before READY-FOR-DEVICE flips nothing; one after it flips', () => {
    const { dir, shas } = repository(['before', 'later'])
    const summarised = run(dir, '--summary')
    assert.equal(summarised.status, 0, summarised.stderr)
    assert.match(summarised.stdout, new RegExp(`M9-01 passes: PASSES M9-01 device:${shas.later}`))
    assert.doesNotMatch(summarised.stdout, new RegExp(`device:${shas.before}`))
    assert.match(summarised.stdout, /reports\/20261009T080000Z\//)
    assert.equal(
      readFileSync(join(dir, 'docs/features.json'), 'utf8'),
      `${JSON.stringify(features, null, 2)}\n`,
      '--summary writes nothing'
    )

    const branchBefore = git(dir, 'rev-parse', 'device-results')
    const applied = run(dir, '--apply')
    assert.equal(applied.status, 0, applied.stderr)
    const written = JSON.parse(readFileSync(join(dir, 'docs/features.json'), 'utf8'))
    assert.equal(written.find((f: { id: string }) => f.id === 'M9-01').passes, true)
    assert.match(applied.stdout, new RegExp(`- DEVICE-RESULTS ${shas.before} complete`))
    assert.match(applied.stdout, new RegExp(`- PASSES M9-01 device:${shas.later}`))
    assert.equal(git(dir, 'rev-parse', 'device-results'), branchBefore, 'the branch is only read')
  })

  test('only a result for a commit before READY-FOR-DEVICE: no flip', () => {
    const { dir } = repository(['before'])
    run(dir, '--apply')
    const written = JSON.parse(readFileSync(join(dir, 'docs/features.json'), 'utf8'))
    assert.equal(written.find((f: { id: string }) => f.id === 'M9-01').passes, false)
  })

  test('an acceptance session on the branch flips its passes with --apply', () => {
    const { dir } = repository([], 0, {
      '2026-12-01': session([{ feature: 'M9-04', result: 'pass' }])
    })
    const applied = run(dir, '--apply')
    assert.equal(applied.status, 0, applied.stderr)
    const written = JSON.parse(readFileSync(join(dir, 'docs/features.json'), 'utf8'))
    assert.equal(written.find((f: { id: string }) => f.id === 'M9-04').passes, true)
    assert.match(
      applied.stdout,
      /- ACCEPTANCE-RESULTS 2026-12-01\n- PASSES M9-04 acceptance:2026-12-01/
    )
    assert.deepEqual(
      readBranch(dir, 'device-results').acceptanceResults.get('2026-12-01'),
      session([{ feature: 'M9-04', result: 'pass' }])
    )
  })

  test('readBranch finds the index, every summary, the bridge and the reports', () => {
    const { dir, shas } = repository(['ready'])
    const branch = readBranch(dir, 'device-results')
    assert.deepEqual(
      branch.index.map((e) => e.sha),
      [shas.ready]
    )
    assert.equal(branch.summaries.get(shas.ready)?.status, 'complete')
    assert.deepEqual(branch.bridges.get(shas.ready), { sanitizer: { withheld: [shas.ready] } })
    assert.equal(branch.status?.bridgeVersion, 1)
    assert.deepEqual(branch.reports, ['20261009T080000Z'])
    assert.deepEqual(branch.reportContents.get('20261009T080000Z'), [
      { name: null, files: ['report.json'], versions: null }
    ])
    assert.deepEqual(branch.acceptance, [])
  })

  test('readBranch reads a run published under its device beside the Nova run of that commit', () => {
    const { dir, shas } = repository(['ready'])
    git(dir, 'checkout', '-q', 'device-results')
    const key = `${shas.ready}@deck`
    write(dir, `results/${key}/summary.json`, JSON.stringify(summary('partial', allPass)))
    write(dir, `results/${key}/bridge.json`, JSON.stringify({ device: { profile: 'deck' } }))
    git(dir, 'add', '.')
    git(dir, 'commit', '-q', '-m', 'deck')
    git(dir, 'checkout', '-q', 'main')
    const branch = readBranch(dir, 'device-results')
    assert.equal(branch.summaries.get(shas.ready)?.status, 'complete')
    assert.equal(branch.summaries.get(key)?.status, 'partial')
    assert.deepEqual(branch.bridges.get(key), { device: { profile: 'deck' } })
  })

  test('readBranch reads the bridge status of each device, and --summary prints each', () => {
    const { dir } = repository(['ready'])
    git(dir, 'checkout', '-q', 'device-results')
    write(
      dir,
      'bridge/status@deck.json',
      JSON.stringify({ bridgeVersion: 2, lastSeen: '2026-10-09T11:00:00Z', lastSkip: 'busy' })
    )
    git(dir, 'add', '.')
    git(dir, 'commit', '-q', '-m', 'deck status')
    git(dir, 'checkout', '-q', 'main')
    const branch = readBranch(dir, 'device-results')
    assert.deepEqual(
      [...branch.statuses].map(([device, s]) => [device, s.bridgeVersion]),
      [
        ['nova', 1],
        ['deck', 2]
      ]
    )
    const summarised = run(dir, '--summary')
    assert.equal(summarised.status, 0, summarised.stderr)
    assert.match(summarised.stdout, /^Bridge: .*version 1 \(device: nova\)$/m)
    assert.match(summarised.stdout, /^Bridge: .*version 2, last skip: busy \(device: deck\)$/m)
  })

  test('with no device-results branch it says so and succeeds', () => {
    const dir = mkdtempSync(join(tmpdir(), 'device-results-'))
    scratch.push(dir)
    git(dir, 'init', '-q')
    const result = run(dir, '--summary')
    assert.equal(result.status, 0)
    assert.match(result.stdout, /No device results yet/)
  })

  test('a 60-result branch is read and summarised in under 10 seconds', () => {
    const { dir } = repository(['later'], 59)
    const started = performance.now()
    const result = run(dir, '--summary')
    const seconds = (performance.now() - started) / 1000
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /New results since the last ingestion: 60/)
    assert.ok(seconds < 10, `${seconds.toFixed(1)} s`)
  })
})
