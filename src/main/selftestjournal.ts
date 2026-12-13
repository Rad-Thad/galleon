import { spawn as spawnProcess, type ChildProcess } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sessionMembers } from './emulatorsession.ts'
import { flatpakRunning } from './host.ts'
import { log } from './log.ts'
import { groupMembers } from './selftestprocs.ts'
import { CHILD_FILE, ownerInstall, type ChildOwner, type ChildRequest } from './selftestchild.ts'
import { readChildState, type ChildStateRecord } from './selftestchildstate.ts'
import { SHOTS_DIR } from './selftestshots.ts'
import { SKIP, type CheckResult, type FakeRomm, type Scenario } from './selftest.ts'

/**
 * The parent's side of `saves.journal` (M2-17): the home the self-test child
 * is started in, the request it reads there, and the way the parent steers
 * the on-device fake RomM while the child plays, is killed and starts again.
 */

/** Below the test home, made afresh for each run of the check. */
export const CHILD_HOME = 'saves-journal-child'

/**
 * The child's request. Only the fake's address and token travel: its control
 * is the parent's alone, so nothing the child does can hold or stop it.
 */
export function childRequest(fake: FakeRomm, romId: number, owner: ChildOwner): ChildRequest {
  return {
    schema: 1,
    fakeRomm: { baseUrl: fake.baseUrl, tokenFile: fake.tokenFile },
    play: { romId },
    owner
  }
}

/**
 * Lay out the child's home under the test home and return it. Anything a
 * previous run left there goes first, so a restart in this run is the only
 * thing that ever finds a journal in it.
 *
 * The settings are those of an installation already set up: a fresh one
 * opens on the setup wizard, where nothing is downloaded or played. Updates
 * stay off, since nothing here may reach for a network other than the fake,
 * and navigation sounds too, since a device test is silent.
 */
export function prepareChildHome(work: string, request: ChildRequest): string {
  const home = join(work, CHILD_HOME)
  rmSync(home, { recursive: true, force: true })
  const config = join(home, 'config')
  // Owner-only, as the store keeps its own folder.
  mkdirSync(config, { recursive: true, mode: 0o700 })
  writeFileSync(
    join(config, 'settings.json'),
    JSON.stringify({
      settings: { setupComplete: true, updates: 'off', navigationSounds: false }
    })
  )
  writeFileSync(join(home, CHILD_FILE), JSON.stringify(request))
  return home
}

/** What the fake's control answers from `GET /state`; see `fake-romm/server.ts`. */
export interface FakeState {
  listening: boolean
  holding: boolean
  held: number
  dropped: number
  uploads: { romId: number; fileName: string; contentHash: string | null; slot: string | null }[]
}

/** A state, or why none was read: a reason the check can report as is. */
export type ControlAnswer = { kind: 'state'; state: FakeState } | { kind: 'failed'; reason: string }

export interface FakeControl {
  state(): Promise<ControlAnswer>
  hold(hold: boolean): Promise<ControlAnswer>
  stop(): Promise<ControlAnswer>
  start(): Promise<ControlAnswer>
}

/**
 * A client for the fake's control (`fake-romm/control.ts`). The address was
 * held to loopback when the request was read (`isFakeRomm`). Anything but a
 * state comes back as a reason, so a check never reads a guess as what was
 * stored.
 */
export function fakeControl(
  controlUrl: string,
  token: string,
  send: typeof fetch = fetch
): FakeControl {
  const call = async (
    method: 'GET' | 'POST',
    path: string,
    body?: unknown
  ): Promise<ControlAnswer> => {
    let response: Response
    let answered: unknown
    try {
      response = await send(new URL(path, controlUrl), {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      })
    } catch {
      return failed('fake-control-unreachable')
    }
    if (!response.ok) return failed(`fake-control-${response.status}`)
    try {
      answered = await response.json()
    } catch {
      answered = null
    }
    if (!isFakeState(answered)) return failed('fake-control-not-a-state')
    return { kind: 'state', state: answered }
  }
  return {
    state: () => call('GET', '/state'),
    hold: (hold) => call('POST', '/hold', { hold }),
    stop: () => call('POST', '/stop'),
    start: () => call('POST', '/start')
  }
}

