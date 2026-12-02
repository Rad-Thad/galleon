#!/usr/bin/env node
//
// What the test devices said since the last session read it, and what that
// changes in the plan (CLAUDE.md, "Device results"; docs/TESTING.md, "How a
// device feature passes").
//
// `--summary` prints, in the order a session must act on them: safety
// failures, checks that newly fail, checks that newly pass with the features
// they complete, new problem reports and acceptance results, and how long ago
// each device's bridge was last seen. `--apply` also makes the changes: `passes` flips
// in docs/features.json, one `regression` issue per feature that failed again
// and per failed safety check, and the PROGRESS.md lines that record it all.
//
// A run is compared for regressions only with earlier runs of the same device
// (ADR 0011): the Deck and the Nova differ in what they can pass, so the first
// run on one device is a new baseline, not a regression of the other's. The
// device is the `device.profile` its `summary.json` records, else the one the
// bridge records in `bridge.json`; a run from before bridges recorded one came
// from the Nova. Each check is compared with the newest earlier run of that
// device that decided it (pass, fail or error), so a run that skipped or left
// out the check between them hides nothing. A passing feature goes back to
// false on a failing check only when that device passed the check when it last
// decided it, or when that device's run is the one that made the feature pass
// (its `PASSES <id> device:<run>` line; a pass with no such line is the
// Nova's): a check another device passed and this one never did is a
// difference between the devices. The armadaOS-only checks
// (`ARMADA_ONLY_CHECKS`) flip and revert features only from a Nova run.
//
// Each bridge publishes its own status (`bridge/status.json` for the Nova,
// `bridge/status@<device>.json` for any other), so each device is seen, or
// missed, on its own.
//
// A run is known by its key (`runKey`): its commit, plus `@<device>` for any
// device but the Nova, which is also the folder it is published in. The Deck
// and the Nova test the same nightly, so the commit alone would take one
// device's run for the other's.
//
// "Since the last session" is every run whose key no
// `DEVICE-RESULTS <key> <status>` line in docs/PROGRESS.md names yet, every
// run whose status now is none its lines recorded (the bridge runs a commit
// again over a run that counted nothing, replacing its folder and index
// entry, so a skip can become an error and an error a complete run),
// every problem report no `DEVICE-REPORT` line names, and every acceptance
// session no `ACCEPTANCE-RESULTS <date>` line names.
//
// An acceptance session's `results.json` (docs/TESTING.md, "The acceptance
// session") decides `acceptance` features: one with an item marked pass and
// none marked fail passes, one with a failed item goes back to false, and
// every failed item, informational ones included, becomes a bug.
//
// device-results is the bridge's branch: this reads it and never writes it.
// The rules are pure functions over plain data, so the tests can feed them
// fixtures; the command at the bottom gathers that data from git.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  COUNTING_STATUSES,
  NOVA,
  RUN_KEY,
  SAFETY_CHECKS,
  countedResults,
  decidesOn,
  deviceChecks,
  parseRunKey,
  profileOf,
  readyIsAncestor,
  runKey
} from './features-check.mjs'

const FAILING = ['fail', 'error']

/** A status a `DEVICE-RESULTS` line can record, so ingestion can tell it was seen. */
const RECORDABLE_STATUS = /^[a-z][a-z-]*$/

/** The acceptance sessions PROGRESS.md records as ingested. */
export function ingestedDates(progress) {
  return new Set(
    [...progress.matchAll(/\bACCEPTANCE-RESULTS (\d{4}-\d{2}-\d{2})\b/g)].map((m) => m[1])
  )
}

/** Whether `results.json` has the shape docs/TESTING.md gives it. */
function validResults(results) {
  return (
    results?.schema === 1 &&
    Array.isArray(results.items) &&
    results.items.every(
      (item) => typeof item?.feature === 'string' && ['pass', 'fail', 'skip'].includes(item.result)
    )
  )
}

/**
 * The problem reports PROGRESS.md records as ingested: the only record of
 * what was already opened. A report's time says nothing about it, since each
 * device's bridge publishes on its own clock: a Nova report can land after a
 * Deck run that finished later was ingested, and the time alone would also
 * open a bug again in every session after the first was closed.
 */
export function ingestedReports(progress) {
  // A line may quote the id in backticks or end a sentence with it: neither
  // is part of the id.
  return new Set(
    [...progress.matchAll(/\bDEVICE-REPORT `?([^\s`]+)/g)]
      .map((m) => m[1].replace(/[.,;:!?)\]'"]+$/, ''))
      .filter((id) => id !== '')
  )
}

