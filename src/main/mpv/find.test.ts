import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import {
  findMpv,
  isExecutableFile,
  MPV_FLATPAK,
  MPV_MISSING,
  MPV_PATH,
  startInMpv,
  type FindMpvDeps
} from './find.ts'

const made: string[] = []
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

function device(has: { path?: boolean; flatpak?: boolean }): FindMpvDeps & { asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    executable: async (path) => {
      asked.push(path)
      return path === MPV_PATH && has.path === true
    },
    flatpakLocation: async (appId) => {
      asked.push(appId)
      return appId === MPV_FLATPAK && has.flatpak === true ? '/var/lib/flatpak/app/x' : null
    }
  }
}

describe('findMpv', () => {
  test('the mpv in /usr/bin is started directly, and the flatpak is not asked about', async () => {
    const deps = device({ path: true, flatpak: true })
    assert.deepEqual(await findMpv(deps), {
      kind: 'found',
      program: { kind: 'path', argv: ['/usr/bin/mpv'] }
    })
    assert.deepEqual(deps.asked, ['/usr/bin/mpv'])
  })

  test('without it, the Flatpak io.mpv.Mpv is started through flatpak', async () => {
    assert.deepEqual(await findMpv(device({ flatpak: true })), {
      kind: 'found',
      program: { kind: 'flatpak', argv: ['flatpak', 'run', 'io.mpv.Mpv'] }
    })
  })

  test('with neither, the answer is mpv-missing', async () => {
    assert.deepEqual(await findMpv(device({})), { kind: 'mpv-missing' })
  })
})

describe('isExecutableFile', () => {
  test('only a file that may be run counts, never a folder or a plain file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'galleon-mpv-'))
    made.push(dir)
    const runnable = join(dir, 'mpv')
    writeFileSync(runnable, '#!/bin/sh\n')
    chmodSync(runnable, 0o755)
    const plain = join(dir, 'plain')
    writeFileSync(plain, '')
    chmodSync(plain, 0o644)
    mkdirSync(join(dir, 'folder'), { mode: 0o755 })
    assert.equal(await isExecutableFile(runnable), true)
    assert.equal(await isExecutableFile(join(dir, 'folder')), false)
    assert.equal(await isExecutableFile(join(dir, 'absent')), false)
    assert.equal(await isExecutableFile(plain), false)
  })
})

describe('startInMpv', () => {
  test('with no mpv, nothing is started and the answer is mpv-missing', async () => {
    let starts = 0
    const answer = await startInMpv(
      async () => {
        starts += 1
        return 'session'
      },
      async () => ({ kind: MPV_MISSING })
    )
    assert.deepEqual(answer, { kind: 'mpv-missing' })
    assert.equal(starts, 0)
  })

  test('with mpv, the playback is started in the program found', async () => {
    const started: string[][] = []
    const answer = await startInMpv(
      async (program) => {
        started.push(program.argv)
        return 'session'
      },
      async () => ({ kind: 'found', program: { kind: 'path', argv: [MPV_PATH] } })
    )
    assert.deepEqual(answer, { kind: 'started', session: 'session' })
    assert.deepEqual(started, [['/usr/bin/mpv']])
  })
})
