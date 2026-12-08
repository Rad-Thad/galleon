#!/usr/bin/env node
//
// The guard on docs/features.json (CLAUDE.md, "Definition of done", item 9).
//
// The feature list is the contract the whole project is accepted against, and
// the agent is the only one editing it. So the list is held to rules a script
// can check rather than to good intentions: its shape, its dependency graph,
// its coverage of every requirement in the research, the catalogue its device
// checks come from, the names `.github/` must never use, and, on a pull
// request, that an existing feature changes only by its `passes` flag and only
// with the evidence its verification type asks for (docs/TESTING.md,
// "Verification types").
//
// The rules are pure functions over plain data, so the tests can feed them
// fixtures; the command at the bottom gathers that data from git.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const FIELDS = [
  'id',
  'milestone',
  'title',
  'description',
  'source',
  'acceptance',
  'verification',
  'depends_on',
  'passes'
]

/** What may not change once a feature exists: everything but `passes`. */
const FROZEN = FIELDS.filter((field) => field !== 'id' && field !== 'passes')

const VERIFICATIONS = ['ci', 'agent-screenshot', 'device', 'acceptance']

/** The checks that must pass in the same run as a device feature's own. */
export const SAFETY_CHECKS = ['safety.owner-state', 'safety.server-readonly']

/**
 * Checks about armadaOS itself (docs/TESTING.md, "armadaOS-only checks"): a
 * Deck run cannot decide them, so only a Nova run flips or reverts a feature
 * through them (ADR 0011, ADR 0014).
 */
export const ARMADA_ONLY_CHECKS = [
  'storage.sdcard',
  'power.read',
  'power.hint',
  'emulators.detected',
  'launch.armsx2',
  'exit.armsx2',
  'launch.melonds',
  'exit.melonds',
  'armsx2.pergame',
  'controllers.listed',
  'import.rommix',
  'argosy.shapes',
  'pairing.screen',
  'tune.snes',
  'tune.gba',
  'tune.gc',
  'tune.dc',
  'tune.nds',
  'aspect.psp',
  'pacing.60hz'
]

/** The device whose runs decide every check, and the one a run without a device came from. */
export const NOVA = 'nova'

/** Whether a run on `device` decides `check`. */
export function decidesOn(check, device) {
  return device === NOVA || !ARMADA_ONLY_CHECKS.includes(check)
}

/**
 * The folder a run is published in under `results/`: the commit alone for the
 * Nova, as before there were two devices, and `<sha>@<device>` for any other,
 * so a run of the same commit on each device keeps its own results.
 */
export function runKey(sha, device) {
  return device === NOVA ? sha : `${sha}@${device}`
}

/** A run key as `PASSES` and `DEVICE-RESULTS` lines carry it. */
export const RUN_KEY = '[0-9a-f]{40}(?:@[a-z]+)?'

/** The commit and the device a run key names. */
export function parseRunKey(key) {
  const [sha, device] = key.split('@')
  return { sha, device: device ?? NOVA }
}

/** A device-results JSON record's `device.profile`, or null. */
export function profileOf(record) {
  return typeof record?.device?.profile === 'string' && record.device.profile !== ''
    ? record.device.profile
    : null
}

/** Device statuses whose checks count (docs/TESTING.md, "summary.json"). */
export const COUNTING_STATUSES = ['complete', 'partial']

/**
 * Checks whose files the bridge must publish whole, by the folder of the
 * results they leave them in (docs/TESTING.md, `report.bundle`). The app can
 * only check what it wrote; whether the sanitiser kept all of it is on the
 * bridge's side, in `bridge.json`.
 */
export const PUBLISHED_WHOLE = { 'report.bundle': 'app/report.bundle/' }

/**
 * A summary's checks as the agent counts them, given the `bridge.json` beside
 * it: a pass of a check in `PUBLISHED_WHOLE` fails when the sanitiser withheld
 * or dropped any of its files, and is a skip when no sanitiser report says
 * either way.
 */