function failed(reason: string): ControlAnswer {
  return { kind: 'failed', reason }
}

function isFakeState(value: unknown): value is FakeState {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return (
    typeof v.listening === 'boolean' &&
    typeof v.holding === 'boolean' &&
    typeof v.held === 'number' &&
    typeof v.dropped === 'number' &&
    Array.isArray(v.uploads) &&
    v.uploads.every(
      (upload: unknown) =>
        typeof upload === 'object' &&
        upload !== null &&
        typeof (upload as Record<string, unknown>).romId === 'number'
    )
  )
}

export const JOURNAL_CHECK = 'saves.journal'

/**
 * The game the child plays: the one run.sh hands the fake as a game
 * (`FAKE_ROMM_GAME_ID`, RetroArch's SNES payload), which must be this id.
 */
export const JOURNAL_GAME_ID = 2

/**
 * How long the first start has to download the game, play it for
 * `PLAY_MS`, quit and begin its upload before the check gives up.
 */
export const HELD_MS = 180_000
/** How long the restart has to start and show its saves as waiting, the fake stopped. */
export const WAITING_MS = 60_000
/**
 * How long the restart has, once the fake is back, to finish the upload from
 * its journal and show 'All saves uploaded' (M2-17's acceptance: within a
 * minute).
 */
export const UPLOADED_MS = 60_000
/** How long a signalled child has to be gone. */
export const EXIT_MS = 15_000
/** How long the fake has to notice the killed child's connection went. */
export const DROP_MS = 10_000
/** How often the fake's state is read while waiting. */
export const POLL_MS = 500

export interface JournalSources {
  /** The live members of a process group; see `groupMembers`. */
  members?: (group: number) => unknown[]
  /** Ends what is left of the emulator sessions the child recorded; see `endChildSessions`. */
  endSessions?: (home: string) => void
  /** The test home; the child's home is made under it. */
  work: string
  /** The program that starts a Galleon, and what goes before nothing else. */
  command: { file: string; args: string[] }
  env?: NodeJS.ProcessEnv
  owner?: () => ChildOwner
  spawn?: typeof spawnProcess
  now?: () => number
  wait?: (ms: number) => Promise<void>
  /** Shortened in tests, never on the device. */
  times?: Partial<{
    held: number
    waiting: number
    uploaded: number
    exit: number
    drop: number
    poll: number
  }>
  /** Reads the child's state record; see `readChildState`. */
  read?: (path: string) => string
  /** What a start is left with when its upload is not held or does not come; see `restartFacts`. */
  facts?: (home: string) => Promise<CheckResult['metrics']>
}

/**
 * `saves.journal` (M2-17): a Galleon of its own plays the requested game
 * against the on-device fake RomM and is killed while the fake holds its
 * session's upload unanswered; started again, it has to finish the upload
 * from its journal alone.
 *
 * The fake's hold is what makes the kill land mid-upload every time rather
 * than by luck of timing: the bytes have left, nothing has been stored, and
 * the only record that they are owed is the journal on the child's disk.
 * Every signal goes to the group a recorded spawn leads, and only while
 * that spawn is unreaped, so nothing that is not this check's child is ever
 * signalled.
 */
