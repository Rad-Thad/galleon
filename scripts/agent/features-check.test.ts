import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { after, describe, test } from 'node:test'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  addedLines,
  ARMADA_ONLY_CHECKS,
  catalogueIds,
  caveatErrors,
  caveatRows,
  compare,
  flipErrors,
  forbiddenNames,
  isReadyMarker,
  PROGRESS_GRACE_HOURS,
  progressEntryErrors,
  readyIsAncestor,
  REQUIRED_SOURCES,
  validate
} from './features-check.mjs'

/**
 * The guard on docs/features.json. Each rule has a fixture in
 * fixtures/features-check/ that breaks it and says what the guard must answer;
 * `valid.json` keeps every rule, flips included, and must draw no complaint.
 */

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')
const fixtures = join(here, 'fixtures', 'features-check')

interface Fixture {
  rule: string
  catalogue: string[]
  required?: string[]
  base?: Record<string, unknown>[]
  head: Record<string, unknown>[]
  progress?: string
  summaries?: Record<string, { status?: string; checks?: { id: string; result: string }[] }>
  bridges?: Record<string, unknown>
  acceptance?: Record<string, { items?: { feature: string; result: string }[] }>
  ancestors?: string[]
  expect: string[]
}

/** What the guard says about a fixture, the way the command would. */
function judge(fixture: Fixture): string[] {
  const errors = validate(fixture.head, {
    catalogue: fixture.catalogue,
    ...(fixture.required ? { required: fixture.required } : {})
  })
  if (errors.length > 0 || !fixture.base) return errors
  const { errors: changes, flipped } = compare(fixture.base, fixture.head)
  return [
    ...changes,
    ...flipErrors(flipped, {
      progress: fixture.progress ?? '',
      summary: (sha) => fixture.summaries?.[sha] ?? null,
      bridge: (sha) => fixture.bridges?.[sha] ?? null,
      acceptance: (date) => fixture.acceptance?.[date] ?? null,
      readyIsAncestor: (id, sha) => (fixture.ancestors ?? []).includes(`${id}@${sha}`)
    })
  ]
}

describe('the feature list guard, rule by rule', () => {
  for (const name of readdirSync(fixtures).sort()) {
    const fixture = JSON.parse(readFileSync(join(fixtures, name), 'utf8')) as Fixture
    test(`${name}: ${fixture.rule}`, () => {
      const errors = judge(fixture)
      assert.equal(errors.length, fixture.expect.length, errors.join('\n'))
      for (const expected of fixture.expect)
        assert.ok(
          errors.some((error) => error.includes(expected)),
          `expected "${expected}" among:\n${errors.join('\n')}`
        )
    })
  }
})

