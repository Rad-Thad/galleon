/**
 * Galleon's Quick Access panel.
 *
 * React and Decky's components are the ones Steam and the loader already have
 * on the page (`SP_REACT`, `DFL`), read from `window` rather than imported, so
 * the built file carries none of their code: see decky/vite.config.ts, which
 * refuses to bundle anything from node_modules, and
 * docs/decisions/0028-decky-panel-without-bundled-lgpl.md for why.
 */

import type * as DeckyUI from '@decky/ui'
import type * as ReactModule from 'react'
import { createI18n, resolveLocale, type I18n } from '../../src/shared/i18n/index.ts'
import manifest from '../plugin.json'
import { connectLoader, type LoaderApi } from './loader.ts'
import { panelView, quitMessage, type PanelView } from './view.ts'

declare global {
  interface Window {
    SP_REACT: typeof ReactModule
    DFL: typeof DeckyUI
  }
}

/**
 * How often the open panel asks again. Galleon answers from memory, so this
 * costs one short connection; what limits it is how stale a download's
 * percentage may look.
 */
const POLL_MS = 2000

const React = window.SP_REACT
const { ButtonItem, Field, PanelSection, PanelSectionRow } = window.DFL

async function ask(api: LoaderApi | null, method: string): Promise<unknown> {
  if (!api) return null
  try {
    return await api.call(method)
  } catch {
    // A backend that failed to load or threw: the panel says Galleon did not
    // answer, which is what the player can see happened.
    return null
  }
}

function Panel({ api, i18n }: { api: LoaderApi | null; i18n: I18n }) {
  const [view, setView] = React.useState<PanelView | null>(null)
  const [note, setNote] = React.useState<string | null>(null)

  React.useEffect(() => {
    let live = true
    const refresh = async () => {
      const reply = await ask(api, 'status')
      if (live) setView(panelView(reply, i18n))
    }
    void refresh()
    const timer = setInterval(() => void refresh(), POLL_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [api, i18n])

  const quit = async () => {
    setNote(quitMessage(await ask(api, 'quit_game'), i18n))
  }

  return (
    <PanelSection title={manifest.name} spinner={view === null}>
      {(view?.rows ?? []).map((row, index) => (
        <PanelSectionRow key={index}>
          <Field label={row.label} description={row.description} />
        </PanelSectionRow>
      ))}
      <PanelSectionRow>
        <ButtonItem layout="below" disabled={!view?.canQuit} onClick={() => void quit()}>
          {i18n.t('decky.quitGame')}
        </ButtonItem>
      </PanelSectionRow>
      {note && (
        <PanelSectionRow>
          <Field label={note} />
        </PanelSectionRow>
      )}
    </PanelSection>
  )
}

function Icon() {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor" aria-hidden="true">
      <path d="M12 2l1.5 9H20l-2.5 6h-11L4 11h6.5zM3 19h18v2H3z" />
    </svg>
  )
}

/** What Decky Loader calls once it has imported this file. */
export default function plugin() {
  const api = connectLoader(window, manifest.name)
  const i18n = createI18n(resolveLocale(navigator.language))
  return {
    name: manifest.name,
    content: <Panel api={api} i18n={i18n} />,
    icon: <Icon />
  }
}
