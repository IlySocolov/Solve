import ExcelJS from 'exceljs'
import { washFinanceMetricLabels } from './wash-finance-export-data.js'

const colors = {
  ink: 'FF202328',
  muted: 'FF515966',
  divider: 'FFD2D6DB',
  rowRule: 'FFE6E8EB',
  white: 'FFFFFFFF',
  stripe: 'FFFAFAFB',
  orange: 'FFBA570E',
  total: 'FFFFF2E6',
}
const font = { name: 'Calibri', size: 10, color: { argb: colors.ink } }
const timestamp = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Moscow',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})
const formats = {
  date: 'dd.mm.yyyy hh:mm',
  money: '#,##0.00 "₽";-#,##0.00 "₽"',
  count: '#,##0',
  quantity: '#,##0.##',
  text: '@',
}
const isoDay = /^\d{4}-\d{2}-\d{2}$/
const firstColumn = 2
const firstHeader = 7

function text(value) {
  if (typeof value !== 'string' && !Number.isFinite(value)) return null
  // ExcelJS serializes a string as text, even when it begins with "=".
  return String(value)
}

function moscowDateValue(value) {
  const date = typeof value === 'number' || value instanceof Date ? new Date(value) : new Date(Date.parse(value))
  if (!Number.isFinite(date.getTime())) return null
  const parts = Object.fromEntries(timestamp.formatToParts(date).map(({ type, value: part }) => [type, Number(part)]))
  // Excel stores a wall-clock date without a time zone. Keep the Moscow clock and calendar day.
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second))
}

function cents(value) {
  return Number.isFinite(value) ? Math.round(value * 100) : null
}

function cellValue(value, kind) {
  if (kind === 'date') return moscowDateValue(value)
  if (kind === 'money') {
    const amount = cents(value)
    return amount === null ? null : amount / 100
  }
  if (kind === 'count') return Number.isInteger(value) ? value : null
  if (kind === 'quantity') return Number.isFinite(value) ? value : null
  return text(value)
}

function periodCaption(range) {
  const display = (day) => isoDay.test(day) ? day.split('-').reverse().join('.') : ''
  const from = display(range?.from)
  const to = display(range?.to)
  if (from && to) return (from === to ? from : from + ' — ' + to) + ' (МСК)'
  if (from || to) return (from ? 'С ' + from : 'По ' + to) + ' (МСК)'
  return 'За всё время (МСК)'
}

function fill(argb) {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb } }
}

function rule(argb) {
  return { style: 'thin', color: { argb } }
}

function createSheet(book, name, title, range, columns, freeze = 0) {
  const sheet = book.addWorksheet(name, {
    properties: { tabColor: { argb: colors.orange }, defaultRowHeight: 14 },
    views: [{ showGridLines: false, ...(freeze && { state: 'frozen', ySplit: freeze }) }],
    pageSetup: {
      orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      margins: { top: .25, bottom: .25, left: .25, right: .25, header: .1, footer: .1 },
    },
  })
  sheet.getColumn(1).width = 2
  columns.forEach(([, width], index) => { sheet.getColumn(firstColumn + index).width = width })
  const titleRow = sheet.getRow(2)
  titleRow.height = 23
  for (let index = 0; index < columns.length; index += 1) {
    const cell = titleRow.getCell(firstColumn + index)
    cell.font = { ...font, size: 14, bold: true }
    cell.alignment = { vertical: 'middle' }
    cell.border = { bottom: rule(colors.orange) }
  }
  sheet.getCell('B2').value = title
  const brand = titleRow.getCell(firstColumn + columns.length - 1)
  brand.value = 'SOLVE'
  brand.font = { ...font, size: 14, bold: true, color: { argb: colors.orange } }
  brand.alignment = { vertical: 'middle', horizontal: 'right' }
  sheet.getRow(3).height = 17
  sheet.getCell('B3').value = periodCaption(range)
  sheet.getCell('B3').font = { ...font, color: { argb: colors.muted }, italic: true }
  sheet.getCell('B3').alignment = { vertical: 'middle' }
  sheet.getRow(4).height = 8
  if (freeze) sheet.pageSetup.printTitlesRow = '1:' + freeze
  return sheet
}

function section(sheet, rowNumber, title, size) {
  const row = sheet.getRow(rowNumber)
  row.height = 21
  for (let index = 0; index < size; index += 1) {
    const cell = row.getCell(firstColumn + index)
    cell.font = { ...font, bold: true }
    cell.alignment = { vertical: 'middle' }
    cell.border = { bottom: rule(colors.divider) }
  }
  row.getCell(firstColumn).value = title
  sheet.getRow(rowNumber + 1).height = 6
}