describe('device flips from two devices', () => {
  const sha = 'a'.repeat(40)
  const safe = [
    { id: 'safety.owner-state', result: 'pass' },
    { id: 'safety.server-readonly', result: 'pass' }
  ]
  const device = (id: string, check: string) => ({
    id,
    verification: 'device',
    acceptance: [`Device check \`${check}\`: it works.`]
  })
  /** flipErrors over one run published under `key`, whose bridge.json names `profile`. */
  const errorsFor = (
    flipped: Record<string, unknown>,
    claim: string,
    key: string,
    profile: string
  ) =>
    flipErrors([flipped], {
      progress: `- PASSES ${flipped.id} device:${claim}`,
      summary: (k) =>
        k === key
          ? {
              status: 'complete',
              checks: [
                ...safe,
                { id: 'x.one', result: 'pass' },
                { id: 'storage.sdcard', result: 'pass' },
                { id: 'argosy.shapes', result: 'pass' }
              ]
            }
          : null,
      bridge: (k) => (k === key ? { device: { profile } } : null),
      acceptance: () => null,
      readyIsAncestor: (_id, s) => s === sha
    })

  test("a Deck run's key reads the Deck's folder and asks ancestry of its commit", () => {
    assert.deepEqual(errorsFor(device('M1-01', 'x.one'), `${sha}@deck`, `${sha}@deck`, 'deck'), [])
    assert.deepEqual(
      errorsFor(device('M1-01', 'x.one'), sha, `${sha}@deck`, 'deck'),
      [`M1-01: no results/${sha}/summary.json on device-results`],
      'the bare commit is the Nova run, which is not there'
    )
  })

  test('an armadaOS-only check flips only from a Nova run', () => {
    assert.deepEqual(errorsFor(device('M1-10', 'storage.sdcard'), sha, sha, 'nova'), [])
    assert.deepEqual(
      errorsFor(device('M1-10', 'storage.sdcard'), `${sha}@deck`, `${sha}@deck`, 'deck'),
      [`M1-10: storage.sdcard is armadaOS-only, and ${sha}@deck ran on the deck`]
    )
  })

  test("argosy.shapes is the Nova's to decide: the Deck's sign-in cannot list devices (ADR 0014)", () => {
    assert.deepEqual(errorsFor(device('M2-02', 'argosy.shapes'), sha, sha, 'nova'), [])
    assert.deepEqual(
      errorsFor(device('M2-02', 'argosy.shapes'), `${sha}@deck`, `${sha}@deck`, 'deck'),
      [`M2-02: argosy.shapes is armadaOS-only, and ${sha}@deck ran on the deck`]
    )
  })

  test("the device is summary.json's, else bridge.json's, else the run key's", () => {
    const flip = device('M1-10', 'storage.sdcard')
    const checks = [...safe, { id: 'storage.sdcard', result: 'pass' }]
    const errors = (summaryDevice: string | null, bridgeDevice: string | null, key: string) =>
      flipErrors([flip], {
        progress: `- PASSES M1-10 device:${key}`,
        summary: (k) =>
          k === key
            ? {
                status: 'complete',
                checks,
                ...(summaryDevice === null ? {} : { device: { profile: summaryDevice } })
              }
            : null,
        bridge: (k) =>
          k === key && bridgeDevice !== null ? { device: { profile: bridgeDevice } } : null,
        acceptance: () => null,
        readyIsAncestor: () => true
      })
    const deckRefused = [`M1-10: storage.sdcard is armadaOS-only, and ${sha} ran on the deck`]
    assert.deepEqual(errors('deck', 'nova', sha), deckRefused, "summary.json's device first")
    assert.deepEqual(errors('nova', 'deck', sha), [])
    assert.deepEqual(errors(null, 'deck', sha), deckRefused, "then bridge.json's")
    assert.deepEqual(errors(null, null, sha), [], "then the run key's")
    assert.deepEqual(errors(null, null, `${sha}@deck`), [
      `M1-10: storage.sdcard is armadaOS-only, and ${sha}@deck ran on the deck`
    ])
  })

  test("the armadaOS-only list is TESTING.md's", () => {
    const testing = readFileSync(join(root, 'docs', 'TESTING.md'), 'utf8')
    const section = /^### armadaOS-only checks\n([\s\S]*?)(?=^#)/m.exec(testing)?.[1]
    assert.ok(section !== undefined, 'TESTING.md has an armadaOS-only checks section')
    const listed = section
      .split('\n')
      .filter((line) => line.startsWith('- '))
      .flatMap((line) => [...line.matchAll(/`([a-z0-9]+\.[a-z0-9.@-]+)`/g)].map((m) => m[1]))
    assert.deepEqual([...new Set(listed)].sort(), [...ARMADA_ONLY_CHECKS].sort())
  })
})