export function countedResults(summary, bridge) {
  const sanitizer = bridge?.sanitizer
  const kept = ['withheld', 'dropped'].map((key) => sanitizer?.[key])
  return (summary?.checks ?? []).map((check) => {
    const folder = PUBLISHED_WHOLE[check.id]
    if (folder === undefined || check.result !== 'pass') return check
    if (!kept.every(Array.isArray))
      return { ...check, result: 'skip', reason: 'no-sanitiser-report' }
    const lost = kept
      .flat()
      .filter((path) => typeof path === 'string' && path.startsWith(folder))
      .map((path) => path.slice(folder.length))
    return lost.length === 0
      ? check
      : { ...check, result: 'fail', reason: `sanitiser:${lost.join(',')}` }
  })
}

function range(prefix, last) {
  return Array.from({ length: last }, (_, index) => `${prefix}-${index + 1}`)
}

/** Every requirement the research names, each owed at least one feature. */
export const REQUIRED_SOURCES = [
  ...range('REQ', 19),
  ...range('PARITY', 48),
  ...range('BEYOND', 18)
]

/**
 * The `Device check` ids a feature's acceptance names. A line counts when it
 * starts with the fixed prefix, and every check it then names counts, since
 * one line may hold several (`Device check \`a\` and device check \`b\`: ...`).
 */
export function deviceChecks(feature) {
  return (Array.isArray(feature.acceptance) ? feature.acceptance : [])
    .map(String)
    .filter((line) => /^device check `/i.test(line))
    .flatMap((line) => [...line.matchAll(/device check `([^`]+)`/gi)].map((match) => match[1]))
}

/**
 * The check ids in docs/TESTING.md's catalogue table. A `<placeholder>` in an
 * id stands for one concrete segment, as in `launch.<emulator>`.
 */
