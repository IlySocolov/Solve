import { useEffect, useRef, useState } from 'react'
import CrmLoading from '../components/CrmLoading.jsx'
import CrmSelect from '../components/CrmSelect.jsx'
import Icon from '../components/Icon.jsx'
import { api } from './data.js'
import './service-telephony-settings.css'

const sampleLimit = 5
const dateTime = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short' })

const sources = {
  numbers: ['numbers', 'Номера', [
    ['number', 'Номер'], ['applicationName', 'Приложение'], ['applicationId', 'ID приложения'], ['type', 'Тип'],
    ['region', 'Регион'], ['incomingCalls', 'Входящие'], ['outgoingCalls', 'Исходящие'],
  ]],
  calls: ['calls', 'История звонков', [
    ['id', 'ID звонка'], ['from', 'От кого'], ['to', 'Кому'], ['startedAt', 'Начало', true], ['endedAt', 'Окончание', true],
    ['direction', 'Направление'], ['status', 'Статус'], ['service', 'Сервис'], ['durationSeconds', 'Длительность, сек.'],
    ['talkSeconds', 'Разговор, сек.'], ['recording', 'Запись разговора'],
  ]],
  sip: ['sips', 'Пользователи SIP', [
    ['id', 'ID пользователя'], ['name', 'Имя'], ['username', 'Имя для входа'], ['displayNumber', 'Отображаемый номер'],
  ]],
  numberSettings: ['numberSettings', 'Настройки номеров', [
    ['number', 'Номер'], ['recordingEnabled', 'Запись разговоров'], ['forwardingType', 'Переадресация'],
    ['transcriptionEnabled', 'Транскрибация'], ['speechAnalyticsEnabled', 'Речевая аналитика'], ['error', 'Причина ошибки'],
  ]],
}

const accessStatuses = {
  available: ['Доступно', 'green'], partial: ['Частичный доступ', 'amber'], forbidden: ['Нет прав', 'red'],
  unauthorized: ['Ключ отклонён', 'red'], error: ['Ошибка проверки', 'red'], skipped: ['Пропущено', 'neutral'],
}

const authenticationStatuses = {
  verified: 'Доступ к API подтверждён.',
  invalid: 'МТС Exolve отклонил API-ключ. Проверьте его и повторите проверку.',
  unverified: 'Доступ к API не удалось подтвердить. Причины указаны в результатах проверок.',
}

function displayDate(value) {
  const date = new Date(value)
  return value && Number.isFinite(date.getTime()) ? dateTime.format(date) : ''
}

function displayValue(value, isDate) {
  if (isDate) return displayDate(value)
  if (typeof value === 'boolean') return value ? 'Да' : 'Нет'
  return typeof value === 'string' || typeof value === 'number' ? value : ''
}

function callbackAddress(value) {
  if (typeof value !== 'string') return ''
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash ? value : ''
  } catch {
    return ''
  }
}

function redactSecret(value, secret) {
  return secret && typeof value === 'string' ? value.replaceAll(secret, '••••') : value
}

function inspectionResult(result, secret) {
  if (!result) return null
  const redact = (value) => redactSecret(value, secret)
  const entries = Array.isArray(result.capabilities) ? result.capabilities : []
  return {
    authentication: Object.hasOwn(authenticationStatuses, result.authentication) ? result.authentication : 'unverified',
    period: [displayDate(result.period?.from), displayDate(result.period?.to)].filter(Boolean).join(' — '),
    capabilities: entries.filter(({ id }) => Object.hasOwn(sources, id)).map(({ id, status, count, total, error, fields: discovered }) => {
      const [source, title, fields] = sources[id]
      const rows = Array.isArray(result[source]) ? result[source].slice(0, sampleLimit) : []
      return {
        id, title, count, total, status: Object.hasOwn(accessStatuses, status) ? status : 'error',
        error: redact(typeof error === 'string' ? error : error?.message),
        fields: Array.isArray(discovered)
          ? [...new Set(discovered.filter((field) => typeof field === 'string' && field && (!secret || !field.includes(secret))))] : [],
        sample: rows.map((row) => fields.map(([field, label, isDate]) => [label, redact(displayValue(row?.[field], isDate))])
          .filter(([, value]) => value !== '')).filter((row) => row.length),
      }
    }),
  }
}

