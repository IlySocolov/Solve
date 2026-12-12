import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import Hero from '../components/Hero.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import CrmSelect from '../components/CrmSelect.jsx'
import DateField from '../components/DateField.jsx'
import Icon from '../components/Icon.jsx'
import { DashboardStatusControl } from './DashboardStatusControl.jsx'
import { crmApiPath, moscowDate, plateKey, shortDate, STATUS } from './data.js'
import { clientIdentifierIndex, phoneKey } from './orderClientIndex.js'
import { digitsOf } from './orderPhone.js'
import { formatStoredPhone } from './phone-format.js'
import './service-telephony.css'

const noRecords = []
const recordingBars = [18, 30, 48, 70, 38, 58, 84, 55, 32, 63, 94, 72, 43, 62, 31, 49, 80, 68, 41, 79, 100, 58, 32, 64, 46, 28, 48, 67, 45, 28, 16]
const moscowClock = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit' })
const callStatuses = {
  incoming: 'Звонит',
  dialing: 'Дозвон',
  answered: 'Принят',
  ended: 'Завершён',
  missed: 'Пропущен',
  declined: 'Отклонён',
  'no-answer': 'Без ответа',
}

function currentCallDialog() {
  const activeDialog = document.activeElement?.closest('dialog:modal')
  if (activeDialog && !activeDialog.closest('[data-call-booking-window]')) return activeDialog
  return Array.from(document.querySelectorAll('dialog:modal'))
    .findLast((dialog) => !dialog.closest('[data-call-booking-window]')) ?? null
}

function watchCallDialog(update) {
  function containsDialog(nodes) {
    return Array.from(nodes).some((node) =>
      node instanceof Element && (node.matches('dialog[open]') || node.querySelector('dialog[open]')))
  }
  const observer = new MutationObserver((changes) => {
    if (changes.some(({ type, target, addedNodes, removedNodes }) => type === 'attributes'
      ? target.matches('dialog') : containsDialog(addedNodes) || containsDialog(removedNodes))) update()
  })
  observer.observe(document.body, { attributes: true, attributeFilter: ['open'], childList: true, subtree: true })
  return () => observer.disconnect()
}

function callersFor(clients, phone) {
  return clientIdentifierIndex(clients).byPhone.get(phoneKey(phone)) ?? noRecords
}

function bookingFields(phone, client) {
  return {
    phone,
    ...(client?.name && { clientName: client.name }),
    ...(client?.plate && { plate: client.plate }),
    ...(client?.vehicle && { vehicle: client.vehicle }),
  }
}

function callerName(client) {
  return client.name?.trim() || 'Клиент без имени'
}

function clientLabel(client) {
  return [callerName(client), client.vehicle, client.plate].filter(Boolean).join(' · ')
}

function dashboardCallItem(call, client) {
  const phone = formatStoredPhone(call.phone)
  const title = client?.name?.trim() || phone || 'Звонок'
  const direction = call.direction === 'outgoing' ? 'Исходящий звонок' : 'Входящий звонок'
  return { source: 'telephony', itemId: call.id, provider: call.source, title,
    detail: [title !== phone && phone, direction, call.providerLabel].filter(Boolean).join(' · '), sourceCreatedAt: call.createdAt }
}

function relatedOrders(orders, client) {
  if (!client) return noRecords
  const plate = plateKey(client.plate ?? '')
  function priority(order) {
    if (!plate || plateKey(order.plate ?? '') !== plate) return 2
    return ['delivered', 'closed', 'cancelled'].includes(order.status) ? 1 : 0
  }
  return orders.filter((order) => {
    if (client.ownerId && order.ownerId) return client.ownerId === order.ownerId
    return plate && plateKey(order.plate ?? '') === plate && phoneKey(order.phone) === phoneKey(client.phone)
  })
    .sort((a, b) => priority(a) - priority(b) || Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, 4)
}

function isOutstandingMissedCall(call) {
  return call.direction === 'incoming' && call.status === 'missed' && !call.calledBackAt
}

function CallStatus({ call }) {
  if (call.calledBackAt) return <span className="crm-badge amber">Перезвонили</span>
  const label = call.direction === 'outgoing' && call.status === 'answered' ? 'Ответили' : callStatuses[call.status]
  if (!label) return null
  const tone = isOutstandingMissedCall(call) ? 'red' : call.status === 'answered' ? 'green' : 'neutral'
  return <span className={`crm-badge ${tone}`}>{label}</span>
}

