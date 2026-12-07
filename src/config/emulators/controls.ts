/**
 * The pad controls each emulator gives the player while a game runs (M7-12),
 * as data, so the guide, the session settings that set them and the test
 * that keeps them clear of Galleon's own exit can all read one table.
 */

/** A button on the pad, by its place on a standard layout. */
export type PadButton =
  | 'a'
  | 'b'
  | 'x'
  | 'y'
  | 'l1'
  | 'r1'
  | 'l2'
  | 'r2'
  | 'l3'
  | 'r3'
  | 'select'
  | 'start'
  | 'up'
  | 'down'
  | 'left'
  | 'right'

/** Buttons pressed together, either held for a while or just pressed. */
export interface PadCombo {
  buttons: readonly PadButton[]
  hold: boolean
}

/** What a binding does in the emulator, outside the game's own controls. */
export type PadAction = 'menu' | 'quit'

/**
 * One of an emulator's own controls: what it does, the buttons, and who sets
 * it. `session` is set by Galleon for the session (M7-02's settings), so it
 * is the same whatever the player's install says; `emulator` is the
 * emulator's own default, which Galleon leaves to it.
 */
export interface PadBinding extends PadCombo {
  action: PadAction
  setBy: 'session' | 'emulator'
}

/**
 * What leaves a game for Galleon: Start held (`SUSPENDED_HOLD_MS` in the
 * renderer's `gamepad.ts`), and Select with Start held, which M1-28 may turn
 * on. Both are kept clear whether or not it does, so the decision never has
 * to move an emulator's controls.
 */
export const EXIT_COMBOS: readonly PadCombo[] = [
  { buttons: ['start'], hold: true },
  { buttons: ['select', 'start'], hold: true }
]

/**
 * Whether pressing one combo presses the other too: either holds every
 * button of the other. A menu on Select with Start, or on Start alone, opens
 * on the way to the exit; an exit inside a menu combo leaves the game when
 * the menu was wanted. A hold and a press of the same buttons collide too,
 * since a hold starts as a press.
 */
export function combosCollide(one: PadCombo, other: PadCombo): boolean {
  // A control that is off presses nothing.
  if (one.buttons.length === 0 || other.buttons.length === 0) return false
  const within = (inner: PadCombo, outer: PadCombo): boolean =>
    inner.buttons.every((button) => outer.buttons.includes(button))
  return within(one, other) || within(other, one)
}

/** The exit combos `binding` collides with. */
export function exitCollisions(binding: PadCombo): readonly PadCombo[] {
  return EXIT_COMBOS.filter((exit) => combosCollide(binding, exit))
}

/**
 * RetroArch's gamepad combos by the number its config stores them as
 * (`input_menu_toggle_gamepad_combo`, `input_quit_gamepad_combo`), in the
 * order of its `INPUT_COMBO_*` list in `input/input_defines.h`. Zero is none.
 */
export const RETROARCH_COMBOS: readonly (PadCombo | null)[] = [
  null,
  { buttons: ['down', 'y', 'l1', 'r1'], hold: false },
  { buttons: ['l3', 'r3'], hold: false },
  { buttons: ['l1', 'r1', 'start', 'select'], hold: false },
  { buttons: ['start', 'select'], hold: false },
  { buttons: ['l3', 'r1'], hold: false },
  { buttons: ['l1', 'r1'], hold: false },
  { buttons: ['start'], hold: true },
  { buttons: ['select'], hold: true },
  { buttons: ['down', 'select'], hold: false },
  { buttons: ['l2', 'r2'], hold: false }
]

/**
 * Each emulator's controls, by descriptor id.
 *
 * RetroArch on Linux has no pad combo for its menu (`config.def.h`), which
 * leaves a player with only a pad no way into it, so the session gives it
 * both sticks pressed in: no game uses the two together, the shoulders are
 * games' own, and its combos with Start would open the menu on the way out.
 * Its quit combo stays off, so Galleon's exit is the one way out and the
 * session's saves are accounted for.
 */
export const EMULATOR_CONTROLS: Readonly<Record<string, readonly PadBinding[]>> = {
  retroarch: [
    { action: 'menu', buttons: ['l3', 'r3'], hold: false, setBy: 'session' },
    { action: 'quit', buttons: [], hold: false, setBy: 'session' }
  ]
}

/**
 * The number RetroArch's config stores for `combo`, or 0 for none; an error
 * for a combo it cannot be set to, since the table is what the session sets.
 */
export function retroarchComboValue(combo: PadCombo): number {
  if (combo.buttons.length === 0) return 0
  const same = (other: PadCombo | null): boolean =>
    other !== null &&
    other.hold === combo.hold &&
    other.buttons.length === combo.buttons.length &&
    other.buttons.every((button) => combo.buttons.includes(button))
  const index = RETROARCH_COMBOS.findIndex(same)
  if (index === -1) throw new Error(`RetroArch has no combo ${combo.buttons.join('+')}`)
  return index
}
