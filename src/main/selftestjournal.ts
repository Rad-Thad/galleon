import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CHILD_FILE, type ChildOwner, type ChildRequest } from './selftestchild.ts'
import type { FakeRomm } from './selftest.ts'

/**
 * The parent's side of `saves.journal` (M2-17): the home the self-test child
 * is started in, the request it reads there, and the way the parent steers
 * the on-device fake RomM while the child plays, is killed and starts again.
 */

/** Below the test home, made afresh for each run of the check. */
export const CHILD_HOME = 'saves-journal-child'

/**
 * The child's request. Only the fake's address and token travel: its control
 * is the parent's alone, so nothing the child does can hold or stop it.
 */
export function childRequest(fake: FakeRomm, romId: number, owner: ChildOwner): ChildRequest {
  return {
    schema: 1,
    fakeRomm: { baseUrl: fake.baseUrl, tokenFile: fake.tokenFile },
    play: { romId },
    owner
  }
}

/**
 * Lay out the child's home under the test home and return it. Anything a
 * previous run left there goes first, so a restart in this run is the only
 * thing that ever finds a journal in it.
 *
 * The settings are those of an installation already set up: a fresh one
 * opens on the setup wizard, where nothing is downloaded or played. Updates
 * stay off, since nothing here may reach for a network other than the fake,
 * and navigation sounds too, since a device test is silent.
 */
export function prepareChildHome(work: string, request: ChildRequest): string {
  const home = join(work, CHILD_HOME)
  rmSync(home, { recursive: true, force: true })
  const config = join(home, 'config')
  // Owner-only, as the store keeps its own folder.
  mkdirSync(config, { recursive: true, mode: 0o700 })
  writeFileSync(
    join(config, 'settings.json'),
    JSON.stringify({
      settings: { setupComplete: true, updates: 'off', navigationSounds: false }
    })
  )
  writeFileSync(join(home, CHILD_FILE), JSON.stringify(request))
  return home
}

/** What the fake's control answers from `GET /state`; see `fake-romm/server.ts`. */
export interface FakeState {
  listening: boolean
  holding: boolean
  held: number
  dropped: number
  uploads: { romId: number; fileName: string; contentHash: string | null; slot: string | null }[]
}

/** A state, or why none was read: a reason the check can report as is. */
export type ControlAnswer = { kind: 'state'; state: FakeState } | { kind: 'failed'; reason: string }

export interface FakeControl {
  state(): Promise<ControlAnswer>
  hold(hold: boolean): Promise<ControlAnswer>
  stop(): Promise<ControlAnswer>
  start(): Promise<ControlAnswer>
}

/**
 * A client for the fake's control (`fake-romm/control.ts`). The address was
 * held to loopback when the request was read (`isFakeRomm`). Anything but a
 * state comes back as a reason, so a check never reads a guess as what was
 * stored.
 */
export function fakeControl(
  controlUrl: string,
  token: string,
  send: typeof fetch = fetch
): FakeControl {
  const call = async (
    method: 'GET' | 'POST',
    path: string,
    body?: unknown
  ): Promise<ControlAnswer> => {
    let response: Response
    let answered: unknown
    try {
      response = await send(new URL(path, controlUrl), {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      })
    } catch {
      return failed('fake-control-unreachable')
    }
    if (!response.ok) return failed(`fake-control-${response.status}`)
    try {
      answered = await response.json()
    } catch {
      answered = null
    }
    if (!isFakeState(answered)) return failed('fake-control-not-a-state')
    return { kind: 'state', state: answered }
  }
  return {
    state: () => call('GET', '/state'),
    hold: (hold) => call('POST', '/hold', { hold }),
    stop: () => call('POST', '/stop'),
    start: () => call('POST', '/start')
  }
}

function failed(reason: string): ControlAnswer {
  return { kind: 'failed', reason }
}

function isFakeState(value: unknown): value is FakeState {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return (
    typeof v.listening === 'boolean' &&
    typeof v.holding === 'boolean' &&
    typeof v.held === 'number' &&
    typeof v.dropped === 'number' &&
    Array.isArray(v.uploads) &&
    v.uploads.every(
      (upload: unknown) =>
        typeof upload === 'object' &&
        upload !== null &&
        typeof (upload as Record<string, unknown>).romId === 'number'
    )
  )
}
