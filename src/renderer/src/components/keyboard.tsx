import { type JSX, type Ref, useCallback, useEffect, useState } from 'react'
import type { KeyboardPreview as KeyboardPreviewRequest } from '@shared/api'
import { useAction, useFocusable, useKeyLabel } from '../input/focus'
import { useI18n } from '../state'
import { Icon } from '../icons'
import { keyName, LAYOUTS, press, typed, type Key, type KeyboardLayout } from './keyboardkeys'
import { Overlay } from './overlay'

/**
 * A keyboard drawn by Galleon, for a text box reached with the pad.
 *
 * Steam's own keyboard does not reliably come up for an app Steam did not
 * install, and where it does not, a box picked with A takes the focus and
 * nothing can be typed into it. This one is always there: the d-pad moves
 * between keys, A types the one highlighted, B deletes, and Start is Done.
 * With nothing left to delete, B puts it away too, so B is never dead.
 *
 * Each press edits the box's own value at once, so what is behind the panel
 * (a search narrowing the library) follows the typing, and there is no draft
 * to lose when it closes.
 */
export function OnScreenKeyboard({
  title,
  value,
  onChange,
  onClose,
  layout = 'text',
  masked = false
}: {
  /** The box's own label, so the panel says what is being typed. */
  title: string
  value: string
  onChange: (value: string) => void
  onClose: () => void
  layout?: KeyboardLayout
  /** A password: drawn as dots, as the box itself draws it. */
  masked?: boolean
}): JSX.Element {
  // B deletes; once there is nothing to delete it is the way out. Given as the
  // panel's own B so it is bound on the panel's layer — see `Overlay`.
  const back = useCallback((): void => {
    if (value) onChange(press(value, { kind: 'delete' }, false))
    else onClose()
  }, [value, onChange, onClose])

  return (
    <Overlay title={title} icon="keyboard" onDismiss={back}>
      <Keys value={value} onChange={onChange} onClose={onClose} layout={layout} masked={masked} />
    </Overlay>
  )
}

/** The keys, inside the panel's layer so Start binds there. */
function Keys({
  value,
  onChange,
  onClose,
  layout,
  masked
}: {
  value: string
  onChange: (value: string) => void
  onClose: () => void
  layout: KeyboardLayout
  masked: boolean
}): JSX.Element {
  const { t } = useI18n()
  const keyLabel = useKeyLabel()
  const [shift, setShift] = useState(false)
  useAction('menu', onClose)

  const onKey = (key: Key): void => {
    if (key.kind === 'done') return onClose()
    if (key.kind === 'shift') return setShift((on) => !on)
    onChange(press(value, key, shift))
  }

  const shown = masked ? '•'.repeat([...value].length) : value
  return (
    <>
      <div className="osk__text" data-osk-text aria-live="polite">
        {shown}
        <span className="osk__caret" aria-hidden="true" />
      </div>
      <div className="osk" data-osk-layout={layout}>
        {LAYOUTS[layout].map((row, rowIndex) => (
          <div className="osk__row" key={rowIndex}>
            {row.map((key, keyIndex) => (
              <KeyButton
                key={keyName(key)}
                name={keyName(key)}
                label={keyLabelOf(key, shift, t)}
                icon={ICONS[key.kind]}
                wide={key.kind !== 'char'}
                on={key.kind === 'shift' ? shift : undefined}
                autoFocus={rowIndex === 0 && keyIndex === 0}
                onSelect={() => onKey(key)}
              />
            ))}
          </div>
        ))}
      </div>
      <p className="muted osk__help">
        {t('keyboard.help', { a: keyLabel('A'), b: keyLabel('B'), start: keyLabel('START') })}
      </p>
    </>
  )
}

/** The marks on the keys that type nothing, beside their word. */
const ICONS: Partial<Record<Key['kind'], 'shift' | 'backspace' | 'confirm'>> = {
  shift: 'shift',
  delete: 'backspace',
  done: 'confirm'
}

function keyLabelOf(key: Key, shift: boolean, t: ReturnType<typeof useI18n>['t']): string {
  if (key.kind === 'shift') return t('keyboard.shift')
  if (key.kind === 'space') return t('keyboard.space')
  if (key.kind === 'delete') return t('keyboard.delete')
  if (key.kind === 'done') return t('keyboard.done')
  return typed(key, shift)
}

function KeyButton({
  name,
  label,
  icon,
  wide,
  on,
  autoFocus,
  onSelect
}: {
  name: string
  label: string
  icon?: 'shift' | 'backspace' | 'confirm'
  wide: boolean
  on?: boolean
  autoFocus: boolean
  onSelect: () => void
}): JSX.Element {
  const { ref, props } = useFocusable({ onSelect, autoFocus, actionLabel: label })
  return (
    <button
      ref={ref as Ref<HTMLButtonElement>}
      className={wide ? 'btn osk__key osk__key--wide' : 'btn osk__key'}
      data-key={name}
      data-on={on}
      {...props}
    >
      {icon ? <Icon name={icon} /> : null}
      {label}
    </button>
  )
}

/**
 * The keyboard as the self-test's `keyboard.osk` opens it: over a value of its
 * own rather than a real box, so typing it changes no setting and asks the
 * server nothing. Never drawn otherwise.
 */
export function KeyboardPreview(): JSX.Element | null {
  const { t } = useI18n()
  const [preview, setPreview] = useState<KeyboardPreviewRequest | null>(null)
  const [value, setValue] = useState('')
  useEffect(
    () =>
      window.rommix.selfTest.onKeyboardPreview((next) => {
        setValue('')
        setPreview(next)
      }),
    []
  )
  if (!preview) return null
  return (
    <OnScreenKeyboard
      title={t(preview.name === 'address' ? 'connect.serverAddress' : 'library.searchLabel')}
      value={value}
      onChange={setValue}
      onClose={() => setPreview(null)}
      layout={preview.layout}
    />
  )
}