export function catalogueIds(markdown) {
  const section = markdown.split(/^## Check catalogue\s*$/m)[1]?.split(/^## /m)[0] ?? ''
  return [...section.matchAll(/^\|\s*`([^`]+)`\s*\|/gm)].map((match) => match[1])
}

/**
 * The rows of docs/PLAN.md's Phase 0 caveat table, each with the feature ids
 * it names, so Gate 0's caveats stay traceable to work that exists (M1-01).
 */
export function caveatRows(markdown) {
  const section = markdown.split(
    /^\*\*Phase 0 caveats and the features that address them\*\*.*$/m
  )[1]
  if (section === undefined) return null
  const rows = section
    .split(/^---\s*$/m)[0]
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .slice(2)
  return rows.map((line) => {
    const cells = line.split('|').map((cell) => cell.trim())
    return { caveat: cells[1], ids: cells[2].match(/\bM\d+-\d+\b/g) ?? [] }
  })
}

/** What is wrong with the caveat table against the feature list. */
export function caveatErrors(rows, features) {
  if (rows === null) return ['docs/PLAN.md has no Phase 0 caveat table']
  const ids = new Set(features.map((feature) => feature.id))
  const errors = []
  if (rows.length === 0) errors.push('docs/PLAN.md: the Phase 0 caveat table has no rows')
  for (const row of rows) {
    if (row.ids.length === 0)
      errors.push(`docs/PLAN.md: the Phase 0 caveat "${row.caveat}" names no feature`)
    for (const id of row.ids)
      if (!ids.has(id))
        errors.push(`docs/PLAN.md: the Phase 0 caveat "${row.caveat}" names unknown ${id}`)
  }
  return errors
}

function inCatalogue(id, catalogue) {
  // A feature applied per system names the catalogue's own placeholder id,
  // since its concrete ids come from research done later.
  if (catalogue.includes(id)) return true
  return catalogue.some((entry) => {
    const pattern = entry
      .split(/<[^>]+>/)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('[a-z0-9-]+')
    return new RegExp(`^${pattern}$`).test(id)
  })
}

function isStringList(value) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item !== '')
}

function shapeErrors(feature, index) {
  const name = typeof feature?.id === 'string' ? feature.id : `feature #${index}`
  if (feature === null || typeof feature !== 'object' || Array.isArray(feature))
    return [`${name}: is not an object`]
  const errors = []
  for (const field of Object.keys(feature))
    if (!FIELDS.includes(field)) errors.push(`${name}: unknown field "${field}"`)
  for (const field of FIELDS)
    if (!(field in feature)) errors.push(`${name}: missing field "${field}"`)
  for (const field of ['id', 'milestone', 'title', 'description'])
    if (field in feature && (typeof feature[field] !== 'string' || feature[field] === ''))
      errors.push(`${name}: "${field}" must be a non-empty string`)
  for (const field of ['source', 'acceptance'])
    if (field in feature && (!isStringList(feature[field]) || feature[field].length === 0))
      errors.push(`${name}: "${field}" must be a non-empty list of strings`)
  if ('depends_on' in feature && !isStringList(feature.depends_on))
    errors.push(`${name}: "depends_on" must be a list of ids`)
  if ('verification' in feature && !VERIFICATIONS.includes(feature.verification))
    errors.push(
      `${name}: verification "${feature.verification}" is not one of ${VERIFICATIONS.join(', ')}`
    )
  if ('passes' in feature && typeof feature.passes !== 'boolean')
    errors.push(`${name}: "passes" must be true or false`)
  return errors
}

/** One dependency cycle, as the ids along it, or null when there is none. */
function findCycle(features) {
  const edges = new Map(features.map((feature) => [feature.id, feature.depends_on ?? []]))
  const state = new Map()
  const path = []
  const visit = (id) => {
    if (state.get(id) === 'done' || !edges.has(id)) return null
    if (state.get(id) === 'open') return [...path.slice(path.indexOf(id)), id]
    state.set(id, 'open')
    path.push(id)
    for (const next of edges.get(id)) {
      const cycle = visit(next)
      if (cycle) return cycle
    }
    path.pop()
    state.set(id, 'done')
    return null
  }
  for (const id of edges.keys()) {
    const cycle = visit(id)
    if (cycle) return cycle
  }
  return null
}

/**
 * Everything wrong with the list on its own: shape, ids, dependencies,
 * coverage, and the device checks against the catalogue.
 */
export function validate(features, { catalogue, required = REQUIRED_SOURCES }) {
  if (!Array.isArray(features)) return ['features.json is not a list']
  const errors = features.flatMap(shapeErrors)
  if (errors.length > 0) return errors

  const seen = new Set()
  for (const { id } of features) {
    if (seen.has(id)) errors.push(`${id}: the id is used more than once`)
    seen.add(id)
  }
  for (const feature of features)
    for (const dependency of feature.depends_on)
      if (!seen.has(dependency)) errors.push(`${feature.id}: depends on unknown "${dependency}"`)
  const cycle = findCycle(features)
  if (cycle) errors.push(`depends_on has a cycle: ${cycle.join(' -> ')}`)

  const sources = new Set(features.flatMap((feature) => feature.source))
  for (const item of required)
    if (!sources.has(item)) errors.push(`${item} is not in any feature's source`)

  for (const feature of features) {
    const checks = deviceChecks(feature)
    for (const check of checks)
      if (!inCatalogue(check, catalogue))
        errors.push(
          `${feature.id}: Device check \`${check}\` is not in docs/TESTING.md's catalogue`
        )
    if (feature.verification === 'device' && checks.length === 0)
      errors.push(`${feature.id}: a device feature names no Device check`)
  }
  return errors
}

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * What a pull request did to the features that already existed: every frozen
 * field it changed or feature it removed, as errors, and the ids it flipped
 * to passing, for `flipErrors`.
 */
export function compare(base, head) {
  const byId = new Map(head.map((feature) => [feature.id, feature]))
  const errors = []
  const flipped = []
  for (const before of base) {
    const after = byId.get(before.id)
    if (!after) {
      errors.push(`${before.id}: removed; features are never deleted`)
      continue
    }
    for (const field of FROZEN)
      if (!same(before[field], after[field]))
        errors.push(`${before.id}: "${field}" changed; only "passes" may change on a feature`)
    if (!before.passes && after.passes) flipped.push(after)
  }
  return { errors, flipped }
}

/**
 * Whether each flip to passing carries the evidence its verification type
 * asks for. `evidence` is what the command reads from git:
 *
 * - `progress`: the lines the pull request added to docs/PROGRESS.md;
 * - `summary(key)`: `results/<key>/summary.json` on device-results, or null,
 *   where the key is the run's (`runKey`: the commit, and the device unless
 *   it is the Nova);
 * - `bridge(key)`: the `bridge.json` beside it, or null;
 * - `acceptance(date)`: `acceptance/<date>/results.json` there, or null;
 * - `readyIsAncestor(id, sha)`: whether the commit that added
 *   `READY-FOR-DEVICE <id>` to docs/PROGRESS.md is an ancestor of `sha`.
 *
 * A `ci` or `agent-screenshot` flip has its proof in CI and the evaluator,
 * which no file records, so it only has to be named in the added entry.
 */
export function flipErrors(flipped, evidence) {
  const errors = []
  for (const feature of flipped) {
    const { id } = feature
    const quoted = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (feature.verification === 'device') {
      const claim = new RegExp(`PASSES ${quoted} device:(${RUN_KEY})(?![\\w@])`).exec(
        evidence.progress
      )
      if (!claim) {
        errors.push(`${id}: flipped without "PASSES ${id} device:<sha>" in the PROGRESS entry`)
        continue
      }
      const key = claim[1]
      const { sha } = parseRunKey(key)
      const summary = evidence.summary(key)
      if (!summary) {
        errors.push(`${id}: no results/${key}/summary.json on device-results`)
        continue
      }
      if (!COUNTING_STATUSES.includes(summary.status))
        errors.push(`${id}: the run for ${key} is "${summary.status}", which flips nothing`)
      const bridge = evidence.bridge(key)
      // The device: summary.json's, else bridge.json's, else the run key's (M9-03).
      const device = profileOf(summary) ?? profileOf(bridge) ?? parseRunKey(key).device
      const results = new Map(
        countedResults(summary, bridge).map((check) => [check.id, check.result])
      )
      for (const check of [...deviceChecks(feature), ...SAFETY_CHECKS])
        if (!decidesOn(check, device))
          errors.push(`${id}: ${check} is armadaOS-only, and ${key} ran on the ${device}`)
        else if (results.get(check) !== 'pass')
          errors.push(`${id}: ${check} is "${results.get(check) ?? 'absent'}" in ${key}, not pass`)
      if (!evidence.readyIsAncestor(id, sha))
        errors.push(
          `${id}: the commit adding "READY-FOR-DEVICE ${id}" is not an ancestor of ${sha}`
        )
    } else if (feature.verification === 'acceptance') {
      const claim = new RegExp(`PASSES ${quoted} acceptance:(\\d{4}-\\d{2}-\\d{2})\\b`).exec(
        evidence.progress
      )
      if (!claim) {
        errors.push(`${id}: flipped without "PASSES ${id} acceptance:<date>" in the PROGRESS entry`)
        continue
      }
      const items = evidence.acceptance(claim[1])?.items ?? []
      if (!items.some((item) => item.feature === id && item.result === 'pass'))
        errors.push(`${id}: acceptance/${claim[1]}/results.json has no pass for it`)
    } else if (!new RegExp(`\\b${quoted}\\b`).test(evidence.progress)) {
      errors.push(`${id}: flipped without being named in the PROGRESS entry`)
    }
  }
  return errors
}

/**
 * Names that belong to the earlier plan's dispatch trigger and tester sign-in.
 * Nothing in `.github/` may use them: there is no Routine trigger and no
 * repository secret (M0-16), so a reference is either dead or a way in.
 */
export const FORBIDDEN_IN_GITHUB = ['ROUTINE_FIRE_URL', 'ROUTINE_FIRE_TOKEN', 'TESTER_LOGIN']

/** Every file under `.github/` that names one of `FORBIDDEN_IN_GITHUB`. */
export function forbiddenNames(files) {
  return files.flatMap(({ path, text }) =>
    FORBIDDEN_IN_GITHUB.filter((name) => text.includes(name)).map(
      (name) => `${path}: names ${name}; nothing in .github/ may`
    )
  )
}

/**
 * How long before a pull request opens its PROGRESS.md entry may be dated. An
 * entry is dated when it is written, just before its pull request opens, so the
 * grace only covers committing, checking and pushing in between.
 */
export const PROGRESS_GRACE_HOURS = 3

/** Authors whose pull requests nobody here writes, and so carry no entry. */
const GENERATED_AUTHORS = new Set(['dependabot[bot]'])

const ENTRY_HEADING = /^## (\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2}) UTC session /

/**
 * A pull request appends a PROGRESS.md entry dated within its lifetime: from
 * the session that opened it until the check runs (M0-18). `added` is what it
 * added to the file; `opened` and `now` are ISO timestamps.
 */
export function progressEntryErrors(added, { opened, now, author }) {
  if (GENERATED_AUTHORS.has(author)) return []
  const earliest = Date.parse(opened) - PROGRESS_GRACE_HOURS * 3_600_000
  // Headings are written to the minute, so the minute being checked counts.
  const latest = Date.parse(now) + 60_000
  const dates = added
    .split('\n')
    .map((line) => ENTRY_HEADING.exec(line))
    .filter(Boolean)
    .map(([, day, hour, minute]) => Date.parse(`${day}T${hour}:${minute}:00Z`))
  if (dates.length === 0)
    return [
      'docs/PROGRESS.md gains no "## <YYYY-MM-DD HH:MM> UTC session" entry in this pull request'
    ]
  if (!dates.some((date) => date >= earliest && date <= latest))
    return [
      `no PROGRESS.md entry this pull request adds is dated between ${new Date(earliest).toISOString()} and ${new Date(now).toISOString()}`
    ]
  return []
}

/** Lines of `after` that `before` does not have: what an append-only file gained. */
export function addedLines(before, after) {
  const left = new Map()
  for (const line of before.split('\n')) left.set(line, (left.get(line) ?? 0) + 1)
  return after
    .split('\n')
    .filter((line) => {
      const count = left.get(line) ?? 0
      if (count === 0) return true
      left.set(line, count - 1)
      return false
    })
    .join('\n')
}

/**
 * Room for what git prints: docs/PROGRESS.md alone outgrows Node's default
 * buffer, and a base read that fails would count every line of it as added.
 */
const GIT_OUTPUT_BYTES = 256 * 1024 * 1024

function git(...args) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: GIT_OUTPUT_BYTES,
    stdio: ['ignore', 'pipe', 'pipe']
  })
}