function recordingTime(seconds) {
  const whole = Math.max(0, Math.floor(seconds))
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0')
}

function RecordingWaveform({ progress = 0, children }) {
  return <div className="crm-telephony-waveform">
    <div className="crm-telephony-waveform-bars" aria-hidden="true">
      {recordingBars.map((height, index) => <span key={index} style={{ height: height + '%', '--bar-index': index }}
        data-played={index + 0.5 <= progress * recordingBars.length || undefined} />)}
    </div>
    {children}
  </div>
}

function ZeroDurationRecording() {
  return <div className="crm-telephony-recording">
    <span className="crm-telephony-caption">Разговор не состоялся</span>
  </div>
}

function RecordingPlayer({ call }) {
  const audio = useRef(null)
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(false)
  const [duration, setDuration] = useState(0)
  const [position, setPosition] = useState(0)
  const [unavailable, setUnavailable] = useState(false)
  const [hasPlayed, setHasPlayed] = useState(false)
  const callId = encodeURIComponent(call.id)
  const source = crmApiPath(call.source === 'exolve'
    ? `/telephony/exolve/recording/${callId}`
    : `/telephony/providers/${encodeURIComponent(call.source)}/recording/${callId}?day=${moscowDate(call.createdAt)}`)
  const active = playing || loading
  const progress = duration ? position / duration : 0
  const label = `${formatStoredPhone(call.phone)}, ${moscowClock.format(new Date(call.createdAt))}`
  const canPlay = call.recordingAvailable || hasPlayed
  const playAction = canPlay ? 'Прослушать запись' : 'Проверить запись'
  const action = active ? 'Пауза' : unavailable ? 'Повторить загрузку записи' : playAction

  function fail() {
    setUnavailable(true)
    setLoading(false)
    setPlaying(false)
  }

  function toggle() {
    const player = audio.current
    if (!player.paused) {
      player.pause()
      return
    }
    if (!player.hasAttribute('src')) player.src = source
    else if (unavailable) player.load()
    setUnavailable(false)
    setLoading(true)
    player.play().catch((error) => {
      if (error.name !== 'AbortError') fail()
    })
  }

  function updateTime(event) {
    const player = event.currentTarget
    setDuration(Number.isFinite(player.duration) ? player.duration : 0)
    setPosition(player.currentTime)
  }

  function seek(event) {
    const seconds = Number(event.currentTarget.value)
    audio.current.currentTime = seconds
    setPosition(seconds)
  }

  return <div className="crm-telephony-recording" data-unavailable={unavailable || undefined}>
    <audio ref={audio} preload="none" hidden onError={fail} onDurationChange={updateTime} onTimeUpdate={updateTime}
      onPlaying={() => { setHasPlayed(true); setPlaying(true); setLoading(false) }}
      onPause={() => { setPlaying(false); setLoading(false) }}
      onEnded={() => { setPlaying(false); setLoading(false) }} />
    <button type="button" className="crm-telephony-play" data-playing={active || undefined}
      aria-label={`${action}: ${label}`} title={action} onClick={toggle}>
      <span aria-hidden="true" />
    </button>
    <RecordingWaveform progress={progress}>
      <input type="range" min={0} max={duration || 1} step={0.1} value={Math.min(position, duration)}
        disabled={!duration || unavailable} onChange={seek} aria-label={`Позиция в записи: ${label}`}
        aria-valuetext={`${recordingTime(position)} из ${recordingTime(duration)}`} />
    </RecordingWaveform>
    <span className="crm-telephony-recording-time" aria-hidden="true">
      {duration > 0 ? `${recordingTime(position)} / ${recordingTime(duration)}` : recordingTime(position)}
    </span>
    {unavailable && <p className="crm-telephony-recording-error" role="status">Не удалось загрузить запись разговора.</p>}
  </div>
}

function CallRecording({ call }) {
  if (!call.source || call.source === 'demo') return null
  if (call.source === 'exolve' && (call.talkSeconds ?? call.durationSeconds) === 0) return <ZeroDurationRecording />
  if (call.recordingAvailable || call.recordingPossible) return <RecordingPlayer call={call} />
  return ['missed', 'no-answer'].includes(call.status) ? <ZeroDurationRecording /> : null
}

