import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { GameExtras } from '@config/emulators'
import type { InstalledRom } from '@shared/types'
import {
  extrasAmong,
  extrasRoot,
  placeExtras,
  placeGameExtras,
  putInPlace,
  removeExtras,
  type ExtrasIndex
} from './gameextras.ts'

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

    await removeExtras(g.root, result.placed)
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
    await removeExtras(g.root, result.placed)
    assert.deepEqual(await readdir(g.root), ['another-game.txt'])
    // Removing again is not an error: the game may be uninstalled after the
    // player cleared the folder by hand.
    await removeExtras(g.root, result.placed)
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

test('a placement that fails part-way leaves nothing it wrote, not even a partial copy', async () => {
  const g = await game()
  try {
    // An extra that cannot be copied, after one that can: a folder by the name.
    await mkdir(join(g.gameDir, 'zz', 'BROKEN.EDAT'), { recursive: true })
    await assert.rejects(placeExtras({ ...g, files: [...g.files, 'zz/BROKEN.EDAT'], rule: RULE }))
    // The folder went with what was in it, so the next placement starts clean
    // and takes nothing of Galleon's for the player's own.
    assert.deepEqual(await readdir(g.root), [])
  } finally {
    await rm(g.base, { recursive: true, force: true })
  }
})

test('a partial copy a crash left behind is cleared, by placing and by removal', async () => {
  const g = await game()
  try {
    const folder = join(g.root, 'ULUS10041')
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, '.DLC1.EDAT.galleon-tmp'), 'half')
    const result = await placeExtras({ ...g, rule: RULE })
    assert.ok(result.ok)
    assert.deepEqual((await readdir(folder)).sort(), ['DLC1.EDAT', 'dlc2.edat'])

    await writeFile(join(folder, '.dlc2.edat.galleon-tmp'), 'half')
    await removeExtras(g.root, result.placed)
    assert.deepEqual(await readdir(g.root), [])
  } finally {
    await rm(g.base, { recursive: true, force: true })
  }
})

test('removal touches nothing outside a game folder under the extras folder', async () => {
  const g = await game()
  try {
    // What a damaged index entry might name: a save beside the extras folder,
    // a file in the extras folder itself, one two folders down.
    const save = join(g.root, '..', 'SAVEDATA', 'ULUS10041', 'DATA.BIN')
    const loose = join(g.root, 'loose.edat')
    const deep = join(g.root, 'ULUS10041', 'sub', 'deep.edat')
    for (const path of [save, loose, deep]) {
      await mkdir(join(path, '..'), { recursive: true })
      await writeFile(path, 'kept')
    }
    await removeExtras(g.root, [save, loose, deep, join(g.root, 'ULUS10041', '..', '..', 'x')])
    for (const path of [save, loose, deep]) assert.equal(await readFile(path, 'utf8'), 'kept')
  } finally {
    await rm(g.base, { recursive: true, force: true })
  }
})

test('on a filesystem with no links a copy is renamed into place, and still never over a file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gameextras-'))
  try {
    const noLinks = async (): Promise<void> => {
      throw Object.assign(new Error('no links here'), { code: 'EPERM' })
    }
    await writeFile(join(dir, 'a.partial'), 'new')
    assert.equal(await putInPlace(join(dir, 'a.partial'), join(dir, 'A.EDAT'), noLinks), true)
    assert.equal(await readFile(join(dir, 'A.EDAT'), 'utf8'), 'new')

    await writeFile(join(dir, 'b.partial'), 'new')
    await writeFile(join(dir, 'B.EDAT'), 'the player’s')
    assert.equal(await putInPlace(join(dir, 'b.partial'), join(dir, 'B.EDAT'), noLinks), false)
    assert.equal(await readFile(join(dir, 'B.EDAT'), 'utf8'), 'the player’s')

    const broken = async (): Promise<void> => {
      throw Object.assign(new Error('the card went'), { code: 'EIO' })
    }
    await assert.rejects(putInPlace(join(dir, 'b.partial'), join(dir, 'C.EDAT'), broken), /card/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the extras folder hangs off the install found, and off nothing else', () => {
  const emulator = { configDir: '/c', dataDir: '/d' }
  assert.equal(extrasRoot(RULE, emulator), '/c/emu/PSP/GAME')
  assert.equal(extrasRoot({ ...RULE, dir: { base: 'data', path: 'x' } }, emulator), '/d/x')
  assert.equal(extrasRoot(RULE, { configDir: null, dataDir: '/d' }), null)
  assert.equal(extrasRoot({ ...RULE, dir: { base: 'home', path: 'x' } }, emulator), null)
})

/** An index holding one installed game, which records every write it is given. */
function index(g: Game): ExtrasIndex & { writes: InstalledRom[] } {
  let current: InstalledRom | undefined = {
    romId: 7,
    name: 'Test Game',
    path: g.gameDir,
    launchPath: g.launchPath,
    coverPath: null,
    files: g.files,
    system: 'psp',
    platformName: 'PlayStation Portable',
    sizeBytes: 0,
    installedAt: '2026-12-07T00:00:00.000Z',
    isDirectory: true,
    emulatorId: 'emu'
  } as InstalledRom
  const writes: InstalledRom[] = []
  return {
    writes,
    getInstalled: (romId) => (romId === 7 ? current : undefined),
    addInstalled: (entry) => {
      writes.push(entry)
      current = entry
    }
  }
}