describe('the guard’s readings', () => {
  test('owes a feature to every REQ, PARITY and BEYOND item the research names', () => {
    assert.equal(REQUIRED_SOURCES.length, 19 + 48 + 18)
    assert.ok(REQUIRED_SOURCES.includes('PARITY-48') && REQUIRED_SOURCES.includes('BEYOND-18'))
  })

  test('reads the check catalogue out of TESTING.md, placeholders and all', () => {
    const ids = catalogueIds(readFileSync(join(root, 'docs', 'TESTING.md'), 'utf8'))
    for (const id of ['harness.run', 'safety.owner-state', 'launch.<emulator>', 'gate1.summary'])
      assert.ok(ids.includes(id), id)
    assert.ok(!ids.includes('Check id'), 'not the header row')
  })

  test("reads PLAN.md's Phase 0 caveat table, and every row names features that exist", () => {
    const plan = readFileSync(join(root, 'docs', 'PLAN.md'), 'utf8')
    const rows = caveatRows(plan)
    assert.ok(rows !== null && rows.length >= 12, 'every caveat row, not the header')
    assert.deepEqual(rows?.find((row) => row.caveat.startsWith('Credentials'))?.ids, ['M1-24'])
    const features = JSON.parse(readFileSync(join(root, 'docs', 'features.json'), 'utf8'))
    assert.deepEqual(caveatErrors(rows, features), [])
  })

  test('a caveat naming no feature or an unknown one, or no table at all, is an error', () => {
    const table = [
      '**Phase 0 caveats and the features that address them** (checked):',
      '',
      '| Caveat | Feature(s) |',
      '| ------ | ---------- |',
      '| Icons 404 | M1-26, M9-99 |',
      '| Lag | none yet |',
      '',
      '---',
      '| Not | M7-77 |'
    ].join('\n')
    assert.deepEqual(caveatErrors(caveatRows(table), [{ id: 'M1-26' }]), [
      'docs/PLAN.md: the Phase 0 caveat "Icons 404" names unknown M9-99',
      'docs/PLAN.md: the Phase 0 caveat "Lag" names no feature'
    ])
    assert.deepEqual(caveatErrors(caveatRows('# Plan'), []), [
      'docs/PLAN.md has no Phase 0 caveat table'
    ])
  })

  test('takes what an append-only file gained, repeated lines included', () => {
    assert.equal(addedLines('a\n- none\nb', 'a\n- none\nb\n- none\nc'), '- none\nc')
  })

  test('refuses the earlier plan’s trigger and sign-in names anywhere in .github/', () => {
    assert.deepEqual(
      forbiddenNames([
        { path: '.github/workflows/a.yml', text: 'url: ${{ secrets.ROUTINE_FIRE_URL }}' },
        { path: '.github/labels.yml', text: '- name: flaky' },
        { path: '.github/ISSUE_TEMPLATE/b.yml', text: 'TESTER_LOGIN and ROUTINE_FIRE_TOKEN' }
      ]),
      [
        '.github/workflows/a.yml: names ROUTINE_FIRE_URL; nothing in .github/ may',
        '.github/ISSUE_TEMPLATE/b.yml: names ROUTINE_FIRE_TOKEN; nothing in .github/ may',
        '.github/ISSUE_TEMPLATE/b.yml: names TESTER_LOGIN; nothing in .github/ may'
      ]
    )
  })

  test('passes the real feature list and the real .github/', () => {
    const run = spawnSync(process.execPath, [join(here, 'features-check.mjs')], {
      cwd: root,
      encoding: 'utf8'
    })
    assert.equal(run.status, 0, run.stderr)
  })
})

