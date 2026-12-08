import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launcherDir, writeLaunchFiles } from './launchfiles.ts'

const scratch = (): string => mkdtempSync(join(tmpdir(), 'galleon-launchfiles-'))

test('launch files are written whole into a folder of the emulator own', async () => {
  const dir = launcherDir('retroarch', scratch())
  await writeLaunchFiles(dir, [{ name: 'append.cfg', content: 'a = "1"\n' }])
  await writeLaunchFiles(dir, [{ name: 'append.cfg', content: 'a = "2"\n' }])
  assert.equal(readFileSync(join(dir, 'append.cfg'), 'utf8'), 'a = "2"\n')
  assert.deepEqual(readdirSync(dir), ['append.cfg'])
})

test('a name that is a path or hidden is refused, and nothing is written', async () => {
  const dir = join(scratch(), 'launch')
  for (const name of ['../retroarch.cfg', 'sub/file.cfg', '', '.hidden']) {
    await assert.rejects(
      () => writeLaunchFiles(dir, [{ name, content: 'x' }]),
      /not a plain file name/
    )
  }
  // Refused before the folder is made.
  assert.throws(() => readdirSync(dir))
})

test('no files make no folder', async () => {
  const dir = join(scratch(), 'launch')
  await writeLaunchFiles(dir, [])
  assert.throws(() => readdirSync(dir))
})

test('a file with a folder goes in it, and every folder lasts one launch', async () => {
  const dir = join(scratch(), 'launch')
  await writeLaunchFiles(dir, [
    { name: 'SDL_Pad.cfg', content: 'one', folder: 'mappings' },
    { name: 'SDL_Pad_T1234M.cfg', content: 'saved by the emulator', folder: 'mappings' }
  ])
  assert.equal(readFileSync(join(dir, 'mappings', 'SDL_Pad.cfg'), 'utf8'), 'one')
  await writeLaunchFiles(dir, [{ name: 'SDL_Other.cfg', content: 'two', folder: 'mappings' }])
  assert.deepEqual(readdirSync(join(dir, 'mappings')), ['SDL_Other.cfg'])
  // A launch with no files still leaves nothing an earlier one put in a folder.
  await writeLaunchFiles(dir, [{ name: 'append.cfg', content: 'x' }])
  assert.deepEqual(readdirSync(dir), ['append.cfg'])
  await writeLaunchFiles(dir, [])
  assert.deepEqual(readdirSync(dir), ['append.cfg'])
})

test('a folder that is not a plain name is refused before anything is written', async () => {
  const dir = join(scratch(), 'launch')
  for (const folder of ['..', 'a/b', '', '.hidden']) {
    await assert.rejects(
      () => writeLaunchFiles(dir, [{ name: 'f.cfg', content: 'x', folder }]),
      /not a plain file name/
    )
  }
  assert.throws(() => readdirSync(dir))
})
