import { test } from 'node:test'
import assert from 'node:assert/strict'
import { jellyfinStream } from './stream.ts'

const INFO = { client: 'Galleon', device: 'Deck', deviceId: 'dev-1', version: '1.0.0' }
const SESSION = { server: 'http://127.0.0.1:8096', token: 'secret-token' }

test('the stream is the item’s own file, with the token in a header and never in the URL', () => {
  const stream = jellyfinStream(SESSION, INFO, 'abc123')
  assert.equal(stream.url, 'http://127.0.0.1:8096/Videos/abc123/stream?static=true')
  assert.ok(!stream.url.includes('secret-token'))
  assert.equal(stream.headers.length, 1)
  assert.match(stream.headers[0], /^Authorization: MediaBrowser /)
  assert.ok(stream.headers[0].includes('Token="secret-token"'))
})

test('an item id cannot reach outside the item’s path', () => {
  const stream = jellyfinStream(SESSION, INFO, '../Users/x?api_key=y')
  assert.equal(
    stream.url,
    'http://127.0.0.1:8096/Videos/..%2FUsers%2Fx%3Fapi_key%3Dy/stream?static=true'
  )
})
