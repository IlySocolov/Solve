import { useEffect, useId, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import './service-access.css'

export function ServiceAccess({ locked, canUnlockWithPin = true, onAction, theme }) {
  const [usePassword, setUsePassword] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const pinMode = locked && canUnlockWithPin && !usePassword

  async function action(name, fields) {
    if (pending.current) return
    pending.current = true
    setError('')
    setBusy(true)
    try {
      await onAction(name, fields)
    } catch (reason) {
      setError(reason.message)
      if (name === 'unlock') setPin('')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  function changePin(event) {
    const next = event.target.value.replace(/\D/g, '').slice(0, 4)
    setPin(next)
    if (next.length === 4) action('unlock', { pin: next })
  }

  function submit(event) {
    event.preventDefault()
    if (pinMode) {
      if (pin.length === 4) action('unlock', { pin })
      return
    }
    const form = new FormData(event.currentTarget)
    action('login', { login: form.get('login'), password: form.get('password') })
  }

  return (
    <div className="crm-access">
      {locked && <div className="crm-access-actions">
        {canUnlockWithPin && <button type="button" className="btn ghost" disabled={busy} onClick={() => {
          setUsePassword(pinMode)
          setError('')
          setPin('')
        }}>{pinMode ? 'Войти по логину и паролю' : 'Войти с коротким паролем'}</button>}
        <button type="button" className="btn ghost" disabled={busy} onClick={() => action('logout', {})}>
          <Icon name="logout" size={18} /> Выйти
        </button>
      </div>}
      <main className="crm-access-card crm-loading-region">
        <img className="crm-access-logo" src={theme === 'dark' ? '/brand/solve-logo-dark.svg' : '/brand/solve-logo.svg'}
          alt="SOLVE" width={188} height={50} />
        <h1 className={locked ? 'crm-access-title-locked' : undefined}>{locked ? 'Экран заблокирован' : 'Вход'}</h1>
        <form onSubmit={submit} key={pinMode ? 'pin' : 'login'}>
          {pinMode ? (
            <label className="crm-code-label">
              <span>Введите короткий пароль</span>
              <div className="crm-code">
                {[0, 1, 2, 3].map((index) => <span key={index} aria-hidden="true"
                  data-current={index === pin.length}>{pin[index] ? '•' : ''}</span>)}
                <input type="password" aria-label="Короткий пароль" autoComplete="off" autoFocus inputMode="numeric"
                  maxLength={4} value={pin} disabled={busy}
                  onChange={changePin} />
              </div>
            </label>
          ) : (
            <>
              <label>Логин
                <input name="login" type="text" autoComplete="username" required autoFocus disabled={busy} />
              </label>
              <label>Пароль
                <div className="crm-access-password">
                  <input name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" required disabled={busy} />
                  <button type="button" onClick={() => setShowPassword((visible) => !visible)}>{showPassword ? 'Скрыть' : 'Показать'}</button>
                </div>
              </label>
            </>
          )}
          <button className="btn solid crm-access-submit" type="submit" disabled={busy || (pinMode && pin.length !== 4)}>
            {pinMode ? 'Разблокировать' : 'Войти'}
          </button>
          {error && <p role="alert" className="crm-access-error">{error}</p>}
        </form>
        {busy && <CrmLoading mode="overlay" label="Проверка сеанса сервиса" />}
      </main>
    </div>
  )
}

export function ServiceProfile({ name, position, onAction, canLock = true, switchers = [], links = [] }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const panelId = useId()
  const profile = useRef(null)
  const trigger = useRef(null)

  useEffect(() => {
    if (!open) return
    const closeOutside = (event) => {
      if (!profile.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [open])

  function selectOption(onSelect) {
    setOpen(false)
    trigger.current?.focus()
    onSelect?.()
  }

  async function action(name) {
    setError('')
    setBusy(true)
    try {
      await onAction(name, {})
      setOpen(false)
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="crm-profile" ref={profile} onKeyDown={(event) => {
      if (!open || event.key !== 'Escape') return
      event.preventDefault()
      selectOption()
    }}>
      <button ref={trigger} type="button" className="crm-profile-trigger" aria-expanded={open} aria-controls={panelId}
        aria-label={[name, position, 'Настройки сеанса'].filter(Boolean).join(' · ')}
        onClick={() => setOpen((expanded) => !expanded)}>
        <span className="crm-profile-avatar">
          {busy ? <CrmLoading mode="inline" label="Обновление сеанса автосервиса" /> : <Icon name="user" size={17} />}
        </span>
        <span className="crm-profile-name" title={[name, position].filter(Boolean).join(' · ')}><strong>{name}</strong>{position && <small>{position}</small>}</span>
        <Icon className="crm-profile-chevron" name="chevDown" size={14} />
      </button>
      {open && (
        <div className="crm-profile-menu" id={panelId} role="group" aria-label="Настройки сеанса">
          {switchers.map(({ label, description, options }) => (
            <div key={label} className="crm-profile-switcher" role="group" aria-label={label}>
              <span className="crm-profile-switcher-title">{label}</span>
              {options.map(({ label: option, icon, active = false, onSelect }) => {
                if (!onSelect) return <div key={option} className="crm-profile-current" aria-current={active || undefined}>
                  <Icon name={icon} size={17} /><span>{option}</span>
                  {options.length > 1 && active && <Icon name="check" size={15} />}
                </div>
                return <button key={option} type="button" disabled={busy} aria-pressed={active} onClick={() => selectOption(onSelect)}>
                  <Icon name={icon} size={17} /><span>{option}</span>
                  {active && <Icon name="check" size={15} />}
                </button>
              })}
              {description && <small>{description}</small>}
            </div>
          ))}
          {links.map(({ label, icon, href }) => <a key={href} href={href} aria-disabled={busy || undefined} onClick={busy ? (event) => event.preventDefault() : undefined}>
            <Icon name={icon} size={17} />{label}
          </a>)}
          {canLock && <button type="button" disabled={busy} onClick={() => action('lock')}>
            <Icon name="lock" size={17} /> Заблокировать экран
          </button>}
          <button type="button" disabled={busy} onClick={() => action('logout')}>
            <Icon name="logout" size={17} /> Выйти
          </button>
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </div>
  )
}