const journalFilters = {
  all: { label: 'Все', empty: 'За выбранный день звонков нет.' },
  incoming: { label: 'Входящие', empty: 'Входящих звонков за выбранный день нет.', matches: (call) => call.direction === 'incoming' },
  outgoing: { label: 'Исходящие', empty: 'Исходящих звонков за выбранный день нет.', matches: (call) => call.direction === 'outgoing' },
  missed: { label: 'Пропущенные', empty: 'За выбранный день нет пропущенных звонков, по которым нужно перезвонить.', matches: isOutstandingMissedCall },
}

function CallList({ calls, clients, onBook, onOpenCall, onDial, dialing, empty, day, onDayChange, canCall, dashboard }) {
  return <section className="crm-panel crm-telephony-panel" aria-label="Журнал звонков">
    <div className="crm-telephony-panel-header">
      <h2>Журнал звонков</h2>
      <DateField type="date" aria-label="Дата звонков" value={day} onChange={onDayChange}
        disabled={!onDayChange} required commitOnDaySelect />
    </div>
    {!calls.length && empty && <p className="crm-telephony-caption">{empty}</p>}
    {calls.length > 0 && <ul className="crm-telephony-calls">
      {calls.map((call) => {
        const matches = callersFor(clients, call.phone)
        const client = matches.length === 1 ? matches[0] : null
        const name = client ? callerName(client) : matches.length > 1 ? 'Несколько совпадений' : 'Неизвестный номер'
        const time = moscowClock.format(new Date(call.createdAt))
        const direction = call.direction === 'outgoing' ? 'Исходящий' : 'Входящий'
        const displayPhone = formatStoredPhone(call.phone)
        const dialDigits = /^\+[\d\s().-]+$/.test(displayPhone.trim()) ? digitsOf(displayPhone) : ''
        const canDial = onDial && canCall?.(call) && /^[1-9]\d{6,14}$/.test(dialDigits)
        return <li key={call.id}>
          <div className="crm-telephony-call-main">
            <div className="crm-telephony-call-number">
              <button type="button" className="crm-telephony-open" onClick={() => onOpenCall(call.id)}
                aria-label={`${direction} звонок ${displayPhone}, ${time}`}>
                {displayPhone}
              </button>
              {dashboard && <DashboardStatusControl dashboard={dashboard} item={dashboardCallItem(call, client)} />}
              {canDial && <button type="button" className="crm-telephony-dial" onClick={() => onDial(call)} disabled={dialing}
                aria-label={`Позвонить ${displayPhone}`} title={`Позвонить ${displayPhone}`}>
                <Icon name="phone" size={17} />
              </button>}
            </div>
            <span className="crm-telephony-caption">{[name, call.providerLabel].filter(Boolean).join(' · ')}</span>
          </div>
          <div className="crm-telephony-call-time">
            <time className="crm-telephony-caption" dateTime={call.createdAt}>{time}</time>
            <span className="crm-telephony-caption">{direction}</span>
          </div>
          <CallRecording call={call} />
          <div className="crm-telephony-call-status"><CallStatus call={call} /></div>
          <div className="crm-telephony-actions">
            {canDial && isOutstandingMissedCall(call) && <button type="button" className="btn ghost" onClick={() => onDial(call)} disabled={dialing}>
              <Icon name="phone" size={16} />Перезвонить
            </button>}
            {onBook && !call.processedAt && <button type="button" className="btn ghost" onClick={() => {
              if (matches.length > 1) onOpenCall(call.id)
              else onBook(bookingFields(call.phone, client), call.id)
            }}>{matches.length > 1 ? 'Выбрать клиента' : 'Выбрать время'}</button>}
          </div>
        </li>
      })}
    </ul>}
  </section>
}