/** How a report is named in PROGRESS.md and in its bug's title. */
export function reportId(stamp, name) {
  return name ? `${stamp}/${name}` : stamp
}

/** The runs PROGRESS.md records as ingested, by key; a bare commit is a Nova run. */
export function ingestedRuns(progress) {
  return new Set(ingestedStatuses(progress).keys())
}

/**
 * The statuses PROGRESS.md records for each ingested run, by key; null for a
 * line that names no status.
 */
export function ingestedStatuses(progress) {
  const out = new Map()
  for (const m of progress.matchAll(
    new RegExp(`\\bDEVICE-RESULTS (${RUN_KEY})(?![\\w@])(?: ([a-z][a-z-]*))?`, 'g')
  )) {
    const held = out.get(m[1]) ?? new Set()
    held.add(m[2] ?? null)
    out.set(m[1], held)
  }
  return out
}

/** The device a run is credited to when nothing records one: the only one there was. */
export const LEGACY_DEVICE = NOVA

/**
 * The device whose run last made each feature pass, from the
 * `PASSES <id> device:<run>` lines PROGRESS.md records.
 */
export function passedOn(progress) {
  const devices = new Map()
  for (const m of progress.matchAll(
    new RegExp(`\\bPASSES (\\S+) device:(${RUN_KEY})(?![\\w@])`, 'g')
  ))
    devices.set(m[1], parseRunKey(m[2]).device)
  return devices
}

/** Where a device's bridge publishes its status on the branch. */
export function statusPath(device) {
  return device === NOVA ? 'bridge/status.json' : `bridge/status@${device}.json`
}

const STATUS_FILE = /^bridge\/status(?:@([a-z]+))?\.json$/

/**
 * Each device's bridge status. `bridge/status.json` belongs to the device it
 * names, else the Nova; where two files speak for one device the newer wins.
 */
export function statusesOf(files) {
  const out = new Map()
  for (const [path, status] of files) {
    const m = STATUS_FILE.exec(path)
    if (m === null || status === null || typeof status !== 'object') continue
    const device = m[1] ?? profileOf(status) ?? LEGACY_DEVICE
    const held = out.get(device)
    const seenAt = (s) => (typeof s?.lastSeen === 'string' ? Date.parse(s.lastSeen) : NaN)
    if (held === undefined || !(seenAt(held) >= seenAt(status))) out.set(device, status)
  }
  return out
}

const PUBLISHED = new RegExp(`^results/(${RUN_KEY})/summary\\.json$`)

/**
 * An index entry's run key: the folder its `path` names, else the commit and
 * the device the entry records.
 */
export function runOf(entry) {
  const key = PUBLISHED.exec(typeof entry?.path === 'string' ? entry.path : '')?.[1]
  if (key !== undefined && key.slice(0, 40) === entry.sha) return key
  return runKey(entry.sha, profileOf(entry) ?? LEGACY_DEVICE)
}

/**
 * Which device made a run: the profile its `summary.json` names, else its
 * `bridge.json`'s, else its index entry's, else LEGACY_DEVICE (M9-03).
 */
export function deviceOf(entry, summary, bridge) {
  return profileOf(summary) ?? profileOf(bridge) ?? profileOf(entry) ?? LEGACY_DEVICE
}

function resultsOf(summary, bridge) {
  return new Map(countedResults(summary, bridge).map((check) => [check.id, check]))
}

function counts(summary) {
  return COUNTING_STATUSES.includes(summary?.status)
}

/** Nova first, then the other devices by name. */
function byDevice(a, b) {
  return a === b ? 0 : a === NOVA ? -1 : b === NOVA ? 1 : a < b ? -1 : 1
}

