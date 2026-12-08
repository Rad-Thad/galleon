/**
 * Flycast's pad mapping files, and the copy of one a session gives Flycast
 * (ADR 0019): the same layout, with its menu off Select and its own way out
 * left off the pad, so Galleon's exit is never pressed on the way to either.
 *
 * Read as specification from Flycast v2.7: `core/input/mapping.cpp` (the
 * file's sections and binds, `InputMapping::load` and `save`),
 * `core/input/gamepad_device.cpp` (`make_mapping_filename`),
 * `core/sdl/sdl_gamepad.cpp` (the log line naming the pad) and
 * `core/cfg/ini.cpp` (how the file is read).
 */

/** The binds a session leaves out: the menu, which it moves, and Flycast's own exit. */
const SESSION_DROPPED_KEYS: readonly string[] = ['btn_menu', 'btn_escape']

/**
 * The oldest file layout with a `[digital]` list of binds. Older files keep
 * one key per button instead (`loadv1`), and a session builds its file from
 * Steam's controller mapping for those pads (ADR 0019, point 4).
 */
const FIRST_BIND_LIST_VERSION = 3

/** The first layout that reads a `[combo]` list, which the menu's new place needs. */
const FIRST_COMBO_VERSION = 4

/** The characters Flycast turns into `-` in a mapping file's name. */
const FILE_NAME_REPLACED = /[/\\:?*|"<>]/g

/**
 * The file Flycast looks for a Dreamcast pad's mapping in, after its
 * per-instance and per-game ones: `SDL_` and the name SDL gives the pad.
 */
export function flycastMappingFileName(padName: string): string {
  return `SDL_${padName.replace(FILE_NAME_REPLACED, '-')}.cfg`
}

/**
 * The names of the pads Flycast opened, from its log, in the order it
 * opened them and each once. Flycast names each mapping file after the pad
 * (`flycastMappingFileName`).
 */
export function flycastPadNamesFromLog(log: string): string[] {
  const names: string[] = []
  for (const match of log.matchAll(/SDL: Opened joystick \d+ on port -?\d+: '(.*)' unique_id=/g)) {
    if (!names.includes(match[1])) names.push(match[1])
  }
  return names
}

/**
 * Whether a line of Flycast's log says it gave a pad its built-in default
 * because it found no mapping file for it (`SDLGamepad::resetMappingToDefault`).
 */
export function flycastPadDefaultedInLog(line: string): boolean {
  return line.includes('Resetting SDL gamepad to default')
}

/**
 * The pad a mapping file was saved for (`[emulator] mapping_name`), or null
 * when it names none.
 */
export function flycastMappingName(text: string): string | null {
  const name = parseIni(text).get('emulator')?.get('mapping_name')
  return name === undefined || name === '' ? null : name
}

/** A mapping file as Flycast's ini reader keeps it: sections of keys, the last value winning. */
type IniSections = Map<string, Map<string, string>>

function parseIni(text: string): IniSections {
  const sections: IniSections = new Map([['', new Map()]])
  let current = sections.get('') as Map<string, string>
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '')
    const trimmed = line.trimStart()
    if (trimmed === '' || trimmed.startsWith(';')) continue
    if (trimmed.startsWith('[')) {
      const end = trimmed.indexOf(']')
      if (end === -1) continue
      const name = trimmed.slice(1, end)
      current = sections.get(name) ?? new Map()
      sections.set(name, current)
      continue
    }
    const equals = trimmed.indexOf('=')
    if (equals === -1) continue
    const key = trimmed.slice(0, equals).trim()
    if (key === '') continue
    // One space after `=` is for reading, not part of the value.
    let value = trimmed.slice(equals + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (value.startsWith('"')) {
      const end = value.lastIndexOf('"')
      if (end > 0) value = value.slice(1, end)
    }
    current.set(key, value)
  }
  return sections
}

function writeIni(sections: IniSections): string {
  const out: string[] = []
  for (const [name, entries] of sections) {
    if (entries.size === 0) continue
    if (name !== '') out.push(`[${name}]`)
    for (const [key, value] of entries) out.push(`${key} = ${value}`)
    out.push('')
  }
  return out.join('\n')
}

