#!/usr/bin/env node
//
// The run lock (ADR 0013, CLAUDE.md session ritual step 3): one agent run at a
// time works this repository, whichever engine started it.
//
// The lock is the oldest open issue titled `Agent run lock` that the agent's
// own login opened. Its comments by that same login are the events, oldest
// first: a first line `held by <run>` takes or refreshes the lock, and
// `released by <run>` frees it. Anyone else's comments are data and never move
// it (CLAUDE.md rail 9). The holder is the run of the earliest `held by` after
// the last release, until it goes STALE_MINUTES without a refresh; a later
// `held by` from another run is a loser and changes nothing. That is what makes
// two runs that start together safe: both comment, and both read back the same
// winner.
//
//   lock.mjs acquire|refresh|check|release|status --run <run> [--repo owner/name]
//   lock.mjs name
//
// Exit codes: 0 ok, 2 usage or API error, 3 busy (another run holds the lock,
// or the lock moved to another issue while acquiring; acquire only), 4 lost
// (this run is not the holder; refresh, check, release). `check` and `status`
// only read. `acquire` creates the lock issue when there is none and closes
// duplicates; `release` closes the lock issue once it has more than
// ROTATE_COMMENTS comments, so it never grows without bound, and the next
// `acquire` creates a fresh one. Talks to GitHub through `gh api`, the REST
// route that works from the cloud VM.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'

export const TITLE = 'Agent run lock'

/** How long a `held by` holds without a refresh; the ritual refreshes well inside it. */
export const STALE_MINUTES = 90

/** A release closes the lock issue once it has more comments than this (GitHub caps comments per issue). */
export const ROTATE_COMMENTS = 500

export const EXIT = { ok: 0, usage: 2, busy: 3, lost: 4 }

/**
 * The waits, in milliseconds, between listings of a lock issue this run has
 * just created and the list does not show yet. GitHub's issue list can lag a
 * create by seconds, and a run that gave up while it lagged would stop as busy
 * whenever the lock issue is new, losing its turn of the heartbeat. Growing
 * waits keep the calls few.
 */
export const LIST_WAITS_MS = [1_000, 2_000, 4_000, 8_000]

const MINUTE = 60_000
const COMMANDS = ['acquire', 'refresh', 'check', 'release', 'status', 'name']
const RUN = /^(?!--)\S+$/

/**
 * A run's name, fixed for the whole run: the cloud session's id, or for a
 * local run `local-`, the time it started in UTC to the second
 * (`date -u +%Y%m%dT%H%M%SZ`) and six random hex digits, so two runs started
 * in the same second differ. Take it once at the start (`lock.mjs name`) and
 * pass the same name every time; a later call gives a local run a different one.
 */
export function runName(env, started, suffix = () => randomBytes(3).toString('hex')) {
  const id = env.CLAUDE_CODE_REMOTE_SESSION_ID
  if (id) return id
  return `local-${started.toISOString().replace(/\.\d+/, '').replace(/[-:]/g, '')}-${suffix()}`
}

/** `held by X` or `released by X` on a comment's first line, or null. */
export function parseEvent(body) {
  const first = (body ?? '').split(/\r?\n/, 1)[0]
  const match = /^(held|released) by (\S+)$/.exec(first)
  return match ? { kind: match[1], run: match[2] } : null
}

/**
 * The agent's open lock issues, oldest first. The first is the lock; any others
 * are duplicates from runs that created one at the same moment.
 */
export function lockIssues(issues, login) {
  return issues
    .filter((issue) => issue.title === TITLE && issue.author === login && !issue.pull)
    .sort((a, b) => Date.parse(a.created) - Date.parse(b.created) || a.number - b.number)
}

/** Folds the lock's comments, oldest first, into its holder and last refresh. */
export function fold(comments, login) {
  let holder = null
  let refreshed = null
  for (const comment of comments) {
    if (comment.author !== login) continue
    const event = parseEvent(comment.body)
    if (!event) continue
    const at = Date.parse(comment.created)
    if (event.kind === 'held') {
      if (holder === null || at - refreshed > STALE_MINUTES * MINUTE) {
        holder = event.run
        refreshed = at
      } else if (holder === event.run) refreshed = at
    } else if (holder === event.run) {
      holder = null
      refreshed = null
    }
  }
  return { holder, refreshed }
}

