import { washLineCents } from '../../shared/wash-checkout.mjs'
import { METHOD, moscowDate } from './data.js'
import { washOrderStatus, washOrderStatusKey } from './wash-order-status.js'

const CHANNELS = {
  cash: METHOD.cash,
  card: METHOD.card,
  sbp: 'СБП / QR',
  transfer: METHOD.transfer,
  other: 'Другие способы',
}
const archivedEmployee = 'Сотрудник из архива'

export const washFinanceMetricLabels = {
  received: 'Поступления',
  operatingExpenses: 'Операционные расходы',
  salaryTotal: 'Начислено сотрудникам',
  expenseTotal: 'Расходы всего',
  profit: 'Прибыль',
}

export function washFinanceMetrics(summary) {
  return Object.entries(washFinanceMetricLabels).map(([field, label]) => [label, summary[field]])
}

function kopecks(value) {
  const amount = Number(value)
  return Number.isFinite(amount) ? Math.round(amount * 100) : 0
}

function sumKopecks(entries) {
  return entries.reduce((sum, { amount }) => sum + kopecks(amount), 0)
}

function channelKey(method) {
  const key = String(method ?? '').trim().toLowerCase()
  if (['qr', 'qr_code', 'qr-code'].includes(key)) return 'sbp'
  return Object.hasOwn(CHANNELS, key) ? key : 'other'
}

function washFinanceChannels(payments, { cardEnabled, sbpEnabled }) {
  const byMethod = Map.groupBy(payments, ({ method }) => channelKey(method))
  const enabledPaymentChannels = { card: cardEnabled, sbp: sbpEnabled, other: false }
  return Object.entries(CHANNELS).flatMap(([key, name]) => {
    const entries = byMethod.get(key) ?? []
    if (!entries.length && enabledPaymentChannels[key] === false) return []
    return [{ name, amount: sumKopecks(entries) / 100, count: entries.length }]
  })
}

export function washFinanceSummary({ payments, salary, payrollTotal, employeeNames, expenses, cardEnabled = false, sbpEnabled = false }) {
  const groupedSalaries = Array.from(Map.groupBy(salary, ({ employeeId }) => employeeId), ([id, entries]) => ({
    id,
    name: employeeNames.get(id) || archivedEmployee,
    kopecks: sumKopecks(entries),
  })).sort((a, b) => b.kopecks - a.kopecks || a.name.localeCompare(b.name, 'ru'))
  const received = sumKopecks(payments)
  const operatingExpenses = sumKopecks(expenses)
  const salaryTotal = payrollTotal == null ? groupedSalaries.reduce((sum, employee) => sum + employee.kopecks, 0) : kopecks(payrollTotal)
  const expenseTotal = operatingExpenses + salaryTotal
  return {
    channels: washFinanceChannels(payments, { cardEnabled, sbpEnabled }),
    salaries: groupedSalaries.map(({ id, name, kopecks }) => ({ id, name, amount: kopecks / 100 })),
    received: received / 100,
    operatingExpenses: operatingExpenses / 100,
    salaryTotal: salaryTotal / 100,
    expenseTotal: expenseTotal / 100,
    profit: (received - expenseTotal) / 100,
  }
}

function inRange(stamp, { from, to }) {
  const day = stamp == null ? '' : moscowDate(stamp)
  return day && (!from || day >= from) && (!to || day <= to)
}

export function washFinanceSoldGoods(orders, range) {
  return orders.flatMap((order) => {
    const soldAt = order.deliveredAt || order.closedAt
    if (order.washRetailSale !== true || washOrderStatusKey(order) !== 'delivered' || !inRange(soldAt, range)) return []

    return (order.items ?? []).flatMap((item, index) => {
      const quantity = Number(item.quantity ?? 1)
      if (!item.stockProductId || (item.approval && item.approval !== 'approved') ||
        !Number.isFinite(quantity) || quantity <= 0) return []

      return [{
        key: order.id + ':' + (item.id ?? index),
        orderId: order.id,
        orderNumber: order.number ?? null,
        soldAt,
        name: item.name || 'Товар',
        quantity,
        unit: item.stockUnit || 'шт.',
        amount: washLineCents(item) / 100,
      }]
    })
  }).sort((a, b) => Date.parse(b.soldAt) - Date.parse(a.soldAt))
}

export function buildWashFinanceExport({ range, orders, payments, salary, employeeNames, expenses, summary }) {

  const ordersById = new Map(orders.map((order) => [order.id, order]))
  const paymentsByOrder = Map.groupBy(payments, ({ order }) => order.id)
  for (const { order } of payments) {
    if (!ordersById.has(order.id)) ordersById.set(order.id, order)
  }
  const ordersWithAccruals = new Set(salary.map(({ orderId }) => orderId))
  const relevantOrders = [...ordersById.values()].filter((order) =>
    paymentsByOrder.has(order.id) || ordersWithAccruals.has(order.id) ||
    [order.createdAt, order.scheduledAt, order.completedAt, order.deliveredAt, order.closedAt].some((stamp) => inRange(stamp, range)))

  return {
    ...summary,
    range,
    soldGoods: washFinanceSoldGoods([...ordersById.values()], range),
    orders: relevantOrders.map((order) => {
      const entries = paymentsByOrder.get(order.id) ?? []
      const methods = new Set(entries.map(({ method }) => channelKey(method)))
      return {
        number: order.number ?? null,
        createdAt: order.createdAt ?? null,
        plate: order.plate ?? '',
        vehicle: order.vehicle ?? '',
        status: washOrderStatus(order)[0],
        total: kopecks(order.total) / 100,
        received: sumKopecks(entries) / 100,
        paymentMethods: Object.entries(CHANNELS).filter(([key]) => methods.has(key)).map(([, name]) => name).join(', '),
      }
    }),
    payments: payments.map(({ createdAt, order, method, amount }) => ({
      createdAt,
      orderNumber: order.number ?? null,
      method: CHANNELS[channelKey(method)],
      amount: kopecks(amount) / 100,
    })).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    accruals: salary.map((entry) => ({
      name: employeeNames.get(entry.employeeId) || archivedEmployee,
      stamp: entry.stamp,
      orderNumber: entry.orderNumber ?? ordersById.get(entry.orderId)?.number ?? null,
      description: entry.name,
      amount: kopecks(entry.amount) / 100,
    })),
    expenses: expenses.map(({ name, createdAt, amount }) => ({ name, createdAt, amount: kopecks(amount) / 100 })),
  }
}