/**
 * Everything the results new since the last ingestion mean, oldest first:
 *
 * - `fresh`: the new results, as `{sha, run, status, finishedAt, device}`;
 * - `baselines`: the fresh counting runs that have no earlier counting run
 *   of their device to be compared with, as `{sha, run, device}`;
 * - `safety`: every `safety.*` check that failed in one, whatever its status;
 * - `regressions`: checks failing in a counting run that passed in the
 *   newest earlier counting run of the same device that decided them (pass,
 *   fail or error), with the features that name them;
 * - `newPasses`: checks passing that did not when that device last decided
 *   them, likewise;
 * - `flips`: device features that now pass (docs/TESTING.md, step 3);
 * - `reverts`: device features that passed and whose check failed on a later
 *   build of a device that passed the check before or made the feature pass;
 *   a check only the Nova decides does neither from another device;
 * - `changes`: the `passes` value each touched feature ends on, when it
 *   differs from where it started;
 * - `reports`: folders holding a report no `DEVICE-REPORT` line names, and
 *   `problemReports` those reports (see `reportsIn`);
 * - `acceptance`: session dates not yet ingested, oldest first, and of those
 *   `acceptanceInvalid` (no results.json in the documented shape, so nothing
 *   is decided and the date stays new), `acceptanceFlips` (features that
 *   pass on a session's word) and `acceptanceFails` (every failed item);
 * - `seen`: for each device, when its bridge was last seen, by its status or
 *   its newest result, and why it last skipped; `bridge` is the newest of
 *   them.
 *
 * `index` is `results/index.json` (newest first), `summaries` maps a run key
 * (`runOf`) to its summary (absent when pruned), `bridges` maps it to the
 * `bridge.json` beside it, `statuses` maps a device to its bridge status
 * (`statusesOf`; without it, `status` is the one there is),
 * `readyIsAncestor(id, sha)` answers the
 * ancestry rule, and is asked only when everything else already holds.
 * `acceptanceResults` maps a session date to its parsed results.json.
 */
