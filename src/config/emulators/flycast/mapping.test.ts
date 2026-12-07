import assert from 'node:assert/strict'
import { test } from 'node:test'
import { flycastMappingFileName, flycastPadNamesFromLog, flycastSessionMapping } from './mapping.ts'

// A file as Flycast v2.7 saves it for an Xbox-layout pad, with the player's
// own escape bind, an L3 bind of their own and a combo on port 1.
const PLAYER_FILE = [
  '[combo]',
  'bind0 = 4,5:btn_fforward:1',
  'bind1 = 6,7:btn_escape:0',
  'bind2 = 9,10:btn_screenshot1:0',
  '',
  '[digital]',
  'bind0 = 0:btn_a',
  'bind1 = 6:btn_menu',
  'bind2 = 7:btn_start',
  'bind3 = 8:btn_escape',
  'bind4 = 9:btn_quick_save',
  'bind5 = 6:btn_menu2',
  '',
  '[emulator]',
  'dead_zone = 10',
  'mapping_name = Steam Virtual Gamepad',
  'rumble_power = 100',
  'saturation = 100',
  'triggers = 2,5',
  'version = 4',
  ''
].join('\r\n')

/** The binds of `section` in the session's copy, in order. */
function binds(text: string, section: string): string[] {
  const lines = text.split('\n')
  const start = lines.indexOf(`[${section}]`)
  if (start === -1) return []
  const out: string[] = []
  for (const line of lines.slice(start + 1)) {
    if (line === '' || line.startsWith('[')) break
    out.push(line)
  }
  return out.filter((line) => line.startsWith('bind'))
}

test('a mapping file is named after the pad, with the characters Flycast replaces', () => {
  assert.equal(flycastMappingFileName('Steam Virtual Gamepad'), 'SDL_Steam Virtual Gamepad.cfg')
  assert.equal(flycastMappingFileName('a/b\\c:d?e*f|g"h<i>j'), 'SDL_a-b-c-d-e-f-g-h-i-j.cfg')
})

test('the pads Flycast opened are read from its log, each once and in order', () => {
  const log = [
    "Notice: SDL: Opened joystick 0 on port 0: 'Steam Virtual Gamepad' unique_id=sdl_joystick_0",
    "Info: SDL: using SDL game controller mappings for 'Steam Deck'",
    "Notice: SDL: Opened joystick 3 on port -1: 'Pad: it's \"odd\"' unique_id=sdl_joystick_3",
    "Notice: SDL: Opened joystick 4 on port 1: 'Steam Virtual Gamepad' unique_id=sdl_joystick_4"
  ].join('\n')
  assert.deepEqual(flycastPadNamesFromLog(log), ['Steam Virtual Gamepad', 'Pad: it\'s "odd"'])
  assert.deepEqual(flycastPadNamesFromLog(''), [])
})

test("the session's copy leaves out the menu and escape binds, on every port", () => {
  const copy = flycastSessionMapping(PLAYER_FILE) as string
  assert.deepEqual(binds(copy, 'digital'), [
    'bind0 = 0:btn_a',
    'bind1 = 7:btn_start',
    'bind2 = 9:btn_quick_save'
  ])
  assert.deepEqual(binds(copy, 'combo'), [
    'bind0 = 4,5:btn_fforward:1',
    'bind1 = 9,10:btn_screenshot1:0'
  ])
  // Nothing else in the file changes.
  assert.ok(copy.includes('[emulator]\ndead_zone = 10\n'))
  assert.ok(copy.includes('triggers = 2,5\n'))
  assert.ok(copy.includes('version = 4\n'))
  assert.ok(copy.includes('mapping_name = Steam Virtual Gamepad\n'))
})

test("with the sticks' numbers the menu goes on both sticks pressed in, held in any order", () => {
  const copy = flycastSessionMapping(PLAYER_FILE, { l3: 9, r3: 10 }) as string
  assert.deepEqual(binds(copy, 'combo'), [
    'bind0 = 4,5:btn_fforward:1',
    'bind1 = 9,10:btn_screenshot1:0',
    'bind2 = 9,10:btn_menu:0'
  ])
  // The player's bind on one stick alone stays: a combo replaces only a set of its size.
  assert.ok(binds(copy, 'digital').includes('bind2 = 9:btn_quick_save'))
  assert.ok(!copy.includes('btn_escape'))
})