const scratches: string[] = []
after(() => {
  for (const dir of scratches.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** Git in a throwaway repository, deaf to the caller's own `GIT_*` settings. */
function repository(): { dir: string; git: (...args: string[]) => string } {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-features-check-'))
  scratches.push(dir)
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))
  )
  const git = (...args: string[]): string => {
    const run = spawnSync('git', args, { cwd: dir, encoding: 'utf8', env })
    assert.equal(run.status, 0, run.stderr)
    return run.stdout.trim()
  }
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'test@example.invalid')
  git('config', 'user.name', 'test')
  mkdirSync(join(dir, 'scripts', 'agent'), { recursive: true })
  mkdirSync(join(dir, 'docs'))
  copyFileSync(
    join(here, 'features-check.mjs'),
    join(dir, 'scripts', 'agent', 'features-check.mjs')
  )
  writeFileSync(
    join(dir, 'docs', 'TESTING.md'),
    '## Check catalogue\n\n| Check id | Passes when |\n| --- | --- |\n| `launch.<emulator>` | x |\n| `safety.owner-state` | x |\n| `safety.server-readonly` | x |\n'
  )
  writeFileSync(
    join(dir, 'docs', 'PLAN.md'),
    '**Phase 0 caveats and the features that address them**\n\n| Caveat | Feature(s) |\n| --- | --- |\n| A caveat | M1-01 |\n'
  )
  return { dir, git }
}

function write(dir: string, features: unknown[], progress: string): void {
  writeFileSync(join(dir, 'docs', 'features.json'), JSON.stringify(features))
  writeFileSync(join(dir, 'docs', 'PROGRESS.md'), progress)
}

function feature(id: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    milestone: 'M1',
    title: id,
    description: id,
    source: REQUIRED_SOURCES,
    acceptance: ['Device check `launch.retroarch`: it starts.'],
    verification: 'device',
    depends_on: [],
    passes: false,
    ...fields
  }
}

describe('the command, against a repository', () => {
  test('a base PROGRESS.md larger than a default buffer is read, not taken as empty', () => {
    const { dir, git } = repository()
    // Past Node's default exec buffer, with an earlier entry's claim for a run
    // device-results does not hold: read as added, it would be the one checked.
    const history =
      `# Progress\n\n- PASSES M1-01 device:${'b'.repeat(40)}\n${'x'.repeat(120)}\n`.padEnd(
        2 * 1024 * 1024,
        'y'
      )
    write(dir, [feature('M1-01')], `${history}\n- READY-FOR-DEVICE M1-01\n`)
    git('add', '.')
    git('commit', '-qm', 'base')
    const tested = git('rev-parse', 'HEAD')
    git('checkout', '-q', '--orphan', 'results')
    git('rm', '-rqf', '.')
    mkdirSync(join(dir, 'results', tested), { recursive: true })
    const checks = ['launch.retroarch', 'safety.owner-state', 'safety.server-readonly']
    writeFileSync(
      join(dir, 'results', tested, 'summary.json'),
      JSON.stringify({ status: 'complete', checks: checks.map((id) => ({ id, result: 'pass' })) })
    )
    git('add', '.')
    git('commit', '-qm', 'results')
    git('update-ref', 'refs/remotes/origin/device-results', 'HEAD')
    git('checkout', '-q', 'main')
    git('branch', 'base', tested)
    write(
      dir,
      [feature('M1-01', { passes: true })],
      `${history}\n- READY-FOR-DEVICE M1-01\n- PASSES M1-01 device:${tested}\n`
    )
    const flip = spawnSync(
      process.execPath,
      ['scripts/agent/features-check.mjs', '--base', 'base'],
      {
        cwd: dir,
        encoding: 'utf8',
        env: Object.fromEntries(
          Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))
        )
      }
    )
    assert.equal(flip.status, 0, String(flip.stderr))
  })

  test('reads the base, device-results and the history the way a pull request has them', () => {
    const { dir, git } = repository()
    write(dir, [feature('M1-01')], '# Progress\n')
    git('add', '.')
    git('commit', '-qm', 'base')
    write(dir, [feature('M1-01')], '# Progress\n\n- READY-FOR-DEVICE M1-01\n')
    git('commit', '-qam', 'ready')
    const tested = git('rev-parse', 'HEAD')

    // The bridge's results for that build, on a branch of their own.
    git('checkout', '-q', '--orphan', 'results')
    git('rm', '-rqf', '.')
    mkdirSync(join(dir, 'results', tested), { recursive: true })
    const checks = ['launch.retroarch', 'safety.owner-state', 'safety.server-readonly']
    writeFileSync(
      join(dir, 'results', tested, 'summary.json'),
      JSON.stringify({ status: 'complete', checks: checks.map((id) => ({ id, result: 'pass' })) })
    )
    git('add', '.')
    git('commit', '-qm', 'results')
    git('update-ref', 'refs/remotes/origin/device-results', 'HEAD')
    git('checkout', '-q', 'main')
    git('branch', 'base', tested)

    const run = (): ReturnType<typeof spawnSync> =>
      spawnSync(process.execPath, ['scripts/agent/features-check.mjs', '--base', 'base'], {
        cwd: dir,
        encoding: 'utf8',
        env: Object.fromEntries(
          Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))
        )
      })

    write(
      dir,
      [feature('M1-01', { passes: true })],
      `# Progress\n\n- READY-FOR-DEVICE M1-01\n- PASSES M1-01 device:${tested}\n`
    )
    const flip = run()
    assert.equal(flip.status, 0, String(flip.stderr))

    write(
      dir,
      [feature('M1-01', { passes: true, title: 'Renamed' })],
      `# Progress\n\n- READY-FOR-DEVICE M1-01\n- PASSES M1-01 device:${'b'.repeat(40)}\n`
    )
    const refused = run()
    assert.equal(refused.status, 1)
    assert.match(String(refused.stderr), /M1-01: "title" changed/)
    assert.match(String(refused.stderr), /no results\/b{40}\/summary\.json/)

    const lost = spawnSync(
      process.execPath,
      ['scripts/agent/features-check.mjs', '--base', 'no-such-ref'],
      { cwd: dir, encoding: 'utf8' }
    )
    assert.equal(lost.status, 1, 'a base it cannot read is not a list with nothing in it')
    assert.match(String(lost.stderr), /cannot read docs\/features\.json at no-such-ref/)

    // As CI runs it on a pull request: the entries above carry no dated
    // heading, so the pull request has not written its own.
    const undated = spawnSync(
      process.execPath,
      ['scripts/agent/features-check.mjs', '--base', 'base', '--opened', new Date().toISOString()],
      { cwd: dir, encoding: 'utf8' }
    )
    assert.equal(undated.status, 1)
    assert.match(String(undated.stderr), /gains no "## <YYYY-MM-DD HH:MM> UTC session" entry/)
  })
})

