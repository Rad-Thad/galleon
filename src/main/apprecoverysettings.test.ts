import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { RomMixApp } from './app.ts'
import { processStart } from './emulatorsession.ts'
import { overlayJournal } from './inioverlay.ts'

/**
 * The settings a session that never ended left in an emulator's own file are
 * put back as Galleon starts, but not while an emulator an earlier Galleon
 * started still runs: it writes its settings back as it closes. Nor while a
 * game is up, whose own session's journal it would undo.
 */

interface Made {
  root: string
  ini: string
  journal: string
  app: RomMixApp
  rows: { romId: number; since: number; settled: boolean; session?: object }[]
  playing: { id: number | null }
}

function made(): Made {
  const root = mkdtempSync(join(tmpdir(), 'galleon-app-overlay-'))
  process.env.GALLEON_HOME = root
  const ini = join(root, 'emu.ini')
  writeFileSync(ini, '[Video]\nScale = 3\n')
  const journal = overlayJournal('ppsspp')
  mkdirSync(join(journal, '..'), { recursive: true })
  writeFileSync(
    journal,
    JSON.stringify({
      version: 1,
      files: [{ path: ini, keys: [{ section: 'Video', key: 'Scale', original: '1', set: '3' }] }]
    })
  )
  const rows: Made['rows'] = []
  const playing = { id: null as number | null }
  const app = Object.create(RomMixApp.prototype) as RomMixApp
  Object.assign(app, {
    store: {
      playedThisBoot: () => rows,
      settings: { syncSavesUp: false },
      unsentSaves: []
    },
    launcher: {
      boot: 'boot',
      get playing() {
        return playing.id
      }
    }
  })
  return { root, ini, journal, app, rows, playing }
}

function cleanup(m: Made): void {
  // The orphan watch an alive emulator starts.
  ;(m.app as unknown as { watchOrphans(any: boolean): void }).watchOrphans(false)
  delete process.env.GALLEON_HOME
  rmSync(m.root, { recursive: true, force: true })
}

test('with nothing left running, what the session set is put back', async () => {
  const m = made()
  try {
    await m.app.recoverSessionSettings()
    assert.equal(readFileSync(m.ini, 'utf8'), '[Video]\nScale = 1\n')
    assert.ok(!existsSync(m.journal))
  } finally {
    cleanup(m)
  }
})

test('an emulator an earlier Galleon left running holds the recovery until it closes', async () => {
  const m = made()
  const child = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' })
  try {
    const pid = child.pid as number
    const started = processStart(pid)
    assert.ok(started !== null)
    m.rows.push({ romId: 4, since: 0, settled: false, session: { leader: pid, started } })
    await m.app.recoverSessionSettings()
    assert.equal(readFileSync(m.ini, 'utf8'), '[Video]\nScale = 3\n')
    assert.ok(existsSync(m.journal))

    child.kill('SIGKILL')
    await once(child, 'exit')
    await m.app.recoverSessionSettings()
    assert.equal(readFileSync(m.ini, 'utf8'), '[Video]\nScale = 1\n')
    assert.ok(!existsSync(m.journal))
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    cleanup(m)
  }
})

test('a catch-up that finds the emulator gone before the watch does still recovers', async () => {
  const m = made()
  const child = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' })
  try {
    const pid = child.pid as number
    m.rows.push({
      romId: 4,
      since: 0,
      settled: false,
      session: { leader: pid, started: processStart(pid) }
    })
    await m.app.recoverSessionSettings()
    assert.ok(existsSync(m.journal))

    child.kill('SIGKILL')
    await once(child, 'exit')
    // The catch-up's own look at the orphans, which clears the watch.
    await (
      m.app as unknown as { queueUnfinishedSessions(): Promise<Set<number>> }
    ).queueUnfinishedSessions()
    for (let i = 0; i < 100 && existsSync(m.journal); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    assert.equal(readFileSync(m.ini, 'utf8'), '[Video]\nScale = 1\n')
    assert.ok(!existsSync(m.journal))
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    cleanup(m)
  }
})

test('a game that is up keeps its journal', async () => {
  const m = made()
  try {
    m.playing.id = 9
    await m.app.recoverSessionSettings()
    assert.ok(existsSync(m.journal))
    assert.equal(readFileSync(m.ini, 'utf8'), '[Video]\nScale = 3\n')
  } finally {
    cleanup(m)
  }
})
