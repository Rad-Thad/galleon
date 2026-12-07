import { type JSX, type ReactNode, useEffect, useRef, useState } from 'react'
import type { AuthMode, RomStorage } from '@shared/types'
import type { PairingStarted } from '@shared/pairing'
import { useAction } from '../../../input/focus'
import {
  Choice,
  FocusButton,
  Hints,
  PageTitle,
  PairingOverlay,
  QuitOverlay,
  LanguageChoice,
  RomStorageChoice,
  SegmentedControl,
  ThemeChoice,
  TextField,
  uiScaleChoice,
  type UiScaleChoice,
  uiScaleOptions
} from '../../../components'
import { schemeNote } from '@shared/serverscheme'
import { useApp, useI18n } from '../../../state'
import { WizardPage } from '../WizardPage'

/**
 * The steps of first-run setup, in order.
 *
 * Only two questions come before the server, and both earn their place by being
 * awkward to change *after* it. The first page is how RomMix reads from a sofa
 * — its language, its theme and its size — and asking any of that after the
 * library has loaded means asking it in an interface the user may not be able
 * to read. And where ROMs go decides where every download lands, so answering
 * it later means answering it with games already on disk in the other place.
 *
 * Everything else RomMix can be told stays in Settings. A wizard is a tax on
 * the first five minutes, and it is only worth charging for the questions whose
 * answers are expensive to revise.
 */
type SetupStep = 'interface' | 'storage' | 'server'

const SETUP_STEPS: readonly SetupStep[] = ['interface', 'storage', 'server']

/**
 * First-run setup, which ends on the server and is mostly about reaching it.
 *
 * Named for the whole of what it does rather than for its last page: two of the
 * three questions here are not about RomM at all, and a screen called Connect
 * described only the part of itself a returning user ever sees.
 *
 * Three ways in, in the order they suit a controller:
 *
 *  - Pairing: RomM issues a short code that the player approves from a phone or
 *    desktop browser. Nothing secret is ever typed on the TV.
 *  - API token: a long-lived `rmm_...` client token from RomM's admin page.
 *  - Username and password: the OAuth2 password grant.
 */
