import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { LAYOUTS, keyName, press, typed, type Key } from './keyboardkeys.ts'

const char = (c: string): Key => ({ kind: 'char', char: c })

describe('the on-screen keyboard', () => {
  test('a character key types its character, upper-cased under Shift', () => {
    assert.equal(press('ab', char('c'), false), 'abc')
    assert.equal(press('ab', char('c'), true), 'abC')
    // A character with no case is the same either way.
    assert.equal(press('', char('.'), true), '.')
  })

  test('the scheme key types the whole scheme, and Space a space', () => {
    assert.equal(press('', { kind: 'insert', text: 'https://' }, true), 'https://')
    assert.equal(press('a', { kind: 'space' }, false), 'a ')
  })

  test('Delete takes off the last character, a whole one, and nothing from nothing', () => {
    assert.equal(press('abc', { kind: 'delete' }, false), 'ab')
    assert.equal(press('a😀', { kind: 'delete' }, false), 'a')
    assert.equal(press('', { kind: 'delete' }, false), '')
  })

  test('Shift and Done change nothing in the text', () => {
    assert.equal(press('abc', { kind: 'shift' }, false), 'abc')
    assert.equal(press('abc', { kind: 'done' }, false), 'abc')
    assert.equal(typed({ kind: 'done' }, true), '')
  })

  test('every layout ends on Delete and Done, and has no key twice', () => {
    for (const [name, rows] of Object.entries(LAYOUTS)) {
      const names = rows.flat().map(keyName)
      assert.equal(new Set(names).size, names.length, `${name} has a key twice`)
      assert.ok(names.includes('delete'), `${name} has no Delete`)
      assert.equal(names.at(-1), 'done', `${name} does not end on Done`)
    }
  })

  test('an address can be typed on the url layout, and a number on the keypad', () => {
    const can = (layout: keyof typeof LAYOUTS, text: string): boolean => {
      const keys = LAYOUTS[layout].flat()
      return [...text].every((c) =>
        keys.some((key) => typed(key, false) === c || typed(key, true) === c)
      )
    }
    assert.ok(can('url', 'https://romm.example.org:8080/a_b-c?x=1&y=%20~'))
    assert.ok(can('text', "Owner's Picks, 2-player @home!"))
    assert.ok(can('number', '192.168.0.10'))
    assert.ok(can('text', '/home/deck/.var/app/My_Folder (2)'))
    assert.ok(can('text', 'P@ss#w0rd$%^&*()+=;:"~\\'))
  })
})