/** Whether `run` holds the lock at `now` (milliseconds). */
export function holds(state, run, now) {
  return state.holder === run && now - state.refreshed <= STALE_MINUTES * MINUTE
}

/** Whether a run other than `run` holds the lock at `now`. */
export function busy(state, run, now) {
  return state.holder !== null && state.holder !== run && holds(state, state.holder, now)
}

/** What `status` prints. */
export function statusText(state, issue, now) {
  if (issue === null) return 'no lock issue'
  const lines = [`issue: #${issue}`]
  if (state.holder === null) return [...lines, 'holder: none'].join('\n')
  const age = Math.floor((now - state.refreshed) / MINUTE)
  return [
    ...lines,
    `holder: ${state.holder}${holds(state, state.holder, now) ? '' : ' (stale)'}`,
    `last refresh: ${new Date(state.refreshed).toISOString()}`,
    `age: ${age} min`
  ].join('\n')
}

/** Reads and writes the lock through `gh(args)`, which returns `gh api`'s output. */
function github(gh, repo) {
  const lines = (output) =>
    output
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
  const login = gh(['user', '--jq', '.login']).trim()
  const issues = () =>
    lockIssues(
      lines(
        gh([
          '--paginate',
          `repos/${repo}/issues?state=open&creator=${encodeURIComponent(login)}&per_page=100`,
          '--jq',
          '.[] | [.number, .title, .user.login, .created_at, (.pull_request != null)] | @json'
        ])
      ).map(([number, title, author, created, pull]) => ({ number, title, author, created, pull })),
      login
    )
  return {
    issues,
    /** The lock's holder and last refresh, and how many comments the issue has from anyone. */
    state: (number) => {
      const comments = lines(
        gh([
          '--paginate',
          `repos/${repo}/issues/${number}/comments?per_page=100`,
          '--jq',
          '.[] | [.user.login, .created_at, .body] | @json'
        ])
      ).map(([author, created, body]) => ({ author, created, body }))
      return { ...fold(comments, login), count: comments.length }
    },
    comment: (number, body) =>
      gh(['--method', 'POST', `repos/${repo}/issues/${number}/comments`, '-f', `body=${body}`]),
    create: () =>
      Number(
        gh([
          '--method',
          'POST',
          `repos/${repo}/issues`,
          '-f',
          `title=${TITLE}`,
          '-f',
          'body=The run lock: see scripts/agent/lock.mjs and ADR 0013.',
          '--jq',
          '.number'
        ]).trim()
      ),
    close: (number) =>
      gh(['--method', 'PATCH', `repos/${repo}/issues/${number}`, '-f', 'state=closed'])
  }
}

/**
 * The lock issues once the list shows issue `number`, listing again after each
 * of LIST_WAITS_MS while it does not. Waiting for that issue, not for any,
 * keeps a newer issue another run created from standing in for this run's
 * older one. Gives up with whatever the last listing showed.
 */
function listed(api, sleep, number) {
  let found = api.issues()
  for (const wait of LIST_WAITS_MS) {
    if (found.some((issue) => issue.number === number)) break
    sleep(wait)
    found = api.issues()
  }
  return found
}

/**
 * The lock issue's number, creating it if there is none and closing duplicates.
 * A lock issue still missing from the list after the waits is an error (exit 2):
 * without the list this run cannot tell whether another run's issue is older.
 */
function ensure(api, sleep) {
  let found = api.issues()
  if (found.length === 0) {
    const created = api.create()
    found = listed(api, sleep, created)
    if (!found.some((issue) => issue.number === created))
      throw new Error(`created lock issue #${created}, but the issue list does not show it yet`)
  }
  for (const duplicate of found.slice(1)) api.close(duplicate.number)
  return found[0].number
}

