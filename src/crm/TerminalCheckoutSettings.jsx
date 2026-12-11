import { useCallback, useEffect, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { api, crmBranchPath } from './data.js'
import './terminal-checkout-settings.css'

const endpoint = '/terminal-checkout/settings'
const installerName = 'Solve-Cash-Connector-Setup-x64.exe'
const installerPath = `/downloads/${installerName}`
const lastSeenFormat = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short' })

function safeConnectorUrl(value) {
  if (typeof value !== 'string' || !value) return ''
  try {
    const url = new URL(value, window.location.origin)
    const localHttp = url.protocol === 'http:' && url.origin === window.location.origin
    return !url.username && !url.password && (url.protocol === 'https:' || localHttp) ? url.href : ''
  } catch { return '' }
}

function ConnectionStatus({ state, unavailable }) {
  if (unavailable) return <span className="branch-plugin-status" data-status="error">Состояние недоступно</span>
  if (!state) return null
  if (state.ready) return <span className="branch-plugin-status" data-status="ready">Готов к оплате</span>
  const label = state.connected ? 'На связи · оборудование не готово'
    : state.configured ? 'Ожидает подключения' : 'Рабочее место не подключено'
  return <span className="branch-plugin-status" data-status="needs_setup">{label}</span>
}

async function loadConnectorDownload(signal) {
  const options = { cache: 'no-store', credentials: 'omit', redirect: 'error', signal }
  const response = await fetch('/downloads/solve-cash-connector.json', options)
  if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'application/json') return null
  const manifest = await response.json()
  if (manifest?.filename !== installerName || !['pilot', 'stable'].includes(manifest.channel) ||
      typeof manifest.version !== 'string' || !/^\d{1,5}\.\d{1,5}\.\d{1,5}(?:-[a-zA-Z0-9.-]{1,32})?$/.test(manifest.version) ||
      typeof manifest.sha256 !== 'string' || !/^[a-f\d]{64}$/i.test(manifest.sha256)) return null

  const installer = await fetch(installerPath, { ...options, method: 'HEAD' })
  const type = installer.headers.get('content-type')?.split(';')[0]
  if (!installer.ok || !['application/octet-stream', 'application/x-msdownload', 'application/vnd.microsoft.portable-executable'].includes(type) ||
      !(Number(installer.headers.get('content-length')) > 0)) return null
  return { version: manifest.version, pilot: manifest.channel === 'pilot' }
}

function ConnectorDownload() {
  const [installer, setInstaller] = useState(undefined)
  useEffect(() => {
    const request = new AbortController()
    loadConnectorDownload(request.signal).then(result => {
      if (!request.signal.aborted) setInstaller(result)
    }).catch(() => {
      if (!request.signal.aborted) setInstaller(null)
    })
    return () => request.abort()
  }, [])

  return <div className="branch-plugin-actions terminal-checkout-download">
    {installer
      ? <a className="btn ghost" href={installerPath} download={installerName}>
        <Icon name="download" size={17} />Скачать коннектор
      </a>
      : <button type="button" className="btn ghost" disabled aria-busy={installer === undefined || undefined}>
        <Icon name="download" size={17} />Скачать коннектор
      </button>}
    {installer
      ? <p>Windows x64 · {installer.pilot ? 'пилотная версия ' : 'версия '}{installer.version}</p>
      : installer === null && <p role="status">Установщик пока недоступен.</p>}
  </div>
}

function PairingCredentials({ credentials, onClose }) {
  const [feedback, setFeedback] = useState('')

  async function copy(value, label) {
    try {
      await navigator.clipboard.writeText(value)
      setFeedback(`${label} скопирован.`)
    } catch { setFeedback('Скопируйте значение из поля вручную.') }
  }

  return <fieldset className="branch-plugin-fieldset terminal-checkout-credentials">
    <legend>Данные для подключения</legend>
    <p>Передайте данные приложению на кассовом рабочем месте. Ключ показывается один раз и привязывается к устройству при первом подключении.</p>
    {credentials.url && <div className="terminal-checkout-copy-row">
      <label className="branch-plugin-field">Адрес подключения
        <input readOnly value={credentials.url} spellCheck={false} onFocus={(event) => event.currentTarget.select()} />
      </label>
      <button type="button" className="btn ghost" onClick={() => copy(credentials.url, 'Адрес')}>
        <Icon name="copy" size={17} />Скопировать адрес
      </button>
    </div>}
    <div className="terminal-checkout-copy-row">
      <label className="branch-plugin-field">Ключ подключения
        <input readOnly value={credentials.token} autoComplete="off" spellCheck={false} onFocus={(event) => event.currentTarget.select()} />
      </label>
      <button type="button" className="btn ghost" onClick={() => copy(credentials.token, 'Ключ')}>
        <Icon name="copy" size={17} />Скопировать ключ
      </button>
    </div>
    {feedback && <p role="status">{feedback}</p>}
    <div className="branch-plugin-actions">
      <button type="button" className="btn ghost" onClick={onClose}>Скрыть ключ</button>
    </div>
  </fieldset>
}

