import { type JSX, useEffect, useRef, useState } from 'react'
import { firstStep, nextStep, pairingUrl, type PairingStarted } from '@shared/pairing'
import { FocusButton } from './controls'
import { Overlay } from './overlay'
import { QrCode } from './qr'
import { useI18n } from '../state'
import { every } from '../sleep'

/**
 * Polls RomM until the user approves the pairing request.
 *
 * RomM tells us how often to poll and when the code expires; both are
 * honoured, and the wait grows when RomM asks for that (see `nextStep`).
 */
export function PairingOverlay({
  pairing,
  baseUrl,
  ended,
  preview = false,
  onCancel,
  onPaired,
  onError,
  onRenew
}: {
  pairing: PairingStarted
  baseUrl: string
  /** Why this pairing stopped (declined, expired, unreachable), or null while it runs. */
  ended: string | null
  onCancel: () => void
  onPaired: () => void
  onError: (message: string) => void
  /** Start again with a new code, in place. */
  onRenew: () => void
  /**
   * The screen alone, asking RomM nothing: what the self-test's
   * `pairing.screen` measures, with a made-up code no server issued.
   */
  preview?: boolean
}): JSX.Element {
  const { t } = useI18n()
  const [secondsLeft, setSecondsLeft] = useState(pairing.expires_in)

  // Read at fire time rather than closed over. The two callbacks are rebuilt
  // on every render of the screen behind this overlay, and an effect depending
  // on them would tear the poll down and start it again — deadline included —
  // every time a toast or an update notice redrew that screen, leaving a code
  // the server has long expired still counting down as if it were fresh.
  const handlers = useRef({ onPaired, onError, t })
  useEffect(() => {
    handlers.current = { onPaired, onError, t }
  })

  useEffect(() => {
    if (ended !== null || preview) return
    setSecondsLeft(pairing.expires_in)
    // This run's own: a poll answered after it was torn down, or after it
    // settled, is never acted on, even when a new run has started since.
    let settled = false
    const deadline = Date.now() + pairing.expires_in * 1000
    let poll = 0

    const stopTick = every(1000, () => {
      setSecondsLeft(Math.max(0, Math.round((deadline - Date.now()) / 1000)))
    })

    const stop = (message: string): void => {
      settled = true
      handlers.current.onError(message)
    }
    // One poll at a time, each waiting the interval the last answer left, so a
    // slow server never has two in flight and `slow_down` lasts.
    const wait = (intervalSeconds: number): void => {
      poll = window.setTimeout(() => {
        if (settled) return
        if (Date.now() > deadline) return stop(handlers.current.t('connect.pairExpired'))
        void window.rommix.server
          .pollPairing(pairing.device_code, baseUrl)
          .then((answer) => {
            if (settled) return
            const step = nextStep(intervalSeconds, answer)
            if (step.kind === 'paired') {
              settled = true
              handlers.current.onPaired()
            } else if (step.kind === 'stopped') {
              stop(
                handlers.current.t(
                  step.reason === 'denied' ? 'connect.pairDenied' : 'connect.pairExpired'
                )
              )
            } else {
              wait(step.intervalSeconds)
            }
          })
          .catch((cause: Error) => {
            if (!settled) stop(cause.message)
          })
      }, intervalSeconds * 1000)
    }
    const first = firstStep(pairing.interval)
    if (first.kind === 'poll') wait(first.intervalSeconds)

    return () => {
      settled = true
      stopTick()
      window.clearTimeout(poll)
    }
  }, [pairing, baseUrl, ended, preview])

  // On the address pairing started on, scheme and all, which may not be what
  // was typed: an address without a scheme is resolved by the main process.
  const verificationUrl = pairingUrl(pairing.baseUrl, pairing)

  return (
    <Overlay title={t('connect.pairTitle')} icon="connect" onDismiss={onCancel}>
      {ended === null ? (
        <>
          <p className="pair-instruction">{t('connect.pairExplainer')}</p>

          <div className="pair-layout">
            <div className="pair-qr">
              <QrCode value={verificationUrl} />
            </div>
            <div className="pair-details">
              <div className="pair-code">{pairing.user_code}</div>
              <dl className="kv">
                <dt>{t('connect.pairOpen')}</dt>
                <dd className="pair-url">{verificationUrl}</dd>
                <dt>{t('connect.pairExpiresIn')}</dt>
                <dd>
                  {t('connect.pairTimeLeft', {
                    minutes: Math.floor(secondsLeft / 60),
                    seconds: secondsLeft % 60
                  })}
                </dd>
              </dl>
            </div>
          </div>

          <div className="btn-row">
            <FocusButton icon="cancel" onSelect={onCancel} autoFocus>
              {t('action.cancel')}
            </FocusButton>
          </div>
        </>
      ) : (
        <>
          <p className="pair-ended" role="alert">
            {ended}
          </p>
          <div className="btn-row">
            <FocusButton icon="connect" action="pairing-new-code" onSelect={onRenew} autoFocus>
              {t('connect.pairNewCode')}
            </FocusButton>
            <FocusButton icon="cancel" variant="ghost" onSelect={onCancel}>
              {t('action.cancel')}
            </FocusButton>
          </div>
        </>
      )}
    </Overlay>
  )
}

/**
 * The pairing screen as the self-test's `pairing.screen` asks for it: shown
 * over whatever is on screen, with the made-up pairing it is pushed, and
 * nothing asked of any server. Put away when the check pushes null, or by B.
 */
export function PairingPreview(): JSX.Element | null {
  const [pairing, setPairing] = useState<PairingStarted | null>(null)
  useEffect(() => window.rommix.selfTest.onPairingPreview(setPairing), [])
  if (!pairing) return null
  const ignore = (): void => undefined
  return (
    <PairingOverlay
      pairing={pairing}
      baseUrl={pairing.baseUrl}
      ended={null}
      preview
      onCancel={() => setPairing(null)}
      onPaired={ignore}
      onError={ignore}
      onRenew={ignore}
    />
  )
}