function table(sheet, headerNumber, columns, data, { total, sums = [], filter = false } = {}) {
  const header = sheet.getRow(headerNumber)
  header.height = 23
  columns.forEach(([title], index) => {
    const cell = header.getCell(firstColumn + index)
    cell.value = title
    cell.font = { ...font, color: { argb: colors.muted }, bold: true }
    cell.fill = fill(colors.stripe)
    cell.border = { bottom: rule(colors.divider) }
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
  })

  const first = headerNumber + 1
  const totals = new Map(sums.map(index => [index, 0]))
  data.forEach((values, offset) => {
    const row = sheet.getRow(first + offset)
    let lines = 1
    columns.forEach(([, width, kind], index) => {
      const cell = row.getCell(firstColumn + index)
      const value = cellValue(values[index], kind)
      const wrapText = !kind || kind === 'text'
      cell.value = value
      cell.numFmt = formats[kind] ?? formats.text
      cell.font = font
      cell.alignment = {
        vertical: 'middle', horizontal: ['money', 'count', 'quantity'].includes(kind) ? 'right' : 'left', wrapText,
        ...(kind === 'money' && { shrinkToFit: true }),
      }
      cell.border = { bottom: rule(colors.rowRule) }
      if (offset % 2 === 1) cell.fill = fill(colors.stripe)
      if (wrapText && value) {
        const lineCount = value.split(/\r?\n/u).reduce((count, line) => count + Math.max(1, Math.ceil(line.length / (width - 3))), 0)
        lines = Math.max(lines, lineCount)
      }
      if (totals.has(index)) totals.set(index, totals.get(index) + ((kind === 'money' ? cents(value) : value) ?? 0))
    })
    row.height = Math.min(409, 14 * lines)
  })

  if (filter && data.length) {
    sheet.autoFilter = { from: { row: headerNumber, column: firstColumn }, to: { row: first + data.length - 1, column: firstColumn + columns.length - 1 } }
  }

  const last = first + data.length
  if (total) {
    const row = sheet.getRow(last)
    row.height = 20
    columns.forEach(([, , kind], index) => {
      const cell = row.getCell(firstColumn + index)
      const isSum = totals.has(index)
      cell.font = { ...font, bold: true }
      cell.fill = fill(colors.total)
      cell.border = { top: rule(colors.orange) }
      cell.alignment = {
        vertical: 'middle', horizontal: isSum ? 'right' : 'left',
        ...(isSum && kind === 'money' && { shrinkToFit: true }),
      }
      if (index === 0) cell.value = total
      if (isSum) {
        const integral = kind !== 'money'
        const sum = totals.get(index) / (integral ? 1 : 100)
        const column = cell.address.replace(/\d+$/u, '')
        const formula = `SUM(${column}${first}:${column}${last - 1})`
        cell.value = data.length ? { formula: integral ? formula : `ROUND(${formula},2)`, result: sum } : 0
        cell.numFmt = formats[kind]
      }
    })
  }
  return last
}

function overview(sheet, report, receipt, salary, expense) {
  const reference = (cell) => `'${cell.worksheet.name}'!${cell.address}`
  const expensesFormula = `${reference(expense)}+${reference(salary)}`
  const figures = [
    ['received', 1, reference(receipt)],
    ['operatingExpenses', 2, reference(expense)],
    ['salaryTotal', 1, reference(salary)],
    ['expenseTotal', 2, `ROUND(${expensesFormula},2)`],
    ['profit', 2, `ROUND(${reference(receipt)}-(${expensesFormula}),2)`],
  ]
  sheet.getRow(5).height = 17
  sheet.getRow(6).height = 22
  sheet.getRow(7).height = 8
  let column = firstColumn
  for (const [field, span, formula] of figures) {
    const highlight = field === 'profit'
    const outline = rule(highlight ? colors.orange : colors.divider)
    const background = fill(highlight ? colors.total : colors.white)
    for (const row of [5, 6]) {
      if (span > 1) sheet.mergeCells(row, column, row, column + span - 1)
      const start = sheet.getCell(row, column)
      const edge = row === 5 ? { top: outline } : { bottom: outline }
      start.border = { ...edge, left: outline, right: outline }
      start.fill = background
      start.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 }
    }
    const heading = sheet.getCell(5, column)
    heading.value = washFinanceMetricLabels[field]
    heading.font = { ...font, color: { argb: colors.muted } }
    const amount = sheet.getCell(6, column)
    amount.value = { formula, result: report[field] }
    amount.font = { ...font, bold: true }
    amount.numFmt = formats.money
    amount.alignment = { ...amount.alignment, shrinkToFit: true }
    column += span
  }
}

