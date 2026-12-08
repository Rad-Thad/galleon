/**
 * Flycast's default pad layout, rebuilt from the SDL controller mapping Steam
 * hands to the games it starts (ADR 0019, point 4): the file a session gives
 * a pad the player has no mapping file for.
 *
 * Read as specification from Flycast v2.7: `DefaultInputMapping` in
 * `core/sdl/sdl_gamepad.cpp` (which button goes where),
 * `core/sdl/sdl_mappingparser.h` (how an axis is found in the SDL mapping)
 * and `core/input/mapping.cpp` (`set_button`, `set_axis`, the triggers and
 * `InputMapping::save`). The SDL mapping's layout is SDL2's
 * (`SDL_GameControllerAddMapping`).
 */

import { flycastSessionMapping, type FlycastSticks } from './mapping.ts'

/** One SDL controller mapping: the pad's GUID, its name and its fields. */
export interface SdlControllerMapping {
  guid: string
  name: string
  /** The whole line, which Flycast searches for an axis's field as text. */
  line: string
  fields: ReadonlyMap<string, string>
}

/**
 * The mappings in an `SDL_GAMECONTROLLERCONFIG` value, one per line. A later
 * mapping for the same GUID replaces an earlier one, as SDL replaces it. SDL
 * checks a line's `platform` only in mapping files, not in this variable, so
 * a line for another platform is kept here too.
 */
export function parseSdlControllerConfig(value: string): SdlControllerMapping[] {
  const byGuid = new Map<string, SdlControllerMapping>()
  for (const raw of value.split('\n')) {
    const line = raw.trim()
    if (line === '' || line.startsWith('#')) continue
    const [guid, name, ...rest] = line.split(',')
    if (name === undefined || !/^[0-9a-fA-F]{32}$/.test(guid)) continue
    const fields = new Map<string, string>()
    for (const field of rest) {
      const colon = field.indexOf(':')
      // SDL answers a field asked for twice with its first value.
      const key = field.slice(0, colon)
      if (colon > 0 && !fields.has(key)) fields.set(key, field.slice(colon + 1))
    }
    const id = guid.toLowerCase()
    byGuid.delete(id)
    byGuid.set(id, { guid: id, name, line, fields })
  }
  return [...byGuid.values()]
}

/**
 * Mappings from SDL's own controller database (`SDL_gamecontrollerdb.h`,
 * the Linux section; zlib licence, credited in THIRD_PARTY.md), for the pads
 * Steam presents to the programs it starts. Steam in Game Mode hands those
 * programs no `SDL_GAMECONTROLLERCONFIG` (DEVICE-FACTS.md): SDL inside the
 * emulator finds the pad in this database instead, so Galleon rebuilds the
 * same default from the same entry (ADR 0027).
 */
export const SDL_DATABASE_MAPPINGS: readonly SdlControllerMapping[] = parseSdlControllerConfig(
  '03000000de280000ff11000001000000,Steam Virtual Gamepad,a:b0,b:b1,back:b6,dpdown:h0.4,dpleft:h0.8,dpright:h0.2,dpup:h0.1,guide:b8,leftshoulder:b4,leftstick:b9,lefttrigger:a2,leftx:a0,lefty:a1,rightshoulder:b5,rightstick:b10,righttrigger:a5,rightx:a3,righty:a4,start:b7,x:b2,y:b3,'
)

/** A pad's USB vendor and product, as SDL keeps them in a GUID. */
export interface SdlPadIds {
  vendor: number
  product: number
}

/**
 * The vendor and product an SDL2 GUID carries, or null for a GUID made from
 * the pad's name instead. The GUID holds little-endian 16-bit words: the bus,
 * a CRC of the name, the vendor, zero, the product, zero, the version, and
 * the driver's two bytes.
 */
