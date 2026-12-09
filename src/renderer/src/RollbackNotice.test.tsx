import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import type { Root } from 'react-dom/client'
import type { UpdateStatus } from '@shared/types'
import { installDom } from './test/dom.ts'

// Before React is loaded, because a window has to exist for it to render into.
// See `input/focus.test.tsx`.
const window = installDom()

const { act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { createI18n } = await import('@shared/i18n')
const { FocusProvider } = await import('./input/focus.tsx')
const { I18nProvider } = await import('./state.tsx')
const { RollbackNoticeFor } = await import('./RollbackNotice.tsx')

/**
 * The offer to go back to the build before (M6-11), drawn and pressed.
 *
 * When it is offered is `Updater.watchStart`, and what going back does to
 * the image is `Updater.goBack`; both are tested in updater.test.ts. Here is
 * what the player is shown and which call each button makes.
 */

const roots: Root[] = []
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
})

const OFFER = '[data-rollback-offer]'

function status(patch: Partial<UpdateStatus>): UpdateStatus {
  return {
    state: 'idle',
    current: '1.0.0',
    latest: null,
    buildCommit: 'bbbbbbb',
    channel: 'canary',
    notes: null,
    url: null,
    receivedBytes: 0,
    totalBytes: 0,
    readyPath: null,
    blockedReason: null,
    restartBlocked: null,
    error: null,
    checkedAt: null,
    rollback: {
      running: { commit: 'b'.repeat(40), builtAt: '2026-12-01T10:00:00Z' },
      previous: { commit: 'a'.repeat(40), builtAt: '2026-11-30T09:00:00Z' }
    },
    ...patch
  }
}

async function mount(update: UpdateStatus): Promise<{ host: HTMLElement; calls: string[] }> {
  const calls: string[] = []
  Object.defineProperty(window, 'rommix', {
    value: {
      updates: {
        goBack: async () => void calls.push('goBack'),
        keepBuild: async () => (calls.push('keepBuild'), update)
      }
    },
    configurable: true
  })
  const host = window.document.createElement('div')
  window.document.body.appendChild(host)
  const root = createRoot(host as unknown as HTMLElement)
  roots.push(root)
  await act(async () =>
    root.render(
      <I18nProvider i18n={createI18n('en')}>
        <FocusProvider>
          <RollbackNoticeFor update={update} />
        </FocusProvider>
      </I18nProvider>
    )
  )
  return { host: host as unknown as HTMLElement, calls }
}

async function press(host: HTMLElement, action: string): Promise<void> {
  const button = host.querySelector<HTMLElement>(`[data-action="${action}"]`)
  assert.ok(button, `no ${action} button`)
  await act(async () => button.click())
}

describe('the offer to go back to the build before', () => {
  test('names both builds by build date and commit', async () => {
    const { host } = await mount(status({}))
    assert.ok(host.querySelector(OFFER))
    const running = host.querySelector('[data-build="running"]')?.textContent ?? ''
    const previous = host.querySelector('[data-build="previous"]')?.textContent ?? ''
    assert.match(running, /bbbbbbb/)
    assert.match(previous, /aaaaaaa/)
    assert.match(running, /2026/)
    assert.match(previous, /2026/)
    assert.notEqual(running, previous)
  })

  test('is drawn only while it is on offer', async () => {
    const { host } = await mount(status({ rollback: null }))
    assert.equal(host.querySelector(OFFER), null)
  })

  test('Go back asks the main process to go back, and Keep this build to keep it', async () => {
    const { host, calls } = await mount(status({}))
    await press(host, 'rollback-go-back')
    await press(host, 'rollback-keep')
    assert.deepEqual(calls, ['goBack', 'keepBuild'])
  })

  test('under Steam it says going back closes Galleon and Play starts the build before', async () => {
    const steam = await mount(status({ restartBlocked: 'Steam started Galleon' }))
    assert.match(steam.host.textContent ?? '', /Press Play again in Steam/)
    const elsewhere = await mount(status({}))
    assert.doesNotMatch(elsewhere.host.textContent ?? '', /Press Play again in Steam/)
  })
})
