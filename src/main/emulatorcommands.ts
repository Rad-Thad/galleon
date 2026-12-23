import { execFile } from 'node:child_process'
import { createSocket } from 'node:dgram'
import { setTimeout as pause } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { EmulatorAction, EmulatorCommands } from '@config/emulators'
import { childEnvironment } from './childenv.ts'

/**
 * An action sent to a running emulator as its descriptor's `commands` say.
 *
 * Only ever to loopback: the listener is the emulator Galleon started on this
 * machine, and a datagram that could leave it would be a command to anything
 * else listening on that port.
 */

const LOOPBACK = '127.0.0.1'

/**
 * The pause between one datagram of an action and the next. An emulator
 * reads its commands once a frame, and a sequence that has to be taken in
 * order (open the tray, change disc, close it) should not all land in one.
 */
export const COMMAND_GAP_MS = 100

export interface SendOptions {
  /** The port, in place of the descriptor's; for tests. */
  port?: number
  /** Only for a Flatpak launched by this cycle, while its window is up. */
  flatpak?: { pid: number; signal: AbortSignal }
  enter?: (args: string[], signal: AbortSignal) => Promise<void>
  gapMs?: number
}

const run = promisify(execFile)

async function enterFlatpak(args: string[], signal: AbortSignal): Promise<void> {
  await run('flatpak', args, { signal, timeout: 3000, env: childEnvironment(process.env) })
}

/**
 * Send `action`'s datagrams in order. False if the action or transport
 * is missing, or the launch ended before the sequence could finish.
 */
export async function sendAction(
  commands: EmulatorCommands,
  action: EmulatorAction,
  options: SendOptions = {}
): Promise<boolean> {
  const datagrams = commands.actions[action]
  if (!datagrams || datagrams.length === 0) return false
  const port = options.port ?? commands.port
  const gap = options.gapMs ?? COMMAND_GAP_MS
  // A sandbox has its own loopback. Never grant it host networking or
  // deliver a failed command to another instance on the host.
  const target = options.flatpak ?? createSocket('udp4')
  try {
    for (const [index, datagram] of datagrams.entries()) {
      if (index > 0 && gap > 0) await pause(gap)
      if ('send' in target) {
        await new Promise<void>((resolve, reject) => {
          target.send(datagram, port, LOOPBACK, (error) => (error ? reject(error) : resolve()))
        })
      } else {
        if (target.signal.aborted || !commands.flatpakCommand) return false
        const args = commands.flatpakCommand(datagram, LOOPBACK, port)
        const enter = options.enter ?? enterFlatpak
        await enter(['enter', String(target.pid), ...args], target.signal)
      }
    }
  } finally {
    if ('send' in target) target.close()
  }
  return true
}
