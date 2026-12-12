import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import DateField from '../components/DateField.jsx'
import Hero from '../components/Hero.jsx'
import Icon from '../components/Icon.jsx'
import CrmSelect from '../components/CrmSelect.jsx'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import ConfirmActionProvider from '../components/ConfirmActionProvider.jsx'
import { useConfirmAction } from '../components/confirmAction.js'
import { selectableWashCategories, VEHICLE_TYPES, vehicleCategoryLabel } from '../../shared/wash-catalog.mjs'
import { formatWashDuration } from '../../shared/wash-booking.mjs'
import ClientEditor from './ClientEditor.jsx'
import WashClientCreate from './WashClientCreate.jsx'
import WashClientHistory from './WashClientHistory.jsx'
import WashDurationFields from './WashDurationFields.jsx'
import CatalogDuplicateDialog from './CatalogDuplicateDialog.jsx'
import RecordRow from './RecordRow.jsx'
import useCatalogReorder from './useCatalogReorder.js'
import { phoneKey } from './orderClientIndex.js'
import { indexWashClientVisits, washClientStats } from './washClientVisits.js'
import { serviceOrderProfit } from './orderProfit.js'
import { NumberInput } from './OrderInputFields.jsx'
import { hasOutstandingBalance, matchesRecord, moscowDate, money, plateKey, shortDate, STATUS, WASH_RETAIL_SALE_TITLE,
  washRecordMatcher } from './data.js'
import { washOrderStatus, washOrderStatusKey, WASH_ORDER_STATUSES } from './wash-order-status.js'
import { WashDeliveryCorrectionsMark } from './WashDeliveryCorrections.jsx'
import './records.css'
import './wash-clients-page.css'

const journalDate = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', year: '2-digit', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})
const washPageSize = 100
const visitCount = new Intl.NumberFormat('ru-RU')

function lastWashPage(count) {
  return Math.max(0, Math.ceil(count / washPageSize) - 1)
}

function WashListPager({ label, count, page, onChange }) {
  if (count <= washPageSize) return null
  const first = page * washPageSize + 1
  const last = Math.min((page + 1) * washPageSize, count)
  return <div className="wash-list-pager" role="group" aria-label={label}>
    <button type="button" className="btn ghost" aria-label="Предыдущая страница" disabled={page === 0}
      onClick={() => onChange(page - 1)}><Icon name="chevLeft" size={17} /></button>
    <span aria-live="polite">{visitCount.format(first)}–{visitCount.format(last)} из {visitCount.format(count)}</span>
    <button type="button" className="btn ghost" aria-label="Следующая страница" disabled={page === lastWashPage(count)}
      onClick={() => onChange(page + 1)}><Icon name="chevRight" size={17} /></button>
  </div>
}

function journalTime(value) {
  return value ? <time dateTime={value}>{journalDate.format(new Date(value)).replace(',', '')}</time> : '—'
}

function moveDate(day, offset) {
  const date = new Date(day + 'T12:00:00Z')
  date.setUTCDate(date.getUTCDate() + offset)
  return date.toISOString().slice(0, 10)
}

const dateText = (day) => day.split('-').reverse().join('.')

function JournalDates({ day, range, onDay, onRange, onClear, today }) {
  const [draft, setDraft] = useState(null)
  const active = Boolean(day || range)
  const calendarDay = day || today
  const label = range ? dateText(range.from) + ' – ' + dateText(range.to)
    : !day ? 'Все даты' : day === today ? 'Сегодня' : day === moveDate(today, 1) ? 'Завтра' : dateText(day)
  const datePresets = [{
    id: 'period', label: 'Период', selected: Boolean(range),
    onSelect: () => setDraft(range || { from: calendarDay, to: calendarDay }),
  }]
  if (onClear) datePresets.push({ id: 'all', label: 'Все даты', selected: !active, onSelect: clearDate })

  function selectDay(value) {
    setDraft(null)
    onDay(value)
  }

  function clearDate() {
    setDraft(null)
    onClear()
  }

  function edit(field, value) {
    setDraft((current) => {
      const next = { ...current, [field]: value }
      if (next.from > next.to) next[field === 'from' ? 'to' : 'from'] = value
      return next
    })
  }

  return (
    <div className="crm-journal-date-group">
      <div className="crm-journal-date">
        <div className="crm-journal-stepper">
          <button type="button" className="btn ghost" aria-label="Предыдущий день" onClick={() => selectDay(moveDate(range?.from ?? calendarDay, -1))}>
            <Icon name="chevLeft" size={17} />
          </button>
          {active ? <button type="button" className="crm-journal-day-label" title="Показать сегодняшние заказы" onClick={() => selectDay(today)}>{label}</button>
            : <span className="crm-journal-day-label">{label}</span>}
          <button type="button" className="btn ghost" aria-label="Следующий день" onClick={() => selectDay(moveDate(range?.to ?? calendarDay, 1))}>
            <Icon name="chevRight" size={17} />
          </button>
        </div>
        <DateField aria-label="Календарь заказов" value={range?.from ?? day} onChange={selectDay} commitOnDaySelect iconOnly required presets={datePresets} />
        {onClear && active && <button type="button" className="btn ghost crm-wash-journal-clear" onClick={clearDate}
          aria-label="Сбросить фильтр дат" title="Все даты"><Icon name="close" size={16} /></button>}
      </div>
      {draft && <div className="crm-journal-period" aria-label="Период заказов">
        <DateField aria-label="Начало периода заказов" value={draft.from} onChange={(value) => edit('from', value)} commitOnDaySelect required />
        <DateField aria-label="Конец периода заказов" value={draft.to} onChange={(value) => edit('to', value)} commitOnDaySelect required />
        <button type="button" className="btn solid" onClick={() => { onRange(draft); setDraft(null) }}>Применить</button>
        <button type="button" className="btn ghost" onClick={() => setDraft(null)}>Отмена</button>
      </div>}
    </div>
  )
}

function Search({ label, value, onChange, inputRef }) {
  return (
    <label className="crm-field crm-search">
      <Icon name="search" size={18} />
      <input ref={inputRef} aria-label={label} placeholder={label} value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  )
}

function OrderStatus({ status }) {
  const [label, color] = STATUS[status] ?? [status, 'neutral']
  return <span className={`crm-badge ${color}`}>{label}</span>
}

function ServiceOrderList({ orders, employees, onOpenOrder, canViewFinancials, canViewProfit }) {
  const staff = new Map(employees.map(({ id, name }) => [id, name]))
  return <div className="crm-order-table-wrap" role="region" aria-label="Список заказов автосервиса" tabIndex={0}>
    <table className="crm-order-table" role="table">
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col" role="columnheader">№</th>
          <th scope="col" role="columnheader">Статус</th>
          <th scope="col" role="columnheader">Клиент</th>
          <th scope="col" role="columnheader">Открыт</th>
          <th scope="col" role="columnheader">Закрыт</th>
          <th scope="col" role="columnheader">Машина</th>
          <th scope="col" role="columnheader" className="crm-order-table-amount">Стоимость</th>
          {canViewProfit && <th scope="col" role="columnheader" className="crm-order-table-amount">Прибыль</th>}
          <th scope="col" role="columnheader">Мастер</th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        {orders.map((order) => {
          const closed = order.status === 'cancelled' ? order.updatedAt : order.deliveredAt
          const profit = !canViewProfit || order.status === 'cancelled' ? null : serviceOrderProfit(order)
          const masters = new Set([order.employeeId])
          for (const item of order.items ?? []) {
            if (item.approval === 'approved' && item.employeeId) masters.add(item.employeeId)
          }
          const masterNames = [...masters].map((id) => staff.get(id)).filter(Boolean)
          return <RecordRow key={order.id} role="row" onActivate={() => onOpenOrder(order.id)}>
            <th scope="row" role="rowheader"><button type="button" onClick={() => onOpenOrder(order.id)}
              aria-label={`Открыть заказ ${order.number}`}><span className="crm-order-mobile-number" aria-hidden="true">№ </span>{order.number}</button></th>
            <td role="cell" className="crm-order-table-state"><div className="crm-order-table-statuses">
              <OrderStatus status={order.status} />
              {canViewFinancials && order.refunds?.length > 0 && <span className="crm-badge amber">Возврат</span>}
            </div></td>
            <td role="cell" data-label="Клиент" className="crm-order-table-identity">{order.clientName || '—'}{order.phone && <small>{order.phone}</small>}</td>
            <td role="cell" data-label="Открыт" className="crm-order-table-date">{journalTime(order.createdAt)}</td>
            <td role="cell" data-label="Закрыт" className="crm-order-table-date">{journalTime(closed)}</td>
            <td role="cell" data-label="Машина" className="crm-order-table-identity">{order.vehicle || '—'}<small>{order.plate || 'Без номера'}</small></td>
            <td role="cell" data-label="Стоимость" className="crm-order-table-amount">{money(order.total)}
              {hasOutstandingBalance(order) && <small className="crm-record-debt">Остаток {money(order.total - order.paid)}</small>}
            </td>
            {canViewProfit && <td role="cell" data-label="Прибыль" className="crm-order-table-amount" data-loss={profit != null && profit < 0}>{profit == null ? '—' : money(profit)}</td>}
            <td role="cell" data-label="Мастер" className="crm-order-table-master">{masterNames.join(', ') || 'Не указан'}</td>
          </RecordRow>
        })}
        {!orders.length && <tr role="row"><td role="cell" colSpan={canViewProfit ? 9 : 8} className="crm-empty">Заказы не найдены.</td></tr>}
      </tbody>
    </table>
  </div>
}