export function sdlGuidIds(guid: string): SdlPadIds | null {
  if (!/^[0-9a-fA-F]{32}$/.test(guid)) return null
  const word = (index: number): number => {
    const at = index * 4
    return Number.parseInt(guid.slice(at + 2, at + 4) + guid.slice(at, at + 2), 16)
  }
  if (word(3) !== 0 || word(5) !== 0) return null
  return { vendor: word(2), product: word(4) }
}

/**
 * The mapping SDL gives a pad: the one with the pad's own name, else the one
 * whose GUID carries the pad's vendor and product (SDL keys mappings by GUID,
 * and its name for a pad can differ from the mapping's), else null. When more
 * than one mapping fits, the pad's mapping is not known and none is chosen.
 */
export function sdlMappingForPad(
  mappings: readonly SdlControllerMapping[],
  padName: string,
  ids?: SdlPadIds
): SdlControllerMapping | null {
  const named = mappings.filter((mapping) => mapping.name === padName)
  if (named.length === 1) return named[0]
  if (named.length > 1 || ids === undefined) return null
  const matched = mappings.filter((mapping) => {
    const own = sdlGuidIds(mapping.guid)
    return own !== null && own.vendor === ids.vendor && own.product === ids.product
  })
  return matched.length === 1 ? matched[0] : null
}

/** A hat direction's bit in an SDL mapping, and the number Flycast gives the same direction. */
const HAT_DIRECTIONS: ReadonlyMap<number, number> = new Map([
  [1, 0], // up
  [4, 1], // down
  [8, 2], // left
  [2, 3] // right
])

/**
 * The input code Flycast gives a hat's direction: the hat's number plus one,
 * shifted past the direction's own number, which stays in the low byte.
 */
function hatCode(value: string): number | null {
  const match = /^h(\d+)\.(\d+)/.exec(value)
  if (match === null) return null
  const direction = HAT_DIRECTIONS.get(Number(match[2]))
  if (direction === undefined) return null
  return ((Number(match[1]) + 1) << 8) | direction
}

/** A button's number from a field's value, as C's `atoi` reads it after the `b`. */
function leadingNumber(text: string): number {
  const match = /^\d+/.exec(text)
  return match === null ? 0 : Number(match[0])
}

/** The code a button field gives Flycast: a button's own number, a hat's direction, or none. */
function buttonCode(mapping: SdlControllerMapping, field: string): number | null {
  const value = mapping.fields.get(field)
  if (value === undefined) return null
  if (value.startsWith('b')) return /^b\d/.test(value) ? leadingNumber(value.slice(1)) : null
  if (value.startsWith('h')) return hatCode(value)
  return null
}

/**
 * What an axis of the SDL mapping is bound to, found as Flycast finds it: a
 * half axis (`+leftx`, `-leftx`) first when a direction is asked for, else the
 * whole axis, searched in the line as text. An axis's direction is 0 for a
 * whole axis, 1 or -1 for a half, and 2 for a whole axis reversed (`~`).
 */
type AxisBind =
  | { kind: 'button'; code: number }
  | { kind: 'hat'; code: number }
  | { kind: 'axis'; axis: number; direction: number }

function axisBind(
  mapping: SdlControllerMapping,
  axisName: string,
  direction: number,
  trigger: boolean
): AxisBind | null {
  const line = mapping.line
  let wanted = `${direction > 0 ? '+' : direction < 0 ? '-' : ''}${axisName}:`
  let at = line.indexOf(wanted)
  if (at === -1 && direction !== 0) {
    wanted = `${axisName}:`
    at = line.indexOf(wanted)
  }
  if (at === -1) return null
  const end = line.indexOf(',', at)
  const field = line.slice(at, end === -1 ? undefined : end)
  let position = wanted.length
  if (position >= field.length - 1) return null
  if (field[position] === 'b')
    return { kind: 'button', code: leadingNumber(field.slice(position + 1)) }
  if (field[position] === 'h') {
    const code = hatCode(field.slice(position))
    return code === null ? null : { kind: 'hat', code }
  }
  let bound = 0
  if (field[position] === '+') {
    bound = 1
    position++
  }
  if (field[position] === '-') {
    bound = -1
    position++
  }
  if (position >= field.length - 1 || field[position] !== 'a') return null
  if (field.endsWith('~')) bound = 2
  const axis = leadingNumber(field.slice(position + 1))
  if (!trigger && (bound === 0 || bound === 2) && wanted[0] !== '+' && wanted[0] !== '-') {
    // A whole axis asked for in one direction: that direction, or the
    // other when the axis is reversed.
    bound = bound === 0 ? direction : -direction
  }
  return { kind: 'axis', axis, direction: bound }
}

