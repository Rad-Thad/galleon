import assert from 'node:assert/strict'
import { afterEach, before, describe, mock, test } from 'node:test'
import { app } from 'electron'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { UpdatePolicy, UpdateStatus } from '@shared/types'
import { Updater } from './update.ts'
import {
  CRASH_WINDOW_MS,
  StartLog,
  decline,
  keepPrevious,
  previousBuild,
  previousImagePath
} from './rollback.ts'
import { Store } from './store.ts'

/**
 * Checking for a new RomMix, and replacing the running image with it.
 *
 * `compareVersions` and `pickImage` — the two rules this is built on — are in
 * `update.test.ts`. What is here is the machine around them: what the user is
 * told after a check, and what is on disk after a download that did not finish.
 * A half-written AppImage renamed over the running one is the worst failure
 * RomMix has, because the next launch is of a program that no longer exists.
 *
 * The running version comes from Electron, so the stub is told what to answer
 * — see `scripts/test-resolve.mjs`. That is the one Electron call this class
 * cannot be separated from: `app.getVersion()` is the version it compares
 * everything against.
 */

const realFetch = globalThis.fetch
/** What every test here serves as the image, so one digest describes it. */
const BODY = 'new bytes'
const scratches: string[] = []
const heldAppImage = process.env.APPIMAGE
const heldCanary = process.env.ROMMIX_CANARY
// Electron's, and undefined out here — the launcher refresh reads the copy the
// image carries from it, so a test about that has to say where it is.
const heldResources = process.resourcesPath

/**
 * Point `process.resourcesPath` somewhere. Electron declares it read-only,
 * which it is for the application; out here it is the one input the refresh
 * takes that is not a file path handed in.
 */
function resourcesAt(dir: string | undefined): void {
  Object.defineProperty(process, 'resourcesPath', { value: dir, configurable: true })
}

before(() => {
  app.getVersion = () => '1.0.0'
})

const realRelaunch = app.relaunch
const realExit = app.exit

afterEach(() => {
  globalThis.fetch = realFetch
  app.relaunch = realRelaunch
  app.exit = realExit
  if (heldAppImage === undefined) delete process.env.APPIMAGE
  else process.env.APPIMAGE = heldAppImage
  if (heldCanary === undefined) delete process.env.ROMMIX_CANARY
  else process.env.ROMMIX_CANARY = heldCanary
  delete (globalThis as { BUILD_COMMIT?: string }).BUILD_COMMIT
  delete (globalThis as { BUILD_DATE?: string }).BUILD_DATE
  resourcesAt(heldResources)
  for (const dir of scratches.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'rommix-updater-test-'))
  scratches.push(dir)
  return dir
}

function serve(reply: (url: string) => Response): string[] {
  const asked: string[] = []
  globalThis.fetch = ((input: string) => {
    asked.push(String(input))
    return Promise.resolve(reply(String(input)))
  }) as typeof globalThis.fetch
  return asked
}

/** What the bytes a test serves hash to, in the form GitHub states a digest. */
function digestOf(body: string): string {
  return `sha256:${createHash('sha256').update(body).digest('hex')}`
}

/**
 * The release payload GitHub answers with, as far as RomMix reads it.
 *
 * `digest` is what the bytes below hash to unless a test says otherwise —
 * including `null`, which is a release that states none. The self-update is
 * the one download RomMix refuses without one, so a fixture that quietly left
 * the field out would have run every test down the path the check is not on.
 */
function release(
  tag: string,
  assets: string[] = [],
  digest: string | null = digestOf(BODY)
): Response {
  return new Response(
    JSON.stringify({
      tag_name: tag,
      html_url: `https://github.com/Rad-Thad/galleon/releases/tag/${tag}`,
      body: 'Release notes',
      assets: assets.map((name) => ({
        name,
        browser_download_url: `https://github.example/${name}`,
        size: 12,
        ...(digest === null ? {} : { digest })
      }))
    })
  )
}

/** The list endpoint's answer: the releases, newest publication first. */
function releaseList(entries: { tag: string; draft?: boolean }[]): Response {
  return new Response(
    JSON.stringify(
      entries.map(({ tag, draft }) => ({
        tag_name: tag,
        draft: draft ?? false,
        html_url: `https://github.com/Rad-Thad/galleon/releases/tag/${tag}`,
        assets: []
      }))
    )
  )
}

/**
 * An updater on `notify`, so a check reports and stops there.
 *
 * The default is `auto`, where finding a release starts fetching it — which is
 * the right behaviour and the wrong thing to have running underneath a test
 * about what a *check* answers. The auto path has a test of its own below.
 */
function updater(
  policy: UpdatePolicy = 'notify',
  prereleases = false
): { updater: Updater; seen: UpdateStatus[] } {
  const seen: UpdateStatus[] = []
  const store = new Store(join(scratch(), 'config'))
  store.updateSettings({ updates: policy, updatePrereleases: prereleases })
  return { updater: new Updater(store, (status) => seen.push(status)), seen }
}

/** The image name for whichever machine the tests are running on. */
const image = process.arch === 'arm64' ? 'Galleon-aarch64.AppImage' : 'Galleon-x86_64.AppImage'

