import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import {
  CRASHES_TO_OFFER,
  CRASH_WINDOW_MS,
  StartLog,
  keepPrevious,
  previousBuild,
  previousImagePath,
  previousRecordPath,
  rollBack
} from './rollback.ts'

/**
 * Updates that can be undone: the build being replaced is kept with its
 * commit and build date, two early crashes in a row by the new one offer going
 * back, and going back puts the kept image in the running one's place. Fake
 * images in a temporary folder and a clock given by the test.
 */

const OLD = { commit: 'aaaaaaa1111111', builtAt: '2026-12-01T10:00:00Z' }
const NEW = 'bbbbbbb2222222'

let dir: string
let image: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'galleon-rollback-'))
  image = join(dir, 'Galleon-x86_64.AppImage')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('keeping the build being replaced', () => {
  test('the image is kept beside itself with its commit and build date', async () => {
    writeFileSync(image, 'old build')
    await keepPrevious(image, OLD)
    assert.equal(readFileSync(previousImagePath(image), 'utf8'), 'old build')
    assert.deepEqual(await previousBuild(image), OLD)
    assert.ok(!existsSync(`${previousImagePath(image)}.part`))
  })

  test('the kept image survives the update renaming the new one onto the path', async () => {
    writeFileSync(image, 'old build')
    await keepPrevious(image, OLD)
    const partial = `${image}.part`
    writeFileSync(partial, 'new build')
    renameSync(partial, image)
    assert.equal(readFileSync(image, 'utf8'), 'new build')
    assert.equal(readFileSync(previousImagePath(image), 'utf8'), 'old build')
  })

  test('a second update replaces what was kept, never adds to it', async () => {
    writeFileSync(image, 'first')
    await keepPrevious(image, OLD)
    writeFileSync(`${image}.next`, 'second')
    renameSync(`${image}.next`, image)
    const second = { commit: NEW, builtAt: '2026-12-02T10:00:00Z' }
    await keepPrevious(image, second)
    assert.equal(readFileSync(previousImagePath(image), 'utf8'), 'second')
    assert.deepEqual(await previousBuild(image), second)
  })

  test('the kept image is a whole file, executable as the image was', async () => {
    writeFileSync(image, 'old build', { mode: 0o755 })
    await keepPrevious(image, OLD)
    assert.equal(statSync(previousImagePath(image)).mode & 0o777, 0o755)
  })

  test('a record that cannot be written after the image changed leaves nothing named wrongly', async () => {
    writeFileSync(image, 'first')
    await keepPrevious(image, OLD)
    writeFileSync(`${image}.next`, 'second')
    renameSync(`${image}.next`, image)
    // The record's staging name taken by a folder: its write fails once the
    // newer image is already kept.
    mkdirSync(`${previousRecordPath(image)}.part`)
    await assert.rejects(keepPrevious(image, { commit: NEW, builtAt: '2026-12-02T10:00:00Z' }))
    assert.equal(readFileSync(previousImagePath(image), 'utf8'), 'second')
    assert.equal(await previousBuild(image), null)
  })

  test('nothing to go back to without the record, the image, or a commit in the record', async () => {
    assert.equal(await previousBuild(image), null)
    writeFileSync(previousRecordPath(image), JSON.stringify(OLD))
    assert.equal(await previousBuild(image), null, 'a record without its image')
    writeFileSync(previousImagePath(image), 'old build')
    writeFileSync(previousRecordPath(image), JSON.stringify({ ...OLD, commit: '' }))
    assert.equal(await previousBuild(image), null, 'a record naming no commit')
    writeFileSync(previousRecordPath(image), 'not json')
    assert.equal(await previousBuild(image), null, 'a record that is not JSON')
  })
})

describe('going back', () => {
  test('the kept build takes the image path, and is named by its commit and build date', async () => {
    writeFileSync(image, 'old build')
    await keepPrevious(image, OLD)
    // Renamed on, as the updater puts a build in place: the kept image may be
    // a hard link to the very file that was there.
    writeFileSync(`${image}.part`, 'new build')
    renameSync(`${image}.part`, image)
    assert.deepEqual(await rollBack(image), OLD)
    assert.equal(readFileSync(image, 'utf8'), 'old build')
    assert.ok(!existsSync(previousImagePath(image)))
    assert.ok(!existsSync(previousRecordPath(image)))
    assert.equal(await previousBuild(image), null)
  })

  test('with nothing kept, going back refuses and leaves the image alone', async () => {
    writeFileSync(image, 'new build')
    await assert.rejects(rollBack(image))
    assert.equal(readFileSync(image, 'utf8'), 'new build')
  })
})

describe('the start log', () => {
  const log = (): StartLog => new StartLog(join(dir, 'starts.json'))

  /** A start that ends early without quitting: nothing marks it. */
  const crash = async (at: number): Promise<boolean> => log().started(NEW, at)

  test(`${CRASHES_TO_OFFER} early crashes in a row by the same build offer going back`, async () => {
    let at = 0
    for (let one = 0; one < CRASHES_TO_OFFER; one++) {
      assert.equal(await crash(at), false)
      at += CRASH_WINDOW_MS / 2
    }
    assert.equal(await log().started(NEW, at), true)
  })

  test('one early crash is not enough', async () => {
    await crash(0)
    assert.equal(await log().started(NEW, 1000), false)
  })

  test('a start seen up just short of the window is still a crash; at the window it is not', async () => {
    await crash(0)
    await log().started(NEW, 1000)
    assert.equal(await log().alive(1000 + CRASH_WINDOW_MS - 1), false)
    assert.equal(await log().started(NEW, 1000 + CRASH_WINDOW_MS), true)

    await log().started(NEW, 10 * CRASH_WINDOW_MS)
    assert.equal(await log().alive(11 * CRASH_WINDOW_MS - 1), false)
    assert.equal(await log().alive(11 * CRASH_WINDOW_MS), true)
    assert.equal(await log().alive(11 * CRASH_WINDOW_MS + 1), true)
    assert.equal(await log().started(NEW, 12 * CRASH_WINDOW_MS), false)
  })

  test('a start that quit inside the window is not a crash', async () => {
    await crash(0)
    await log().started(NEW, 1000)
    await log().quit()
    assert.equal(await log().started(NEW, 2000), false)
  })

  test('crashes by the build before do not count against this one', async () => {
    await log().started(OLD.commit, 0)
    await log().started(OLD.commit, 1000)
    assert.equal(await log().started(NEW, 2000), false)
  })

  test('quitting or being seen up with nothing logged, or twice, changes nothing', async () => {
    await log().quit()
    assert.equal(await log().alive(CRASH_WINDOW_MS), false)
    await log().started(NEW, 0)
    await log().quit()
    await log().quit()
    assert.equal(await log().alive(1), true)
    assert.equal(await log().started(NEW, 1000), false)
  })

  test('a log that is not JSON, or holds strangers, is read as no starts', async () => {
    writeFileSync(join(dir, 'starts.json'), 'garbage')
    assert.equal(await log().started(NEW, 0), false)
    writeFileSync(join(dir, 'starts.json'), JSON.stringify([{ commit: 7 }, null, 'x']))
    assert.equal(await log().started(NEW, 0), false)
  })

  test('the log keeps only recent starts', async () => {
    for (let at = 0; at < 50; at++) {
      await log().started(NEW, at)
      await log().quit()
    }
    const kept = JSON.parse(readFileSync(join(dir, 'starts.json'), 'utf8')) as unknown[]
    assert.ok(kept.length < 50 && kept.length >= CRASHES_TO_OFFER, String(kept.length))
  })
})