test('what a launch places is recorded, never the player’s own, and kept across launches', async () => {
  const g = await game()
  try {
    const folder = join(g.root, 'ULUS10041')
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'DLC1.EDAT'), 'the player’s')
    const idx = index(g)
    const result = await placeGameExtras({
      index: idx,
      romId: 7,
      rule: RULE,
      root: g.root,
      launchPath: g.launchPath
    })
    assert.ok(result?.ok)
    // The claim named only the file not yet there.
    assert.deepEqual(idx.writes[0].extras, { root: g.root, placed: [join(folder, 'dlc2.edat')] })
    assert.deepEqual(idx.getInstalled(7)?.extras, {
      root: g.root,
      placed: [join(folder, 'dlc2.edat')]
    })

    // A second launch keeps the record, and adds nothing.
    await placeGameExtras({
      index: idx,
      romId: 7,
      rule: RULE,
      root: g.root,
      launchPath: g.launchPath
    })
    assert.deepEqual(idx.getInstalled(7)?.extras?.placed, [join(folder, 'dlc2.edat')])
  } finally {
    await rm(g.base, { recursive: true, force: true })
  }
})

test('the claim is made while the files are still absent', async () => {
  const g = await game()
  try {
    const idx = index(g)
    const seen: boolean[] = []
    const add = idx.addInstalled
    idx.addInstalled = (entry) => {
      for (const path of entry.extras?.placed ?? []) {
        seen.push(existsSync(path))
      }
      add(entry)
    }
    await placeGameExtras({
      index: idx,
      romId: 7,
      rule: RULE,
      root: g.root,
      launchPath: g.launchPath
    })
    // One write: both named, neither there yet. Narrowing changes nothing,
    // so it writes nothing.
    assert.deepEqual(seen, [false, false])
    assert.equal(idx.writes.length, 1)
  } finally {
    await rm(g.base, { recursive: true, force: true })
  }
})

test('another emulator folder takes the record over once the old extras are gone', async () => {
  const g = await game()
  try {
    const idx = index(g)
    await placeGameExtras({
      index: idx,
      romId: 7,
      rule: RULE,
      root: g.root,
      launchPath: g.launchPath
    })
    const other = join(g.base, 'flatpak', 'emu', 'PSP', 'GAME')
    await placeGameExtras({
      index: idx,
      romId: 7,
      rule: RULE,
      root: other,
      launchPath: g.launchPath
    })
    assert.deepEqual(await readdir(g.root), [])
    assert.equal(idx.getInstalled(7)?.extras?.root, other)
    assert.deepEqual(await readdir(join(other, 'ULUS10041')), ['DLC1.EDAT', 'dlc2.edat'].sort())
  } finally {
    await rm(g.base, { recursive: true, force: true })
  }
})

test('a launch whose placement fails keeps the record it had, and names nothing new', async () => {
  const g = await game()
  try {
    const idx = index(g)
    await mkdir(join(g.gameDir, 'zz', 'BROKEN.EDAT'), { recursive: true })
    const entry = idx.getInstalled(7)
    if (entry) idx.addInstalled({ ...entry, files: [...entry.files, 'zz/BROKEN.EDAT'] })
    await assert.rejects(
      placeGameExtras({ index: idx, romId: 7, rule: RULE, root: g.root, launchPath: g.launchPath })
    )
    assert.equal(idx.getInstalled(7)?.extras, undefined)
    assert.equal(
      await placeGameExtras({
        index: idx,
        romId: 8,
        rule: RULE,
        root: g.root,
        launchPath: g.launchPath
      }),
      null
    )
  } finally {
    await rm(g.base, { recursive: true, force: true })
  }
})

test('a failed placement leaves what earlier launches placed recorded', async () => {
  const g = await game()
  try {
    const idx = index(g)
    await placeGameExtras({
      index: idx,
      romId: 7,
      rule: RULE,
      root: g.root,
      launchPath: g.launchPath
    })
    const before = idx.getInstalled(7)?.extras
    assert.equal(before?.placed.length, 2)
    await mkdir(join(g.gameDir, 'zz', 'BROKEN.EDAT'), { recursive: true })
    const entry = idx.getInstalled(7)
    if (entry) idx.addInstalled({ ...entry, files: [...entry.files, 'zz/BROKEN.EDAT'] })
    await assert.rejects(
      placeGameExtras({ index: idx, romId: 7, rule: RULE, root: g.root, launchPath: g.launchPath })
    )
    assert.deepEqual(idx.getInstalled(7)?.extras, before)
    // And they are still on disk: a failure takes back only what it wrote.
    assert.deepEqual((await readdir(join(g.root, 'ULUS10041'))).sort(), ['DLC1.EDAT', 'dlc2.edat'])
  } finally {
    await rm(g.base, { recursive: true, force: true })
  }
})

test('a launch with nothing new to place writes nothing to the index', async () => {
  const g = await game()
  try {
    const idx = index(g)
    const files = g.files.filter((file) => !/\.edat$/i.test(file))
    const entry = idx.getInstalled(7)
    if (entry) idx.addInstalled({ ...entry, files })
    idx.writes.length = 0
    await placeGameExtras({
      index: idx,
      romId: 7,
      rule: RULE,
      root: g.root,
      launchPath: g.launchPath
    })
    assert.equal(idx.writes.length, 0)
  } finally {
    await rm(g.base, { recursive: true, force: true })
  }
})
