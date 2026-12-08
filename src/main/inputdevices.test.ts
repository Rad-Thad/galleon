import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inputIdsByName } from './inputdevices.ts'

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'inputdevices-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

/** One device as Linux lists it: its name and its ids, in hex. */
function device(entry: string, name: string | null, vendor: string, product: string): void {
  mkdirSync(join(root, entry, 'id'), { recursive: true })
  if (name !== null) writeFileSync(join(root, entry, 'name'), `${name}\n`)
  writeFileSync(join(root, entry, 'id', 'vendor'), `${vendor}\n`)
  writeFileSync(join(root, entry, 'id', 'product'), `${product}\n`)
}

test("each device's ids are known by its name", () => {
  device('input5', 'Microsoft X-Box 360 pad 0', '28de', '11ff')
  device('input2', 'AT Translated Set 2 keyboard', '0001', '0001')
  assert.deepEqual(
    inputIdsByName(root),
    new Map([
      ['AT Translated Set 2 keyboard', { vendor: 0x0001, product: 0x0001 }],
      ['Microsoft X-Box 360 pad 0', { vendor: 0x28de, product: 0x11ff }]
    ])
  )
})

test('a name two different devices share is left out, and one repeated by the same device kept', () => {
  device('input1', 'Generic Pad', '045e', '028e')
  device('input3', 'Generic Pad', '28de', '11ff')
  device('input4', 'Twin', '28de', '11ff')
  device('input6', 'Twin', '28de', '11ff')
  assert.deepEqual(inputIdsByName(root), new Map([['Twin', { vendor: 0x28de, product: 0x11ff }]]))
})

test('event nodes, unnamed devices, unreadable ids and a missing folder give nothing', () => {
  device('event7', 'Not a device', '28de', '11ff')
  device('input8', null, '28de', '11ff')
  device('input9', 'Bad ids', 'zz', '11ff')
  assert.deepEqual(inputIdsByName(root), new Map())
  assert.deepEqual(inputIdsByName(join(root, 'absent')), new Map())
})
