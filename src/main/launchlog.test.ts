import assert from 'node:assert/strict'
import { test } from 'node:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { retroarch, type LaunchLog } from '@config/emulators'
import { clearLaunchLog, launchProblems, readLaunchProblems } from './launchlog.ts'

/**
 * What a launch's log tells the player (M7-11), read with RetroArch's own
 * table from fixture logs shaped like its own. RetroArch is named because its
 * descriptor is the one whose log is read.
 */

const FIXTURES = join(import.meta.dirname, '../../test/fixtures/launch-logs')
const RETROARCH = retroarch.launchLog as LaunchLog
const fixture = (name: string): string => readFileSync(join(FIXTURES, name), 'utf8')

test("RetroArch's table finds each fixture's problems, each once, in the order they came", () => {
  assert.deepEqual(launchProblems(fixture('clean.log'), RETROARCH), [])
  assert.deepEqual(launchProblems(fixture('shader-missing.log'), RETROARCH), ['shader-missing'])
  assert.deepEqual(launchProblems(fixture('shader-failed-vulkan.log'), RETROARCH), [
    'shader-failed'
  ])
  assert.deepEqual(launchProblems(fixture('shader-failed-glsl.log'), RETROARCH), [
    'shader-failed',
    'shader-missing'
  ])
})

test('every line RetroArch logs for a shader it cannot use is in its table', () => {
  for (const [line, problem] of [
    ['[ERROR] [Shaders]: Couldn\'t parse shader source "a.glsl".', 'shader-missing'],
    ['[ERROR] [Shaders]: Could not read the #reference preset: "b.slangp".', 'shader-missing'],
    ['[ERROR] [Vulkan]: Failed to load LUT "c.png".', 'shader-missing'],
    ['[ERROR] [GL]: Failed to load LUTs.', 'shader-missing'],
    ['[ERROR] [slang]: Failed to reflect SPIR-V.', 'shader-failed'],
    ['[ERROR] Failed to compile vertex shader #0', 'shader-failed'],
    ['[ERROR] Failed to load GLSL shader: d.glsl.', 'shader-failed'],
    ['[ERROR] [GL]: Failed to parse GLSL shader.', 'shader-failed'],
    [
      '[ERROR] [GL]: GLES context is used, but shader is not modern. Cannot use it.',
      'shader-failed'
    ],
    ['[ERROR] [GL]: GL core context is used, but shader is not core compatible.', 'shader-failed']
  ]) {
    assert.deepEqual(launchProblems(line, RETROARCH), [problem], line)
  }
  // An informational line about shaders is nothing to tell.
  assert.deepEqual(launchProblems('[INFO] [Shaders]: Applying shader preset: "e".', RETROARCH), [])
})

test('the log is read from the launch folder, its end only, and a missing one tells nothing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-launchlog-'))
  try {
    assert.deepEqual(await readLaunchProblems(dir, RETROARCH), [])
    const path = join(dir, RETROARCH.file)
    writeFileSync(path, fixture('shader-missing.log'))
    assert.deepEqual(await readLaunchProblems(dir, RETROARCH), ['shader-missing'])
    // A problem early in a log longer than what is read is past the window.
    writeFileSync(path, fixture('shader-failed-vulkan.log') + 'x'.repeat(200) + '\n')
    assert.deepEqual(await readLaunchProblems(dir, RETROARCH, 100), [])
    assert.deepEqual(await readLaunchProblems(dir, RETROARCH, 10_000), ['shader-failed'])
    // A name that is not a plain file name is never read.
    rmSync(path)
    writeFileSync(join(dir, 'other.log'), fixture('shader-missing.log'))
    assert.deepEqual(await readLaunchProblems(dir, { ...RETROARCH, file: '../other.log' }), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("an earlier launch's log is taken away before the next, and only that file", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-launchlog-'))
  try {
    writeFileSync(join(dir, RETROARCH.file), fixture('shader-missing.log'))
    writeFileSync(join(dir, 'retroarch-append.cfg'), 'kept\n')
    await clearLaunchLog(dir, RETROARCH)
    assert.ok(!existsSync(join(dir, RETROARCH.file)))
    assert.ok(existsSync(join(dir, 'retroarch-append.cfg')))
    // Nothing there is no error, and a name that is not a plain file name is never removed.
    await clearLaunchLog(dir, RETROARCH)
    await clearLaunchLog(dir, { ...RETROARCH, file: '../retroarch-append.cfg' })
    assert.ok(existsSync(join(dir, 'retroarch-append.cfg')))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
