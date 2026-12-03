import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import type { JSX } from 'react'
import type { Root } from 'react-dom/client'
import type { PowerHint, Settings } from '@shared/types'
import { installDom } from './test/dom.ts'

// Before React is loaded, because a window has to exist for it to render into.
// See `input/focus.test.tsx`.
const window = installDom()

const { act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { createI18n } = await import('@shared/i18n')
const { POWER_HINT_NOTICE, THEMES_NOTICE } = await import('@shared/types')
const { FocusProvider } = await import('./input/focus.tsx')
const { I18nProvider } = await import('./state.tsx')
const { PowerHintFor } = await import('./PowerHint.tsx')

/**
 * The power profile hint's buttons, pressed (M1-16).
 *
 * When the hint is due is the main process's `askPowerHint`, and that it
 * shows and closes with OK on a real window is the self-test's `power.hint`.
 * What neither reaches is "Don't show again": a launch on a machine that is
 * not armadaOS never makes the hint due, so the button is pressed here, with
 * the main process's answer stubbed.
 */

const roots: Root[] = []
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
})

const HINT = '[data-power-hint]'

/** The hint over a stubbed `system.powerHint`, with the patches it saved. */
async function mount(
  answer: PowerHint
): Promise<{ host: HTMLElement; saved: Partial<Settings>[] }> {
  let asked = 0
  Object.defineProperty(window, 'rommix', {
    value: { system: { powerHint: async () => (asked++, answer) } },
    configurable: true
  })
  const saved: Partial<Settings>[] = []
  const settings = { setupComplete: true, dismissedNotices: [THEMES_NOTICE] }
  const element: JSX.Element = (
    <I18nProvider i18n={createI18n('en')}>
      <FocusProvider>
        <PowerHintFor
          settings={settings}
          saveSettings={async (patch) => {
            saved.push(patch)
          }}
        />
      </FocusProvider>
    </I18nProvider>
  )
  const host = window.document.createElement('div')
  window.document.body.appendChild(host)
  const root = createRoot(host as unknown as HTMLElement)
  roots.push(root)
  await act(async () => root.render(element))
  assert.equal(asked, 1)
  return { host: host as unknown as HTMLElement, saved }
}

async function press(host: HTMLElement, action: string): Promise<void> {
  const button = host.querySelector<HTMLElement>(`[data-action="${action}"]`)
  assert.ok(button, `no ${action} button`)
  await act(async () => button.click())
}

describe('the power profile hint, pressed', () => {
  test("Don't show again closes it and keeps the dismissal with the others", async () => {
    const { host, saved } = await mount({ show: true, profile: 'Balanced' })
    assert.ok(host.querySelector(HINT))
    assert.match(host.textContent ?? '', /Armada is on Balanced.*Quick Access → Armada Control/)
    await press(host, 'power-hint-never')
    assert.equal(host.querySelector(HINT), null)
    assert.deepEqual(saved, [{ dismissedNotices: [THEMES_NOTICE, POWER_HINT_NOTICE] }])
  })

  test('OK closes it and saves nothing', async () => {
    const { host, saved } = await mount({ show: true, profile: 'Balanced' })
    await press(host, 'power-hint-ok')
    assert.equal(host.querySelector(HINT), null)
    assert.deepEqual(saved, [])
  })

  test('nothing is drawn when the hint is not due', async () => {
    const { host } = await mount({ show: false, profile: 'Performance' })
    assert.equal(host.querySelector(HINT), null)
  })
})
