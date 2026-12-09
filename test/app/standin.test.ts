import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, openSync, rmSync, writeSync, closeSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { standInEmulator } from './driver.ts'

/**
 * The stand-in emulator's account of the save it found at start (#732).
 *
 * The save tests judge the pull before a launch by what the stand-in found,
 * so that account has to be whole whenever it can be read: a part-written one
 * reads as an empty save, the same answer a pull that never happened gives.
 */

const dirs: string[] = []
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

test('what the stand-in found is read whole, even while the copy is still being made', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-stand-in-'))
  dirs.push(dir)
  // A save slow to read: a pipe, which the copy waits on until it is written,
  // as a loaded machine may stall a copy between making the file and filling it.
  const save = join(dir, 'cavestory.srm')
  execFileSync('mkfifo', [save])
  const standIn = standInEmulator()
  const child = spawn(standIn.path, [], {
    stdio: 'ignore',
    env: { ...process.env, ROMMIX_STAND_IN_SAVE: save, ROMMIX_STAND_IN_SAVE_CONTENT: 'later' }
  })
  try {
    // Opened for writing, so the copy gets past opening it and waits to read.
    const writer = openSync(save, 'w')
    const found = standIn.found(save)
    // Long enough for the copy to have made whatever it makes before reading.
    await new Promise((resolve) => setTimeout(resolve, 500))
    writeSync(writer, 'the save from another device')
    closeSync(writer)
    assert.equal(await found, 'the save from another device')
  } finally {
    child.kill('SIGKILL')
    if (existsSync(`${save}.found`)) rmSync(`${save}.found`)
  }
})
