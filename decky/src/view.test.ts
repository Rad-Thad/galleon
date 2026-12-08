import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createI18n } from '../../src/shared/i18n/index.ts'
import type { CoreStatus } from '../../src/shared/types/coresocket.ts'
import { installMessage, panelView, quitMessage, shortcutMessage } from './view.ts'

const en = createI18n('en')

const idle: CoreStatus = {
  connected: true,
  playing: null,
  downloads: [],
  pendingUploads: [],
  savesUploaded: 'all-uploaded',
  idle: true,
  busy: null
}

function answered(result: unknown) {
  return { reach: 'answered', answer: { id: 1, ok: true, result } }
}

function labels(reply: unknown): string[] {
  return panelView(reply, en).rows.map((row) => row.label)
}

test('with no launcher running the panel says so, and offers no quit', () => {
  assert.deepEqual(panelView({ reach: 'not-running' }, en), {
    rows: [{ label: 'Galleon is not running.' }],
    canQuit: false
  })
})

test('anything but a good answer reads as Galleon not answering', () => {
  const unreachable = {
    rows: [{ label: 'Galleon is running but did not answer.' }],
    canQuit: false
  }
  for (const reply of [
    null,
    undefined,
    'status',
    { reach: 'unreachable', reason: 'timeout' },
    { reach: 'unreachable', reason: 'closed' },
    { reach: 'answered', answer: { ok: false, error: 'unknown-command' } },
    { reach: 'answered', answer: null },
    answered(null),
    answered({ connected: true }),
    answered({ ...idle, downloads: 'none' }),
    answered({ ...idle, playing: 12 })
  ]) {
    assert.deepEqual(panelView(reply, en), unreachable, JSON.stringify(reply))
  }
})

test('idle: nothing playing, and every save uploaded in the words Home uses', () => {
  assert.deepEqual(panelView(answered(idle), en), {
    rows: [{ label: 'No game running' }, { label: 'All saves uploaded' }],
    canQuit: false
  })
})

test('a game being played can be quit', () => {
  const view = panelView(answered({ ...idle, playing: { romId: 12 }, idle: false }), en)
  assert.equal(view.canQuit, true)
  assert.equal(view.rows[0].label, 'Playing')
})

test('downloads are counted, with progress over all of them', () => {
  const downloads = [
    { romId: 1, name: 'A', state: 'downloading', receivedBytes: 50, totalBytes: 100 },
    { romId: 2, name: 'B', state: 'paused', receivedBytes: 0, totalBytes: 100 }
  ]
  assert.deepEqual(labels(answered({ ...idle, downloads })), [
    'No game running',
    '2 downloads, 25%',
    'All saves uploaded'
  ])
  assert.deepEqual(
    labels(answered({ ...idle, downloads: downloads.slice(0, 1) }))[1],
    '1 download, 50%'
  )
})

test('a download of unknown size, or one reporting nonsense, never shows past 100%', () => {
  const downloads = [
    { romId: 1, name: 'A', state: 'queued', receivedBytes: 0, totalBytes: 0 },
    { romId: 2, name: 'B', state: 'downloading', receivedBytes: 900, totalBytes: 100 },
    { romId: 3, name: 'C', state: 'downloading', receivedBytes: null, totalBytes: 100 },
    null
  ]
  assert.equal(labels(answered({ ...idle, downloads }))[1], '2 downloads, 100%')
  const unknown = [{ romId: 1, name: 'A', state: 'queued', receivedBytes: 0, totalBytes: 0 }]
  assert.equal(labels(answered({ ...idle, downloads: unknown }))[1], '1 download, 0%')
})

test('saves waiting, and uploading switched off, each say so', () => {
  assert.equal(
    labels(answered({ ...idle, savesUploaded: 'waiting' }))[1],
    'Saves waiting to upload'
  )
  assert.equal(labels(answered({ ...idle, savesUploaded: 'off' }))[1], 'Uploading saves is off')
})

test('a server Galleon cannot reach is named last', () => {
  assert.deepEqual(labels(answered({ ...idle, connected: false })), [
    'No game running',
    'All saves uploaded',
    'RomM is not reachable'
  ])
})

test('the panel speaks the language it is given', () => {
  assert.deepEqual(
    panelView(answered(idle), createI18n('fr')).rows.map((row) => row.label),
    ['Aucun jeu en cours', 'Toutes les sauvegardes sont envoyées']
  )
})

test('after Quit game: quitting, nothing to quit, or why it could not ask', () => {
  assert.equal(quitMessage(answered({ stopping: true }), en), 'Quitting the game…')
  assert.equal(quitMessage(answered({ stopping: false }), en), 'No game was running.')
  assert.equal(quitMessage({ reach: 'not-running' }, en), 'Galleon is not running.')
  for (const reply of [null, answered({}), { reach: 'unreachable', reason: 'closed' }]) {
    assert.equal(quitMessage(reply, en), 'Galleon is running but did not answer.')
  }
})

test('the game being played is named under Playing', () => {
  const view = panelView(answered({ ...idle, playing: { romId: 12, name: 'Ys Origin' } }), en)
  assert.deepEqual(view.rows[0], { label: 'Playing', description: 'Ys Origin' })
  const unnamed = panelView(answered({ ...idle, playing: { romId: 12 } }), en)
  assert.deepEqual(unnamed.rows[0], { label: 'Playing', description: undefined })
})

test('after an install: done, or why not in install.sh’s own words', () => {
  assert.equal(installMessage({ ok: true }, en), 'Galleon is installed.')
  assert.equal(
    installMessage({ ok: false, reason: 'failed', detail: 'could not download SHA256SUMS' }, en),
    'The install did not finish: could not download SHA256SUMS'
  )
  assert.equal(
    installMessage({ ok: false, reason: 'timeout' }, en),
    'The install did not finish: timeout'
  )
  assert.equal(installMessage(null, en), 'The install did not finish: ?')
})

test('after Add to Steam, each outcome says what happened', () => {
  assert.equal(shortcutMessage('added', en), 'Galleon is in your Steam library.')
  assert.equal(shortcutMessage('repaired', en), "Galleon's shortcut in Steam is up to date.")
  assert.equal(shortcutMessage('not-installed', en), 'Install Galleon first.')
  assert.equal(shortcutMessage('failed', en), 'Steam did not take the shortcut.')
})