describe('checking for a new version', () => {
  test('the running version is what everything is compared against', () => {
    const { updater: subject } = updater()

    assert.equal(subject.status.current, '1.0.0')
    assert.equal(subject.status.state, 'idle')
  })

  test('the footer is given the commit, which is the only thing that names a build', () => {
    // Whatever channel this copy is on. A version names the release it was cut
    // after, so it cannot tell two builds apart on its own — and read off a
    // fresh updater, because the question is about this copy and has an answer
    // before anything has been asked of GitHub.
    ;(globalThis as { BUILD_COMMIT?: string }).BUILD_COMMIT = `d${'e'.repeat(39)}`

    const { updater: subject } = updater()

    assert.equal(subject.status.buildCommit, 'deeeeee')
    assert.equal(subject.status.current, '1.0.0')
  })

  test('a build made over changes says so, which is the half a report needs', () => {
    // `git rev-parse` answers the same commit whatever is uncommitted on top
    // of it, so the stamp carries the working tree's state beside it — see
    // `buildCommit` in electron.vite.config.ts.
    ;(globalThis as { BUILD_COMMIT?: string }).BUILD_COMMIT = `${'a'.repeat(40)}-dirty`

    assert.equal(updater().updater.status.buildCommit, 'aaaaaaa-dirty')
  })

  test('a build nothing stamped has no commit to give the footer', () => {
    assert.equal(updater().updater.status.buildCommit, null)
  })

  test('a release that is not newer leaves nothing to download', async () => {
    const { updater: subject } = updater()
    serve(() => release('v0.9.0', [image]))

    const status = await subject.check()

    assert.equal(status.state, 'idle')
    assert.equal(status.latest, '0.9.0')
    assert.equal(status.notes, null)
    assert.ok(status.checkedAt)
  })

  test('a newer release is reported with its notes and the page it is on', async () => {
    process.env.APPIMAGE = join(scratch(), image)
    const { updater: subject } = updater()
    serve(() => release('v1.2.0', [image]))

    const status = await subject.check()

    assert.equal(status.latest, '1.2.0')
    assert.match(status.url ?? '', /releases\/tag\/v1\.2\.0/)
    assert.equal(status.notes, 'Release notes')
  })

  test('a copy of RomMix that cannot replace itself still hears about the release', async () => {
    // Not running as an AppImage — a `npm run dev` session, or a distro
    // package. The version is still worth reporting; installing it is not
    // something RomMix can do from here.
    delete process.env.APPIMAGE
    const { updater: subject } = updater()
    serve(() => release('v1.2.0', [image]))

    const status = await subject.check()

    assert.equal(status.latest, '1.2.0')
    assert.ok(status.blockedReason)
    await assert.rejects(() => subject.download())
  })

  test('a release with no image for this machine is reported as one that cannot be taken', async () => {
    process.env.APPIMAGE = join(scratch(), image)
    const { updater: subject } = updater()
    serve(() => release('v1.2.0', ['galleon-steam.sh']))

    const status = await subject.check()

    assert.equal(status.latest, '1.2.0')
    assert.ok(status.blockedReason)
  })

  test('a GitHub that will not answer is reported rather than passed over', async () => {
    const { updater: subject } = updater()
    serve(() => new Response('rate limited', { status: 403 }))

    const status = await subject.check()

    assert.equal(status.state, 'error')
    assert.match(status.error ?? '', /403/)
  })

  test('a release with no version tag is not a version', async () => {
    const { updater: subject } = updater()
    serve(() => new Response(JSON.stringify({ assets: [] })))

    assert.equal((await subject.check()).state, 'error')
  })

  test('the check identifies itself, so RomMix share of the rate limit is its own', async () => {
    const { updater: subject } = updater()
    let agent: string | null = null
    globalThis.fetch = ((_url: string, init: RequestInit) => {
      agent = new Headers(init.headers as Record<string, string>).get('user-agent')
      return Promise.resolve(release('v0.9.0'))
    }) as typeof globalThis.fetch

    await subject.check()

    assert.equal(agent, 'Galleon/1.0.0')
  })
})

describe('release candidates', () => {
  test('the release GitHub calls latest is the only one asked for by default', async () => {
    const { updater: subject } = updater()
    const asked = serve(() => release('v0.9.0', [image]))

    await subject.check()

    // The endpoint that never answers with a pre-release, so nothing else has
    // to decide whether a candidate counts.
    assert.deepEqual(asked, ['https://api.github.com/repos/Rad-Thad/galleon/releases/latest'])
  })

  test('volunteering for them reads the list and takes the newest version', async () => {
    const { updater: subject } = updater('notify', true)
    // As GitHub sorts it — by publication — which is not version order once a
    // fix for the old line is published after a candidate for the new one.
    const asked = serve(() => releaseList([{ tag: 'v1.0.1' }, { tag: 'v1.1.0-rc.2' }]))

    const status = await subject.check()

    assert.match(asked[0] ?? '', /\/releases\?/)
    assert.equal(status.latest, '1.1.0-rc.2')
  })

  test('a draft is not a release anybody but its author can download', async () => {
    const { updater: subject } = updater('notify', true)
    serve(() => releaseList([{ tag: 'v2.0.0', draft: true }, { tag: 'v1.1.0-rc.2' }]))

    assert.equal((await subject.check()).latest, '1.1.0-rc.2')
  })

  test('the finished release beats the candidate it was a candidate for', async () => {
    const { updater: subject } = updater('notify', true)
    serve(() => releaseList([{ tag: 'v1.1.0-rc.2' }, { tag: 'v1.1.0' }]))

    assert.equal((await subject.check()).latest, '1.1.0')
  })

  test('a repository with no releases yet is not a version', async () => {
    const { updater: subject } = updater('notify', true)
    serve(() => releaseList([]))

    assert.equal((await subject.check()).state, 'error')
  })
})

