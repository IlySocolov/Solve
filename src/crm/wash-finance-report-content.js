import { money } from './data.js'
import { washFinanceMetrics } from './wash-finance-export-data.js'

const operationTime = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short',
})
const quantityFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })

function reportDate(value) {
  const [year, month, day] = value.split('-')
  return [day, month, year].join('.')
}

function reportPeriod({ from, to }) {
  if (from === to) return from ? reportDate(from) : 'Всё время'
  if (!from) return 'По ' + reportDate(to)
  if (!to) return 'С ' + reportDate(from)
  return reportDate(from) + ' — ' + reportDate(to)
}

function dateTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? operationTime.format(date).replace(', ', ' · ') : '—'
}

function numberLabel(value) {
  return value == null || value === '' ? '—' : '№ ' + value
}

function column(label, pdfWidth, numeric = false) {
  return { label, pdfWidth, numeric }
}

function reportCell(text, detail) {
  return { text: String(text || '—'), detail: detail || '' }
}

function textRow(...values) {
  return values.map((value) => reportCell(value))
}

export function getWashFinanceReportContent(model) {
  const operations = [
    ...model.payments.map((entry) => ({
      ...entry, kind: 'Оплата', detail: 'Заказ ' + numberLabel(entry.orderNumber),
    })),
    ...model.expenses.map((entry) => ({
      ...entry, kind: 'Расход', detail: entry.name, method: '—', amount: -entry.amount,
    })),
  ].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
  const filenamePeriod = [...new Set([model.range.from, model.range.to].filter(Boolean))].join('_')

  return {
    period: reportPeriod(model.range),
    filename: filenamePeriod ? 'carwash-finance-' + filenamePeriod : 'carwash-finance',
    metrics: washFinanceMetrics(model).map(([label, amount]) => ({ label, value: money(amount) })),
    sections: [
      {
        title: 'Операции за период',
        columns: [
          column('Дата и время', 100), column('Операция', 65), column('Назначение', '*'),
          column('Оплата', 78), column('Сумма', 83, true),
        ],
        rows: operations.map((entry) =>
          textRow(dateTime(entry.createdAt), entry.kind, entry.detail, entry.method, money(entry.amount))),
        empty: 'За выбранный период операций нет.',
      },
      {
        title: 'Заказы за период',
        columns: [
          column('Заказ / дата', 100), column('Автомобиль', '*'), column('Статус', 72),
          column('Стоимость', 83, true), column('Поступило', 83, true),
        ],
        rows: model.orders.map((order) => [
          reportCell(numberLabel(order.number), order.createdAt ? dateTime(order.createdAt) : ''),
          reportCell(order.plate || order.vehicle, order.plate ? order.vehicle : ''),
          ...textRow(order.status, money(order.total), money(order.received)),
        ]),
        empty: 'За выбранный период заказов нет.',
      },
      {
        title: 'Проданные товары',
        columns: [
          column('Дата продажи', 100), column('Продажа', 66), column('Товар', '*'),
          column('Количество', 74), column('Сумма', 83, true),
        ],
        rows: (model.soldGoods ?? []).map(({ soldAt, orderNumber, name, quantity, unit, amount }) =>
          textRow(dateTime(soldAt), numberLabel(orderNumber), name, quantityFormat.format(quantity) + ' ' + unit, money(amount))),
        empty: 'За выбранный период продажи товаров не найдены.',
      },
      {
        title: 'Зарплаты сотрудников',
        columns: [column('Сотрудник', '*'), column('Сумма', 105, true)],
        rows: model.salaries.map(({ name, amount }) => textRow(name, money(amount))),
        empty: 'За выбранный период начислений нет.',
        total: { label: 'Итого начислено', amount: money(model.salaryTotal) },
      },
      {
        title: 'Детали начислений',
        columns: [
          column('Сотрудник', 120), column('Дата и время', 100), column('Заказ', 60),
          column('Основание', '*'), column('Сумма', 83, true),
        ],
        rows: model.accruals.map((entry) =>
          textRow(entry.name, dateTime(entry.stamp), numberLabel(entry.orderNumber), entry.description, money(entry.amount))),
        empty: 'За выбранный период начислений нет.',
      },
      {
        title: 'Поступления по каналам',
        columns: [column('Способ оплаты', '*'), column('Платежи', 105, true), column('Сумма', 105, true)],
        rows: model.channels.map(({ name, count, amount }) => textRow(name, String(count), money(amount))),
        empty: 'За выбранный период поступлений нет.',
        total: { label: 'Итого поступило', amount: money(model.received) },
      },
    ],
  }
}
