import { useRef, useState } from 'react'
import CrmSelect from '../components/CrmSelect.jsx'
import { api } from './data.js'

const endpoint = '/branch-plugins/sbp/checkout'
const providers = {
  tbank: { label: 'Т-Банк', account: 'terminalKey', accountLabel: 'Идентификатор терминала', accountMax: 64,
    secret: 'password', secretLabel: 'Пароль терминала', help: 'Укажите реквизиты терминала интернет-эквайринга с подключённой СБП.' },
  yookassa: { label: 'ЮKassa', account: 'shopId', accountLabel: 'Идентификатор магазина (shopId)', accountMax: 32,
    secret: 'secretKey', secretLabel: 'Секретный ключ', help: 'Укажите идентификатор магазина и ключ API из личного кабинета ЮKassa.' },
  alfa: { label: 'Альфа-Банк', account: 'username', accountLabel: 'Логин API магазина', accountMax: 64,
    secret: 'password', secretLabel: 'Пароль API магазина', help: 'Укажите логин и пароль API интернет-эквайринга с активированной СБП.' },
}

export default function DynamicSbpSettings({ connection, onChanged }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [selectedProvider, setSelectedProvider] = useState(null)
  const working = useRef(false)
  const password = useRef(null)
  const savedProvider = connection?.configured ? connection.provider ?? 'tbank' : null
  const provider = selectedProvider ?? savedProvider ?? ''
  const fields = Object.hasOwn(providers, provider) ? providers[provider] : null
  const editingConnection = Boolean(fields && provider === savedProvider)
  const locked = busy || Boolean(connection?.pending)

  async function update(suffix, method, body, notice) {
    if (working.current) return
    working.current = true
    setBusy(true)
    setMessage('')
    setError('')
    try {
      const details = await api(endpoint + suffix, { method, body })
      if (password.current) password.current.value = ''
      await onChanged(details)
      if (method === 'PATCH') setSelectedProvider(null)
      setMessage(notice)
    } catch (reason) {
      setError(reason.message || 'Не удалось изменить подключение к СБП.')
      if (suffix === '/check') await onChanged().catch(() => {})
    } finally {
      working.current = false
      setBusy(false)
    }
  }

  function save(event) {
    event.preventDefault()
    if (!fields || locked) return
    const form = new FormData(event.currentTarget)
    void update('', 'PATCH', { provider, [fields.account]: form.get(fields.account), [fields.secret]: form.get(fields.secret),
      sellerInn: form.get('sellerInn') }, 'Подключение сохранено.')
  }

  return <form className="branch-plugin-form" aria-label="Динамическая оплата по СБП" aria-busy={busy} onSubmit={save}>
    <h3>Динамическая оплата</h3>
    <label className="branch-plugin-field">
      Провайдер СБП
      <CrmSelect value={provider} disabled={locked} onChange={(event) => {
        setSelectedProvider(event.target.value)
        setError('')
        setMessage('')
      }}>
        <option value="">Выберите провайдера</option>
        {Object.entries(providers).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
      </CrmSelect>
    </label>
    {savedProvider && <p role="status">{providers[savedProvider]?.label} · {connection.ready ? 'подключение проверено' : 'нужна проверка подключения'}</p>}
    {fields && <>
      <p>{fields.help}</p>
      {savedProvider && !editingConnection && <p>Сохранение заменит действующее подключение.</p>}
      <label className="branch-plugin-field">
        {fields.accountLabel}
        <input key={`${provider}:${connection?.[fields.account] ?? ''}`} name={fields.account}
          defaultValue={editingConnection ? connection?.[fields.account] ?? '' : ''}
          autoComplete="off" required maxLength={fields.accountMax} disabled={locked} />
      </label>
      <label className="branch-plugin-field">
        {fields.secretLabel}
        <input key={provider} ref={password} name={fields.secret} type="password" autoComplete="new-password"
          required maxLength={255} disabled={locked} />
      </label>
      <label className="branch-plugin-field">
        ИНН продавца
        <input key={connection?.sellerInn} name="sellerInn" defaultValue={connection?.sellerInn ?? ''}
          inputMode="numeric" required pattern="[0-9]{10}|[0-9]{12}" maxLength={12} disabled={locked} />
      </label>
      <div className="branch-plugin-actions">
        <button type="submit" className="btn solid" disabled={locked}>Сохранить подключение</button>
        {editingConnection && <button type="button" className="btn ghost" disabled={busy}
          onClick={() => void update('/check', 'POST', {}, 'Подключение проверено.')}>Проверить подключение</button>}
        {editingConnection && <button type="button" className="btn ghost" disabled={locked}
          onClick={() => void update('', 'PATCH', { disconnect: true }, 'Подключение отключено.')}>Отключить провайдера</button>}
      </div>
    </>}
    {connection?.pending && <p>Дождитесь завершения активных платежей перед изменением подключения.</p>}
    {message && <p role="status">{message}</p>}
    {error && <p className="branch-plugin-error" role="alert">{error}</p>}
  </form>
}
