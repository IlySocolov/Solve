import { useEffect, useId, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { formatWashDuration, hasWashWorkPlan, washWorkMinutes } from '../../shared/wash-booking.mjs'
import { vehicleCategoryLabel } from '../../shared/wash-catalog.mjs'
import { washDiscountCents, washLineCents } from '../../shared/wash-checkout.mjs'
import { METHOD, money, moscowDate } from './data.js'
import { WashDiscountPill } from './WashCheckoutSettings.jsx'
import { washOrderEmployeeNames } from './wash-service-selection.js'
import { washNetPaidKopecks, washSettlement } from './wash-payment-settlement.js'
import { washClientStats } from './washClientVisits.js'
import { washOrderStatus } from './wash-order-status.js'
import './wash-client-history.css'

const dateFormat = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', dateStyle: 'medium', timeStyle: 'short',
})
const percentFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
const visitDateFormat = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'short' })
const visitYearFormat = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'short', year: 'numeric' })
const visitClockFormat = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit' })

const timeOf = (value) => typeof value === 'number' ? value : value ? Date.parse(value) : NaN
const dayFormat = new Intl.RelativeTimeFormat('ru-RU', { numeric: 'always' })
const dayMs = 24 * 60 * 60 * 1000
const formatDate = (value) => Number.isFinite(timeOf(value)) ? dateFormat.format(timeOf(value)) : ''
const cleanStatus = (status) => status === 'closed' ? 'delivered' : status
const approved = (item) => !item.approval || item.approval === 'approved'
const visitTime = (order) => [order.receivedAt, order.startedAt, order.completedAt, order.deliveredAt, order.scheduledAt, order.createdAt]
  .find((value) => Number.isFinite(timeOf(value)))
const emptyVisits = []