export function ServiceTelephonyPage({
  calls = noRecords, clients = noRecords, day = moscowDate(), onDayChange,
  configured = false, syncError, loading, onOpenSettings, onOpenCall, onBook,
  onDial, dialing, canCall, historyOnly = false, settingsHref = '#/service/settings-telephony', dashboard, focusCall, onFocusCallHandled,
  showDemoCalls = false,
}) {
  const [filterId, setFilterId] = useState('all')
  const requestedFocusDay = useRef(null)
  const openedFocusCall = useRef(null)
  const filter = journalFilters[filterId]
  const dayCalls = calls.filter(({ source, createdAt }) => (showDemoCalls || source !== 'demo') && moscowDate(createdAt) === day)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
  const visibleCalls = filter.matches ? dayCalls.filter(filter.matches) : dayCalls
  const focusedCall = focusCall && dayCalls.find(({ id }) => id === focusCall.id)

  useEffect(() => {
    if (!focusCall || openedFocusCall.current === focusCall.nonce) return
    if (focusCall.day && focusCall.day !== day) {
      if (requestedFocusDay.current !== focusCall.nonce) {
        requestedFocusDay.current = focusCall.nonce
        onDayChange?.(focusCall.day)
      }
      return
    }
    if (!focusedCall || !onOpenCall) return
    openedFocusCall.current = focusCall.nonce
    onOpenCall(focusedCall.id)
    onFocusCallHandled?.(focusCall.nonce)
  }, [day, focusCall, focusedCall, onDayChange, onFocusCallHandled, onOpenCall])

  return <>
    <Hero title={historyOnly ? 'История звонков' : 'Телефония'} actions={
      <div className="crm-telephony-filters" role="group" aria-label="Фильтр звонков">
        {Object.entries(journalFilters).map(([id, { label }]) => <button key={id} type="button" className="btn ghost"
          aria-pressed={filterId === id} onClick={() => setFilterId(id)}>{label}</button>)}
      </div>
    } />
    <div className="crm-telephony-page">
      {syncError && <p className="crm-panel crm-telephony-sync-error" role="status">
        <Icon name="warning" size={18} />
        <span>{syncError}</span>
      </p>}
      {loading && !dayCalls.length && !syncError && <CrmLoading label="Загрузка звонков" showLabel />}
      {focusCall && (!focusCall.day || day === focusCall.day) && !focusedCall && !loading && !syncError &&
        <p className="crm-panel crm-telephony-panel crm-telephony-caption" role="status">Звонок не найден в журнале за выбранный день.</p>}
      {!historyOnly && !configured && !loading && !syncError && <div className="crm-panel crm-telephony-panel crm-telephony-setup">
        <p className="crm-telephony-caption">Подключите телефонию, чтобы видеть звонки.</p>
        {onOpenSettings && <a href={settingsHref} className="btn ghost" onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          onOpenSettings()
        }}>Настройки телефонии</a>}
      </div>}
      {(historyOnly || configured || dayCalls.length > 0) && <CallList calls={visibleCalls} clients={clients}
        onBook={onBook} onOpenCall={onOpenCall} onDial={onDial} dialing={dialing} canCall={historyOnly ? undefined : canCall}
        empty={!loading && !syncError && filter.empty} day={day} onDayChange={onDayChange} dashboard={dashboard} />}
    </div>
  </>
}

