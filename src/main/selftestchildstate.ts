import { join } from 'node:path'
import type { WebContents } from 'electron'
import type { SavesUploadState } from '@shared/types'
import { log } from './log.ts'
import { writeWhole } from './selftestshots.ts'

/**
 * What the self-test child's Home says about its saves, kept where the
 * self-test's own Galleon can read it (`saves.journal`, M2-17).
 *
 * The parent cannot look into the child's window, so the child photographs
 * its own Home each time the answer changes and writes down what it showed.
 * Home is safe to photograph here, unlike in the self-test's own Galleon
 * (`LIBRARY_SCREENS`): the child is signed in to the on-device fake RomM
 * alone, so the only library it can draw is the test's own payload.
 */

/** In the child's home. Read by the parent; see `readChildState`. */
export const CHILD_STATE_FILE = 'self-test-child.state.json'

/** Under the child's home, so the parent copies the shots out as evidence. */
export const CHILD_SHOTS_DIR = 'shots'

/** How long Home has to draw an answer before it is recorded unphotographed. */
export const STATE_DRAWN_MS = 15_000

/**
 * How long the page has to paint one frame once Home shows the state. A page
 * nobody can see paints none, and frame callbacks wait for a paint.
 */
export const FRAME_MS = 1_000

/** How long a capture of the window may take before the state goes unphotographed. */
export const CAPTURE_MS = 5_000

/**
 * Beyond the probe's own limit, how long its answer may take to come back
 * before the state is recorded unphotographed. The probe's own clock runs on
 * the page's timers, which a hidden page may run late.
 */
export const PROBE_GRACE_MS = 5_000

export interface ChildStateRecord {
  schema: 1
  /**
   * The process that wrote it. The first start is killed and its record
   * stays in the home, so the parent reads only the restart's.
   */
  pid: number
  state: SavesUploadState
  /** Relative to the child's home, or null with `reason` saying why. */
  shot: string | null
  reason?: string
}

/** Why a state has no shot. Codes, read by the parent and the agent. */
export const NO_SHOT = {
  /** Home draws nothing with sending saves up switched off. */
  off: 'nothing-drawn-when-off',
  notDrawn: 'not-drawn',
  probeFailed: 'probe-failed',
  /** The probe never answered; see `PROBE_GRACE_MS`. */
  probeTimeout: 'probe-timeout',
  /** Home showed the state, but the page painted no frame of it; see `FRAME_MS`. */
  notPainted: 'not-painted',
  captureFailed: 'capture-failed',
  /** The capture never came back; see `CAPTURE_MS`. */
  captureTimeout: 'capture-timeout'
} as const

/**
 * Run in the page: open Home if another screen is up, and resolve with null
 * once Home's saves line shows `state`, two frames later so the compositor
 * holds it, or with `NO_SHOT.notDrawn` when it never does. A page that paints
 * no frame, as one nobody can see does not, resolves with `NO_SHOT.notPainted`
 * rather than waiting for a frame that will not come.
 */
export function homeStateProbe(
  state: SavesUploadState,
  timeoutMs = STATE_DRAWN_MS,
  frameMs = FRAME_MS
): string {
  const line = JSON.stringify(`[data-saves-upload="${state}"]`)
  return `(async () => {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    const frame = () =>
      Promise.race([
        new Promise((resolve) => requestAnimationFrame(() => resolve(true))),
        sleep(${Math.round(frameMs)}).then(() => false)
      ])
    const until = Date.now() + ${Math.round(timeoutMs)}
    if (!document.querySelector('[data-screen="home"]')) {
      const item = document.querySelector('.topbar__nav [data-route="home"]')
      if (item) item.click()
    }
    while (Date.now() < until) {
      if (document.querySelector('[data-screen="home"]') && document.querySelector(${line})) {
        if (!(await frame()) || !(await frame())) return ${JSON.stringify(NO_SHOT.notPainted)}
        return null
      }
      await sleep(50)
    }
    return ${JSON.stringify(NO_SHOT.notDrawn)}
  })()`
}

export interface ReporterDeps {
  home: string
  contents: Pick<WebContents, 'executeJavaScript' | 'capturePage'>
  pid?: number
  timeoutMs?: number
  /** See `FRAME_MS`, `CAPTURE_MS` and `PROBE_GRACE_MS`; tests shorten them. */
  frameMs?: number
  captureMs?: number
  probeGraceMs?: number
}