function WashOrderList({ orders, categories, onOpenOrder, onShowWashCorrections }) {
  if (!orders.length) return <p className="crm-empty">Заказы не найдены.</p>
  const classes = new Map(categories.map((category) => [category.id, vehicleCategoryLabel(category)]))
  return (
    <div className="wash-journal-list" role="region" aria-label="Список заказов автомойки">
      <div className="wash-journal-grid">
        <div className="wash-journal-row wash-journal-labels" aria-hidden="true">
          <span>Автомобиль / продажа</span><span>Госномер</span><span>Клиент</span><span>Статус</span><span>Создан</span><span>Сумма</span>
        </div>
        {orders.map((order) => {
          const [label, tone] = washOrderStatus(order)
          const openOrder = () => onOpenOrder(order.id)
          const sale = order.washRetailSale === true
          const orderLabel = sale ? `Открыть продажу № ${order.number}`
            : [`Открыть заказ № ${order.number}`, order.vehicle, order.plate, order.clientName].filter(Boolean).join(', ')
          return <RecordRow key={order.id} as="div" className="wash-journal-row" onActivate={openOrder}>
            <button type="button" className="wash-journal-vehicle wash-journal-order-link" onClick={openOrder}
              aria-label={orderLabel}>
              <strong>{sale ? WASH_RETAIL_SALE_TITLE : order.vehicle || 'Автомобиль'}</strong>
              {!sale && classes.has(order.vehicleCategoryId) && <small>{classes.get(order.vehicleCategoryId)}</small>}
            </button>
            <span className="wash-journal-plate">{!sale && order.plate ? <strong className="crm-plate">{order.plate}</strong> : '—'}</span>
            <span className="wash-journal-client">{sale ? '—' : order.clientName || 'Без имени'}
              {!sale && order.phone && <small className="wash-record-token">{order.phone}</small>}
            </span>
            <span className="wash-journal-status">
              <span className="crm-badge" data-wash-order-tone={tone}>{label}</span>
              <WashDeliveryCorrectionsMark order={order} onOpen={onShowWashCorrections && (() => onShowWashCorrections(order))} />
            </span>
            <span className="wash-journal-created">{journalTime(order.createdAt)}</span>
            <span className="wash-journal-total"><strong>{money(order.total)}</strong><small>№ {order.number}</small></span>
          </RecordRow>
        })}
      </div>
    </div>
  )
}

export function JournalPage({
  enterprise, state, onOpenOrder, onNewOrder, focusSearch, onShowWashCorrections, canViewFinancials = true,
  canViewProfit = canViewFinancials, washFilters, onWashFilters,
}) {
  const [serviceQuery, setServiceQuery] = useState('')
  const [serviceStatus, setServiceStatus] = useState('')
  const [today] = useState(moscowDate)
  const [dates, setDates] = useState({})
  const [search, setSearch] = useState({ open: false, revision: 0 })
  const service = enterprise === 'service'
  const { query = '', status = '', listPage = 0 } = service
    ? { query: serviceQuery, status: serviceStatus } : (washFilters ?? {})
  const { day, range } = (service ? dates[enterprise] : washFilters?.dates) ?? { day: today, range: null }
  const searchOpen = service && (search.open || search.revision !== focusSearch)
  const input = useRef(null)
  const searchButton = useRef(null)
  useEffect(() => {
    if (service ? searchOpen : focusSearch) input.current?.focus()
  }, [service, searchOpen, focusSearch])
  const orders = useMemo(() => {
    const matches = service ? order => matchesRecord(order, query) : washRecordMatcher(query)
    return state.orders.filter((order) => {
      if ((status && (service ? order.status : washOrderStatusKey(order)) !== status) || !matches(order)) return false
      if (!day && !range) return true
      const appointmentDay = !service && order.washRetailSale !== true && order.scheduledAt ? moscowDate(order.scheduledAt) : ''
      const orderDay = appointmentDay || moscowDate(order.createdAt)
      return range ? orderDay >= range.from && orderDay <= range.to : orderDay === day
    })
  }, [state.orders, status, query, day, range, service])
  const washPage = Math.min(listPage, lastWashPage(orders.length))

  function setWashFilters(next) {
    onWashFilters((current) => ({ ...current, ...next }))
  }

  function setOrderDates(next) {
    if (service) setDates((previous) => ({ ...previous, [enterprise]: next }))
    else setWashFilters({ dates: next, listPage: 0 })
  }

  function toggleSearch(next) {
    setSearch({ open: next, revision: focusSearch })
    if (!next) {
      setServiceQuery('')
      searchButton.current?.focus()
    }
  }

  const StatusSelect = service ? CrmSelect : 'select'
  const statusField = (
    <label className="crm-field crm-select">
      <StatusSelect aria-label="Статус заказа" value={status} onChange={(event) => {
        if (service) setServiceStatus(event.target.value)
        else setWashFilters({ status: event.target.value, listPage: 0 })
      }}>
        <option value="">Все статусы</option>
        {Object.entries(service ? STATUS : WASH_ORDER_STATUSES).map(([id, [label]]) =>
          <option key={id} value={id}>{label}</option>)}
      </StatusSelect>
      <Icon name="chevDown" size={14} />
    </label>
  )
  const dateField = <JournalDates key={enterprise} today={today} day={day} range={range} onDay={(value) => setOrderDates({ day: value, range: null })}
    onRange={(value) => setOrderDates({ day, range: value })} onClear={service ? undefined : () => setOrderDates({ day: '', range: null })} />
  return (
    <>
      <Hero title={service ? 'Заказ-наряды' : 'Журнал заказов'}
        actions={!service && onNewOrder && <button type="button" className="btn solid" onClick={() => onNewOrder()}><Icon name="plus" size={18} />Новый заказ</button>} />
      <section className="crm-panel">
        <div className={`crm-toolbar crm-journal-toolbar${service ? '' : ' wash-journal-toolbar'}`}>
          {service ? (
            <>
              <div className="crm-journal-filters">
                {dateField}
                {statusField}
              </div>
              <div className="crm-journal-search" data-open={searchOpen}>
                <button type="button" className="btn ghost crm-journal-search-button" ref={searchButton}
                  aria-label={searchOpen ? 'Свернуть поиск' : 'Поиск по заказам'} title={searchOpen ? 'Свернуть поиск' : 'Поиск по заказам'}
                  onClick={() => toggleSearch(!searchOpen)} aria-expanded={searchOpen} aria-controls="crm-journal-search-input">
                  <Icon name={searchOpen ? 'close' : 'search'} size={18} />
                </button>
                <div id="crm-journal-search-input" className="crm-journal-search-body" inert={!searchOpen}
                  onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); toggleSearch(false) } }}>
                  <Search label="Госномер, VIN, клиент или № наряда" value={query} onChange={setServiceQuery} inputRef={input} />
                </div>
              </div>
            </>
          ) : <>
            <div className="crm-journal-filters">{dateField}{statusField}</div>
            <Search label="Госномер, клиент, товар или № заказа" value={query}
              onChange={(value) => setWashFilters({ query: value, listPage: 0 })} inputRef={input} />
            <WashListPager label="Страницы заказов" count={orders.length} page={washPage}
              onChange={(listPage) => setWashFilters({ listPage })} />
          </>}
        </div>
        {service ? <ServiceOrderList orders={orders} employees={state.employees} onOpenOrder={onOpenOrder}
          canViewFinancials={canViewFinancials} canViewProfit={canViewProfit} />
          : <WashOrderList orders={orders.slice(washPage * washPageSize, (washPage + 1) * washPageSize)}
            categories={state.vehicleCategories ?? []} onOpenOrder={onOpenOrder} onShowWashCorrections={onShowWashCorrections} />}
      </section>
    </>
  )
}