/**
 * Runs one command and returns its exit code. `io` supplies `gh(args)`, `now()`
 * in milliseconds, `sleep(ms)`, `env`, `repo()` for when `--repo` is not given,
 * and `log` and `error` for output.
 */
export function main(argv, io) {
  const [command] = argv
  const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined)
  const run = option('--run')
  if (command === 'name') {
    io.log(runName(io.env, new Date(io.now())))
    return EXIT.ok
  }
  const badRun = command === 'status' ? run !== undefined && !RUN.test(run) : !RUN.test(run ?? '')
  if (!COMMANDS.includes(command) || badRun) {
    io.error(`usage: lock.mjs ${COMMANDS.slice(0, -1).join('|')} --run <run> [--repo owner/name]`)
    return EXIT.usage
  }
  try {
    const api = github(io.gh, option('--repo') ?? io.repo())
    if (command === 'acquire') return acquire(api, run, io)
    const number = api.issues()[0]?.number ?? null
    const state = number === null ? { holder: null, refreshed: null } : api.state(number)
    if (command === 'status') {
      io.log(statusText(state, number, io.now()))
      return EXIT.ok
    }
    if (!holds(state, run, io.now())) {
      io.error(`lost: ${run} does not hold the lock (holder: ${state.holder ?? 'none'})`)
      return EXIT.lost
    }
    if (command === 'refresh') return refresh(api, number, run, io)
    if (command === 'release') {
      api.comment(number, `released by ${run}`)
      if (state.count > ROTATE_COMMENTS) api.close(number)
    }
    return EXIT.ok
  } catch (failure) {
    io.error(`lock.mjs: ${failure.message}`)
    return EXIT.usage
  }
}

/**
 * Comments `held by` and reads the lock back. When the issue it commented on is
 * no longer the lock (a release rotated it, or it was a duplicate another run
 * closed), it writes nothing more and reports busy, so this run stops and the
 * next one starts on the current lock.
 */
function acquire(api, run, io) {
  const number = ensure(api, io.sleep)
  const before = api.state(number)
  if (busy(before, run, io.now())) {
    io.error(`busy: ${before.holder} holds the lock`)
    return EXIT.busy
  }
  const takeover = before.holder !== null && before.holder !== run
  api.comment(number, `held by ${run}${takeover ? `\ntaking over from ${before.holder}` : ''}`)
  const after = api.state(number)
  const current = listed(api, io.sleep, number)[0]?.number ?? null
  if (current !== number) {
    io.error(
      `busy: the lock moved from #${number} while acquiring; stop, the next run starts clean`
    )
    return EXIT.busy
  }
  if (holds(after, run, io.now())) return EXIT.ok
  api.comment(number, `released by ${run}`)
  io.error(`busy: ${after.holder} took the lock first`)
  return EXIT.busy
}

/**
 * Posts a refresh and reads the lock back: another run may have taken it over
 * between the read before the post and the post itself, and then this run has
 * lost it.
 */
function refresh(api, number, run, io) {
  api.comment(number, `held by ${run}`)
  const after = api.state(number)
  if (holds(after, run, io.now())) return EXIT.ok
  io.error(`lost: ${run} no longer holds the lock (holder: ${after.holder ?? 'none'})`)
  return EXIT.lost
}

/** `owner/name` from the origin remote's URL. */
export function repoFrom(remote) {
  return remote
    .trim()
    .replace(/\.git$/, '')
    .replace(/.*[/:]([^/]+\/[^/]+)$/, '$1')
}

const shell = (command, args) => execFileSync(command, args, { encoding: 'utf8' })

/** Blocks the thread for `ms`: the CLI is synchronous end to end. */
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/** The real `gh`, clock, environment and console, for the command line. */
export const IO = {
  gh: (args) => shell('gh', ['api', ...args]),
  now: Date.now,
  sleep,
  env: process.env,
  repo: () => repoFrom(shell('git', ['remote', 'get-url', 'origin'])),
  log: console.log,
  error: console.error
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exit(main(process.argv.slice(2), IO))