export function SetupScreen(): JSX.Element {
  const { t } = useI18n()
  const { refreshStatus, replace, notify, status, settings, saveSettings } = useApp()

  const [baseUrl, setBaseUrl] = useState(status?.baseUrl ?? '')
  const [mode, setMode] = useState<AuthMode>('device')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pairing, setPairing] = useState<PairingStarted | null>(null)
  // Why the pairing on screen stopped, kept with it so a new code is one press.
  const [pairingEnded, setPairingEnded] = useState<string | null>(null)

  /**
   * Which page of setup is showing.
   *
   * Started from `setupComplete` rather than from "is a server configured":
   * signing out clears the server, and someone who has used RomMix for months
   * should be put back on the connect form, not walked through a page asking
   * how large they would like the text. Held as state so `null` — settings not
   * loaded yet — resolves once and does not then flip the page underneath
   * somebody mid-answer.
   */
  const [step, setStep] = useState<SetupStep | null>(null)
  useEffect(() => {
    if (!settings || step !== null) return
    setStep(settings.setupComplete ? 'server' : 'interface')
    /**
     * Why this screen is showing, when nobody on it asked for it.
     *
     * A server that answered and turned us away — too old to read, or
     * credentials it refuses — sends the session here instead of to the
     * library, and the reason it gave is the only thing on the form that says
     * what would fix it. Without this it is dropped, and the user is shown a
     * sign-in form with no idea why, which for a server that is merely old
     * invites the one action that cannot help.
     *
     * Seeded, and seeded once, rather than drawn from the status directly: the
     * watch goes on probing the stored server for as long as this form is open,
     * and a push about that server must not write over what the user's own
     * attempt against a different one just said. See `ConnectionWatch`.
     */
    if (status?.configured && !status.connected && !status.offline) setError(status.error)
  }, [settings, step, status])

  /**
   * Stock RomMix's sign-in on this device, offered ahead of the form so a
   * player it already signed in never pairs again (M1-30). `undefined` until
   * main has answered, so the form does not flash up under the offer; `null`
   * when there is nothing to offer, which main decides (only a client token,
   * and only while Galleon has no server). Declining shows the form.
   */
  const [rommixOffer, setRommixOffer] = useState<{ baseUrl: string } | null | undefined>(undefined)
  const [rommixDeclined, setRommixDeclined] = useState(false)
  useEffect(() => {
    if (step !== 'server' || rommixOffer !== undefined) return
    let live = true
    window.rommix.server
      .rommixOffer()
      .then((offer) => live && setRommixOffer(offer))
      .catch(() => live && setRommixOffer(null))
    return () => {
      live = false
    }
  }, [step, rommixOffer])

  /**
   * B, which means two things on this screen.
   *
   * Inside setup it steps back a page, the same thing the Back button does, so
   * the two agree. Outside it there is nowhere behind — this screen is the
   * bottom of the stack and has no menu bar to climb into — so it offers to
   * quit, which is what every console does when Back runs out. Unbound, it
   * leaves a controller with no way out of RomMix at all until a server has
   * been configured.
   *
   * One binding rather than two: the shell deliberately leaves `back` alone on
   * this route, and a second handler registered here would shadow this one.
   */
  const [confirmingQuit, setConfirmingQuit] = useState(false)
  useAction('back', () => {
    if (step === 'server' && settings?.setupComplete === false) setStep('storage')
    else setConfirmingQuit(true)
  })

  const finish = async (): Promise<void> => {
    const next = await refreshStatus()
    if (next.connected) {
      // Recorded on the way through rather than at the end of the wizard: the
      // point of the flag is that these questions are asked once, and reaching
      // a working library is the moment that becomes true.
      if (settings && !settings.setupComplete) await saveSettings({ setupComplete: true })
      const connected = t('connect.connectedAs', {
        user: next.user?.username ?? t('connect.someone')
      })
      const note = schemeNote({ t }, next.baseUrl)
      notify(note ? `${connected}. ${note}` : connected)
      // Replaced rather than pushed: signing in is the start of a session, not
      // a step into one. Pushed, the connect form stays one B press behind the
      // home screen for the rest of the run.
      replace({ name: 'home' })
    }
  }

  const connect = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await window.rommix.server.connect({ baseUrl, mode, username, password, token })
      await finish()
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const importRommix = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await window.rommix.server.importRommix()
      await finish()
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const startPairing = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      setPairing(await window.rommix.server.startPairing(baseUrl))
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const renewing = useRef(false)
  const renewPairing = async (): Promise<void> => {
    // One new code per press, however fast the presses come.
    if (renewing.current) return
    renewing.current = true
    try {
      const next = await window.rommix.server.startPairing(baseUrl)
      setPairingEnded(null)
      setPairing(next)
    } catch (cause) {
      setPairingEnded((cause as Error).message)
    } finally {
      renewing.current = false
    }
  }

  // Nothing at all until the stored settings have arrived: a flash of the
  // wizard in front of someone who finished it a year ago is worse than a beat
  // of blank screen.
  if (!settings || step === null) return <div className="content" />

  const wizard = !settings.setupComplete
  const stepNumber = SETUP_STEPS.indexOf(step) + 1
  const at = (next: SetupStep): void => setStep(next)

  /**
   * The quit dialog, drawn from whichever page is on screen.
   *
   * The `back` binding above arms it for every step, but it used to be rendered
   * only from the final branch — so B on the first two pages appeared to do
   * nothing and then produced "Quit RomMix?" over the connect form several
   * presses later. Every branch draws it, which is what makes the binding true.
   */
  const quitDialog = confirmingQuit ? (
    <QuitOverlay onCancel={() => setConfirmingQuit(false)} />
  ) : null

  if (step === 'interface') {
    return (
      <>
        <SetupPage
          step={stepNumber}
          title={t('setup.interfaceTitle')}
          subtitle={t('setup.interfaceSubtitle')}
          next={() => at('storage')}
        >
          {/* Language first: it is the one answer that decides whether the two
            below can be read at all. */}
          <LanguageChoice
            value={settings.language}
            onChange={(next) => void saveSettings({ language: next })}
          />
          <ThemeChoice />
          <Choice<UiScaleChoice>
            label={t('control.scale')}
            hint={t('setup.scaleHint')}
            value={uiScaleChoice(settings.uiScale)}
            options={uiScaleOptions(t)}
            onChange={(next) => void saveSettings({ uiScale: next === 'auto' ? 0 : Number(next) })}
          />
        </SetupPage>
        {quitDialog}
      </>
    )
  }

  if (step === 'storage') {
    return (
      <>
        <SetupPage
          step={stepNumber}
          title={t('setup.storageTitle')}
          subtitle={t('setup.storageSubtitle')}
          previous={() => at('interface')}
          next={() => at('server')}
        >
          <RomStorageChoice
            value={settings.romStorage}
            onChange={(next: RomStorage) => void saveSettings({ romStorage: next })}
          />
        </SetupPage>
        {quitDialog}
      </>
    )
  }

  // The same line the two pages before this one carry, and in the same place
  // — see `WizardPage`. Only during setup: outside it this screen is the
  // sign-in form and belongs to no sequence.
  const stepLine = wizard ? (
    <span className="wizard__step">
      {t('setup.stepOf', { step: stepNumber, total: SETUP_STEPS.length })}
    </span>
  ) : null
  const hints = (
    <Hints
      items={[
        { key: 'A', label: t('action.select') },
        { key: '↕', label: t('action.navigate') },
        { key: 'B', label: wizard ? t('action.back') : t('app.quit') }
      ]}
    />
  )

  if (rommixOffer === undefined) return <div className="content">{quitDialog}</div>

  if (rommixOffer && !rommixDeclined) {
    return (
      <div className="content" data-offer="rommix">
        {stepLine}
        <PageTitle>{t('connect.rommixTitle')}</PageTitle>
        <p className="page-subtitle">
          {t('connect.rommixSubtitle', { address: rommixOffer.baseUrl })}
        </p>
        <div className="form">
          {error ? <div className="notice notice--error">{error}</div> : null}
          <div className="btn-row">
            {wizard ? (
              <FocusButton icon="previous" variant="ghost" onSelect={() => at('storage')}>
                {t('action.back')}
              </FocusButton>
            ) : null}
            <FocusButton
              icon="connect"
              variant="primary"
              action="import-rommix"
              onSelect={() => void importRommix()}
              disabled={busy}
              autoFocus
            >
              {busy ? t('connect.connecting') : t('connect.rommixUse')}
            </FocusButton>
            <FocusButton
              icon="next"
              variant="ghost"
              action="decline-rommix"
              onSelect={() => {
                setError(null)
                setRommixDeclined(true)
              }}
              disabled={busy}
            >
              {t('connect.rommixDecline')}
            </FocusButton>
          </div>
        </div>
        {quitDialog}
        {hints}
      </div>
    )
  }

  return (
    <div className="content">
      {stepLine}
      <PageTitle>{t('connect.title')}</PageTitle>
      <p className="page-subtitle">{t('connect.subtitle')}</p>

      <div className="form">
        <TextField
          label={t('connect.serverAddress')}
          field="server"
          keyboard="url"
          value={baseUrl}
          onChange={setBaseUrl}
          placeholder="https://romm.example.org"
          hint={t('connect.serverAddressHint')}
          autoFocus
        />

        <label className="field__label">{t('connect.howSignIn')}</label>
        <SegmentedControl<AuthMode>
          value={mode}
          onChange={setMode}
          options={[
            { value: 'device', label: t('connect.modeDevice') },
            { value: 'token', label: t('connect.modeToken') },
            { value: 'password', label: t('connect.modePassword') }
          ]}
        />

        {mode === 'device' ? <p className="muted">{t('connect.deviceExplainer')}</p> : null}

        {mode === 'token' ? (
          <TextField
            label={t('connect.modeToken')}
            field="token"
            value={token}
            onChange={setToken}
            placeholder="rmm_…"
            type="password"
            hint={t('connect.tokenHint')}
          />
        ) : null}

        {mode === 'password' ? (
          <>
            <TextField
              label={t('connect.username')}
              field="username"
              value={username}
              onChange={setUsername}
            />
            <TextField
              label={t('connect.password')}
              field="password"
              value={password}
              onChange={setPassword}
              type="password"
            />
          </>
        ) : null}

        {error ? <div className="notice notice--error">{error}</div> : null}

        <div className="btn-row">
          {/* Only during setup: outside it there is no page behind this one,
              and B is already bound to leaving the screen everywhere else. */}
          {wizard ? (
            <FocusButton icon="previous" variant="ghost" onSelect={() => at('storage')}>
              {t('action.back')}
            </FocusButton>
          ) : null}
          {mode === 'device' ? (
            <FocusButton
              icon="connect"
              variant="primary"
              action="start-pairing"
              onSelect={() => void startPairing()}
              disabled={busy || !baseUrl}
            >
              {busy ? t('connect.contacting') : t('connect.startPairing')}
            </FocusButton>
          ) : (
            <FocusButton
              icon="connect"
              action="connect"
              variant="primary"
              onSelect={() => void connect()}
              disabled={busy || !baseUrl}
            >
              {busy ? t('connect.connecting') : t('connect.connect')}
            </FocusButton>
          )}
        </div>
      </div>

      {quitDialog}

      {pairing ? (
        <PairingOverlay
          pairing={pairing}
          baseUrl={baseUrl}
          ended={pairingEnded}
          onCancel={() => {
            setPairing(null)
            setPairingEnded(null)
          }}
          onPaired={() => {
            setPairing(null)
            void connect()
          }}
          onError={setPairingEnded}
          onRenew={() => void renewPairing()}
        />
      ) : null}

      {hints}
    </div>
  )
}

/**
 * One page of first-run setup: a question, its control, and the way onwards.
 *
 * A wizard page like the install flow's — see `WizardPage` — with the line over
 * the heading counting the three. There is no Skip: both questions have a
 * default already selected, so Next *is* the skip.
 */
function SetupPage({
  step,
  title,
  subtitle,
  previous,
  next,
  children
}: {
  step: number
  title: string
  subtitle: string
  previous?: () => void
  next: () => void
  children: ReactNode
}): JSX.Element {
  const { t } = useI18n()

  return (
    <WizardPage
      eyebrow={t('setup.stepOf', { step, total: SETUP_STEPS.length })}
      title={title}
      subtitle={subtitle}
      back={previous ? { name: 'setup-back', onSelect: previous } : undefined}
      action={{ name: 'setup-next', label: t('action.next'), icon: 'next', onSelect: next }}
    >
      {children}
    </WizardPage>
  )
}