export function analyse({
  features,
  index,
  summaries,
  bridges = new Map(),
  progress,
  reports = [],
  reportContents = new Map(),
  acceptance = [],
  acceptanceResults = new Map(),
  status = null,
  statuses = statusesOf(status === null ? [] : [['bridge/status.json', status]]),
  now,
  readyIsAncestor: isAncestor
}) {
  const ingested = ingestedStatuses(progress)
  const entries = (Array.isArray(index) ? index : []).filter((e) => typeof e?.sha === 'string')
  // New, or replaced since it was recorded by a run of the same commit and
  // device that ended another way (skipped then error, error then complete):
  // the bridge runs a commit again over a run that counted nothing. Each
  // ingestion records the status it saw, so one status is ingested once; a
  // line that names no status, or an entry whose status could not be
  // recorded, is never new again.
  const isFresh = (e) => {
    const recorded = ingested.get(runOf(e))
    if (recorded === undefined) return true
    if (recorded.has(null) || !RECORDABLE_STATUS.test(e.status ?? '')) return false
    return !recorded.has(e.status)
  }
  const fresh = entries.filter(isFresh).toReversed()

  const deviceFeatures = features.filter((f) => f.verification === 'device')
  const state = new Map(deviceFeatures.map((f) => [f.id, Boolean(f.passes)]))
  const naming = (check) => features.filter((f) => deviceChecks(f).includes(check)).map((f) => f.id)

  const device = (entry) =>
    deviceOf(entry, summaries.get(runOf(entry)) ?? null, bridges.get(runOf(entry)) ?? null)

  // The earlier counting runs of the same device, newest first, or null when
  // this is that device's first. A check is compared with the newest of them
  // that decided it: one that skipped it or left it out hides nothing.
  const older = (entry) => {
    const own = device(entry)
    const runs = []
    for (const e of entries.slice(entries.indexOf(entry) + 1)) {
      const summary = summaries.get(runOf(e))
      if (counts(summary) && device(e) === own) runs.push(resultsOf(summary, bridges.get(runOf(e))))
    }
    return runs.length === 0 ? null : runs
  }
  const DECIDED = ['pass', ...FAILING]
  const lastDecided = (runs, id) =>
    runs.map((r) => r.get(id)?.result).find((result) => DECIDED.includes(result)) ?? null
  const passer = passedOn(progress)

  const out = {
    fresh: fresh.map((entry) => ({
      sha: entry.sha,
      run: runOf(entry),
      status: entry.status,
      finishedAt: entry.finishedAt,
      device: device(entry)
    })),
    baselines: [],
    safety: [],
    regressions: [],
    newPasses: [],
    flips: [],
    reverts: [],
    changes: [],
    reports: [],
    problemReports: [],
    acceptance: [],
    acceptanceInvalid: [],
    acceptanceFlips: [],
    acceptanceFails: [],
    seen: [],
    bridge: null
  }

  for (const entry of fresh) {
    const { sha } = entry
    const run = runOf(entry)
    const own = device(entry)
    const summary = summaries.get(run) ?? null
    const results = resultsOf(summary, bridges.get(run))
    const unsafe = [...results.values()].filter(
      (check) => check.id.startsWith('safety.') && FAILING.includes(check.result)
    )
    for (const check of unsafe)
      out.safety.push({
        sha,
        run,
        id: check.id,
        result: check.result,
        reason: check.reason ?? null,
        device: own
      })
    if (!counts(summary)) continue

    const earlier = older(entry)
    if (earlier === null) out.baselines.push({ sha, run, device: own })
    const was = (id) => lastDecided(earlier ?? [], id)
    for (const check of results.values()) {
      const before = was(check.id)
      if (FAILING.includes(check.result) && before === 'pass')
        out.regressions.push({
          sha,
          id: check.id,
          result: check.result,
          features: naming(check.id),
          device: own
        })
      if (check.result === 'pass' && before !== 'pass')
        out.newPasses.push({ sha, id: check.id, features: naming(check.id), device: own })
    }

    const safe =
      unsafe.length === 0 && SAFETY_CHECKS.every((id) => results.get(id)?.result === 'pass')
    // A check this device cannot decide neither fails nor passes here.
    const decided = (id) => (decidesOn(id, own) ? results.get(id) : undefined)
    for (const feature of deviceFeatures) {
      const checks = deviceChecks(feature)
      if (checks.length === 0) continue
      if (state.get(feature.id)) {
        // Failing where this device passed when it last decided the check,
        // or on the device whose run made the feature pass: not a difference
        // between devices.
        const mine = (passer.get(feature.id) ?? LEGACY_DEVICE) === own
        const failed = checks.filter(
          (id) => FAILING.includes(decided(id)?.result) && (mine || was(id) === 'pass')
        )
        if (failed.length === 0) continue
        state.set(feature.id, false)
        out.reverts.push({
          id: feature.id,
          sha,
          run,
          device: own,
          checks: failed.map((id) => ({
            id,
            result: results.get(id).result,
            reason: results.get(id).reason ?? null
          }))
        })
      } else if (
        safe &&
        checks.every((id) => decided(id)?.result === 'pass') &&
        isAncestor(feature.id, sha)
      ) {
        state.set(feature.id, true)
        passer.set(feature.id, own)
        out.flips.push({ id: feature.id, sha, run })
      }
    }
  }

  const sessions = ingestedDates(progress)
  out.acceptance = [...acceptance].sort().filter((date) => !sessions.has(date))
  const judged = features.filter((f) => f.verification === 'acceptance')
  for (const f of judged) state.set(f.id, Boolean(f.passes))
  for (const date of out.acceptance) {
    const results = acceptanceResults.get(date)
    if (!validResults(results)) {
      out.acceptanceInvalid.push(date)
      continue
    }
    const sha = typeof results.build?.sha === 'string' ? results.build.sha : null
    for (const item of results.items)
      if (item.result === 'fail')
        out.acceptanceFails.push({
          date,
          sha,
          feature: item.feature,
          system: typeof item.system === 'string' ? item.system : null,
          notes: typeof item.notes === 'string' ? item.notes : null
        })
    for (const feature of judged) {
      const mine = results.items.filter((item) => item.feature === feature.id)
      if (mine.some((item) => item.result === 'fail')) state.set(feature.id, false)
      else if (mine.some((item) => item.result === 'pass')) {
        state.set(feature.id, true)
        out.acceptanceFlips.push({ id: feature.id, date })
      }
    }
  }

  for (const feature of [...deviceFeatures, ...judged])
    if (state.get(feature.id) !== Boolean(feature.passes))
      out.changes.push({ id: feature.id, passes: state.get(feature.id) })

  // PROGRESS.md's DEVICE-REPORT lines alone say what was opened: a folder's
  // time is one device's clock, and another device's results ingested since
  // can be newer than a report published after them.
  const reportsSeen = ingestedReports(progress)
  const unseen = (stamp) => {
    const inside = reportContents.get(stamp) ?? []
    if (inside.length > 0) return inside.filter((r) => !reportsSeen.has(reportId(stamp, r.name)))
    const named = [...reportsSeen].some((id) => id === stamp || id.startsWith(`${stamp}/`))
    return named ? [] : null
  }
  out.reports = [...reports].sort().filter((stamp) => unseen(stamp)?.length !== 0)
  out.problemReports = out.reports.flatMap((stamp) =>
    (unseen(stamp) ?? []).map((report) => ({ stamp, ...report }))
  )

  // Per device, the newest of the two sightings: a bridge writes its status
  // only when it skips (see `maybe_heartbeat` in tools/device-bridge), so one
  // testing at every chance is seen through its results alone.
  const valid = (at) => typeof at === 'string' && Number.isFinite(Date.parse(at))
  const sightings = new Map()
  const sight = (who, at) => {
    if (!valid(at)) return
    const held = sightings.get(who)
    if (held === undefined || Date.parse(at) > Date.parse(held)) sightings.set(who, at)
  }
  for (const [who, s] of statuses) sight(who, s?.lastSeen)
  for (const e of entries) sight(device(e), e.finishedAt)
  out.seen = [...sightings]
    .sort(([a], [b]) => byDevice(a, b))
    .map(([who, lastSeen]) => {
      const own = statuses.get(who) ?? null
      const hours = (Date.parse(now) - Date.parse(lastSeen)) / 3_600_000
      return {
        device: who,
        lastSeen,
        hours: Number.isFinite(hours) ? hours : null,
        lastSkip: own?.lastSkip ?? null,
        version: own?.bridgeVersion ?? null
      }
    })
  out.bridge = out.seen.reduce(
    (newest, s) =>
      newest === null || Date.parse(s.lastSeen) > Date.parse(newest.lastSeen) ? s : newest,
    null
  )
  return out
}

