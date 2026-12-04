import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { GUIDE, renderGuide, xmltvTime } from './lib.mjs'

const NOW = new Date('2026-12-04T20:30:00.000Z')

test('XMLTV times are written in UTC to the second', () => {
  assert.equal(xmltvTime(NOW), '20261204203000 +0000')
})

test('the guide fixture is rendered with every programme timed around now', () => {
  const template = readFileSync('src/main/jellyfin/fixtures/guide.xml', 'utf8')
  const rendered = renderGuide(template, NOW)
  assert.doesNotMatch(rendered, /\{\{/)
  const programmes = [
    ...rendered.matchAll(
      /<programme channel="([^"]+)" start="([^"]+)" stop="([^"]+)">\s*<title>([^<]+)</g
    )
  ].map(([, channel, start, stop, title]) => ({ channel, start, stop, title }))
  assert.deepEqual(
    programmes,
    GUIDE.map((p) => ({
      channel: p.channel,
      start: xmltvTime(new Date(NOW.getTime() + p.from * 60_000)),
      stop: xmltvTime(new Date(NOW.getTime() + p.to * 60_000)),
      title: p.title
    }))
  )
})

test('every channel has a programme on now and one after it', () => {
  for (const channel of new Set(GUIDE.map((p) => p.channel))) {
    const list = GUIDE.filter((p) => p.channel === channel)
    assert.ok(list[0].from <= 0 && list[0].to > 0, `${channel} has one on now`)
    assert.ok(list[1].from >= list[0].to - 1, `${channel} has one next`)
  }
})

test('a programme the guide names but GUIDE lacks is refused', () => {
  assert.throws(() => renderGuide('{{start:99}}', NOW), /programme 99/)
})
