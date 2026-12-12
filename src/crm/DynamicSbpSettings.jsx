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
  tochka: { label: 'Точка Банк', account: 'merchantId', accountLabel: 'Идентификатор торговой точки (merchantId)', accountMax: 12,
    secret: 'accessToken', secretLabel: 'Токен API Точки', secretMax: 8192,
    extra: [
      { name: 'account', label: 'Расчётный счёт торговой точки', pattern: '[0-9]{20}', maxLength: 20, inputMode: 'numeric' },
      { name: 'bic', label: 'БИК банка', pattern: '[0-9]{9}', maxLength: 9, inputMode: 'numeric' },
    ],
    help: 'Укажите реквизиты торговой точки СБП из Точки. Токену нужны права ReadSBPData и EditSBPData.' },
  sber: { label: 'Сбер', account: 'username', accountLabel: 'Логин API интернет-эквайринга', accountMax: 30,
    secret: 'password', secretLabel: 'Пароль API интернет-эквайринга', secretMax: 36,
    help: 'Укажите логин и пароль платёжного шлюза Сбера с подключённой оплатой через СБП.' },
  vtb: { label: 'ВТБ', account: 'clientId', accountLabel: 'Идентификатор API (client_id)', accountMax: 121,
    secret: 'clientSecret', secretLabel: 'Секрет API (client_secret)', secretMax: 512,
    extra: [{ name: 'merchantId', label: 'Идентификатор ресурса (Merchant-Authorization)', maxLength: 128, optional: true }],
    help: 'Укажите реквизиты API СБП ВТБ. Если ВТБ выдал несколько ресурсов, укажите идентификатор нужного.' },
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
    const extra = Object.fromEntries((fields.extra ?? []).map(({ name }) => [name, form.get(name).trim()]))
    void update('', 'PATCH', { provider, [fields.account]: form.get(fields.account).trim(), [fields.secret]: form.get(fields.secret),
      ...extra,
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
          required maxLength={fields.secretMax ?? 255} disabled={locked} />
      </label>
      {(fields.extra ?? []).map(({ name, label, pattern, maxLength, inputMode, optional }) => <label key={name} className="branch-plugin-field">
        {label}
        <input key={`${provider}:${connection?.[name] ?? ''}`} name={name}
          defaultValue={editingConnection ? connection?.[name] ?? '' : ''} autoComplete="off"
          pattern={pattern} maxLength={maxLength} inputMode={inputMode} required={!optional} disabled={locked} />
      </label>)}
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