function ClientDialogClose({ onClose, disabled }) {
  return <button type="button" className="btn ghost crm-icon-control" aria-label="Закрыть карточку клиента"
    onClick={onClose} disabled={disabled}><Icon name="close" size={18} /></button>
}

const outgoingCallStatuses = {
  dialing: ['Набор номера…', 'amber'],
  answered: ['Клиент ответил', 'green'],
  'no-answer': ['Нет ответа', 'red'],
}

function callableClientPhone(phone) {
  const value = String(phone ?? '').trim()
  return /^\+?[\d\s().-]+$/.test(value) && /^[1-9]\d{9}$/.test(phoneKey(value))
}

function ClientCallAction({ client, onCallClient, getOutgoingCall }) {
  const inFlight = useRef(false)
  const [starting, setStarting] = useState(false)
  const [started, setStarted] = useState(null)
  const [failed, setFailed] = useState(false)
  const current = getOutgoingCall?.(client.phone)
  const ownCall = started && (current?.id === started.id ? current : !current ? started : null)
  const status = outgoingCallStatuses[starting ? 'dialing' : (ownCall?.outcome ?? ownCall?.status ?? current?.status)]

  async function dial() {
    if (inFlight.current || current?.status === 'dialing') return
    inFlight.current = true
    setStarting(true)
    setStarted(null)
    setFailed(false)
    try {
      const call = await onCallClient(client)
      if (call?.id) setStarted(call)
      else if (!call) setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      inFlight.current = false
      setStarting(false)
    }
  }

  return <div className="crm-client-call-action">
    <button type="button" className="btn ghost" onClick={dial} disabled={starting || current?.status === 'dialing'}>
      <Icon name="phone" size={16} />Позвонить
    </button>
    <span role="status" className={failed ? 'crm-badge red' : status ? `crm-badge ${status[1]}` : undefined}>
      {failed ? 'Не удалось начать звонок' : status?.[0]}
    </span>
  </div>
}

function ClientHistory({ client, orders, cars, onOpenOrder, onNewOrder, onEdit, onRemove, onAddCar, onSelectCar, onClose, service,
  onCallClient, getOutgoingCall }) {
  const plates = new Set([client.plate, ...(client.previousPlates || [])].map(plateKey))
  const linked = client.orderIds ? new Set(client.orderIds) : null
  const visits = orders.filter((order) => {
    if (linked) return linked.has(order.id)
    if (client.contactOnly) return Boolean(client.ownerId && order.ownerId === client.ownerId)
    return order.vin ? order.vin === client.vin : plates.has(plateKey(order.plate))
  })
  return (
    <>
      <div className={service ? 'crm-panel-heading crm-client-history-header' : 'crm-panel-heading'}>
        <div className={service ? 'crm-client-history-identity' : undefined}>
          {client.plate && <p className="crm-kicker">{client.plate}</p>}
          <h2 id={service ? 'crm-client-history-title' : undefined}>{client.name || client.vehicle || (client.contactOnly ? 'Клиент' : 'Автомобиль')}</h2>
          {(client.vehicle || client.phone) && <p>{[client.vehicle, client.phone].filter(Boolean).join(' · ')}</p>}
          {client.vin && <p>VIN {client.vin}</p>}
          {service && onCallClient && callableClientPhone(client.phone) &&
            <ClientCallAction key={client.phone} client={client} onCallClient={onCallClient} getOutgoingCall={getOutgoingCall} />}
        </div>
        {onClose && <ClientDialogClose onClose={onClose} />}
        <div className={service ? 'crm-client-actions crm-client-history-actions' : 'crm-client-actions'}>
          {onAddCar && <button type="button" className="btn ghost crm-client-add-car" onClick={onAddCar}>
            <Icon name="plus" size={16} />Добавить автомобиль
          </button>}
          {onEdit && <button type="button" className="btn ghost" onClick={onEdit}><Icon name="pencil" size={16} />Редактировать</button>}
          {onRemove && <button type="button" className="btn ghost crm-employee-remove" onClick={onRemove}>
            <Icon name="trash" size={16} />Удалить карточку
          </button>}
          {onNewOrder && <button type="button" className="btn solid" onClick={() => onNewOrder({
            plate: client.plate, clientName: client.name, phone: client.phone, vehicle: client.vehicle, clientNote: client.note, vin: client.vin,
            productionYear: client.productionYear, ownerId: client.ownerId, organizationId: client.organizationId,
          })}><Icon name="plus" size={17} />{service ? 'Новый наряд' : 'Новый заказ'}</button>}
        </div>
      </div>
      {cars?.length > 1 && <div className="crm-client-actions crm-client-car-picker" role="group" aria-label="Автомобили клиента">
        {cars.map((car) => <button key={car.id} type="button" className="btn ghost" aria-pressed={car.id === client.id}
          onClick={() => onSelectCar(car.id)}>{car.plate || car.vehicle || car.vin || 'Автомобиль'}</button>)}
      </div>}
      {client.note && <p className="crm-inline-note">{client.note}</p>}
      <h3 className="crm-history-heading">История визитов</h3>
      <div className="crm-history-list">
        {visits.map((order) => {
          const unpaid = service && hasOutstandingBalance(order)
          const closed = service && (order.deliveredAt || ['closed', 'delivered', 'cancelled'].includes(order.status))
          return (
            <button key={order.id} type="button" className={`crm-history-row${unpaid ? ' crm-order-unpaid' : ''}`}
              onClick={() => onOpenOrder(order.id, closed ? { readOnly: true } : undefined)}>
              <span><strong>{order.number}</strong><small>{shortDate(order.createdAt)}</small></span>
              <OrderStatus status={order.status} />
              {unpaid ? <span><strong>{money(order.total)}</strong><small className="crm-record-debt">Остаток {money(order.total - order.paid)}</small></span>
                : <strong>{money(order.total)}</strong>}
            </button>
          )
        })}
        {!visits.length && <p className="crm-empty">Визитов пока нет.</p>}
      </div>
    </>
  )
}

function useRemoveClient(client, onDeleteClient, onClose) {
  const confirm = useConfirmAction()
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  async function remove() {
    if (!client || !onDeleteClient || deleting || !await confirm({
      title: 'Удалить карточку клиента?', message: [client.name, client.plate].filter(Boolean).join(' · ') || client.phone,
      confirmLabel: 'Удалить', danger: true,
    })) return
    setDeleteError('')
    setDeleting(true)
    try {
      await onDeleteClient(client.id)
      onClose()
    } catch (reason) {
      setDeleteError(reason.message || 'Не удалось удалить карточку.')
    } finally {
      setDeleting(false)
    }
  }

  return { remove: client && onDeleteClient ? remove : undefined, deleting, deleteError, dismissDeleteError: () => setDeleteError('') }
}

