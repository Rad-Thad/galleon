import assert from 'node:assert/strict'
import {
  existsSync,
  rmSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, describe, test } from 'node:test'
import { toolsetVersion, toolsetWithoutLibraries } from './package-appimage.mjs'

/** Temporary directories made by these tests, removed when they finish. */
const made: string[] = []
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  made.push(dir)
  return dir
}

/** A toolset laid out like electron-builder's static-runtime one. */
function toolset(): string {
  const root = temp('galleon-toolset-')
  writeFileSync(join(root, 'mksquashfs'), 'tool')
  writeFileSync(join(root, 'desktop-file-validate'), 'tool')
  mkdirSync(join(root, 'runtimes'))
  writeFileSync(join(root, 'runtimes', 'runtime-x64'), 'runtime')
  for (const arch of ['x64', 'arm64']) {
    mkdirSync(join(root, 'lib', arch), { recursive: true })
    writeFileSync(join(root, 'lib', arch, 'libindicator3.so.7.0.0'), 'gpl')
  }
  return root
}

describe('toolsetWithoutLibraries', () => {
  test('links every tool and runtime, and leaves each lib/<arch> empty', () => {
    const from = toolset()
    const into = join(temp('galleon-mirror-'), 'tools')
    assert.equal(toolsetWithoutLibraries(from, into), into)
    assert.equal(readlinkSync(join(into, 'mksquashfs')), join(from, 'mksquashfs'))
    assert.equal(readFileSync(join(into, 'runtimes', 'runtime-x64'), 'utf8'), 'runtime')
    assert.deepEqual(readdirSync(join(into, 'lib')).sort(), ['arm64', 'x64'])
    assert.deepEqual(readdirSync(join(into, 'lib', 'x64')), [])
    assert.deepEqual(readdirSync(join(into, 'lib', 'arm64')), [])
    assert.ok(
      existsSync(join(from, 'lib', 'x64', 'libindicator3.so.7.0.0')),
      'the download is untouched'
    )
  })

  test('replaces what an earlier run left', () => {
    const from = toolset()
    const into = join(temp('galleon-mirror-'), 'tools')
    mkdirSync(join(into, 'lib', 'x64'), { recursive: true })
    writeFileSync(join(into, 'lib', 'x64', 'libnotify.so.4'), 'stale')
    toolsetWithoutLibraries(from, into)
    assert.deepEqual(readdirSync(join(into, 'lib', 'x64')), [])
  })
})

describe('toolsetVersion', () => {
  test("reads electron-builder.yml's toolset, and null without one", () => {
    const yaml = readFileSync(resolve(import.meta.dirname, '..', 'electron-builder.yml'), 'utf8')
    assert.match(toolsetVersion(yaml) ?? '', /^\d+\.\d+\.\d+$/)
    assert.equal(toolsetVersion('appId: x\n'), null)
  })
})
