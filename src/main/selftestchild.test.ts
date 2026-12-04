import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { CHILD_FILE, parseChildRequest, readChildRequest } from './selftestchild.ts'

const homes: string[] = []
after(() => {
  for (const home of homes) rmSync(home, { recursive: true, force: true })
})

/** A home holding a child request, and a token file beside it. */
function childHome(request: unknown, token: string | null = 'fake-token'): string {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-child-'))
  homes.push(dir)
  if (token !== null) writeFileSync(join(dir, 'token'), `${token}\n`)
  writeFileSync(
    join(dir, CHILD_FILE),
    typeof request === 'string' ? request : JSON.stringify(request)
  )
  return dir
}

const valid = (dir: string): unknown => ({
  schema: 1,
  fakeRomm: { baseUrl: 'http://127.0.0.1:8099', tokenFile: join(dir, 'token') }
})

describe('the self-test child request', () => {
  test('is read with its token, and left in place for the restart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'galleon-child-'))
    homes.push(dir)
    writeFileSync(join(dir, 'token'), 'fake-token\n')
    writeFileSync(join(dir, CHILD_FILE), JSON.stringify(valid(dir)))
    const first = readChildRequest(dir)
    assert.deepEqual(first, {
      kind: 'child',
      request: {
        schema: 1,
        fakeRomm: { baseUrl: 'http://127.0.0.1:8099', tokenFile: join(dir, 'token') }
      },
      token: 'fake-token'
    })
    assert.deepEqual(readChildRequest(dir), first, 'a restart should find the same request')
  })

  test('is not there in an ordinary home, nor without one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'galleon-child-'))
    homes.push(dir)
    assert.equal(readChildRequest(dir), null)
    assert.equal(readChildRequest(undefined), null)
  })

  test('is refused unless the fake is on loopback', () => {
    for (const baseUrl of [
      'https://127.0.0.1:8099',
      'http://192.168.1.2:8099',
      'http://localhost:8099',
      'http://127.0.0.1:8099/api',
      'http://127.0.0.1:70000'
    ]) {
      assert.deepEqual(
        parseChildRequest({ schema: 1, fakeRomm: { baseUrl, tokenFile: '/run/token' } }),
        { kind: 'refused', reason: 'child-fake-romm' },
        baseUrl
      )
    }
    assert.deepEqual(
      parseChildRequest({ schema: 1, fakeRomm: { baseUrl: 'http://127.0.0.1:1', tokenFile: 'x' } }),
      { kind: 'refused', reason: 'child-fake-romm' }
    )
  })

  test('keeps only what it reads, whatever else is written beside it', () => {
    assert.deepEqual(
      parseChildRequest({
        schema: 1,
        extra: 'x',
        fakeRomm: { baseUrl: 'http://127.0.0.1:1', tokenFile: '/t', server: 'elsewhere' }
      }),
      {
        kind: 'request',
        request: { schema: 1, fakeRomm: { baseUrl: 'http://127.0.0.1:1', tokenFile: '/t' } }
      }
    )
  })

  test('is refused when unreadable, of another schema, or without a token', () => {
    assert.deepEqual(readChildRequest(childHome('{')), {
      kind: 'refused',
      reason: 'child-unreadable'
    })
    assert.deepEqual(readChildRequest(childHome({ schema: 2 })), {
      kind: 'refused',
      reason: 'child-schema'
    })
    const noFile = mkdtempSync(join(tmpdir(), 'galleon-child-'))
    homes.push(noFile)
    writeFileSync(join(noFile, CHILD_FILE), JSON.stringify(valid(noFile)))
    assert.deepEqual(readChildRequest(noFile), {
      kind: 'refused',
      reason: 'child-token-unreadable'
    })
    const blank = mkdtempSync(join(tmpdir(), 'galleon-child-'))
    homes.push(blank)
    writeFileSync(join(blank, 'token'), '  \n')
    writeFileSync(join(blank, CHILD_FILE), JSON.stringify(valid(blank)))
    assert.deepEqual(readChildRequest(blank), { kind: 'refused', reason: 'child-no-token' })
  })
})