export function createWashFinanceWorkbook(report) {
  const book = new ExcelJS.Workbook()
  book.creator = 'SOLVE'
  book.title = 'Финансы автомойки'
  book.calcProperties.fullCalcOnLoad = true
  const { range, orders, salaries, accruals, expenses, channels, payments = [], soldGoods = [] } = report

  const orderColumns = [
    ['№ заказа', 17], ['Дата заказа', 23, 'date'], ['Госномер', 18], ['Автомобиль', 30], ['Статус', 20],
    ['Стоимость, ₽', 17, 'money'], ['Поступило за период, ₽', 22, 'money'], ['Способы оплаты', 32],
  ]
  const orderSheet = createSheet(book, 'Заказы', 'Финансовый отчёт', range, orderColumns, 3)
  section(orderSheet, 8, 'Заказы за период', orderColumns.length)
  const orderEnd = table(orderSheet, 10, orderColumns, orders.map((order) =>
    [order.number, order.createdAt, order.plate, order.vehicle, order.status, order.total, order.received, order.paymentMethods]),
  { filter: true })
  const paymentColumns = [
    ['№ заказа', 17], ['Дата оплаты', 23, 'date'], ['Способ оплаты', 18], ['Сумма, ₽', 30, 'money'],
  ]
  section(orderSheet, orderEnd + 1, 'Реестр оплат', paymentColumns.length)
  table(orderSheet, orderEnd + 3, paymentColumns, payments.map((payment) =>
    [payment.orderNumber, payment.createdAt, payment.method, payment.amount]), { total: 'Итого', sums: [3] })

  const soldGoodsColumns = [
    ['Дата продажи', 23, 'date'], ['№ продажи', 17], ['Товар', 38],
    ['Количество', 16, 'quantity'], ['Ед.', 11], ['Сумма, ₽', 20, 'money'],
  ]
  const soldGoodsSheet = createSheet(book, 'Проданные товары', 'Проданные товары', range, soldGoodsColumns, firstHeader)
  table(soldGoodsSheet, firstHeader, soldGoodsColumns, soldGoods.map(({ soldAt, orderNumber, name, quantity, unit, amount }) =>
    [soldAt, orderNumber, name, quantity, unit, amount]), { filter: true })

  const accrualColumns = [
    ['Сотрудник', 30], ['Дата начисления', 23, 'date'], ['№ заказа', 15], ['Начисление', 48], ['Сумма, ₽', 20, 'money'],
  ]
  const salarySheet = createSheet(book, 'Зарплаты', 'Зарплаты сотрудников', range, accrualColumns, 3)
  const salaryColumns = [['Сотрудник', 30], ['Начислено, ₽', 23, 'money']]
  section(salarySheet, 5, 'Свод по сотрудникам', salaryColumns.length)
  const salaryEnd = table(salarySheet, firstHeader, salaryColumns, salaries.map(({ name, amount }) => [name, amount]),
    { total: 'Итого начислено', sums: [1] })
  section(salarySheet, salaryEnd + 2, 'Детали начислений', accrualColumns.length)
  table(salarySheet, salaryEnd + 4, accrualColumns, accruals.map((entry) =>
    [entry.name, entry.stamp, entry.orderNumber, entry.description, entry.amount]), { total: 'Итого начислено', sums: [4] })

  const expenseColumns = [['Назначение', 50], ['Дата расхода', 23, 'date'], ['Сумма, ₽', 20, 'money']]
  const expenseSheet = createSheet(book, 'Расходы', washFinanceMetricLabels.operatingExpenses, range, expenseColumns, firstHeader)
  section(expenseSheet, 5, 'Расходы за период', expenseColumns.length)
  const expenseEnd = table(expenseSheet, firstHeader, expenseColumns, expenses.map((expense) => [expense.name, expense.createdAt, expense.amount]),
    { total: 'Итого операционные расходы', sums: [2], filter: true })

  const channelColumns = [['Способ оплаты', 34], ['Платежей', 17, 'count'], ['Сумма, ₽', 22, 'money']]
  const channelSheet = createSheet(book, 'Поступления', 'Поступления по способам оплаты', range, channelColumns)
  const channelEnd = table(channelSheet, 5, channelColumns, channels.map(({ name, count, amount }) => [name, count, amount]),
    { total: 'Итого поступило', sums: [1, 2] })
  overview(orderSheet, report, channelSheet.getCell(channelEnd, 4), salarySheet.getCell(salaryEnd, 3), expenseSheet.getCell(expenseEnd, 4))
  return book
}

export async function downloadWashFinanceWorkbook(report) {
  const workbook = createWashFinanceWorkbook(report)
  const buffer = await workbook.xlsx.writeBuffer()
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const period = [...new Set([report.range?.from, report.range?.to].filter((day) => isoDay.test(day)))].join('_')
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `carwash-finance${period ? '-' + period : ''}.xlsx`
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}