export function journalScenario(sources: JournalSources): Scenario {
  const owner = sources.owner ?? (() => ownerInstall())
  const spawn = sources.spawn ?? spawnProcess
  const now = sources.now ?? Date.now
  const wait = sources.wait ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms)))
  const members = sources.members ?? ((group: number) => groupMembers(group))
  const endSessions = sources.endSessions ?? endChildSessions
  const read = sources.read ?? ((path: string) => readFileSync(path, 'utf8'))
  const facts = sources.facts ?? ((home: string) => restartFacts(home))
  const times = {
    held: HELD_MS,
    waiting: WAITING_MS,
    uploaded: UPLOADED_MS,
    exit: EXIT_MS,
    drop: DROP_MS,
    poll: POLL_MS,
    ...sources.times
  }

  return async ({ request, signal }) => {
    const fake = request.fakeRomm
    if (!fake) return result('fail', {}, 'no-fake-romm')
    if (!fake.controlUrl) return result('fail', {}, 'no-fake-control')
    let token: string
    try {
      token = (await readFile(fake.tokenFile, 'utf8')).trim()
    } catch {
      return result('fail', {}, 'no-token')
    }
    if (!token) return result('fail', {}, 'no-token')
    const control = fakeControl(fake.controlUrl, token)
    const home = prepareChildHome(sources.work, childRequest(fake, JOURNAL_GAME_ID, owner()))
    const children: Child[] = []
    const stop = (child: Child, how: 'SIGTERM' | 'SIGKILL'): Promise<boolean> =>
      stopChild(child, how, { limit: times.exit, wait, members })
    const start = (): Child => {
      const child = startChild(spawn, sources.command, {
        ...(sources.env ?? process.env),
        GALLEON_HOME: home
      })
      children.push(child)
      return child
    }

    /** Reads the fake until `done` holds, the child goes, time runs out or input stops the run. */
    const until = async (
      child: Child | null,
      limit: number,
      done: (state: FakeState) => boolean
    ): Promise<{ kind: 'met'; state: FakeState } | { kind: 'missed'; reason: string }> => {
      const end = now() + limit
      for (;;) {
        if (signal.aborted) return { kind: 'missed', reason: SKIP.aborted }
        const answer = await control.state()
        if (answer.kind === 'failed') return { kind: 'missed', reason: answer.reason }
        if (done(answer.state)) return { kind: 'met', state: answer.state }
        if (child?.exited) return { kind: 'missed', reason: 'child-exited' }
        if (now() >= end) return { kind: 'missed', reason: 'timeout' }
        await wait(times.poll)
      }
    }
    const missed = (
      stage: string,
      reason: string,
      metrics: CheckResult['metrics'] = {},
      evidence: string[] = []
    ): CheckResult =>
      reason === SKIP.aborted
        ? result('skip', metrics, SKIP.aborted, evidence)
        : result('fail', metrics, STAGED.has(reason) ? `${stage}-${reason}` : reason, evidence)
    /** `restartFacts`, except for a run input has stopped, which ends without waiting on them. */
    const factsUnlessAborted = async (reason: string): Promise<CheckResult['metrics']> =>
      reason === SKIP.aborted ? {} : facts(home)
    /** Set while this check has the fake stopped, so it is never left that way. */
    let fakeStopped = false

    try {
      const holding = await control.hold(true)
      if (holding.kind === 'failed') return result('fail', {}, holding.reason)

      const first = start()
      const startedAt = now()
      const held = await until(first, times.held, (state) => state.held >= 1)
      if (held.kind === 'missed') {
        return missed('upload-not-held', held.reason, await factsUnlessAborted(held.reason))
      }
      const heldMs = now() - startedAt

      // The kill: no chance to finish, flush or say goodbye, as a crash or a
      // battery pulled out.
      if (!(await stop(first, 'SIGKILL'))) {
        return result('fail', { heldMs }, 'child-not-killed')
      }
      // Released only once the fake has seen the connection go, so the held
      // upload is dropped as a server that never got it would, and is never
      // stored for the killed process.
      const dropped = await until(
        null,
        times.drop,
        (state) => state.dropped >= 1 || state.held === 0
      )
      if (dropped.kind === 'missed') return missed('upload-not-dropped', dropped.reason, { heldMs })
      const released = await control.hold(false)
      if (released.kind === 'failed') return result('fail', { heldMs }, released.reason)
      const before = stored(released.state)
      if (before > 0)
        return result('fail', { heldMs, storedBeforeRestart: before }, 'stored-before-restart')

      // The restart comes up with the fake gone, as after a reboot out of
      // range: its Home has to say the saves are waiting, not that they are up.
      const stopped = await control.stop()
      if (stopped.kind === 'failed') return result('fail', { heldMs }, stopped.reason)
      fakeStopped = true
      const second = start()
      const pid = second.process.pid ?? -1
      let shown: ChildStateRecord | null = null
      const waiting = await until(second, times.waiting, () => {
        shown = readChildState(home, pid, read)
        return shown !== null
      })
      if (waiting.kind === 'missed') return missed('waiting-not-shown', waiting.reason, { heldMs })
      const seen = shown as ChildStateRecord | null
      if (seen?.state !== 'waiting') {
        return result('fail', { heldMs, shownWhileStopped: seen?.state ?? null }, 'not-waiting')
      }
      if (stored(waiting.state) > 0) {
        return result('fail', { heldMs }, 'stored-while-stopped')
      }
      const evidence: string[] = []
      const waitingShot = takeShot(home, seen, request.resultsDir)
      if (!waitingShot) return result('fail', { heldMs }, `waiting-no-shot-${why(seen)}`)
      evidence.push(waitingShot)

      const back = await control.start()
      if (back.kind === 'failed') return result('fail', { heldMs }, back.reason)
      fakeStopped = false
      const backAt = now()
      const resumed = await until(second, times.uploaded, (state) => stored(state) >= 1)
      if (resumed.kind === 'missed') {
        return missed(
          'upload-not-resumed',
          resumed.reason,
          {
            heldMs,
            dropped: released.state.dropped,
            ...(await factsUnlessAborted(resumed.reason))
          },
          evidence
        )
      }
      const resumeMs = now() - backAt
      const uploaded = await until(second, Math.max(0, backAt + times.uploaded - now()), () => {
        shown = readChildState(home, pid, read)
        return shown?.state === 'all-uploaded'
      })
      const metrics: CheckResult['metrics'] = {
        heldMs,
        resumeMs,
        dropped: resumed.state.dropped,
        stored: stored(resumed.state)
      }
      if (uploaded.kind === 'missed') {
        return missed(
          'uploaded-not-shown',
          uploaded.reason,
          { ...metrics, ...(await factsUnlessAborted(uploaded.reason)) },
          evidence
        )
      }
      metrics.uploadedMs = now() - backAt
      const last = shown as ChildStateRecord | null
      const uploadedShot = last ? takeShot(home, last, request.resultsDir) : null
      if (!uploadedShot) {
        return result('fail', metrics, `uploaded-no-shot-${why(last)}`, evidence)
      }
      evidence.push(uploadedShot)
      if (!(await stop(second, 'SIGTERM'))) {
        return result('fail', metrics, 'child-not-stopped', evidence)
      }
      return result('pass', metrics, null, evidence)
    } finally {
      for (const child of children) await stop(child, 'SIGKILL')
      // The child's emulator leads a session of its own and outlives it, so a
      // check that ends while the game runs would leave it playing.
      endSessions(home)
      // Whatever happened above, the fake is left answering for the checks
      // after this one.
      if (fakeStopped) await control.start()
      await control.hold(false)
    }
  }
}