function savedConnection(response, inspection) {
  return {
    configured: response.configured === true,
    connectedAt: displayDate(response.connectedAt),
    inspection,
  }
}

function CallNotificationSettings() {
  const address = useRef(null)
  const [webhook, setWebhook] = useState(null)
  const [copyStatus, setCopyStatus] = useState('')
  const [error, setError] = useState('')
  const [loadAttempt, setLoadAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    api('/telephony/exolve/events/settings', { signal: controller.signal, cache: 'no-store' })
      .then(({ callbackUrl, lastEvent }) => {
        if (!controller.signal.aborted) setWebhook({
          url: callbackAddress(callbackUrl),
          lastReceivedAt: lastEvent === undefined ? null : displayDate(lastEvent?.receivedAt),
        })
      })
      .catch((reason) => { if (!controller.signal.aborted) setError(requestError(reason)) })
    return () => controller.abort()
  }, [loadAttempt])

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(webhook.url)
      setCopyStatus('Адрес скопирован.')
    } catch {
      address.current?.focus()
      address.current?.select()
      setCopyStatus('Адрес выделен. Скопируйте его вручную.')
    }
  }

  return <section className="crm-telephony-webhook" aria-labelledby="crm-telephony-webhook-title">
    <h3 id="crm-telephony-webhook-title">Уведомления о звонках</h3>
    {!webhook && !error && <CrmLoading mode="inline" label="Загрузка адреса уведомлений" />}
    {error && <div className="crm-telephony-inspection-actions">
      <p className="crm-telephony-inspection-error" role="alert">{error}</p>
      <button type="button" className="btn ghost" onClick={() => {
        setError('')
        setLoadAttempt((attempt) => attempt + 1)
      }}>Повторить</button>
    </div>}
    {webhook?.url && <>
      <div className="crm-telephony-webhook-address">
        <label>URL уведомлений
          <input ref={address} value={webhook.url} readOnly autoComplete="off" spellCheck={false} />
        </label>
        <button type="button" className="btn ghost" onClick={copyAddress}>Скопировать</button>
      </div>
      {copyStatus && <p className="crm-telephony-webhook-note" role="status">{copyStatus}</p>}
      <p className="crm-telephony-webhook-note">В настройках приложения Exolve откройте «Уведомления о событиях»,
        нажмите «Добавить URL» и сохраните адрес для событий входящих звонков.{' '}
        <a href="https://docs.exolve.ru/docs/ru/instructions/events/" target="_blank" rel="noopener noreferrer">Инструкция Exolve</a>
      </p>
      {webhook.lastReceivedAt !== null && <p className="crm-telephony-webhook-note" role="status">{webhook.lastReceivedAt
        ? `Последнее событие получено ${webhook.lastReceivedAt}` : 'Ожидаем первое событие от Exolve.'}</p>}
    </>}
    {webhook && !webhook.url && <p className="crm-telephony-webhook-note">Публичный HTTPS-адрес для уведомлений ещё не настроен.</p>}
  </section>
}

const browserCallingStatuses = {
  idle: ['Не подключено', 'neutral'],
  connecting: ['Подключение…', 'amber'],
  ready: ['Подключено', 'green'],
  error: ['Ошибка подключения', 'red'],
}

