import { useEffect, useId, useState } from 'react'
import Icon from '../components/Icon'
import Hero from '../components/Hero'
import { serviceBookingCanConflict } from '../../shared/service-booking.mjs'
import OrderStatus from './OrderStatus.jsx'
import { api, money } from './data'
import './shift.css'

const MINUTE = 60_000
const TIME_ZONE = 'Europe/Moscow'
const dayKey = new Intl.DateTimeFormat('ru-RU', { timeZone: TIME_ZONE, dateStyle: 'short' })
const dateLabel = new Intl.DateTimeFormat('ru-RU', { timeZone: TIME_ZONE, day: 'numeric', month: 'long' })
const dayLabel = new Intl.DateTimeFormat('ru-RU', {
  timeZone: TIME_ZONE,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
})
const timeLabel = new Intl.DateTimeFormat('ru-RU', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit' })
function timestamp(value) {
  const result = value ? new Date(value).getTime() : NaN
  return Number.isFinite(result) ? result : null
}

function formatSlot(value, now) {
  const date = timestamp(value)
  if (date === null) return 'Время уточняется'
  const time = timeLabel.format(date)
  return dayKey.format(date) === dayKey.format(now) ? time : `${dateLabel.format(date)}, ${time}`
}

function durationOf(order) {
  return (order.items ?? []).reduce((minutes, item) => {
    if (item.approval && item.approval !== 'approved') return minutes
    return minutes + (Number(item.duration) || 0) * (Number(item.quantity) || 1)
  }, 0)
}

function washWorkEnd(order) {
  const manual = timestamp(order.promisedAt)
  if (manual !== null) return manual
  const start = timestamp(order.startedAt ?? order.createdAt)
  const duration = durationOf(order)
  return start !== null && duration > 0 ? start + duration * MINUTE : null
}

function dateOrder(field) {
  return (first, second) => (timestamp(first[field]) ?? Infinity) - (timestamp(second[field]) ?? Infinity)
}

function paymentLabel(order) {
  const remainder = Math.round((Number(order.total) - Number(order.paid)) * 100) / 100
  if (remainder > 0) return `Остаток ${money(remainder)}`
  return Number(order.total) > 0 ? 'Оплачен' : 'К оплате 0 ₽'
}

function Summary({ label, value, unit, progress, details }) {
  return (
    <aside className={`stack crm-shift-summary${progress == null ? ' crm-shift-summary-single' : ''}`} aria-label={label}>
      {progress != null && <>
        <span className="stack-layer l3" aria-hidden="true" />
        <span className="stack-layer l2" aria-hidden="true" />
      </>}
      <div className="stack-card">
        <div className="stack-top">
          <span className="stack-tag">{label}</span>
          <Icon name="chart" size={22} />
        </div>
        <strong className="crm-shift-summary-value">{value}</strong>
        <span className="crm-shift-summary-unit">{unit}</span>
        {progress != null && (
          <progress className="crm-shift-progress" aria-label={label} max="1" value={progress} />
        )}
        <p className="stack-foot">{details}</p>
      </div>
    </aside>
  )
}

function WorkSummary({ active, waiting, overdue, detailing }) {
  return (
    <aside className="crm-shift-work-summary" aria-labelledby="crm-shift-work-summary-title">
      <div className="crm-shift-work-summary-head">
        <h2 id="crm-shift-work-summary-title">{detailing ? 'В работе в студии' : 'В работе на СТО'}</h2>
        <Icon name="chart" size={21} />
      </div>
      <strong>{active}</strong>
      <p>Активные работы</p>
      <dl>
        <div><dt>На паузе</dt><dd>{waiting}</dd></div>
        <div><dt>Просрочено</dt><dd>{overdue}</dd></div>
      </dl>
    </aside>
  )
}

function Panel({ title, count, children, className = '' }) {
  const heading = useId()
  return (
    <section className={`card crm-shift-panel ${className}`} aria-labelledby={heading}>
      <header className="card-head">
        <h2 className="card-title" id={heading}>{title}</h2>
        {count != null && <span className="crm-shift-count">{count}</span>}
      </header>
      {children}
    </section>
  )
}

function OrderList({ orders, empty, onOpenOrder, describe, showOrderNumber = false, showStatus = false }) {
  if (!orders.length) return <p className="crm-shift-empty">{empty}</p>

  return (
    <ul className="crm-shift-list">
      {orders.map((order) => {
        const { note, flag, icon } = describe(order)
        const hasNumber = showOrderNumber && Boolean(order.number)
        return (
          <li key={order.id}>
            <button type="button" className={`crm-shift-order${showStatus ? ' crm-shift-order-with-status' : ''}`} onClick={() => onOpenOrder(order.id)}>
              <span className="crm-shift-order-icon">
                <Icon name={icon ?? 'briefcase'} size={18} />
              </span>
              <span className="crm-shift-order-text">
                <strong>{hasNumber ? `№ ${order.number}` : order.plate || order.number}</strong>
                {order.vehicle && <span>{order.vehicle}</span>}
                {hasNumber && order.plate && <span className="crm-shift-order-plate">{order.plate}</span>}
                {note && <small className={flag ? 'crm-shift-warning' : undefined}>{note}</small>}
              </span>
              {showStatus && <OrderStatus status={order.status} />}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function Workshop({ bays, active, appointments, conflicts, byEmployee, onNewOrder, onOpenOrder, now }) {
  return (
    <Panel title="Посты" className="crm-shift-bays">
      {!bays.length ? <p className="crm-shift-empty">Посты ещё не добавлены</p> : (
        <ul className="crm-shift-bay-grid">
          {bays.map((bay) => {
            const occupants = active.filter((order) => order.bayId === bay.id)
            const next = appointments.find((order) => order.bayId === bay.id)
            const conflict = appointments.some((order) => order.bayId === bay.id && conflicts.has(order.id))
            return (
              <li key={bay.id} className={`crm-shift-bay ${conflict ? 'is-conflict' : ''}`}>
                <div className="crm-shift-bay-heading">
                  <h3><Icon name="layers" size={19} />{bay.name}</h3>
                  <span className={`crm-shift-bay-status ${occupants.length ? 'is-busy' : ''}`}>
                    {occupants.length ? 'Занят' : 'Свободен'}
                  </span>
                </div>
                {occupants.length ? (
                  occupants.map((order) => {
                    const projectedEnd = washWorkEnd(order)
                    const delayed = projectedEnd !== null && projectedEnd < now
                    const details = [order.vehicle || order.clientName, byEmployee.get(order.employeeId)].filter(Boolean).join(' · ')
                    return (
                      <button type="button" key={order.id} className="crm-shift-bay-work" onClick={() => onOpenOrder(order.id)}>
                        <strong>{order.plate || order.number}</strong>
                        {details && <span>{details}</span>}
                        <small className={delayed ? 'crm-shift-warning' : undefined}>
                          {order.status === 'waiting'
                            ? order.waitReason || 'Работы приостановлены'
                            : projectedEnd === null
                              ? 'Время готовности уточняется'
                              : `${delayed ? 'Плановое время прошло' : 'Освободится около'} ${formatSlot(projectedEnd, now)}`}
                        </small>
                      </button>
                    )
                  })
                ) : onNewOrder && (
                  <button type="button" className="btn ghost crm-shift-bay-action" onClick={() => onNewOrder({ bayId: bay.id, initialStatus: 'in_progress' })}>
                    <Icon name="plus" size={16} /> Принять на пост
                  </button>
                )}
                {next && (
                  <button type="button" className={`crm-shift-bay-next ${conflicts.has(next.id) ? 'crm-shift-warning' : ''}`} onClick={() => onOpenOrder(next.id)}>
                    <Icon name={conflicts.has(next.id) ? 'bell' : 'calendar'} size={16} />
                    <span>{conflicts.has(next.id) ? 'Конфликт с записью' : 'Следующая запись'} · {formatSlot(next.scheduledAt, now)}</span>
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </Panel>
  )
}

function DetailingDrafts({ offline, onOpen, offlineDrafts }) {
  const [drafts, setDrafts] = useState([])
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const enabled = Boolean(onOpen)
  useEffect(() => {
    if (offline || !enabled || offlineDrafts !== undefined) return
    const request = new AbortController()
    api('/order-drafts?orderId=', { signal: request.signal }).then((rows) => {
      if (request.signal.aborted) return
      setDrafts(rows.filter(({ form }) => form.detailPayBasis === 'team_services'))
      setError('')
    }).catch((reason) => {
      if (!request.signal.aborted) setError(reason.message || 'Не удалось загрузить черновики.')
    })
    return () => request.abort()
  }, [offline, enabled, offlineDrafts, retry])
  const saved = offlineDrafts?.filter(({ form }) => form.detailPayBasis === 'team_services') ?? drafts
  if (!enabled || (!saved.length && !error)) return null
  const rows = saved.map(({ id, form }) => ({ id, number: 'Черновик приёмки', plate: form.plate, vehicle: form.vehicle, clientName: form.clientName }))

  return <Panel title="Черновики" count={saved.length}>
    {saved.length > 0 && <OrderList orders={rows} onOpenOrder={(id) => onOpen(saved.find((entry) => entry.id === id))}
      describe={({ clientName }) => ({ note: clientName, icon: 'file' })} />}
    {error && <div className="crm-shift-action-error">
      <p className="crm-shift-warning" role="alert">{error}</p>
      <button type="button" className="btn ghost" disabled={offline} onClick={() => { setError(''); setRetry((value) => value + 1) }}>Повторить</button>
    </div>}
  </Panel>
}

export default function ShiftPage({ enterprise, state, detailing = false, offline, offlineDrafts,
  canCoordinateServiceShift = true, onNewOrder, onOpenOrder, onResumeDraft }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE)
    return () => clearInterval(timer)
  }, [])

  const wash = enterprise === 'wash'
  const { orders, bays, employees } = state
  const byBay = new Map(bays.map((bay) => [bay.id, bay.name]))
  const byEmployee = new Map(employees.map((employee) => [employee.id, employee.name]))
  const currentWork = orders.filter((order) => order.status === 'in_progress')
  const waiting = orders.filter((order) => order.status === 'waiting')
  const openWork = [...currentWork, ...waiting]
  const occupyingPosts = wash ? openWork : currentWork
  const ready = orders.filter((order) => order.status === 'ready').sort(dateOrder('completedAt'))
  const queue = orders.filter((order) => order.status === 'queued').sort(dateOrder('createdAt'))
  const appointments = orders.filter((order) => order.status === 'scheduled').sort(dateOrder('scheduledAt'))
  const unassigned = openWork.filter((order) => !byBay.has(order.bayId))
  const occupied = new Set(occupyingPosts.filter((order) => byBay.has(order.bayId)).map((order) => order.bayId))
  const conflicts = new Set(appointments.filter((appointment) => {
    const plannedStart = timestamp(appointment.scheduledAt)
    if (plannedStart === null || !appointment.bayId) return false
    return occupyingPosts.some((order) => {
      if (order.bayId !== appointment.bayId || !serviceBookingCanConflict(appointment, order, { detailing })) return false
      const projectedEnd = wash ? washWorkEnd(order) : timestamp(order.promisedAt)
      const occupiedUntil = Math.max(projectedEnd ?? now, now)
      return plannedStart < occupiedUntil
    })
  }).map((appointment) => appointment.id))

  function appointmentDescription(order) {
    const plannedStart = timestamp(order.scheduledAt)
    const missed = plannedStart !== null && plannedStart < now
    const note = [formatSlot(order.scheduledAt, now), byBay.get(order.bayId)]
    if (conflicts.has(order.id)) note.push('Пост занят')
    else if (missed) note.push('Время записи прошло')
    return { note: note.filter(Boolean).join(' · '), flag: missed || conflicts.has(order.id), icon: 'calendar' }
  }

  function describeWork(order) {
    const promised = timestamp(order.promisedAt)
    const overdue = promised !== null && promised < now
    const deadline = promised !== null
      ? `${overdue ? 'Просрочен' : 'Выдача до'} ${formatSlot(promised, now)}`
      : null
    const wait = order.status === 'waiting' ? order.waitReason || 'На паузе' : null
    const note = [wait, byBay.get(order.bayId), byEmployee.get(order.employeeId), deadline].filter(Boolean).join(' · ')
    return { note, flag: overdue, icon: order.status === 'waiting' ? 'clock' : 'briefcase' }
  }

  const describeQueue = (order) => ({ note: byBay.get(order.bayId) ?? 'Не указан', icon: 'clock' })
  const describeStudio = (order) => {
    if (order.detailIntakePending) return { note: [order.clientName, 'Приёмка не завершена'].filter(Boolean).join(' · '), icon: 'file' }
    return order.status === 'queued' ? describeQueue(order) : describeWork(order)
  }
  const describeReady = (order) => ({
    note: `${order.notifiedAt ? 'Клиент уведомлён' : 'Ожидает уведомления'} · ${paymentLabel(order)}`,
    icon: 'check',
  })
  const overdue = openWork.filter((order) => {
    const deadline = timestamp(order.promisedAt)
    return deadline !== null && deadline < now
  }).length

  const appointmentPanel = (
    <Panel title="Записи" count={appointments.length}>
      <OrderList orders={appointments} empty="Ближайших записей нет" onOpenOrder={onOpenOrder}
        describe={appointmentDescription} showOrderNumber={!wash} />
    </Panel>
  )
  const queuePanel = (
    <Panel title={wash ? 'Живая очередь' : 'На приёмке'} count={queue.length}>
      <OrderList orders={queue} empty={wash ? 'В очереди пока никого' : 'Машин на приёмке нет'} onOpenOrder={onOpenOrder}
        describe={describeQueue} showOrderNumber={!wash} />
    </Panel>
  )
  const readyPanel = (
    <Panel title={detailing ? 'Готовы к выдаче' : 'К выдаче'} count={ready.length}>
      <OrderList orders={ready} empty="Готовых автомобилей пока нет" onOpenOrder={onOpenOrder}
        describe={describeReady} showOrderNumber={!wash} />
    </Panel>
  )

  const today = dayKey.format(now)
  const todayAppointments = detailing ? appointments.filter(({ scheduledAt }) => {
    const time = timestamp(scheduledAt)
    return time !== null && dayKey.format(time) === today
  }) : []
  const laterAppointments = detailing ? appointments.filter(({ scheduledAt }) => {
    const time = timestamp(scheduledAt)
    return time !== null && time > now && dayKey.format(time) !== today
  }) : []
  const studio = detailing ? [...queue, ...openWork] : []

  return (
    <div className={`dash crm-shift${wash ? '' : ' crm-shift-service'}`}>
      <Hero
        eyebrow={wash ? dayLabel.format(now) : undefined}
        title={detailing ? 'Главное' : wash ? 'Смена автомойки' : 'Главная'}
        subtitle={!wash ? dayLabel.format(now) : undefined}
        actions={(
          <>
            <button type="button" className="btn solid xl crm-shift-primary" onClick={() => onNewOrder()}>
              <Icon name="plus" size={20} /> {detailing || wash ? 'Принять машину' : 'Открыть наряд'}
            </button>
            <button type="button" className="btn ghost xl crm-shift-secondary" onClick={() => onNewOrder({ initialStatus: 'scheduled' })}>
              <Icon name="calendar" size={18} /> Создать запись
            </button>
          </>
        )}
        aside={wash
          ? (
            <Summary
              label="Загрузка мойки"
              value={`${occupied.size} / ${bays.length}`}
              unit="Посты заняты"
              progress={bays.length ? occupied.size / bays.length : 0}
              details={conflicts.size ? `Конфликты с записью · ${conflicts.size}` : `Свободные посты · ${bays.length - occupied.size}`}
            />
          )
          : <WorkSummary active={currentWork.length} waiting={waiting.length} overdue={overdue} detailing={detailing} />}
      />
      {wash ? (
        <div className="crm-shift-layout">
          <div className="crm-shift-column">
            <Workshop
              bays={bays}
              active={openWork}
              appointments={appointments}
              conflicts={conflicts}
              byEmployee={byEmployee}
              onNewOrder={canCoordinateServiceShift ? onNewOrder : undefined}
              onOpenOrder={onOpenOrder}
              now={now}
            />
            {readyPanel}
          </div>
          <div className="crm-shift-column">
            {queuePanel}
            {unassigned.length > 0 && (
              <Panel title="Работы без поста" count={unassigned.length}>
                <OrderList orders={unassigned} onOpenOrder={onOpenOrder} describe={describeWork} />
              </Panel>
            )}
            {appointmentPanel}
          </div>
        </div>
      ) : detailing ? (
        <div className="crm-shift-work-grid crm-shift-detailing-grid">
          <div className="crm-shift-column">
            <Panel title="Записи на сегодня" count={todayAppointments.length}>
              <OrderList orders={todayAppointments} empty="На сегодня записей нет" onOpenOrder={onOpenOrder}
                describe={appointmentDescription} showOrderNumber />
            </Panel>
            <Panel title="Записи" count={laterAppointments.length}>
              <OrderList orders={laterAppointments.slice(0, 5)} empty="Ближайших записей нет" onOpenOrder={onOpenOrder}
                describe={appointmentDescription} showOrderNumber />
            </Panel>
          </div>
          <div className="crm-shift-column">
            <Panel title="Автомобили в студии" count={studio.length}>
              <OrderList orders={studio} empty="Сейчас в студии нет автомобилей" onOpenOrder={onOpenOrder}
                describe={describeStudio} showOrderNumber showStatus />
            </Panel>
            {readyPanel}
            <DetailingDrafts offline={offline} offlineDrafts={offlineDrafts} onOpen={onResumeDraft} />
          </div>
        </div>
      ) : (
        <div className="crm-shift-service-grid">
          <div className="crm-shift-column">
            <div className="crm-shift-work-grid">
              <Panel title="В работе" count={currentWork.length}>
                <OrderList orders={currentWork} empty="Работ пока нет" onOpenOrder={onOpenOrder} describe={describeWork} showOrderNumber />
              </Panel>
              <Panel title="Ожидание" count={waiting.length}>
                <OrderList orders={waiting} empty="Нет нарядов в ожидании" onOpenOrder={onOpenOrder} describe={describeWork} showOrderNumber />
              </Panel>
            </div>
            {queuePanel}
          </div>
          <div className="crm-shift-column">
            {readyPanel}
            {appointmentPanel}
          </div>
        </div>
      )}
    </div>
  )
}