function ClientHistoryDialog({ client, cars, draft, orders, onOpenOrder, onNewOrder, onSaveClient, onDeleteClient, onSaved, onAddCar, onClose,
  onCallClient, getOutgoingCall }) {
  const dialog = useRef(null)
  const [editing, setEditing] = useState(!client)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { remove, deleting, deleteError, dismissDeleteError } = useRemoveClient(client, onDeleteClient, onClose)
  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  async function save(fields) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const updated = await onSaveClient(fields, client?.id)
      setEditing(false)
      onSaved(updated.id)
    } catch (reason) {
      setError(reason?.message || 'Не удалось сохранить карточку клиента.')
    } finally {
      setBusy(false)
    }
  }

  function cancelEdit() {
    setError('')
    if (client) setEditing(false)
    else onClose()
  }

  return (
    <dialog ref={dialog} className="crm-client-dialog" aria-labelledby="crm-client-history-title"
      onCancel={(event) => { event.preventDefault(); if (!busy && !deleting) onClose() }}
      onClick={(event) => { if (!busy && !deleting && event.target === event.currentTarget) onClose() }}>
      <section className="crm-panel crm-client-dialog-content crm-loading-region">
        {editing || !client ? <>
          <div className="crm-client-dialog-tools"><ClientDialogClose onClose={onClose} disabled={busy} /></div>
          <ClientEditor client={client} draft={draft} onSave={save} onCancel={cancelEdit} busy={busy}
            error={error} onDismissError={() => setError('')} />
        </> : <><div inert={deleting || undefined}><ClientHistory client={client} orders={orders} cars={client.ownerId ? cars : undefined}
          onOpenOrder={onOpenOrder} onNewOrder={onNewOrder} onClose={onClose} onSelectCar={onSaved}
          onCallClient={onCallClient} getOutgoingCall={getOutgoingCall}
          onEdit={onSaveClient ? () => setEditing(true) : undefined} onRemove={remove}
          onAddCar={client.ownerId && onSaveClient ? () => onAddCar(client) : undefined} service /></div>
          <CrmErrorNotice message={deleteError} onDismiss={dismissDeleteError} /></>}
        {(busy || deleting) && <CrmLoading mode="overlay" label={deleting ? 'Удаление карточки клиента' : 'Сохранение карточки клиента'} />}
      </section>
    </dialog>
  )
}

function ServiceClientsPage({ state, onOpenOrder, onNewOrder, onSaveClient, onDeleteClient, onOrganizations, searchTarget, onCallClient, getOutgoingCall }) {
  const [query, setQuery] = useState('')
  const [selection, setSelection] = useState(() => {
    if (searchTarget?.kind !== 'client') return null
    const { id } = searchTarget
    return (state.clients.find((client) => client.id === id) ?? state.clients.find((client) => client.ownerId === id))?.id ?? null
  })
  const [newCar, setNewCar] = useState(null)
  const clients = state.clients.filter((client) => matchesRecord(client, query))
  const search = <Search label="Имя, телефон, госномер или VIN" value={query} onChange={setQuery} />
  const carGroups = new Map()
  const contacts = new Map()
  for (const item of state.clients) {
    const owner = item.ownerId || item.id
    if (item.contactOnly) contacts.set(owner, item)
    else {
      if (!carGroups.has(owner)) carGroups.set(owner, [])
      carGroups.get(owner).push(item)
    }
  }

  function displayClient(item, owner) {
    const primary = (item.contactOnly && carGroups.get(owner)?.[0]) || item
    const contact = contacts.get(owner)
    return contact && !primary.contactOnly && (!primary.name || !primary.phone)
      ? { ...primary, name: primary.name || contact.name, phone: primary.phone || contact.phone }
      : primary
  }

  const selected = state.clients.find(({ id }) => id === selection)
  const client = selected && displayClient(selected, selected.ownerId || selected.id)
  const results = new Map()
  for (const item of clients) {
    const owner = item.ownerId || item.id
    const current = results.get(owner)
    if (!current || (current.contactOnly && !item.contactOnly)) results.set(owner, item)
  }
  return (
    <>
      <Hero title="Клиенты и автомобили" actions={<>
        <button type="button" className="btn ghost" onClick={onOrganizations}><Icon name="building" size={17} />Организации</button>
        {onSaveClient && <button type="button" className="btn solid" onClick={() => { setNewCar(null); setSelection('new') }}>
          <Icon name="plus" size={17} />Добавить клиента
        </button>}
      </>} />
      <section className="crm-panel crm-clients-page">
        {search}
        <div className="crm-client-directory-heading" aria-hidden="true">
          <span>Клиент</span><span>Автомобиль</span><span>Госномер</span><span>Телефон</span>
        </div>
        <ul className="crm-client-directory">
          {[...results].map(([owner, match]) => {
            const item = displayClient(match, owner)
            const carCount = carGroups.get(owner)?.length ?? 0
            return <li key={owner}>
              <button type="button" className="crm-client-directory-row" aria-haspopup="dialog" onClick={() => setSelection(item.id)}>
                <span><strong>{item.name || 'Без имени'}</strong></span>
                <span>{item.contactOnly ? 'Без автомобиля' : item.vehicle || '—'}{carCount > 1 && <small>Автомобилей: {carCount}</small>}
                  {item.vin && <small>VIN {item.vin}</small>}</span>
                <strong className="crm-plate">{item.plate || '—'}</strong>
                <span>{item.phone || '—'}</span>
              </button>
            </li>
          })}
        </ul>
        {!clients.length && <p className="crm-empty">Клиенты не найдены.</p>}
      </section>
      {(client || selection === 'new') && <ClientHistoryDialog key={client?.id ?? 'new'} client={client}
        cars={carGroups.get(client?.ownerId || client?.id) ?? []} draft={newCar} orders={state.orders} onOpenOrder={onOpenOrder}
        onNewOrder={onNewOrder} onSaveClient={onSaveClient} onDeleteClient={onDeleteClient} onSaved={(id) => { setNewCar(null); setSelection(id) }}
        onCallClient={onCallClient} getOutgoingCall={getOutgoingCall}
        onAddCar={(owner) => { setNewCar({ ownerId: owner.ownerId, name: owner.name, phone: owner.phone }); setSelection('new') }}
        onClose={() => { setNewCar(null); setSelection(null) }} />}
    </>
  )
}

const clientVisitDate = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', day: 'numeric', month: 'short', year: 'numeric',
})
const noVisits = []

function ClientVisitDate({ time }) {
  return time === null ? '—' : <time dateTime={new Date(time).toISOString()}>{clientVisitDate.format(time)}</time>
}

function WashClientCard({ client, onDeleteClient, onBack, ...props }) {
  const { remove, deleting, deleteError, dismissDeleteError } = useRemoveClient(client, onDeleteClient, onBack)
  return <div className="crm-loading-region">
    <div inert={deleting || undefined}>
      <WashClientHistory client={client} onBack={onBack} onRemove={remove} {...props} />
    </div>
    <CrmErrorNotice message={deleteError} onDismiss={dismissDeleteError} />
    {deleting && <CrmLoading mode="overlay" label="Удаление карточки клиента" />}
  </div>
}