function numberValue(value) {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

const formatMoney = (value) => numberValue(value) === null ? '' : money(Number(value))
const visitToken = (value) => value && <span className="wash-record-token">{value}</span>

function visitWhen(order, today) {
  const start = timeOf(visitTime(order))
  if (!Number.isFinite(start)) return null
  const day = moscowDate(start)
  const date = (day.slice(0, 4) === today.slice(0, 4) ? visitDateFormat : visitYearFormat).format(start)
  const end = [order.completedAt, order.deliveredAt].map(timeOf).find((time) => Number.isFinite(time) && time > start)
  const endLabel = end === undefined ? '' : moscowDate(end) === day ? visitClockFormat.format(end) : formatDate(end)
  const startLabel = visitClockFormat.format(start)
  return { iso: new Date(start).toISOString(), date, clock: endLabel ? startLabel + ' – ' + endLabel : startLabel }
}

function WashVisitStatus({ order }) {
  const [label, tone] = washOrderStatus(order)
  return <span className="crm-badge" data-wash-order-tone={tone}>{label}</span>
}

function VisitFacts({ entries, className = '' }) {
  const present = entries.filter(([, value]) => value && (typeof value !== 'string' || !/^(?:—|-)?$/.test(value.trim())))
  if (!present.length) return null
  return <dl className={`wash-visit-facts ${className}`}>{present.map(([label, value]) => (
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
  ))}</dl>
}

function ClientMetrics({ visits, today }) {
  const { total, average, lastVisit } = washClientStats(visits, today)
  const washed = visits.filter(({ status, completedAt }) => cleanStatus(status) === 'delivered'
    || (status === 'ready' && Number.isFinite(timeOf(completedAt)) && moscowDate(completedAt) <= today))
  const favorites = new Map()
  for (const visit of washed) {
    const seen = new Set()
    for (const item of visit.items ?? []) {
      const name = item.name?.trim()
      if (!name || item.stockProductId || !approved(item)) continue
      const key = name.toLocaleLowerCase('ru-RU').replaceAll('ё', 'е').replace(/\s+/gu, ' ')
      if (seen.has(key)) continue
      seen.add(key)
      const current = favorites.get(key)
      favorites.set(key, { name: current?.name ?? name, visits: (current?.visits ?? 0) + 1 })
    }
  }
  const usual = [...favorites.entries()].sort(([, a], [, b]) => b.visits - a.visits).slice(0, 3)
  const days = lastVisit === null ? null : (Date.parse(today) - Date.parse(moscowDate(lastVisit))) / dayMs
  const recency = days === null ? 'Визитов ещё не было' : days === 0 ? 'Сегодня' : dayFormat.format(-days, 'day')
  return <>
    <div className="wash-client-metrics wash-client-page-metrics">
      <div><small>Всего моек</small><strong>{washed.length}</strong></div>
      <div><small>Последний визит</small><strong title={formatDate(lastVisit) || undefined}>{recency}</strong></div>
      {visits.length > 0 && <div><small>За всё время</small><strong className="wash-record-token">{money(total)}</strong></div>}
      {Number.isFinite(average) && <div><small>Средний чек</small><strong className="wash-record-token">{money(average)}</strong></div>}
    </div>
    <section className="wash-client-favorites" aria-label="Частые услуги">
      <h3>Частые услуги</h3>
      {usual.length ? <ul>{usual.map(([key, { name }]) => <li key={key}>{name}</li>)}</ul>
        : <p className="wash-visit-empty">Пока нет частых услуг.</p>}
    </section>
  </>
}

const lineApprovals = { pending: 'На согласовании', declined: 'Отклонена' }

function VisitDiscount({ discount }) {
  return <span className="wash-visit-discount">{discount.name}<WashDiscountPill percent={discount.percent} /></span>
}

function VisitItems({ items, employeeId, employees, stock = false }) {
  const names = new Map(employees.map((employee) => [employee.id, employee.name]))
  return <section className="wash-visit-section" aria-label={stock ? 'Товары визита' : 'Услуги визита'}>
    <h4>{stock ? 'Товары со склада' : 'Услуги'}</h4>
    {items.length ? <ul className="wash-visit-items">{items.map((item, index) => {
      const quantity = numberValue(item.quantity ?? 1)
      const price = numberValue(item.price)
      const minutes = numberValue(item.duration)
      const worker = names.get(item.employeeId === undefined ? employeeId : item.employeeId)
      const subtotal = price !== null && quantity > 0 ? washLineCents(item) : null
      const count = quantity > 0 ? quantity + ' ' + (item.stockUnit || 'шт.') : ''
      const unit = price !== null && quantity > 1 ? <>{visitToken(money(price))} за ед.</> : ''
      const duration = !stock && minutes !== null && minutes >= 0 && quantity > 0 ? formatWashDuration(minutes * quantity) : ''
      const summary = [['count', count], ['price', unit], ['duration', duration], ['approval', lineApprovals[item.approval]]]
        .filter(([, value]) => value)
      return <li key={item.id ?? item.serviceId ?? index} className="wash-visit-item">
        <div><strong>{item.name || 'Услуга'}</strong>
          {summary.length > 0 && <small>{summary.map(([key, value], index) => <span key={key}>{index > 0 && ' · '}{value}</span>)}</small>}
          {worker && <small>{worker}</small>}
          {item.washDiscount && <small><VisitDiscount discount={item.washDiscount} /></small>}
        </div>
        {subtotal !== null && <strong className="wash-record-token">{money((subtotal - washDiscountCents(subtotal, item.washDiscount)) / 100)}</strong>}
      </li>
    })}</ul> : <p className="wash-visit-empty">Услуги не указаны.</p>}
  </section>
}

function VisitPayments({ order, priced }) {
  const payments = order.payments ?? []
  const refunds = order.refunds ?? []
  const paidKopecks = washNetPaidKopecks(order)
  const paid = paidKopecks === null ? null : paidKopecks / 100
  const total = priced ? numberValue(order.total) : null
  const settlement = order.status !== 'cancelled' && washSettlement(total, paid)
  const totals = [['Итого', formatMoney(total)], ['Оплачено', formatMoney(paid)]]
  const discountFacts = [
    ['Скидка на заказ', order.washDiscount && <VisitDiscount discount={order.washDiscount} />],
    ['Сумма скидки', numberValue(order.discount) > 0 && visitToken(formatMoney(order.discount))],
  ]
  if (settlement) totals.push([settlement[0], money(settlement[1])])
  const operations = [...payments.map((entry) => ({ entry, refund: false })), ...refunds.map((entry) => ({ entry, refund: true }))]
  return <section className="wash-visit-section" aria-label="Расчёт по визиту">
    <h4>Оплата</h4>
    <VisitFacts entries={discountFacts} />
    {(priced || operations.length > 0) && <VisitFacts entries={totals} className="wash-visit-totals" />}
    {operations.length ? <ul className="wash-visit-items">{operations.map(({ entry, refund }, index) => {
      const info = [formatDate(entry.createdAt), entry.actor?.name].filter(Boolean).join(' · ')
      const method = METHOD[entry.method]
      const label = refund ? ['Возврат', method].filter(Boolean).join(' · ') : method ?? 'Оплата'
      const amount = numberValue(entry.amount)
      return <li key={entry.id ?? index} className="wash-visit-item">
        <div><strong>{label}</strong>{info && <small>{info}</small>}</div>
        {amount !== null && <strong className="wash-record-token">{money(refund ? -amount : amount)}</strong>}
      </li>
    })}</ul> : <p className="wash-visit-empty">Нет записей об оплате.</p>}
  </section>
}

function WashVisitDetail({ id, order, state, onBack, onOpenOrder, detailTitle }) {
  const items = order.items ?? []
  const serviceItems = items.filter((item) => !item.stockProductId)
  const stockItems = items.filter((item) => item.stockProductId)
  const employees = state.employees ?? []
  const namedBay = [...(state.bays ?? []), ...(state.archivedBays ?? [])].find(({ id }) => id === order.bayId)
  const category = state.vehicleCategories?.find(({ id }) => id === order.vehicleCategoryId)
  const approvedItems = serviceItems.filter(approved)
  const planned = hasWashWorkPlan(approvedItems) ? washWorkMinutes(approvedItems) : null
  const elapsed = Math.ceil((timeOf(order.completedAt) - timeOf(order.startedAt)) / 60000)
  const notes = [['Комментарий', order.notes], ['Причина ожидания', order.waitReason !== order.notes && order.waitReason]]
    .filter(([, value]) => Boolean(value))
  const timeline = [
    ['Запись', formatDate(order.scheduledAt)], ['Принят', formatDate(order.receivedAt)],
    ['Начат', formatDate(order.startedAt)], ['Готов', formatDate(order.completedAt)], ['Выдан', formatDate(order.deliveredAt)],
    ['По услугам', planned !== null ? formatWashDuration(planned) : ''],
    ['От начала до готовности', elapsed > 0 ? formatWashDuration(elapsed) : ''],
  ].filter(([, value]) => value)
  const details = [
    ['Клиент', order.clientName], ['Телефон', visitToken(order.phone)], ['Автомобиль', order.vehicle],
    ['Класс', category ? vehicleCategoryLabel(category) : ''], ['Госномер', visitToken(order.plate)],
    ['Бокс', namedBay?.name], ['Исполнители', washOrderEmployeeNames(order, employees)],
  ]
  const priced = items.length > 0 || numberValue(order.total) > 0 || numberValue(order.paid) > 0

  return <article id={id} className="wash-client-visit-detail" aria-label="Детали визита">
    <header className="wash-visit-heading">
      <div>
        <h3 ref={detailTitle} tabIndex={-1}>{order.number != null ? 'Заказ № ' + order.number : 'Детали визита'}</h3>
        <WashVisitStatus order={order} />
      </div>
      <div className="wash-visit-detail-actions">
        <button type="button" className="btn ghost" onClick={onBack}>Свернуть детали</button>
        {onOpenOrder && <button type="button" className="btn solid" onClick={() => onOpenOrder(order.id)}>Открыть заказ</button>}
      </div>
    </header>
    <div className="wash-visit-detail-columns">
      <div>
        <VisitFacts entries={details} />
        {timeline.length > 0 && <section className="wash-visit-section" aria-label="Время визита">
          <h4>Время</h4>
          <VisitFacts entries={timeline} />
        </section>}
        {notes.length > 0 && <VisitFacts entries={notes} className="wash-visit-notes" />}
      </div>
      <div>
        <VisitItems items={serviceItems} employeeId={order.employeeId} employees={employees} />
        {stockItems.length > 0 && <VisitItems items={stockItems} employeeId={order.employeeId} employees={employees} stock />}
        <VisitPayments order={order} priced={priced} />
      </div>
    </div>
  </article>
}

function ClientDiscount({ client, discounts = [], onSave }) {
  const [draft, setDraft] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const savedId = client.washDiscountId ?? ''
  const value = draft ?? savedId
  const saved = discounts.find(({ id }) => id === savedId)
  const selected = discounts.some(({ id }) => id === value)
  const canSave = !saving && value !== savedId && (!value || selected)

  async function save(event) {
    event.preventDefault()
    if (!canSave || !onSave) return
    setSaving(true)
    setError('')
    try {
      await onSave({ washDiscountId: value || null })
      setDraft(null)
    } catch (reason) {
      setError(reason.message || 'Не удалось сохранить скидку клиента.')
    } finally {
      setSaving(false)
    }
  }

  return <section className="crm-panel wash-client-discount" aria-label="Скидка клиента">
    <h2>Скидка клиента</h2>
    {onSave && (discounts.length > 0 || savedId) ? <form onSubmit={save} className="wash-client-discount-form">
      <label className="wash-order-field">
        <span>На следующие визиты</span>
        <select value={value} disabled={saving} onChange={(event) => {
          setDraft(event.target.value)
          setError('')
        }}>
          <option value="">Без скидки</option>
          {value && !selected && <option value={value} disabled>Сохранённая скидка недоступна</option>}
          {discounts.map(({ id, name, percent }) =>
            <option key={id} value={id}>{name} · {percentFormat.format(percent)}%</option>)}
        </select>
      </label>
      {value !== savedId && <button type="submit" className="btn solid" disabled={!canSave}>
        {saving ? 'Сохраняем…' : 'Сохранить скидку'}
      </button>}
      {error && <p className="crm-form-error" role="alert">{error}</p>}
    </form> : <p>{saved ? <>{saved.name} <WashDiscountPill percent={saved.percent} /></>
      : savedId ? 'Сохранённая скидка недоступна.'
      : onSave ? 'Добавьте скидку в настройках автомойки, чтобы закрепить её за клиентом.' : 'Без скидки'}</p>}
  </section>
}

export default function WashClientHistory({ client, state, category, visits = emptyVisits, onBack, onOpenOrder, onEdit, onRemove, onSaveDiscount }) {
  const detailId = useId()
  const [today, setToday] = useState(moscowDate)
  const [selectedId, setSelectedId] = useState(null)
  const detailTitle = useRef(null)
  const detailTrigger = useRef(null)
  const activeId = visits.find(({ id }) => id === selectedId)?.id
  const clientTitle = client.name || client.vehicle || client.plate || 'Клиент'
  const profile = [
    ['vehicle', client.vehicle !== clientTitle && client.vehicle],
    ['phone', visitToken(client.phone)],
    ['category', category && vehicleCategoryLabel(category)],
  ].filter(([, value]) => value)

  useEffect(() => {
    const timer = setInterval(() => setToday(moscowDate()), 60_000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (activeId) {
      const title = detailTitle.current
      title?.focus({ preventScroll: true })
      title?.scrollIntoView({ block: 'nearest' })
    } else {
      if (detailTrigger.current?.isConnected) detailTrigger.current.focus()
      detailTrigger.current = null
    }
  }, [activeId])

  return <div className="wash-client-page">
    <header className="wash-client-page-toolbar">
      <button type="button" className="btn ghost" onClick={onBack}><Icon name="chevLeft" size={16} />К клиентам</button>
      {(onEdit || onRemove) && <div className="wash-client-page-actions" role="group" aria-label="Данные клиента">
        {onEdit && <>
          <button type="button" className="btn ghost" aria-haspopup="dialog" onClick={() => onEdit()}>Редактировать клиента</button>
          <button type="button" className="btn ghost" aria-haspopup="dialog" onClick={() => onEdit({ focusComment: true })}>
            {client.note ? 'Изменить комментарий' : 'Добавить комментарий'}
          </button>
        </>}
        {onRemove && <button type="button" className="btn ghost crm-employee-remove" onClick={onRemove}>
          <Icon name="trash" size={16} />Удалить карточку
        </button>}
      </div>}
    </header>
    <section className="crm-panel wash-client-page-summary" aria-label="Сведения о клиенте">
      <div className="wash-client-page-identity">
        <h1>{clientTitle}</h1>
        {client.plate && client.plate !== clientTitle && <span className="crm-plate">{client.plate}</span>}
      </div>
      {profile.length > 0 && <p>{profile.map(([key, value], index) => <span key={key}>{index > 0 && ' · '}{value}</span>)}</p>}
      {client.vin && <p>VIN {visitToken(client.vin)}</p>}
      {client.note && <p className="wash-client-page-note"><strong>Комментарий</strong><span>{client.note}</span></p>}
      <ClientMetrics visits={visits} today={today} />
    </section>
    <ClientDiscount client={client} discounts={state.washCheckoutSettings?.discounts} onSave={onSaveDiscount} />
    <section className="crm-panel wash-client-page-visits" aria-label="Визиты">
      <h2>Визиты</h2>
      {visits.length ? <ul className="wash-client-page-visit-list">{visits.map((order) => {
        const when = visitWhen(order, today)
        const open = activeId === order.id
        const sum = order.items?.length || numberValue(order.total) > 0 ? formatMoney(order.total) : ''
        return <li key={order.id}>
          <button type="button" className="wash-client-page-visit-row" aria-expanded={open} aria-controls={open ? detailId : undefined}
            onClick={(event) => { detailTrigger.current = event.currentTarget; setSelectedId(open ? null : order.id) }}>
            <span>{when ? <time dateTime={when.iso}>{when.date}</time> : 'Дата неизвестна'}</span>
            <span>{when?.clock}</span>
            <strong className="wash-record-token">{sum}</strong>
            <WashVisitStatus order={order} />
            {order.number != null && <span className="sr-only">Заказ № {order.number}</span>}
          </button>
          {open && <WashVisitDetail id={detailId} order={order} state={state} onBack={() => setSelectedId(null)}
            onOpenOrder={onOpenOrder} detailTitle={detailTitle} />}
        </li>
      })}</ul> : <p className="crm-empty">Визитов пока нет.</p>}
    </section>
  </div>
}