describe('the canary channel', () => {
  const COMMITS_API = 'https://api.github.com/repos/Rad-Thad/galleon/commits/canary'
  const RELEASE_API = 'https://api.github.com/repos/Rad-Thad/galleon/releases/tags/canary'

  /**
   * A canary run: the flag set, and a build that knows which commit it is.
   *
   * The commit is a global because that is what it is in a shipped bundle —
   * `define` puts it there and nothing else declares it, so this is the same
   * name the main process reads rather than a seam opened for the tests. See
   * `runningCommit` in update.ts.
   */
  function builtAt(commit: string): void {
    process.env.ROMMIX_CANARY = '1'
    ;(globalThis as { BUILD_COMMIT?: string }).BUILD_COMMIT = commit
  }

  /** GitHub with the canary tag on `commit`, and a release of images on it. */
  function publishedAt(commit: string, assets: string[] = [image]): string[] {
    return serve((url) =>
      url.includes('/commits/') ? new Response(commit) : release('canary', assets)
    )
  }

  test('the tag is asked what it names, and the release what it carries', async () => {
    builtAt('a'.repeat(40))
    const { updater: subject } = updater()
    const asked = publishedAt('a'.repeat(40))

    await subject.check()

    // The tag first: a channel that cannot be compared fails on the question
    // rather than after the answer has been fetched.
    assert.deepEqual(asked, [COMMITS_API, RELEASE_API])
  })

  test('the commit the tag names is the build already running, whatever the version says', async () => {
    // Every build between two releases carries the version of the last one, so
    // the one thing that cannot answer this is the version.
    builtAt('a'.repeat(40))
    const { updater: subject } = updater()
    publishedAt('a'.repeat(40))

    assert.equal((await subject.check()).state, 'idle')
  })

  test('a tag that has moved is a new build, and is named by the commit', async () => {
    process.env.APPIMAGE = join(scratch(), image)
    builtAt('a'.repeat(40))
    const { updater: subject } = updater()
    publishedAt(`b${'c'.repeat(39)}`)

    const status = await subject.check()

    assert.equal(status.state, 'available')
    assert.equal(status.latest, 'canary bcccccc')
  })

  test('a build made over changes is compared on its commit, suffix and all', async () => {
    process.env.APPIMAGE = join(scratch(), image)
    builtAt(`${'a'.repeat(40)}-dirty`)
    const { updater: subject } = updater()
    publishedAt('a'.repeat(40))

    // The comparison is sha against sha or it is nothing: a stamp that could
    // never equal a tag is an image fetched, staged and restarted into on
    // every check, for every copy on the channel, for ever. The suffix stays
    // in the footer and goes no further.
    assert.equal((await subject.check()).state, 'idle')
  })

  test('the tag moving back takes the channel back with it', async () => {
    // No order to appeal to: the channel is whatever main points at, and a
    // history that was rewritten points at something earlier.
    process.env.APPIMAGE = join(scratch(), image)
    builtAt('b'.repeat(40))
    const { updater: subject } = updater()
    publishedAt('a'.repeat(40))

    assert.equal((await subject.check()).state, 'available')
  })

  test('a build that was never stamped refuses without spending a request', async () => {
    process.env.ROMMIX_CANARY = '1'
    const { updater: subject } = updater()
    const asked = publishedAt('a'.repeat(40))

    assert.equal((await subject.check()).state, 'error')
    assert.deepEqual(asked, [])
  })

  test('a tag that does not resolve to a commit refuses too', async () => {
    builtAt('a'.repeat(40))
    const { updater: subject } = updater()
    // What the endpoint answers when the tag is not there, or when GitHub
    // stops honouring the media type that asks for the commit alone.
    serve(() => new Response('{"message":"Not Found"}'))

    assert.equal((await subject.check()).state, 'error')
  })

  test('the flag is off unless it is set to something that is not a no', async () => {
    const { updater: subject } = updater()
    for (const value of ['', '0', 'off', 'no', 'false', ' OFF ']) {
      process.env.ROMMIX_CANARY = value
      const asked = serve(() => release('v0.9.0', [image]))
      await subject.check()
      assert.match(asked[0] ?? '', /releases\/latest$/, value)
    }
  })

  test('volunteering for release candidates is not volunteering for this', async () => {
    // The canary release is a pre-release, so it is in the list every copy on
    // that setting reads.
    const { updater: subject } = updater('notify', true)
    serve(() => releaseList([{ tag: 'canary' }, { tag: 'v1.1.0-rc.2' }]))

    assert.equal((await subject.check()).latest, '1.1.0-rc.2')
  })
})

