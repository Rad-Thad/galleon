import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { groupMembers, innerPids, stopTargets, type Member } from './selftestprocs.ts'

/**
 * A flatpak's group as `/proc` shows it: `bwrap` leads in the reader's
 * namespace, the namespace's init (`bwrap` again, pid 1 inside) below it,
 * then the app's command (pid 2 inside), a script that starts the emulator
 * (pid 3) without `exec` and waits on it.
 */

type Entry = { stat: string; status?: string }

function table(entries: Record<string, Entry>) {
  const files = new Map<string, string>()
  for (const [pid, e] of Object.entries(entries)) {
    files.set(`/proc/${pid}/stat`, e.stat)
    if (e.status !== undefined) files.set(`/proc/${pid}/status`, e.status)
  }
  const list = () => [...Object.keys(entries), 'self', 'sys']
  const read = (path: string) => {
    const text = files.get(path)
    if (text === undefined) throw Object.assign(new Error('gone'), { code: 'ENOENT' })
    return text
  }
  return (group: number) => groupMembers(group, '/proc', list, read)
}

const status = (...nspid: number[]) => `Name:\tx\nPid:\t${nspid[0]}\nNSpid:\t${nspid.join('\t')}\n`

const FLATPAK = {
  '500': { stat: '500 (bwrap) S 7 500 7 0', status: status(500) },
  '501': { stat: '501 (bwrap) S 500 500 7 0', status: status(501, 1) },
  '502': { stat: '502 (emu-wrapper) S 501 500 7 0', status: status(502, 2) },
  '503': { stat: '503 (a) b) S 502 500 7 0', status: status(503, 3) },
  '504': { stat: '504 (gone) Z 502 500 7 0', status: status(504, 4) },
  '600': { stat: '600 (other) S 1 600 600 0', status: status(600, 2) }
}

describe('a group running in a pid namespace of its own', () => {
  const members = table(FLATPAK)(500)

  test('lists its live members with their pids in every namespace', () => {
    assert.deepEqual(
      members.map((m) => [m.pid, m.ppid, m.nspid]),
      [
        [500, 7, [500]],
        [501, 500, [501, 1]],
        [502, 501, [502, 2]],
        [503, 502, [503, 3]]
      ]
    )
  })

  test('knows the pids its namespaced members see themselves by', () => {
    assert.deepEqual([...innerPids(500, members)].sort(), [1, 2, 3])
  })

  test('is asked to stop below bwrap, never through bwrap, its namespace init or the launcher', () => {
    // The script's death would end the namespace and kill the emulator with it.
    assert.deepEqual(stopTargets(500, members), [503])
  })

  test('asks the first process itself when it is the emulator, and every process below it', () => {
    const direct = members.filter((m) => m.pid !== 503)
    assert.deepEqual(stopTargets(500, direct), [502])
    const helper = { pid: 504, ppid: 503, nspid: [504, 4] }
    assert.deepEqual(stopTargets(500, [...members, helper]), [503, 504])
  })

  test('takes its base from the shallowest member once the leader has gone', () => {
    const left = members.filter((m) => m.pid !== 500)
    // Nothing is below 501's depth among what is left but nothing deeper either.
    assert.deepEqual(stopTargets(500, left), [])
    assert.deepEqual([...innerPids(500, left)], [])
  })
})

describe('a group in its leader namespace', () => {
  const members = table({
    '41': { stat: '41 (emu) S 7 41 7 0', status: status(41) },
    '42': { stat: '42 (child) S 41 41 7 0', status: 'Name:\tchild\n' }
  })(41)

  test('reads a member whose status lists no NSpid as its pid alone', () => {
    assert.deepEqual(
      members.map((m: Member) => m.nspid),
      [[41], [42]]
    )
  })

  test('has no inner pids and is stopped as a whole', () => {
    assert.equal(innerPids(41, members).size, 0)
    assert.deepEqual(stopTargets(41, members), [])
  })
})

test('an unreadable table and a member that vanished mid-read are left out', () => {
  assert.deepEqual(
    groupMembers(1, '/proc', () => {
      throw new Error('no proc')
    }),
    []
  )
  const members = table({ '41': { stat: '41 (emu) S 7 41 7 0' } })(41)
  assert.deepEqual(members, [])
})
