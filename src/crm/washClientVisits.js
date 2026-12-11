import { moscowDate, plateKey } from './data.js'
import { washNetPaidKopecks } from './wash-payment-settlement.js'

const arrivalFields = ['receivedAt', 'startedAt', 'completedAt', 'deliveredAt']
const dateFields = [...arrivalFields, 'scheduledAt', 'createdAt']
const arrivedStatuses = new Set(['in_progress', 'waiting', 'ready', 'closed', 'delivered'])

function firstTimestamp(order, fields) {
  for (const field of fields) {
    const time = Date.parse(order[field])
    if (Number.isFinite(time)) return time
  }
  return null
}

function arrivalTime(order) {
  if (order.status === 'cancelled' || order.status === 'scheduled') return null
  const arrived = firstTimestamp(order, arrivalFields)
  if (arrived !== null) return arrived
  if (arrivedStatuses.has(order.status)) return firstTimestamp(order, dateFields)
  return order.status === 'queued' && !order.scheduledAt ? firstTimestamp(order, ['createdAt']) : null
}

export function indexWashClientVisits(clients, orders) {
  const visits = new Map(clients.map(({ id }) => [id, []]))
  const plates = new Map()
  const previousPlates = new Map()
  const assignedOrders = new Map()
  for (const client of clients) {
    const key = plateKey(client.plate ?? '')
    if (key) plates.set(key, client.id)
    for (const previous of client.previousPlates ?? []) previousPlates.set(plateKey(previous ?? ''), client.id)
    for (const orderId of client.orderIds ?? []) assignedOrders.set(orderId, client.id)
  }

  for (const order of orders) {
    if (order.enterprise && order.enterprise !== 'wash') continue
    const plate = plateKey(order.plate ?? '')
    const id = order.clientId ?? assignedOrders.get(order.id) ?? plates.get(plate) ?? previousPlates.get(plate)
    visits.get(id)?.push(order)
  }
  for (const history of visits.values()) {
    history.sort((a, b) => (firstTimestamp(b, dateFields) ?? 0) - (firstTimestamp(a, dateFields) ?? 0))
  }
  return visits
}

export function washClientStats(visits, today = moscowDate()) {
  let count = 0
  let firstVisit = null
  let lastVisit = null
  let paidCents = 0
  let closedCents = 0
  let closedCount = 0
  for (const order of visits) {
    if (order.status === 'cancelled') continue
    const arrival = arrivalTime(order)
    if (arrival !== null && moscowDate(arrival) <= today) {
      count += 1
      firstVisit = Math.min(firstVisit ?? arrival, arrival)
      lastVisit = Math.max(lastVisit ?? arrival, arrival)
    }
    const paid = washNetPaidKopecks(order)
    if (paid === null) continue
    paidCents += paid
    if (order.status === 'closed' || order.status === 'delivered' || order.deliveredAt) {
      closedCents += paid
      closedCount += 1
    }
  }
  return {
    count, firstVisit, lastVisit, total: paidCents / 100,
    average: closedCount ? Math.round(closedCents / closedCount) / 100 : null,
  }
}