describe('downloading it', () => {
  test('nothing has been found yet, so there is nothing to fetch', async () => {
    const { updater: subject } = updater()

    await assert.rejects(() => subject.download())
  })

  test('the new image is written over the running one, executable, in one step', async () => {
    const running = join(scratch(), image)
    process.env.APPIMAGE = running
    const { updater: subject } = updater()
    serve((url) => (url.includes('api') ? release('v1.2.0', [image]) : new Response(BODY)))

    await subject.check()
    const status = await subject.download()

    assert.equal(status.state, 'ready')
    assert.equal(status.readyPath, running)
    assert.equal(readFileSync(running, 'utf8'), BODY)
    assert.equal((statSync(running).mode & 0o100) !== 0, true)
    // The path RomMix is wired into never gains a version or a suffix.
    assert.equal(existsSync(`${running}.part`), false)
  })

  test('the build being replaced is kept beside the image, named by its commit and build date', async () => {
    const running = join(scratch(), image)
    writeFileSync(running, 'the running build', { mode: 0o755 })
    process.env.APPIMAGE = running
    ;(globalThis as { BUILD_COMMIT?: string }).BUILD_COMMIT = `${'c'.repeat(40)}-dirty`
    ;(globalThis as { BUILD_DATE?: string }).BUILD_DATE = '2026-12-01T10:00:00+00:00'
    const { updater: subject } = updater()
    serve((url) => (url.includes('api') ? release('v1.2.0', [image]) : new Response(BODY)))

    await subject.check()
    await subject.download()

    assert.equal(readFileSync(running, 'utf8'), BODY)
    assert.equal(readFileSync(previousImagePath(running), 'utf8'), 'the running build')
    assert.deepEqual(await previousBuild(running), {
      commit: 'c'.repeat(40),
      builtAt: '2026-12-01T10:00:00+00:00'
    })
  })

  test('a running build with no commit is not kept, since it could not be named', async () => {
    const running = join(scratch(), image)
    writeFileSync(running, 'the running build')
    process.env.APPIMAGE = running
    const { updater: subject } = updater()
    serve((url) => (url.includes('api') ? release('v1.2.0', [image]) : new Response(BODY)))

    await subject.check()
    assert.equal((await subject.download()).state, 'ready')
    assert.equal(existsSync(previousImagePath(running)), false)
    assert.equal(await previousBuild(running), null)
  })

  test('a build that cannot be kept costs the way back, never the update', async () => {
    // Nothing at the image's path to keep: the update still goes in.
    const running = join(scratch(), image)
    process.env.APPIMAGE = running
    ;(globalThis as { BUILD_COMMIT?: string }).BUILD_COMMIT = 'c'.repeat(40)
    const { updater: subject } = updater()
    serve((url) => (url.includes('api') ? release('v1.2.0', [image]) : new Response(BODY)))

    await subject.check()
    assert.equal((await subject.download()).state, 'ready')
    assert.equal(readFileSync(running, 'utf8'), BODY)
    assert.equal(await previousBuild(running), null)
  })

  test('an image that is not what was published is deleted rather than installed', async () => {
    const running = join(scratch(), image)
    process.env.APPIMAGE = running
    const { updater: subject } = updater()
    serve((url) =>
      url.includes('api') ? release('v1.2.0', [image]) : new Response('something else')
    )

    await subject.check()

    // The one download that becomes the program doing the downloading. TLS
    // says who the bytes came from; the digest is what says they are the ones
    // the release meant to publish, which a proxy, a mirror or a truncated
    // response can each break without the connection looking wrong.
    await assert.rejects(() => subject.download())
    assert.equal(existsSync(running), false)
    assert.equal(existsSync(`${running}.part`), false)
  })

  test('a release that publishes no digest is refused', async () => {
    const running = join(scratch(), image)
    process.env.APPIMAGE = running
    const { updater: subject } = updater()
    serve((url) => (url.includes('api') ? release('v1.2.0', [image], null) : new Response(BODY)))

    await subject.check()

    // Elsewhere a missing digest is downloaded without one — the libretro
    // buildbot publishes nothing to compare against, and a core that cannot be
    // installed is a game that cannot be played. Here the publisher is RomMix's
    // own release workflow, so a release stating no digest is a release that is
    // wrong, and waiting for the next one costs nothing but the wait.
    await assert.rejects(() => subject.download())
    assert.equal(existsSync(running), false)
    assert.equal(existsSync(`${running}.part`), false)
  })

  test('a download that fails leaves the running image untouched', async () => {
    const running = join(scratch(), image)
    process.env.APPIMAGE = running
    const { updater: subject } = updater()
    serve((url) =>
      url.includes('api') ? release('v1.2.0', [image]) : new Response('nope', { status: 500 })
    )

    await subject.check()

    await assert.rejects(() => subject.download())
    assert.equal(existsSync(running), false)
    assert.equal(existsSync(`${running}.part`), false)
  })

  test('once an image is staged the checks stop finding the same release again', async () => {
    const running = join(scratch(), image)
    process.env.APPIMAGE = running
    const { updater: subject } = updater()
    serve((url) => (url.includes('api') ? release('v1.2.0', [image]) : new Response(BODY)))
    await subject.check()
    await subject.download()

    const asked = serve(() => release('v1.2.0', [image]))
    await subject.check()

    assert.deepEqual(asked, [])
  })
})

describe('checking it against SHA256SUMS', () => {
  /** A sums file in `sha256sum`'s format, one line per name. */
  function sums(lines: Record<string, string>): string {
    return Object.entries(lines)
      .map(([name, body]) => `${createHash('sha256').update(body).digest('hex')}  ${name}`)
      .join('\n')
  }

  /** The release with the sums beside the image, and whatever each URL serves. */
  function serveRelease(sumsText: string, githubDigest: string | null): string[] {
    return serve((url) => {
      if (url.includes('api')) return release('v1.2.0', [image, 'SHA256SUMS'], githubDigest)
      if (url.endsWith('/SHA256SUMS')) return new Response(sumsText)
      return new Response(BODY)
    })
  }

  test('an image the sums file vouches for is installed', async () => {
    const running = join(scratch(), image)
    process.env.APPIMAGE = running
    const { updater: subject } = updater()
    serveRelease(sums({ [image]: BODY, 'galleon-steam.sh': 'launcher' }), null)

    await subject.check()
    const status = await subject.download()

    assert.equal(status.state, 'ready')
    assert.equal(readFileSync(running, 'utf8'), BODY)
  })

  test('an image that does not match the sums file is refused and the running one kept', async () => {
    const running = join(scratch(), image)
    writeFileSync(running, 'the running version')
    process.env.APPIMAGE = running
    const { updater: subject } = updater()
    // No GitHub digest, so the sums file is the only thing the bytes are held to.
    serveRelease(sums({ [image]: 'what CI built' }), null)

    await subject.check()

    await assert.rejects(() => subject.download())
    assert.equal(readFileSync(running, 'utf8'), 'the running version')
    assert.equal(existsSync(`${running}.part`), false)
    assert.equal(subject.status.state, 'error')
  })

  test('a sums file with no line for this image is refused', async () => {
    const running = join(scratch(), image)
    process.env.APPIMAGE = running
    const { updater: subject } = updater()
    serveRelease(sums({ 'galleon-steam.sh': 'launcher' }), digestOf(BODY))

    await subject.check()

    await assert.rejects(() => subject.download())
    assert.equal(existsSync(running), false)
  })

  test('a sums file GitHub disagrees with is refused before the image is fetched', async () => {
    const running = join(scratch(), image)
    process.env.APPIMAGE = running
    const { updater: subject } = updater()
    const asked = serveRelease(sums({ [image]: 'what CI built' }), digestOf(BODY))

    await subject.check()

    await assert.rejects(() => subject.download())
    assert.equal(
      asked.some((url) => url.endsWith(`/${image}`)),
      false
    )
    assert.equal(existsSync(running), false)
  })
})