export default function TerminalCheckoutSettings() {
  const scope = crmBranchPath()
  const [snapshot, setSnapshot] = useState(null)
  const [credentials, setCredentials] = useState(null)
  const [confirmation, setConfirmation] = useState(null)
  const [pendingAction, setPendingAction] = useState(null)
  const [actionError, setActionError] = useState('')
  const reading = useRef(null)
  const writing = useRef(null)
  const current = snapshot?.scope === scope ? snapshot : null
  const state = current?.state
  const busy = pendingAction !== null

  const refresh = useCallback(async () => {
    if (reading.current || writing.current) return
    const controller = new AbortController()
    reading.current = controller
    try {
      const state = await api(endpoint, { signal: controller.signal, cache: 'no-store' })
      if (!controller.signal.aborted) setSnapshot({ scope, state })
    } catch (reason) {
      if (!controller.signal.aborted) setSnapshot((previous) => ({ scope, state: previous?.scope === scope ? previous.state : null,
        error: reason.message || 'Не удалось получить состояние рабочего места.' }))
    } finally {
      if (reading.current === controller) reading.current = null
    }
  }, [scope])

  useEffect(() => {
    void refresh()
    function checkVisible() {
      if (!document.hidden) void refresh()
    }
    const interval = window.setInterval(checkVisible, 6000)
    window.addEventListener('focus', checkVisible)
    window.addEventListener('online', checkVisible)
    document.addEventListener('visibilitychange', checkVisible)
    return () => {
      reading.current?.abort()
      reading.current = null
      writing.current?.abort()
      window.clearInterval(interval)
      window.removeEventListener('focus', checkVisible)
      window.removeEventListener('online', checkVisible)
      document.removeEventListener('visibilitychange', checkVisible)
    }
  }, [refresh])

  async function change(action) {
    if (writing.current || !state || state.pending || current.error) return
    const controller = new AbortController()
    writing.current = controller
    reading.current?.abort()
    setPendingAction(action)
    setConfirmation(null)
    setActionError('')
    try {
      const result = await api(endpoint, { method: 'PATCH', body: { action }, signal: controller.signal })
      if (controller.signal.aborted || crmBranchPath() !== scope) return
      const { token, connectorUrl, ...status } = result
      setSnapshot({ scope, state: status })
      setCredentials(action === 'pair' && typeof token === 'string' && token ? { scope, token, url: safeConnectorUrl(connectorUrl) } : null)
      if (action === 'pair' && !token) setActionError('Ключ подключения не получен. Выпустите новый ключ.')
    } catch (reason) {
      if (!controller.signal.aborted) setActionError(reason.message || 'Не удалось изменить подключение рабочего места.')
    } finally {
      if (writing.current === controller) {
        writing.current = null
        setPendingAction(null)
      }
    }
  }

  const actionsBlocked = busy || Boolean(state?.pending || current?.error)
  const lastSeen = state?.lastSeenAt && Date.parse(state.lastSeenAt)

  return <section className="terminal-checkout-settings" aria-label="Кассовое рабочее место" aria-busy={busy}>
    <div className="branch-plugin-heading">
      <h3>Кассовое рабочее место</h3>
      <ConnectionStatus state={state} unavailable={Boolean(current?.error)} />
    </div>
    <p>Установите совместимый коннектор SOLVE на кассовый компьютер. Он передаёт сумму на терминал и получает данные напечатанного чека от кассы.</p>
    <ConnectorDownload />
    {Number.isFinite(lastSeen) && <p>Последняя связь · <time dateTime={state.lastSeenAt}>{lastSeenFormat.format(lastSeen)}</time></p>}
    {!current && <p role="status">Загружаем состояние рабочего места…</p>}
    {current?.error && <p className="branch-plugin-error" role="alert">{current.error}</p>}
    {actionError && <p className="branch-plugin-error" role="alert">{actionError}</p>}
    {state?.pending && <p>Сначала завершите начатую оплату. После этого можно изменить подключение.</p>}
    <div className="branch-plugin-actions">
      {state && <button type="button" className="btn solid" disabled={actionsBlocked} onClick={() => {
        if (state.configured) setConfirmation('pair')
        else void change('pair')
      }}>{pendingAction === 'pair' ? 'Выпускаем ключ…' : state.configured ? 'Заменить ключ' : 'Выпустить ключ'}</button>}
      {state?.configured && <button type="button" className="btn ghost" disabled={actionsBlocked}
        onClick={() => setConfirmation('disconnect')}>{pendingAction === 'disconnect' ? 'Отключаем…' : 'Отключить рабочее место'}</button>}
      {current && <button type="button" className="btn ghost" disabled={busy} onClick={refresh}>Обновить состояние</button>}
    </div>
    {confirmation && <div className="terminal-checkout-confirmation">
      <p>{confirmation === 'pair' ? 'После замены прежний ключ перестанет действовать.' : 'Текущий ключ рабочего места будет отозван.'}</p>
      <div className="branch-plugin-actions">
        <button type="button" className="btn solid" disabled={actionsBlocked} onClick={() => void change(confirmation)}>
          {confirmation === 'pair' ? 'Подтвердить замену' : 'Подтвердить отключение'}
        </button>
        <button type="button" className="btn ghost" onClick={() => setConfirmation(null)}>Отмена</button>
      </div>
    </div>}
    {credentials?.scope === scope && <PairingCredentials key={credentials.token} credentials={credentials} onClose={() => setCredentials(null)} />}
  </section>
}
