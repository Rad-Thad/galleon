import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, rename, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { UpdateStatus } from '@shared/types'
import { log } from './log.ts'
import { CRASHES_TO_OFFER, StartLog, declined, keepPrevious, previousBuild } from './rollback.ts'
import type { CheckResult, PreviousBuild, Scenario } from './selftest.ts'

/**
 * `update.rollback` (M6-11): updates that can be undone, rehearsed on the
 * device against real images inside the test home.
 *
 * The build tested before this one, as the harness names it, is copied in as
 * the installed image; an update to this build is made over it as the updater
 * makes one (`keepPrevious`, then a rename). The start log is given this
 * build's crashes, and an updater, started as at start-up, must offer going
 * back naming both builds. Going back must leave the image holding the older
 * build's very bytes, with this build written down as declined. Both real
 * images are only read, and looked at before and after to show it.
 */

export const ROLLBACK_CHECK = 'update.rollback'

/** Where in the test home the rehearsal writes, removed after the check. */
export const ROLLBACK_DIR = 'update-rollback'

/** The part of `Updater` the rehearsal drives: a fresh one, not the app's own. */
export interface RollbackUpdater {
  readonly status: UpdateStatus
  watchStart(starts: StartLog, declinedPath: string, image: string): Promise<void>
  goBack(
    beforeExit: () => Promise<void>,
    image: string | undefined,
    leave: (image: string) => void
  ): Promise<void>
  quitting(): Promise<void>
}

export interface RollbackDeps {
  /** The test home, `GALLEON_HOME`. */
  home: string
  /** The AppImage this run started from, `APPIMAGE`, or null outside one. */
  installed: string | null
  /** The commit this build was made from, as the updater reads it. */
  commit: string
  updater: () => RollbackUpdater
  now?: () => number
}

interface Found {
  offered: boolean
  restored: boolean
  declined: boolean
}

export function rollbackScenario(deps: RollbackDeps): Scenario {
  const now = deps.now ?? Date.now

  /** The rehearsal in `dir`, and why it failed, or null when it passed. */
  async function rehearse(
    dir: string,
    installed: string,
    previous: PreviousBuild,
    updater: RollbackUpdater,
    signal: AbortSignal,
    found: Found
  ): Promise<string | null> {
    const image = join(dir, basename(installed))
    await mkdir(dir, { recursive: true })
    // Installed as the build before, then updated to this one as the updater
    // does it: the old image kept, the new one renamed on.
    await copyFile(previous.image, image)
    await keepPrevious(image, { commit: previous.commit, builtAt: previous.builtAt })
    await copyFile(installed, `${image}.new`)
    await rename(`${image}.new`, image)
    if (signal.aborted) return 'aborted'

    // This build started and ended without quitting, as often as it takes.
    const starts = new StartLog(join(dir, 'starts.json'))
    const at = now()
    for (let crash = 0; crash < CRASHES_TO_OFFER; crash += 1) {
      await starts.started(deps.commit, at - (CRASHES_TO_OFFER - crash))
    }
    const declinedPath = join(dir, 'declined-build.json')
    await updater.watchStart(starts, declinedPath, image)
    const offer = updater.status.rollback
    found.offered = offer !== null
    if (!offer) return 'not-offered'
    if (offer.running.commit !== deps.commit || offer.previous.commit !== previous.commit) {
      return 'offer-names-other-builds'
    }
    if (signal.aborted) return 'aborted'
    let left = false
    await updater.goBack(
      async () => undefined,
      image,
      () => (left = true)
    )
    found.restored = (await digest(image)) === (await digest(previous.image))
    found.declined = (await declined(declinedPath))?.commit === deps.commit
    if (!left) return 'not-ended'
    if (!found.restored) return 'not-restored'
    if ((await previousBuild(image)) !== null) return 'kept-copy-left'
    if (!found.declined) return 'not-declined'
    return null
  }

  return async ({ request, signal }) => {
    const previous = request.previousBuild
    const found: Found = { offered: false, restored: false, declined: false }
    const result = (outcome: CheckResult['result'], reason: string | null): CheckResult => ({
      id: ROLLBACK_CHECK,
      result: outcome,
      metrics: {
        runningCommit: deps.commit || null,
        previousCommit: previous?.commit ?? null,
        offered: found.offered ? 1 : 0,
        restored: found.restored ? 1 : 0,
        declined: found.declined ? 1 : 0
      },
      thresholds: { crashesToOffer: CRASHES_TO_OFFER },
      reason,
      evidence: []
    })
    if (signal.aborted) return result('skip', 'aborted')
    if (!deps.commit) return result('fail', 'commit-unstamped')
    if (!deps.installed) return result('skip', 'not-appimage')
    if (!previous) return result('skip', 'no-previous-build')
    if (previous.commit === deps.commit) return result('skip', 'previous-is-this-build')

    const installedBefore = await fingerprint(deps.installed)
    const previousBefore = await fingerprint(previous.image)
    if (previousBefore === 'missing') return result('skip', 'previous-image-gone')
    const dir = join(deps.home, ROLLBACK_DIR)
    const updater = deps.updater()
    let failure: string | null
    try {
      await rm(dir, { recursive: true, force: true })
      failure = await rehearse(dir, deps.installed, previous, updater, signal, found)
    } catch (cause) {
      log.info('selftest', 'the rollback rehearsal failed', { cause })
      failure = 'rehearsal-failed'
    } finally {
      await updater.quitting()
      await rm(dir, { recursive: true, force: true })
    }
    // Before anything the rehearsal found: a real image touched outweighs it.
    if ((await fingerprint(deps.installed)) !== installedBefore) {
      return result('fail', 'installed-image-changed')
    }
    if ((await fingerprint(previous.image)) !== previousBefore) {
      return result('fail', 'previous-image-changed')
    }
    if (failure === 'aborted') return result('skip', 'aborted')
    if (failure) return result('fail', failure)
    return result('pass', null)
  }
}

/** Size, change time and inode: what a write, a link or a rename onto it changes. */
async function fingerprint(path: string): Promise<string> {
  try {
    const { size, ctimeMs, ino } = await stat(path)
    return `${size}:${ctimeMs}:${ino}`
  } catch {
    return 'missing'
  }
}

async function digest(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}