function BrowserCallingSettings({ status, error, connect, disconnect }) {
  const [formError, setFormError] = useState('')
  const connecting = status === 'connecting'
  const canDisconnect = connecting || status === 'ready'
  const [label, tone] = browserCallingStatuses[status] ?? browserCallingStatuses.idle

  async function submit(event) {
    event.preventDefault()
    if (canDisconnect) return
    const { elements } = event.currentTarget
    const login = elements.namedItem('sipLogin').value.trim()
    const passwordInput = elements.namedItem('sipPassword')
    const password = passwordInput.value
    passwordInput.value = ''
    if (!login || !password) {
      setFormError('Укажите логин и пароль SIP.')
      return
    }
    setFormError('')
    try { await connect({ login, password }) }
    catch (reason) {
      if (reason?.name !== 'AbortError') setFormError('Не удалось подключить звонки в браузере.')
    }
  }

  async function stop() {
    setFormError('')
    try { await disconnect() }
    catch { setFormError('Не удалось отключить звонки в браузере.') }
  }

  const message = (status === 'error' && typeof error === 'string' && error) || formError

  return <section className="crm-telephony-browser-calling" aria-labelledby="crm-telephony-browser-calling-title">
    <div className="crm-telephony-capability-heading">
      <h3 id="crm-telephony-browser-calling-title">Звонки в браузере</h3>
      <span className={`crm-badge ${tone}`} role="status">{label}</span>
    </div>
    <p className="crm-telephony-capability-note">Используйте логин и пароль SIP из МТС Exolve. Подключение действует в этой вкладке.</p>
    {canDisconnect ? <div className="crm-telephony-inspection-actions">
      <button type="button" className="btn ghost" onClick={stop}>{connecting ? 'Отменить подключение' : 'Отключить'}</button>
    </div> : <form className="crm-record-form crm-telephony-browser-form" onSubmit={submit} autoComplete="off">
      <label>Логин SIP
        <input name="sipLogin" required autoComplete="off" autoCapitalize="none" spellCheck={false} />
      </label>
      <label>Пароль SIP
        <input type="password" name="sipPassword" required autoComplete="off" autoCapitalize="none" spellCheck={false} />
      </label>
      <div className="crm-telephony-inspection-actions"><button type="submit" className="btn solid">Подключить</button></div>
    </form>}
    {message && <p className="crm-telephony-inspection-error" role="alert">{message}</p>}
  </section>
}

function requestError(reason) {
  if (reason.status) return reason.message
  return reason.cause?.name === 'TimeoutError' ? 'Срок ожидания ответа сервиса истёк.'
    : 'Не удалось получить ответ от сервиса. Проверьте подключение и повторите попытку.'
}

function InspectionResults({ result, title }) {
  return <section className="crm-telephony-inspection-results" aria-label={title}>
    <h3>{title}</h3>
    <p role="status" className={`crm-telephony-inspection-summary ${result.authentication}`}>
      {authenticationStatuses[result.authentication]}
    </p>
    <ul className="crm-telephony-capabilities">
      {result.capabilities.map(({ id, title, status, count, total, error, fields, sample }) => {
        const [label, tone] = accessStatuses[status]
        const available = total ?? count
        return <li key={id}>
          <div className="crm-telephony-capability-heading">
            <h3>{title}</h3>
            <span className={`crm-badge ${tone}`}>{label}</span>
          </div>
          {id === 'calls' && result.period && <p className="crm-telephony-capability-note">Период {result.period}</p>}
          {error && <p className="crm-telephony-capability-note">{error}</p>}
          {Number.isInteger(count) && count === 0 && !error && <p className="crm-telephony-capability-note">Данных за проверку нет.</p>}
          {fields.length > 0 && <details className="crm-telephony-capability-fields">
            <summary>Поля API ({fields.length})</summary>
            <ul>{fields.map((field) => <li key={field}><code>{field}</code></li>)}</ul>
          </details>}
          {sample.length > 0 && <details className="crm-telephony-capability-sample">
            <summary>Примеры записей ({sample.length}{available > sample.length ? ` из ${available}` : ''})</summary>
            <ul>
              {sample.map((row, index) => <li key={index}><dl>
                {row.map(([field, value]) => <div key={field}><dt>{field}</dt><dd>{value}</dd></div>)}
              </dl></li>)}
            </ul>
          </details>}
        </li>
      })}
    </ul>
  </section>
}

