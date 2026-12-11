import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import DateField from '../components/DateField.jsx'
import { intakeId } from './detailingIntakeId.js'
import Icon from '../components/Icon.jsx'
import { detailingIntakeIssue } from '../../shared/detailing-intake.mjs'
import { minuteMs, overlaps, serviceBookingCanOverlap, serviceBookingHours, serviceBookingRange, serviceBookingStart, serviceBookingTimeAllowed } from '../../shared/service-booking.mjs'
import { api, hasOutstandingBalance, hasPendingCrmWrites, plateKey, STATUS } from './data.js'
import OrderClientLookup from './OrderClientLookup.jsx'
import OrderIdentifierLookup from './OrderIdentifierLookup.jsx'
import VehicleModelInput from './VehicleModelInput.jsx'
import { workspacePhoneQuery } from './WorkspaceNavigationDrawer.jsx'
import { touchDetailingViewport } from './detailingViewport.js'
import { clientIdentifierIndex, phoneKey } from './orderClientIndex.js'
import { formatSavedPhone } from './orderPhone.js'
import { formatStoredPhone } from './phone-format.js'
import { formatServiceWorkDuration, serviceWorkMinutes } from '../../shared/service-readiness.mjs'
import './service-bookings.css'

const zone = 'Europe/Moscow'
const dayMinutes = 1_440
const stepMinutes = 30
const dayKey = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
const dateText = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' })
const compactDateText = new Intl.DateTimeFormat('ru-RU', { timeZone: zone, day: 'numeric', month: 'long' })
const weekdayText = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'numeric' })
const clockText = new Intl.DateTimeFormat('ru-RU', { timeZone: zone, hour: '2-digit', minute: '2-digit' })
const compactTimelineQuery = '(max-width: 600px)'
const detailingTimelineQuery = `${workspacePhoneQuery}, ${touchDetailingViewport}`
const bookingRefreshInterval = 15_000
const scheduledAppointment = { status: 'scheduled' }
const unassignedPost = { id: null, name: 'Без поста' }
const unassignedChoice = 'no-post'

function subscribeToTimelineWidth(listener, viewportQuery = compactTimelineQuery) {
  const query = window.matchMedia(viewportQuery)
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}

function compactTimeline() {
  return window.matchMedia(compactTimelineQuery).matches
}

function subscribeToMobileDetailing(listener) {
  return subscribeToTimelineWidth(listener, detailingTimelineQuery)
}

function mobileDetailingTimeline() {
  return window.matchMedia(detailingTimelineQuery).matches
}

function changeDay(day, delta) {
  const date = new Date(day + 'T12:00:00Z')
  date.setUTCDate(date.getUTCDate() + delta)
  return date.toISOString().slice(0, 10)
}

function displayDay(initialDay, today) {
  const date = new Date(initialDay + 'T12:00:00Z')
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === initialDay
    ? initialDay : today
}

function currentShiftDay(now, closes) {
  const date = dayKey.format(now)
  const midnight = Date.parse(date + 'T00:00:00+03:00')
  return now - midnight < (closes - dayMinutes) * minuteMs ? changeDay(date, -1) : date
}

function showDate(day) {
  return dateText.format(new Date(day + 'T12:00:00Z'))
}

function weekStart(day) {
  return changeDay(day, -((new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7))
}

function localTime(minutes) {
  const hours = Math.floor(minutes / 60) % 24
  return String(hours).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0')
}

function minuteOf(time) {
  const [hour, minute] = time.split(':').map(Number)
  return hour * 60 + minute
}

function workSlots(opens, closes) {
  const slots = []
  for (let start = opens; start < closes;) {
    const end = Math.min(closes, (Math.floor(start / stepMinutes) + 1) * stepMinutes)
    slots.push({ start, end })
    start = end
  }
  return slots
}

function visitTime(moment, day) {
  const time = clockText.format(moment)
  const date = dayKey.format(moment)
  return date === day ? time : `${compactDateText.format(moment)}, ${time}`
}

function workReadiness(order, now, day) {
  const promised = Date.parse(order.promisedAt)
  if (!Number.isFinite(promised)) return 'Готовность не указана'
  const deadline = visitTime(promised, day)
  return promised <= now ? `Срок прошёл · к ${deadline}` : `Готовность к ${deadline}`
}

function useServiceSchedule(state, offline, lookupUserId) {
  const [snapshot, setSnapshot] = useState(null)
  const orders = state.orders
  useEffect(() => {
    if (offline) return undefined
    const controller = new AbortController()
    const account = lookupUserId ? `&offlineUserId=${encodeURIComponent(lookupUserId)}` : ''
    let loading = false

    async function refresh() {
      if (loading || document.hidden || !navigator.onLine || hasPendingCrmWrites()) return
      loading = true
      try {
        const calendar = await api(`/booking/state?enterprise=service${account}`, { signal: controller.signal, cache: 'no-store' })
        if (!controller.signal.aborted && !hasPendingCrmWrites()) setSnapshot({ orders, calendar })
      } catch {
        // Keep the last available schedule until the next successful read.
      } finally {
        loading = false
      }
    }

    void refresh()
    const timer = window.setInterval(refresh, bookingRefreshInterval)
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [offline, lookupUserId, orders])

  if (offline || snapshot?.orders !== orders) return state
  const pending = orders.filter(({ offlinePending }) => offlinePending)
  return { ...snapshot.calendar, orders: [...snapshot.calendar.orders, ...pending] }
}

function bookingTime({ start, bay }) {
  return { scheduledAt: new Date(start).toISOString(), bayId: bay.id }
}

function orderServices(order) {
  return (order.items ?? [])
    .filter(({ kind, approval }) => kind !== 'part' && approval !== 'declined')
    .map(({ name }) => name)
    .join(', ')
}

function bookingCard(order, start, end, day) {
  const number = order.number && !order.offlinePending ? `№ ${order.number}` : ''
  const client = order.clientName || order.clientOrganization?.name || ''
  const model = order.vehicle || ''
  const year = String(order.productionYear ?? '')
  const vehicle = [model, year && !model.split(/\D+/).includes(year) && year, order.plate].filter(Boolean).join(' · ')
  const title = [number, client || model || order.plate].filter(Boolean).join(' · ') || 'Запись'
  const phone = formatSavedPhone(order.phone)
  const reason = order.notes?.trim() || ''
  const services = orderServices(order)
  const [statusLabel, statusColor] = order.offlinePending
    ? [order.offlineError ? 'Не отправлено' : 'На этом ПК', 'neutral']
    : STATUS[order.status] ?? [order.status, 'neutral']
  const time = visitTime(start, day)
  const ready = end > start ? visitTime(end, day) : ''
  const period = ready ? `${time} — ${ready}` : time
  return { number, client, vehicle, title, phone, reason, services, statusLabel, statusColor, time, ready, period }
}

function BookingPreview({ booking, onClose, onOpenOrder }) {
  const dialog = useRef(null)
  const titleId = useId()
  const { order, post, start, end, card } = booking
  const { title, client, vehicle, phone, reason, services, statusLabel, statusColor, time, ready } = card

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  function close() {
    dialog.current.close()
    onClose()
  }

  return <dialog ref={dialog} className="service-booking-dialog service-booking-preview" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); close() }}
    onClick={(event) => { if (event.target === event.currentTarget) close() }}>
    <section className="service-booking-dialog-body">
      <header className="crm-panel-heading service-booking-dialog-heading">
        <div><h2 id={titleId}>{title}</h2><span className={`crm-badge ${statusColor}`}>{statusLabel}</span></div>
        <button type="button" className="service-booking-date-btn" aria-label="Закрыть сведения о записи" onClick={close} autoFocus>
          <Icon name="close" size={18} />
        </button>
      </header>
      <dl className="service-booking-preview-facts">
        <div><dt>Начало</dt><dd><time dateTime={new Date(start).toISOString()}>{time}</time></dd></div>
        <div><dt>Плановая готовность</dt>
          <dd>{ready ? <time dateTime={new Date(end).toISOString()}>{ready}</time> : 'Не указана'}</dd></div>
        <div><dt>Пост</dt><dd>{post}</dd></div>
        {vehicle && <div><dt>Автомобиль</dt><dd>{vehicle}</dd></div>}
        {client && <div><dt>Клиент</dt><dd>{client}</dd></div>}
        {phone && <div><dt>Телефон</dt><dd>{phone}</dd></div>}
        {reason && <div className="service-booking-preview-wide"><dt>Причина обращения</dt><dd>{reason}</dd></div>}
        {services && services !== reason && <div className="service-booking-preview-wide"><dt>Работы</dt><dd>{services}</dd></div>}
      </dl>
      {order.offlinePending && <p role="status">{order.offlineError || 'Запись откроется после синхронизации.'}</p>}
      <div className="service-booking-choice-actions">
        {!order.offlinePending && <button type="button" className="btn solid" onClick={() => { close(); onOpenOrder(order.id) }}>
          Открыть заказ-наряд <Icon name="arrowUpRight" size={17} />
        </button>}
      </div>
    </section>
  </dialog>
}

