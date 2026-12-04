import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The process table as the launch cycle needs it for an emulator that runs in
 * a pid namespace of its own, as every flatpak does.
 *
 * `bwrap` leads the group the cycle started, and below it the emulator sees
 * itself under pids of its namespace: those are what it writes into its
 * window's `_NET_WM_PID`, and `bwrap` reports the namespace's exit as its own.
 * `/proc/<pid>/status` lists each process's pid in every namespace from the
 * reader's down to its own (`NSpid`), which ties the two views together.
 */

/** A process of the group, not a zombie, with its pids outermost first. */
export interface Member {
  pid: number
  ppid: number
  nspid: number[]
}

type Read = (path: string) => string
const readText: Read = (path) => readFileSync(path, 'utf8')

/**
 * The live members of `group`. One that cannot be read is left out, since it
 * has gone or was never the group's. Its `NSpid` is its pid alone when the
 * kernel does not list one.
 */
export function groupMembers(
  group: number,
  procDir = '/proc',
  list: (dir: string) => string[] = readdirSync,
  read: Read = readText
): Member[] {
  let names: string[]
  try {
    names = list(procDir)
  } catch {
    return []
  }
  const members: Member[] = []
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue
    try {
      const stat = read(join(procDir, name, 'stat'))
      // Counted from the last closing bracket, as the command name may hold one.
      const [state, ppid, pgrp] = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
      if (Number(pgrp) !== group || state === 'Z') continue
      const pid = Number(name)
      const line = read(join(procDir, name, 'status'))
        .split('\n')
        .find((l) => l.startsWith('NSpid:'))
      const nspid = line
        ? line
            .slice('NSpid:'.length)
            .trim()
            .split(/\s+/)
            .map(Number)
            .filter((n) => Number.isInteger(n) && n > 0)
        : []
      members.push({ pid, ppid: Number(ppid), nspid: nspid.length > 0 ? nspid : [pid] })
    } catch {
      continue
    }
  }
  return members
}

/**
 * The members that run in a pid namespace below the leader's. The leader's
 * depth is the base; with the leader gone, the shallowest member's.
 */
function nested(group: number, members: readonly Member[]): Member[] {
  if (members.length === 0) return []
  const base =
    members.find((m) => m.pid === group)?.nspid.length ??
    Math.min(...members.map((m) => m.nspid.length))
  return members.filter((m) => m.nspid.length > base)
}

/**
 * The pids the group's nested members know themselves by: a window whose
 * `_NET_WM_PID` is one of these was put up from inside the group's
 * namespace. Empty for a group that runs in its leader's namespace.
 */
export function innerPids(group: number, members: readonly Member[]): Set<number> {
  return new Set(nested(group, members).map((m) => m.nspid[m.nspid.length - 1]))
}

/**
 * Whom a stop asks to quit: the group's processes below its leader's
 * namespace, except each namespace's init (pid 1 there) and a launcher (see
 * `isLauncher`). Asking those lets the emulator quit as it would for a
 * player; its namespace's init then exits with the emulator's status and
 * `bwrap` passes it on. `bwrap` takes no SIGTERM itself: it would die of it
 * and take the emulator's status with it. Empty for a group with no nested
 * member, which is asked as a whole.
 */
export function stopTargets(group: number, members: readonly Member[]): number[] {
  const inner = nested(group, members)
  return inner
    .filter((m) => m.nspid[m.nspid.length - 1] !== 1 && !isLauncher(m, inner))
    .map((m) => m.pid)
}

/**
 * Whether `m` is the namespace's first process with a child of its own, such
 * as a script that starts the emulator without `exec` and waits on it. The
 * namespace's init exits as soon as its first process does, and the kernel
 * then kills everything left in the namespace, so a SIGTERM to the script
 * would cut the emulator off mid-save. Left alone, the script ends when the
 * emulator does and passes its status on.
 */
function isLauncher(m: Member, inner: readonly Member[]): boolean {
  const parent = inner.find((p) => p.pid === m.ppid)
  if (!parent || parent.nspid[parent.nspid.length - 1] !== 1) return false
  return inner.some((c) => c.ppid === m.pid)
}