/**
 * Flycast's mapping as `DefaultInputMapping` builds it: single-button binds,
 * one per button, axis binds keyed by axis and direction, and the triggers.
 * Each step replaces what it overlaps, as `set_button` and `set_axis` do.
 */
class DefaultMapping {
  /** A button's code to the key it presses. */
  readonly buttons = new Map<number, string>()
  /** `<code><+|->` to the key it moves, or null where a key was moved off it. */
  readonly axes = new Map<string, string | null>()
  /** An axis's number to whether it is a reversed trigger. */
  readonly triggers = new Map<number, boolean>()

  setButton(key: string, code: number): void {
    for (const [bound, boundKey] of this.buttons) if (boundKey === key) this.buttons.delete(bound)
    this.buttons.set(code, key)
  }

  setAxis(key: string, code: number, positive: boolean): void {
    for (const [bound, boundKey] of this.axes) if (boundKey === key) this.axes.set(bound, null)
    this.axes.set(`${code}${positive ? '+' : '-'}`, key)
  }

  constructor() {
    this.setButton('btn_y', 0)
    this.setButton('btn_b', 1)
    this.setButton('btn_a', 2)
    this.setButton('btn_x', 3)
    this.setButton('btn_start', 9)
    this.setAxis('btn_analog_left', 0, false)
    this.setAxis('btn_analog_right', 0, true)
    this.setAxis('btn_analog_up', 1, false)
    this.setAxis('btn_analog_down', 1, true)
    this.setAxis('axis2_left', 2, false)
    this.setAxis('axis2_right', 2, true)
    this.setAxis('axis2_up', 3, false)
    this.setAxis('axis2_down', 3, true)
  }

  mapButton(mapping: SdlControllerMapping, field: string, key: string): void {
    const code = buttonCode(mapping, field)
    if (code !== null) this.setButton(key, code)
  }

  /** Whether the SDL mapping binds the axis at all, as Flycast's `map_axis` answers. */
  mapAxis(
    mapping: SdlControllerMapping,
    axisName: string,
    key: string,
    positive: boolean
  ): boolean {
    const trigger = axisName === 'lefttrigger' || axisName === 'righttrigger'
    const bind = axisBind(mapping, axisName, trigger ? 0 : positive ? 1 : -1, trigger)
    if (bind === null) return false
    if (bind.kind === 'axis') {
      if (trigger && bind.direction === 0) this.triggers.set(bind.axis, false)
      else if (trigger && bind.direction === 2) this.triggers.set(bind.axis, true)
      else this.triggers.delete(bind.axis)
      this.setAxis(key, bind.axis, bind.direction !== -1)
    } else {
      this.setAxis(key, bind.code, positive)
    }
    return true
  }

  /** The file Flycast saves for this mapping (`InputMapping::save`), in the order it writes it. */
  toFile(name: string): string {
    const lines = ['[analog]']
    const axisCodes = [...this.axes.entries()]
      .filter((entry): entry is [string, string] => entry[1] !== null)
      .map(([code, key]) => ({
        number: Number.parseInt(code, 10),
        positive: code.endsWith('+'),
        key
      }))
      .sort((a, b) => a.number - b.number || Number(a.positive) - Number(b.positive))
    axisCodes.forEach(({ number, positive, key }, index) => {
      lines.push(`bind${index} = ${number}${positive ? '+' : '-'}:${key}`)
    })
    lines.push('', '[digital]')
    ;[...this.buttons.entries()]
      .sort((a, b) => a[0] - b[0])
      .forEach(([code, key], index) => lines.push(`bind${index} = ${code}:${key}`))
    const triggers = [...this.triggers.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([axis, reversed]) => `${axis}${reversed ? '~' : ''}`)
      .join(',')
    lines.push(
      '',
      '[emulator]',
      'dead_zone = 10',
      `mapping_name = ${name}`,
      'rumble_power = 100',
      'saturation = 100',
      `triggers = ${triggers}`,
      'version = 4',
      ''
    )
    return lines.join('\n')
  }
}