/** Reasons that mean nothing without the stage they ended. */
const STAGED = new Set(['timeout', 'child-exited'])

function stored(state: FakeState): number {
  return state.uploads.filter((upload) => upload.romId === JOURNAL_GAME_ID).length
}

interface Child {
  process: ChildProcess
  exited: boolean
  /** Its group was swept after it went, and is never signalled again. */
  swept: boolean
  gone: Promise<void>
}

/**
 * A Galleon in the child's home, leading a group of its own so its helper
 * processes go with it, and never sharing the parent's terminal.
 */
function startChild(
  spawn: typeof spawnProcess,
  command: { file: string; args: string[] },
  env: NodeJS.ProcessEnv
): Child {
  const process = spawn(command.file, command.args, { env, detached: true, stdio: 'ignore' })
  const child: Child = { process, exited: false, swept: false, gone: Promise.resolve() }
  child.gone = new Promise<void>((done) => {
    const exit = (): void => {
      child.exited = true
      done()
    }
    process.once('exit', exit)
    process.once('error', (cause) => {
      log.warn('selftest', 'the journal check could not start its child', { cause })
      exit()
    })
  })
  log.info('selftest', 'the journal check started its child', { pid: process.pid ?? null })
  return child
}

/**
 * Signal the group the child leads and wait for the child to go. The group
 * is signalled while its leader is unreaped, or while it still has members,
 * when its id cannot have been taken by anything else; once the child is
 * gone, a SIGKILL sweeps what of the group outlived it, once. True once the
 * child is gone.
 */
