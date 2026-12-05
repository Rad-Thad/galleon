/**
 * The games the on-device fake RomM serves (`games.ts`), fetched by the app's
 * own client the way the self-test's child downloads one to play
 * (`saves.journal`): the page, the range probe and the verified download.
 */
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RommClient } from '../../src/main/romm/client.ts'
import type { Store } from '../../src/main/store.ts'
import { parseArgs } from '../device/fake-romm/main.ts'
import { startFakeRomm } from '../device/fake-romm/server.ts'

const TOKEN = 'rmm_fake_token_for_the_games'
const ROM = Buffer.from('a homebrew payload, served whole\n'.repeat(64))

function scratch(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-test-games-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function serving(t: TestContext) {
  const dir = scratch(t)
  mkdirSync(join(dir, 'payloads', 'snes'), { recursive: true })
  const path = join(dir, 'payloads', 'snes', 'hello world.sfc')
  writeFileSync(path, ROM)
  const fake = await startFakeRomm({
    token: TOKEN,
    romIds: [1],
    scratch: dir,
    games: [{ romId: 7, path }]
  })
  t.after(() => fake.close())
  const credentials = { accessToken: null, refreshToken: null, clientToken: TOKEN }
  const store = {
    server: { baseUrl: fake.baseUrl },
    settings: { deviceId: 'games', deviceName: 'games' },
    credentials,
    setCredentials: (patch: object) => Object.assign(credentials, patch),
    clearCredentials: () => undefined
  } as unknown as Store
  return { dir, fake, client: new RommClient(store) }
}

test("a game's page names the file, its folder's platform and its digest", async (t) => {
  const { client } = await serving(t)
  const rom = await client.rom(7)
  assert.equal(rom.fs_name, 'hello world.sfc')
  assert.equal(rom.name, 'hello world')
  assert.equal(rom.platform_slug, 'snes')
  assert.equal(rom.fs_size_bytes, ROM.length)
  assert.equal(rom.has_multiple_files, false)
  assert.match(rom.md5_hash ?? '', /^[0-9a-f]{32}$/)
})

test('it downloads whole and resumable, and the digest holds', async (t) => {
  const { client, dir } = await serving(t)
  const rom = await client.rom(7)
  assert.equal(await client.supportsRange(rom), true)
  assert.deepEqual(await client.fileTransfers(rom), { available: false, resumable: false })
  const to = join(dir, 'got.sfc')
  await client.downloadRom(rom, to, () => undefined, new AbortController().signal, {
    resumable: true
  })
  assert.deepEqual(readFileSync(to), ROM)
})

test('a game is one of its ROMs, so a save for it is taken', async (t) => {
  const { fake } = await serving(t)
  const form = new FormData()
  form.append('saveFile', new Blob([Buffer.from('save')]), 'hello world.srm')
  const res = await fetch(`${fake.baseUrl}/api/saves?rom_id=7&slot=autosave`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}` },
    body: form
  })
  assert.equal(res.status, 200)
  assert.equal(fake.state().uploads[0]?.romId, 7)
})

test('nothing is served without the token, for another id or under another name', async (t) => {
  const { fake } = await serving(t)
  const get = (path: string, token = TOKEN) =>
    fetch(`${fake.baseUrl}${path}`, { headers: { Authorization: `Bearer ${token}` } })
  assert.equal((await get('/api/roms/7', 'wrong')).status, 401)
  assert.equal((await get('/api/roms/7/content/hello%20world.sfc', 'wrong')).status, 401)
  assert.equal((await get('/api/roms/8')).status, 404)
  assert.equal((await get('/api/roms/1')).status, 404, 'a ROM with saves only is not a game')
  assert.equal((await get('/api/roms/7/content/other.sfc')).status, 404)
  assert.equal((await get('/api/roms/7/content/%E0%A4%A')).status, 404)
})

test('a range is answered with its part, and one past the end is refused', async (t) => {
  const { fake } = await serving(t)
  const get = (range: string) =>
    fetch(`${fake.baseUrl}/api/roms/7/content/hello%20world.sfc`, {
      headers: { Authorization: `Bearer ${TOKEN}`, Range: range }
    })
  const part = await get('bytes=10-19')
  assert.equal(part.status, 206)
  assert.equal(part.headers.get('content-range'), `bytes 10-19/${ROM.length}`)
  assert.deepEqual(Buffer.from(await part.arrayBuffer()), ROM.subarray(10, 20))
  const rest = await get(`bytes=${ROM.length - 5}-`)
  assert.deepEqual(Buffer.from(await rest.arrayBuffer()), ROM.subarray(ROM.length - 5))
  assert.equal((await get(`bytes=${ROM.length}-`)).status, 416)
})

test('a game given twice is refused at the start', async (t) => {
  const dir = scratch(t)
  const path = join(dir, 'a.sfc')
  writeFileSync(path, ROM)
  await assert.rejects(
    startFakeRomm({
      token: TOKEN,
      romIds: [],
      scratch: dir,
      games: [
        { romId: 3, path },
        { romId: 3, path }
      ]
    }),
    /given twice/
  )
})

test('the program takes each --game as an id and an absolute path', () => {
  const env = { FAKE_ROMM_TOKEN: TOKEN }
  const base = ['--rom-ids', '1', '--scratch', '/s', '--ready', '/r']
  assert.deepEqual(parseArgs(base, env).games, [])
  assert.deepEqual(
    parseArgs([...base, '--game', '7=/p/snes/a=b.sfc', '--game', '8=/p/gba/c.gba'], env).games,
    [
      { romId: 7, path: '/p/snes/a=b.sfc' },
      { romId: 8, path: '/p/gba/c.gba' }
    ]
  )
  for (const bad of ['7', '=/p/a.sfc', '0=/p/a.sfc', 'x=/p/a.sfc', '7=p/a.sfc']) {
    assert.throws(() => parseArgs([...base, '--game', bad], env), /--game must be/, bad)
  }
})
