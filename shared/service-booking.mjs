export const minuteMs = 60_000
export const slotMinutes = 15
export const defaultServiceHours = Object.freeze({ opensAt: '09:00', closesAt: '18:00' })

const dayMinutes = 1_440
const dayMs = dayMinutes * minuteMs
const moscowClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Moscow', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
})

function clockMinutes(value) {
  if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return null
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3))
}

export function serviceBookingHours(profile) {
  const defaultOpen = clockMinutes(defaultServiceHours.opensAt)
  const defaultClose = clockMinutes(defaultServiceHours.closesAt)
  const opens = clockMinutes(profile?.opensAt) ?? defaultOpen
  const closing = clockMinutes(profile?.closesAt) ?? defaultClose
  if (closing === opens) return { opens: defaultOpen, closes: defaultClose }
  return { opens, closes: closing < opens ? closing + dayMinutes : closing }
}

export function serviceBookingTimeAllowed(value, profile, { closingAllowed = false } = {}) {
  let minute = clockMinutes(value)
  if (minute === null) {
    const timestamp = value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value)
    if (!Number.isFinite(new Date(timestamp).getTime())) return false
    const [hour, minutes, seconds] = moscowClock.format(timestamp).split(':').map(Number)
    const milliseconds = ((timestamp % 1_000) + 1_000) % 1_000
    minute = hour * 60 + minutes + (seconds * 1_000 + milliseconds) / minuteMs
  }
  const { opens, closes } = serviceBookingHours(profile)
  if (closes >= dayMinutes && minute < opens) minute += dayMinutes
  return minute >= opens && (closingAllowed ? minute <= closes : minute < closes)
}

export function overlaps(start, end, interval) {
  // A visit without a readiness time marks only its start, not a guessed duration.
  if (start === end) return interval.start <= start && (start < interval.end || start === interval.start)
  if (interval.start === interval.end) return start <= interval.start && interval.start < end
  return interval.start < end && interval.end > start
}

export function serviceBookingCanOverlap(first, second) {
  return (first.status === 'scheduled' && second.status === 'in_progress') ||
    (first.status === 'in_progress' && second.status === 'scheduled')
}

export function serviceBookingCanConflict(first, second, { detailing = false } = {}) {
  return !detailing || (first.status === 'scheduled') === (second.status === 'scheduled')
}

export function serviceBookingStart(order) {
  if (['in_progress', 'waiting'].includes(order.status)) {
    return Date.parse(order.bayAssignedAt ?? order.startedAt ?? order.receivedAt ?? order.scheduledAt ?? order.createdAt)
  }
  if (order.status === 'scheduled') return Date.parse(order.scheduledAt)
  if (order.status === 'queued') {
    return Date.parse(order.scheduledAt ?? (order.promisedAt ? order.receivedAt ?? order.createdAt : null))
  }
  return NaN
}

export function detailingWorkDuration(items = []) {
  let minutes = 0
  let missing = 0
  for (const { kind = 'service', approval, duration, quantity = 1 } of items) {
    if (kind !== 'service' || (approval && approval !== 'approved')) continue
    const units = Number(quantity)
    if (!Number.isInteger(duration) || duration <= 0 || !Number.isFinite(units) || units <= 0) {
      missing += 1
      continue
    }
    minutes += duration * units
  }
  return { minutes: Math.round(minutes * 100) / 100, missing }
}

function addServiceWorkTime(start, minutes, profile) {
  if (!Number.isFinite(new Date(start).getTime()) || minutes <= 0) return NaN
  const { opens, closes } = serviceBookingHours(profile)
  const [hours, partMinutes, seconds] = moscowClock.format(start).split(':').map(Number)
  const milliseconds = ((start % 1_000) + 1_000) % 1_000
  const midnight = start - ((hours * 60 + partMinutes) * minuteMs + seconds * 1_000 + milliseconds)
  const shift = (closes - opens) * minuteMs
  let opening = midnight + opens * minuteMs
  if (start < opening && start < opening - dayMs + shift) opening -= dayMs
  const available = Math.max(0, opening + shift - Math.max(start, opening))
  const work = Math.round(minutes * minuteMs)
  if (work <= available) return Math.max(start, opening) + work
  const remaining = work - available
  const nextShifts = Math.ceil(remaining / shift)
  return opening + nextShifts * dayMs + remaining - (nextShifts - 1) * shift
}

export function detailingReadyTime(start, items, profile) {
  const { minutes, missing } = detailingWorkDuration(items)
  if (missing || !minutes) return null
  const timestamp = start instanceof Date ? start.getTime() : typeof start === 'number' ? start : Date.parse(start)
  const end = addServiceWorkTime(timestamp, minutes, profile)
  const rounded = new Date(Math.ceil(end / minuteMs) * minuteMs)
  return Number.isFinite(rounded.getTime()) ? rounded.toISOString() : null
}

export function serviceBookingRange(order, { detailing = false, profile } = {}) {
  if (order.status === 'waiting') return null
  const minutes = detailing ? detailingWorkDuration(order.items).minutes : 0
  const arrival = minutes > 0 && order.status === 'queued' ? Date.parse(order.receivedAt ?? order.createdAt) : NaN
  const visit = serviceBookingStart(order)
  const start = Number.isFinite(visit) ? visit : arrival
  if (!Number.isFinite(start)) return null
  const promised = Date.parse(order.promisedAt)
  const planned = addServiceWorkTime(start, minutes, profile)
  return { order, start, end: Math.max(start, promised > start ? promised : start, planned > start ? planned : start) }
}