describe('every pull request writes its own PROGRESS entry', () => {
  const opened = '2026-10-09T08:48:00Z'
  const now = '2026-10-09T09:30:00Z'
  const entry = (stamp: string) =>
    `\n## ${stamp} UTC session cloud (routine run)\n\n- Worked on: M0-18\n`

  test('an entry written in the session that opened it passes', () => {
    assert.deepEqual(progressEntryErrors(entry('2026-10-09 08:47'), { opened, now }), [])
    assert.deepEqual(progressEntryErrors(entry('2026-10-09 09:30'), { opened, now }), [])
  })

  test('no entry, or only one from another time, fails', () => {
    assert.match(progressEntryErrors('- a bullet\n', { opened, now })[0], /gains no/)
    const stale = `2026-10-09 ${String(8 - PROGRESS_GRACE_HOURS - 1).padStart(2, '0')}:00`
    assert.match(progressEntryErrors(entry(stale), { opened, now })[0], /no PROGRESS.md entry/)
    assert.match(
      progressEntryErrors(entry('2026-10-09 09:45'), { opened, now })[0],
      /no PROGRESS.md entry/,
      'an entry dated after the check is not one written yet'
    )
  })

  test('the template heading and a bullet that looks like a date do not count', () => {
    const template =
      '## <YYYY-MM-DD HH:MM UTC> session local (interactive)\n- 2026-10-09 08:50 UTC session\n'
    assert.match(progressEntryErrors(template, { opened, now })[0], /gains no/)
  })

  test("Dependabot's pull requests carry none", () => {
    assert.deepEqual(progressEntryErrors('', { opened, now, author: 'dependabot[bot]' }), [])
  })
})

