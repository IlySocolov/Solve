import { minuteMs, overlaps, serviceBookingHours } from './service-booking.mjs'

export const washSlotMinutes = 15
export const washQuickBookingMinutes = 60
const previousQuickBookingMinutes = 30
const dayMs = 24 * 60 * minuteMs
const moscowOffset = 3 * 60 * minuteMs
const dayMinutes = dayMs / minuteMs
const clockTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/

export function washBookingHours(hours) {
  if (typeof hours?.opensAt !== 'string' || typeof hours?.closesAt !== 'string' ||
      !clockTime.test(hours.opensAt) || !clockTime.test(hours.closesAt) || hours.opensAt === hours.closesAt) return null
  return serviceBookingHours(hours)
}

export function washBookingTimeAllowed(start, end, hours) {
  if (![start, end].every(Number.isFinite) || end < start) return false
  const working = washBookingHours(hours)
  if (!working) return true
  const { opens, closes } = working
  let midnight = Math.floor((start + moscowOffset) / dayMs) * dayMs - moscowOffset
  if (closes > dayMinutes && start < midnight + opens * minuteMs) midnight -= dayMs
  const opening = midnight + opens * minuteMs
  const closing = midnight + closes * minuteMs
  return start >= opening && start < closing && end <= closing
}

export function washWorkMinutes(items = []) {
  const hundredths = items.reduce((total, item) => {
    if (item.approval && item.approval !== 'approved') return total
    const duration = Number(item.duration)
    const quantity = Number(item.quantity ?? 1)
    if (!Number.isFinite(duration) || !Number.isFinite(quantity) || duration <= 0 || quantity <= 0) return total
    return total + duration * Math.round(quantity * 100)
  }, 0)
  return Math.ceil(hundredths / 100)
}

export function hasWashWorkPlan(items = []) {
  const services = items.filter(item => !item.stockProductId && (!item.approval || item.approval === 'approved'))
  return services.length > 0 && services.every(item => Number.isFinite(item.duration) && item.duration >= 0)
}

export function formatWashDuration(minutes) {
  const total = Math.ceil(Number(minutes))
  if (!Number.isFinite(total) || total < 0) return ''
  const hours = Math.floor(total / 60)
  const remainder = total % 60
  if (!hours) return remainder + ' мин'
  return hours + ' ч' + (remainder ? ' ' + remainder + ' мин' : '')
}

export function washOrderRange(order) {
  if (order.washRetailSale === true) return null
  const active = order.status === 'in_progress' || order.status === 'waiting'
  if (!active && order.status !== 'scheduled' && order.status !== 'queued') return null
  const start = Date.parse(active ? order.startedAt ?? order.scheduledAt ?? order.createdAt : order.scheduledAt)
  if (!Number.isFinite(start)) return null

  const hold = order.bookingHoldMinutes
  const reservesTime = !active && !order.items?.length && (hold === washQuickBookingMinutes || hold === previousQuickBookingMinutes)
  const minutes = reservesTime ? hold : washWorkMinutes(order.items)
  return { order, start, end: start + minutes * minuteMs, uncertain: !reservesTime && !hasWashWorkPlan(order.items) }
}

export function washBookingConflictRange(order, now = Date.now()) {
  const range = washOrderRange(order)
  if (!range?.uncertain || !['in_progress', 'waiting'].includes(order.status)) return range
  const promisedEnd = Date.parse(order.promisedAt)
  if (promisedEnd > Math.max(range.start, now)) return { ...range, end: promisedEnd }

  // An active job with no plan or release forecast still needs its box.
  const end = (Math.floor((now + moscowOffset) / dayMs) + 1) * dayMs - moscowOffset
  return { ...range, end: Math.max(range.start, end) }
}

export function washRangesOverlap(start, end, range) {
  return start < end && range.start < range.end && overlaps(start, end, range)
}

export function washRangeVisible(start, end, range) {
  return range.start === range.end ? start <= range.start && range.start < end : washRangesOverlap(start, end, range)
}

export function findWashSlots({ orders, bays, start, end, duration, now = Date.now(), ignoreId, limit = Infinity, hours }) {
  if (![start, end, duration].every(Number.isFinite) || duration < 0 || bays.length === 0 || limit <= 0) return []
  const byBay = new Map(bays.map((bay) => [bay.id, []]))
  for (const order of orders) {
    if ((ignoreId != null && order.id === ignoreId) || !byBay.has(order.bayId)) continue
    const range = washBookingConflictRange(order, now)
    if (range && washRangesOverlap(start, end, range)) byBay.get(order.bayId).push(range)
  }

  const step = washSlotMinutes * minuteMs
  const workMs = duration * minuteMs
  const slots = []
  const first = Math.ceil(Math.max(start, now) / step) * step
  for (let slotStart = first; slotStart < end && slotStart + workMs <= end; slotStart += step) {
    const slotEnd = slotStart + workMs
    if (!washBookingTimeAllowed(slotStart, slotEnd, hours)) continue
    for (const bay of bays) {
      if (byBay.get(bay.id).some((range) => washRangesOverlap(slotStart, slotEnd, range))) continue
      slots.push({ bay, start: slotStart, end: slotEnd })
      if (slots.length >= limit) return slots
    }
  }
  return slots
}
