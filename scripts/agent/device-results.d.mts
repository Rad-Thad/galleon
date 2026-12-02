// The shape of device-results.mjs, for the TypeScript that tests it.

type Feature = Record<string, unknown>

interface Check {
  id: string
  result: string
  reason?: string | null
}

export interface Summary {
  status?: string
  checks?: Check[]
  device?: Record<string, unknown>
}

export interface IndexEntry {
  sha: string
  status?: string
  finishedAt?: string
  device?: { profile?: string; machine?: string } | null
  path?: string
}

export interface ProblemReport {
  name: string | null
  files: string[]
  versions: unknown
}

export interface Sighting {
  device: string
  lastSeen: string
  hours: number | null
  lastSkip: string | null
  version: number | null
}

export interface Analysis {
  fresh: { sha: string; run: string; status?: string; finishedAt?: string; device: string }[]
  baselines: { sha: string; run: string; device: string }[]
  safety: {
    sha: string
    run: string
    id: string
    result: string
    reason: string | null
    device: string
  }[]
  regressions: {
    sha: string
    id: string
    result: string
    features: string[]
    device: string
  }[]
  newPasses: { sha: string; id: string; features: string[]; device: string }[]
  flips: { id: string; sha: string; run: string }[]
  reverts: {
    id: string
    sha: string
    run: string
    device: string
    checks: { id: string; result: string; reason: string | null }[]
  }[]
  changes: { id: string; passes: boolean }[]
  reports: string[]
  problemReports: (ProblemReport & { stamp: string })[]
  acceptance: string[]
  acceptanceInvalid: string[]
  acceptanceFlips: { id: string; date: string }[]
  acceptanceFails: {
    date: string
    sha: string | null
    feature: string
    system: string | null
    notes: string | null
  }[]
  seen: Sighting[]
  bridge: Sighting | null
}

export const LEGACY_DEVICE: string
export function passedOn(progress: string): Map<string, string>
export function statusPath(device: string): string
export function statusesOf(
  files: Iterable<readonly [string, unknown]>
): Map<string, Record<string, unknown>>
export function deviceOf(entry: unknown, summary: unknown, bridge: unknown): string
export function ingestedRuns(progress: string): Set<string>
export function ingestedStatuses(progress: string): Map<string, Set<string | null>>
export function runOf(entry: IndexEntry): string
export function ingestedDates(progress: string): Set<string>
export function acceptanceTitle(feature: string, system?: string | null): string
export function analyse(input: {
  features: readonly Feature[]
  index: readonly IndexEntry[]
  summaries: ReadonlyMap<string, Summary | null>
  bridges?: ReadonlyMap<string, unknown>
  progress: string
  reports?: readonly string[]
  reportContents?: ReadonlyMap<string, readonly ProblemReport[]>
  acceptance?: readonly string[]
  acceptanceResults?: ReadonlyMap<string, unknown>
  status?: Record<string, unknown> | null
  statuses?: ReadonlyMap<string, Record<string, unknown> | null>
  now: string
  readyIsAncestor(id: string, sha: string): boolean
}): Analysis
export function render(analysis: Analysis): string
export function progressLines(analysis: Analysis): string[]
export function setPasses(text: string, id: string, passes: boolean): string
export function regressionTitle(subject: string): string
export function ingestedReports(progress: string): Set<string>
export function reportId(stamp: string, name: string | null): string
export function reportTitle(stamp: string, name: string | null): string
export function reportsIn(
  names: readonly string[],
  versions: (path: string) => unknown
): Map<string, ProblemReport[]>
export function issuesToOpen(
  analysis: Analysis,
  openTitles: readonly string[]
): { title: string; labels: string[]; body: string }[]
export function readBranch(
  cwd: string,
  ref: string
): {
  index: IndexEntry[]
  status: Record<string, unknown> | null
  statuses: Map<string, Record<string, unknown>>
  summaries: Map<string, Summary | null>
  bridges: Map<string, unknown>
  reports: string[]
  reportContents: Map<string, ProblemReport[]>
  acceptance: string[]
  acceptanceResults: Map<string, unknown>
}
