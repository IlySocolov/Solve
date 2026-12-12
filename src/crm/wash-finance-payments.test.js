import assert from 'node:assert/strict'
import test from 'node:test'
import { buildWashFinanceExport, washFinanceMetrics, washFinanceSoldGoods, washFinanceSummary } from './wash-finance-export-data.js'
import { getWashFinanceReportContent } from './wash-finance-report-content.js'
import { createWashFinanceWorkbook } from './wash-finance-workbook.js'
import { money } from './data.js'
import { washNetPaidKopecks, washSettlement } from './wash-payment-settlement.js'
import { washClientStats } from './washClientVisits.js'

test('wash finance screen, PDF and Excel use the same expense totals', () => {
  const createdAt = '2026-12-03T08:30:00Z'
  const order = { id: 'wash-order', number: 10, total: 900, status: 'delivered', createdAt }
  const input = {
    range: { from: '2026-12-03', to: '2026-12-03' },
    orders: [order],
    payments: [
      { order, amount: 900, method: 'cash', createdAt },
      { order, amount: 0.1, method: 'card', createdAt },
      { order, amount: 0.2, method: 'card', createdAt },
    ],
    salary: [{ employeeId: 'wash-worker', orderId: order.id, name: 'Процент', amount: 270, stamp: createdAt }],
    employeeNames: new Map([['wash-worker', 'Сотрудник']]),
    expenses: [{ name: 'Материалы', amount: 75.5, createdAt }],
  }
  const summary = washFinanceSummary(input)
  const report = buildWashFinanceExport({ ...input, summary })
  const expected = [
    ['Поступления', 900.3],
    ['Операционные расходы', 75.5],
    ['Начислено сотрудникам', 270],
    ['Расходы всего', 345.5],
    ['Прибыль', 554.8],
  ]
  assert.deepEqual(washFinanceMetrics(summary), expected)
  assert.deepEqual(getWashFinanceReportContent(report).metrics, expected.map(([label, amount]) => ({ label, value: money(amount) })))

  const overview = createWashFinanceWorkbook(report).getWorksheet('Заказы')
  const labels = new Map()
  overview.getRow(5).eachCell((cell, column) => {
    const result = overview.getCell(6, column).value?.result
    labels.set(cell.value, result)
  })
  assert.deepEqual([...labels], expected)

  const limitedInput = { ...input, salary: [], payrollTotal: summary.salaryTotal }
  const limitedSummary = washFinanceSummary(limitedInput)
  const limitedReport = buildWashFinanceExport({ ...limitedInput, summary: limitedSummary })
  assert.deepEqual(washFinanceMetrics(limitedSummary), expected)
  assert.deepEqual(limitedReport.salaries, [])
  assert.deepEqual(limitedReport.accruals, [])
})

test('wash finance shows payment channels only when available or used', () => {
  const input = { payments: [], salary: [], employeeNames: new Map(), expenses: [] }
  const channels = (values) => washFinanceSummary({ ...input, ...values }).channels.map(({ name, amount }) => [name, amount])
  assert.deepEqual(channels(), [['Наличные', 0], ['Перевод', 0]])
  assert.deepEqual(channels({ cardEnabled: true }), [['Наличные', 0], ['Карта', 0], ['Перевод', 0]])
  assert.deepEqual(channels({ sbpEnabled: true }), [['Наличные', 0], ['СБП / QR', 0], ['Перевод', 0]])
  assert.deepEqual(channels({ payments: [{ method: 'card', amount: 25 }, { method: 'qr', amount: 50 }] }),
    [['Наличные', 0], ['Карта', 25], ['СБП / QR', 50], ['Перевод', 0]])
})

test('wash finance reports each finalized retail item in its Moscow sale period', async () => {
  const soldAt = '2026-12-03T21:10:00Z'
  const range = { from: '2026-12-04', to: '2026-12-04' }
  const sale = {
    id: 'retail', number: 12, status: 'delivered', washRetailSale: true, deliveredAt: soldAt,
    createdAt: '2026-12-03T20:50:00Z', total: 319.9, paid: 319.9,
    items: [
      { id: 'fluid', stockProductId: 'p-1', name: 'Стеклоомывающая жидкость', stockUnit: 'л', quantity: 1.5, price: 99.9 },
      { id: 'sponge', stockProductId: 'p-2', name: 'Губка', quantity: 2, price: 85.025 },
      { id: 'ignored', stockProductId: 'p-3', name: 'Отменённая позиция', approval: 'declined', quantity: 1, price: 80 },
    ],
  }
  const orders = [
    { ...sale, id: 'prior-day', deliveredAt: '2026-12-03T20:59:59Z' },
    { ...sale, id: 'cancelled', status: 'cancelled' },
    { ...sale, id: 'open', status: 'ready', deliveredAt: null, paid: 0 },
    { ...sale, id: 'wash-order', washRetailSale: false },
    sale,
  ]
  const input = {
    range, orders, payments: [{ order: sale, createdAt: soldAt, method: 'cash', amount: sale.total }],
    salary: [], employeeNames: new Map(), expenses: [],
  }
  const expected = [
    { key: 'retail:fluid', orderId: 'retail', orderNumber: 12, soldAt, name: 'Стеклоомывающая жидкость', quantity: 1.5, unit: 'л', amount: 149.85 },
    { key: 'retail:sponge', orderId: 'retail', orderNumber: 12, soldAt, name: 'Губка', quantity: 2, unit: 'шт.', amount: 170.05 },
  ]
  assert.deepEqual(washFinanceSoldGoods(orders, range), expected)

  const report = buildWashFinanceExport({ ...input, summary: washFinanceSummary(input) })
  assert.deepEqual(report.soldGoods, expected)
  const section = getWashFinanceReportContent(report).sections.find(({ title }) => title === 'Проданные товары')
  assert.deepEqual(section.rows.map((row) => row.slice(1).map(({ text }) => text)), [
    ['№ 12', 'Стеклоомывающая жидкость', '1,5 л', money(149.85)],
    ['№ 12', 'Губка', '2 шт.', money(170.05)],
  ])
  const workbook = createWashFinanceWorkbook(report)
  const goods = workbook.getWorksheet('Проданные товары')
  assert.deepEqual(goods.getRow(8).values.slice(2), [new Date('2026-12-04T00:10:00Z'), '12', 'Стеклоомывающая жидкость', 1.5, 'л', 149.85])
  assert.ok((await workbook.xlsx.writeBuffer()).byteLength > 0)
})

test('wash client averages use net receipts for closed visits and a signed settlement', () => {
  const createdAt = '2026-12-03T08:30:00Z'
  const corrected = { status: 'delivered', createdAt, total: 200, paid: 900 }
  const refunded = {
    status: 'closed', createdAt, total: 100, payments: [{ amount: 100.1 }, { amount: 0.2 }], refunds: [{ amount: 40.3 }],
  }
  const inWork = { status: 'in_progress', createdAt, total: 150, paid: 20 }
  assert.equal(washNetPaidKopecks(refunded), 6000)
  assert.equal(washNetPaidKopecks({ ...refunded, paid: 60 }), 6000)
  assert.deepEqual(washSettlement(corrected.total, corrected.paid), ['Переплата', 700])
  assert.deepEqual(washSettlement(1100, corrected.paid), ['К доплате', 200])
  const stats = washClientStats([corrected, refunded, inWork, { status: 'cancelled', createdAt, paid: 70 }], '2026-12-03')
  assert.equal(stats.total, 980)
  assert.equal(stats.average, 480)
  assert.equal(washClientStats([corrected], '2026-12-03').average, 900)
})
