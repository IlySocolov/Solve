import { STATUS } from './data.js'

export const WASH_ORDER_STATUSES = {
  ...STATUS,
  arrived: ['Приехал', 'blue'],
  ready: ['К оплате', 'red'],
  ready_free: ['Готов', 'neutral'],
  paid: ['Оплачен', 'green'],
  delivered: ['Закрыт', 'neutral'],
}

export function washOrderStatusKey({ status, deliveredAt, total, paid, receivedAt, scheduledAt }) {
  if (status === 'cancelled') return 'cancelled'
  if (status === 'closed' || status === 'delivered' || deliveredAt) return 'delivered'
  const totalCents = Math.round(Number(total) * 100)
  const paidCents = Math.round(Number(paid ?? 0) * 100)
  if (totalCents > 0 && paidCents >= totalCents) return 'paid'
  if (status === 'ready' && totalCents === 0) return 'ready_free'
  if (status === 'queued' && receivedAt && scheduledAt) return 'arrived'
  return status
}

export function washOrderStatus(order) {
  const key = washOrderStatusKey(order)
  return WASH_ORDER_STATUSES[key] ?? [key || 'Статус не указан', 'neutral']
}

export function washOrdersInWorkByBay(orders = []) {
  const occupied = new Map()
  for (const order of orders) {
    if (!order.bayId || order.status !== 'in_progress') continue
    const ordersAtBay = occupied.get(order.bayId)
    if (ordersAtBay) ordersAtBay.push(order)
    else occupied.set(order.bayId, [order])
  }
  return occupied
}