describe('rehearsing the update for the self-test', () => {
  function sumsFor(body: string): string {
    return `${createHash('sha256').update(body).digest('hex')}  ${image}`
  }

  function serveCanary(assets: string[], sumsText: string): string[] {
    return serve((url) => {
      if (url.includes('api')) return release('canary', assets, null)
      if (url.endsWith('/SHA256SUMS')) return new Response(sumsText)
      return new Response(BODY)
    })
  }

  test('reads the canary channel, accepts the matching image and refuses a corrupted copy', async () => {
    const running = join(scratch(), image)
    writeFileSync(running, 'the running version')
    process.env.APPIMAGE = running
    const dir = scratch()
    const { updater: subject } = updater()
    const asked = serveCanary([image, 'SHA256SUMS'], sumsFor(BODY))

    const rehearsal = await subject.rehearse(dir)

    assert.deepEqual(rehearsal, { failure: null, name: image, bytes: BODY.length })
    assert.ok(asked[0]?.endsWith('/releases/tags/canary'))
    assert.ok(asked.some((url) => url.endsWith('/SHA256SUMS')))
    assert.deepEqual(readdirSync(dir), [])
    assert.equal(readFileSync(running, 'utf8'), 'the running version')
    assert.equal(subject.status.state, 'idle')
  })

  test('an image that does not match the sums file is reported, not accepted', async () => {
    const dir = scratch()
    const { updater: subject } = updater()
    serveCanary([image, 'SHA256SUMS'], sumsFor('what CI built'))

    const rehearsal = await subject.rehearse(dir)

    assert.equal(rehearsal.failure, 'matching-refused')
    assert.deepEqual(readdirSync(dir), [])
  })

  test('a sums file with no line for the image is named apart from a mismatch', async () => {
    const dir = scratch()
    const { updater: subject } = updater()
    const asked = serveCanary([image, 'SHA256SUMS'], 'abc  galleon-steam.sh')

    assert.equal((await subject.rehearse(dir)).failure, 'no-digest')
    assert.equal(
      asked.some((url) => url.endsWith(`/${image}`)),
      false
    )
  })

  test('a stopped run ends it, and leaves nothing in the folder', async () => {
    const dir = scratch()
    const { updater: subject } = updater()
    const stop = new AbortController()
    serve((url) => {
      if (url.includes('api')) return release('canary', [image, 'SHA256SUMS'], null)
      if (url.endsWith('/SHA256SUMS')) {
        stop.abort()
        return new Response(sumsFor(BODY))
      }
      return new Response(BODY)
    })

    await assert.rejects(() => subject.rehearse(dir, stop.signal))
    assert.deepEqual(readdirSync(dir), [])
  })

  test('a release source given to the rehearsal is read in place of the canary', async () => {
    const dir = scratch()
    const { updater: subject } = updater()
    const asked = serveCanary([image, 'SHA256SUMS'], sumsFor(BODY))

    const rehearsal = await subject.rehearse(dir, undefined, 'http://127.0.0.1:9/api/canary.json')

    assert.equal(rehearsal.failure, null)
    assert.equal(asked[0], 'http://127.0.0.1:9/api/canary.json')
    assert.equal(
      asked.some((url) => url.endsWith('/releases/tags/canary')),
      false
    )
  })

  test('a channel with no image for this machine, or no sums file, is named', async () => {
    const { updater: subject } = updater()
    serveCanary(['galleon-steam.sh', 'SHA256SUMS'], '')
    assert.equal((await subject.rehearse(scratch())).failure, 'no-image')
    serveCanary([image], '')
    assert.equal((await subject.rehearse(scratch())).failure, 'no-checksums')
  })
})