/** What git prints for `args`, or null when it fails. */
export function tryGit(...args) {
  try {
    return git(...args)
  } catch {
    return null
  }
}

/**
 * Whether `line` of docs/PROGRESS.md is the `READY-FOR-DEVICE <id>` marker:
 * the entry's `Device / acceptance:` field opening with it, or a bullet of
 * its own, alone or in a list of markers (a pull request may carry several
 * features). Prose that only names the marker ("then READY-FOR-DEVICE <id>",
 * "not READY-FOR-DEVICE until ...") is a plan, and the build it lands in
 * does not carry the feature.
 */
export function isReadyMarker(line, id) {
  const quoted = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const aside = String.raw`(?:\s*\((?:[^()]|\([^()]*\))*\))?`
  const earlier = String.raw`(?:\`?READY-FOR-DEVICE [\w-]+\`?${aside},\s+(?:and\s+)?)*`
  return new RegExp(
    String.raw`^\s*[-*]\s+(?:Device / acceptance:\s+)?${earlier}\`?READY-FOR-DEVICE ${quoted}(?![\w-])`
  ).test(line)
}

/**
 * Whether the commit that added the `READY-FOR-DEVICE <id>` marker (see
 * `isReadyMarker`) to docs/PROGRESS.md is an ancestor of `sha`, in the
 * repository at `cwd`. The adding commit is the oldest whose diff adds a
 * marker line.
 */
