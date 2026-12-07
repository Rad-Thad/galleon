import { createSocket } from 'node:dgram'
import type { EmulatorAction, EmulatorCommands } from '@config/emulators'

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
  gapMs?: number
}

/**
 * Send `action`'s datagrams in order. False when the emulator declares no
 * such action, and then nothing is sent.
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
  const socket = createSocket('udp4')
  try {
    for (const [index, datagram] of datagrams.entries()) {
      if (index > 0) await new Promise((resolve) => setTimeout(resolve, gap))
      await new Promise<void>((resolve, reject) => {
        socket.send(datagram, port, LOOPBACK, (error) => (error ? reject(error) : resolve()))
      })
    }
  } finally {
    socket.close()
  }
  return true
}