/**
 * The Dreamcast layout Flycast builds for a pad from its SDL mapping when it
 * has no mapping file for it, as the file Flycast would save it in.
 */
export function flycastDefaultMapping(mapping: SdlControllerMapping): string {
  const built = new DefaultMapping()
  built.mapButton(mapping, 'a', 'btn_a')
  built.mapButton(mapping, 'b', 'btn_b')
  built.mapButton(mapping, 'x', 'btn_x')
  built.mapButton(mapping, 'y', 'btn_y')
  // A shoulder is the trigger itself where the pad has no trigger, and a
  // face button where it has one.
  const shoulders: [string, string, string, string][] = [
    ['lefttrigger', 'btn_trigger_left', 'leftshoulder', 'btn_z'],
    ['righttrigger', 'btn_trigger_right', 'rightshoulder', 'btn_c']
  ]
  for (const [trigger, triggerKey, shoulder, shoulderKey] of shoulders) {
    if (built.mapAxis(mapping, trigger, triggerKey, true))
      built.mapButton(mapping, shoulder, shoulderKey)
    else built.mapButton(mapping, shoulder, triggerKey)
  }
  built.mapButton(mapping, 'start', 'btn_start')
  built.mapButton(mapping, 'dpup', 'btn_dpad1_up')
  built.mapButton(mapping, 'dpdown', 'btn_dpad1_down')
  built.mapButton(mapping, 'dpleft', 'btn_dpad1_left')
  built.mapButton(mapping, 'dpright', 'btn_dpad1_right')
  built.mapButton(mapping, 'guide', 'btn_dpad2_up')
  built.mapButton(mapping, 'back', 'btn_menu')
  built.mapAxis(mapping, 'leftx', 'btn_analog_left', false)
  built.mapAxis(mapping, 'leftx', 'btn_analog_right', true)
  built.mapAxis(mapping, 'lefty', 'btn_analog_up', false)
  built.mapAxis(mapping, 'lefty', 'btn_analog_down', true)
  built.mapAxis(mapping, 'rightx', 'axis2_left', false)
  built.mapAxis(mapping, 'rightx', 'axis2_right', true)
  built.mapAxis(mapping, 'righty', 'axis2_up', false)
  built.mapAxis(mapping, 'righty', 'axis2_down', true)
  return built.toFile(mapping.name)
}

/**
 * The sticks' button numbers, pressed in, from the SDL mapping, or undefined
 * when either is not a plain button there, which leaves the session's menu
 * off the pad (ADR 0019, point 1).
 */
export function sdlSticks(mapping: SdlControllerMapping): FlycastSticks | undefined {
  const button = (field: string): number | null => {
    const value = mapping.fields.get(field)
    return value !== undefined && /^b\d+$/.test(value) ? Number(value.slice(1)) : null
  }
  const l3 = button('leftstick')
  const r3 = button('rightstick')
  return l3 === null || r3 === null || l3 === r3 ? undefined : { l3, r3 }
}

/**
 * The session's file for a pad the player has no mapping file for: Flycast's
 * default from the SDL mapping, with the menu and escape off the pad and the
 * menu on the sticks pressed in when their numbers are known.
 */
export function flycastSessionDefaultMapping(mapping: SdlControllerMapping): string {
  return flycastSessionMapping(flycastDefaultMapping(mapping), sdlSticks(mapping)) as string
}
