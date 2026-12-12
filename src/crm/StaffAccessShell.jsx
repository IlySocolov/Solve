import { useEffect, useId, useRef, useState } from 'react'
import WashAppUpdate from '../components/WashAppUpdate.jsx'
import PhoneInput from './PhoneInput.jsx'
import useWashUpdateInterlock from './useWashUpdateInterlock.js'
import syncWorkspaceKeyboardViewport from './washKeyboardViewport.js'
import './wash-staff-workspace.css'

export function StaffAccessShell({ title, children, updateBlocked = false, state, brandLabel = 'Сотрудник', ...attributes }) {
  const shell = useRef(null)
  const main = useRef(null)
  const heading = useId()
  const update = useWashUpdateInterlock(shell, true, updateBlocked)

  useEffect(() => {
    const viewport = window.visualViewport
    if (viewport) return syncWorkspaceKeyboardViewport(shell.current, main.current, viewport)
  }, [])

  return <div {...attributes} className="wash-staff-shell" ref={shell} data-staff-state={state}>
    <header className="staff-topbar">
      <div className="staff-topbar-inner">
        <div className="staff-brand">
          <img className="staff-logo" src="/brand/solve-logo-dark.svg" width={100} height={28} alt="SOLVE" />
          <span className="staff-brand-label">{brandLabel}</span>
        </div>
      </div>
      <WashAppUpdate blocked={update.blocked} canReload={update.canReload} />
    </header>
    <main className="staff-main staff-access-main" ref={main}>
      <section className="staff-panel staff-access-panel" aria-labelledby={heading}>
        <h1 id={heading}>{title}</h1>
        {children}
      </section>
    </main>
  </div>
}

export function StaffLoginForm({ credential = 'password', busy = false, error, onSubmit, labels }) {
  const [edited, setEdited] = useState(false)
  const pin = credential === 'pin'

  return <form className="staff-access-form" onSubmit={onSubmit} aria-busy={busy}
    data-wash-update-blocked={edited} onInput={({ currentTarget }) => {
      setEdited(Boolean(currentTarget.elements.phone.value || currentTarget.elements[credential].value))
    }}>
    <label>{labels?.phone ?? 'Номер телефона'}
      <PhoneInput autoComplete="username" name="phone" required maxLength={40} disabled={busy} />
    </label>
    <label>{labels?.password ?? 'Пароль'}
      <input autoComplete="current-password" type="password" name={credential} required disabled={busy}
        {...(pin ? { inputMode: 'numeric', pattern: '[0-9]{6}', minLength: 6, maxLength: 6 } : {})} />
    </label>
    {error && <p className="staff-access-error" role="alert">{error}</p>}
    <button className="staff-access-submit" type="submit" disabled={busy}>
      {busy ? labels?.signingIn ?? 'Входим…' : labels?.signIn ?? 'Войти'}
    </button>
  </form>
}

export function StaffAccessStatus({ status, onRetry, labels }) {
  if (status === 'checking') return <p className="staff-access-message" role="status">{labels?.loading ?? 'Проверяем доступ…'}</p>

  return <div className="staff-access-retry">
    <p className="staff-access-message" role="alert">{status === 'denied'
      ? labels?.denied ?? 'Кабинет исполнителя недоступен. Уточните адрес у администратора.'
      : labels?.offline ?? 'Не удалось подключиться к CRM.'}</p>
    <button className="staff-text-button" type="button" onClick={onRetry}>{labels?.retry ?? 'Повторить'}</button>
  </div>
}
