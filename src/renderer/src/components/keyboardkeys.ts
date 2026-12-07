/**
 * What the on-screen keyboard offers and what each key does to the text, kept
 * apart from the drawing so the rules can be tested without a page.
 *
 * Three layouts, by what the box takes: `url` (a server address) puts the
 * characters an address is made of on the keys and the scheme on one key,
 * `number` is a keypad, and `text` is everything else.
 */

export type KeyboardLayout = 'text' | 'url' | 'number'

/**
 * A key: a character typed as it is (upper-cased under Shift where it has a
 * case), a run of characters typed whole, or one of the keys that do
 * something else.
 */
export type Key =
  | { kind: 'char'; char: string }
  | { kind: 'insert'; text: string }
  | { kind: 'shift' }
  | { kind: 'space' }
  | { kind: 'delete' }
  | { kind: 'done' }

const chars = (row: string): Key[] => [...row].map((char) => ({ kind: 'char', char }))

const DIGITS = '1234567890'

/**
 * The rows of each layout, top to bottom.
 *
 * Every layout ends on Delete and Done, so the way out is in the same place
 * whatever the box is; B and Start do the same from anywhere on the keys.
 */
export const LAYOUTS: Record<KeyboardLayout, Key[][]> = {
  text: [
    chars(DIGITS),
    chars('qwertyuiop'),
    chars("asdfghjkl'"),
    chars('zxcvbnm,.-'),
    // The symbols a password or a folder is likely to hold, so neither is a
    // box the pad cannot fill.
    chars('@#$%&*()+='),
    chars('/_!?:;"~^\\'),
    [{ kind: 'shift' }, { kind: 'space' }, { kind: 'delete' }, { kind: 'done' }]
  ],
  url: [
    chars(DIGITS),
    chars('qwertyuiop'),
    chars('asdfghjkl:'),
    chars('zxcvbnm./-'),
    [
      { kind: 'shift' },
      { kind: 'insert', text: 'https://' },
      { kind: 'insert', text: 'http://' },
      ...chars('_~?=&%'),
      { kind: 'delete' },
      { kind: 'done' }
    ]
  ],
  number: [
    chars('123'),
    chars('456'),
    chars('789'),
    [...chars('.0'), { kind: 'delete' }],
    [{ kind: 'done' }]
  ]
}

/** What a key types, under Shift or not; nothing for the keys that type nothing. */
export function typed(key: Key, shift: boolean): string {
  if (key.kind === 'char') return shift ? key.char.toUpperCase() : key.char
  if (key.kind === 'insert') return key.text
  if (key.kind === 'space') return ' '
  return ''
}

/** The text after one press of a key that edits it; the rest leave it as it is. */
export function press(value: string, key: Key, shift: boolean): string {
  // By code point, so a character outside the basic plane goes whole.
  if (key.kind === 'delete') return [...value].slice(0, -1).join('')
  return value + typed(key, shift)
}

/** A stable name for a key, for the page and for `npm run test:app`. */
export function keyName(key: Key): string {
  if (key.kind === 'char') return `char:${key.char}`
  if (key.kind === 'insert') return `insert:${key.text}`
  return key.kind
}