function compareCreated(first, second) {
  return Date.parse(first.order.createdAt) - Date.parse(second.order.createdAt) ||
    String(first.order.number ?? first.order.id).localeCompare(String(second.order.number ?? second.order.id), 'ru', { numeric: true })
}

function stackRanges(intervals, assigned) {
  const laneEnds = []
  const groups = []
  const blocks = intervals.map((range) => {
    const openLane = laneEnds.findIndex((previous) => !overlaps(range.start, range.end, previous))
    const lane = openLane < 0 ? laneEnds.length : openLane
    laneEnds[lane] = range
    const block = { ...range, lane, conflict: false, first: false }
    if (assigned) {
      const previous = groups.at(-1)
      if (previous && overlaps(range.start, range.end, previous)) {
        previous.end = Math.max(previous.end, range.end)
        previous.blocks.push(block)
      } else {
        groups.push({ start: range.start, end: range.end, blocks: [block] })
      }
    }
    return block
  })
  for (const group of groups) {
    if (group.blocks.length < 2) continue
    const conflicts = group.blocks.filter((block) => group.blocks.some((other) => other !== block &&
      !serviceBookingCanOverlap(block.order, other.order) && overlaps(block.start, block.end, other)))
    conflicts.forEach((block) => { block.conflict = true })
    if (conflicts.length) conflicts.sort(compareCreated)[0].first = true
  }
  return { blocks: blocks.sort(compareCreated), lanes: Math.max(laneEnds.length, 1) }
}