async function stopChild(
  child: Child,
  signal: 'SIGTERM' | 'SIGKILL',
  deps: {
    limit: number
    wait: (ms: number) => Promise<void>
    members: (group: number) => unknown[]
  }
): Promise<boolean> {
  const { limit, wait, members } = deps
  const pid = child.process.pid
  if (pid === undefined || child.swept) return true
  if (!child.exited) signalGroup(pid, signal)
  const gone = await Promise.race([child.gone.then(() => true), wait(limit).then(() => false)])
  if (!gone) return false
  if (members(pid).length > 0) signalGroup(pid, 'SIGKILL')
  // Once swept the group may empty, and its id is then free for anything.
  child.swept = true
  return true
}

/** An emulator session the child noted in its played-this-boot record. */
interface NotedSession {
  leader: number
  started: number
  flatpak?: string
}

/**
 * The sessions in the child's played-this-boot record (`Launcher`'s
 * `noteSession`). Read from the file rather than through the store: the
 * child is gone or is not this process, and its boot is this one, so every
 * row there is this check's.
 */
function childSessions(home: string): NotedSession[] {
  let games: unknown
  try {
    games = (
      JSON.parse(readFileSync(join(home, 'config', 'played_this_boot.json'), 'utf8')) as {
        games?: unknown
      }
    ).games
  } catch {
    return []
  }
  if (!Array.isArray(games)) return []
  const sessions: NotedSession[] = []
  for (const game of games) {
    const session = (
      game as { session?: { leader?: unknown; started?: unknown; flatpak?: unknown } } | null
    )?.session
    const leader = session?.leader
    const started = session?.started
    if (!Number.isSafeInteger(leader) || !Number.isFinite(started) || (leader as number) <= 1) {
      continue
    }
    sessions.push({
      leader: leader as number,
      started: started as number,
      ...(typeof session?.flatpak === 'string' ? { flatpak: session.flatpak } : {})
    })
  }
  return sessions
}

/**
 * SIGKILL what is left of each emulator session the child noted, named by
 * leader pid and start time so a reused pid is never taken for it
 * (`sessionMembers`).
 */
export function endChildSessions(
  home: string,
  members: (session: { leader: number; started: number }) => number[] = (session) =>
    sessionMembers(session),
  kill: (pid: number, signal: NodeJS.Signals) => void = (pid, signal) => process.kill(pid, signal)
): void {
  for (const { leader, started } of childSessions(home)) {
    for (const pid of members({ leader, started })) {
      log.info('selftest', "ending the journal check's child's emulator", { pid })
      try {
        kill(pid, 'SIGKILL')
      } catch {
        // Already gone.
      }
    }
  }
}

/**
 * Lines of the child's log that say how its catch-up went, by the metric
 * each is counted under. Messages, never their fields, so nothing the child
 * logged about a path or the fake leaves the device.
 */
export const RESTART_LINES = {
  catchUps: 'catching up with the server',
  serverBack: 'the server is answering again',
  orphanWaits: 'a game waits for its emulator to close',
  orphanSkips: 'left a game whose emulator still runs',
  drains: 'handed over what a spell offline left behind',
  drainErrors: 'could not send what a session left behind'
} as const

/** The line each start of the child logs once it is up; the counts start after the last. */
export const CHILD_READY_LINE = 'ready as a self-test child'

/**
 * What a start whose upload was never held, or a restart whose upload never
 * came, is left with, as numbers: the live processes of the emulator
 * sessions the child noted, how many of their flatpak apps flatpak says still
 * run (the app's own test before it sends a game's saves, `sessionAlive`),
 * and the catch-up lines after the log's last start
 * (`RESTART_LINES`). Without them a timeout says only that nothing arrived;
 * the child's log never reaches the run's results. Whether there was a log at
 * all, and how many starts and info lines it saw, tell a log that is missing
 * from one whose starts never got as far as saying so, or never wrote at that
 * level; `restartTrace` says where it stopped.
 */