describe('going back after crashes on start', () => {
  const RUNNING = 'b'.repeat(40)
  const KEPT = { commit: 'a'.repeat(40), builtAt: '2026-11-30T09:00:00+00:00' }

  /** An image with the build before it kept, and the running build stamped. */
  async function installed(): Promise<{ image: string; dir: string }> {
    const dir = scratch()
    const path = join(dir, image)
    writeFileSync(path, 'the build before', { mode: 0o755 })
    await keepPrevious(path, KEPT)
    // A new file, as an update's rename leaves: the kept one is a hard link.
    rmSync(path)
    writeFileSync(path, 'the running build', { mode: 0o755 })
    process.env.APPIMAGE = path
    ;(globalThis as { BUILD_COMMIT?: string }).BUILD_COMMIT = RUNNING
    ;(globalThis as { BUILD_DATE?: string }).BUILD_DATE = '2026-12-01T10:00:00+00:00'
    return { image: path, dir }
  }

  /** `starts` starts of the running build, none of which settled. */
  async function crashed(log: StartLog, starts: number, at = 0): Promise<void> {
    for (let i = 0; i < starts; i += 1) await log.started(RUNNING, at + i)
  }

  function watchExit(): { relaunched: string[]; exited: number[] } {
    const relaunched: string[] = []
    const exited: number[] = []
    app.relaunch = ((options?: { execPath?: string }) => {
      relaunched.push(options?.execPath ?? '')
    }) as typeof app.relaunch
    app.exit = ((code?: number) => {
      exited.push(code ?? 0)
    }) as typeof app.exit
    return { relaunched, exited }
  }

  test('two crashes in a row offer the build before, each named by build date and commit', async () => {
    const { image: path, dir } = await installed()
    const log = new StartLog(join(dir, 'starts.json'))
    await crashed(log, 2)
    const { updater: subject, seen } = updater()

    await subject.watchStart(log, join(dir, 'declined.json'), path, () => 10)
    await subject.quitting()

    assert.deepEqual(subject.status.rollback, {
      running: { commit: RUNNING, builtAt: '2026-12-01T10:00:00+00:00' },
      previous: KEPT
    })
    // Pushed, so a window already open hears of it.
    assert.ok(seen.some((one) => one.rollback !== null))
  })

  test('one crash is not offered, nor two with nothing kept to go back to', async () => {
    const { image: path, dir } = await installed()
    const once = new StartLog(join(dir, 'once.json'))
    await crashed(once, 1)
    const first = updater().updater
    await first.watchStart(once, join(dir, 'declined.json'), path, () => 10)
    await first.quitting()
    assert.equal(first.status.rollback, null)

    const twice = new StartLog(join(dir, 'twice.json'))
    await crashed(twice, 2)
    const second = updater().updater
    await second.watchStart(twice, join(dir, 'declined.json'), join(dir, 'other.AppImage'))
    await second.quitting()
    assert.equal(second.status.rollback, null)
  })

  test('a start that quits is not a crash, so it does not count toward the next offer', async () => {
    const { image: path, dir } = await installed()
    const log = new StartLog(join(dir, 'starts.json'))
    await crashed(log, 1)
    const quits = updater().updater
    await quits.watchStart(log, join(dir, 'declined.json'), path, () => 10)
    await quits.quitting()

    const next = updater().updater
    await next.watchStart(log, join(dir, 'declined.json'), path, () => 20)
    await next.quitting()

    assert.equal(next.status.rollback, null)
  })

  test('a start still up once the crash window has passed is settled on its own', async () => {
    const { image: path, dir } = await installed()
    const file = join(dir, 'starts.json')
    const settled = (): boolean =>
      (JSON.parse(readFileSync(file, 'utf8')) as { settled?: true }[]).at(-1)?.settled === true
    /** Until the timer's own read and write, which are real file work, are done. */
    const settle = async (): Promise<void> => {
      for (let turn = 0; turn < 50 && !settled(); turn += 1) {
        await new Promise((resolve) => setImmediate(resolve))
      }
    }
    mock.timers.enable({ apis: ['setTimeout'] })
    try {
      // The clock is behind the timer once, as a suspended device's is: the
      // start is looked at again rather than given up on.
      let clock = 0
      const subject = updater().updater
      await subject.watchStart(new StartLog(file), join(dir, 'declined.json'), path, () => clock)
      clock = CRASH_WINDOW_MS - 1
      mock.timers.tick(CRASH_WINDOW_MS)
      await settle()
      assert.equal(settled(), false)
      clock = 2 * CRASH_WINDOW_MS
      mock.timers.tick(CRASH_WINDOW_MS)
      await settle()
    } finally {
      mock.timers.reset()
    }
    assert.equal(settled(), true)
  })

  test('while going back is on offer nothing is checked, so the kept build stays the one before', async () => {
    const { image: path, dir } = await installed()
    const log = new StartLog(join(dir, 'starts.json'))
    await crashed(log, 2)
    const subject = updater('auto').updater
    await subject.watchStart(log, join(dir, 'declined.json'), path, () => 10)
    await subject.quitting()
    const asked = serve(() => release('v1.2.0', [image]))

    await subject.check()

    assert.deepEqual(asked, [])
    assert.deepEqual(await previousBuild(path), KEPT)
  })

  test('keeping this build takes the offer away and leaves the kept one', async () => {
    const { image: path, dir } = await installed()
    const log = new StartLog(join(dir, 'starts.json'))
    await crashed(log, 2)
    const subject = updater().updater
    await subject.watchStart(log, join(dir, 'declined.json'), path, () => 10)
    await subject.quitting()

    assert.equal(subject.keepBuild().rollback, null)
    assert.deepEqual(await previousBuild(path), KEPT)
    assert.equal(readFileSync(path, 'utf8'), 'the running build')
  })

  test('going back restores the build before by commit, writes the one left down, and starts it', async () => {
    const { image: path, dir } = await installed()
    const log = new StartLog(join(dir, 'starts.json'))
    await crashed(log, 2)
    const subject = updater().updater
    await subject.watchStart(log, join(dir, 'declined.json'), path, () => 10)
    await subject.quitting()
    const { relaunched, exited } = watchExit()
    const order: string[] = []

    await subject.goBack(async () => {
      order.push(`shutdown with ${readFileSync(path, 'utf8')}`)
    })

    assert.deepEqual(order, ['shutdown with the build before'])
    assert.equal(readFileSync(path, 'utf8'), 'the build before')
    assert.equal(await previousBuild(path), null)
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'declined.json'), 'utf8')), {
      commit: RUNNING,
      version: '1.0.0'
    })
    assert.deepEqual(relaunched, [path])
    assert.deepEqual(exited, [0])
    assert.equal(subject.status.rollback, null)
  })

  test('under Steam going back quits, for the player to press Play again', async () => {
    const { image: path, dir } = await installed()
    const heldSteam = process.env.SteamGameId
    process.env.SteamGameId = '1'
    try {
      const log = new StartLog(join(dir, 'starts.json'))
      await crashed(log, 2)
      const subject = updater().updater
      await subject.watchStart(log, join(dir, 'declined.json'), path, () => 10)
      await subject.quitting()
      const { relaunched, exited } = watchExit()

      await subject.goBack(async () => undefined)

      assert.deepEqual(relaunched, [])
      assert.deepEqual(exited, [0])
      assert.equal(readFileSync(path, 'utf8'), 'the build before')
    } finally {
      if (heldSteam === undefined) delete process.env.SteamGameId
      else process.env.SteamGameId = heldSteam
    }
  })

  test('going back with nothing on offer closes nothing and changes nothing', async () => {
    const { image: path } = await installed()
    const subject = updater().updater
    const { relaunched, exited } = watchExit()
    let shutdowns = 0

    await assert.rejects(() =>
      subject.goBack(async () => {
        shutdowns += 1
      })
    )

    assert.equal(shutdowns, 0)
    assert.deepEqual(relaunched, [])
    assert.deepEqual(exited, [])
    assert.equal(readFileSync(path, 'utf8'), 'the running build')
  })

  test('the release gone back from is not taken again, and the one after it is', async () => {
    const { image: path, dir } = await installed()
    const declinedPath = join(dir, 'declined.json')
    await decline(declinedPath, { commit: 'c'.repeat(40), version: '1.2.0' })
    const subject = updater().updater
    await subject.watchStart(new StartLog(join(dir, 'starts.json')), declinedPath, path)
    await subject.quitting()

    serve(() => release('v1.2.0', [image]))
    assert.equal((await subject.check()).state, 'idle')
    serve(() => release('v1.2.1', [image]))
    assert.equal((await subject.check()).state, 'available')
  })

  test('on the canary the commit gone back from is not taken again, and the next one is', async () => {
    const { image: path, dir } = await installed()
    process.env.ROMMIX_CANARY = '1'
    const declinedPath = join(dir, 'declined.json')
    await decline(declinedPath, { commit: 'c'.repeat(40), version: '1.0.0' })
    const subject = updater().updater
    await subject.watchStart(new StartLog(join(dir, 'starts.json')), declinedPath, path)
    await subject.quitting()

    const at = (commit: string): void => {
      serve((url) =>
        url.includes('/commits/') ? new Response(commit) : release('canary', [image])
      )
    }
    at('c'.repeat(40))
    assert.equal((await subject.check()).state, 'idle')
    at('d'.repeat(40))
    assert.equal((await subject.check()).state, 'available')
  })

  test('a start that cannot be written down costs the offer, never the start', async () => {
    const { image: path, dir } = await installed()
    const subject = updater().updater
    const nowhere = new StartLog(join(dir, 'missing', 'folder', 'starts.json'))

    await subject.watchStart(nowhere, join(dir, 'declined.json'), path)
    await subject.quitting()

    assert.equal(subject.status.rollback, null)
  })
})

