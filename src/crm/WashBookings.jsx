import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import DateField from '../components/DateField.jsx'
import Icon from '../components/Icon.jsx'
import { minuteMs } from '../../shared/service-booking.mjs'
import { findWashSlots, formatWashDuration, washBookingHours, washBookingTimeAllowed, washOrderRange,
  washBookingConflictRange, washQuickBookingMinutes, washRangesOverlap, washRangeVisible,
  washWorkMinutes } from '../../shared/wash-booking.mjs'
import { selectableWashCategories, vehicleCategoryLabel } from '../../shared/wash-catalog.mjs'
import { hasWashIntakePhone } from '../../shared/wash-intake.mjs'
import { money, plateKey } from './data.js'
import { clientIdentifierIndex } from './orderClientIndex.js'
import OrderIdentifierLookup from './OrderIdentifierLookup.jsx'
import { formatStoredPhone } from './phone-format.js'
import VehicleModelInput from './VehicleModelInput.jsx'
import { washOrderEmployeeNames } from './wash-service-selection.js'
import { washOrderStatus } from './wash-order-status.js'
import './wash-bookings.css'

const moscow = 'Europe/Moscow'
const dayText = new Intl.DateTimeFormat('sv-SE', { timeZone: moscow, dateStyle: 'short' })
const clockText = new Intl.DateTimeFormat('ru-RU', { timeZone: moscow, hour: '2-digit', minute: '2-digit' })
const shortDateText = new Intl.DateTimeFormat('ru-RU', { timeZone: moscow, day: 'numeric', month: 'short' })
const weekDateText = new Intl.DateTimeFormat('ru-RU', { timeZone: moscow, weekday: 'short', day: 'numeric', month: 'short' })
const hourMs = minuteMs * 60
const stepMs = 30 * minuteMs
const emptyClients = []
const slotsPerPage = 9
const maxServiceQuantity = 10_000
const verticalTimeline = '(max-width: 560px), (max-height: 500px) and (pointer: coarse)'

function changeDay(day, offset) {
  const date = new Date(day + 'T12:00:00Z')
  date.setUTCDate(date.getUTCDate() + offset)
  return date.toISOString().slice(0, 10)
}

function visitTime(time, day) {
  const clock = clockText.format(time)
  return dayText.format(time) === day ? clock : shortDateText.format(time) + ', ' + clock
}

function weekStart(day) {
  const weekday = new Date(day + 'T12:00:00Z').getUTCDay()
  return changeDay(day, -((weekday + 6) % 7))
}

function dayMidnight(day) {
  return Date.parse(day + 'T00:00:00+03:00')
}

function mayRunOverPlan({ order, start, end, uncertain }) {
  return (order.status === 'in_progress' || order.status === 'waiting') && !uncertain && end > start &&
    Number.isFinite(Date.parse(order.startedAt)) && !Number.isFinite(Date.parse(order.completedAt ?? order.deliveredAt))
}

function timelineTicks(start, end) {
  const times = [start]
  for (let time = (Math.floor(start / stepMs) + 1) * stepMs; time < end; time += stepMs) times.push(time)
  return times
}

function bookableSlots(bays, ranges, times, end, hours, duration = washQuickBookingMinutes) {
  const hold = duration * minuteMs
  const nearby = ranges.filter(range => washRangesOverlap(times[0], end + hold, range))
  return bays.flatMap((bay) => {
    const occupied = nearby.filter(({ order }) => order.bayId === bay.id)
    const slots = []
    for (const [column, time] of times.entries()) {
      const slotEnd = time + hold
      if (washBookingTimeAllowed(time, slotEnd, hours)) {
        const overlap = occupied.some((range) => washRangesOverlap(time, slotEnd, range))
        slots.push({ start: time, end: slotEnd, bay, column, overlap })
      }
    }
    return slots
  })
}

function packRanges(ranges, from, until) {
  const columns = (until - from) / stepMs
  const lanes = []
  const blocks = ranges.map((event) => {
    const first = (Math.max(event.start, from) - from) / stepMs
    const last = (Math.min(event.end, until) - from) / stepMs
    const width = last - first
    const marker = width < 1
    const cardWidth = marker ? Math.min(columns, 1) : width
    const cardStart = Math.min(first, columns - cardWidth)
    let lane = lanes.findIndex((end) => end <= cardStart)
    if (lane === -1) lane = lanes.length
    lanes[lane] = cardStart + cardWidth
    return { event, first, width, cardStart, cardWidth, marker, lane }
  })
  return { blocks, laneCount: Math.max(lanes.length, 1) }
}

