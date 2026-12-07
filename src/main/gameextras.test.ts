import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { GameExtras } from '@config/emulators'
import { extrasAmong, placeExtras, removeExtras } from './gameextras.ts'

const RULE: GameExtras = {
  extensions: ['.edat'],
  dir: { base: 'config', path: 'emu/PSP/GAME' },
  folder: 'psp-title-id'
}

/** A UMD-shaped disc whose PARAM.SFO says ULUS10041 (test/fixtures/psp-disc). */
const UMD = gunzipSync(
  readFileSync(join(import.meta.dirname, '../../test/fixtures/psp-disc/umd.iso.gz'))
)

interface Game {
  base: string
  gameDir: string
  root: string
  launchPath: string
  files: string[]
}

async function game(extra: Record<string, string> = {}, disc: Uint8Array = UMD): Promise<Game> {
  const base = await mkdtemp(join(tmpdir(), 'gameextras-'))
  const gameDir = join(base, 'library', 'psp', 'Test Game')
  const files: Record<string, string | Uint8Array> = {
    'Test Game.iso': disc,
    'DLC1.EDAT': 'first dlc',
    'extras/dlc2.edat': 'second dlc',
    'readme.txt': 'not an extra',
    ...extra
  }
  for (const [name, content] of Object.entries(files)) {
    await mkdir(join(gameDir, name, '..'), { recursive: true })
    await writeFile(join(gameDir, name), content)
  }
  return {
    base,
    gameDir,
    root: join(base, 'config', 'emu', 'PSP', 'GAME'),
    launchPath: join(gameDir, 'Test Game.iso'),
    files: Object.keys(files).sort()
  }
}

test('extras are picked by extension, whatever its case', () => {
  assert.deepEqual(extrasAmong(['a.iso', 'b.EDAT', 'c/d.edat', 'e.edat.txt'], RULE), [
    'b.EDAT',
    'c/d.edat'
  ])
})

test('only the extras go under the title id, copied whole, and the game keeps its own', async () => {
  const g = await game()
  try {
    const result = await placeExtras({ ...g, rule: RULE })
    assert.equal(result.ok, true)
    if (!result.ok) return
    const folder = join(g.root, 'ULUS10041')
    assert.equal(result.folder, folder)
    assert.deepEqual(result.placed.sort(), [join(folder, 'DLC1.EDAT'), join(folder, 'dlc2.edat')])
    assert.deepEqual(result.present, [])
    assert.deepEqual((await readdir(folder)).sort(), ['DLC1.EDAT', 'dlc2.edat'])
    assert.equal(await readFile(join(folder, 'DLC1.EDAT'), 'utf8'), 'first dlc')
    assert.equal(await readFile(join(folder, 'dlc2.edat'), 'utf8'), 'second dlc')
    // The download is untouched.
    assert.equal(await readFile(join(g.gameDir, 'DLC1.EDAT'), 'utf8'), 'first dlc')
  } finally {
    await rm(g.base, { recursive: true, force: true })
  }
})

test('placing again writes nothing and reports the extras present', async () => {
  const g = await game()
  try {
    await placeExtras({ ...g, rule: RULE })
    const again = await placeExtras({ ...g, rule: RULE })
    assert.equal(again.ok, true)
    if (!again.ok) return
    assert.deepEqual(again.placed, [])
    assert.equal(again.present.length, 2)
  } finally {
    await rm(g.base, { recursive: true, force: true })
  }
})

test("the player's own file of the same name is never replaced, and outlives the game", async () => {
  const g = await game()
  try {
    const folder = join(g.root, 'ULUS10041')
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'DLC1.EDAT'), 'bought on a PSP')
    const result = await placeExtras({ ...g, rule: RULE })
    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.deepEqual(result.placed, [join(folder, 'dlc2.edat')])
    assert.deepEqual(result.present, [join(folder, 'DLC1.EDAT')])
    assert.equal(await readFile(join(folder, 'DLC1.EDAT'), 'utf8'), 'bought on a PSP')

    await removeExtras(result.placed)
    assert.deepEqual(await readdir(folder), ['DLC1.EDAT'])
    assert.equal(await readFile(join(folder, 'DLC1.EDAT'), 'utf8'), 'bought on a PSP')
  } finally {
    await rm(g.base, { recursive: true, force: true })
  }
})

test('removal takes what was placed and the folder it leaves empty, and nothing above it', async () => {
  const g = await game()
  try {
    const result = await placeExtras({ ...g, rule: RULE })
    assert.ok(result.ok)
    await writeFile(join(g.root, 'another-game.txt'), 'kept')
    await removeExtras(result.placed)
    assert.deepEqual(await readdir(g.root), ['another-game.txt'])
    // Removing again is not an error: the game may be uninstalled after the
    // player cleared the folder by hand.
    await removeExtras(result.placed)
  } finally {
    await rm(g.base, { recursive: true, force: true })
  }
})

test('a game with no extras makes no folder', async () => {
  const g = await game()
  try {
    const files = g.files.filter((file) => !/\.edat$/i.test(file))
    assert.deepEqual(await placeExtras({ ...g, files, rule: RULE }), {
      ok: false,
      reason: 'no-extras'
    })
    await assert.rejects(readdir(g.root))
  } finally {
    await rm(g.base, { recursive: true, force: true })
  }
})

test('a disc whose title id cannot be read places nothing, and says why', async () => {
  // A compressed image: not ISO 9660, so no PARAM.SFO can be read from it.
  const cso = new Uint8Array(40 * 1024)
  cso.set(new TextEncoder().encode('CISO'))
  const g = await game({}, cso)
  try {
    assert.deepEqual(await placeExtras({ ...g, rule: RULE }), {
      ok: false,
      reason: 'title-id-not-iso'
    })
    await assert.rejects(readdir(g.root))
  } finally {
    await rm(g.base, { recursive: true, force: true })
  }
})

test('an extra whose recorded name leaves the game folder is not copied', async () => {
  const g = await game()
  try {
    await writeFile(join(g.base, 'outside.edat'), 'not the game’s')
    const result = await placeExtras({
      ...g,
      files: [...g.files, '../../../outside.edat'],
      rule: RULE
    })
    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.deepEqual((await readdir(join(g.root, 'ULUS10041'))).sort(), ['DLC1.EDAT', 'dlc2.edat'])
  } finally {
    await rm(g.base, { recursive: true, force: true })
  }
})