export async function restartFacts(
  home: string,
  deps: {
    members?: (session: { leader: number; started: number }) => number[]
    running?: (appId: string) => Promise<boolean>
    read?: (path: string) => string
  } = {}
): Promise<CheckResult['metrics']> {
  const members = deps.members ?? ((session) => sessionMembers(session))
  const running = deps.running ?? flatpakRunning
  const read = deps.read ?? ((path: string) => readFileSync(path, 'utf8'))
  const sessions = childSessions(home)
  let sessionsLeft = 0
  let flatpakLeft = 0
  for (const session of sessions) {
    sessionsLeft += members(session).length
    if (session.flatpak !== undefined && (await running(session.flatpak))) flatpakLeft++
  }
  const metrics: CheckResult['metrics'] = { sessionsLeft, flatpakLeft }
  let lines: string[] | null
  try {
    lines = read(join(home, 'logs', 'app.log')).split('\n')
  } catch {
    lines = null
  }
  const ready = lines ? lines.findLastIndex((line) => line.includes(CHILD_READY_LINE)) : -1
  const since = lines && ready >= 0 ? lines.slice(ready + 1) : null
  for (const [metric, text] of Object.entries(RESTART_LINES)) {
    metrics[metric] = since ? since.filter((line) => line.includes(text)).length : null
  }
  metrics.logFound = lines ? 1 : 0
  metrics.readyLines = lines ? lines.filter((line) => line.includes(CHILD_READY_LINE)).length : null
  // A log with warnings and no info line at all is one written at a level
  // that leaves the ready and catch-up lines out, not one whose starts never
  // came up.
  metrics.infoLines = lines
    ? lines.filter((line) => LOG_LINE.exec(line)?.[1] === 'INFO').length
    : null
  metrics.restartLog = lines ? restartTrace(lines) : null
  return metrics
}

/** How many of the log's last lines `restartTrace` gives. */
export const TRACE_LINES = 16

/**
 * A message the trace may carry: lowercase words, nothing else. No digit,
 * slash, colon or dot, so no path, address, port or token can pass, whatever
 * a message was built from; anything else is shown as `WITHHELD`.
 */
const WORDS = /^[a-z][a-z ',-]*$/

/** What the trace shows for a message `WORDS` does not admit. */
export const WITHHELD = '(withheld)'

/** One line of the log as `format` in log.ts writes it, without its fields. */
const LOG_LINE = /^\S+ (DEBUG|INFO|WARN|ERROR)\s+(\S+)\s+(.*?)(?: \{.*\})?$/

/**
 * The last `TRACE_LINES` lines of the child's log as `LEVEL area message`,
 * joined by ` | `: where the restart got to, and what it said last. Never a
 * line's fields, and a message only as `WORDS` admits it.
 */
export function restartTrace(lines: readonly string[]): string {
  return lines
    .filter((line) => line.trim() !== '')
    .slice(-TRACE_LINES)
    .map((line) => {
      const parsed = LOG_LINE.exec(line)
      if (!parsed) return WITHHELD
      const [, level, area, message] = parsed
      const words = (text: string): string => (WORDS.test(text) ? text : WITHHELD)
      return `${level} ${words(area)} ${words(message)}`
    })
    .join(' | ')
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal)
  } catch {
    // Already gone, which is what was wanted.
  }
}

/**
 * Copy the shot a child's record names into the run's results, and return its
 * path there, or null when the record has none or it could not be copied.
 * `readChildState` has already held the record's path inside the child's
 * shots folder, so nothing else of the child's home can be copied out.
 */
function takeShot(home: string, record: ChildStateRecord, resultsDir: string): string | null {
  if (!record.shot) return null
  const evidence = join(SHOTS_DIR, `journal-home-${record.state}.png`)
  try {
    mkdirSync(join(resultsDir, SHOTS_DIR), { recursive: true })
    copyFileSync(join(home, record.shot), join(resultsDir, evidence))
  } catch (cause) {
    log.warn('selftest', "the child's shot could not be copied", { state: record.state, cause })
    return null
  }
  return evidence
}

/** Why a record has no shot, as a code for the check's reason. */
function why(record: ChildStateRecord | null): string {
  if (!record) return 'no-record'
  return record.reason ?? 'not-copied'
}

function result(
  outcome: 'pass' | 'fail' | 'skip',
  metrics: CheckResult['metrics'],
  reason: string | null,
  evidence: string[] = []
): CheckResult {
  return { id: JOURNAL_CHECK, result: outcome, metrics, thresholds: {}, reason, evidence }
}