export function readyIsAncestor(id, sha, cwd) {
  const run = (...args) => {
    try {
      return execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe']
      })
    } catch {
      return null
    }
  }
  const literal = `READY-FOR-DEVICE ${id}`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const candidates = (run('log', '--format=%H', `-G${literal}`, '--', 'docs/PROGRESS.md') ?? '')
    .trim()
    .split('\n')
    .filter(Boolean)
    .toReversed()
  const ready = candidates.find((commit) =>
    (run('show', '--format=', '--unified=0', commit, '--', 'docs/PROGRESS.md') ?? '')
      .split('\n')
      .some(
        (line) =>
          line.startsWith('+') && !line.startsWith('+++') && isReadyMarker(line.slice(1), id)
      )
  )
  return Boolean(ready) && run('merge-base', '--is-ancestor', ready, sha) !== null
}

function showJson(ref, path) {
  const text = tryGit('show', `${ref}:${path}`)
  return text === null ? null : JSON.parse(text)
}

/**
 * `--base <ref>` compares against that ref (CI passes the pull request's base
 * branch, fetched); with no base only the list itself is checked. With
 * `--opened <iso>` (and `--author <login>`), CI also holds the pull request to
 * a PROGRESS.md entry of its own.
 */
function main(argv) {
  const root = new URL('../../', import.meta.url)
  const base = argv[argv.indexOf('--base') + 1]
  const head = JSON.parse(readFileSync(new URL('docs/features.json', root), 'utf8'))
  const catalogue = catalogueIds(readFileSync(new URL('docs/TESTING.md', root), 'utf8'))

  const errors = validate(head, { catalogue })
  errors.push(
    ...caveatErrors(caveatRows(readFileSync(new URL('docs/PLAN.md', root), 'utf8')), head)
  )
  const github = fileURLToPath(new URL('.github/', root))
  errors.push(
    ...forbiddenNames(
      (existsSync(github) ? readdirSync(github, { recursive: true }) : [])
        .map((path) => join('.github', String(path)))
        .filter((path) => statSync(fileURLToPath(new URL(path, root))).isFile())
        .map((path) => ({ path, text: readFileSync(new URL(path, root), 'utf8') }))
    )
  )
  if (argv.includes('--base') && errors.length === 0) {
    const before = showJson(base, 'docs/features.json')
    // A base that cannot be read would make every feature look new.
    if (!before) errors.push(`cannot read docs/features.json at ${base}`)
    const { errors: changes, flipped } = compare(before ?? [], head)
    errors.push(...changes)
    const progress = addedLines(
      tryGit('show', `${base}:docs/PROGRESS.md`) ?? '',
      readFileSync(new URL('docs/PROGRESS.md', root), 'utf8')
    )
    if (argv.includes('--opened'))
      errors.push(
        ...progressEntryErrors(progress, {
          opened: argv[argv.indexOf('--opened') + 1],
          now: new Date().toISOString(),
          author: argv.includes('--author') ? argv[argv.indexOf('--author') + 1] : undefined
        })
      )
    if (flipped.length > 0) {
      const results = 'refs/remotes/origin/device-results'
      if (flipped.some((feature) => feature.verification !== 'ci')) {
        tryGit('fetch', '--no-tags', '--depth=1', 'origin', `+device-results:${results}`)
        // Ancestry needs the history a shallow checkout leaves out.
        if (git('rev-parse', '--is-shallow-repository').trim() === 'true')
          tryGit('fetch', '--no-tags', '--unshallow', 'origin')
      }
      errors.push(
        ...flipErrors(flipped, {
          progress,
          summary: (key) => showJson(results, `results/${key}/summary.json`),
          bridge: (key) => showJson(results, `results/${key}/bridge.json`),
          acceptance: (date) => showJson(results, `acceptance/${date}/results.json`),
          readyIsAncestor: (id, sha) => readyIsAncestor(id, sha)
        })
      )
    }
  }

  for (const error of errors) console.error(`features-check: ${error}`)
  if (errors.length > 0) process.exit(1)
  console.log(`features-check: ${head.length} features, all rules hold`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2))
