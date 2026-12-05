import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import {
  processStart,
  procTable,
  sessionMembers,
  sessionRunning,
  statFields,
  type ProcessTable
} from './emulatorsession.ts'

/** A `/proc/<pid>/stat` line with the session id and start time where proc(5) puts them. */
function statLine(pid: number, comm: string, sid: number, start: number, state = 'S'): string {
  // Fields 3 to 22: state, ppid, pgrp, session, then 15 more up to starttime.
  const after = [state, '1', String(sid), String(sid), ...Array(15).fill('0'), String(start)]
  return `${pid} (${comm}) ${after.join(' ')} 0 0`
}

function table(
  rows: Record<number, { sid: number; start: number; comm?: string; state?: string }>
): ProcessTable {
  return {
    pids: () => Object.keys(rows).map(Number),
    stat: (pid) => {
      const row = rows[pid]
      return row ? statFields(statLine(pid, row.comm ?? 'sh', row.sid, row.start, row.state)) : null
    }
  }
}

describe('statFields', () => {
  test('splits after the last parenthesis, whatever the command holds', () => {
    const fields = statFields(statLine(42, 'a) (b c)', 40, 9_000))
    assert.equal(fields?.[0], 'S')
    assert.equal(fields?.[3], '40')
    assert.equal(fields?.[19], '9000')
  })

  test('and has nothing to say about a line with no command', () => {
    assert.equal(statFields('42 S 1'), null)
  })
})

describe('processStart', () => {
  test('reads field 22', () => {
    assert.equal(processStart(10, table({ 10: { sid: 10, start: 777 } })), 777)
  })

  test('and is null for a process that has gone', () => {
    assert.equal(processStart(10, table({})), null)
  })
})

describe('sessionRunning', () => {
  test('the leader itself, with the start time it was noted with', () => {
    assert.equal(
      sessionRunning({ leader: 10, started: 500 }, table({ 10: { sid: 10, start: 500 } })),
      true
    )
  })

  test('not a later process that was given the same pid', () => {
    const reused = table({ 10: { sid: 10, start: 900 }, 11: { sid: 3, start: 901 } })
    assert.equal(sessionRunning({ leader: 10, started: 500 }, reused), false)
  })

  test('the emulator a wrapper started, after the wrapper has gone', () => {
    const left = table({ 11: { sid: 10, start: 501 }, 1: { sid: 1, start: 1 } })
    assert.equal(sessionRunning({ leader: 10, started: 500 }, left), true)
  })

  test('not a leader left a zombie, nor a zombie in its session', () => {
    const dead = table({
      10: { sid: 10, start: 500, state: 'Z' },
      11: { sid: 10, start: 501, state: 'Z' }
    })
    assert.equal(sessionRunning({ leader: 10, started: 500 }, dead), false)
  })

  test('but a zombie leader whose emulator lives on is running', () => {
    const left = table({ 10: { sid: 10, start: 500, state: 'Z' }, 11: { sid: 10, start: 501 } })
    assert.equal(sessionRunning({ leader: 10, started: 500 }, left), true)
  })

  test('nothing, once every process of the session has gone', () => {
    const others = table({ 1: { sid: 1, start: 1 }, 12: { sid: 12, start: 600 } })
    assert.equal(sessionRunning({ leader: 10, started: 500 }, others), false)
  })
})

describe('procTable', () => {
  test('reads a /proc laid out on disk, and ignores what is not a pid', () => {
    const root = mkdtempSync(join(tmpdir(), 'galleon-proc-'))
    mkdirSync(join(root, '20'))
    writeFileSync(join(root, '20', 'stat'), statLine(20, 'emu', 20, 1234))
    mkdirSync(join(root, 'self'))
    writeFileSync(join(root, 'uptime'), '1 1')
    const proc = procTable(root)
    assert.deepEqual(proc.pids(), [20])
    assert.equal(processStart(20, proc), 1234)
    assert.equal(proc.stat(21), null)
  })

  test('and a root that is not there has no processes', () => {
    assert.deepEqual(procTable(join(tmpdir(), 'galleon-no-such-proc')).pids(), [])
  })

  test('against the real one: a detached child is running until it has gone', async () => {
    // Detached, as `spawnEmulator` does, so it leads its own session.
    const child = spawn('sh', ['-c', 'sleep 30 & wait'], { detached: true, stdio: 'ignore' })
    const pid = child.pid!
    const started = processStart(pid)
    assert.notEqual(started, null)
    assert.equal(sessionRunning({ leader: pid, started: started! }), true)
    assert.equal(sessionRunning({ leader: pid, started: started! + 1 }), false)

    const closed = new Promise((done) => child.once('exit', done))
    process.kill(-pid, 'SIGKILL')
    await closed
    // The group's `sleep` is reaped by init a moment after the shell.
    const end = Date.now() + 5_000
    while (sessionRunning({ leader: pid, started: started! }) && Date.now() < end) {
      await new Promise((done) => setTimeout(done, 50))
    }
    assert.equal(sessionRunning({ leader: pid, started: started! }), false)
  })
})

describe('sessionMembers', () => {
  test('the leader and everything in its session, never a zombie', () => {
    const rows = table({
      10: { sid: 10, start: 500 },
      11: { sid: 10, start: 501 },
      12: { sid: 10, start: 502, state: 'Z' },
      13: { sid: 13, start: 503 }
    })
    assert.deepEqual(sessionMembers({ leader: 10, started: 500 }, rows), [10, 11])
  })

  test('what outlived a gone leader still belongs to it', () => {
    const rows = table({ 11: { sid: 10, start: 501 } })
    assert.deepEqual(sessionMembers({ leader: 10, started: 500 }, rows), [11])
  })

  test('nothing once the leader pid is another process', () => {
    const rows = table({ 10: { sid: 10, start: 900 }, 11: { sid: 10, start: 901 } })
    assert.deepEqual(sessionMembers({ leader: 10, started: 500 }, rows), [])
  })
})