function WashClientsPage({ state, onOpenOrder, onSaveClient, onDeleteClient, washClientId, onOpenWashClient, onCloseWashClient }) {
  const [query, setQuery] = useState('')
  const [listPage, setListPage] = useState(0)
  const [editor, setEditor] = useState(null)
  const visits = useMemo(() => indexWashClientVisits(state.clients, state.orders), [state.clients, state.orders])
  const client = state.clients.find(({ id }) => id === washClientId)
  const clientId = client?.id
  const category = client && state.vehicleCategories?.find(({ id }) => id === client.vehicleCategoryId)
  const directoryId = useId()
  const table = useRef(null)
  const detail = useRef(null)
  const returnPosition = useRef(null)

  useLayoutEffect(() => {
    if (clientId) {
      const card = detail.current
      const surface = card?.closest('.crm-main')
      if (surface) surface.scrollTop = 0
      card?.focus({ preventScroll: true })
      return
    }
    const saved = returnPosition.current
    if (!saved || !table.current) return
    returnPosition.current = null
    const surface = table.current.closest('.crm-main')
    if (surface) surface.scrollTop = saved.top
    table.current.scrollLeft = saved.left
    document.getElementById(directoryId + saved.id)?.focus({ preventScroll: true })
  }, [clientId, directoryId])

  function openClient(id) {
    if (table.current) {
      returnPosition.current = { id, left: table.current.scrollLeft, top: table.current.closest('.crm-main')?.scrollTop ?? 0 }
    }
    onOpenWashClient(id)
  }

  function finishEditing(id) {
    if (!editor.client) {
      setQuery('')
      setListPage(0)
      openClient(id)
    }
    setEditor(null)
  }

  const clients = useMemo(() => query.trim()
    ? state.clients.filter(washRecordMatcher(query)) : state.clients, [query, state.clients])
  const page = Math.min(listPage, lastWashPage(clients.length))
  const visibleClients = clients.slice(page * washPageSize, (page + 1) * washPageSize)
  const today = moscowDate()
  return (
    <>
      {client ? <section ref={detail} className="wash-client-context wash-client-detail-page" tabIndex={-1} aria-label="Карточка клиента">
        <WashClientCard key={client.id} client={client} state={state} category={category} visits={visits.get(client.id) ?? noVisits}
          onBack={onCloseWashClient} onOpenOrder={onOpenOrder} onDeleteClient={onDeleteClient}
          onSaveDiscount={onSaveClient ? (fields) => onSaveClient(fields, client.id) : undefined}
          onEdit={onSaveClient ? ({ focusComment = false } = {}) => setEditor({ client, focusComment }) : undefined} />
      </section> : <>
        <Hero title="Клиенты и автомобили" />
        <section className="crm-panel wash-clients-table-panel">
          <div className="wash-clients-table-tools">
            <Search label="Имя, телефон или госномер" value={query} onChange={(value) => {
              setQuery(value)
              setListPage(0)
            }} />
            <WashListPager label="Страницы клиентов" count={clients.length} page={page} onChange={setListPage} />
            {onSaveClient && <button type="button" className="btn solid" aria-haspopup="dialog"
              onClick={() => setEditor({})}><Icon name="plus" size={17} />Добавить клиента</button>}
          </div>
          <div className="wash-clients-table-scroll" ref={table} role="region" aria-label="Таблица клиентов" tabIndex={0}>
            <table className="wash-clients-table">
              <colgroup><col className="wash-client-plate-col" /><col className="wash-client-contact-col" />
                <col className="wash-client-note-col" /><col className="wash-client-count-col" />
                <col className="wash-client-date-col" span="2" /><col className="wash-client-total-col" /><col className="wash-client-average-col" /></colgroup>
              <thead><tr>
                <th scope="col">Гос. номер</th><th scope="col">Имя / Телефон</th><th scope="col">Комментарий</th>
                <th scope="col">Кол-во<br />визитов</th><th scope="col">Первый<br />визит</th><th scope="col">Последний<br />визит</th>
                <th scope="col">Общая<br />сумма</th><th scope="col">Средний<br />чек</th>
              </tr></thead>
              <tbody>{visibleClients.map((item) => {
                const stats = washClientStats(visits.get(item.id) ?? noVisits, today)
                return <tr key={item.id} onClick={() => openClient(item.id)}>
                  <th scope="row"><button id={directoryId + item.id} type="button" className="wash-client-table-open"
                    aria-label={`Открыть клиента ${[item.plate, item.name].filter(Boolean).join(' · ')}`}>
                    <span className="wash-workspace-plate">{item.plate || '—'}</span>
                  </button>
                    {item.vehicle && <small>{item.vehicle}</small>}
                  </th>
                  <td>{item.name ? <strong>{item.name}</strong> : item.phone ? null : '—'}
                    {item.phone && <small className="wash-record-token">{item.phone}</small>}
                  </td>
                  <td><span className="wash-client-table-note" title={item.note || undefined}>{item.note || '—'}</span></td>
                  <td>{visitCount.format(stats.count)}</td>
                  <td><ClientVisitDate time={stats.firstVisit} /></td>
                  <td><ClientVisitDate time={stats.lastVisit} /></td>
                  <td>{money(stats.total)}</td>
                  <td>{stats.average === null ? '—' : money(stats.average)}</td>
                </tr>
              })}</tbody>
            </table>
            {!clients.length && <p className="crm-empty">Клиенты не найдены.</p>}
          </div>
        </section>
      </>}
      {editor && onSaveClient && <WashClientCreate key={editor.client?.id ?? 'new'} client={editor.client} focusComment={editor.focusComment}
        clients={state.clients} categories={state.vehicleCategories ?? []} onSave={(fields) => onSaveClient(fields, editor.client?.id)}
        onSelect={finishEditing} onClose={() => setEditor(null)} />}
    </>
  )
}

export function ClientsPage({ state, enterprise = state.enterprise, ...props }) {
  return <ConfirmActionProvider>
    {enterprise === 'service' ? <ServiceClientsPage state={state} {...props} /> : <WashClientsPage state={state} {...props} />}
  </ConfirmActionProvider>
}

const SERVICE_CATALOG_KINDS = { service: 'Работа', part: 'Запчасть', consumable: 'Расходник' }