function ProviderConnection({ provider, connection, action, error, message, onChange, onSubmit, onDisconnect }) {
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)
  const busy = Boolean(action)
  const configured = connection?.configured === true
  const connectedAt = displayDate(connection?.connectedAt)
  const capabilities = connection?.capabilities ?? []

  function submit(event) {
    event.preventDefault()
    const form = event.currentTarget
    const credentials = Object.fromEntries(provider.credentials.map(({ name }) => [name, form.elements.namedItem(name).value.trim()]))
    void onSubmit(credentials).then((saved) => { if (saved) form.reset() })
  }

  async function disconnect() {
    if (await onDisconnect()) setConfirmDisconnect(false)
  }

  return <>
    {provider.help && <p className="crm-telephony-provider-help">{provider.help}</p>}
    {provider.supportsRecordings && <p className="crm-telephony-provider-help">
      Для прослушивания записей в журнале подключите запись разговоров в кабинете провайдера и разрешите доступ к аудио через API.
    </p>}
    {provider.docs?.length > 0 && <ul className="crm-telephony-provider-docs" aria-label="Документация провайдера">
      {provider.docs.map(({ label, url }) => <li key={url}>
        <a href={url} target="_blank" rel="noopener noreferrer">{label}</a>
      </li>)}
    </ul>}
    <div className="crm-telephony-connection-status" role="status">
      <span className={`crm-badge ${configured ? 'green' : 'neutral'}`}>{configured ? 'Подключено' : 'Не подключено'}</span>
      {connectedAt && <span>Реквизиты сохранены {connectedAt}</span>}
      {message && <span>{message}</span>}
    </div>
    {configured && capabilities.length > 0 && <ul className="crm-telephony-capabilities" aria-label="Доступные данные">
      {capabilities.map(({ id, label, status }) => {
        const [access, tone] = accessStatuses[status] ?? accessStatuses.error
        return <li key={id}>
          <div className="crm-telephony-capability-heading">
            <h3>{label}</h3><span className={`crm-badge ${tone}`}>{access}</span>
          </div>
        </li>
      })}
    </ul>}
    <form key={String(configured)} className="crm-record-form crm-telephony-provider-form" onSubmit={submit} autoComplete="off" aria-busy={busy}>
      {provider.credentials.map(({ name, label, type, options, required = true, placeholder, maxLength }) => <label key={name}>{label}
        {options ? <CrmSelect name={name} defaultValue="" required={required} disabled={busy} onChange={onChange}>
          <option value="" disabled={required}>Выберите значение</option>
          {options.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </CrmSelect> : <input name={name} type={type === 'text' ? 'text' : 'password'} required={required} maxLength={maxLength ?? 1024}
          placeholder={placeholder} autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={busy} onChange={onChange} />}
      </label>)}
      <div className="crm-telephony-inspection-actions">
        <button type="submit" className="btn solid" disabled={busy}>
          {action === 'inspect' ? 'Проверяем подключение…' : configured ? 'Проверить и заменить реквизиты' : 'Проверить и подключить'}
        </button>
        {configured && !confirmDisconnect && <button type="button" className="btn ghost" disabled={busy}
          onClick={() => setConfirmDisconnect(true)}>Отключить</button>}
      </div>
      {configured && confirmDisconnect && <div className="crm-telephony-inspection-actions crm-telephony-provider-confirm">
        <span>Отключить {provider.label}?</span>
        <button type="button" className="btn solid" disabled={busy} onClick={disconnect}>Отключить</button>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => setConfirmDisconnect(false)}>Отмена</button>
      </div>}
      {error && <p className="crm-telephony-inspection-error" role="alert">{error}</p>}
    </form>
  </>
}