function IncomingCallCard({
  call, clients, orders, selectedId, onSelectClient, onBook, onOpenOrder, onDismiss, onCallBack, onMarkCalledBack, onAddClient, dialing, dashboard,
}) {
  const heading = useId()
  const popup = useRef(null)
  const [markingCalledBack, setMarkingCalledBack] = useState(false)
  const [markError, setMarkError] = useState('')
  const matches = callersFor(clients, call.phone)
  const client = matches.length === 1 ? matches[0] : matches.find(({ id }) => id === selectedId)
  const history = relatedOrders(orders, client)
  const missed = isOutstandingMissedCall(call)
  const title = call.direction === 'outgoing' ? 'Исходящий звонок' : missed ? 'Пропущенный звонок' : 'Входящий звонок'
  const phone = <strong className="crm-telephony-phone">{formatStoredPhone(call.phone)}</strong>

  useLayoutEffect(() => {
    const element = popup.current
    element.showPopover?.()
    return () => {
      if (element.hidePopover && element.matches(':popover-open')) element.hidePopover()
    }
  }, [])

  async function markCalledBack() {
    if (markingCalledBack) return
    setMarkingCalledBack(true)
    setMarkError('')
    try {
      const saved = await onMarkCalledBack(call)
      if (saved === false) setMarkError('Не удалось сохранить отметку о звонке.')
    } catch (reason) {
      setMarkError(reason?.message || 'Не удалось сохранить отметку о звонке.')
    } finally {
      setMarkingCalledBack(false)
    }
  }

  return <aside ref={popup} popover="manual" className="crm-telephony-popup" aria-labelledby={heading} data-missed={missed || undefined}
    onClick={(event) => event.stopPropagation()} onKeyDown={(event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      onDismiss()
    }}>
    <header className="crm-telephony-popup-head">
      <span className="crm-telephony-popup-icon" aria-hidden="true"><Icon name="phone" size={20} /></span>
      <div>
        <h2 id={heading}>{title}</h2>
        {dashboard ? <div className="crm-telephony-popup-number">
          {phone}<DashboardStatusControl dashboard={dashboard} item={dashboardCallItem(call, client)} />
        </div> : phone}
        <div className="crm-telephony-popup-status" aria-live="polite">
          <CallStatus call={call} />
          <time className="crm-telephony-caption" dateTime={call.createdAt}>{moscowClock.format(new Date(call.createdAt))}</time>
        </div>
      </div>
      <button type="button" className="crm-telephony-popup-close" aria-label="Закрыть карточку звонка" onClick={onDismiss}>
        <Icon name="close" size={19} />
      </button>
    </header>
    <div className="crm-telephony-caller">
      {matches.length > 1 ? <label>Клиент и автомобиль
        <CrmSelect value={selectedId} onChange={(event) => onSelectClient(event.target.value)}>
          <option value="">Выберите совпадение</option>
          {matches.map((match) => <option key={match.id} value={match.id}>{clientLabel(match)}</option>)}
        </CrmSelect>
      </label> : client ? <>
        <strong>{callerName(client)}</strong>
        {(client.vehicle || client.plate) && <span className="crm-telephony-caption">{[client.vehicle, client.plate].filter(Boolean).join(' · ')}</span>}
      </> : <p className="crm-telephony-caption">Неизвестный номер</p>}
    </div>
    {history.length > 0 && <section aria-label="Последние заказ-наряды" className="crm-telephony-history">
      <h3>Последние наряды</h3>
      <ul>{history.map((order) => <li key={order.id}>
        <button type="button" className="btn ghost" onClick={() => onOpenOrder(order.id)}>
          <span className="crm-telephony-history-order">
            <span>№ {order.number}{order.vehicle && ` · ${order.vehicle}`}</span>
            {order.promisedAt && <small className="crm-telephony-caption">Готовность к {shortDate(order.promisedAt)}</small>}
          </span>
          <span className="crm-telephony-caption">{STATUS[order.status]?.[0]} <Icon name="arrowUpRight" size={15} /></span>
        </button>
      </li>)}</ul>
    </section>}
    <div className="crm-telephony-actions">
      {missed && onCallBack && <button type="button" className="btn ghost" onClick={() => onCallBack(call)} disabled={dialing || markingCalledBack}>
        <Icon name="phone" size={16} />Перезвонить
      </button>}
      {missed && onMarkCalledBack && <button type="button" className="btn ghost" onClick={markCalledBack}
        disabled={markingCalledBack} aria-busy={markingCalledBack}>
        <Icon name="check" size={16} />Отметить как перезвонили
      </button>}
      {onBook && !call.processedAt && <button type="button" className="btn solid" disabled={matches.length > 1 && !client}
        onClick={() => onBook(bookingFields(call.phone, client), call.id)}><Icon name="calendar" size={17} />Выбрать время в графике</button>}
      {matches.length === 0 && onAddClient && <button type="button" className="btn ghost crm-telephony-add-client"
        aria-label="Добавить клиента" title="Добавить клиента" onClick={() => onAddClient(call.phone)}>
        <Icon name="plus" size={19} />
      </button>}
    </div>
    {markError && missed && <p className="crm-telephony-mark-error" role="alert">{markError}</p>}
    <CallRecording call={call} />
  </aside>
}

function ActiveCallPopup({ suspended, ...props }) {
  const host = useSyncExternalStore(watchCallDialog, currentCallDialog, () => null)
  const [selectedId, setSelectedId] = useState('')
  if (suspended) return null
  const card = <IncomingCallCard {...props} selectedId={selectedId} onSelectClient={setSelectedId} />
  return host ? createPortal(card, host) : card
}

export function ServiceIncomingCall({ call, clients = noRecords, orders = noRecords, showDemoCalls = false, ...actions }) {
  return call && (showDemoCalls || call.source !== 'demo')
    ? <ActiveCallPopup key={call.id} call={call} clients={clients} orders={orders} {...actions} /> : null
}
