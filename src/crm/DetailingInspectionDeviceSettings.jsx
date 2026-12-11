import { useEffect, useState } from 'react'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import Hero from '../components/Hero.jsx'
import Icon from '../components/Icon.jsx'
import { minimumPasswordLength } from '../../shared/password-policy.mjs'
import { api } from './data.js'
import PhoneInput from './PhoneInput.jsx'

const accountPath = '/inspection-device/account'

export default function DetailingInspectionDeviceSettings({ onBack, canShowPassword = false }) {
  const [account, setAccount] = useState(null)
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  const [savedPassword, setSavedPassword] = useState(null)
  const [readingPassword, setReadingPassword] = useState(false)
  const loading = !account && !message

  useEffect(() => {
    const controller = new AbortController()
    api(accountPath, { signal: controller.signal }).then((record) => {
      if (controller.signal.aborted) return
      setAccount(record)
      setPhone(record.phone ?? '')
    }).catch((error) => {
      if (!controller.signal.aborted) setMessage({ error: true, text: error.message })
    })
    return () => controller.abort()
  }, [attempt])

  async function save(event) {
    event.preventDefault()
    if (saving || readingPassword || !account) return
    setSaving(true)
    setSavedPassword(null)
    setMessage(null)
    try {
      const record = await api(accountPath, { method: 'PUT', body: { phone, ...(password && { password }) } })
      setAccount(record)
      setPhone(record.phone ?? '')
      setPassword('')
      setMessage({ text: 'Вспомогательный аккаунт сохранён' })
    } catch (error) {
      setMessage({ error: true, text: error.message })
    } finally {
      setSaving(false)
    }
  }

  async function togglePassword() {
    if (savedPassword !== null) {
      setSavedPassword(null)
      return
    }
    setReadingPassword(true)
    setMessage(null)
    try {
      const { password } = await api(`${accountPath}/password`, { cache: 'no-store' })
      if (password === null) {
        setAccount((previous) => ({ ...previous, passwordAvailable: false }))
      } else {
        setSavedPassword(password)
      }
    } catch (error) {
      setMessage({ error: true, text: error.message })
    } finally {
      setReadingPassword(false)
    }
  }

  return <>
    <Hero title="Вспомогательный аккаунт" actions={<button type="button" className="btn ghost" onClick={onBack}>
      <Icon name="chevLeft" size={17} />К настройкам
    </button>} />
    <section className="crm-panel crm-inspection-device-settings crm-loading-region">
      {account && <form className="crm-record-form crm-inspection-device-form" onSubmit={save} aria-label="Вход сотрудника для осмотра">
        <label>Номер телефона
          <PhoneInput name="phone" value={phone} required disabled={saving} onChange={(event) => setPhone(event.target.value)} />
        </label>
        <label>Пароль
          <input name="password" type="password" autoComplete="new-password" required={!account.phone} disabled={saving}
            minLength={minimumPasswordLength} maxLength={256}
            placeholder={account.phone ? 'Новый пароль' : undefined} value={password}
            onChange={(event) => setPassword(event.target.value)} />
        </label>
        <button type="submit" className="btn solid" disabled={saving || readingPassword}>Сохранить аккаунт</button>
      </form>}
      {canShowPassword && account?.phone && account.passwordAvailable !== undefined && (
        <div className="crm-inspection-device-password">
          {account.passwordAvailable ? <>
            <button type="button" className="btn ghost" disabled={saving || readingPassword} onClick={togglePassword}
              aria-expanded={savedPassword !== null}>
              {readingPassword ? 'Загрузка пароля…' : savedPassword === null ? 'Показать пароль' : 'Скрыть пароль'}
            </button>
            {savedPassword !== null && <output aria-label="Сохранённый пароль">{savedPassword}</output>}
          </> : <p>Введите и сохраните пароль, чтобы его можно было посмотреть здесь.</p>}
        </div>
      )}
      {message && (!message.error ? <p className="crm-settings-status" role="status">{message.text}</p>
        : account ? <CrmErrorNotice message={message.text} onDismiss={() => setMessage(null)} />
          : <><p role="alert">{message.text}</p><button type="button" className="btn ghost" onClick={() => {
            setMessage(null)
            setAttempt((previous) => previous + 1)
          }}>Повторить</button></>)}
      {(saving || loading) && <CrmLoading mode="overlay" label={saving ? 'Сохранение аккаунта' : 'Загрузка аккаунта'} />}
    </section>
  </>
}