function OutboundAccountSettings({ provider, accountId, disabled, onChanged }) {
  const [settings, setSettings] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [formKey, setFormKey] = useState(0)
  const [saving, setSaving] = useState(false)
  const request = useRef(null)
  const path = `/telephony/providers/${encodeURIComponent(provider.id)}/outbound/${encodeURIComponent(accountId)}`

  useEffect(() => {
    const controller = new AbortController()
    api(path, { signal: controller.signal, cache: 'no-store' })
      .then((response) => { if (!controller.signal.aborted) setSettings(response) })
      .catch((reason) => { if (!controller.signal.aborted) setLoadError(requestError(reason)) })
    return () => {
      controller.abort()
      request.current?.abort()
    }
  }, [path, attempt])

  async function update(method, body) {
    if (disabled || request.current) return
    const controller = new AbortController()
    request.current = controller
    setSaving(true)
    setError('')
    setMessage('')
    try {
      const response = await api(path, { method, signal: controller.signal, cache: 'no-store', ...(body && { body }) })
      if (controller.signal.aborted) return
      setSettings(response)
      setFormKey((key) => key + 1)
      setMessage(method === 'DELETE' ? 'Настройки удалены.' : 'Настройки сохранены.')
      onChanged?.()
    } catch (reason) {
      if (!controller.signal.aborted) {
        const secrets = provider.outboundFields.filter(({ type }) => type === 'password').map(({ name }) => body?.fields?.[name] ?? '')
        setError(secrets.reduce(redactSecret, requestError(reason)))
      }
    } finally {
      request.current = null
      if (!controller.signal.aborted) setSaving(false)
    }
  }

  function submit(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const fields = Object.fromEntries(provider.outboundFields.map(({ name }) => [name, String(values.get(name) ?? '').trim()]))
    void update('PUT', { fields, preferred: values.has('preferred') })
  }

  if (!settings) return loadError ? <div className="crm-telephony-inspection-actions">
    <p className="crm-telephony-inspection-error" role="alert">{loadError}</p>
    <button type="button" className="btn ghost" disabled={disabled} onClick={() => {
      setLoadError('')
      setAttempt((next) => next + 1)
    }}>Повторить</button>
  </div> : <CrmLoading mode="inline" label="Загрузка настроек исходящих звонков" />

  const locked = disabled || saving
  return <form key={formKey} className="crm-record-form crm-telephony-provider-form" onSubmit={submit} autoComplete="off" aria-busy={saving}>
    {provider.outboundFields.map(({ name, label, type, required = true, maxLength, hint }) => {
      const secret = type === 'password'
      const saved = secret && settings.savedSecrets?.includes(name)
      return <label key={name}>{label}
        <input type={secret ? 'password' : 'text'} name={name} defaultValue={secret ? '' : settings.fields?.[name] ?? ''}
          required={required && !saved} maxLength={maxLength ?? 1024} placeholder={saved ? 'Сохранено' : undefined}
          autoComplete={secret ? 'new-password' : 'off'} autoCapitalize="none" spellCheck={false} disabled={locked} />
        {hint && <small>{hint}</small>}
      </label>
    })}
    <label className="crm-telephony-outbound-default">
      <input type="checkbox" name="preferred" defaultChecked={settings.preferred === true} disabled={locked} />
      Использовать для звонков из карточек клиента и заказа
    </label>
    <div className="crm-telephony-inspection-actions">
      <button type="submit" className="btn solid" disabled={locked}>Сохранить настройки звонков</button>
      {settings.configured && <button type="button" className="btn ghost" disabled={locked} onClick={() => void update('DELETE')}>Удалить настройки звонков</button>}
    </div>
    {message && <p className="crm-telephony-capability-note" role="status">{message}</p>}
    {error && <p className="crm-telephony-inspection-error" role="alert">{error}</p>}
  </form>
}

