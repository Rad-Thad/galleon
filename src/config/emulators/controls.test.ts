import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  EMULATOR_CONTROLS,
  EXIT_COMBOS,
  RETROARCH_COMBOS,
  combosCollide,
  exitCollisions,
  retroarchComboValue
} from './controls.ts'
import { EMULATORS } from './index.ts'
import { retroarch } from './retroarch/index.ts'

test('no emulator binding collides with the exit combo', () => {
  for (const [id, bindings] of Object.entries(EMULATOR_CONTROLS)) {
    for (const binding of bindings) {
      // A control that is off has no buttons, and nothing to collide with.
      if (binding.buttons.length === 0) continue
      assert.deepEqual(exitCollisions(binding), [], `${id} ${binding.action}`)
    }
  }
})

test('the table names only emulators Galleon offers', () => {
  const ids = new Set(EMULATORS.map((descriptor) => descriptor.id))
  for (const id of Object.keys(EMULATOR_CONTROLS)) assert.ok(ids.has(id), id)
})

test('a combo collides when either holds every button of the other', () => {
  const combo = (buttons: string[], hold = false) => ({ buttons, hold }) as never
  // Start alone opens a menu on the way to the exit.
  assert.equal(combosCollide(combo(['start']), EXIT_COMBOS[0]), true)
  // Select with Start pressed is Select with Start held, begun.
  assert.equal(combosCollide(combo(['select', 'start']), EXIT_COMBOS[1]), true)
  // A menu combo holding Start leaves the game when the menu was wanted.
  assert.equal(combosCollide(combo(['l1', 'r1', 'start', 'select']), EXIT_COMBOS[0]), true)
  assert.equal(combosCollide(combo(['select'], true), EXIT_COMBOS[1]), true)
  assert.equal(combosCollide(combo(['l3', 'r3']), EXIT_COMBOS[0]), false)
  assert.equal(combosCollide(combo(['down', 'select']), EXIT_COMBOS[1]), false)
  assert.deepEqual(exitCollisions(combo(['start'], true)), [EXIT_COMBOS[0], EXIT_COMBOS[1]])
})

test("RetroArch's combos: the ones with Start collide, and the table's values round-trip", () => {
  const colliding = RETROARCH_COMBOS.flatMap((combo, index) =>
    combo !== null && exitCollisions(combo).length > 0 ? [index] : []
  )
  // Start with Select and the shoulders, Start with Select, Start held, Select held.
  assert.deepEqual(colliding, [3, 4, 7, 8])
  RETROARCH_COMBOS.forEach((combo, index) => {
    if (combo !== null) assert.equal(retroarchComboValue(combo), index)
  })
  assert.equal(retroarchComboValue({ buttons: [], hold: false }), 0)
  assert.equal(retroarchComboValue({ buttons: ['r3', 'l3'], hold: false }), 2)
  assert.throws(
    () => retroarchComboValue({ buttons: ['a', 'b'], hold: false }),
    /RetroArch has no combo a\+b/
  )
})

test("RetroArch's session sets its menu and quit combos from the table", () => {
  assert.deepEqual(retroarch.sessionSettings?.({ system: 'snes' }), [
    { section: '', key: 'input_menu_toggle_gamepad_combo', value: '2' },
    { section: '', key: 'input_quit_gamepad_combo', value: '0' }
  ])
  const [append] = retroarch.launchFiles?.({
    system: 'psx',
    variant: 'pcsx_rearmed',
    session: retroarch.sessionSettings?.({ system: 'psx', variant: 'pcsx_rearmed' }),
    launcherDir: '/galleon/launch'
  }) ?? [{ content: '' }]
  assert.ok(append.content.includes('input_menu_toggle_gamepad_combo = "2"\n'))
  assert.ok(append.content.includes('input_quit_gamepad_combo = "0"\n'))
})