function BookingCard({ event, day, employees, onOpenOrder, style, compact = false, marker = false, timelineDetail }) {
  const { order, start, end, uncertain, overdue } = event
  const plate = order.plate || 'Без госномера'
  const working = order.status === 'in_progress' || order.status === 'waiting'
  const [status, statusTone] = washOrderStatus(order)
  const workers = washOrderEmployeeNames(order, employees)
  const period = start === end
    ? visitTime(start, day) + (uncertain ? '' : ' · ' + formatWashDuration(0))
    : visitTime(start, day) + '–' + visitTime(end, day)
  const note = uncertain ? (working ? 'Время освобождения уточняется' : 'Длительность уточняется') : ''
  const work = working ? (order.items ?? []).filter(({ approval }) => !approval || approval === 'approved')
    .map(({ name, quantity }) => name && (quantity > 1 ? name + ' × ' + quantity : name)).filter(Boolean) : []
  const count = compact || marker ? 1 : 2
  const shown = work.slice(0, count).join(' · ')
  const description = [plate, period, status, overdue && 'Сверх плана', workers && 'Исполнители ' + workers, note, ...work]
    .filter(Boolean).join(' · ')
  const tone = working ? 'active' : uncertain ? 'uncertain' : 'reserved'

  return (
    <button type="button" className={'wash-booking-block ' + tone} data-marker={marker || undefined}
      data-overdue={overdue || undefined} data-timeline-detail={timelineDetail} style={style} onClick={() => onOpenOrder(order.id)}
      aria-label={description} title={description}>
      <strong className="wash-booking-plate">{plate}</strong>
      <small className="wash-booking-period-text">{uncertain && working ? visitTime(start, day) : period}</small>
      <small className="wash-booking-state" data-wash-order-tone={statusTone}>{status}</small>
      {overdue && <small className="wash-booking-overdue" data-wash-order-tone="red">Сверх плана</small>}
      {shown && <small className="wash-booking-service-summary">{shown}{work.length > count && ' · +' + (work.length - count)}</small>}
      {workers && <small className="wash-booking-assignee">{workers}</small>}
      {note && !compact && <small>{note}</small>}
    </button>
  )
}