function OutboundProviderSettings({ provider, accounts, disabled, onChanged }) {
  const [selectedAccount, setSelectedAccount] = useState('')
  const accountId = accounts.some(({ id }) => id === selectedAccount) ? selectedAccount : accounts.length === 1 ? accounts[0].id : ''
  return <section className="crm-telephony-outbound-calling" aria-labelledby="crm-telephony-outbound-title">
    <div className="crm-telephony-capability-heading"><h3 id="crm-telephony-outbound-title">Исходящие звонки</h3></div>
    <p className="crm-telephony-capability-note">Сотрудник принимает вызов на рабочей линии по настройкам АТС.</p>
    {accounts.length > 0 ? <label className="crm-telephony-provider-select">Учётная запись сотрудника
      <CrmSelect value={accountId} disabled={disabled} onChange={(event) => setSelectedAccount(event.target.value)}>
        <option value="" disabled>Выберите сотрудника</option>
        {accounts.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </CrmSelect>
    </label> : <p className="crm-telephony-capability-note">В филиале нет учётных записей с доступом к звонкам.</p>}
    {accountId && <OutboundAccountSettings key={accountId} provider={provider} accountId={accountId} disabled={disabled} onChanged={onChanged} />}
  </section>
}

const exolve = { id: 'exolve', label: 'МТС Exolve' }

export default function ServiceTelephonySettings({ onTelephonyConnectionChange, browserCalling }) {
  const [selectedProvider, setSelectedProvider] = useState(null)
  const [connection, setConnection] = useState(null)
  const [catalog, setCatalog] = useState(null)
  const [catalogError, setCatalogError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [action, setAction] = useState('')
  const [failedInspection, setFailedInspection] = useState(null)
  const [error, setError] = useState('')
  const [refreshMessage, setRefreshMessage] = useState('')
  const request = useRef(null)
  const providers = [exolve, ...(catalog?.providers ?? [])]
  const providerId = selectedProvider ?? (connection?.configured ? 'exolve'
    : providers.find(({ id }) => catalog?.connections[id]?.configured)?.id ?? '')
  const provider = providers.find(({ id }) => id === providerId)
  const isExolve = providerId === exolve.id
  const currentConnection = isExolve ? connection : catalog?.connections[providerId]
  const busy = Boolean(action)
  const refreshing = action === 'refresh'

  useEffect(() => {
    const controller = new AbortController()
    api('/telephony/exolve/connection', { signal: controller.signal, cache: 'no-store' })
      .then((response) => {
        if (!controller.signal.aborted) setConnection(savedConnection(response, inspectionResult(response.inspection)))
      })
      .catch((reason) => { if (!controller.signal.aborted) setLoadError(requestError(reason)) })
    api('/telephony/providers', { signal: controller.signal, cache: 'no-store' })
      .then(({ providers, connections, outboundAccounts }) => {
        if (!controller.signal.aborted) setCatalog({
          providers: providers.filter(({ id }) => id !== exolve.id),
          connections: connections ?? {},
          outboundAccounts: outboundAccounts ?? [],
        })
      })
      .catch((reason) => { if (!controller.signal.aborted) setCatalogError(requestError(reason)) })
    return () => {
      controller.abort()
      request.current?.abort()
    }
  }, [loadAttempt])

  function selectProvider(event) {
    setSelectedProvider(event.target.value)
    setError('')
    setRefreshMessage('')
    setFailedInspection(null)
  }

  function retryLoad() {
    setCatalogError('')
    setLoadError('')
    setLoadAttempt((attempt) => attempt + 1)
  }

  async function updateProvider(nextAction, credentials) {
    if (request.current || !provider || isExolve) return false
    const controller = new AbortController()
    request.current = controller
    setAction(nextAction)
    setError('')
    setRefreshMessage('')
    const disconnect = nextAction === 'disconnect'
    const refresh = nextAction === 'refresh'
    try {
      const saved = await api(`/telephony/providers/${encodeURIComponent(provider.id)}/connection`, {
        signal: controller.signal, cache: 'no-store', method: disconnect ? 'DELETE' : 'POST',
        ...(!disconnect && { body: refresh ? { refresh: true } : { credentials } }),
      })
      if (controller.signal.aborted) return false
      if (saved.configured !== !disconnect) {
        setError('Сервис не подтвердил изменение подключения. Проверьте текущее состояние.')
        return false
      }
      setCatalog((current) => ({ ...current, connections: { ...current.connections, [provider.id]: saved } }))
      if (refresh) setRefreshMessage('Доступные данные обновлены.')
      onTelephonyConnectionChange?.()
      return true
    } catch (reason) {
      if (!controller.signal.aborted) {
        const message = Object.values(credentials ?? {}).reduce(redactSecret, requestError(reason))
        setError(message)
      }
      return false
    } finally {
      request.current = null
      if (!controller.signal.aborted) setAction('')
    }
  }

  function inspect(event) {
    event.preventDefault()
    const input = event.currentTarget.elements.namedItem('apiKey')
    const apiKey = input.value.trim()
    if (!apiKey) {
      setError('Введите API-ключ.')
      input.focus()
      return
    }
    return checkConnection(apiKey, input)
  }

  async function checkConnection(apiKey, input) {
    if (request.current) return
    const refresh = !input
    const controller = new AbortController()
    request.current = controller
    setAction(refresh ? 'refresh' : 'inspect')
    setError('')
    setRefreshMessage('')
    setFailedInspection(null)
    try {
      const path = refresh ? '/telephony/exolve/connection/refresh' : '/telephony/exolve/inspect'
      const response = await api(path, {
        method: 'POST', signal: controller.signal, cache: 'no-store', ...(input && { body: { apiKey } }),
      })
      if (controller.signal.aborted) return
      const inspection = inspectionResult(response.inspection, apiKey)
      if (inspection?.authentication === 'verified' && response.configured && (!refresh || response.refreshed)) {
        if (input) input.value = ''
        setConnection(savedConnection(response, inspection))
        if (refresh) setRefreshMessage('Доступные данные обновлены.')
        onTelephonyConnectionChange?.()
      } else if (inspection && inspection.authentication !== 'verified') {
        setFailedInspection({ result: inspection, title: refresh ? 'Проверка сохранённого ключа' : 'Проверка нового ключа' })
        if (refresh) setError(authenticationStatuses[inspection.authentication])
      } else setError(refresh ? 'Не удалось обновить доступные данные. Повторите проверку.'
        : 'Не удалось сохранить подключение. Повторите проверку.')
    } catch (reason) {
      if (controller.signal.aborted) return
      setError(redactSecret(requestError(reason), apiKey))
    } finally {
      request.current = null
      if (!controller.signal.aborted) setAction('')
    }
  }

  return <section className="crm-panel crm-telephony-settings">
    <div className="crm-panel-heading"><h2>Подключение</h2></div>
    <div className="crm-telephony-provider-row">
      <label className="crm-telephony-provider-select">Провайдер
        <CrmSelect value={providerId} onChange={selectProvider} disabled={busy}>
          <option value="" disabled>Выберите провайдера</option>
          {providers.map(({ id, label }) => {
            const connected = id === exolve.id ? connection?.configured : catalog?.connections[id]?.configured
            return <option key={id} value={id} data-connected={connected || undefined}
              aria-label={connected ? `${label}, подключено` : undefined}>{label}
              {connected && <span className="crm-telephony-provider-connected" aria-hidden="true"><Icon name="check" size={13} /></span>}
            </option>
          })}
        </CrmSelect>
      </label>
      {currentConnection?.configured && <button type="button" className="btn ghost crm-telephony-provider-refresh"
        title="Обновить данные подключения" aria-label="Обновить данные подключения" aria-busy={refreshing} disabled={busy}
        onClick={() => isExolve ? checkConnection() : updateProvider('refresh')}>
        <Icon name="refresh" size={20} />
      </button>}
    </div>
    {(!provider || isExolve) && !connection && !loadError && <CrmLoading mode="inline" label="Загрузка подключения МТС Exolve" />}
    {!catalog && !catalogError && <CrmLoading mode="inline" label="Загрузка списка провайдеров" />}
    {(catalogError || ((!provider || isExolve) && loadError)) && <div className="crm-telephony-inspection-actions">
      {catalogError && <p className="crm-telephony-inspection-error" role="alert">Не удалось загрузить список провайдеров.</p>}
      {(!provider || isExolve) && loadError && <p className="crm-telephony-inspection-error" role="alert">{loadError}</p>}
      <button type="button" className="btn ghost" disabled={busy} onClick={retryLoad}>Повторить</button>
    </div>}
    {isExolve && connection && <div className="crm-telephony-connection-status" role="status">
      <span className={`crm-badge ${connection.configured ? 'green' : 'neutral'}`}>
        {connection.configured ? 'Подключено' : 'Не подключено'}
      </span>
      {connection.connectedAt && <span>Ключ сохранён {connection.connectedAt}</span>}
      {refreshMessage && <span>{refreshMessage}</span>}
    </div>}
    {isExolve && connection && <form className="crm-record-form crm-telephony-inspection-form" onSubmit={inspect} aria-busy={busy}>
      <label>{connection.configured ? 'Новый API-ключ' : 'API-ключ'}
        <input type="password" name="apiKey" required maxLength={2048} autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={busy}
          onChange={() => { setError(''); setFailedInspection(null) }} />
      </label>
      <div className="crm-telephony-inspection-actions">
        <button type="submit" className="btn solid" disabled={busy}>
          {action === 'inspect' ? 'Проверяем подключение…' : connection.configured ? 'Проверить и заменить ключ' : 'Проверить и подключить'}
        </button>
        {action === 'inspect' && <CrmLoading mode="inline" label="Проверяем подключение" />}
      </div>
      {error && <p className="crm-telephony-inspection-error" role="alert">{error}</p>}
    </form>}
    {provider && !isExolve && <ProviderConnection key={`connection:${provider.id}`} provider={provider} connection={currentConnection}
      action={action} error={error} message={refreshMessage} onChange={() => setError('')}
      onSubmit={(credentials) => updateProvider('inspect', credentials)} onDisconnect={() => updateProvider('disconnect')} />}
    {currentConnection?.configured && Array.isArray(provider?.outboundFields) && <OutboundProviderSettings key={`outbound:${provider.id}`}
      provider={provider} accounts={catalog.outboundAccounts} disabled={busy} onChanged={onTelephonyConnectionChange} />}
    {isExolve && browserCalling && <BrowserCallingSettings {...browserCalling} />}
    {isExolve && connection?.configured && <CallNotificationSettings />}
    {isExolve && failedInspection && <InspectionResults {...failedInspection} />}
    {isExolve && connection?.inspection && <InspectionResults result={connection.inspection} title="Доступные данные" />}
  </section>
}