function short(sha) {
  return sha.slice(0, 7)
}

function list(items, line) {
  return items.length === 0 ? ['  none'] : items.map((item) => `  ${line(item)}`)
}

/** ` (deck)`: the device a result came from, when it names one. */
function onDevice(result) {
  return result.device ? ` (${result.device})` : ''
}

function featuresNote(ids) {
  return ids.length > 0 ? ` (${ids.join(', ')})` : ''
}

/** The `--summary` text, in the order a session acts on it. */
export function render(analysis) {
  const a = analysis
  const lines = []
  lines.push(`New results since the last ingestion: ${a.fresh.length}`)
  const baselines = new Set((a.baselines ?? []).map((b) => b.run))
  for (const r of a.fresh) {
    lines.push(`  ${short(r.sha)} ${r.status} on ${r.device} ${r.finishedAt ?? ''}`.trimEnd())
    if (baselines.has(r.run))
      lines.push(
        `    new baseline: the first counting run on ${r.device}, compared with no other device's`
      )
  }
  lines.push(a.safety.length > 0 ? 'SAFETY FAILURES (feature work stops):' : 'Safety failures:')
  lines.push(
    ...list(
      a.safety,
      (s) =>
        `${s.id} ${s.result} on ${short(s.sha)}${onDevice(s)}${s.reason ? `: ${s.reason}` : ''}`
    )
  )
  lines.push('Newly failing (regressions):')
  lines.push(
    ...list(
      a.regressions,
      (r) => `${r.id} ${r.result} on ${short(r.sha)} (${r.device})${featuresNote(r.features)}`
    )
  )
  lines.push(
    ...a.reverts.map(
      (r) => `  -> ${r.id} goes back to false (${short(r.sha)}${r.device ? ` on ${r.device}` : ''})`
    )
  )
  lines.push('Newly passing:')
  lines.push(
    ...list(
      a.newPasses,
      (p) => `${p.id} on ${short(p.sha)}${onDevice(p)}${featuresNote(p.features)}`
    )
  )
  lines.push(...a.flips.map((f) => `  -> ${f.id} passes: PASSES ${f.id} device:${f.run}`))
  lines.push('New problem reports:')
  lines.push(...list(a.reports, (name) => `reports/${name}/`))
  if (a.acceptance.length > 0) {
    lines.push('Acceptance results:')
    lines.push(
      ...list(
        a.acceptance,
        (date) =>
          `acceptance/${date}/${a.acceptanceInvalid.includes(date) ? ' (no valid results.json; nothing decided)' : ''}`
      )
    )
    lines.push(
      ...a.acceptanceFlips.map((f) => `  -> ${f.id} passes: PASSES ${f.id} acceptance:${f.date}`),
      ...a.acceptanceFails.map(
        (f) => `  -> ${f.feature}${f.system ? ` (${f.system})` : ''} failed on ${f.date}`
      )
    )
  }
  const seen = a.seen ?? (a.bridge === null ? [] : [a.bridge])
  if (seen.length === 0) lines.push('Bridge: never seen')
  for (const s of seen)
    lines.push(
      `Bridge: last seen ${s.hours === null ? '?' : s.hours.toFixed(1)} h ago (${s.lastSeen}), version ${s.version ?? '?'}${s.lastSkip ? `, last skip: ${s.lastSkip}` : ''}${s.device ? ` (device: ${s.device})` : ''}`
    )
  return lines.join('\n')
}