function Timeline({ columns, slots, day, midnight, dayStart, dayEnd, now, readOnly, scheduledOnly,
  onOpenOrder, onChoose, onResize, onMove }) {
  const gesture = useRef(null)
  const suppressClick = useRef(null)
  const [resize, setResize] = useState(null)
  const [move, setMove] = useState(null)
  const [bookingError, setBookingError] = useState('')
  const [preview, setPreview] = useState(null)
  const slotCount = (dayEnd - dayStart) / stepMinutes
  const from = midnight + dayStart * minuteMs
  const to = midnight + dayEnd * minuteMs
  const offset = (time) => 100 * (Math.min(to, Math.max(from, time)) - from) / (to - from)
  const currentPosition = now >= from && now < to ? offset(now) + '%' : undefined
  const BookingCard = readOnly ? 'div' : 'button'

  function beginResize(event, block, ranges) {
    if (event.pointerType !== 'mouse' || event.button !== 0 || resize || move || gesture.current) return
    event.preventDefault()
    event.stopPropagation()
    const handle = event.currentTarget
    const width = handle.closest('.service-booking-track').getBoundingClientRect().width
    if (!width) return
    const boundaries = slots.map(({ end }) => midnight + end * minuteMs).filter((time) => time > block.start)
    if (!boundaries.length) return
    handle.focus({ preventScroll: true })
    handle.setPointerCapture(event.pointerId)
    gesture.current = { ...block, kind: 'resize', handle, pointerId: event.pointerId, x: event.clientX, width, boundaries, ranges, endBefore: block.end }
    setBookingError('')
    setResize({ id: block.order.id, end: block.end })
  }

  function updateResize(event) {
    const current = gesture.current
    if (current?.kind !== 'resize' || event.pointerId !== current.pointerId) return
    const delta = event.clientX - current.x
    const target = current.endBefore + delta / current.width * (to - from)
    const end = Math.abs(delta) < 3 ? current.endBefore
      : current.boundaries.reduce((closest, time) => Math.abs(time - target) < Math.abs(closest - target) ? time : closest)
    const clashing = end === current.endBefore ? null : current.ranges.find(({ order, ...range }) =>
      order.id !== current.order.id && !serviceBookingCanOverlap(current.order, order) && overlaps(current.start, end, range))
    current.end = end
    current.conflict = clashing?.order
    setResize({ id: current.order.id, end, conflict: current.conflict })
  }

  function clearGesture(current) {
    gesture.current = null
    if (current.handle.hasPointerCapture(current.pointerId)) current.handle.releasePointerCapture(current.pointerId)
  }

  function cancelGesture(event) {
    const current = gesture.current
    if (!current || (event.pointerId != null && event.pointerId !== current.pointerId)) return
    clearGesture(current)
    if (current.kind === 'move') {
      suppressClick.current = current.order.id
      setMove(null)
    } else setResize(null)
  }

  async function finishResize(event) {
    const current = gesture.current
    if (current?.kind !== 'resize' || event.pointerId !== current.pointerId) return
    updateResize(event)
    clearGesture(current)
    if (current.end === current.endBefore || current.conflict) {
      setResize(null)
      if (current.conflict) setBookingError(`Пост занят нарядом № ${current.conflict.number}. Выберите другое время готовности.`)
      return
    }
    setResize({ id: current.order.id, end: current.end, saving: true })
    try {
      await onResize(current.order, new Date(current.end).toISOString())
    } catch (reason) {
      setBookingError(reason.message || 'Не удалось изменить время готовности.')
    } finally {
      setResize(null)
    }
  }

  function beginMove(event, block, bayId, canMove) {
    suppressClick.current = null
    if (!canMove || event.pointerType !== 'mouse' || event.button !== 0 || resize || move || gesture.current) return
    const handle = event.currentTarget
    const track = handle.closest('.service-booking-track')
    const { width, left } = track.getBoundingClientRect()
    if (!width) return
    handle.focus({ preventScroll: true })
    handle.setPointerCapture(event.pointerId)
    gesture.current = {
      ...block, kind: 'move', handle, bayId, pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      grabOffset: event.clientX - left - (block.start - from) * width / (to - from),
      boundaries: slots.map(({ start }) => midnight + start * minuteMs),
      timeline: track.parentElement,
    }
  }

  function moveTarget(event, current) {
    const track = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-booking-bay]')
    if (!track || track.parentElement !== current.timeline) return null
    const bay = columns.find(({ id }) => (id ?? '') === track.dataset.bookingBay)
    if (!bay) return null
    const { width, left } = track.getBoundingClientRect()
    if (!width) return null
    const delta = event.clientX - left - current.grabOffset
    const target = from + delta * (to - from) / width
    const originalOffset = (current.start - from) * width / (to - from)
    const start = Math.abs(delta - originalOffset) < 5 ? current.start
      : current.boundaries.reduce((closest, time) => Math.abs(time - target) < Math.abs(closest - target) ? time : closest)
    const end = start + current.end - current.start
    const conflict = bay.ranges.find(({ order, ...range }) =>
      order.id !== current.order.id && !serviceBookingCanOverlap(current.order, order) && overlaps(start, end, range))
    let error = ''
    if (end > to) error = 'Запись должна целиком помещаться в рабочие часы автосервиса.'
    else if (start < now) error = 'Этот интервал уже начался. Выберите другое время.'
    else if (conflict) error = `${bay.name} занят нарядом № ${conflict.order.number}. Выберите другой пост или время.`
    return { bayId: bay.id, start, end, error }
  }

  function updateMove(event) {
    const current = gesture.current
    if (current?.kind !== 'move' || event.pointerId !== current.pointerId) return
    if (!current.dragging) {
      if (Math.hypot(event.clientX - current.x, event.clientY - current.y) < 5) return
      current.dragging = true
      suppressClick.current = current.order.id
      setBookingError('')
    }
    const target = moveTarget(event, current)
    const previous = current.target
    if (previous !== undefined && previous?.bayId === target?.bayId && previous?.start === target?.start && previous?.error === target?.error) return
    current.target = target
    setMove({ order: current.order, target })
  }

  async function finishMove(event) {
    const current = gesture.current
    if (current?.kind !== 'move' || event.pointerId !== current.pointerId) return
    updateMove(event)
    clearGesture(current)
    if (!current.dragging) return
    const { order, target } = current
    if (!target || (target.bayId === current.bayId && target.start === current.start)) {
      setMove(null)
      return
    }
    if (target.error) {
      setMove(null)
      setBookingError(target.error)
      return
    }
    setMove({ order, target, saving: true })
    try {
      await onMove(order, {
        bayId: target.bayId, scheduledAt: new Date(target.start).toISOString(),
        promisedAt: target.end > target.start ? new Date(target.end).toISOString() : null,
      })
    } catch (reason) {
      setBookingError(reason.message || 'Не удалось перенести запись.')
    } finally {
      setMove(null)
    }
  }

  function cancelWithEscape(event) {
    if (event.key !== 'Escape' || !gesture.current) return false
    event.preventDefault()
    event.stopPropagation()
    cancelGesture(event)
    return true
  }

  return (
    <>
    {!readOnly && <CrmErrorNotice message={bookingError} onDismiss={() => setBookingError('')} />}
    <div className="service-booking-scroll" data-layout="horizontal"
      role="region" aria-label="Расписание по постам" tabIndex={0}>
      <div className="service-booking-timeline" data-dragging={Boolean(move && !move.saving) || undefined} style={{
        '--booking-slots': slotCount,
        '--booking-grid-shift': -(dayStart % stepMinutes) / stepMinutes,
        '--booking-now-position': currentPosition,
      }}>
        <span className="service-booking-post service-booking-clock-column">Пост</span>
        {columns.map(({ id, name, ongoing }, index) => (
          <div className="service-booking-post" key={id} style={{ gridRow: index + 2 }}>
            <span>{name}</span>
            {ongoing.length > 0 && <ul className="service-booking-post-ongoing" aria-label="В работе">
              {ongoing.map((order) => <li key={order.id}>
                <span>В работе</span> {[order.number && `№ ${order.number}`, order.plate || order.vehicle].filter(Boolean).join(' · ')}
                <small>{workReadiness(order, now, day)}</small>
              </li>)}
            </ul>}
          </div>
        ))}
        <div className="service-booking-time-scale service-booking-clock-column">
          {slots.map(({ start, end }) => (
            <time key={start} dateTime={new Date(midnight + start * minuteMs).toISOString()}
              style={{ '--booking-slot-size': (end - start) / stepMinutes }}>{localTime(start)}</time>
          ))}
          {currentPosition && (
            <>
              <span className="service-booking-now" aria-hidden="true" />
              <time className="service-booking-now-label" dateTime={new Date(now).toISOString()} aria-label={'Сейчас ' + clockText.format(now)}>
                {clockText.format(now)}
              </time>
            </>
          )}
        </div>
        {columns.map(({ id, name, ranges, displayRanges, unconfirmed }, index) => {
          const { blocks, lanes } = stackRanges(displayRanges, Boolean(id))
          const target = move?.target?.bayId === id ? move.target : null
          const targetCard = target && bookingCard(move.order, target.start, target.end, day)
          return (
            <div className="service-booking-track" data-booking-bay={id ?? ''}
              style={{ '--booking-lanes': lanes, gridRow: index + 2 }}
              role="group" aria-label={name} key={id}>
              {currentPosition && <span className="service-booking-now" aria-hidden="true" />}
              {!readOnly && slots.map(({ start: minute, end: until }) => {
                const start = midnight + minute * minuteMs
                const end = midnight + until * minuteMs
                if (start < now) return null
                const atSlot = ranges.filter((range) => overlaps(start, start, range))
                if (atSlot.some(({ order }) => !serviceBookingCanOverlap(scheduledAppointment, order))) return null
                const overWork = atSlot.length > 0
                const time = visitTime(start, day)
                const label = overWork ? `Записать на ${time} поверх работы · ${name}`
                  : unconfirmed ? `Время записи ${time} · ${name} · освобождение поста не подтверждено`
                    : `Свободное время ${time} · ${name}`
                const position = offset(start) + '%'
                const length = (offset(end) - offset(start)) + '%'
                return (
                  <button type="button" key={start} className={`service-booking-grid-slot${overWork ? ' service-booking-over-work-slot' : ''}`}
                    aria-label={label} title={label}
                    style={{ left: position, width: length }}
                    onClick={() => onChoose({ start, bay: { id, name } })}>
                    <Icon name="plus" size={13} />
                  </button>
                )
              })}
              {blocks.map((block) => {
                const { order, start, lane, conflict, first } = block
                const moving = resize?.id === order.id
                const saving = moving && resize.saving
                const end = moving ? resize.end : block.end
                const hasEnd = end > start
                const active = order.status === 'in_progress'
                const promised = active ? Date.parse(order.promisedAt) : end
                const card = bookingCard(order, start, promised, day)
                const { title, statusLabel, statusColor, vehicle, phone, reason, services, period } = card
                const minutes = serviceWorkMinutes(order.items)
                const timing = [active ? workReadiness(order, now, day) : period + (hasEnd ? '' : ' · без срока'),
                  minutes > 0 && formatServiceWorkDuration(minutes)].filter(Boolean).join(' · ')
                const hasHiddenConflict = scheduledOnly && id && ranges.some(({ order: other, ...range }) =>
                  other.status !== 'scheduled' && !serviceBookingCanOverlap(order, other) && overlaps(start, end, range))
                const hasConflict = conflict || hasHiddenConflict || (moving && resize.conflict)
                const label = [title, vehicle, phone, reason, services !== reason && services, statusLabel, timing,
                  hasConflict && 'пересечение на посту'].filter(Boolean).join(' · ')
                const blockStyle = { '--block-start': offset(start) + '%', '--block-length': (offset(end) - offset(start)) + '%', '--block-lane': lane }
                const editableBooking = !readOnly && order.status === 'scheduled' && !order.offlinePending && start >= from && block.end <= to
                const canResize = editableBooking && onResize
                const canMove = Boolean(editableBooking && onMove)
                function showPreview(event) {
                  if (gesture.current) return
                  event.preventDefault()
                  setPreview({ order, card, start, end: promised, post: id ? name : 'Не указан' })
                }
                const cardActions = readOnly ? {} : {
                  type: 'button',
                  'aria-label': label,
                  'aria-keyshortcuts': 'Shift+F10',
                  'data-can-move': canMove || undefined,
                  onClick: (event) => {
                    if (event.detail > 0 && suppressClick.current === order.id) {
                      suppressClick.current = null
                      return
                    }
                    onOpenOrder(order.id)
                  },
                  onPointerDown: (event) => beginMove(event, block, id, canMove),
                  onPointerMove: updateMove,
                  onPointerUp: finishMove,
                  onPointerCancel: cancelGesture,
                  onLostPointerCapture: cancelGesture,
                  onDragStart: (event) => { if (canMove) event.preventDefault() },
                  onContextMenu: showPreview,
                  onKeyDown: (event) => {
                    if (cancelWithEscape(event)) return
                    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) showPreview(event)
                  },
                }
                return (
                  <Fragment key={order.id}>
                  <div
                    className={`service-booking-cell ${statusColor}${hasEnd ? '' : ' service-booking-pin'}${hasConflict ? ' is-overlap' : ''}${first ? ' is-first-overlap' : ''}`}
                    data-status={order.status}
                    data-resizing={moving || undefined}
                    data-moving={move?.order.id === order.id || undefined}
                    data-saving={saving || undefined}
                    style={blockStyle}
                  >
                    <BookingCard className="service-booking-block" title={label} {...cardActions}>
                      <span className="service-booking-block-title">
                        <strong>{title}</strong>
                        <span className="service-booking-block-status">{statusLabel}</span>
                      </span>
                      {vehicle && <small className="service-booking-block-vehicle">{vehicle}</small>}
                      {phone && <small className="service-booking-block-phone"><Icon name="phone" size={13} /><span>{phone}</span></small>}
                      {(reason || services) && <small className="service-booking-block-reason">{reason || services}</small>}
                      <small className="service-booking-block-time">{timing}</small>
                    </BookingCard>
                    {!readOnly && (saving ? <div className="service-booking-resize-progress">
                      <CrmLoading mode="inline" label="Сохранение времени готовности" />
                    </div> : <button type="button" className="service-booking-details-button" aria-haspopup="dialog"
                      aria-label={`Сведения о записи ${card.number || title}`} title="Сведения о записи" onClick={showPreview}>
                      <Icon name="info" size={15} />
                    </button>)}
                  </div>
                  {canResize && <button type="button" tabIndex={-1}
                    className={`service-booking-resize${hasEnd ? '' : ' service-booking-resize-pin'}`}
                    aria-label={`Перетащить время готовности · ${title}`} title="Перетащить время готовности"
                    style={blockStyle}
                    onPointerDown={(event) => beginResize(event, block, ranges)}
                    onPointerMove={updateResize} onPointerUp={finishResize}
                    onPointerCancel={cancelGesture} onLostPointerCapture={cancelGesture}
                    onClick={(event) => { event.preventDefault(); event.stopPropagation() }}
                    onKeyDown={cancelWithEscape} />}
                  </Fragment>
                )
              })}
              {!readOnly && target && <div aria-hidden="true"
                className={`service-booking-cell service-booking-move-preview${target.error ? ' is-overlap' : ''}${target.end === target.start ? ' service-booking-pin' : ''}`}
                data-status={move.order.status} data-saving={move.saving || undefined}
                style={{ '--block-start': offset(target.start) + '%', '--block-length': (offset(target.end) - offset(target.start)) + '%' }}>
                <div className="service-booking-block"><strong>{targetCard.title}</strong><small>{targetCard.period}</small></div>
                {move.saving && <div className="service-booking-resize-progress"><CrmLoading mode="inline" label="Сохранение записи" /></div>}
              </div>}
            </div>
          )
        })}
      </div>
    </div>
    {!readOnly && preview && <BookingPreview booking={preview} onClose={() => setPreview(null)} onOpenOrder={onOpenOrder} />}
    </>
  )
}

