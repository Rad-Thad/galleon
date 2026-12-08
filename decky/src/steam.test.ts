import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  addOrRepairShortcut,
  libraryLookup,
  steamApps,
  type ShortcutTarget,
  type SteamApps
} from './steam.ts'

const target: ShortcutTarget = {
  name: 'Galleon',
  exe: '/home/deck/Applications/galleon-steam.sh',
  startDir: '/home/deck/Applications/',
  launchOptions: '',
  installed: true,
  knownAppids: [3000000001, 3000000002]
}

/** Steam's shortcut calls, recorded. */
function fakeSteam(added = 3000000009) {
  const calls: unknown[][] = []
  const apps: SteamApps = {
    AddShortcut: async (...args) => {
      calls.push(['AddShortcut', ...args])
      return added
    },
    SetShortcutName: (...args) => void calls.push(['SetShortcutName', ...args]),
    SetShortcutExe: (...args) => void calls.push(['SetShortcutExe', ...args]),
    SetShortcutStartDir: (...args) => void calls.push(['SetShortcutStartDir', ...args]),
    SetShortcutLaunchOptions: (...args) => void calls.push(['SetShortcutLaunchOptions', ...args])
  }
  return { apps, calls }
}

function setters(appid: number) {
  return [
    ['SetShortcutName', appid, 'Galleon'],
    ['SetShortcutExe', appid, target.exe],
    ['SetShortcutStartDir', appid, target.startDir],
    ['SetShortcutLaunchOptions', appid, '']
  ]
}

test('with none in the library it adds one, sets every field and remembers it', async () => {
  const { apps, calls } = fakeSteam()
  const remembered: number[] = []
  const result = await addOrRepairShortcut(
    target,
    apps,
    () => false,
    async (appid) => {
      remembered.push(appid)
    }
  )
  assert.deepEqual(result, { outcome: 'added', appid: 3000000009 })
  assert.deepEqual(calls, [
    ['AddShortcut', 'Galleon', target.exe, target.startDir, ''],
    ...setters(3000000009)
  ])
  assert.deepEqual(remembered, [3000000009])
})

test('one already in the library is repaired in place, the first known first', async () => {
  const { apps, calls } = fakeSteam()
  const remembered: number[] = []
  const result = await addOrRepairShortcut(
    target,
    apps,
    (appid) => appid === 3000000002 || appid === 3000000001,
    async (appid) => void remembered.push(appid)
  )
  assert.deepEqual(result, { outcome: 'repaired', appid: 3000000001 })
  assert.deepEqual(calls, setters(3000000001))
  assert.deepEqual(remembered, [])
})

test('nothing is added before Galleon is installed', async () => {
  const { apps, calls } = fakeSteam()
  const result = await addOrRepairShortcut(
    { ...target, installed: false },
    apps,
    () => false,
    async () => {}
  )
  assert.deepEqual(result, { outcome: 'not-installed' })
  assert.deepEqual(calls, [])
})

test('a bad target, no Steam, a bad appid or a throw is a failure, never an exception', async () => {
  const quiet = async () => {}
  assert.deepEqual(await addOrRepairShortcut(null, fakeSteam().apps, () => false, quiet), {
    outcome: 'failed'
  })
  assert.deepEqual(
    await addOrRepairShortcut({ ...target, exe: 1 }, fakeSteam().apps, () => false, quiet),
    {
      outcome: 'failed'
    }
  )
  assert.deepEqual(await addOrRepairShortcut(target, null, () => false, quiet), {
    outcome: 'failed'
  })
  assert.deepEqual(await addOrRepairShortcut(target, fakeSteam(0).apps, () => false, quiet), {
    outcome: 'failed'
  })
  const throwing = fakeSteam().apps
  throwing.AddShortcut = async () => {
    throw new Error('Steam changed')
  }
  assert.deepEqual(await addOrRepairShortcut(target, throwing, () => false, quiet), {
    outcome: 'failed'
  })
})

test('a record that cannot be kept still leaves the shortcut added', async () => {
  const result = await addOrRepairShortcut(
    target,
    fakeSteam().apps,
    () => false,
    async () => {
      throw new Error('no settings folder')
    }
  )
  assert.deepEqual(result, { outcome: 'added', appid: 3000000009 })
})

test('Steam’s Apps is used only when it has every method', () => {
  const { apps } = fakeSteam()
  assert.equal(steamApps({ SteamClient: { Apps: apps } }), apps)
  assert.equal(steamApps({}), null)
  assert.equal(steamApps({ SteamClient: {} }), null)
  const { SetShortcutExe: _, ...missing } = apps
  assert.equal(steamApps({ SteamClient: { Apps: missing } }), null)
})

test('the library is asked through the page’s appStore, and knows nothing without it', () => {
  const store = {
    held: new Set([5]),
    GetAppOverviewByAppID(appid: number) {
      return this.held.has(appid) ? { appid } : null
    }
  }
  const lookup = libraryLookup({ appStore: store })
  assert.equal(lookup(5), true)
  assert.equal(lookup(6), false)
  assert.equal(libraryLookup({})(5), false)
  const broken = libraryLookup({
    appStore: {
      GetAppOverviewByAppID() {
        throw new Error('changed')
      }
    }
  })
  assert.equal(broken(5), false)
})