/** The lines `--apply` asks the session's PROGRESS.md entry to carry. */
export function progressLines(analysis) {
  const passing = new Set(analysis.changes.filter((c) => c.passes).map((c) => c.id))
  // Each device feature's last flip, when no revert came after it: the
  // feature ends passing on that run's word, so its PASSES line names the
  // device that made it pass, also when it started passing on another
  // device's (reverted, then passed again within this ingestion). Without
  // it the next ingestion would read the earlier device as the passer.
  const order = new Map(analysis.fresh.map((r, at) => [r.run, at]))
  const at = (run) => order.get(run) ?? -1
  const lastRevert = new Map()
  for (const r of analysis.reverts)
    lastRevert.set(r.id, Math.max(lastRevert.get(r.id) ?? -1, at(r.run)))
  const lastDeviceFlip = new Map()
  for (const f of analysis.flips)
    if (at(f.run) >= at(lastDeviceFlip.get(f.id)?.run)) lastDeviceFlip.set(f.id, f)
  const endsOnFlip = [...lastDeviceFlip.values()].filter(
    (f) => at(f.run) > (lastRevert.get(f.id) ?? -1)
  )
  // A feature passed and failed again within this ingestion records only
  // its last session's pass, if that is where it ends.
  const lastFlip = new Map(analysis.acceptanceFlips.map((f) => [f.id, f.date]))
  return [
    ...analysis.fresh.map((r) => `DEVICE-RESULTS ${r.run} ${r.status}`),
    ...(analysis.problemReports ?? []).map((r) => `DEVICE-REPORT ${reportId(r.stamp, r.name)}`),
    ...endsOnFlip.map((f) => `PASSES ${f.id} device:${f.run}`),
    ...analysis.acceptance
      .filter((date) => !analysis.acceptanceInvalid.includes(date))
      .map((date) => `ACCEPTANCE-RESULTS ${date}`),
    ...[...lastFlip]
      .filter(([id]) => passing.has(id))
      .map(([id, date]) => `PASSES ${id} acceptance:${date}`)
  ]
}

/**
 * `features.json` with one feature's `passes` set, and every other byte as it
 * was, so the diff a flip makes is that one word.
 */
export function setPasses(text, id, passes) {
  const at = text.indexOf(`"id": ${JSON.stringify(id)}`)
  if (at < 0) throw new Error(`${id} is not in features.json`)
  const rest = text.slice(at)
  const flag = /"passes": (true|false)/.exec(rest)
  if (!flag) throw new Error(`${id} has no passes flag`)
  const start = at + flag.index
  return `${text.slice(0, start)}"passes": ${passes}${text.slice(start + flag[0].length)}`
}

/** The title a regression issue carries, by which an open one is found again. */
export function regressionTitle(subject) {
  return `[regression] ${subject}`
}

/** The title a problem report's bug carries, by which an open one is found again. */
export function reportTitle(stamp, name) {
  return `[device-report] ${plain(reportId(stamp, name))}`
}

/** Device text set in inline code or a code block, with nothing that can close it. */
function plain(text) {
  return String(text).replaceAll('`', "'")
}

/**
 * A problem report's sanitised summary: which Galleon wrote it, and what it
 * holds. Never the logs themselves: those are read in the branch, where the
 * bridge's sanitiser has been over them, rather than copied into an issue
 * anyone can read. Backticks are dropped so nothing in the report can close
 * the block it is quoted in.
 */
function reportSummary(report) {
  const versions =
    report.versions && typeof report.versions === 'object'
      ? Object.entries(report.versions).map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
      : ['(no readable versions.json)']
  return [
    '```',
    ...versions.map(plain),
    '```',
    '',
    'Files:',
    '',
    ...report.files.map((f) => `- \`${plain(f)}\``)
  ]
}

/** The title an acceptance bug carries, by which an open one is found again. */
export function acceptanceTitle(feature, system) {
  return `[acceptance] ${feature}${system ? ` ${system}` : ''}`
}

/**
 * The issues to open: one per feature that went back to false, one per safety
 * check that failed, one per failed acceptance item (by feature and system)
 * and one per new problem report, minus those already open. A subject named by several results gets
 * one issue, about its newest failure.
 */