function SlotPicker({ dialog, day, midnight, opens, closes, intervals, profile, now, bays, reservations, unconfirmedPosts,
  initialPostId, onChoose, onSelectDay }) {
  const titleId = useId()
  const [selectedPostId, setSelectedPostId] = useState(null)
  const [after, setAfter] = useState('')
  const postId = selectedPostId ?? initialPostId
  const eligible = postId === unassignedChoice ? [unassignedPost] : bays.filter(({ id }) => !postId || id === postId)
  const afterMinute = after ? minuteOf(after) : opens
  const limit = closes > dayMinutes && afterMinute < opens ? afterMinute + dayMinutes : afterMinute
  const slots = eligible.length ? intervals.filter(({ start }) => start >= limit).map(({ start: minute }) => {
    const start = midnight + minute * minuteMs
    const available = eligible.flatMap((bay) => {
      const atSlot = (reservations.get(bay.id) ?? []).filter((range) => overlaps(start, start, range))
      return atSlot.some(({ order }) => !serviceBookingCanOverlap(scheduledAppointment, order)) ? []
        : [{ bay, overWork: atSlot.length > 0 }]
    })
    const target = available.find(({ bay, overWork }) => !overWork && !unconfirmedPosts.has(bay.id)) ?? available[0]
    return { start, ...target, past: start < now, time: localTime(minute) }
  }) : []

  return (
    <dialog ref={dialog} className="service-booking-dialog" aria-labelledby={titleId}
      onClick={(event) => { if (event.target === event.currentTarget) dialog.current.close() }}>
      <section className="service-booking-dialog-body">
        <header className="crm-panel-heading service-booking-dialog-heading">
          <div>
            <h2 id={titleId}>Время приёма</h2>
            <DateField aria-label="Дата приёма" type="date" value={day} onChange={onSelectDay} required commitOnDaySelect />
          </div>
          <button type="button" className="service-booking-date-btn" aria-label="Закрыть выбор времени" onClick={() => dialog.current.close()}>
            <Icon name="close" size={18} />
          </button>
        </header>
        <div className="service-booking-controls">
          <label>Пост
            <select value={postId} onChange={(event) => setSelectedPostId(event.target.value)}>
              <option value="">Любой</option>
              {bays.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              <option value={unassignedChoice}>Без поста</option>
            </select>
          </label>
          <div>
            <span>Искать с</span>
            <DateField aria-label="Искать время с" type="time" value={after} onChange={setAfter}
              minuteStep={stepMinutes} extraTimes={[localTime(opens)]}
              isTimeAllowed={(time) => serviceBookingTimeAllowed(time, profile)} />
          </div>
        </div>
        {slots.length > 0 ? (
          <div className="service-booking-slots">
            {slots.map((slot) => (
              <button key={slot.start} type="button" onClick={() => onChoose(slot)} disabled={!slot.bay || slot.past}
                className={!slot.bay ? 'is-occupied' : slot.past ? 'is-past' : undefined}>
                <strong>{slot.time}</strong>
                <span>{!slot.bay ? 'Занято' : slot.past ? 'Прошло' : !slot.bay.id ? slot.bay.name
                  : `${slot.overWork ? 'Поверх работы' : unconfirmedPosts.has(slot.bay.id) ? 'Уточнить готовность' : 'Свободно'} · ${slot.bay.name}`}</span>
              </button>
            ))}
          </div>
        ) : <p className="service-booking-empty">{bays.length ? 'На эту дату подходящего времени нет.' : 'Добавьте посты в настройках.'}</p>}
      </section>
    </dialog>
  )
}

function isBookingIdentifier(value) {
  const query = value.trim().normalize('NFKC')
  if (!/\d/.test(query)) return false
  return /^[+\d\s().-]+$/.test(query)
    || /^[A-Z]\d{3}[A-Z]{2}\d{2,3}$/.test(plateKey(query))
    || /^[A-HJ-NPR-Z0-9]{17}$/i.test(query.replace(/[\s-]/g, ''))
}

function bookingFieldsFromCall({ phone, clientName, plate, vehicle }) {
  return {
    phone: formatStoredPhone(phone),
    clientName: clientName || '',
    plate: plate || '',
    vehicle: vehicle || '',
    vin: '',
    notes: '',
  }
}

function BookingChoice({ slot, clients, draft, initialQuick, fromCall, detailing, touchSelect, offline, lookupUserId, postNotice,
  onClose, onNewOrder, onQuickBooking, onOpenOrder, onChooseAnother, onRecoveryChange }) {
  const dialog = useRef(null)
  const titleId = useId()
  const [quick, setQuick] = useState(initialQuick ?? Boolean(draft))
  const [fields, setFields] = useState(draft || { clientName: '', plate: '', phone: '', vin: '', notes: '' })
  const initialFields = useRef(fields)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [created, setCreated] = useState(null)

  useLayoutEffect(() => {
    if (!created && (quick || draft || fields !== initialFields.current)) onRecoveryChange?.(fields, quick)
  }, [created, draft, fields, onRecoveryChange, quick])

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  function change(field, value) {
    setFields((previous) => ({
      ...previous,
      [field]: value,
      ...(field === 'plate' && plateKey(value) !== plateKey(previous.plate)
        ? { vin: '', vehicle: fromCall && !previous.ownerId && !previous.vin ? previous.vehicle : '',
          productionYear: null, clientNote: '', ownerId: null, organizationId: null }
        : {}),
      ...(field === 'clientName' && value.trim() !== previous.clientName.trim()
        ? { ownerId: null, organizationId: null }
        : {}),
    }))
  }

  function selectClient(client, onlyOwner = false) {
    const contactOnly = onlyOwner || client.contactOnly
    setFields((previous) => ({
      ...previous,
      clientName: client.name,
      phone: formatStoredPhone(client.phone),
      ownerId: client.ownerId,
      organizationId: contactOnly ? null : client.organizationId,
      ...(!contactOnly && {
        plate: client.plate, vin: client.vin || '', vehicle: client.vehicle, clientNote: client.note, productionYear: client.productionYear,
      }),
    }))
  }

  function fillClientFromPlate() {
    const plate = plateKey(fields.plate)
    if (!plate) return
    const exact = (clientIdentifierIndex(clients).byPlate.get(plate) ?? [])
      .filter((client) => !client.contactOnly && plateKey(client.plate) === plate)
    if (exact.length !== 1) return
    const [client] = exact

    setFields((previous) => {
      const currentName = previous.clientName.trim().toLocaleLowerCase('ru-RU')
      const savedName = (client.name || '').trim().toLocaleLowerCase('ru-RU')
      const currentPhone = phoneKey(previous.phone)
      const savedPhone = phoneKey(client.phone)
      if (plateKey(previous.plate) !== plate || (previous.ownerId && previous.ownerId !== client.ownerId) ||
        (currentName && currentName !== savedName) || (currentPhone && savedPhone && currentPhone !== savedPhone)) return previous

      return {
        ...previous,
        clientName: previous.clientName.trim() ? previous.clientName : client.name || '',
        phone: previous.phone && previous.phone !== '+7' ? previous.phone : formatStoredPhone(client.phone),
        ownerId: client.ownerId,
        organizationId: client.organizationId,
        vin: previous.vin || client.vin || '',
        vehicle: previous.vehicle || client.vehicle || '',
        clientNote: previous.clientNote || client.note || '',
        productionYear: previous.productionYear ?? client.productionYear,
      }
    })
  }

  function advance(event) {
    const field = event.target
    if (event.key !== 'Enter' || event.defaultPrevented || event.nativeEvent.isComposing ||
      event.altKey || event.ctrlKey || event.metaKey || !field.matches('input, textarea')) return
    if (event.shiftKey && field.matches('textarea')) return
    const controls = [...event.currentTarget.querySelectorAll('input, textarea, button[type="submit"]')]
    const next = controls[controls.indexOf(field) + 1]
    event.preventDefault()
    next?.focus()
  }

  async function saveQuick(event) {
    event.preventDefault()
    if (busy) return
    const clientName = fields.clientName.trim()
    const plate = fields.plate.trim().toUpperCase()
    if (isBookingIdentifier(clientName)) {
      setError({ message: 'Введите имя клиента. Для поиска укажите госномер или телефон.' })
      return
    }
    const contactIssue = detailing
      ? detailingIntakeIssue({ ...fields, clientName, plate }, { clientOnly: true, requirePlate: false })
      : !clientName || !plateKey(plate) ? { message: 'Введите имя клиента и госномер автомобиля.' } : null
    if (contactIssue) {
      setError(contactIssue)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const phone = fields.phone === '+7' ? '' : fields.phone
      const saved = await onQuickBooking({ ...fields, clientName, plate, phone, notes: fields.notes.trim(), ...bookingTime(slot), status: 'scheduled' })
      setCreated(saved)
    } catch (reason) {
      setError({ message: reason.message || 'Не удалось создать запись.', code: reason.code })
    } finally {
      setBusy(false)
    }
  }

  function openOrder() {
    onClose()
    onNewOrder({ initialStatus: 'scheduled', ...fields, clientName: isBookingIdentifier(fields.clientName) ? '' : fields.clientName, ...bookingTime(slot) })
  }

  function closeChoice() {
    onClose(fromCall && !created ? fields : null)
  }

  return (
    <dialog ref={dialog} className="service-booking-dialog service-booking-choice" aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); if (!busy) closeChoice() }}
      onClick={(event) => { if (event.target === event.currentTarget && !busy) closeChoice() }}>
      <section className="service-booking-dialog-body">
        <header className="crm-panel-heading service-booking-dialog-heading">
          <div>
            <h2 id={titleId}>{created?.offlinePending ? 'Запись сохранена на этом ПК' : created ? 'Запись создана' : quick ? 'Быстрая запись' : 'Новая запись'}</h2>
            <p>{showDate(dayKey.format(slot.start))}, {clockText.format(slot.start)} · {slot.bay.name}</p>
          </div>
          <button type="button" className="service-booking-date-btn" aria-label="Закрыть запись" disabled={busy} onClick={closeChoice}>
            <Icon name="close" size={18} />
          </button>
        </header>
        {postNotice && !created && <p className="service-booking-slot-warning">{postNotice}</p>}
        {created ? (
          <div className="service-booking-choice-actions">
            <button type="button" className="btn ghost" onClick={() => onClose()}>К расписанию</button>
            {!created.offlinePending && <button type="button" className="btn solid" onClick={() => { onClose(); onOpenOrder(created.id) }}>
              Открыть заказ-наряд № {created.number}
            </button>}
          </div>
        ) : quick ? (
          <form className="service-booking-quick-form crm-loading-region" onSubmit={saveQuick} onKeyDown={advance}>
            <OrderClientLookup value={fields.clientName} clients={clients} onChange={(value) => change('clientName', value)}
              onSelect={selectClient} disabled={busy} searchAll autoFocus required touchSelect={touchSelect} />
            <OrderIdentifierLookup field="plate" value={fields.plate} clients={clients}
              onChange={(value) => change('plate', value)} onSelect={selectClient} onBlur={fillClientFromPlate}
              disabled={busy} offline={offline} lookupUserId={lookupUserId} touchSelect={touchSelect} />
            <OrderIdentifierLookup field="phone" value={fields.phone} clients={clients} currentPlate={fields.plate}
              onChange={(value) => change('phone', value)} onSelect={selectClient} onSelectOwner={(client) => selectClient(client, true)}
              required={detailing} disabled={busy} offline={offline} lookupUserId={lookupUserId} touchSelect={touchSelect} />
            {detailing ? <label>Марка и модель
              <VehicleModelInput value={fields.vehicle || ''} onChange={(value) => change('vehicle', value)} disabled={busy} required touchSelect={touchSelect} />
            </label> : fromCall && <label>Автомобиль
              <input value={fields.vehicle || ''} onChange={(event) => change('vehicle', event.target.value)}
                autoComplete="off" maxLength={120} disabled={busy} />
            </label>}
            <label>Комментарий
              <textarea value={fields.notes} onChange={(event) => change('notes', event.target.value)} rows={3} maxLength={4000} disabled={busy} />
            </label>
            <CrmErrorNotice message={error?.message} onDismiss={() => setError(
              error?.code === 'SERVICE_BOOKING_CONFLICT' ? { ...error, message: '' } : null,
            )} />
            <div className="service-booking-choice-actions">
              {fromCall || error?.code === 'SERVICE_BOOKING_CONFLICT' ?
                <button type="button" className="btn ghost" onClick={() => onChooseAnother(fields)} disabled={busy}>Другое время</button> :
                <button type="button" className="btn ghost" onClick={() => setQuick(false)} disabled={busy}>Назад</button>}
              <button type="submit" className="btn solid" disabled={busy}>{busy ? 'Сохраняем…' : 'Записать'}</button>
            </div>
            {busy && <CrmLoading mode="overlay" label="Сохранение записи" />}
          </form>
        ) : (
          <div className="service-booking-choice-actions">
            <button type="button" className="btn solid" onClick={() => { setError(null); setQuick(true) }}>Быстрая запись</button>
            <button type="button" className="btn ghost" onClick={openOrder}>Заказ-наряд</button>
          </div>
        )}
      </section>
    </dialog>
  )
}

