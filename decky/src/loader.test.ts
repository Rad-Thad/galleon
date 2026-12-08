import assert from 'node:assert/strict'
import { test } from 'node:test'
import { API_VERSIONS, connectLoader, LOADER_INIT, type LoaderApi } from './loader.ts'

const api: LoaderApi = { call: async () => null }

test('no loader on the page: null, not a throw', () => {
  assert.equal(connectLoader({}, 'Galleon'), null)
  assert.equal(connectLoader({ [LOADER_INIT]: {} }, 'Galleon'), null)
  assert.equal(connectLoader({ [LOADER_INIT]: null }, 'Galleon'), null)
})

test('connects as the plugin, asking for the newest interface first', () => {
  const asked: [number, string][] = []
  const host = {
    [LOADER_INIT]: {
      connect(version: number, name: string) {
        asked.push([version, name])
        return api
      }
    }
  }
  assert.equal(connectLoader(host, 'Galleon'), api)
  assert.deepEqual(asked, [[API_VERSIONS[0], 'Galleon']])
})

test('a loader that refuses the newest is asked for the next', () => {
  const asked: number[] = []
  const host = {
    [LOADER_INIT]: {
      connect(version: number) {
        asked.push(version)
        if (version !== 1) throw new Error('unsupported')
        return api
      }
    }
  }
  assert.equal(connectLoader(host, 'Galleon'), api)
  assert.deepEqual(asked, [...API_VERSIONS])
})

test('a loader that refuses every version, or answers without call, gives null', () => {
  const refusing = {
    [LOADER_INIT]: {
      connect() {
        throw new Error('unsupported')
      }
    }
  }
  assert.equal(connectLoader(refusing, 'Galleon'), null)
  assert.equal(connectLoader({ [LOADER_INIT]: { connect: () => ({}) } }, 'Galleon'), null)
  assert.equal(connectLoader({ [LOADER_INIT]: { connect: () => undefined } }, 'Galleon'), null)
})