export function issuesToOpen(analysis, openTitles) {
  const open = new Set(openTitles)
  const wanted = new Map()
  for (const r of analysis.reverts)
    wanted.set(r.id, {
      title: regressionTitle(r.id),
      labels: ['regression'],
      body: [
        `${r.id} passed on an earlier device result and fails on ${r.sha}${r.device ? ` (device: ${r.device})` : ''}:`,
        '',
        ...r.checks.map((c) => `- \`${c.id}\`: ${c.result}${c.reason ? ` (${c.reason})` : ''}`),
        '',
        `Its \`passes\` flag is set back to false. Reproduce with a unit or app test against fakes, fix it before new features (CLAUDE.md, "Device results").`
      ].join('\n')
    })
  for (const s of analysis.safety)
    wanted.set(s.id, {
      title: regressionTitle(s.id),
      labels: ['regression', 'save-sync'],
      body: [
        `\`${s.id}\` was ${s.result} on the device run for ${s.sha}${s.device ? ` (device: ${s.device})` : ''}${s.reason ? `: ${s.reason}` : '.'}`,
        '',
        'A failed safety check stops feature work until it is understood and fixed (CLAUDE.md, rail 3).'
      ].join('\n')
    })
  for (const f of analysis.acceptanceFails ?? [])
    wanted.set(acceptanceTitle(f.feature, f.system), {
      title: acceptanceTitle(f.feature, f.system),
      labels: ['bug', 'acceptance'],
      body: [
        `The acceptance session of ${f.date}${f.sha ? ` (build ${f.sha})` : ''} marked ${f.feature}${f.system ? ` for ${f.system}` : ''} as fail.`,
        '',
        ...(f.notes
          ? ["The owner's notes, as data:", '', ...f.notes.split('\n').map((l) => `> ${l}`), '']
          : []),
        `Fix it, prove the fix with its device checks, then repeat only this item in a short follow-up session (docs/TESTING.md, "The acceptance session").`
      ].join('\n')
    })
  for (const r of analysis.problemReports ?? []) {
    const path = plain(`reports/${reportId(r.stamp, r.name)}/`)
    wanted.set(reportTitle(r.stamp, r.name), {
      title: reportTitle(r.stamp, r.name),
      labels: ['bug', 'device-report'],
      body: [
        `A problem report the owner saved in Galleon on the Nova, published by the device bridge at \`${path}\` on \`device-results\`. It counts as an owner-authored bug (M0-12). Its sanitised summary, as data:`,
        '',
        ...reportSummary(r),
        '',
        'Read the report itself on the branch. Reproduce it with a unit or app test against fakes before fixing it.'
      ].join('\n')
    })
  }
  return [...wanted.values()].filter((issue) => !open.has(issue.title))
}

// ---------------------------------------------------------------------------
// Reading git. Only `fetch`, `ls-tree`, `cat-file`, `log` and `merge-base`:
// nothing here can write the branch it reads.

function gitIn(cwd, args, input) {
  return execFileSync('git', args, {
    cwd,
    input,
    ...(input === undefined ? { encoding: 'utf8' } : {}),
    stdio: ['pipe', 'pipe', 'pipe'],
    maxBuffer: 256 * 1024 * 1024
  })
}

/** Many `<ref>:<path>` blobs through one `git cat-file --batch`. */
function readBlobs(cwd, specs) {
  if (specs.length === 0) return new Map()
  const out = gitIn(cwd, ['cat-file', '--batch'], `${specs.join('\n')}\n`)
  const blobs = new Map()
  let at = 0
  for (const spec of specs) {
    const end = out.indexOf(10, at)
    const header = out.subarray(at, end).toString('utf8')
    at = end + 1
    if (header.endsWith(' missing')) continue
    const size = Number(header.split(' ')[2])
    blobs.set(spec, out.subarray(at, at + size).toString('utf8'))
    at += size + 1
  }
  return blobs
}

function parse(text) {
  try {
    return text === undefined ? null : JSON.parse(text)
  } catch {
    return null
  }
}

/**
 * The problem reports under each `reports/<time>/` folder, from the branch's
 * file list. The bridge publishes each report it collects in a folder of its
 * own beneath the time; files straight under the time are one report named by
 * the time alone. `versions(path)` reads a report's `versions.json`.
 */
export function reportsIn(names, versions) {
  const byStamp = new Map()
  for (const n of names) {
    const parts = n.split('/')
    if (parts[0] !== 'reports' || parts.length < 3) continue
    const stamp = parts[1]
    const name = parts.length > 3 ? parts[2] : null
    const reports = byStamp.get(stamp) ?? new Map()
    byStamp.set(stamp, reports)
    const report = reports.get(name) ?? { name, files: [] }
    reports.set(name, report)
    report.files.push(parts.slice(name === null ? 2 : 3).join('/'))
  }
  return new Map(
    [...byStamp].map(([stamp, reports]) => [
      stamp,
      [...reports.values()].map((r) => ({
        ...r,
        versions:
          versions(
            ['reports', stamp, ...(r.name === null ? [] : [r.name]), 'versions.json'].join('/')
          ) ?? null
      }))
    ])
  )
}

