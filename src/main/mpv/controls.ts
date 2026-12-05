import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * The pad's controls while mpv plays.
 *
 * mpv has the focus then, so Galleon's renderer hears no pad at all: the
 * bindings are mpv's own, from an input file Galleon writes next to the
 * socket. mpv's built-in bindings are turned off, so a button does only what
 * is listed here and nothing the owner's mpv happens to bind.
 */

/** A key or button in mpv's names, and the mpv command it runs. */
export interface Binding {
  key: string
  command: string
}

/** Back stops the playback: mpv quits, and the playback ends as stopped. */
const STOP = 'quit'
const PLAY_PAUSE = 'cycle pause'

/** A short step for the D-pad and a long one for the shoulders. */
export const SEEK_SHORT_SECONDS = 10
export const SEEK_LONG_SECONDS = 60

/**
 * The pad by position, so a Nintendo-style pad works the same as an Xbox one:
 * the bottom face button is A, the right one B. The keyboard lines are there
 * for a keyboard plugged into the TV.
 */
export const MPV_BINDINGS: readonly Binding[] = [
  { key: 'GAMEPAD_ACTION_DOWN', command: PLAY_PAUSE },
  { key: 'GAMEPAD_START', command: PLAY_PAUSE },
  { key: 'GAMEPAD_ACTION_RIGHT', command: STOP },
  { key: 'GAMEPAD_BACK', command: STOP },
  { key: 'GAMEPAD_DPAD_LEFT', command: `seek -${SEEK_SHORT_SECONDS}` },
  { key: 'GAMEPAD_DPAD_RIGHT', command: `seek ${SEEK_SHORT_SECONDS}` },
  { key: 'GAMEPAD_LEFT_SHOULDER', command: `seek -${SEEK_LONG_SECONDS}` },
  { key: 'GAMEPAD_RIGHT_SHOULDER', command: `seek ${SEEK_LONG_SECONDS}` },
  { key: 'GAMEPAD_ACTION_LEFT', command: 'cycle audio' },
  { key: 'GAMEPAD_ACTION_UP', command: 'cycle sub' },
  { key: 'SPACE', command: PLAY_PAUSE },
  { key: 'ESC', command: STOP },
  { key: 'q', command: STOP },
  { key: 'LEFT', command: `seek -${SEEK_SHORT_SECONDS}` },
  { key: 'RIGHT', command: `seek ${SEEK_SHORT_SECONDS}` }
]

/** The files Galleon writes for mpv, in the socket's folder. */
export const INPUT_FILE = 'input.conf'
export const OPTIONS_FILE = 'galleon.conf'

export function inputConf(bindings: readonly Binding[] = MPV_BINDINGS): string {
  return bindings.map((b) => `${b.key} ${b.command}\n`).join('')
}

/**
 * Turns the pad on. An mpv built without pad support does not know the
 * option, and mpv refuses to start over an unknown option on its command
 * line but only logs one in a file it includes; so this one goes in a file,
 * and such an mpv still plays, with the keyboard alone.
 */
export const OPTIONS_CONF = 'input-gamepad=yes\n'

/** mpv's arguments for the controls written into `folder`. */
export function controlArguments(folder: string): string[] {
  return [
    '--no-input-default-bindings',
    `--input-conf=${join(folder, INPUT_FILE)}`,
    `--include=${join(folder, OPTIONS_FILE)}`
  ]
}

/**
 * Writes the controls into the socket's folder, which is this user's alone
 * and the only one a Flatpak mpv is let into, and answers mpv's arguments
 * for them.
 */
export async function writeMpvControls(folder: string): Promise<string[]> {
  await writeFile(join(folder, INPUT_FILE), inputConf(), { mode: 0o600 })
  await writeFile(join(folder, OPTIONS_FILE), OPTIONS_CONF, { mode: 0o600 })
  return controlArguments(folder)
}