describe('restarting into what was downloaded', () => {
  /**
   * `app.exit` skips `before-quit`, so the quit's own work has to be asked for
   * here — and the order it is asked in is the whole of what these check.
   */
  function watchExit(): { relaunched: string[]; exited: number[] } {
    const relaunched: string[] = []
    const exited: number[] = []
    app.relaunch = ((options?: { execPath?: string }) => {
      relaunched.push(options?.execPath ?? '')
    }) as typeof app.relaunch
    app.exit = ((code?: number) => {
      exited.push(code ?? 0)
    }) as typeof app.exit
    return { relaunched, exited }
  }

  test('the shutdown runs first, and the image staged is what starts', async () => {
    const running = join(scratch(), image)
    process.env.APPIMAGE = running
    const { updater: subject } = updater()
    serve((url) => (url.includes('api') ? release('v1.2.0', [image]) : new Response(BODY)))
    await subject.check()
    await subject.download()
    const { relaunched, exited } = watchExit()

    const order: string[] = []
    await subject.restart(async () => {
      order.push('shutdown')
    })
    order.push('relaunched')

    assert.deepEqual(order, ['shutdown', 'relaunched'])
    // The image rather than `process.execPath`, which is the binary *inside*
    // the AppImage and still the old version.
    assert.deepEqual(relaunched, [running])
    assert.deepEqual(exited, [0])
  })

  test('a restart with nothing to restart into closes nothing', async () => {
    // The refusal comes first on purpose: a restart that is going to be turned
    // down must not have shut the emulator down on the way to being refused.
    const { updater: subject } = updater()
    const { relaunched, exited } = watchExit()
    let shutdowns = 0

    await assert.rejects(() =>
      subject.restart(async () => {
        shutdowns += 1
      })
    )

    assert.equal(shutdowns, 0, 'nothing should have been closed for a restart that cannot happen')
    assert.deepEqual(relaunched, [])
    assert.deepEqual(exited, [])
  })
})

