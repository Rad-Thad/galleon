import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { bootId, savesUploadState } from './savesuploaded.ts'

describe('savesUploadState', () => {
  const settled = { romId: 1, since: 10, settled: true }
  const outstanding = { romId: 2, since: 20, settled: false }

  test('all uploaded when nothing is queued and every game played this boot is settled', () => {
    assert.equal(
      savesUploadState({ syncSavesUp: true, unsent: [], played: [settled] }),
      'all-uploaded'
    )
  })

  test('all uploaded when nothing was played this boot and nothing is queued', () => {
    assert.equal(savesUploadState({ syncSavesUp: true, unsent: [], played: [] }), 'all-uploaded')
  })

  test('waiting while a game played this boot still has files to send', () => {
    assert.equal(
      savesUploadState({ syncSavesUp: true, unsent: [], played: [settled, outstanding] }),
      'waiting'
    )
  })

  test('waiting while the queue holds a game, whenever it was played', () => {
    assert.equal(
      savesUploadState({ syncSavesUp: true, unsent: [{ romId: 3, since: 5 }], played: [settled] }),
      'waiting'
    )
  })

  test('off when sending saves up is switched off, whatever else is true', () => {
    assert.equal(savesUploadState({ syncSavesUp: false, unsent: [], played: [] }), 'off')
    assert.equal(
      savesUploadState({ syncSavesUp: false, unsent: [{ romId: 3, since: 5 }], played: [] }),
      'off'
    )
  })
})

describe('bootId', () => {
  test('is the kernel’s boot id where there is one', () => {
    const id = bootId((path) => {
      assert.equal(path, '/proc/sys/kernel/random/boot_id')
      return 'b3c1d2e4-0000-4000-8000-000000000001\n'
    })
    assert.equal(id, 'b3c1d2e4-0000-4000-8000-000000000001')
  })

  test('falls back to when the machine started, the same on two asks', () => {
    const unreadable = (): string => {
      throw new Error('ENOENT')
    }
    const first = bootId(unreadable)
    assert.match(first, /^started-\d+$/)
    assert.equal(bootId(unreadable), first)
    assert.equal(
      bootId(() => '  \n'),
      first,
      'an empty file is no boot id either'
    )
  })
})
