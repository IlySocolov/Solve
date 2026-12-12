const moscowDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow', dateStyle: 'short' })
const millisecondsPerDay = 86_400_000

const dayKey = (date) => date.toISOString().slice(0, 10)
const readDay = (day) => new Date(`${day}T00:00:00Z`)
const moveDays = (date, offset) => new Date(date.getTime() + offset * millisecondsPerDay)

export function detailingStaffMoscowDay(date = new Date()) {
  return moscowDate.format(date)
}

export function detailingStaffFinancePeriod(period, anchor) {
  const date = readDay(anchor)
  if (period === 'month') {
    const year = date.getUTCFullYear()
    const month = date.getUTCMonth()
    return { from: dayKey(new Date(Date.UTC(year, month, 1))), to: dayKey(new Date(Date.UTC(year, month + 1, 0))) }
  }
  if (period === 'week') {
    const monday = moveDays(date, -((date.getUTCDay() + 6) % 7))
    return { from: dayKey(monday), to: dayKey(moveDays(monday, 6)) }
  }
  return { from: anchor, to: anchor }
}

export function shiftDetailingStaffFinancePeriod(period, from, offset) {
  const firstDay = readDay(from)
  if (period === 'month') {
    return dayKey(new Date(Date.UTC(firstDay.getUTCFullYear(), firstDay.getUTCMonth() + offset, 1)))
  }
  return dayKey(moveDays(firstDay, offset * (period === 'week' ? 7 : 1)))
}