describe('the launcher beside the image', () => {
  /**
   * An installation whose image carries a `galleon-steam.sh` saying `shipped`.
   *
   * The resources are this version's, which is the point of refreshing at
   * start-up: what the running image carries is what the running version was
   * built with. Nothing is downloaded here, and nothing should be.
   */
  function installed(shipped: string): { beside: string } {
    const dir = scratch()
    process.env.APPIMAGE = join(dir, image)
    const resources = scratch()
    resourcesAt(resources)
    writeFileSync(join(resources, 'galleon-steam.sh'), shipped)
    return { beside: join(dir, 'galleon-steam.sh') }
  }

  test('a stale copy is replaced with the one this version carries', async () => {
    const { beside } = installed('#!/bin/sh\nnew\n')
    writeFileSync(beside, '#!/bin/sh\nold\n', { mode: 0o644 })
    const { updater: subject } = updater()

    await subject.refreshSteamLauncher()

    assert.equal(readFileSync(beside, 'utf8'), '#!/bin/sh\nnew\n')
    // Repaired along with the contents: a launcher Steam cannot execute is the
    // same failure as one that says the wrong thing.
    assert.equal((statSync(beside).mode & 0o100) !== 0, true)
    assert.equal(existsSync(`${beside}.part`), false)
  })

  test('a folder with no launcher in it does not gain one', async () => {
    const { beside } = installed('#!/bin/sh\nnew\n')
    const { updater: subject } = updater()

    await subject.refreshSteamLauncher()

    assert.equal(existsSync(beside), false)
  })

  test('a launcher that cannot be rewritten is not an error', async () => {
    const { beside } = installed('#!/bin/sh\nnew\n')
    writeFileSync(beside, '#!/bin/sh\nold\n')
    // Nowhere to read the shipped copy from, which is every way this can go
    // wrong as far as the caller is concerned.
    resourcesAt(join(scratch(), 'gone'))
    const { updater: subject } = updater()

    await subject.refreshSteamLauncher()

    assert.equal(readFileSync(beside, 'utf8'), '#!/bin/sh\nold\n')
  })

  test('it happens whatever the update policy says', async () => {
    const { beside } = installed('#!/bin/sh\nnew\n')
    writeFileSync(beside, '#!/bin/sh\nold\n')
    const { updater: subject } = updater('off')

    await subject.refreshSteamLauncher()

    assert.equal(readFileSync(beside, 'utf8'), '#!/bin/sh\nnew\n')
  })

  test('a copy running from something that is not an image is left alone', async () => {
    const { beside } = installed('#!/bin/sh\nnew\n')
    writeFileSync(beside, '#!/bin/sh\nold\n')
    delete process.env.APPIMAGE
    const { updater: subject } = updater()

    await subject.refreshSteamLauncher()

    assert.equal(readFileSync(beside, 'utf8'), '#!/bin/sh\nold\n')
  })
})

/**
 * A backstop for a transfer that never reports an end, so a broken updater
 * fails the test instead of hanging the run. Far above how long the transfer
 * takes, since it is not a measure of speed.
 */
const SETTLE_TIMEOUT_MS = 10_000

describe('with updates left on automatic', () => {
  test('finding a release is enough to start fetching it', async () => {
    const running = join(scratch(), image)
    process.env.APPIMAGE = running
    const store = new Store(join(scratch(), 'config'))
    store.updateSettings({ updates: 'auto', updatePrereleases: false })
    // Started rather than awaited: the check answers the version question as
    // soon as it can, and the transfer runs on behind it. So the test waits on
    // the updater's own report that the transfer settled, not on a clock that
    // a busy machine can outrun.
    let settle: (status: UpdateStatus) => void = () => {}
    const settled = new Promise<UpdateStatus>((resolve, reject) => {
      const deadline = setTimeout(
        () => reject(new Error('the transfer never settled')),
        SETTLE_TIMEOUT_MS
      )
      settle = (status) => {
        clearTimeout(deadline)
        resolve(status)
      }
    })
    const subject = new Updater(store, (status) => {
      if (status.state === 'ready' || status.state === 'error') settle(status)
    })
    serve((url) => (url.includes('api') ? release('v1.2.0', [image]) : new Response(BODY)))

    await subject.check()
    const final = await settled

    assert.equal(final.state, 'ready', final.error ?? undefined)
    assert.equal(readFileSync(running, 'utf8'), BODY)
  })
})

describe('the timer', () => {
  test('turning checks off leaves none running, and stopping twice is harmless', () => {
    const { updater: subject } = updater()

    subject.schedule()
    subject.stop()
    subject.stop()
  })
})

describe('the channel it reports', () => {
  test('releases by default, candidates with the setting, canary with the flag', () => {
    assert.equal(updater().updater.status.channel, 'releases')
    assert.equal(updater('notify', true).updater.status.channel, 'candidates')
    process.env.ROMMIX_CANARY = '1'
    assert.equal(updater('notify', true).updater.status.channel, 'canary')
  })

  test('a change of the setting is reported when the checks are rescheduled', () => {
    const store = new Store(join(scratch(), 'config'))
    store.updateSettings({ updates: 'off', updatePrereleases: false })
    const seen: UpdateStatus[] = []
    const subject = new Updater(store, (status) => seen.push(status))

    store.updateSettings({ updatePrereleases: true })
    subject.schedule()

    assert.equal(subject.status.channel, 'candidates')
    assert.equal(seen.at(-1)?.channel, 'candidates')
  })
})