test("a combo of the player's on exactly both sticks in port 0 gives way to the menu", () => {
  const file = [
    '[combo]',
    'bind0 = 10,9:btn_screenshot:1',
    'bind1 = 9,10,0:btn_pause:1',
    '[emulator]',
    'version = 4'
  ].join('\n')
  const copy = flycastSessionMapping(file, { l3: 9, r3: 10 }) as string
  assert.deepEqual(binds(copy, 'combo'), ['bind0 = 9,10,0:btn_pause:1', 'bind1 = 9,10:btn_menu:0'])
})

test('a file before combos gets the version that reads them only when the menu moves', () => {
  const file = [
    '[digital]',
    'bind0 = 6:btn_menu',
    'bind1 = 0:btn_a',
    '[emulator]',
    'version = 3'
  ].join('\n')
  const cleared = flycastSessionMapping(file) as string
  assert.deepEqual(binds(cleared, 'digital'), ['bind0 = 0:btn_a'])
  assert.ok(cleared.includes('version = 3\n'))
  assert.ok(!cleared.includes('[combo]'))
  const moved = flycastSessionMapping(file, { l3: 9, r3: 10 }) as string
  assert.ok(moved.includes('version = 4\n'))
  assert.deepEqual(binds(moved, 'combo'), ['bind0 = 9,10:btn_menu:0'])
})

test('a file in the layout before bind lists is not rewritten', () => {
  assert.equal(flycastSessionMapping('[emulator]\nbtn_menu = 6\nversion = 2\n'), null)
  assert.equal(flycastSessionMapping('[emulator]\nbtn_menu = 6\n'), null)
  assert.equal(flycastSessionMapping(''), null)
})

test('binds after a gap, which Flycast never reads, are not kept', () => {
  const file = [
    '; a comment',
    '[digital]',
    'bind0=0:btn_a',
    'bind2 = 6:btn_b',
    'not a bind',
    '[emulator]',
    'version = 4'
  ].join('\n')
  const copy = flycastSessionMapping(file) as string
  assert.deepEqual(binds(copy, 'digital'), ['bind0 = 0:btn_a'])
  assert.ok(!copy.includes('comment'))
})

test('an axis bound to the menu or the escape is left out too, as a trigger can be', () => {
  const file = [
    '[analog]',
    'bind0 = 2+:btn_escape',
    'bind1 = 0-:axis_left',
    'bind2 = 5+:btn_menu1',
    '[emulator]',
    'version = 4'
  ].join('\n')
  const copy = flycastSessionMapping(file, { l3: 9, r3: 10 }) as string
  assert.deepEqual(binds(copy, 'analog'), ['bind0 = 0-:axis_left'])
})

test('a quoted value is read without its quotes, as Flycast reads it', () => {
  const file = [
    '[digital]',
    'bind0 = "6:btn_menu"',
    'bind1 = 0:btn_a',
    '[emulator]',
    'version = "4"'
  ].join('\n')
  const copy = flycastSessionMapping(file) as string
  assert.deepEqual(binds(copy, 'digital'), ['bind0 = 0:btn_a'])
})

test('a combo list stops where Flycast stops reading it, so the menu combo is always read', () => {
  const file = [
    '[combo]',
    'bind0 = 4,5:btn_fforward:1',
    'bind1 = 4,x:btn_pause:1',
    'bind2 = 6,7:btn_screenshot:1',
    '[emulator]',
    'version = 4'
  ].join('\n')
  const copy = flycastSessionMapping(file, { l3: 9, r3: 10 }) as string
  assert.deepEqual(binds(copy, 'combo'), ['bind0 = 4,5:btn_fforward:1', 'bind1 = 9,10:btn_menu:0'])
})
