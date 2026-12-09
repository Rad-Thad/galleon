import type { JSX } from 'react'
import type { Build, UpdateStatus } from '@shared/types'
import { FocusButton, Overlay } from './components'
import { useI18n, useUpdate } from './state'

/**
 * Going back to the build before, offered when this one keeps crashing soon
 * after it starts (M6-11). See `Updater.watchStart`.
 *
 * Each build is named by when it was built and its commit, never by when it
 * was kept: the date a file was moved says nothing about which build it is.
 * Keep this build is focused, since going back ends the run and a press that
 * arrives by accident should cost nothing. Under Steam going back is a quit,
 * and the notice says so beside the button that does it.
 */
export function RollbackNotice(): JSX.Element | null {
  return <RollbackNoticeFor update={useUpdate()} />
}

/** The notice for an update status given, so it can be drawn without the app around it. */
export function RollbackNoticeFor({ update }: { update: UpdateStatus | null }): JSX.Element | null {
  const { t, formatDateTime } = useI18n()
  const offer = update?.rollback
  if (!offer) return null

  const name = (build: Build): string =>
    t('rollback.build', {
      date: formatDateTime(build.builtAt) ?? build.builtAt,
      commit: build.commit.slice(0, 7)
    })

  const keep = (): void => void window.rommix.updates.keepBuild()

  return (
    <Overlay title={t('rollback.title')} icon="warn" onDismiss={keep}>
      <div data-rollback-offer>
        <p className="muted">{t('rollback.body')}</p>
        <p>
          {t('rollback.running')} <strong data-build="running">{name(offer.running)}</strong>
        </p>
        <p>
          {t('rollback.previous')} <strong data-build="previous">{name(offer.previous)}</strong>
        </p>
        {update.restartBlocked ? <p className="muted">{t('rollback.steamQuits')}</p> : null}
        <div className="btn-row">
          <FocusButton
            icon="keep"
            action="rollback-keep"
            variant="primary"
            autoFocus
            onSelect={keep}
          >
            {t('rollback.keep')}
          </FocusButton>
          <FocusButton
            icon="restart"
            action="rollback-go-back"
            onSelect={() => {
              // A refusal (the kept build gone since the offer) is announced
              // centrally on `app:error`, and the offer stays to be kept.
              window.rommix.updates.goBack().catch(() => undefined)
            }}
          >
            {t('rollback.goBack')}
          </FocusButton>
        </div>
      </div>
    </Overlay>
  )
}