function BookingTimeline({ bays, archivedBays, ranges, day, start, end, times, now, slots, employees, onBook, onOpenOrder, todayJump, hours, showAllHours }) {
  const scroller = useRef(null)
  const axisCorner = useRef(null)
  const currentTime = useRef(null)
  const count = (end - start) / stepMs
  const widths = times.map((time, index) => ((times[index + 1] ?? end) - time) / stepMs)
  const columnSizes = widths.map(width => 'calc(var(--wash-cell) * ' + width + ')').join(' ')
  const showNow = now >= start && now < end
  const offset = (now - start) / stepMs
  const referencedBays = new Set(ranges.map(({ order }) => order.bayId))
  const inactive = (archivedBays ?? []).filter(({ id }) => referencedBays.has(id))
  const visibleBays = [...bays, ...inactive.map(({ id, name }) => ({ id, name: `${name} (отключён)` }))]
  const validBays = new Set(visibleBays.map(({ id }) => id))
  const tracks = [...visibleBays, { id: '', name: 'Без бокса' }].map((bay) => {
    const windows = ranges.filter(({ order }) => bay.id ? order.bayId === bay.id : !validBays.has(order.bayId))
    const { blocks, laneCount } = packRanges(windows, start, end)
    const baySlots = slots.filter((slot) => slot.bay.id === bay.id)
    return { bay, blocks, baySlots, lanes: laneCount }
  })
  const postWidths = tracks.map(({ blocks, lanes }) => {
    const laneWidth = blocks.length
      ? Math.max(76, ...blocks.map(({ event: { order } }) => (order.plate || 'Без госномера').length * 7 + 12))
      : 52
    return laneWidth * lanes
  })

  useLayoutEffect(() => {
    const scroll = scroller.current
    const orientation = window.matchMedia(verticalTimeline)
    function revealCurrentTime() {
      const vertical = orientation.matches
      const marker = currentTime.current
      if (vertical) scroll.scrollLeft = 0
      else scroll.scrollTop = 0

      if (!marker) {
        if (vertical) scroll.scrollTop = 0
        else scroll.scrollLeft = 0
        return
      }

      const corner = axisCorner.current.getBoundingClientRect()
      const viewport = scroll.getBoundingClientRect()
      const point = marker.getBoundingClientRect()
      if (vertical) scroll.scrollTop += point.top - corner.bottom - (viewport.bottom - corner.bottom) / 3
      else scroll.scrollLeft += point.left - corner.right - (viewport.right - corner.right) / 3
    }

    revealCurrentTime()
    orientation.addEventListener('change', revealCurrentTime)
    return () => orientation.removeEventListener('change', revealCurrentTime)
  }, [day, start, showAllHours, todayJump])

  return (
    <div ref={scroller} className="wash-booking-scroll" role="region" aria-label="Календарь по боксам" tabIndex={0}>
      <div className="wash-booking-timeline" style={{
        '--wash-columns': count, '--wash-column-sizes': columnSizes,
        '--wash-first-cell': 'calc(var(--wash-cell) * ' + widths[0] + ')', '--wash-now': offset,
        '--wash-post-sizes': postWidths.map(width => `minmax(${width}px, 1fr)`).join(' '),
        '--wash-post-min-inline': postWidths.reduce((total, width) => total + width, 0) + 'px',
      }}>
        <div ref={axisCorner} className="wash-booking-post wash-booking-corner">
          <span className="wash-booking-corner-posts">Боксы</span>
          <span className="wash-booking-corner-time">Время</span>
        </div>
        <div className="wash-booking-axis">
          {times.map(time => <time key={time} className={time % hourMs === 0 ? 'is-hour' : undefined}
            data-outside-hours={!washBookingTimeAllowed(time, time, hours) || undefined}>
            {clockText.format(time)}
          </time>)}
          {showNow && <>
            <time className="wash-booking-now-label" dateTime={new Date(now).toISOString()}
              aria-label={'Текущее время: ' + clockText.format(now)}>{clockText.format(now)}</time>
            <span ref={currentTime} className="wash-booking-now" aria-hidden="true" />
          </>}
        </div>
        {tracks.map(({ bay, blocks, baySlots, lanes }, index) => (
          <div className="wash-booking-lane" key={bay.id} role="group" aria-label={bay.name}
            style={{ '--wash-post-column': index + 2 }}>
            <span className="wash-booking-post">{bay.name}</span>
            <div className="wash-booking-track" style={{ '--wash-lanes': lanes }}>
              {baySlots.map((slot) => (
                <button type="button" className="wash-booking-cell" key={slot.start} aria-haspopup="dialog"
                  title={slot.overlap ? 'Пересечение по времени' : undefined}
                  aria-label={'Записать клиента · ' + bay.name + ' · ' + clockText.format(slot.start) +
                    (slot.overlap ? ' · есть пересечение' : '')}
                  style={{ '--wash-slot-index': slot.column + 1 }} onClick={() => onBook(slot)} />
              ))}
              {blocks.map(({ event, first, width, cardStart, cardWidth, marker, lane }) => (
                <BookingTimelineEvent key={event.order.id} event={event} day={day} employees={employees}
                  first={first} width={width} cardStart={cardStart} cardWidth={cardWidth} marker={marker} lane={lane}
                  onOpenOrder={onOpenOrder} />
              ))}
              {showNow && <span className="wash-booking-now" aria-hidden="true" />}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function BookingTimelineEvent({ event, day, employees, first, width, cardStart, cardWidth, marker, lane, onOpenOrder }) {
  const laneIndex = lane + 1
  const timelineDetail = cardWidth >= 3 ? 'full' : cardWidth >= 2 ? 'status' : undefined
  return <>
    {marker && <span aria-hidden="true" className="wash-booking-interval" data-point={width === 0 || undefined} data-overdue={event.overdue || undefined}
      style={{ '--wash-event-start': first, '--wash-event-width': width, '--wash-event-lane': laneIndex }} />}
    <BookingCard event={event} day={day} employees={employees} marker={marker} onOpenOrder={onOpenOrder} timelineDetail={timelineDetail}
      style={{ '--wash-event-start': cardStart, '--wash-event-width': cardWidth, '--wash-event-lane': laneIndex }} />
  </>
}

function BookingWeek({ day, today, ranges, employees, onSelectDay, onOpenOrder }) {
  const first = weekStart(day)
  return <div className="wash-booking-week" aria-label="Записи на неделю">
    {Array.from({ length: 7 }, (_, index) => {
      const date = changeDay(first, index)
      const midnight = dayMidnight(date)
      const events = ranges.filter((event) => washRangeVisible(midnight, midnight + 24 * hourMs, event))
      return <section className="wash-booking-week-day" key={date}>
        <button type="button" className="wash-booking-week-date" aria-current={date === today ? 'date' : undefined}
          onClick={() => onSelectDay(date)}>{weekDateText.format(midnight)}</button>
        {events.length ? events.map(event => <BookingCard event={event} day={date} key={event.order.id} employees={employees}
          onOpenOrder={onOpenOrder} compact />) : <p>Нет записей</p>}
      </section>
    })}
  </div>
}

function knownClass(client, categories, orders) {
  if (!client) return ''
  const classIds = new Set(categories.map(({ id }) => id))
  if (classIds.has(client.vehicleCategoryId)) return client.vehicleCategoryId
  const key = plateKey(client.plate ?? '')
  if (!key) return ''
  const previous = orders.filter(order => classIds.has(order.vehicleCategoryId) && plateKey(order.plate ?? '') === key)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0]
  return previous?.vehicleCategoryId ?? ''
}

function plannedItems(plan, services, categoryId) {
  if (!plan || !categoryId) return []
  const rates = services.filter(service => service.vehicleCategoryId === categoryId)
  return plan.items.map(({ serviceId, definitionId, quantity }) => {
    const rate = rates.find(service => service.id === serviceId || (definitionId && service.definitionId === definitionId))
    if (!rate || (quantity > 1 && !rate.repeatable)) return null
    return { serviceId: rate.id, duration: rate.duration, quantity }
  })
}

function BookingDialog({ fixedSlot, slots, plan, day, clients, categories, services, orders, bays, ranges,
  onSave, onClose, onOpenOrder, hours, prefill, restored, onDraftChange, offline }) {
  const ref = useRef(null)
  const pending = useRef(false)
  const titleId = useId()
  const [values, setValues] = useState(() => restored?.values ? {
    ...restored.values, match: clients.find(({ id }) => id === restored.matchId) ?? null,
  } : {
    plate: prefill?.plate ?? '', phone: formatStoredPhone(prefill?.phone), clientName: prefill?.clientName ?? '',
    vehicle: prefill?.vehicle ?? '', notes: '', match: null, vehicleCategoryId: plan?.vehicleCategoryId ?? '', matchedCategoryId: '',
  })
  const [bayId, setBayId] = useState(() => restored?.bayId ?? slots[0]?.bay.id ?? '')
  const [selectedTime, setSelectedTime] = useState(() => restored?.selectedTime ?? null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState(null)
  const times = slots.filter(({ bay }) => bay.id === bayId)
  const slot = fixedSlot ?? (selectedTime == null ? times[0] : times.find(({ start }) => start === selectedTime))
  const choices = [...new Map(slots.map(({ bay }) => [bay.id, bay])).values()]
  const selectableCategories = selectableWashCategories(categories)
  const activeCategoryId = selectableCategories.some(({ id }) => id === values.vehicleCategoryId) ? values.vehicleCategoryId : ''
  const unavailableCategory = Boolean(values.vehicleCategoryId && !activeCategoryId)
  const items = plannedItems(plan, services, activeCategoryId)
  const invalidServices = plan && items.some(item => !item)
  const duration = invalidServices ? 0 : plan ? washWorkMinutes(items) : washQuickBookingMinutes
  const end = slot ? slot.start + duration * minuteMs : null
  const plate = plateKey(values.plate)
  const conflict = slot && ranges.find(range => (range.order.bayId === slot.bay.id
    || (plate && plateKey(range.order.plate ?? '') === plate)) && washRangesOverlap(slot.start, end, range))
  let bookingProblem = ''
  if (plan && unavailableCategory) bookingProblem = 'Прежний класс недоступен. Выберите актуальный подкласс автомобиля.'
  else if (plan && !activeCategoryId) bookingProblem = 'Выберите класс или подкласс автомобиля.'
  else if (plan && (invalidServices || !items.length)) {
    bookingProblem = 'Для этого класса часть выбранных услуг недоступна. Выберите другой класс или подберите окно заново.'
  } else if (slot && !bays.some(({ id }) => id === slot.bay.id)) {
    bookingProblem = 'Этот бокс недоступен. Выберите другое окно.'
  } else if (slot && !washBookingTimeAllowed(slot.start, end, hours)) {
    bookingProblem = 'Запись должна полностью укладываться в рабочие часы автомойки.'
  }

  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    dialog.querySelector('input')?.focus()
    return () => { if (dialog.open) dialog.close() }
  }, [])

  useLayoutEffect(() => {
    if (created) return
    const { match, ...fields } = values
    onDraftChange?.({ values: fields, matchId: match?.id, bayId, selectedTime: selectedTime ?? slot?.start ?? null })
  }, [bayId, created, onDraftChange, selectedTime, slot?.start, values])

  function change(field, value) {
    setError('')
    setValues(previous => ({ ...previous, [field]: value }))
  }

  function classForMatch(previous, client) {
    const matchedCategoryId = knownClass(client, categories, orders)
    const draftCategory = previous.vehicleCategoryId === previous.matchedCategoryId
      ? plan?.vehicleCategoryId ?? '' : previous.vehicleCategoryId
    return { matchedCategoryId, vehicleCategoryId: matchedCategoryId || draftCategory }
  }

  function changePlate(plate) {
    setError('')
    setValues((previous) => {
      const key = plateKey(plate)
      if (key === plateKey(previous.plate)) return { ...previous, plate }
      const matches = clientIdentifierIndex(clients).byPlate.get(key) ?? []
      const exact = matches.find(client => plateKey(client.plate ?? '') === key) ?? (matches.length === 1 ? matches[0] : null)
      const name = previous.match?.name === previous.clientName ? '' : previous.clientName
      const phone = formatStoredPhone(previous.match?.phone) === previous.phone ? '' : previous.phone
      const vehicle = previous.match?.vehicle === previous.vehicle ? '' : previous.vehicle
      return { ...previous, ...classForMatch(previous, exact), plate, clientName: name || exact?.name || '',
        phone: phone || formatStoredPhone(exact?.phone), vehicle: vehicle || exact?.vehicle || '', match: exact }
    })
  }

  function chooseClient(client) {
    setError('')
    setValues(previous => {
      const name = previous.match?.name === previous.clientName ? '' : previous.clientName
      const phone = formatStoredPhone(previous.match?.phone) === previous.phone ? '' : previous.phone
      const vehicle = previous.match?.vehicle === previous.vehicle ? '' : previous.vehicle
      return { ...previous, ...classForMatch(previous, client), plate: client.plate || previous.plate,
        phone: formatStoredPhone(client.phone) || phone, clientName: client.name || name,
        vehicle: client.vehicle || vehicle, match: client }
    })
  }

  async function submit(event) {
    event.preventDefault()
    if (pending.current) return
    if (offline) return setError('Черновик сохранён на устройстве. Для создания записи подключитесь к интернету.')
    const plate = values.plate.trim().toUpperCase()
    const phone = values.phone.trim()
    if (!plateKey(plate)) return setError('Введите буквы или цифры госномера.')
    if (phone && !hasWashIntakePhone(phone)) return setError('Укажите полный телефон клиента.')
    if (!slot) return setError('Выберите время записи.')
    if (bookingProblem) return
    pending.current = true
    setError('')
    setBusy(true)
    try {
      const saved = await onSave({ ...(plan ? { items: items.map(({ serviceId, quantity }) => ({ serviceId, quantity })) } : { quickWashBooking: true }),
        ...(activeCategoryId ? { vehicleCategoryId: activeCategoryId } : {}),
        vehicle: values.vehicle.trim(), status: 'scheduled', plate, phone,
        scheduledAt: new Date(slot.start).toISOString(), bayId: slot.bay.id,
        clientName: values.clientName.trim(), notes: values.notes.trim() })
      if (!saved?.id || saved.offlinePending) throw new Error('Сервер не подтвердил запись. Попробуйте ещё раз.')
      setCreated(saved)
      onDraftChange?.(null)
    } catch (reason) {
      setError(reason?.message || 'Не удалось создать запись. Попробуйте ещё раз.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <dialog ref={ref} className="wash-booking-dialog" aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}
      onClick={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
      <div className="wash-booking-dialog-body">
        <button type="button" className="btn ghost wash-booking-back" onClick={onClose} disabled={busy}>
          <Icon name="chevLeft" size={18} /> К записям
        </button>
        <header className="wash-booking-dialog-heading">
          <h2 id={titleId}>{created ? 'Запись создана' : 'Записать клиента'}</h2>
          <p>{[shortDateText.format(slot?.start ?? dayMidnight(day)), slot && (duration > 0
            ? clockText.format(slot.start) + '–' + visitTime(end, dayText.format(slot.start)) : clockText.format(slot.start)), slot?.bay.name,
            !invalidServices && formatWashDuration(duration)].filter(Boolean).join(' · ')}</p>
        </header>
        {created ? <div className="wash-booking-dialog-actions">
          <button type="button" className="btn solid" onClick={() => { onClose(); onOpenOrder(created.id) }}>Открыть заказ</button>
        </div> : <form className="wash-booking-form" aria-busy={busy} onSubmit={submit}>
          {!fixedSlot && <div className="wash-booking-form-grid">
            <label>Бокс<select value={bayId} disabled={busy} onChange={(event) => { setBayId(event.target.value); setSelectedTime(null); setError('') }}>
              {bayId && !choices.some(({ id }) => id === bayId) && <option value={bayId} disabled>Бокс недоступен</option>}
              {choices.map(bay => <option value={bay.id} key={bay.id}>{bay.name}</option>)}
            </select></label>
            <label>Время<select value={slot?.start ?? ''} disabled={busy} onChange={(event) => { setSelectedTime(Number(event.target.value)); setError('') }}>
              {!slot && <option value="" disabled>Выберите время</option>}
              {times.map(({ start }) => <option value={start} key={start}>{clockText.format(start)}</option>)}
            </select></label>
          </div>}
          <div className="wash-booking-form-grid">
            <OrderIdentifierLookup field="plate" value={values.plate} clients={clients} onChange={changePlate}
              onSelect={chooseClient} disabled={busy} offline touchSelect />
            <OrderIdentifierLookup field="phone" value={values.phone} clients={clients} onChange={(value) => change('phone', value)}
              onSelect={chooseClient} disabled={busy} offline touchSelect washPhone required={false} />
          </div>
          <div className="wash-booking-form-grid">
            <label>Марка и модель<VehicleModelInput wash name="vehicle" value={values.vehicle}
              onChange={(value) => change('vehicle', value)} disabled={busy} /></label>
            <label>Класс автомобиля
              <select aria-label="Класс автомобиля" value={activeCategoryId}
                onChange={(event) => change('vehicleCategoryId', event.target.value)} disabled={busy} required={Boolean(plan)}>
                <option value="">{plan ? 'Выберите класс' : 'Не указан'}</option>
                {selectableCategories.map(category => <option value={category.id} key={category.id}>{vehicleCategoryLabel(category)}</option>)}
              </select>
            </label>
          </div>
          <div className="wash-booking-form-grid">
            <label>Имя клиента<input value={values.clientName} onChange={(event) => change('clientName', event.target.value)}
              disabled={busy} maxLength={140} autoComplete="name" /></label>
            <label>Комментарий<textarea value={values.notes} onChange={(event) => change('notes', event.target.value)} disabled={busy} rows={2} maxLength={4000} /></label>
          </div>
          {!plan && unavailableCategory && <p className="wash-booking-message" role="status">
            Прежний класс недоступен. Можно выбрать подкласс или записать клиента без класса.
          </p>}
          {conflict && !bookingProblem && <p className="wash-booking-message" role="status">
            Время пересекается с другой записью или мойкой. Запись можно сохранить.
          </p>}
          {(error || bookingProblem) && <p className="wash-booking-error" role="alert">{error || bookingProblem}</p>}
          <div className="wash-booking-dialog-actions"><button type="submit" className="btn solid" disabled={busy || !slot || Boolean(bookingProblem)}>
            {busy ? 'Сохраняем…' : 'Записать'}
          </button></div>
        </form>}
      </div>
    </dialog>
  )
}

export default function WashBookings({ state, onOpenOrder, onNewOrder, onQuickBooking, initialDay, callPrefill,
  recoveryBooking, onRecoveryBookingChange, offline = false }) {
  const [now, setNow] = useState(() => Date.now())
  const [day, setDay] = useState(() => recoveryBooking?.day || initialDay || dayText.format(Date.now()))
  const [week, setWeek] = useState(false)
  const [quick, setQuick] = useState(() => recoveryBooking?.form ? {
    fixedSlot: recoveryBooking.fixedSlot, plan: recoveryBooking.plan, restored: recoveryBooking.form,
  } : null)
  const [vehicleCategoryId, setVehicleCategoryId] = useState('')
  const [serviceQuantities, setServiceQuantities] = useState({})
  const [bayId, setBayId] = useState('')
  const [after, setAfter] = useState(null)
  const [showAllHours, setShowAllHours] = useState(false)
  const [todayJump, setTodayJump] = useState(0)
  const [limit, setLimit] = useState(slotsPerPage)

  const reportBookingDraft = useCallback((form) => {
    onRecoveryBookingChange?.(form && { day, fixedSlot: quick?.fixedSlot, plan: quick?.plan, form })
  }, [day, onRecoveryBookingChange, quick])

  const plannedRanges = useMemo(() => state.orders.map(washOrderRange).filter(Boolean)
    .map(range => ({ ...range, timed: mayRunOverPlan(range) }))
    .sort((first, second) => first.start - second.start), [state.orders])
  const nextDeadline = plannedRanges.reduce((next, range) =>
    range.timed && range.end >= now ? Math.min(next, range.end) : next, Infinity)

  useEffect(() => {
    const sync = () => { if (!document.hidden) setNow(Date.now()) }
    const tick = window.setInterval(sync, minuteMs)
    window.addEventListener('focus', sync)
    window.addEventListener('pageshow', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      window.clearInterval(tick)
      window.removeEventListener('focus', sync)
      window.removeEventListener('pageshow', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [])

  useEffect(() => {
    if (nextDeadline - now > minuteMs) return
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(1, nextDeadline + 1 - Date.now()))
    return () => window.clearTimeout(timer)
  }, [nextDeadline, now])

  const today = dayText.format(now)
  const midnight = dayMidnight(day)
  const nextMidnight = midnight + 24 * hourMs
  const hours = state.washHours
  const working = washBookingHours(hours)
  const afterTime = after ?? (!working ? '09:00' : working.closes > 1440 ? '00:00' : hours.opensAt)
  const earliest = afterTime ? Date.parse(day + 'T' + afterTime + ':00+03:00') : midnight
  const categories = state.vehicleCategories ?? []
  const selectableCategories = selectableWashCategories(categories)
  const activeCategoryId = selectableCategories.some(({ id }) => id === vehicleCategoryId) ? vehicleCategoryId : ''
  const availableServices = activeCategoryId ? state.services.filter((service) => service.vehicleCategoryId === activeCategoryId) : []
  const items = availableServices.filter(({ id, definitionId }) => serviceQuantities[definitionId ?? id] > 0)
    .map(({ id, definitionId, name, price, duration, repeatable }) => ({
      serviceId: id, definitionId, name, price, duration, repeatable, kind: 'service',
      quantity: repeatable ? serviceQuantities[definitionId ?? id] : 1,
    }))
  const duration = washWorkMinutes(items)
  const emptySlotMessage = items.length ? 'На выбранный день подходящих окон нет.' : 'Выберите услуги, чтобы подобрать время.'
  const eligibleBays = state.bays.filter(({ id }) => !bayId || bayId === id)
  const seen = new Set()
  const slots = items.length ? findWashSlots({
    orders: state.orders, bays: eligibleBays, start: earliest, end: nextMidnight + duration * minuteMs,
    duration, now, hours,
  }).filter((slot) => {
    if (slot.start >= nextMidnight || seen.has(slot.start)) return false
    seen.add(slot.start)
    return true
  }) : []

  const allRanges = plannedRanges.map(range => range.timed && range.end < now ? { ...range, end: now, overdue: true } : range)
  const conflictRanges = allRanges.map(range => range.uncertain ? washBookingConflictRange(range.order, now) : range)
  const dayRanges = allRanges.filter(range => washRangeVisible(midnight, nextMidnight, range))
  const currentOrNoon = day === today ? now : midnight + 12 * hourMs
  const opening = midnight + (working?.opens ?? 8 * 60) * minuteMs
  const closing = midnight + (working?.closes ?? 21 * 60) * minuteMs
  const early = Math.min(opening, earliest, currentOrNoon, ...dayRanges.map(({ start }) => start))
  const late = Math.max(closing, earliest + hourMs, currentOrNoon + minuteMs,
    ...dayRanges.map(({ start, end }) => Math.max(start + minuteMs, end)))
  const start = showAllHours ? midnight : working ? opening : Math.max(midnight, Math.floor(early / hourMs) * hourMs)
  const hasOverrunBeyondClosing = working && allRanges.some(range => range.overdue && range.start < closing && range.end > closing)
  const workingPeriodEnd = closing > nextMidnight ? nextMidnight + 24 * hourMs : nextMidnight
  const closingWithOverrun = hasOverrunBeyondClosing ? Math.min(workingPeriodEnd, Math.ceil((now + 1) / stepMs) * stepMs) : closing
  const end = showAllHours ? nextMidnight : working ? closingWithOverrun : Math.min(nextMidnight, Math.ceil(late / hourMs) * hourMs)
  const ranges = allRanges.filter(range => washRangeVisible(start, end, range))
  const outsideWorkHours = working && dayRanges.some(range => range.start < opening ||
    range.start >= closing || range.end > closing)
  const times = timelineTicks(start, end)
  const canBook = typeof onQuickBooking === 'function'
  const bookings = canBook ? bookableSlots(state.bays, conflictRanges, times, end, hours) : []
  const manualSlots = canBook && items.length
    ? bookableSlots(eligibleBays, conflictRanges, times.filter(time => time >= earliest), end, hours, duration) : []
  const quickSlots = quick?.restored && !quick.fixedSlot
    ? quick.plan ? bookableSlots(state.bays, conflictRanges, times, end, hours, washWorkMinutes(quick.plan.items)) : bookings
    : quick?.slots ?? []
  const employees = state.employees ?? []
  const periodStart = week ? weekStart(day) : day
  const period = week ? shortDateText.format(dayMidnight(periodStart)) + ' — ' + shortDateText.format(dayMidnight(changeDay(periodStart, 6)))
    : day === today ? 'Сегодня' : shortDateText.format(midnight)

  function selectDay(date) {
    setDay(date)
    setLimit(slotsPerPage)
  }

  function goToToday() {
    const time = Date.now()
    setNow(time)
    selectDay(dayText.format(time))
    setTodayJump((jump) => jump + 1)
  }

  function selectCategory(id) {
    setVehicleCategoryId(id)
    setServiceQuantities({})
    setLimit(slotsPerPage)
  }

  function setServiceQuantity(id, quantity) {
    setServiceQuantities((quantities) => ({ ...quantities, [id]: quantity }))
    setLimit(slotsPerPage)
  }

  function book(slot) {
    if (canBook) {
      setQuick({ fixedSlot: slot, slots: [], plan: { vehicleCategoryId: activeCategoryId, items } })
      return
    }
    onNewOrder?.({
      initialStatus: 'scheduled',
      scheduledAt: new Date(slot.start).toISOString(),
      bayId: slot.bay.id,
      vehicleCategoryId: activeCategoryId,
      items,
    })
  }

  return (
    <div className="wash-booking">
      <header className="wash-booking-heading">
        <h1>Записи</h1>
      </header>

      <section className="crm-panel wash-booking-calendar" aria-labelledby="wash-calendar-heading">
        <div className="wash-booking-toolbar">
          <h2 className="wash-booking-screen-reader" id="wash-calendar-heading">Календарь записи</h2>
          <div className="wash-booking-date-controls">
            <div className="wash-booking-stepper">
              <button type="button" className="wash-booking-arrow" aria-label={week ? 'Предыдущая неделя' : 'Предыдущий день'}
                onClick={() => selectDay(changeDay(day, week ? -7 : -1))}><Icon name="chevLeft" size={18} /></button>
              <button type="button" className="wash-booking-period" aria-label="К сегодняшней дате" onClick={goToToday}>
                <span aria-live="polite">{period}</span>
              </button>
              <button type="button" className="wash-booking-arrow" aria-label={week ? 'Следующая неделя' : 'Следующий день'}
                onClick={() => selectDay(changeDay(day, week ? 7 : 1))}><Icon name="chevRight" size={18} /></button>
            </div>
            <DateField type="date" value={day} onChange={selectDay} aria-label="Дата записи" required commitOnDaySelect />
            <div className="wash-booking-view" role="group" aria-label="Вид расписания">
              <button type="button" className="btn ghost" aria-pressed={!week} onClick={() => setWeek(false)}>День</button>
              <button type="button" className="btn ghost" aria-pressed={week} onClick={() => setWeek(true)}>Неделя</button>
            </div>
          </div>
          {canBook && <button type="button" className="btn solid wash-booking-add"
            aria-haspopup="dialog" disabled={!bookings.length}
            onClick={() => setQuick({ fixedSlot: null, slots: bookings })}>Записать клиента</button>}
        </div>
        {week ? <BookingWeek day={day} today={today} ranges={allRanges} employees={employees} onOpenOrder={onOpenOrder}
          onSelectDay={(date) => { selectDay(date); setWeek(false) }} />
          : <BookingTimeline bays={state.bays} archivedBays={state.archivedBays} ranges={ranges} day={day} start={start} end={end} times={times} now={now} slots={bookings}
            employees={employees} onBook={(fixedSlot) => setQuick({ fixedSlot, slots: bookings })} onOpenOrder={onOpenOrder}
            todayJump={todayJump} hours={hours} showAllHours={showAllHours} />}
        {!state.bays.length && <p className="wash-booking-message">Добавьте боксы в настройках автомойки.</p>}
        {!week && <div className="wash-booking-toolbar wash-booking-key">
          <small>{working ? 'Рабочие часы ' + hours.opensAt + '–' + hours.closesAt +
            (working.closes >= 1440 ? ' · до следующего дня' : '') + ' · МСК' : 'Московское время'}
            {!showAllHours && outsideWorkHours && <span>Есть записи вне рабочего времени</span>}
          </small>
          <button type="button" className="btn ghost" aria-pressed={showAllHours} onClick={() => setShowAllHours(!showAllHours)}>Весь день</button>
        </div>}
      </section>

      {quick && <BookingDialog fixedSlot={quick.fixedSlot} slots={quickSlots} plan={quick.plan} day={day}
        clients={state.clients ?? emptyClients} categories={categories} services={state.services} orders={state.orders} ranges={conflictRanges}
        bays={state.bays} hours={hours} onSave={onQuickBooking} onClose={() => { reportBookingDraft(null); setQuick(null) }}
        onOpenOrder={onOpenOrder} prefill={callPrefill} restored={quick.restored} onDraftChange={reportBookingDraft} offline={offline} />}

      <details className="crm-panel wash-booking-advanced">
        <summary>Подобрать время по услугам</summary>
        <div className="wash-booking-details">
        <section className="crm-panel wash-booking-services" aria-labelledby="wash-services-heading">
          <div className="crm-panel-heading">
            <h2 id="wash-services-heading">Услуги</h2>
            {items.length > 0 && <span className="wash-booking-duration" role="status">{formatWashDuration(duration)}</span>}
          </div>
          <label className="wash-booking-category">Категория автомобиля
            <select value={activeCategoryId} onChange={(event) => selectCategory(event.target.value)} disabled={!selectableCategories.length}>
              <option value="" disabled>Выберите категорию</option>
              {selectableCategories.map((category) => (
                <option key={category.id} value={category.id}>{vehicleCategoryLabel(category)}</option>
              ))}
            </select>
          </label>
          {!selectableCategories.length && <p className="wash-booking-message">Добавьте категории в настройках автомойки.</p>}
          {vehicleCategoryId && !activeCategoryId && selectableCategories.length > 0 &&
            <p className="wash-booking-message">Прежний класс недоступен. Выберите актуальный подкласс автомобиля.</p>}
          {activeCategoryId && availableServices.length === 0 && (
            <p className="wash-booking-message">Добавьте услуги для этой категории в настройках автомойки.</p>
          )}
          {availableServices.length > 0 && (
            <div className="wash-booking-service-list">
              {availableServices.map(({ id, definitionId, name, price, duration: minutes, repeatable }) => {
                const key = definitionId ?? id
                const quantity = serviceQuantities[key] ?? 0
                return (
                  <div className="wash-booking-service" key={id}>
                    <label>
                      <input type="checkbox" checked={quantity > 0} onChange={(event) => setServiceQuantity(key, Number(event.target.checked))} />
                      <span>{name}</span>
                      <small><span className="wash-number">{money(price)}</span> · {formatWashDuration(minutes)}</small>
                    </label>
                    {repeatable && quantity > 0 && (
                      <div className="wash-booking-quantity" role="group" aria-label={'Количество · ' + name}>
                        <button type="button" aria-label={'Уменьшить количество · ' + name} disabled={quantity <= 1}
                          onClick={() => setServiceQuantity(key, quantity - 1)}>−</button>
                        <output>{quantity}</output>
                        <button type="button" aria-label={'Увеличить количество · ' + name} disabled={quantity >= maxServiceQuantity}
                          onClick={() => setServiceQuantity(key, quantity + 1)}>+</button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </section>

        <section className="crm-panel wash-booking-free" aria-labelledby="wash-free-heading">
          <div className="crm-panel-heading">
            <h2 id="wash-free-heading">Свободные окна</h2>
          </div>
          <div className="wash-booking-filters">
            <label>Бокс
              <select value={bayId} onChange={(event) => { setBayId(event.target.value); setLimit(slotsPerPage) }}>
                <option value="">Любой</option>
                {state.bays.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            <div>Не раньше
              <DateField type="time" value={afterTime} onChange={(time) => { setAfter(time); setLimit(slotsPerPage) }}
                aria-label="Искать время не раньше" />
            </div>
          </div>
          {slots.length > 0 ? (
            <>
              <div className="wash-booking-slots">
                {slots.slice(0, limit).map((slot) => (
                  <button type="button" key={slot.bay.id + ':' + slot.start} aria-haspopup={onQuickBooking ? 'dialog' : undefined}
                    onClick={() => book(slot)}>
                    <strong>{clockText.format(slot.start)} – {visitTime(slot.end, day)}</strong>
                    <span>{slot.bay.name}</span>
                  </button>
                ))}
              </div>
              {slots.length > limit && (
                <button type="button" className="btn ghost" onClick={() => setLimit((count) => count + slotsPerPage)}>Ещё варианты</button>
              )}
            </>
          ) : (
            <p className="wash-booking-message" role="status">
              {emptySlotMessage}
            </p>
          )}
          {manualSlots.length > 0 && <button type="button" className="btn ghost" aria-haspopup="dialog"
            onClick={() => setQuick({ fixedSlot: null, slots: manualSlots, plan: { vehicleCategoryId: activeCategoryId, items } })}>
            Выбрать время вручную
          </button>}
        </section>
        </div>
      </details>
    </div>
  )
}

