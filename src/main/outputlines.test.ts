import assert from 'node:assert/strict'
import { test } from 'node:test'
import { OUTPUT_LINE_MAX, outputLines } from './outputlines.ts'

function read(chunks: readonly Buffer[]): string[] {
  const lines: string[] = []
  const stream = outputLines((line) => lines.push(line))
  for (const chunk of chunks) stream.write(chunk)
  stream.end()
  return lines
}

test('lines split across chunks, and characters split across them, arrive whole', () => {
  const text = Buffer.from("first\r\nPad 'Ünï'\nlast", 'utf8')
  const cut = text.indexOf(Buffer.from('Ü', 'utf8')) + 1
  assert.deepEqual(read([text.subarray(0, 3), text.subarray(3, cut), text.subarray(cut)]), [
    'first',
    "Pad 'Ünï'",
    'last'
  ])
})

test('a stream ending on a newline hands over no empty last line', () => {
  assert.deepEqual(read([Buffer.from('one\ntwo\n')]), ['one', 'two'])
  assert.deepEqual(read([]), [])
})

test('a line longer than the limit is dropped whole, and the next one still arrives', () => {
  const long = 'x'.repeat(OUTPUT_LINE_MAX + 1)
  assert.deepEqual(read([Buffer.from(long), Buffer.from(long), Buffer.from('tail\nnext\n')]), [
    'next'
  ])
  assert.deepEqual(read([Buffer.from(long)]), [])
})