/**
 * Photograph Home for each upload state handed to it and record it, one at a
 * time and in order. A state overtaken by a newer one before its turn is
 * skipped, since Home no longer shows it. The returned promise settles once
 * everything handed over so far is recorded.
 */
export function uploadStateReporter(
  deps: ReporterDeps
): (state: SavesUploadState) => Promise<void> {
  const pid = deps.pid ?? process.pid
  let latest = 0
  let chain = Promise.resolve()
  return (state) => {
    const turn = ++latest
    chain = chain
      .then(async () => {
        if (turn !== latest) return
        const record = await photograph(deps, state)
        // The shot first, then the record naming it, so a parent that reads
        // the record finds the shot already whole.
        writeWhole(
          join(deps.home, CHILD_STATE_FILE),
          Buffer.from(JSON.stringify({ schema: 1, pid, ...record } satisfies ChildStateRecord))
        )
        log.info('selftest', "the child's Home shows its saves", record)
      })
      // One unwritten record must not stop the ones after it.
      .catch((cause: unknown) => {
        log.warn('selftest', "the child's saves state could not be recorded", { state, cause })
      })
    return chain
  }
}

async function photograph(
  deps: ReporterDeps,
  state: SavesUploadState
): Promise<{ state: SavesUploadState; shot: string | null; reason?: string }> {
  if (state === 'off') return { state, shot: null, reason: NO_SHOT.off }
  // Every wait below is bounded, so the state is always recorded: a record
  // that never comes says nothing to the parent about why.
  const timeoutMs = deps.timeoutMs ?? STATE_DRAWN_MS
  const frameMs = deps.frameMs ?? FRAME_MS
  let answer: unknown
  try {
    answer = await within(
      deps.contents.executeJavaScript(homeStateProbe(state, timeoutMs, frameMs), true),
      timeoutMs + 2 * frameMs + (deps.probeGraceMs ?? PROBE_GRACE_MS),
      TIMED_OUT
    )
  } catch {
    return { state, shot: null, reason: NO_SHOT.probeFailed }
  }
  if (answer === TIMED_OUT) return { state, shot: null, reason: NO_SHOT.probeTimeout }
  if (answer === NO_SHOT.notPainted) return { state, shot: null, reason: NO_SHOT.notPainted }
  if (answer !== null) return { state, shot: null, reason: NO_SHOT.notDrawn }
  const shot = join(CHILD_SHOTS_DIR, `home-${state}.png`)
  try {
    const image = await within(deps.contents.capturePage(), deps.captureMs ?? CAPTURE_MS, TIMED_OUT)
    if (image === TIMED_OUT) return { state, shot: null, reason: NO_SHOT.captureTimeout }
    const png = image.toPNG()
    if (png.length === 0) return { state, shot: null, reason: NO_SHOT.captureFailed }
    writeWhole(join(deps.home, shot), png)
  } catch {
    return { state, shot: null, reason: NO_SHOT.captureFailed }
  }
  return { state, shot }
}

/**
 * The record the process `pid` wrote in the child's home, or null while it
 * has written none. Anything that does not read as one is null too: the
 * parent waits on, and its own limit says what is missing.
 */
export function readChildState(
  home: string,
  pid: number,
  read: (path: string) => string
): ChildStateRecord | null {
  let raw: unknown
  try {
    raw = JSON.parse(read(join(home, CHILD_STATE_FILE)))
  } catch {
    return null
  }
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  if (r.schema !== 1 || r.pid !== pid) return null
  if (r.state !== 'all-uploaded' && r.state !== 'waiting' && r.state !== 'off') return null
  // Only a plain file in the shots folder, so a record cannot point the
  // parent at anything else to copy.
  const shot =
    typeof r.shot === 'string' && /^shots\/home-[a-z-]+\.png$/.test(r.shot) ? r.shot : null
  const reason = typeof r.reason === 'string' ? r.reason : undefined
  return {
    schema: 1,
    pid,
    state: r.state,
    shot,
    ...(reason === undefined ? {} : { reason })
  }
}

const TIMED_OUT = Symbol('timed out')

/** `work`'s answer, or `late` once `ms` pass without one. */
export async function within<T, L>(work: Promise<T>, ms: number, late: L): Promise<T | L> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<L>((resolve) => {
        timer = setTimeout(() => resolve(late), ms)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}