/** Everything `analyse` needs from the device-results branch at `ref`. */
export function readBranch(cwd, ref) {
  const names = gitIn(cwd, ['ls-tree', '-r', '--name-only', ref]).split('\n').filter(Boolean)
  const folders = (prefix) => [
    ...new Set(
      names.filter((n) => n.startsWith(prefix)).map((n) => n.slice(prefix.length).split('/')[0])
    )
  ]
  const runs = names.map((n) => PUBLISHED.exec(n)?.[1]).filter(Boolean)
  const sessions = folders('acceptance/')
  const sessionSpec = (date) => `${ref}:acceptance/${date}/results.json`
  const reportBlobs = readBlobs(
    cwd,
    names
      .filter((n) => n.startsWith('reports/') && n.endsWith('/versions.json'))
      .map((n) => `${ref}:${n}`)
  )
  const statusFiles = names.filter((n) => STATUS_FILE.test(n))
  const specs = [
    `${ref}:results/index.json`,
    `${ref}:bridge/status.json`,
    ...statusFiles.map((n) => `${ref}:${n}`),
    ...runs.map((run) => `${ref}:results/${run}/summary.json`),
    ...runs.map((run) => `${ref}:results/${run}/bridge.json`),
    ...sessions.map(sessionSpec)
  ]
  const blobs = readBlobs(cwd, specs)
  return {
    index: parse(blobs.get(specs[0])) ?? [],
    status: parse(blobs.get(specs[1])),
    statuses: statusesOf(statusFiles.map((n) => [n, parse(blobs.get(`${ref}:${n}`))])),
    summaries: new Map(
      runs.map((run) => [run, parse(blobs.get(`${ref}:results/${run}/summary.json`))])
    ),
    bridges: new Map(
      runs.map((run) => [run, parse(blobs.get(`${ref}:results/${run}/bridge.json`))])
    ),
    reports: folders('reports/'),
    reportContents: reportsIn(names, (path) => parse(reportBlobs.get(`${ref}:${path}`))),
    acceptance: sessions,
    acceptanceResults: new Map(sessions.map((date) => [date, parse(blobs.get(sessionSpec(date)))]))
  }
}

function gh(args, input) {
  return execFileSync('gh', ['api', ...args], { input, encoding: 'utf8' })
}

function repoName(cwd) {
  const remote = gitIn(cwd, ['remote', 'get-url', 'origin']).trim()
  return remote.replace(/\.git$/, '').replace(/.*[/:]([^/]+\/[^/]+)$/, '$1')
}

function main(argv) {
  const option = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback)
  const root = option('--root', fileURLToPath(new URL('../../', import.meta.url)))
  const ref = option('--ref', 'origin/device-results')
  const apply = argv.includes('--apply')
  if (!apply && !argv.includes('--summary')) {
    console.error('usage: device-results.mjs --summary | --apply [--no-fetch] [--no-issues]')
    process.exit(2)
  }
  if (!argv.includes('--no-fetch'))
    try {
      gitIn(root, ['fetch', '-q', 'origin', 'device-results', 'main'])
    } catch {
      console.error('device-results: could not fetch; reading what is already here')
    }

  let branch
  try {
    branch = readBranch(root, ref)
  } catch {
    console.log(`No device results yet (${ref} cannot be read).`)
    return
  }
  const featuresPath = join(root, 'docs/features.json')
  const featuresText = readFileSync(featuresPath, 'utf8')
  const analysis = analyse({
    ...branch,
    features: JSON.parse(featuresText),
    progress: readFileSync(join(root, 'docs/PROGRESS.md'), 'utf8'),
    now: new Date().toISOString(),
    readyIsAncestor: (id, sha) => readyIsAncestor(id, sha, root)
  })
  console.log(render(analysis))
  if (!apply) return

  let text = featuresText
  for (const change of analysis.changes) text = setPasses(text, change.id, change.passes)
  if (text !== featuresText) writeFileSync(featuresPath, text)
  for (const change of analysis.changes)
    console.log(`docs/features.json: ${change.id} passes ${change.passes}`)

  if (!argv.includes('--no-issues')) {
    const repo = repoName(root)
    const open = JSON.parse(gh([`repos/${repo}/issues?state=open&per_page=100`])).map(
      (issue) => issue.title
    )
    for (const issue of issuesToOpen(analysis, open)) {
      const number = JSON.parse(
        gh(['--method', 'POST', `repos/${repo}/issues`, '--input', '-'], JSON.stringify(issue))
      ).number
      console.log(`opened #${number} ${issue.title}`)
    }
  }
  const lines = progressLines(analysis)
  if (lines.length > 0) {
    console.log("\nFor this session's PROGRESS.md entry:")
    for (const line of lines) console.log(`- ${line}`)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2))
