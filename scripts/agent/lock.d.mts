// The shape of lock.mjs, for the TypeScript that tests it.

export interface LockIssue {
  number: number
  title: string
  author: string
  created: string
  pull: boolean
}

export interface LockComment {
  author: string
  created: string
  body: string | null
}

export interface LockState {
  holder: string | null
  refreshed: number | null
}

export interface LockIo {
  gh(args: readonly string[]): string
  now(): number
  sleep(ms: number): void
  env: Record<string, string | undefined>
  repo(): string
  log(text: string): void
  error(text: string): void
}

export const TITLE: string
export const STALE_MINUTES: number
export const ROTATE_COMMENTS: number
export const LIST_WAITS_MS: readonly number[]
export const EXIT: { ok: number; usage: number; busy: number; lost: number }
export function runName(
  env: Record<string, string | undefined>,
  started: Date,
  suffix?: () => string
): string
export function parseEvent(
  body: string | null | undefined
): { kind: 'held' | 'released'; run: string } | null
export function lockIssues(issues: readonly LockIssue[], login: string): LockIssue[]
export function fold(comments: readonly LockComment[], login: string): LockState
export function holds(state: LockState, run: string, now: number): boolean
export function busy(state: LockState, run: string, now: number): boolean
export function statusText(state: LockState, issue: number | null, now: number): string
export function repoFrom(remote: string): string
export const IO: LockIo
export function main(argv: readonly string[], io: LockIo): number
