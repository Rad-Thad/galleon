import { app } from 'electron'
import { chmod, copyFile, open, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { UpdateChannel, UpdatePolicy, UpdateStatus } from '@shared/types'
import { fetchToFile } from './fetchfile.ts'
import { digestFromChecksums, parseDigest, verifyDownload, type Digest } from './integrity.ts'
import { log } from './log.ts'
import {
  CRASH_WINDOW_MS,
  type StartLog,
  decline,
  declined,
  keepPrevious,
  previousBuild,
  rollBack
} from './rollback.ts'
// The architecture predicate, which is about this machine rather than about
// emulators — RomMix publishes an x86_64 and an arm64 image per release, and
// the rule for telling them apart is the one already written there.
import { builtForThisMachine } from './releases.ts'
import type { Store } from './store.ts'
import { t } from './i18n.ts'

/**
 * RomMix updating itself.
 *
 * An AppImage has nobody to update it. It is one file the user downloaded, with
 * no package manager behind it and no repository to pull from, so a copy that is
 * not told about a release stays on the version it was fetched at — which for a
 * program that talks to a moving API and drives six emulators is how an
 * installation quietly rots. This is the part that tells it.
 *
 * The mechanism is the same one `releases.ts` uses for emulators — read the
 * project's releases, pick the asset built for this machine, stream it to disk —
 * with one difference that matters: the file being replaced is the one currently
 * running. That is safe on Linux and only on Linux's terms. The image is
 * *renamed into place*, never written over: the running program holds the old
 * inode open (through the FUSE mount, or through the copy extract-and-run left
 * in /tmp), and a rename swaps the directory entry without touching it. The old
 * file loses the name and not the bytes, and is kept beside the image under
 * another one so the update can be undone (see `keepPrevious`).
 *
 * Nothing restarts on its own. The new image is put in place and the version in
 * memory carries on running until the user quits, which is the only moment where
 * a swap costs nobody a game in progress.
 */

/**
 * The repository Galleon is released from, which every address below is built
 * on so that the updater can never read one project's releases and another's
 * canary. Upstream RomMix (github.com/leclercb/rommix) is where this fork came
 * from, and its releases are not ones this build can replace itself with.
 */
export const REPOSITORY = 'Rad-Thad/galleon'

/** Galleon's own releases. `/latest` is the newest non-draft, non-prerelease. */
const RELEASE_API = `https://api.github.com/repos/${REPOSITORY}/releases/latest`

/**
 * The same releases as a list, for an installation that takes candidates.
 *
 * `/latest` is the only endpoint that picks a release for us, and the one thing
 * it will not pick is a pre-release — so taking those means reading the list and
 * choosing here. A page is far more releases than any copy of RomMix is behind.
 */
const RELEASE_LIST_API = `https://api.github.com/repos/${REPOSITORY}/releases?per_page=30`

/**
 * The rolling pre-release holding the tip of `main`, one commit at a time.
 *
 * Its tag never moves off the name, so there is no list to read and nothing to
 * sort — the release attached to it is always the newest build there is. What
 * separates it from the running copy is not a version, every build between two
 * releases carrying the same one, but the commit each was made from. See
 * `canaryWanted`.
 */
const CANARY_TAG = 'canary'
const CANARY_API = `https://api.github.com/repos/${REPOSITORY}/releases/tags/${CANARY_TAG}`

/**
 * The commit the canary tag names, which is what the images on its release
 * were built from.
 *
 * A ref rather than anything written into the release, because this is the one
 * thing on the channel that is a commit rather than a description of one: a
 * note can be edited, and a sha read out of prose is only ever as true as the
 * last person to touch it left it.
 *
 * `target_commitish` is the field that looks like this and is not. GitHub
 * documents it as unused where the tag already exists, and this name is reused
 * on every push, so a release updated in place reports the commit it was first
 * created with for as long as the channel lives.
 *
 * The order the publishing job works in is what makes it worth reading: the
 * images go up, and the tag is moved afterwards. A tag moved first would name
 * a build whose images were still uploading, and every copy on the channel
 * would fetch the previous ones, verify them against their own digest and sit
 * on a restart that changed nothing. See the canary job in
 * .github/workflows/release.yml.
 *
 * It narrows the window rather than closing it — nothing GitHub offers makes
 * the assets and the tag move together. A copy behind both, checking between
 * the upload and the tag, takes the new image against the old commit and is
 * told about it once more on its next check, where it fetches the same bytes
 * again. One repeat, and only for a copy that was already behind.
 *
 * `vnd.github.sha` answers with the commit alone, rather than the commit with
 * its diff attached.
 */
const CANARY_COMMIT_API = `https://api.github.com/repos/${REPOSITORY}/commits/${CANARY_TAG}`
const CANARY_COMMIT_ACCEPT = 'application/vnd.github.sha'

/** Where to send someone whose copy cannot replace itself. */
export const RELEASES_PAGE = `https://github.com/${REPOSITORY}/releases`

declare const BUILD_COMMIT: string | undefined

/**
 * The commit this copy of RomMix was built from, or empty where none was
 * stamped.
 *
 * Substituted into the bundle at build time — see `define` in
 * electron.vite.config.ts — which is why it is reached through `typeof` rather
 * than named outright: the name is a constant in the shipped main process and
 * an undeclared global everywhere else, and everywhere else includes every
 * test that imports this module.
 *
 * Read on each call rather than captured once, which costs nothing after the
 * substitution folds it and leaves the tests somewhere to state a commit from.
 *
 * A build made over an uncommitted working tree carries a `-dirty` suffix, so
 * this is not always a bare commit. `runningCommit` is what compares.
 */
export function buildStamp(): string {
  return typeof BUILD_COMMIT === 'string' ? BUILD_COMMIT : ''
}

declare const BUILD_DATE: string | undefined

/**
 * When the commit this copy was built from was made, as an ISO 8601 date, or
 * empty where none was stamped. Reached the way `buildStamp` is, for the same
 * reason; see `buildDate` in electron.vite.config.ts.
 */
export function buildDate(): string {
  return typeof BUILD_DATE === 'string' ? BUILD_DATE : ''
}

/**
 * The commit half of the stamp, which is the only half that can be compared.
 *
 * The canary check is an equality against a sha the tag hands back, so both
 * sides have to be shas or the answer is "different" whatever is true — and
 * "different" is an image fetched, verified, staged and restarted into on
 * every check, for ever, for every copy on the channel at once. A suffix is
 * one bad `git status` away, so it is taken off here rather than trusted not
 * to appear: the comparison is sha against sha and cannot be anything else.
 *
 * What that gives up is small and in the right direction. A build made over
 * local changes, at the commit the tag names, is told it is current — which
 * for somebody running their own build of that commit is the better answer
 * anyway, RomMix having nothing to offer them but the bytes they compiled.
 */
export function runningCommit(): string {
  return buildStamp().split('-')[0] ?? ''
}

/**
 * The build as the footer names it: the commit shortened, keeping whatever the
 * stamp said about it.
 *
 * Shortened here rather than where it is drawn, because the renderer is handed
 * a label and not a commit — and `-dirty` is the half of that label a bug
 * report most needs, so it survives the shortening.
 */
function shortBuild(): string {
  const [commit, ...rest] = buildStamp().split('-')
  return commit ? [commit.slice(0, 7), ...rest].join('-') : ''
}

/** What `ROMMIX_CANARY` has to say to be a no. Unset is one of them. */
const CANARY_OFF: ReadonlySet<string> = new Set(['', '0', 'off', 'no', 'false'])

/**
 * Whether this launch takes builds from the tip of `main`.
 *
 * The environment and nowhere else, which is the whole difference between this
 * and `Settings.updatePrereleases`. A candidate is a release somebody decided
 * was worth handing out; a canary build is whatever was merged an hour ago,
 * and CI is the only thing that has looked at it. A stored flag is how an
 * installation stays on that channel long after the person who turned it on
 * stopped meaning to be there, so this is consented to at every launch or not
 * at all — `ROMMIX_CANARY=1 %command%` in a Steam shortcut's launch options,
 * which reaches the image through `galleon-steam.sh`.
 *
 * Anything but a plain no turns it on. The value is typed once, into a box
 * nobody opens twice, and refusing `yes` for not being `1` would be a flag
 * that silently did nothing.
 */
function canaryWanted(): boolean {
  return !CANARY_OFF.has((process.env.ROMMIX_CANARY ?? '').trim().toLowerCase())
}

/**
 * How long after start the first check waits, and how often it repeats.
 *
 * The delay is not politeness about bandwidth — it is about what start-up is
 * for: the library load, the emulator probe and the window appearing get those
 * first moments to themselves, and a release check is worth none of them. It
 * stays short enough that a new version is announced while the shelf is still
 * being read. The repeat is a compromise between a handheld that is woken for
 * an hour a day and a machine in a living room that is never shut down.
 */
const FIRST_CHECK_MS = 10_000
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000

/** The subset of GitHub's release payload RomMix reads. */
interface GithubRelease {
  tag_name?: string
  body?: string
  html_url?: string
  /** Only ever true on the list endpoint: `/latest` never answers with one. */
  draft?: boolean
  assets?: { name?: string; browser_download_url?: string; size?: number; digest?: string }[]
}

/** One downloadable file from a release. */
export interface UpdateAsset {
  name: string
  url: string
  sizeBytes: number
  /** What GitHub says it published, or null on a release predating the field. */
  digest: Digest | null
  /**
   * Where the release's `SHA256SUMS` is, when it publishes one. See
   * `Updater.publishedDigest`, which prefers it to `digest`.
   */
  checksums?: string
}

/** The checksum file CI publishes beside the images; see release.yml. */
const CHECKSUMS = 'SHA256SUMS'

/**
 * Compare two versions, semver's way: negative when `a` is older.
 *
 * Written here rather than taken from a package because RomMix has three
 * dependencies and this is thirty lines. The rules that earn those lines are the
 * two that string comparison gets wrong: `0.10.0` is newer than `0.9.9`, and
 * `1.0.0-rc1` is *older* than `1.0.0` — which is the difference between offering
 * a release candidate to everyone and offering it to nobody.
 */
export function compareVersions(a: string, b: string): number {
  const parsed = (value: string): { core: number[]; pre: string[] } => {
    // Build metadata (`+abc`) is explicitly not part of precedence, and the
    // leading `v` is how the tags are written but not how package.json is.
    const clean = value.trim().replace(/^v/i, '').split('+')[0]
    const dash = clean.indexOf('-')
    const core = (dash < 0 ? clean : clean.slice(0, dash)).split('.')
    return {
      core: [0, 1, 2].map((index) => Number.parseInt(core[index] ?? '0', 10) || 0),
      pre: dash < 0 ? [] : clean.slice(dash + 1).split('.')
    }
  }

  const left = parsed(a)
  const right = parsed(b)

  for (let index = 0; index < 3; index += 1) {
    if (left.core[index] !== right.core[index]) return left.core[index] - right.core[index]
  }

  // A version with no pre-release part is the finished one, and finished beats
  // any candidate for it.
  if (left.pre.length === 0 && right.pre.length === 0) return 0
  if (left.pre.length === 0) return 1
  if (right.pre.length === 0) return -1

  for (let index = 0; index < Math.max(left.pre.length, right.pre.length); index += 1) {
    const one = left.pre[index]
    const two = right.pre[index]
    // `rc.1` against `rc.1.1`: whoever ran out of identifiers first is older.
    if (one === undefined) return -1
    if (two === undefined) return 1
    if (one === two) continue

    const oneNumeric = /^\d+$/.test(one)
    const twoNumeric = /^\d+$/.test(two)
    // Numerically where both are numbers, so `rc.10` beats `rc.2`; a numeric
    // identifier ranks below an alphanumeric one, which is semver's rule.
    if (oneNumeric && twoNumeric) return Number(one) - Number(two)
    if (oneNumeric) return -1
    if (twoNumeric) return 1
    return one < two ? -1 : 1
  }

  return 0
}

/**
 * The newest release in a list, by version rather than by publication date.
 *
 * The two stop agreeing the moment candidates are in the list: a 0.9.1 fix is
 * published after 1.0.0-rc.1 and is the older version, and GitHub sorts by when.
 * Drafts are dropped — a draft is visible to the account that can edit it and to
 * nobody else, so offering one is offering a download that answers 404.
 *
 * The canary release is dropped by name. It is a pre-release like a candidate
 * is, so it arrives here whenever somebody has volunteered for candidates, and
 * its tag is not a version — asking `compareVersions` about it would answer
 * from a parse rather than from a decision. Volunteering to test a release is
 * not volunteering to run whatever was merged this afternoon, and the only way
 * into that is the environment. See `canaryWanted`.
 *
 * An empty list comes back as a release with no tag, which is the same answer as
 * a repository with no releases and is already refused by name.
 */
function newestOf(releases: readonly GithubRelease[]): GithubRelease {
  let newest: GithubRelease = {}
  let tag = ''
  for (const release of releases) {
    if (release.draft || !release.tag_name) continue
    if (release.tag_name === CANARY_TAG) continue
    if (tag && compareVersions(release.tag_name, tag) <= 0) continue
    newest = release
    tag = release.tag_name
  }
  return newest
}

/**
 * The image from a release that this machine can run, or null.
 *
 * `.AppImage` and nothing else: a release also carries `galleon-steam.sh`, which
 * is a launcher for the image and not a copy of RomMix. The architecture rule is
 * shared with the emulator installer, so an arm64 handheld is never offered the
 * x86_64 build — an image that is downloaded, made executable and dies with an
 * exec format error is a far worse outcome than being told there is no build.
 */
export function pickImage(assets: readonly UpdateAsset[]): UpdateAsset | null {
  return (
    assets.find((asset) => /\.appimage$/i.test(asset.name) && builtForThisMachine(asset.name)) ??
    null
  )
}

/** The files a release offers, as far as each names itself and a URL. */
function assetsOf(release: GithubRelease): UpdateAsset[] {
  return (release.assets ?? [])
    .filter(
      (
        asset
      ): asset is {
        name: string
        browser_download_url: string
        size?: number
        digest?: string
      } => typeof asset.name === 'string' && typeof asset.browser_download_url === 'string'
    )
    .map((asset) => ({
      name: asset.name,
      url: asset.browser_download_url,
      sizeBytes: asset.size ?? 0,
      digest: parseDigest(asset.digest)
    }))
}

/** The image this machine runs from a release, with its sums file when it has one. */
function imageOf(release: GithubRelease): UpdateAsset | null {
  const assets = assetsOf(release)
  const image = pickImage(assets)
  const checksums = assets.find((asset) => asset.name === CHECKSUMS)?.url
  return image && checksums ? { ...image, checksums } : image
}

/** What `Updater.rehearse` found. Codes, not prose: the self-test publishes them. */
export interface Rehearsal {
  /** Null when the matching image was accepted and the corrupted copy refused. */
  failure:
    'no-image' | 'no-checksums' | 'no-digest' | 'matching-refused' | 'corrupted-accepted' | null
  name: string | null
  bytes: number
}

/**
 * Whether Steam started RomMix, and therefore owns the process.
 *
 * Steam launches a game through its reaper, which watches the process it
 * started and cleans up everything left behind when that process exits. An
 * Electron relaunch is exactly that shape — spawn a detached child, exit — so
 * under Steam the new RomMix is either killed with the rest of the session or
 * survives untracked, which under gamescope means a window Steam never tagged
 * and nothing can focus. Either way the user pressed a button and lost their
 * screen.
 *
 * `SteamGameId` and `SteamAppId` are set for every launch Steam makes, non-Steam
 * shortcuts included — which is what RomMix is added as.
 */
function startedBySteam(): boolean {
  return Boolean(process.env.SteamGameId ?? process.env.SteamAppId)
}

/** The launcher a Steam shortcut is aimed at, beside the image it starts. */
const STEAM_LAUNCHER = 'galleon-steam.sh'

/**
 * Write the shipped `galleon-steam.sh` over the copy beside the image, where the
 * two have come apart.
 *
 * That script is downloaded once and then owned by nobody. An update
 * writes the image and leaves the script saying whatever it said on the day it
 * was fetched, so anything a release changes there reaches only the people who
 * think to download it again — and the ones who do not find out months later,
 * as RomMix failing to start under Steam, on a machine whose owner has no
 * reason to suspect a file they were told to fetch once. The image carries the
 * script it was built with for exactly this moment; see `extraResources` in
 * electron-builder.yml.
 *
 * Only a copy that is already there. Putting one in a folder that has none is
 * answering a question nobody asked: somebody who downloaded the image alone is
 * not launching it from Steam, and RomMix is not the thing that should leave a
 * new file in their downloads.
 *
 * Nothing here throws. The image starts from a desktop, from gamescope and from
 * Steam whatever this does; a script that could not be rewritten is worth a
 * line in the log and no more than that.
 */
async function writeSteamLauncher(beside: string): Promise<void> {
  const script = join(beside, STEAM_LAUNCHER)

  let current: string
  try {
    current = await readFile(script, 'utf8')
  } catch {
    // No launcher beside the image, which is most installations.
    return
  }

  const partial = `${script}.part`
  try {
    const shipped = await readFile(join(process.resourcesPath, STEAM_LAUNCHER), 'utf8')
    if (current === shipped) return

    // Written aside and renamed on, the way the image itself is: a launcher
    // caught half-written is a Steam shortcut that starts nothing.
    await writeFile(partial, shipped)
    // Set here rather than left to whatever the old copy carried, so a script
    // that was never made executable is repaired along with its contents.
    await chmod(partial, 0o755)
    await rename(partial, script)

    log.info('update', 'the launcher beside the image was brought up to date', { path: script })
  } catch (cause) {
    // Swallowed like the rest: a part-file that could not be cleared is worth
    // no more than the write that left it.
    await rm(partial, { force: true }).catch(() => undefined)
    log.warn('update', 'could not bring the launcher beside the image up to date', {
      path: script,
      cause: (cause as Error).message
    })
  }
}

/** The status a run starts with: what is running, and nothing else known yet. */
function initialStatus(): UpdateStatus {
  return {
    state: 'idle',
    current: app.getVersion(),
    latest: null,
    // Decided once, at start, like the Steam block below: the commit in the
    // bundle cannot change under a running process.
    buildCommit: shortBuild() || null,
    // Corrected by the constructor, which has the settings to read.
    channel: canaryWanted() ? 'canary' : 'releases',
    notes: null,
    url: null,
    receivedBytes: 0,
    totalBytes: 0,
    readyPath: null,
    blockedReason: null,
    // Decided once, at start: how RomMix was launched cannot change under it.
    restartBlocked: startedBySteam() ? t('update.steamBlocked') : null,
    error: null,
    checkedAt: null,
    rollback: null
  }
}

export class Updater {
  private readonly store: Store
  private readonly emit: (status: UpdateStatus) => void

  private current: UpdateStatus = initialStatus()
  /**
   * The asset the last check found, held back from the status on purpose: the
   * renderer has no use for a URL it never fetches itself.
   */
  private pending: UpdateAsset | null = null
  /** One check or download at a time, whoever asked for it. */
  private busy = false
  /** The delayed first check, and the one that repeats. See `schedule`. */
  private first: NodeJS.Timeout | null = null
  private timer: NodeJS.Timeout | null = null
  /** This run's start, once written down. See `watchStart`. */
  private starts: StartLog | null = null
  /** Looks again once the start can no longer be a crash. See `watchStart`. */
  private settling: NodeJS.Timeout | null = null
  /** The look `settling` last started, still writing perhaps. See `looked`. */
  private looking: Promise<void> = Promise.resolve()
  /** Where the build gone back from is written. See `Declined`. */
  private declinedPath: string | null = null

  constructor(store: Store, emit: (status: UpdateStatus) => void) {
    this.store = store
    this.emit = emit
    this.current = { ...this.current, channel: this.channel() }
  }

  /**
   * Where updates come from: the environment's canary flag first, since it
   * replaces the releases rather than adding to them, then the setting.
   */
  private channel(): UpdateChannel {
    if (canaryWanted()) return 'canary'
    return this.store.settings.updatePrereleases ? 'candidates' : 'releases'
  }

  get status(): UpdateStatus {
    return this.current
  }

  /**
   * Bring the Steam launcher beside the image into step with this version.
   *
   * At start-up rather than at the end of an update, because the copy RomMix
   * carries is the running version's: `process.resourcesPath` is inside the
   * image this process started from, while the one just downloaded is a file
   * nobody has mounted. Refreshing after the swap would write the script of the
   * version being replaced, and every release's script would land one release
   * late. Written by the version that starts, it is that version's.
   *
   * Whatever the update policy says. Somebody who turned automatic updates off
   * still replaces the image by hand, and the launcher beside it is still
   * theirs to have working.
   */
  async refreshSteamLauncher(): Promise<void> {
    const running = process.env.APPIMAGE
    if (!running) return
    await writeSteamLauncher(dirname(running))
  }

  private policy(): UpdatePolicy {
    return this.store.settings.updates
  }

  /**
   * Start (or stop) checking on a timer, according to the setting.
   *
   * Called once at start-up and again whenever the preference changes, so
   * turning checks on does not wait for a restart to take effect.
   */
  schedule(): void {
    // Whatever was pending is dropped first: this is called again on every
    // change of the setting, and three visits to the segmented control must not
    // leave three checks queued.
    this.stop()
    // Here because this is what a change of the setting reaches.
    if (this.current.channel !== this.channel()) this.update({ channel: this.channel() })
    if (this.policy() === 'off') {
      log.info('update', 'automatic checks are off')
      return
    }

    log.info('update', 'checking for new versions', {
      policy: this.policy(),
      prereleases: this.store.settings.updatePrereleases,
      canary: canaryWanted(),
      current: this.current.current,
      everyHours: CHECK_EVERY_MS / 3_600_000
    })

    const tick = (): void => {
      void this.check().catch(() => {
        // `check` records its own failure; this only keeps a network that is
        // down from becoming an unhandled rejection on every scheduled check.
      })
    }

    // `unref` on both: a timer is not a reason for the process to stay alive,
    // and a pending check must never hold up a quit.
    this.first = setTimeout(tick, FIRST_CHECK_MS)
    this.first.unref()
    this.timer = setInterval(tick, CHECK_EVERY_MS)
    this.timer.unref()
  }

  /** Stop checking. For a quit, so nothing fires into a closing window. */
  stop(): void {
    if (this.first) {
      clearTimeout(this.first)
      this.first = null
    }
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  /**
   * Ask GitHub what the newest release is.
   *
   * Which releases count is `Settings.updatePrereleases`: off, GitHub answers
   * with the one it calls latest, and a candidate is never it; on, RomMix reads
   * the list and picks for itself. Everything after that is the same question —
   * is this newer than what is running — because `compareVersions` already knows
   * a candidate is older than the release it is a candidate for.
   *
   * `ROMMIX_CANARY` overrules both and asks the rolling tag instead, where the
   * question changes shape: a canary build is newer when it was made from a
   * different commit, there being no version that tells two of them apart. The
   * rest of the run — the asset for this machine, the block, the download — is
   * the same code on either path.
   *
   * Under `auto` the download follows, started once this has finished rather
   * than awaited: the question here is "is there something new", which is
   * settled the moment the release is read, and a caller that waited would sit
   * through a hundred megabytes to learn a version number it already had.
   */
  async check(): Promise<UpdateStatus> {
    if (this.busy) return this.current
    // An image already staged ends the subject until RomMix is restarted.
    // Without this every scheduled check would find the same release it has
    // already fetched — the running version does not change when the file
    // does — and download it again for as long as RomMix stays up.
    if (this.current.state === 'ready') return this.current
    // While going back is on offer, the image kept beside this one is the way
    // back. A download now would keep this build in its place, and going back
    // would then restore the very build that keeps crashing.
    if (this.current.rollback) return this.current

    // Settled before anything is asked of GitHub, because nothing GitHub could
    // answer makes a build carrying no commit comparable to one: a source
    // tarball, or a checkout with no history to stamp from. Every scheduled
    // check would otherwise spend a request to arrive back here — see
    // `Updater.schedule` for how often that is.
    //
    // It still records that it looked, and still says why this copy could not
    // have taken an update anyway: this is an exit from a check like any other,
    // and a panel showing an error beside "last checked: never" reads as a
    // check that never ran.
    const canary = canaryWanted()
    if (canary && !runningCommit()) {
      const refusal = t('update.noBuildCommit')
      log.error('update', 'could not check for a new version', new Error(refusal))
      this.update({
        state: 'error',
        error: refusal,
        checkedAt: new Date().toISOString(),
        blockedReason: this.blockedReason()
      })
      return this.current
    }

    this.busy = true
    this.update({ state: 'checking', error: null })

    /** Set inside, acted on outside — `download` refuses while `busy` holds. */
    let fetchIt = false

    // Named here rather than inside, so a failure can say what was asked.
    const api = canary
      ? CANARY_API
      : this.store.settings.updatePrereleases
        ? RELEASE_LIST_API
        : RELEASE_API

    try {
      // The tag first, so that a channel which cannot be compared fails on the
      // question rather than after the answer has been fetched. Empty off the
      // canary path, where nothing reads it.
      const commit = canary ? await this.canaryCommit() : ''

      const response = await this.ask(api, 'application/vnd.github+json')
      // The shape says which endpoint answered: the list one is an array, and
      // it is the only one that leaves the choosing to us.
      const payload = (await response.json()) as GithubRelease | GithubRelease[]
      const release = Array.isArray(payload) ? newestOf(payload) : payload

      // The channel and the commit together, because this is what the interface
      // shows where a version number would be and a bare seven characters of
      // hex says nothing about where they came from.
      const latest = canary
        ? `canary ${commit.slice(0, 7)}`
        : (release.tag_name ?? '').replace(/^v/i, '')
      if (!latest) throw new Error(t('update.noVersionTag'))

      const checkedAt = new Date().toISOString()
      // Different rather than greater, on the canary path alone. The channel is
      // whatever `main` points at, so a tag that moves back — history rewritten,
      // a commit dropped — takes every copy on the channel back with it. There
      // is no order to appeal to the way `compareVersions` gives the releases
      // one, and inventing one would leave a copy stuck ahead of the branch it
      // exists to follow.
      const newer = canary
        ? commit !== runningCommit()
        : compareVersions(latest, this.current.current) > 0
      // The build the player went back from is not offered again: it is the
      // one that could not stay up. The next one after it is.
      const gaveUp = this.declinedPath ? await declined(this.declinedPath) : null
      const refused =
        gaveUp !== null && (canary ? commit === gaveUp.commit : latest === gaveUp.version)
      if (refused) log.info('update', 'the newest build is the one gone back from', { latest })

      if (!newer || refused) {
        log.info(
          'update',
          canary ? 'already on the commit the tag names' : 'already on the newest version',
          {
            current: this.current.current,
            latest
          }
        )
        this.pending = null
        this.update({
          state: 'idle',
          latest,
          checkedAt,
          url: release.html_url ?? RELEASES_PAGE,
          // Notes belong to a version that is no longer news. The block, on the
          // other hand, is a fact about this installation and worth stating
          // before there is an update it would stop — which is why it is
          // computed here too and not only when there is something to fetch.
          notes: null,
          blockedReason: this.blockedReason()
        })
        return this.current
      }

      this.pending = imageOf(release)
      // Two separate reasons a release cannot be installed here — no build for
      // this architecture, and a copy of RomMix that cannot replace itself —
      // and the version is still reported either way, with the page to get it
      // from. Being told a release exists is worth something even when the last
      // step has to be done by hand.
      const blockedReason = this.pending
        ? this.blockedReason()
        : t('update.noBuildForMachine', { version: latest, arch: process.arch })

      log.info('update', canary ? 'the canary tag has moved' : 'a newer version is published', {
        current: this.current.current,
        latest,
        asset: this.pending?.name ?? null,
        blockedReason
      })

      this.update({
        state: 'available',
        latest,
        checkedAt,
        notes: notesOf(release.body),
        url: release.html_url ?? RELEASES_PAGE,
        blockedReason,
        receivedBytes: 0,
        totalBytes: this.pending?.sizeBytes ?? 0
      })

      fetchIt = this.policy() === 'auto' && !blockedReason
      return this.current
    } catch (cause) {
      log.error('update', 'could not check for a new version', cause, { api })
      this.update({ state: 'error', error: (cause as Error).message })
      return this.current
    } finally {
      this.busy = false
      // After the flag is cleared and after the value has been returned, which
      // is what lets the download take the lock this call was holding.
      if (fetchIt) {
        void this.download().catch(() => {
          // `download` records and reports its own failure.
        })
      }
    }
  }

  /**
   * One anonymous request to GitHub, refused by its status rather than by
   * whatever a failure put in the body.
   */
  private async ask(url: string, accept: string, signal?: AbortSignal): Promise<Response> {
    const response = await fetch(url, {
      signal,
      headers: {
        Accept: accept,
        // GitHub refuses an anonymous request with no agent, and an honest one
        // is what makes RomMix's share of the rate limit attributable.
        'User-Agent': `Galleon/${this.current.current}`
      }
    })
    if (!response.ok) {
      throw new Error(t('update.githubResponded', { status: response.status }))
    }
    return response
  }

  /** The commit the canary tag resolves to. See `CANARY_COMMIT_API`. */
  private async canaryCommit(): Promise<string> {
    const response = await this.ask(CANARY_COMMIT_API, CANARY_COMMIT_ACCEPT)
    const commit = (await response.text()).trim()
    // A media type GitHub stopped honouring, or an annotated tag where the job
    // writes a lightweight one: either way what came back describes a commit
    // rather than being one, and a document compared against a commit is
    // unequal on every check for ever. Refused by name instead.
    if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(t('update.noCanaryCommit'))
    return commit
  }

  /**
   * What the image has to hash to, from the release's `SHA256SUMS` where it
   * publishes one and from GitHub's own record of the asset where it does not.
   *
   * The sums file is what CI wrote from the bytes it built, and the one thing a
   * person can check by hand with `sha256sum -c`; GitHub's field is what GitHub
   * computed when the asset arrived. Both are kept when both exist, and a
   * disagreement refuses the update: one of them describes something other than
   * what was built, and there is no way to tell from here which. Null when the
   * sums file names no line for the image, which `verifyDownload` refuses as an
   * update with no digest.
   */
  private async publishedDigest(asset: UpdateAsset, signal?: AbortSignal): Promise<Digest | null> {
    if (!asset.checksums) return asset.digest
    const response = await this.ask(asset.checksums, 'application/octet-stream', signal)
    const stated = digestFromChecksums(await response.text(), asset.name)
    if (!stated) {
      log.error('update', 'the checksum file names no digest for this image', undefined, {
        asset: asset.name,
        checksums: asset.checksums
      })
      return null
    }
    if (
      asset.digest?.algorithm === stated.algorithm &&
      asset.digest.expected.toLowerCase() !== stated.expected
    ) {
      log.error('update', 'the checksum file and GitHub disagree about the image', undefined, {
        asset: asset.name,
        checksums: stated.expected,
        github: `${asset.digest.algorithm}:${asset.digest.expected}`
      })
      throw new Error(t('error.downloadNotPublished', { name: asset.name }))
    }
    return stated
  }

  /**
   * The self-test's run of the update path, into `dir` and nowhere else.
   *
   * The canary release and its `SHA256SUMS` are read and the image is fetched
   * and verified exactly as `download` does, then a copy with one byte changed
   * is put to the same verification, which has to refuse it. Nothing is made
   * executable or renamed onto the running image: on the device that image is
   * the one the harness is testing, and the test home is the only place a run
   * may write. Both files are removed before this returns.
   *
   * `signal` ends it between any two steps and mid-transfer, so a self-test
   * stopped by the player is not held up by a whole image still downloading.
   * `source` stands in for the canary release where the self-test was given
   * one (`updateSource`); nothing else in the updater reads it.
   */
  async rehearse(dir: string, signal?: AbortSignal, source?: string | null): Promise<Rehearsal> {
    const response = await this.ask(source ?? CANARY_API, 'application/vnd.github+json', signal)
    const asset = imageOf((await response.json()) as GithubRelease)
    if (!asset) return { failure: 'no-image', name: null, bytes: 0 }
    if (!asset.checksums) return { failure: 'no-checksums', name: asset.name, bytes: 0 }
    const image = join(dir, asset.name)
    const corrupted = `${image}.corrupted`
    try {
      const digest = await this.publishedDigest(asset, signal)
      // Told apart from a mismatch here, since `verifyDownload` refuses both.
      if (!digest) return { failure: 'no-digest', name: asset.name, bytes: 0 }
      const { receivedBytes } = await fetchToFile(asset.url, image, {
        sizeHint: asset.sizeBytes,
        refused: (status) => new Error(t('update.downloadFailed', { url: asset.url, status })),
        signal
      })
      signal?.throwIfAborted()
      const subject = { kind: 'update', name: asset.name, required: true }
      try {
        await verifyDownload(image, digest, subject)
      } catch {
        return { failure: 'matching-refused', name: asset.name, bytes: receivedBytes }
      }
      signal?.throwIfAborted()
      await copyFile(image, corrupted)
      // The middle rather than an end, so a check that only read a header or
      // a length would still be caught accepting it.
      const handle = await open(corrupted, 'r+')
      try {
        const at = Math.floor(receivedBytes / 2)
        const byte = Buffer.alloc(1)
        await handle.read(byte, 0, 1, at)
        byte[0] ^= 0xff
        await handle.write(byte, 0, 1, at)
      } finally {
        await handle.close()
      }
      try {
        await verifyDownload(corrupted, digest, subject)
      } catch {
        return { failure: null, name: asset.name, bytes: receivedBytes }
      }
      return { failure: 'corrupted-accepted', name: asset.name, bytes: receivedBytes }
    } finally {
      await rm(image, { force: true })
      await rm(corrupted, { force: true })
    }
  }

  /**
   * Fetch the new image and put it where the running one is.
   *
   * It lands under a `.part` name and is renamed onto the running image once
   * complete, so an interrupted download can never be mistaken for a working
   * RomMix — the same rule the emulator installer follows, for the same reason.
   *
   * **The path never changes**, which is the whole design and not a shortcut
   * taken here. RomMix is a program people wire into other things: a Steam
   * shortcut aimed at the image, a desktop entry written by AppImageLauncher, a
   * `ROMMIX_APPIMAGE` in a launch script. None of those is updated by us, and
   * each would fail as a game that no longer starts, on a television, with
   * nothing on screen to explain it. So the release is published as
   * `Galleon-x86_64.AppImage` with no version in the name — see
   * `appImage.artifactName` in electron-builder.yml — and updating writes over
   * that file. The name is never out of date because it never claimed a
   * version in the first place. The one file left beside it is the build it
   * replaced, kept under a name of its own to go back to.
   */
  async download(): Promise<UpdateStatus> {
    // A check is running, or another download is: either way this one has
    // nothing to add, and under `auto` the check in progress starts it anyway.
    if (this.busy) return this.current

    const asset = this.pending
    if (!asset) throw new Error(t('update.nothingToDownload'))

    const blocked = this.blockedReason()
    if (blocked) throw new Error(blocked)

    // Read after `blockedReason`, which is what establishes that it is set.
    const running = process.env.APPIMAGE as string
    // Beside the image rather than in /tmp: a rename is atomic only within one
    // filesystem, and /tmp is very often another one — which would turn the
    // final step into a copy, over the file being replaced, with no way back if
    // it stopped half-way.
    const partial = `${running}.part`

    this.busy = true
    this.update({ state: 'downloading', error: null, receivedBytes: 0 })

    try {
      log.info('update', 'downloading a new version', {
        version: this.current.latest,
        asset: asset.name,
        url: asset.url,
        destination: running
      })

      // Before the image, so a release whose sums are wrong costs one small
      // request rather than a whole AppImage.
      const digest = await this.publishedDigest(asset)

      const { receivedBytes, totalBytes } = await fetchToFile(asset.url, partial, {
        sizeHint: asset.sizeBytes,
        refused: (status) => new Error(t('update.downloadFailed', { url: asset.url, status })),
        onProgress: (progress) => this.update(progress)
      })

      // Before it is made executable, let alone before it is put in place: this
      // is the one download that becomes the program doing the downloading, so
      // it is the last thing that should be taken on trust. A mismatch deletes
      // the part-file and fails the update, leaving the running version alone.
      await verifyDownload(partial, digest, {
        kind: 'update',
        name: asset.name,
        required: true
      })

      // Executable before the rename, so the path never exists in a state where
      // it looks like RomMix and cannot be run.
      await chmod(partial, 0o755)
      // The build being replaced, kept so it can be gone back to; without a
      // commit it could not be named, and so not offered.
      await this.keepRunning(running)
      // The swap, and the whole reason this is written as a rename: the running
      // program is holding the old inode open — through the FUSE mount, or
      // through the copy extract-and-run left in /tmp — and rename replaces the
      // directory entry without touching it. The session carries on as if
      // nothing happened, on bytes that no longer have a name.
      await rename(partial, running)

      log.info('update', 'the new version is in place', {
        version: this.current.latest,
        path: running,
        bytes: receivedBytes
      })
      this.update({
        state: 'ready',
        readyPath: running,
        receivedBytes,
        // What arrived is the size of it, for a server that never said.
        totalBytes: totalBytes || receivedBytes
      })
      return this.current
    } catch (cause) {
      log.error('update', 'the download failed', cause, { asset: asset.name })
      await rm(partial, { force: true })
      const failure = new Error(explain(cause, dirname(running)))
      this.update({ state: 'error', error: failure.message })
      throw failure
    } finally {
      this.busy = false
    }
  }

  /**
   * Keep the running build beside the image before the new one takes its
   * name. A failure here costs the way back, never the update: the new build
   * is verified and ready, and the running one still works.
   */
  private async keepRunning(running: string): Promise<void> {
    const commit = runningCommit()
    if (!commit) return
    try {
      await keepPrevious(running, { commit, builtAt: buildDate() })
    } catch (cause) {
      log.warn('update', 'the running build could not be kept to go back to', { cause })
    }
  }

  /**
   * Restart into the version already on disk.
   *
   * `execPath` is the image rather than Electron's own: `process.execPath` is
   * the binary *inside* the AppImage, at the mount point this session unpacked —
   * still there, still the old version, and still running from the inode the new
   * file replaced. Relaunching the default way starts the version that is
   * already running, and looks like an update that did not take.
   *
   * `beforeExit` is everything a quit would do, because `app.exit` does not
   * emit `before-quit` and nothing here can reach it. Run after the refusals
   * below and before the relaunch: a restart that is going to be turned down
   * must not close the emulator first. See `RomMixApp.shutdown`.
   */
  async restart(beforeExit: () => Promise<void>): Promise<void> {
    if (this.current.state !== 'ready' || !this.current.readyPath) {
      throw new Error(t('update.nothingToRestartInto'))
    }
    // The interface offers Quit instead where this is set, so reaching here is
    // a caller that ignored it rather than a user who pressed the wrong thing.
    if (this.current.restartBlocked) throw new Error(this.current.restartBlocked)
    log.info('update', 'restarting into the new version', {
      version: this.current.latest,
      path: this.current.readyPath
    })
    await beforeExit()
    app.relaunch({ execPath: this.current.readyPath })
    app.exit(0)
  }

  /**
   * Write this start down, and offer going back when it is due.
   *
   * Offered when the start log says this build ended early without quitting
   * `CRASHES_TO_OFFER` times in a row, and only with an older build kept
   * beside the image to go back to. Looked at again once `CRASH_WINDOW_MS`
   * has passed, which is when this start stops being able to count as a
   * crash. A start that cannot be written down is logged and forgotten: it
   * costs the offer, never the start.
   */
  async watchStart(
    starts: StartLog,
    declinedPath: string,
    image: string | undefined,
    now: () => number = Date.now
  ): Promise<void> {
    this.declinedPath = declinedPath
    const commit = runningCommit()
    if (!commit) return
    try {
      const crashed = await starts.started(commit, now())
      this.starts = starts
      this.settleLater(now)
      const previous = crashed && image ? await previousBuild(image) : null
      if (!previous || previous.commit === commit) return
      log.warn('update', 'this build has crashed soon after starting, going back is offered', {
        running: commit,
        previous: previous.commit
      })
      this.update({ rollback: { running: { commit, builtAt: buildDate() }, previous } })
    } catch (cause) {
      log.warn('update', 'could not write this start down', { cause })
    }
  }

  private settleLater(now: () => number): void {
    this.settling = setTimeout(() => {
      this.settling = null
      const starts = this.starts
      if (!starts) return
      this.looking = starts
        .alive(now())
        .then((settled) => {
          if (!settled) this.settleLater(now)
        })
        .catch((cause: unknown) => log.warn('update', 'could not settle this start', { cause }))
    }, CRASH_WINDOW_MS)
    this.settling.unref()
  }

  /**
   * Once the last look at the start log has written what it found: a quit
   * writes the same file, and two writers would race for its name.
   */
  looked(): Promise<void> {
    return this.looking
  }

  /** This run is quitting as asked: its start was not a crash. */
  async quitting(): Promise<void> {
    if (this.settling) clearTimeout(this.settling)
    this.settling = null
    await this.looked()
    await this.starts?.quit().catch((cause: unknown) => {
      log.warn('update', 'could not settle this start', { cause })
    })
  }

  /** Keep this build: the offer goes, and the kept one stays for another time. */
  keepBuild(): UpdateStatus {
    if (this.current.rollback) {
      log.info('update', 'the player kept the build that crashed')
      this.update({ rollback: null })
    }
    return this.current
  }

  /**
   * Go back to the build kept from before the last update, and start it.
   *
   * The build gone back from is written down first, so the updater does not
   * fetch it again (see `Declined`). Then the kept image takes the running
   * one's place, and this run ends as `restart` ends one: relaunched into the
   * image, or under Steam, which will not have a relaunch, quit, for the
   * player to press Play again.
   *
   * `image` and `leave` are the running image and that ending; `update.rollback`
   * hands over a copy in the test home and an ending that leaves the run be.
   */
  async goBack(
    beforeExit: () => Promise<void>,
    image: string | undefined = process.env.APPIMAGE,
    leave: (image: string) => void = (restored) => this.leave(restored)
  ): Promise<void> {
    const offer = this.current.rollback
    if (!offer || !image) throw new Error(t('update.nothingToGoBackTo'))
    if (this.declinedPath) {
      await decline(this.declinedPath, {
        commit: offer.running.commit,
        version: this.current.current
      })
    }
    const restored = await rollBack(image)
    log.info('update', 'went back to the build before', {
      from: offer.running.commit,
      to: restored.commit
    })
    this.update({ rollback: null })
    await beforeExit()
    leave(image)
  }

  /** Relaunched into `image`, or under Steam only quit. */
  private leave(image: string): void {
    if (!this.current.restartBlocked) app.relaunch({ execPath: image })
    app.exit(0)
  }

  /**
   * Why this copy cannot replace itself, or null when it can.
   *
   * `APPIMAGE` is the AppImage runtime's own statement of which file it started
   * from — set for a normal run and for the extract-and-run path
   * `galleon-steam.sh` takes, and absent for `npm run dev` and for an unpacked
   * `electron-builder --linux dir` build.
   */
  private blockedReason(): string | null {
    if (process.env.APPIMAGE) return null
    if (!app.isPackaged) {
      return t('update.devBuild')
    }
    return t('update.notAppImage')
  }

  /** Fold a change into the status and tell the interface. */
  private update(patch: Partial<UpdateStatus>): void {
    this.current = { ...this.current, ...patch }
    this.emit(this.current)
  }
}

/**
 * A failed download in words, where the errno says something worth saying.
 *
 * The two that are not RomMix's fault and not the network's are worth naming:
 * an image kept somewhere its owner cannot write — `/opt`, or a folder that
 * belongs to root — and a disk with nothing left on it. Both otherwise arrive as
 * `EACCES: permission denied, open '<the image>.part'`, which says where but
 * never what to do.
 */
function explain(cause: unknown, dir: string): string {
  const code = (cause as NodeJS.ErrnoException).code
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
    return t('update.cannotWrite', { dir })
  }
  if (code === 'ENOSPC') {
    return t('update.noRoom', { dir })
  }
  return (cause as Error).message
}

/**
 * The release notes, trimmed to something a television can show.
 *
 * GitHub's generated notes end with a full changelog and a compare link, which
 * on a 10-foot screen is a wall of commit subjects and a URL nobody can click.
 * The first paragraphs are the part written for a reader.
 */
function notesOf(body: string | undefined): string | null {
  const text = (body ?? '').trim()
  if (!text) return null
  return text.length > 1200 ? `${text.slice(0, 1200).trimEnd()}…` : text
}
