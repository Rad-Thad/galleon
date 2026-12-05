import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import type { SavesUploadState } from '@shared/types'
import {
  CHILD_STATE_FILE,
  NO_SHOT,
  homeStateProbe,
  readChildState,
  uploadStateReporter,
  type ReporterDeps
} from './selftestchildstate.ts'

const dirs: string[] = []
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function freshHome(): string {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-childstate-'))
  dirs.push(dir)
  return dir
}

const read = (path: string): string => readFileSync(path, 'utf8')

/** A page whose probe answers `answer` and whose capture is `png`. */
function page(
  answer: (script: string) => Promise<unknown>,
  png: () => Buffer = () => Buffer.from('png-bytes')
): ReporterDeps['contents'] & { scripts: string[]; captures: number } {
  const contents = {
    scripts: [] as string[],
    captures: 0,
    executeJavaScript: (script: string) => {
      contents.scripts.push(script)
      return answer(script)
    },
    capturePage: () => {
      contents.captures++
      return Promise.resolve({ toPNG: png })
    }
  }
  return contents as unknown as ReporterDeps['contents'] & { scripts: string[]; captures: number }
}

describe("the self-test child's saves state", () => {
  test('photographs Home showing the state, then records it with the shot', async () => {
    const dir = freshHome()
    const contents = page(() => Promise.resolve(null))
    const report = uploadStateReporter({ home: dir, contents, pid: 4242 })
    await report('waiting')
    assert.equal(read(join(dir, 'shots', 'home-waiting.png')), 'png-bytes')
    assert.deepEqual(readChildState(dir, 4242, read), {
      schema: 1,
      pid: 4242,
      state: 'waiting',
      shot: 'shots/home-waiting.png'
    })
    assert.match(contents.scripts[0], /data-saves-upload=\\"waiting\\"/)
  })

  test('records each state in order, skipping one overtaken before its turn', async () => {
    const dir = freshHome()
    const seen: string[] = []
    let release: () => void = () => {}
    const first = new Promise<void>((done) => (release = done))
    const contents = page(async (script) => {
      const state = /data-saves-upload=\\?"([a-z-]+)/.exec(script)?.[1] ?? '?'
      seen.push(state)
      if (seen.length === 1) await first
      return null
    })
    const report = uploadStateReporter({ home: dir, contents, pid: 1 })
    void report('waiting')
    while (seen.length === 0) await new Promise((done) => setImmediate(done))
    void report('all-uploaded')
    const last = report('waiting')
    release()
    await last
    assert.deepEqual(seen, ['waiting', 'waiting'], 'the overtaken all-uploaded is not photographed')
    assert.equal(readChildState(dir, 1, read)?.state, 'waiting')
  })

  test('records a state Home never drew, or could not be photographed, without a shot', async () => {
    const cases: [ReporterDeps['contents'], string][] = [
      [page(() => Promise.resolve(NO_SHOT.notDrawn)), NO_SHOT.notDrawn],
      [page(() => Promise.reject(new Error('gone'))), NO_SHOT.probeFailed],
      [
        page(
          () => Promise.resolve(null),
          () => Buffer.alloc(0)
        ),
        NO_SHOT.captureFailed
      ],
      [
        page(
          () => Promise.resolve(null),
          () => {
            throw new Error('no frame')
          }
        ),
        NO_SHOT.captureFailed
      ]
    ]
    for (const [contents, reason] of cases) {
      const dir = freshHome()
      await uploadStateReporter({ home: dir, contents, pid: 7 })('all-uploaded')
      assert.deepEqual(readChildState(dir, 7, read), {
        schema: 1,
        pid: 7,
        state: 'all-uploaded',
        shot: null,
        reason
      })
      assert.equal(existsSync(join(dir, 'shots', 'home-all-uploaded.png')), false)
    }
  })

  test('records the state unphotographed, saying why, when the page or the capture never answers', async () => {
    const never = (): Promise<never> => new Promise(() => undefined)
    const silent = page(never)
    const stuck = {
      ...page(() => Promise.resolve(null)),
      capturePage: never
    } as unknown as ReporterDeps['contents']
    const cases: [ReporterDeps['contents'], string][] = [
      [silent, NO_SHOT.probeTimeout],
      [stuck, NO_SHOT.captureTimeout],
      [page(() => Promise.resolve(NO_SHOT.notPainted)), NO_SHOT.notPainted]
    ]
    for (const [contents, reason] of cases) {
      const dir = freshHome()
      await uploadStateReporter({
        home: dir,
        contents,
        pid: 9,
        timeoutMs: 5,
        frameMs: 5,
        captureMs: 5,
        probeGraceMs: 5
      })('waiting')
      assert.deepEqual(readChildState(dir, 9, read), {
        schema: 1,
        pid: 9,
        state: 'waiting',
        shot: null,
        reason
      })
    }
  })

  test('the probe answers not-painted from a page that shows the state but paints no frame', async () => {
    const shown = { querySelector: (selector: string) => (selector.includes('nav') ? null : {}) }
    const globals = globalThis as unknown as Record<string, unknown>
    const saved = {
      document: globals.document,
      requestAnimationFrame: globals.requestAnimationFrame
    }
    globals.document = shown
    try {
      // A hidden page: frame callbacks are taken and never run.
      globals.requestAnimationFrame = () => 0
      const hidden = (await new Function(
        `return ${homeStateProbe('waiting', 1000, 10)}`
      )()) as unknown
      assert.equal(hidden, NO_SHOT.notPainted)
      // A painting page: the same probe answers that Home is drawn.
      globals.requestAnimationFrame = (callback: () => void) => setTimeout(callback, 1)
      const painted = (await new Function(
        `return ${homeStateProbe('waiting', 1000, 10)}`
      )()) as unknown
      assert.equal(painted, null)
    } finally {
      globals.document = saved.document
      globals.requestAnimationFrame = saved.requestAnimationFrame
    }
  })

  test('records off without asking the page, since Home draws nothing then', async () => {
    const dir = freshHome()
    const contents = page(() => Promise.resolve(null))
    await uploadStateReporter({ home: dir, contents, pid: 9 })('off')
    assert.equal(contents.scripts.length, 0)
    assert.equal(readChildState(dir, 9, read)?.reason, NO_SHOT.off)
  })

  test('goes on recording after one record could not be written', async () => {
    const dir = freshHome()
    // A folder where the record's part file goes, so the first record cannot be written.
    mkdirSync(join(dir, `${CHILD_STATE_FILE}.part`))
    const report = uploadStateReporter({
      home: dir,
      contents: page(() => Promise.resolve(null)),
      pid: 3
    })
    await report('waiting')
    assert.equal(readChildState(dir, 3, read), null)
    rmSync(join(dir, `${CHILD_STATE_FILE}.part`), { recursive: true })
    await report('all-uploaded')
    assert.equal(readChildState(dir, 3, read)?.shot, 'shots/home-all-uploaded.png')
  })

  test("reads only the named process's record, and nothing that is not one", () => {
    const dir = freshHome()
    const write = (record: unknown): void =>
      writeFileSync(join(dir, CHILD_STATE_FILE), JSON.stringify(record))
    assert.equal(readChildState(dir, 5, read), null, 'nothing written yet')
    const record = { schema: 1, pid: 5, state: 'waiting', shot: 'shots/home-waiting.png' }
    write(record)
    assert.equal(readChildState(dir, 6, read), null, "another start's record")
    assert.deepEqual(readChildState(dir, 5, read), record)
    write({ ...record, schema: 2 })
    assert.equal(readChildState(dir, 5, read), null)
    write({ ...record, state: 'maybe' })
    assert.equal(readChildState(dir, 5, read), null)
    for (const shot of ['../../etc/passwd', '/tmp/x.png', 'shots/../x.png', 7]) {
      write({ ...record, shot })
      assert.equal(readChildState(dir, 5, read)?.shot, null, String(shot))
    }
    writeFileSync(join(dir, CHILD_STATE_FILE), '{not json')
    assert.equal(readChildState(dir, 5, read), null)
  })

  test('the probe opens Home and waits for the line naming the state', () => {
    for (const state of ['all-uploaded', 'waiting'] as SavesUploadState[]) {
      const probe = homeStateProbe(state, 1234)
      assert.match(probe, new RegExp(`data-saves-upload=\\\\"${state}\\\\"`))
      assert.match(probe, /data-route="home"/)
      assert.match(probe, /\+ 1234/)
      assert.doesNotThrow(() => new Function(`return ${probe}`), 'the probe parses')
    }
  })
})
