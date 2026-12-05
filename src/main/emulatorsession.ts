import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EmulatorSession } from '@shared/types'

/**
 * Whether the emulator a session started may still be running, from the
 * process table alone.
 *
 * Emulators are spawned detached (see `spawnEmulator`), so they outlive a
 * Galleon that crashes or is killed while a game runs. Until such an emulator
 * has gone, the save it has open is not finished: sending it would upload a
 * file it may be halfway through writing, and settling the game would leave
 * the save it writes on closing unsent. So a session the process did not end
 * is only handed to the catch-up once this says no.
 *
 * Read from `/proc` and never matched on command lines, which could name
 * anything (CLAUDE.md, rail 3).
 */

/** Reads `/proc`, or a stand-in for one in tests. */
export interface ProcessTable {
  /** Every pid listed. */
  pids(): number[]
  /** The fields of `/proc/<pid>/stat` after the command, or null if it has gone. */
  stat(pid: number): string[] | null
}

export function procTable(root = '/proc'): ProcessTable {
  return {
    pids: () => {
      try {
        return readdirSync(root)
          .filter((name) => /^\d+$/.test(name))
          .map(Number)
      } catch {
        return []
      }
    },
    stat: (pid) => {
      try {
        return statFields(readFileSync(join(root, String(pid), 'stat'), 'utf8'))
      } catch {
        return null
      }
    }
  }
}

/**
 * The fields after the command, which is in parentheses and may itself hold
 * spaces and parentheses: the last `)` is the only safe place to split.
 * Index 0 is the state (field 3 in proc(5)).
 */
export function statFields(stat: string): string[] | null {
  const close = stat.lastIndexOf(')')
  if (close < 0) return null
  return stat
    .slice(close + 1)
    .trim()
    .split(/\s+/)
}

/** proc(5) field numbers, offset to `statFields`' indexing. */
const STATE_FIELD = 3 - 3
const SESSION_FIELD = 6 - 3
const START_FIELD = 22 - 3
const ZOMBIE = 'Z'

/**
 * When the process started, in clock ticks since boot, or null when it has
 * gone. With the pid, it names one process for the whole of a boot: a pid
 * can be reused, but not with the same start time.
 */
export function processStart(pid: number, table: ProcessTable = procTable()): number | null {
  const fields = table.stat(pid)
  const start = fields ? Number(fields[START_FIELD]) : NaN
  return Number.isFinite(start) ? start : null
}

/**
 * Whether anything of the session is still alive.
 *
 * The leader is the process Galleon spawned, which `detached` made a session
 * leader, so everything it starts carries its pid as their session id. The
 * kernel does not hand out a pid while it is still some process's session
 * id, so a leader pid now held by a process with another start time means the
 * whole session has gone. Otherwise any live process in that session counts:
 * the emulator is often a child of a wrapper that has already exited. A
 * zombie does not, since it can write nothing and nobody may ever reap it.
 *
 * A flatpak's application is not in that session at all (flatpak hands it to
 * the desktop session), so for one the caller also asks flatpak whether the
 * app runs. See `sessionAlive` in app.ts.
 */
export function sessionRunning(
  session: Pick<EmulatorSession, 'leader' | 'started'>,
  table: ProcessTable = procTable()
): boolean {
  const leader = table.stat(session.leader)
  if (leader && Number(leader[START_FIELD]) !== session.started) return false
  if (leader && leader[STATE_FIELD] !== ZOMBIE) return true
  return table.pids().some((pid) => {
    const fields = table.stat(pid)
    return fields?.[STATE_FIELD] !== ZOMBIE && Number(fields?.[SESSION_FIELD]) === session.leader
  })
}

/**
 * The live processes of the session, by the rule `sessionRunning` reads: none
 * once the leader's pid belongs to a process with another start time, since
 * the session id is then no longer this session's. Zombies are left out; they
 * can neither be stopped nor write anything.
 */
export function sessionMembers(
  session: Pick<EmulatorSession, 'leader' | 'started'>,
  table: ProcessTable = procTable()
): number[] {
  const leader = table.stat(session.leader)
  if (leader && Number(leader[START_FIELD]) !== session.started) return []
  return table.pids().filter((pid) => {
    const fields = table.stat(pid)
    return (
      fields !== null &&
      fields[STATE_FIELD] !== ZOMBIE &&
      (pid === session.leader || Number(fields[SESSION_FIELD]) === session.leader)
    )
  })
}
