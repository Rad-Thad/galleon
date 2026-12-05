import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import {
  controlArguments,
  INPUT_FILE,
  inputConf,
  MPV_BINDINGS,
  OPTIONS_CONF,
  OPTIONS_FILE,
  writeMpvControls
} from './controls.ts'

const made: string[] = []
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

/**
 * The pad's names mpv knows (input/keycodes.c). An mpv given a name it does
 * not know only logs it, so a misspelt button would silently do nothing.
 */
const MPV_PAD_KEYS = new Set([
  'GAMEPAD_ACTION_DOWN',
  'GAMEPAD_ACTION_RIGHT',
  'GAMEPAD_ACTION_LEFT',
  'GAMEPAD_ACTION_UP',
  'GAMEPAD_BACK',
  'GAMEPAD_MENU',
  'GAMEPAD_START',
  'GAMEPAD_LEFT_SHOULDER',
  'GAMEPAD_RIGHT_SHOULDER',
  'GAMEPAD_LEFT_TRIGGER',
  'GAMEPAD_RIGHT_TRIGGER',
  'GAMEPAD_LEFT_STICK',
  'GAMEPAD_RIGHT_STICK',
  'GAMEPAD_DPAD_UP',
  'GAMEPAD_DPAD_DOWN',
  'GAMEPAD_DPAD_LEFT',
  'GAMEPAD_DPAD_RIGHT'
])
const KEYBOARD_KEYS = new Set(['SPACE', 'ESC', 'LEFT', 'RIGHT', 'q'])

function commandFor(key: string): string | undefined {
  return MPV_BINDINGS.find((b) => b.key === key)?.command
}

describe("mpv's pad controls", () => {
  test('the pad plays and pauses, seeks both ways, cycles audio and subtitles, and Back stops', () => {
    assert.equal(commandFor('GAMEPAD_ACTION_DOWN'), 'cycle pause')
    assert.equal(commandFor('GAMEPAD_START'), 'cycle pause')
    assert.equal(commandFor('GAMEPAD_ACTION_RIGHT'), 'quit')
    assert.equal(commandFor('GAMEPAD_BACK'), 'quit')
    assert.match(commandFor('GAMEPAD_DPAD_LEFT') ?? '', /^seek -\d+$/)
    assert.match(commandFor('GAMEPAD_DPAD_RIGHT') ?? '', /^seek \d+$/)
    assert.match(commandFor('GAMEPAD_LEFT_SHOULDER') ?? '', /^seek -\d+$/)
    assert.match(commandFor('GAMEPAD_RIGHT_SHOULDER') ?? '', /^seek \d+$/)
    assert.equal(commandFor('GAMEPAD_ACTION_LEFT'), 'cycle audio')
    assert.equal(commandFor('GAMEPAD_ACTION_UP'), 'cycle sub')
  })

  test('a keyboard can stop it too', () => {
    assert.equal(commandFor('ESC'), 'quit')
    assert.equal(commandFor('q'), 'quit')
  })

  test('every key is one mpv knows, and none is bound twice', () => {
    const keys = MPV_BINDINGS.map((b) => b.key)
    for (const key of keys) {
      assert.ok(MPV_PAD_KEYS.has(key) || KEYBOARD_KEYS.has(key), `${key} is not an mpv key`)
    }
    assert.equal(new Set(keys).size, keys.length)
  })

  test('the input file has one binding per line, as mpv reads it', () => {
    assert.equal(
      inputConf([
        { key: 'GAMEPAD_BACK', command: 'quit' },
        { key: 'SPACE', command: 'cycle pause' }
      ]),
      'GAMEPAD_BACK quit\nSPACE cycle pause\n'
    )
  })

  test('pad support is asked for in an included file, never on the command line', () => {
    const args = controlArguments('/run/user/1000/galleon-mpv')
    assert.deepEqual(args, [
      '--no-input-default-bindings',
      '--input-conf=/run/user/1000/galleon-mpv/input.conf',
      '--include=/run/user/1000/galleon-mpv/galleon.conf'
    ])
    assert.ok(!args.some((a) => a.includes('gamepad')))
    assert.equal(OPTIONS_CONF, 'input-gamepad=yes\n')
  })

  test('the files are written for this user only, and mpv is pointed at them', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'galleon-mpv-controls-'))
    made.push(folder)
    const args = await writeMpvControls(folder)
    assert.deepEqual(args, controlArguments(folder))
    assert.equal(readFileSync(join(folder, INPUT_FILE), 'utf8'), inputConf())
    assert.equal(readFileSync(join(folder, OPTIONS_FILE), 'utf8'), OPTIONS_CONF)
    for (const file of [INPUT_FILE, OPTIONS_FILE]) {
      assert.equal(statSync(join(folder, file)).mode & 0o777, 0o600)
    }
    // Written again for the next playback, over the last one's files.
    assert.deepEqual(await writeMpvControls(folder), args)
  })
})