/** One of Flycast's inputs in a bind: a button's number, or an axis's with its direction. */
const INPUT = /^\d+[+-]?$/

/**
 * Whether Flycast reads `bind` as a bind of the section `name`, the inputs
 * before the first `:` and a key after it (`InputMapping::load`).
 */
function validBind(name: string, bind: string): boolean {
  const [inputs, key] = bind.split(':')
  if (key === undefined || key === '' || inputs === '') return false
  return name === 'digital' || inputs.split(',').every((input) => INPUT.test(input))
}

/**
 * A section's `bind0`, `bind1`... in order. Flycast stops reading at the
 * first missing or malformed one, so any after it are never read and are
 * not kept, and a bind added at the end is always read.
 */
function readBinds(sections: IniSections, name: string): string[] {
  const section = sections.get(name)
  const binds: string[] = []
  for (let index = 0; ; index++) {
    const bind = section?.get(`bind${index}`)
    if (bind === undefined || bind === '' || !validBind(name, bind)) return binds
    binds.push(bind)
  }
}

function writeBinds(sections: IniSections, name: string, binds: readonly string[]): void {
  const section = sections.get(name) ?? new Map<string, string>()
  for (const key of section.keys()) if (/^bind\d+$/.test(key)) section.delete(key)
  binds.forEach((bind, index) => section.set(`bind${index}`, bind))
  sections.set(name, section)
}

/**
 * A bind's key, and its port: a key ending in 1 to 3 is that port's, else
 * port 0's (`InputMapping::load`).
 */
function bindKey(key: string): { key: string; port: number } {
  const last = key.at(-1) ?? ''
  return last >= '1' && last <= '3'
    ? { key: key.slice(0, -1), port: Number(last) }
    : { key, port: 0 }
}

/** The sticks' button numbers on the pad, pressed in: L3 and R3. */
export interface FlycastSticks {
  l3: number
  r3: number
}

/**
 * The session's copy of a Flycast mapping file, or null for a file in a
 * layout older than the bind lists, which the session does not rewrite.
 *
 * Every bind to the menu or to Flycast's escape is left out, on every port,
 * digital, analog and combo alike. With `sticks`, the menu goes on both sticks
 * pressed in, as a combo held in any order, for the pad in port 0, which
 * replaces any combo of the player's on exactly those two buttons: Flycast
 * keeps one bind per set of buttons (`InputMapping::set_button`). The
 * player's binds on either stick alone are kept, since a combo replaces only
 * a set of the same size. Everything else in the file is kept as it is.
 */
export function flycastSessionMapping(text: string, sticks?: FlycastSticks): string | null {
  const sections = parseIni(text)
  const emulator = sections.get('emulator') ?? new Map<string, string>()
  const version = Number.parseInt(emulator.get('version') ?? '1', 10)
  if (!(version >= FIRST_BIND_LIST_VERSION)) return null

  const kept = (bind: string): boolean => {
    const key = bind.split(':')[1] ?? ''
    return !SESSION_DROPPED_KEYS.includes(bindKey(key).key)
  }
  // An axis can be bound to the menu or the escape too, as a trigger is.
  for (const name of ['digital', 'analog']) {
    writeBinds(sections, name, readBinds(sections, name).filter(kept))
  }

  if (version >= FIRST_COMBO_VERSION || sticks !== undefined) {
    let combos = readBinds(sections, 'combo').filter(kept)
    if (sticks !== undefined) {
      const menuButtons = [String(sticks.l3), String(sticks.r3)].sort()
      combos = combos.filter((bind) => {
        const [codes, key] = bind.split(':')
        if (bindKey(key ?? '').port !== 0) return true
        return codes.split(',').sort().join(',') !== menuButtons.join(',')
      })
      combos.push(`${sticks.l3},${sticks.r3}:btn_menu:0`)
    }
    writeBinds(sections, 'combo', combos)
  }
  if (sticks !== undefined && version < FIRST_COMBO_VERSION) {
    emulator.set('version', String(FIRST_COMBO_VERSION))
    sections.set('emulator', emulator)
  }
  return writeIni(sections)
}