function Agenda({ appointments, day, bays, onOpenOrder }) {
  const headingId = useId()
  const hasOtherDays = appointments.some(({ time }) => dayKey.format(time) !== day)
  return (
    <section className="crm-panel service-booking-agenda" data-other-days={hasOtherDays || undefined} aria-labelledby={headingId}>
      <div className="crm-panel-heading">
        <div><h2 id={headingId}>Записи на день</h2><p>{showDate(day)}</p></div>
      </div>
      {appointments.length ? (
        <ul>
          {appointments.map(({ order, time, outsideHours }) => {
            const post = bays.find(({ id }) => id === order.bayId)?.name ?? 'Не указан'
            const promised = Date.parse(order.promisedAt)
            const card = bookingCard(order, time, promised, day)
            return (
              <li key={order.id}>
                <button type="button" className={`service-booking-appointment${hasOutstandingBalance(order) ? ' crm-order-unpaid' : ''}`}
                  onClick={() => onOpenOrder(order.id)}>
                  <time dateTime={new Date(time).toISOString()}>
                    {dayKey.format(time) !== day && <small>{compactDateText.format(time)}</small>}
                    <span>{clockText.format(time)}</span>
                  </time>
                  <span className="service-booking-appointment-info">
                    <strong>{card.title}</strong>
                    {card.vehicle && <span>{card.vehicle}</span>}
                    <small>{[card.phone, post].filter(Boolean).join(' · ')}</small>
                    {card.reason && <small className="service-booking-appointment-reason">{card.reason}</small>}
                    {card.services && card.services !== card.reason && <small>{card.services}</small>}
                    {order.status === 'waiting' && order.waitReason && <small>{order.waitReason}</small>}
                    <small>{card.ready ? `Готовность к ${card.ready}` : 'Готовность не указана'}</small>
                    {outsideHours && <small className="service-booking-outside-hours">Вне рабочего времени</small>}
                  </span>
                  <span className={`crm-badge ${card.statusColor}`}>{card.statusLabel}</span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : <p className="service-booking-empty">На этот день записей нет.</p>}
    </section>
  )
}

function appointmentsForDay(day, opens, closes, orders, ranges, today) {
  const midnight = Date.parse(day + 'T00:00:00+03:00')
  const timelineStart = midnight + opens * minuteMs
  const timelineEnd = midnight + closes * minuteMs
  const start = midnight + Math.max(closes - dayMinutes, 0) * minuteMs
  const inDay = (time) => time >= start && time < start + dayMinutes * minuteMs
  const appointments = orders.flatMap((order) => {
    const activeNow = day === today && order.status === 'in_progress'
    const time = activeNow ? serviceBookingStart(order) : Date.parse(order.scheduledAt)
    if (Number.isFinite(time) && (activeNow || inDay(time))) {
      return [{ order, time, activeNow, outsideHours: inDay(time) && (time < timelineStart || time >= timelineEnd) }]
    }
    if (order.status !== 'waiting' || day !== today) return []
    const waitingSince = serviceBookingStart(order)
    return Number.isFinite(waitingSince) ? [{ order, time: waitingSince, outsideHours: false }] : []
  })
  const scheduled = new Set(appointments.map(({ order }) => order.id))
  for (const range of ranges) {
    if (scheduled.has(range.order.id)) continue
    const onTimeline = overlaps(timelineStart, timelineEnd, range)
    if (inDay(range.start) || onTimeline) {
      appointments.push({ order: range.order, time: onTimeline ? Math.max(range.start, timelineStart) : range.start, outsideHours: !onTimeline })
    }
  }
  return appointments.sort((first, second) => Number(Boolean(second.activeNow)) - Number(Boolean(first.activeNow)) || first.time - second.time)
}

function Week({ firstDay, today, opens, closes, orders, ranges, readOnly, onViewDay, onOpenOrder }) {
  const WeekOrder = readOnly ? 'div' : 'button'
  return (
    <div className="service-booking-week" aria-label="Расписание на неделю">
      {Array.from({ length: 7 }, (_, index) => {
        const day = changeDay(firstDay, index)
        const appointments = appointmentsForDay(day, opens, closes, orders, ranges, today)
        return (
          <section key={day} className="service-booking-week-day" aria-label={showDate(day)}>
            <button type="button" className="service-booking-week-date" aria-current={day === today ? 'date' : undefined}
              aria-label={`Открыть расписание на ${showDate(day)}`} onClick={() => onViewDay(day)}>
              {weekdayText.format(new Date(day + 'T12:00:00Z'))}
            </button>
            {appointments.length ? (
              <ul>{appointments.map(({ order, time }) => {
                const [label, tone] = STATUS[order.status] ?? [order.status, 'neutral']
                return (
                  <li key={order.id}>
                    <WeekOrder className="service-booking-week-order"
                      {...(!readOnly && { type: 'button', onClick: () => onOpenOrder(order.id) })}>
                      <small>{visitTime(time, day)} · № {order.number}</small>
                      <strong>{order.plate}</strong>
                      <span className={`crm-badge ${tone}`}>{label}</span>
                    </WeekOrder>
                  </li>
                )
              })}</ul>
            ) : <p className="service-booking-empty">Нет записей</p>}
          </section>
        )
      })}
    </div>
  )
}

export function ServiceBookingWindow({ onClose, children }) {
  const dialog = useRef(null)
  const titleId = useId()

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  return <dialog ref={dialog} className="crm-order-dialog crm-order-layer crm-order-workspace" aria-labelledby={titleId}
    data-call-booking-window
    onCancel={(event) => {
      if (event.target !== event.currentTarget) return
      event.preventDefault()
      onClose()
    }}>
    <div className="crm-order-dialog-inner">
      <header className="crm-order-head">
        <h2 id={titleId}>График записей</h2>
        <button type="button" className="crm-order-icon crm-order-close" aria-label="Закрыть график" onClick={onClose} autoFocus>
          <Icon name="close" size={20} />
        </button>
      </header>
      <div className="crm-order-scroll crm-order-layer-content">{children}</div>
    </div>
  </dialog>
}

export default function ServiceBookings({
  state, detailing = false, readOnly = false, initialDay, offline, lookupUserId, onNewOrder, onOpenOrder, onQuickBooking, onResizeBooking, onMoveBooking,
  quickBookingPrefill = null, showHeading = !readOnly, recoveryBooking, onRecoveryBookingChange,
}) {
  const { bays, orders, enterpriseProfile } = useServiceSchedule(state, offline, lookupUserId)
  const { clients } = state
  const { opens, closes } = serviceBookingHours(enterpriseProfile)
  const [now, setNow] = useState(() => Date.now())
  const today = currentShiftDay(now, closes)
  const callPrefill = readOnly ? null : quickBookingPrefill
  const recovered = !readOnly && recoveryBooking?.slot?.bay && Number.isFinite(recoveryBooking.slot.start) ? recoveryBooking : null
  const [day, setDay] = useState(() => displayDay(recovered?.day ?? initialDay, today))
  const [bookingSlot, setBookingSlot] = useState(() => recovered?.slot ?? null)
  const [bookingDraft, setBookingDraft] = useState(() => recovered?.fields
    ? { source: callPrefill, fields: recovered.fields, fromCall: recovered.view === 'call', quick: recovered.quick } : null)
  const [recoveryId] = useState(() => recovered?.id ?? intakeId())
  const recoveryActive = useRef(Boolean(recovered))
  const [weekView, setWeekView] = useState(false)
  const [scheduledOnly, setScheduledOnly] = useState(false)
  const narrowTimeline = useSyncExternalStore(detailing ? subscribeToMobileDetailing : subscribeToTimelineWidth,
    detailing ? mobileDetailingTimeline : compactTimeline, () => false)
  const slotDialog = useRef(null)
  const quickBookingDraft = bookingDraft?.source === callPrefill ? bookingDraft.fields
    : callPrefill ? bookingFieldsFromCall(callPrefill) : null
  const fromCall = Boolean(callPrefill || bookingDraft?.fromCall)
  const captureBooking = useCallback((fields, quick) => {
    if (!bookingSlot || !onRecoveryBookingChange) return
    recoveryActive.current = true
    const { start, bay } = bookingSlot
    onRecoveryBookingChange({
      id: recoveryId, view: fromCall ? 'call' : 'schedule', day, slot: { start, bay: { id: bay.id, name: bay.name } }, fields, quick,
    })
  }, [bookingSlot, day, fromCall, onRecoveryBookingChange, recoveryId])

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), minuteMs)
    return () => clearInterval(id)
  }, [])

  const tomorrow = changeDay(today, 1)
  const labelDate = (value) => value.split('-').reverse().join('.').slice(0, 5)
  const firstDay = weekStart(day)
  const dateLabel = weekView ? `${labelDate(firstDay)} — ${labelDate(changeDay(firstDay, 6))}`
    : day === today ? 'Сегодня' : day === tomorrow ? 'Завтра' : day.split('-').reverse().join('.')
  const midnight = Date.parse(day + 'T00:00:00+03:00')
  const intervals = workSlots(opens, closes)
  const timelineStart = midnight + opens * minuteMs
  const timelineEnd = midnight + closes * minuteMs
  const ranges = orders.map((order) => serviceBookingRange(order, { detailing, profile: enterpriseProfile }))
    .filter(Boolean).sort((first, second) => first.start - second.start)
  const visibleOrders = scheduledOnly ? orders.filter(({ status }) => status === 'scheduled') : orders
  const visibleRanges = scheduledOnly ? ranges.filter(({ order }) => order.status === 'scheduled') : ranges
  const reservations = new Map(bays.map(({ id }) => [id, ranges.filter(({ order }) => order.bayId === id)]))
  const onTimeline = (range) => overlaps(timelineStart, timelineEnd, range)
  const working = orders.filter(({ status }) => status === 'in_progress')
  const unconfirmedPosts = new Set(working.filter(({ bayId, promisedAt }) => bayId && !(Date.parse(promisedAt) > now)).map(({ bayId }) => bayId))
  const ongoing = day >= today && !scheduledOnly ? working : []
  // Extend the displayed work to the current time without changing booking or drag-and-drop checks.
  const displayed = visibleRanges.map((range) => range.order.status === 'in_progress'
    ? { ...range, end: Math.max(range.end, now) } : range).filter(onTimeline)
  const columns = bays.map((bay) => ({
    ...bay,
    ranges: reservations.get(bay.id).filter(onTimeline),
    displayRanges: displayed.filter(({ order }) => order.bayId === bay.id),
    ongoing: ongoing.filter((order) => order.bayId === bay.id),
    unconfirmed: unconfirmedPosts.has(bay.id),
  }))
  const unassigned = displayed.filter(({ order }) => !reservations.has(order.bayId))
  const unassignedOngoing = ongoing.filter(({ bayId }) => !reservations.has(bayId))
  columns.push({ ...unassignedPost, ranges: [], displayRanges: unassigned, ongoing: unassignedOngoing })
  const appointments = !weekView && !readOnly ? appointmentsForDay(day, opens, closes, visibleOrders, visibleRanges, today) : null
  const chosenBayId = bookingSlot?.bay.id
  const bookingOverWork = bookingSlot && (reservations.get(chosenBayId) ?? []).some((range) => serviceBookingCanOverlap(scheduledAppointment, range.order) &&
    overlaps(bookingSlot.start, bookingSlot.start, range))
  const postNotice = bookingOverWork ? 'Запись пересекается с текущей работой на этом посту.'
    : unconfirmedPosts.has(chosenBayId) ? 'Пост сейчас в работе. Время его освобождения нужно уточнить.' : ''

  function openPlottedOrder(id) {
    onOpenOrder?.(id, orders.find((order) => order.id === id)?.updatedAt)
  }

  function chooseSlot(slot) {
    if (slotDialog.current.open) slotDialog.current.close()
    setBookingSlot(slot)
  }

  function chooseAnother(fields) {
    captureBooking(fields, true)
    setBookingDraft({ source: callPrefill, fields, fromCall })
    setBookingSlot(null)
    requestAnimationFrame(() => {
      if (slotDialog.current && !slotDialog.current.open) slotDialog.current.showModal()
    })
  }

  function clearBookingRecovery() {
    if (!recoveryActive.current) return
    recoveryActive.current = false
    onRecoveryBookingChange?.(null)
  }

  function finishBooking(fields) {
    setBookingSlot(null)
    const retained = fromCall && fields ? { source: callPrefill, fields, fromCall } : null
    setBookingDraft(retained)
    if (!retained) clearBookingRecovery()
  }

  async function saveBooking(fields) {
    const saved = await onQuickBooking(fields)
    if (saved) clearBookingRecovery()
    if (callPrefill && saved) setBookingDraft(null)
    return saved
  }

  return (
    <div className={`service-booking-page${readOnly ? ' service-booking-page-readonly' : ''}`} data-layout={narrowTimeline ? 'mobile' : undefined}>
      {showHeading && <header className="crm-service-page-heading service-booking-page-heading"><h1>Записи</h1></header>}
      <section className="crm-panel service-booking-calendar" aria-label="Календарь записи">
        <div className="service-booking-date-row">
          <div className="service-booking-date-commands">
            <div className="service-booking-view-toggle" role="group" aria-label="Что показывать в графике">
              <button type="button" className="btn ghost" aria-pressed={!scheduledOnly} onClick={() => setScheduledOnly(false)}>Все</button>
              <button type="button" className="btn ghost" aria-pressed={scheduledOnly} onClick={() => setScheduledOnly(true)}>Записи</button>
            </div>
            <div className="service-booking-day-stepper">
              <button type="button" className="service-booking-date-btn" aria-label={weekView ? 'Предыдущая неделя' : 'Предыдущий день'}
                onClick={() => setDay(changeDay(day, weekView ? -7 : -1))}>
                <Icon name="chevLeft" size={19} />
              </button>
              {!readOnly && <button type="button" className="service-booking-day-label" onClick={() => setDay(today)}
                title={day === today ? showDate(day) : 'Вернуться к сегодняшней дате'}>
                <span aria-live="polite">{dateLabel}</span>
              </button>}
              <button type="button" className="service-booking-date-btn" aria-label={weekView ? 'Следующая неделя' : 'Следующий день'}
                onClick={() => setDay(changeDay(day, weekView ? 7 : 1))}>
                <Icon name="chevRight" size={19} />
              </button>
            </div>
            <DateField aria-label="Дата записи" type="date" value={day} onChange={setDay} required commitOnDaySelect iconOnly={narrowTimeline} />
            <div className="service-booking-view-toggle" role="group" aria-label="Вид расписания">
              <button type="button" className="btn ghost" aria-pressed={!weekView} onClick={() => setWeekView(false)}>День</button>
              <button type="button" className="btn ghost" aria-pressed={weekView} onClick={() => setWeekView(true)}>Неделя</button>
            </div>
          </div>
          {!readOnly && <button type="button" className="btn solid service-booking-add" aria-label="Создать запись" title="Создать запись" aria-haspopup="dialog"
            onClick={() => slotDialog.current.showModal()}><Icon name="plus" size={22} /></button>}
        </div>
        {weekView ? <Week firstDay={firstDay} today={today} opens={opens} closes={closes} orders={visibleOrders} ranges={visibleRanges} readOnly={readOnly}
          onOpenOrder={openPlottedOrder} onViewDay={(value) => { setDay(value); setWeekView(false) }} />
          : <Timeline key={day} columns={columns} slots={intervals} day={day} midnight={midnight} dayStart={opens}
            dayEnd={closes} now={now} readOnly={readOnly} scheduledOnly={scheduledOnly}
            onOpenOrder={openPlottedOrder} onChoose={chooseSlot} onResize={onResizeBooking} onMove={onMoveBooking} />}
      </section>
      {appointments && <Agenda appointments={appointments} day={day} bays={bays} onOpenOrder={openPlottedOrder} />}
      {!readOnly && <SlotPicker dialog={slotDialog} day={day} midnight={midnight} opens={opens} closes={closes} intervals={intervals}
        profile={enterpriseProfile} now={now} bays={bays} reservations={reservations} unconfirmedPosts={unconfirmedPosts}
        initialPostId={bays.length ? '' : unassignedChoice} onChoose={chooseSlot} onSelectDay={setDay} />}
      {!readOnly && bookingSlot && <BookingChoice slot={bookingSlot} clients={clients} draft={quickBookingDraft}
        initialQuick={bookingDraft?.quick} fromCall={fromCall} onRecoveryChange={captureBooking}
        detailing={detailing} touchSelect={detailing && narrowTimeline} offline={offline} lookupUserId={lookupUserId}
        postNotice={postNotice} onClose={finishBooking}
        onNewOrder={onNewOrder} onQuickBooking={saveBooking} onOpenOrder={onOpenOrder} onChooseAnother={chooseAnother} />}
    </div>
  )
}
