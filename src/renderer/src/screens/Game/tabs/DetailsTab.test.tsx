import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import type { Root } from 'react-dom/client'
import type { LaunchChoice, RommRom } from '@shared/types'
import { installDom } from '../../../test/dom.ts'

// Before React is loaded, because a window has to exist for it to render into.
// See `input/focus.test.tsx`.
const window = installDom()

const { act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { createI18n } = await import('@shared/i18n')
const { I18nProvider } = await import('../../../state.tsx')
const { DetailsTab } = await import('./DetailsTab.tsx')

/**
 * What the launcher gives the emulator for a game's session, listed on the
 * game's page (M7-02): none of it is in the emulator's own settings, where the
 * player would otherwise look.
 */

const roots: Root[] = []
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
})

const ROM = {
  metadatum: {
    companies: [],
    genres: [],
    franchises: [],
    first_release_date: null,
    player_count: null,
    game_modes: []
  },
  regions: [],
  revision: null,
  languages: [],
  tags: [],
  rom_user: { last_played: null },
  hltb_metadata: null
} as unknown as RommRom

async function rows(applied?: LaunchChoice['applied']): Promise<Record<string, string>> {
  const host = window.document.createElement('div')
  window.document.body.appendChild(host)
  const root = createRoot(host as unknown as HTMLElement)
  roots.push(root)
  await act(async () =>
    root.render(
      <I18nProvider i18n={createI18n('en')}>
        <DetailsTab rom={ROM} played={60} applied={applied} />
      </I18nProvider>
    )
  )
  const out: Record<string, string> = {}
  for (const row of host.querySelectorAll('.kv__row')) {
    out[row.querySelector('dt')?.textContent ?? ''] = row.querySelector('dd')?.textContent ?? ''
  }
  return out
}

describe("the game page's list of what the launcher applies", () => {
  test('each setting with its section, where the emulator has sections', async () => {
    const shown = await rows([
      { section: '', key: 'video_shader_enable', value: 'true' },
      { section: 'GFX.Settings', key: 'InternalResolution', value: '2' }
    ])
    assert.equal(
      shown['Applied by the launcher'],
      'video_shader_enable: true, GFX.Settings InternalResolution: 2'
    )
  })

  test('no row at all when the launcher applies nothing', async () => {
    assert.equal('Applied by the launcher' in (await rows([])), false)
    assert.equal('Applied by the launcher' in (await rows(undefined)), false)
  })
})