function CatalogForm({ kind, initial, bodyPartId, vehicleCategoryId, folders, parentId, onSave, onClose, normalizeServiceNumbers }) {
  const [name, setName] = useState(initial?.name ?? '')
  const [price, setPrice] = useState(initial?.price ?? '')
  const [duration, setDuration] = useState(initial?.duration ?? '')
  const [costPrice, setCostPrice] = useState(initial?.costPrice ?? '')
  const [supplier, setSupplier] = useState(initial?.supplier ?? '')
  const [entryKind, setEntryKind] = useState(initial?.kind ?? 'service')
  const [folderId, setFolderId] = useState(() => {
    if (kind === 'bodyParts') return (initial ? initial.parentId : parentId) ?? ''
    return (initial ? initial.bodyPartId : bodyPartId) ?? ''
  })
  const [vehicleType, setVehicleType] = useState(initial?.type ?? 'sedan')
  const [repeatable, setRepeatable] = useState(initial?.repeatable === true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const isService = kind === 'services'
  const hasDuration = isService && bodyPartId === undefined
  const isVehicleCategory = kind === 'vehicleCategories'
  const isWashService = isService && vehicleCategoryId !== undefined
  const isServiceEntry = isService && bodyPartId !== undefined
  const replaceLeadingZero = normalizeServiceNumbers && isServiceEntry && entryKind === 'service'
  const isFolder = kind === 'bodyParts'
  const serviceCatalog = isServiceEntry || isFolder
  const formLocked = serviceCatalog && busy
  const folderOptions = isFolder && initial
    ? folders.filter(({ path }) => !path.some(({ id }) => id === initial.id))
    : folders
  async function submit(event) {
    event.preventDefault()
    if (formLocked) return
    setBusy(true)
    setError('')
    try {
      const fields = { name: name.trim() }
      if (isVehicleCategory) fields.type = vehicleType
      if (isFolder) fields.parentId = folderId || null
      if (isService) {
        fields.price = Number(price)
        if (hasDuration) {
          const form = new FormData(event.currentTarget)
          fields.duration = Number(form.get('durationHours')) * 60 + Number(form.get('durationMinutes'))
        }
        if (isServiceEntry) {
          Object.assign(fields, {
            bodyPartId: folderId, kind: entryKind, costPrice: costPrice === '' ? null : Number(costPrice), supplier,
          })
          if (entryKind === 'service') fields.duration = Number(duration)
        }
        if (isWashService) Object.assign(fields, { vehicleCategoryId, repeatable })
      }
      onClose(await onSave(kind, fields, initial?.id))
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className={`crm-record-form${hasDuration ? ' crm-catalog-form' : ''}${serviceCatalog ? ' crm-loading-region' : ''}`} onSubmit={submit}>
      <label>{kind === 'employees' ? 'Имя сотрудника' : 'Название'}<input required maxLength={140} value={name} disabled={formLocked}
        onChange={(event) => setName(event.target.value)} /></label>
      {isVehicleCategory && (
        <label>Тип машины
          <select value={vehicleType} onChange={(event) => setVehicleType(event.target.value)}>
            {Object.entries(VEHICLE_TYPES).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
          </select>
        </label>
      )}
      {folderOptions && <label>{isFolder ? 'Родительская папка' : 'Папка каталога'}
        <CrmSelect value={folderId} disabled={formLocked} onChange={(event) => setFolderId(event.target.value)}>
          <option value="">{isFolder ? 'Верхний уровень' : 'Без папки'}</option>
          {folderOptions.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </CrmSelect>
      </label>}
      {isServiceEntry && <label>Вид позиции
        <CrmSelect value={entryKind} disabled={formLocked} onChange={(event) => setEntryKind(event.target.value)}>
          {Object.entries(SERVICE_CATALOG_KINDS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </CrmSelect>
      </label>}
      {isService && <>
        <label>{isServiceEntry && entryKind !== 'service' ? 'Продажа за ед., ₽' : 'Цена, ₽'}
          <NumberInput required min="0" step="0.01" value={price} disabled={formLocked}
            replaceLeadingZero={replaceLeadingZero} onChange={setPrice} />
        </label>
        {hasDuration && <WashDurationFields minutes={initial?.duration} max={10080} />}
        {isServiceEntry && entryKind === 'service' && <label>Длительность, мин
          <NumberInput min="0" max="10080" step="1" value={duration} disabled={formLocked}
            replaceLeadingZero={replaceLeadingZero} onChange={setDuration} />
        </label>}
      </>}
      {isServiceEntry && <>
        <label>{entryKind === 'service' ? 'Затраты за ед., ₽' : 'Закупка за ед., ₽'}
          <NumberInput min="0" step="0.01" value={costPrice} disabled={formLocked}
            replaceLeadingZero={replaceLeadingZero} onChange={setCostPrice} />
        </label>
        {entryKind !== 'service' && <label>Склад / поставщик
          <input value={supplier} maxLength={160} disabled={formLocked} onChange={(event) => setSupplier(event.target.value)} />
        </label>}
      </>}
      {isWashService && (
        <button type="button" className="crm-wash-repeat-switch" role="switch" aria-checked={repeatable}
          onClick={() => setRepeatable((value) => !value)}>
          <span>Можно добавить несколько раз</span>
          <span aria-hidden="true">{repeatable ? 'Да' : 'Нет'}</span>
        </button>
      )}
      <div className="crm-form-actions">
        <button type="submit" className="btn solid" disabled={busy}>{busy ? 'Сохраняем…' : 'Сохранить'}</button>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => onClose()}>Отмена</button>
      </div>
      {serviceCatalog ? <CrmErrorNotice message={error} onDismiss={() => setError('')} />
        : error && <p className="crm-form-error" role="alert">{error}</p>}
      {formLocked && <CrmLoading mode="overlay" label={isFolder ? 'Сохранение папки каталога' : 'Сохранение позиции каталога'} />}
    </form>
  )
}

function WashPriceList({ state, onSave }) {
  const [categoryId, setCategoryId] = useState(null)
  const [editor, setEditor] = useState(null)
  const categories = selectableWashCategories(state.vehicleCategories)
  const current = categories.find(({ id }) => id === categoryId) ?? categories[0]
  const services = current ? state.services.filter(({ vehicleCategoryId }) => vehicleCategoryId === current.id) : []

  function select(category) {
    setCategoryId(category.id)
    setEditor(null)
  }

  function closeEditor(record) {
    if (record && editor.kind === 'vehicleCategories') setCategoryId(record.id)
    setEditor(null)
  }

  return (
    <section className="crm-panel crm-wash-price-list" aria-label="Прайс услуг">
      <div className="crm-wash-price-grid">
        <section aria-labelledby="wash-category-heading">
          <div className="crm-panel-heading">
            <h2 id="wash-category-heading">Категории машин</h2>
            <button type="button" className="btn ghost" onClick={() => setEditor({ kind: 'vehicleCategories' })}>
              <Icon name="plus" size={17} /> Добавить категорию
            </button>
          </div>
          {editor?.kind === 'vehicleCategories' && (
            <CatalogForm key={editor.initial?.id ?? 'category'} kind="vehicleCategories" initial={editor.initial}
              onSave={onSave} onClose={closeEditor} />
          )}
          <div className="crm-client-list" role="group" aria-label="Категории машин">
            {categories.map((category) => (
              <button key={category.id} type="button" aria-pressed={current?.id === category.id} onClick={() => select(category)}>
                {vehicleCategoryLabel(category)}
              </button>
            ))}
          </div>
          {!categories.length && <p className="crm-empty">Добавьте первую категорию, чтобы заполнить прайс.</p>}
        </section>
        {current && (
          <section aria-labelledby="wash-category-services">
            <div className="crm-panel-heading">
              <h2 id="wash-category-services">{vehicleCategoryLabel(current)}</h2>
              <div className="crm-catalog-actions">
                <button type="button" className="btn ghost" aria-label="Изменить категорию"
                  onClick={() => setEditor({ kind: 'vehicleCategories', initial: current })}>Изменить категорию</button>
                <button type="button" className="btn solid" onClick={() => setEditor({ kind: 'services' })}>
                  <Icon name="plus" size={17} /> Добавить услугу
                </button>
              </div>
            </div>
            {editor?.kind === 'services' && (
              <CatalogForm key={editor.initial?.id ?? 'service'} kind="services" initial={editor.initial} vehicleCategoryId={current.id}
                onSave={onSave} onClose={closeEditor} />
            )}
            {services.map((item) => (
              <div key={item.id} className="crm-money-row">
                <span><strong>{item.name}</strong><small>{money(item.price)} · {formatWashDuration(item.duration)} · {item.repeatable ? 'Можно повторять' : 'Один раз'}</small></span>
                <button type="button" className="btn ghost" aria-label={`Изменить услугу «${item.name}»`}
                  onClick={() => setEditor({ kind: 'services', initial: item })}>Изменить</button>
              </div>
            ))}
            {!services.length && <p className="crm-empty">В этой категории пока нет услуг.</p>}
          </section>
        )}
      </div>
    </section>
  )
}

function WashSettingsCatalog({ kind, title, entries, onSave, searchTarget }) {
  const [editor, setEditor] = useState(null)
  const found = useRef(null)
  useEffect(() => {
    found.current?.focus({ preventScroll: true })
    found.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  return (
    <section className="crm-panel" aria-label={title}>
      {onSave && <div className="crm-panel-heading crm-wash-settings-actions">
        <button type="button" className="btn solid" onClick={() => setEditor({ initial: null })}>
          <Icon name="plus" size={17} /> Добавить
        </button>
      </div>}
      {onSave && editor && <CatalogForm key={editor.initial?.id ?? 'new'} kind={kind} initial={editor.initial} onSave={onSave} onClose={() => setEditor(null)} />}
      {entries.map((item) => (
        <div key={item.id} className="crm-money-row"
          ref={searchTarget?.id === item.id ? found : undefined} tabIndex={searchTarget?.id === item.id ? -1 : undefined}>
          <span><strong>{item.name}</strong></span>
          {onSave && <button type="button" className="btn ghost" aria-label={`Изменить «${item.name}»`}
            onClick={() => setEditor({ initial: item })}>Изменить</button>}
        </div>
      ))}
      {!entries.length && <p className="crm-empty">Записей пока нет.</p>}
    </section>
  )
}

export function WashSettingsPage({ page, sections, state, onSave, onNavigate, canEditBays = true, bayEditor, searchTarget, children }) {
  const section = Object.hasOwn(sections, page) ? sections[page] : null
  const heading = useRef(null)
  useEffect(() => { if (!searchTarget) heading.current?.focus({ preventScroll: true }) }, [searchTarget])

  return (
    <div className="crm-wash-settings">
      <header className="crm-wash-settings-heading">
        <h1 ref={heading} tabIndex={-1}>{section?.title ?? 'Настройки'}</h1>
        {section && (
          <button type="button" className="btn ghost" onClick={() => onNavigate('settings')}>
            <Icon name="chevLeft" size={17} /> К настройкам
          </button>
        )}
      </header>
      {children}
      {bayEditor || (section ? (
        section.kind === 'services' ? <WashPriceList state={state} onSave={onSave} /> : (
          <WashSettingsCatalog kind={section.kind} title={section.title} entries={state[section.kind]}
            searchTarget={searchTarget}
            onSave={section.kind === 'bays' && !canEditBays ? undefined : onSave} />
        )
      ) : (
        <nav aria-label="Разделы настроек автомойки">
          <ul className="crm-wash-settings-menu">
            {Object.entries(sections).map(([destination, { title, icon }]) => (
              <li key={destination}>
                <button type="button" className="crm-panel crm-wash-settings-link" onClick={() => onNavigate(destination)}>
                  <Icon name={icon} size={21} />
                  <span>{title}</span>
                  <Icon name="chevRight" size={18} />
                </button>
              </li>
            ))}
          </ul>
        </nav>
      ))}
    </div>
  )
}

function folderTree(parts, parentId = null, parents = []) {
  return parts.filter((part) => (part.parentId ?? null) === parentId).flatMap((part) => {
    const path = [...parents, part]
    return [{ ...part, path, label: path.map(({ name }) => name).join(' / ') }, ...folderTree(parts, part.id, path)]
  })
}

function CatalogDeleteDialog({ deletion, folders, hasContents, onDelete, onClose }) {
  const { kind, record } = deletion
  const isFolder = kind === 'folder'
  const dialog = useRef(null)
  const titleId = useId()
  const [destination, setDestination] = useState(record.parentId ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const destinations = hasContents ? folders.filter(({ path }) => !path.some(({ id }) => id === record.id)) : []
  const selectedDestination = destinations.some(({ id }) => id === destination) ? destination : ''

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await onDelete(deletion, hasContents ? selectedDestination : undefined)
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  return <dialog ref={dialog} className="crm-client-dialog crm-catalog-entry-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
    <form className="crm-panel crm-client-dialog-content crm-catalog-entry-form crm-loading-region" onSubmit={submit}>
      <h2 id={titleId}>Удалить {isFolder ? 'папку' : 'позицию'} «{record.name}»?</h2>
      {hasContents && <label>Перенести позиции и подпапки в
        <CrmSelect value={selectedDestination} disabled={busy} onChange={(event) => { setDestination(event.target.value); setError('') }}>
          <option value="">Верхний уровень / Без папки</option>
          {destinations.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </CrmSelect>
      </label>}
      <div className="crm-form-actions">
        <button type="button" className="btn ghost" disabled={busy} onClick={onClose} autoFocus>Отмена</button>
        <button type="submit" className="btn ghost crm-catalog-delete-button" disabled={busy}>Удалить</button>
      </div>
      <CrmErrorNotice message={error} onDismiss={() => setError('')} />
      {busy && <CrmLoading mode="overlay" label={isFolder ? 'Удаление папки каталога' : 'Удаление позиции каталога'} />}
    </form>
  </dialog>
}

export function ServiceCatalogPage({ state, onSave, onDelete, onReorder, onDuplicate, onBack, searchTarget, normalizeServiceNumbers = false }) {
  const parts = state.bodyParts ?? []
  const folders = folderTree(parts)
  const targetService = searchTarget?.kind === 'service' ? state.services.find(({ id }) => id === searchTarget.id) : undefined
  const targetFolderId = searchTarget?.kind === 'folder' ? searchTarget.id : targetService?.bodyPartId
  const targetFolder = folders.find(({ id }) => id === targetFolderId)
  const [selectedPartId, setPartId] = useState(() => targetService ? targetService.bodyPartId || '' : targetFolder?.id ?? parts[0]?.id ?? '')
  const [editor, setEditor] = useState(null)
  const [deletion, setDeletion] = useState(null)
  const [duplication, setDuplication] = useState(null)
  const [reordering, setReordering] = useState(false)
  const [sortError, setSortError] = useState('')
  const [sortStatus, setSortStatus] = useState('')
  const [expanded, setExpanded] = useState(() => new Set(targetFolder?.path.map(({ id }) => id)))
  const [query, setQuery] = useState(() => targetService?.name ?? '')
  const [targetServiceId, setTargetServiceId] = useState(() => searchTarget?.kind === 'service' ? searchTarget.id : null)
  const landedRecord = useRef(null)
  const searchInput = useRef(null)
  const addPositionButton = useRef(null)
  const deleteTrigger = useRef(null)
  useEffect(() => {
    landedRecord.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [])
  const currentPart = folders.find(({ id }) => id === selectedPartId)
  const folderToDelete = deletion?.kind === 'folder' ? deletion.record : null
  const partId = currentPart?.id ?? ''
  const search = query.trim().toLocaleLowerCase('ru')
  const creatingPosition = editor?.kind === 'services' && !editor.initial
  const isSearching = !creatingPosition && Boolean(search || targetServiceId)
  const paths = new Map(folders.map(({ id, label }) => [id, label]))
  const folderSiblings = new Map()
  for (const { id, parentId } of parts) {
    const parent = parentId ?? null
    if (!folderSiblings.has(parent)) folderSiblings.set(parent, [])
    folderSiblings.get(parent).push(id)
  }
  const services = state.services.filter(({ id, bodyPartId, name, supplier }) => {
    if (isSearching && targetServiceId) return id === targetServiceId
    if (isSearching && search) return [name, paths.get(bodyPartId), supplier].some((value) => value?.toLocaleLowerCase('ru').includes(search))
    return (bodyPartId || '') === partId
  })
  const positionIds = services.map(({ id }) => id)
  const sort = useCatalogReorder(reorderEntries, reordering || Boolean(deletion || duplication))

  function changeQuery(value) {
    setTargetServiceId(null)
    setQuery(value)
  }

  function select(id) {
    setPartId(id)
    setEditor(null)
    changeQuery('')
  }

  function finishRecord(record) {
    if (record) {
      const isFolder = editor?.kind === 'bodyParts'
      const parent = folders.find(({ id }) => id === record.parentId || (!isFolder && id === record.bodyPartId))
      if (parent) setExpanded((current) => new Set([...current, ...parent.path.map(({ id }) => id)]))
      select(isFolder ? record.id : record.bodyPartId || '')
    }
    setEditor(null)
  }

  async function deleteEntry({ kind, record }, destination) {
    const result = await onDelete(kind, record.id, destination)
    if (kind === 'folder') {
      const nextPartId = destination ?? record.parentId ?? ''
      const nextPart = folderTree(result.bodyParts).find(({ id }) => id === nextPartId)
      setExpanded((current) => {
        const updated = new Set(current)
        updated.delete(record.id)
        nextPart?.path.forEach(({ id }) => updated.add(id))
        return updated
      })
      select(nextPart?.id ?? '')
    } else {
      if (editor?.kind === 'services' && editor.initial?.id === record.id) setEditor(null)
      if (targetServiceId === record.id) changeQuery('')
    }
    closeDeletion()
  }

  function openDeletion(event, kind, record) {
    deleteTrigger.current = event.currentTarget
    setDeletion({ kind, record })
  }

  function closeDeletion() {
    const trigger = deleteTrigger.current
    deleteTrigger.current = null
    setDeletion(null)
    window.requestAnimationFrame(() => (trigger?.isConnected ? trigger : searchInput.current ?? addPositionButton.current)?.focus({ preventScroll: true }))
  }

  async function reorderEntries(order, name, position) {
    setReordering(true)
    setSortError('')
    setSortStatus('')
    try {
      await onReorder(order)
      setSortStatus(`«${name}» перемещено на место ${position}`)
    } catch (reason) {
      setSortError(reason.message)
    } finally {
      setReordering(false)
    }
  }

  return (
    <>
      <Hero title="Каталог" actions={<button type="button" className="btn ghost" onClick={onBack}>К настройкам</button>} />
      <div className="sr-only" role="status">{sortStatus}</div>
      <CrmErrorNotice message={sortError} onDismiss={() => setSortError('')} />
      <div className="crm-client-grid">
        <section className="crm-panel">
          <div className="crm-panel-heading">
            <h2>Папки</h2>
            {onSave && <button type="button" className="btn ghost" onClick={() => setEditor({ kind: 'bodyParts', parentId: '' })}>
              <Icon name="plus" size={16} />Папка
            </button>}
          </div>
          <div className="crm-catalog-tree" aria-label="Папки каталога">
            <button type="button" className="crm-catalog-tree-select" aria-pressed={!partId} onClick={() => select('')}>Без папки</button>
            {folders.filter(({ path }) => path.slice(0, -1).every(({ id }) => expanded.has(id))).map((folder) => {
              const hasChildren = parts.some(({ parentId }) => parentId === folder.id)
              const parent = folder.parentId ?? null
              const siblings = folderSiblings.get(parent)
              return <div className="crm-catalog-tree-row" key={folder.id} style={{ '--folder-depth': Math.min(folder.path.length - 1, 7) }}
                {...sort.rowProps('folders', folder.id)}>
                {hasChildren ? <button type="button" className="crm-catalog-tree-toggle" aria-expanded={expanded.has(folder.id)}
                  aria-label={`${expanded.has(folder.id) ? 'Свернуть' : 'Развернуть'} папку ${folder.name}`}
                  onClick={() => setExpanded((current) => {
                    const next = new Set(current)
                    if (next.has(folder.id)) next.delete(folder.id)
                    else next.add(folder.id)
                    return next
                  })}>
                  <Icon name={expanded.has(folder.id) ? 'chevDown' : 'chevRight'} size={15} />
                </button> : <span className="crm-catalog-tree-toggle" aria-hidden="true" />}
                <button type="button" className="crm-catalog-tree-select" aria-pressed={partId === folder.id}
                  ref={searchTarget?.kind === 'folder' && targetFolder?.id === folder.id ? landedRecord : undefined}
                  onClick={() => select(folder.id)}>
                  <Icon name="folder" size={17} />{folder.name}
                </button>
                {onReorder && siblings.length > 1 && <button type="button" className="btn ghost crm-catalog-grip"
                  {...sort.handleProps('folders', parent, folder, siblings)}><Icon name="grip" size={17} /></button>}
              </div>
            })}
          </div>
        </section>
        <section className="crm-panel">
          <div className="crm-panel-heading">
            <h2>{isSearching ? 'Результаты поиска' : currentPart?.name || 'Без папки'}</h2>
            <div className="crm-catalog-actions">
              {isSearching && targetServiceId && <button type="button" className="btn ghost" onClick={() => changeQuery('')}>Сбросить поиск</button>}
              {onSave && currentPart && !isSearching && <>
                <button type="button" className="btn ghost" onClick={() => setEditor({ kind: 'bodyParts', initial: currentPart })}>Изменить папку</button>
                <button type="button" className="btn ghost" onClick={() => setEditor({ kind: 'bodyParts', parentId: partId })}>Добавить подпапку</button>
                {onDuplicate && <button type="button" className="btn ghost" aria-haspopup="dialog"
                  onClick={() => setDuplication({ kind: 'folders', record: currentPart })}>
                  <Icon name="copy" size={16} />Дублировать папку
                </button>}
              </>}
              {onSave && <button ref={addPositionButton} type="button" className="btn solid" onClick={() => setEditor({ kind: 'services' })}><Icon name="plus" size={17} />Позиция</button>}
              {onDelete && currentPart && !isSearching && <button type="button" className="btn ghost crm-catalog-delete-button crm-catalog-trash"
                aria-label="Удалить папку" title="Удалить папку" aria-haspopup="dialog"
                onClick={(event) => openDeletion(event, 'folder', currentPart)}><Icon name="trash" size={17} /></button>}
            </div>
          </div>
          {!creatingPosition && <Search label="Найти работу, запчасть или расходник" value={query} onChange={changeQuery} inputRef={searchInput} />}
          {editor && <CatalogForm key={editor.initial?.id ?? `${editor.kind}-${editor.parentId ?? partId}`} kind={editor.kind}
            bodyPartId={partId} parentId={editor.parentId} folders={folders}
            initial={editor.initial} onSave={onSave} onClose={finishRecord} normalizeServiceNumbers={normalizeServiceNumbers} />}
          {services.length > 0 && <ul className="crm-service-catalog-items" aria-label="Позиции каталога">
            {services.map((item) => (
              <RecordRow as="li" key={item.id} className="crm-money-row crm-service-catalog-row"
                ref={item.id === targetServiceId ? landedRecord : undefined}
                onActivate={onSave ? () => setEditor({ kind: 'services', initial: item }) : undefined} {...sort.rowProps('positions', item.id)}>
                <span className="crm-service-catalog-title"><strong>{item.name}</strong>
                  <small>
                    {SERVICE_CATALOG_KINDS[item.kind ?? 'service']}
                    {(item.kind ?? 'service') === 'service' && item.duration > 0 ? ` · ${item.duration} мин` : ''}
                    {isSearching && item.bodyPartId ? ` · ${paths.get(item.bodyPartId)}` : ''}
                  </small>
                  {item.supplier && <small>{item.supplier}</small>}
                </span>
                <span className="crm-service-catalog-price"><strong>{money(item.price)}</strong>
                  {item.costPrice != null && <small>Затраты {money(item.costPrice)}</small>}
                </span>
                <div className="crm-service-catalog-actions">
                  {onReorder && !isSearching && positionIds.length > 1 && <button type="button" className="btn ghost crm-catalog-grip"
                    {...sort.handleProps('positions', partId || null, item, positionIds)}><Icon name="grip" size={17} /></button>}
                  {onSave && <button type="button" className="btn ghost crm-service-catalog-edit" aria-label={`Изменить «${item.name}»`}
                    onClick={() => setEditor({ kind: 'services', initial: item })}>
                    <Icon name="pencil" size={16} /><span>Изменить</span>
                  </button>}
                  {onDuplicate && <button type="button" className="btn ghost crm-catalog-icon"
                    aria-label={`Дублировать «${item.name}»`} title="Дублировать позицию" aria-haspopup="dialog"
                    onClick={() => setDuplication({ kind: 'positions', record: item })}><Icon name="copy" size={16} /></button>}
                  {onDelete && <button type="button" className="btn ghost crm-catalog-delete-button crm-catalog-trash"
                    aria-label={`Удалить «${item.name}»`} title="Удалить позицию" aria-haspopup="dialog"
                    onClick={(event) => openDeletion(event, 'position', item)}>
                    <Icon name="trash" size={16} />
                  </button>}
                </div>
              </RecordRow>
            ))}
          </ul>}
          {!services.length && <p className="crm-empty">{isSearching ? 'Позиции не найдены.' : 'В этой папке ещё нет позиций.'}</p>}
        </section>
      </div>
      {deletion && <CatalogDeleteDialog deletion={deletion} folders={folders} onClose={closeDeletion}
        hasContents={Boolean(folderToDelete && (parts.some(({ parentId }) => parentId === folderToDelete.id) ||
          state.services.some(({ bodyPartId }) => bodyPartId === folderToDelete.id)))} onDelete={deleteEntry} />}
      {duplication && <CatalogDuplicateDialog {...duplication} folders={folders} onDuplicate={onDuplicate} onClose={() => setDuplication(null)} />}
    </>
  )
}
