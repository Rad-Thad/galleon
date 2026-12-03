import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { ARMADA_ROOT_VARIABLE, armadaRoot } from './armadaroot.ts'

describe('armadaRoot', () => {
  test('a self-test reads the host from the fixture root', () => {
    assert.equal(armadaRoot({ [ARMADA_ROOT_VARIABLE]: '/tmp/armada' }, true), '/tmp/armada')
  })

  test('outside a self-test the fixture root is ignored', () => {
    assert.equal(armadaRoot({ [ARMADA_ROOT_VARIABLE]: '/tmp/armada' }, false), null)
  })

  test('unset or blank, the host is read as it is', () => {
    assert.equal(armadaRoot({}, true), null)
    assert.equal(armadaRoot({ [ARMADA_ROOT_VARIABLE]: '  ' }, true), null)
  })
})