describe('which PROGRESS line marks a feature ready for the device', () => {
  test('the Device / acceptance field or a bullet of its own', () => {
    assert.ok(
      isReadyMarker('- Device / acceptance: READY-FOR-DEVICE M3-03 (`focus.suspend`).', 'M3-03')
    )
    assert.ok(isReadyMarker('- READY-FOR-DEVICE M1-10', 'M1-10'))
    assert.ok(isReadyMarker('  - Device / acceptance: `READY-FOR-DEVICE M1-10`', 'M1-10'))
  })

  test('each marker of a list on one line', () => {
    const list =
      '- Device / acceptance: READY-FOR-DEVICE M1-04, READY-FOR-DEVICE M1-05, READY-FOR-DEVICE M1-06. The next nightly.'
    for (const id of ['M1-04', 'M1-05', 'M1-06']) assert.ok(isReadyMarker(list, id), id)
    const asides =
      "- Device / acceptance: READY-FOR-DEVICE M1-08 (the cause of `launch.retroarch`'s skip, (once)), READY-FOR-DEVICE M1-11 (`exit.dolphin`)."
    assert.ok(isReadyMarker(asides, 'M1-08'))
    assert.ok(isReadyMarker(asides, 'M1-11'))
    assert.ok(isReadyMarker('- READY-FOR-DEVICE M1-04 and READY-FOR-DEVICE M1-05', 'M1-04'))
    assert.equal(
      isReadyMarker(
        '- Device / acceptance: READY-FOR-DEVICE M1-04, then READY-FOR-DEVICE M1-05.',
        'M1-05'
      ),
      false
    )
  })

  test('prose that names the marker as a plan is not one', () => {
    for (const line of [
      '- Next: M3-03 part 3c, the screenshot, then READY-FOR-DEVICE M3-03.',
      '- Device / acceptance: none yet; M1-27 is not READY-FOR-DEVICE until `idle` runs.',
      '- Device / acceptance: none yet. Still to do for READY-FOR-DEVICE M1-03: a payload.',
      '  - then READY-FOR-DEVICE M1-13.',
      'READY-FOR-DEVICE M1-10'
    ])
      assert.equal(isReadyMarker(line, line.match(/M\d-\d\d/)?.[0] ?? 'M1-10'), false, line)
  })

  test('another id is not this one', () => {
    assert.equal(isReadyMarker('- READY-FOR-DEVICE M1-100', 'M1-10'), false)
    assert.equal(isReadyMarker('- READY-FOR-DEVICE M1-1', 'M1-10'), false)
  })

  test('readyIsAncestor dates the feature from its marker, not from an earlier mention', () => {
    const { dir, git } = repository()
    write(dir, [feature('M1-01')], '# Progress\n')
    git('add', '.')
    git('commit', '-qm', 'base')
    write(dir, [feature('M1-01')], '# Progress\n\n- Next: part 2, then READY-FOR-DEVICE M1-01.\n')
    git('commit', '-qam', 'planned')
    const planned = git('rev-parse', 'HEAD')
    assert.equal(readyIsAncestor('M1-01', planned, dir), false)
    write(
      dir,
      [feature('M1-01')],
      '# Progress\n\n- Next: part 2, then READY-FOR-DEVICE M1-01.\n\n- Device / acceptance: READY-FOR-DEVICE M1-01.\n'
    )
    git('commit', '-qam', 'ready')
    const ready = git('rev-parse', 'HEAD')
    assert.equal(readyIsAncestor('M1-01', planned, dir), false)
    assert.equal(readyIsAncestor('M1-01', ready, dir), true)
    assert.equal(readyIsAncestor('M1-02', ready, dir), false)
  })
})
