import { moscowDate } from './data.js'
import { washNetPaidKopecks } from './wash-payment-settlement.js'

export function washShiftCards(orders, today) {
  const carried = []
  const current = []
  const bookings = []

  for (const order of orders) {
    if (order.status === 'cancelled') continue
    const closed = order.status === 'closed' || order.status === 'delivered' || Boolean(order.deliveredAt)
    if (!closed && order.status === 'scheduled') {
      if (order.scheduledAt && moscowDate(order.scheduledAt) === today) bookings.push({ order })
      continue
    }

    const closedWithBalance = closed && Math.round(Number(order.total) * 100) > (washNetPaidKopecks(order) ?? 0)
    if (closed && !closedWithBalance) continue

    const workAt = order.startedAt || order.receivedAt || order.scheduledAt || order.createdAt
    const workDay = workAt ? moscowDate(workAt) : ''
    const carryOver = Boolean(workDay && workDay < today)
    const card = { order, carryOver, closedWithBalance }
    if (carryOver) carried.push(card)
    else current.push(card)
  }

  bookings.sort((first, second) => Date.parse(first.order.scheduledAt) - Date.parse(second.order.scheduledAt))
  return [...carried, ...current, ...bookings]
}
