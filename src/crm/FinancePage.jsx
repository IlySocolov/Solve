import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import DateField from '../components/DateField.jsx'
import Hero from '../components/Hero.jsx'
import Icon from '../components/Icon.jsx'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import { CountUp } from '../components/ui.jsx'
import { downloadCsv } from '../lib/csv.js'
import MarginReport from './MarginReport.jsx'
import { payoutAccruals } from './employeeStaff.js'
import {
  buildWashFinanceExport, washFinanceMetricLabels, washFinanceMetrics, washFinanceSoldGoods, washFinanceSummary,
} from './wash-finance-export-data.js'
import { washFinanceValueStyle } from './wash-finance-display.js'
import { washOrderStatusKey } from './wash-order-status.js'
import { washClientStats } from './washClientVisits.js'
import { METHOD, SERVICE_METHOD, moscowDate, money, shortDate } from './data.js'
import './records.css'

const FinanceReport = lazy(() => import('./FinanceReport.jsx'))
const WashFinanceReport = lazy(() => import('./WashFinanceReport.jsx'))
const retailQuantity = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })

function ExpenseForm({ onSave, service }) {
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function add(event) {
    event.preventDefault()
    if (service && busy) return
    setBusy(true)
    setError('')
    try {
      await onSave({ name: name.trim(), amount: Number(amount) })
      setName('')
      setAmount('')
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className={`crm-record-form${service ? ' crm-loading-region' : ''}`}
      data-wash-update-blocked={service ? undefined : Boolean(name || amount || busy)} onSubmit={add}>
      <label>Назначение<input required maxLength={180} value={name} disabled={service && busy}
        onChange={(event) => setName(event.target.value)} placeholder="Например, расходные материалы" /></label>
      <label>Сумма, ₽<input required type="number" min="0.01" step="0.01" value={amount} disabled={service && busy}
        onChange={(event) => setAmount(event.target.value)} /></label>
      <button type="submit" className="btn solid" disabled={busy}><Icon name="plus" size={17} />{busy ? 'Сохраняем…' : 'Записать расход'}</button>
      {service ? <CrmErrorNotice message={error} onDismiss={() => setError('')} />
        : error && <p className="crm-form-error" role="alert">{error}</p>}
      {service && busy && <CrmLoading mode="overlay" label="Сохранение расхода" />}
    </form>
  )
}

const REPORT_PERIODS = [
  ['lastMonth', 'Прошлый месяц'],
  ['thisMonth', 'Этот месяц'],
  ['quarter', 'Этот квартал'],
]

function reportRange(period, today = moscowDate()) {
  if (period === 'today') return { from: today, to: today }
  const [year, month] = today.split('-').map(Number)
  const date = (offset, day) => new Date(Date.UTC(year, offset, day)).toISOString().slice(0, 10)
  const monthIndex = month - 1
  const first = period === 'lastMonth' ? monthIndex - 1 : period === 'quarter' ? Math.floor(monthIndex / 3) * 3 : monthIndex
  return { from: date(first, 1), to: date(first + (period === 'quarter' ? 3 : 1), 0) }
}

function FinancePeriodFilter({ range, onChange, actions }) {
  function setDate(field, value) {
    const next = { ...range, [field]: value }
    if (next.from && next.to && next.from > next.to) next[field === 'from' ? 'to' : 'from'] = value
    onChange(next)
  }

  const [today] = useState(moscowDate)
  const presets = REPORT_PERIODS.map(([id, label]) => {
    const current = reportRange(id, today)
    return {
      id,
      label,
      selected: current.from === range.from && current.to === range.to,
      onSelect: () => onChange(reportRange(id)),
    }
  })
  return (
    <section className="crm-panel crm-finance-period" aria-label="Период отчёта">
      <div className="crm-finance-period-dates">
        <div>
          <span>Начало периода</span>
          <DateField type="date" aria-label="Начало периода" value={range.from} onChange={(value) => setDate('from', value)} presets={presets} />
        </div>
        <div>
          <span>Конец периода</span>
          <DateField type="date" aria-label="Конец периода" value={range.to} onChange={(value) => setDate('to', value)} presets={presets} />
        </div>
      </div>
      <div className="crm-segments crm-finance-shortcuts" aria-label="Быстрый выбор периода">
        <button type="button" aria-pressed={range.from === today && range.to === today} onClick={() => onChange(reportRange('today'))}>Сегодня</button>
      </div>
      {actions}
    </section>
  )
}

function FinanceAmount({ value, service }) {
  const amount = money(value)
  return <strong style={service ? undefined : washFinanceValueStyle(amount)}>{amount}</strong>
}

export default function FinancePage({ enterprise, state, onAddExpense, searchTarget, sbpEnabled = false, cardEnabled = false,
  showPayrollDetails = true }) {
  const service = enterprise === 'service'
  const expenseId = searchTarget?.kind === 'expense' ? searchTarget.id : null
  const [range, setRange] = useState(() => {
    const expense = expenseId && state.expenses.find(({ id }) => id === expenseId)
    return reportRange('today', expense ? moscowDate(expense.createdAt) : undefined)
  })
  const [reportOpen, setReportOpen] = useState(false)
  const [washReport, setWashReport] = useState(null)
  const [exporting, setExporting] = useState('')
  const [exportError, setExportError] = useState('')
  const expenseResult = useRef(null)
  useEffect(() => {
    expenseResult.current?.focus({ preventScroll: true })
    expenseResult.current?.scrollIntoView({ block: 'nearest' })
  }, [expenseId])
  const includes = (date) => {
    const day = moscowDate(date)
    return day && (!range.from || day >= range.from) && (!range.to || day <= range.to)
  }
  const payments = state.orders.flatMap((order) => (order.payments ?? []).filter(({ createdAt }) => includes(createdAt)).map((payment) => ({ ...payment, order })))
  const refunds = service ? state.orders.flatMap((order) => (order.refunds ?? []).filter(({ createdAt }) => includes(createdAt)).map((refund) => ({ ...refund, order }))) : []
  const expenses = state.expenses.filter(({ createdAt }) => includes(createdAt))
  const salary = service || !showPayrollDetails ? [] : payoutAccruals(state.orders, { ...range, monthly: state.employeeMotivationAccruals ?? [] })
  const payrollTotal = !service && state.payrollTotalsByDay ? state.payrollTotalsByDay
    .filter(({ date }) => (!range.from || date >= range.from) && (!range.to || date <= range.to))
    .reduce((sum, { amount }) => sum + Math.round(amount * 100), 0) / 100 : undefined
  const employeeNames = new Map((state.employees ?? []).map(({ id, name }) => [id, name]))
  const washSummary = service ? null : washFinanceSummary({ payments, salary, payrollTotal, employeeNames, expenses, sbpEnabled, cardEnabled })
  const soldGoods = service ? [] : washFinanceSoldGoods(state.orders, range)
  const closedInPeriod = state.orders.filter((order) => {
    const closedAt = order.deliveredAt || order.closedAt
    if (service) return order.status === 'delivered' && closedAt && includes(closedAt)
    const visitDate = closedAt || order.completedAt || order.createdAt
    return washOrderStatusKey(order) === 'delivered' && visitDate && includes(visitDate)
  })
  const margin = washSummary?.received > 0
    ? new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 }).format(washSummary.profit / washSummary.received) : '—'
  const average = washSummary ? washClientStats(closedInPeriod).average : null
  const summary = service ? serviceFinanceSummary(payments, refunds, expenses) : [
    ...washFinanceMetrics(washSummary).map(([name, value]) => [name, money(value)]),
    ['Средний чек', average === null ? '—' : money(average)],
    ['Маржинальность', margin],
  ]
  const paymentLabels = service ? SERVICE_METHOD : METHOD
  const enabledPaymentChannels = { card: cardEnabled, sbp: sbpEnabled }
  const recordedPaymentChannels = new Set([...payments, ...refunds].map(({ method }) => method))
  const methods = service ? Object.entries(paymentLabels).filter(([method]) =>
    enabledPaymentChannels[method] !== false || recordedPaymentChannels.has(method))
    .map(([method, label]) => [label, payments.filter((payment) => payment.method === method).reduce((sum, { amount }) => sum + amount, 0)])
    : washSummary.channels.map(({ name, amount }) => [name, amount])
  const exportPeriod = [range.from, range.to].filter(Boolean).join('_') || 'all'
  const exportReport = () => downloadCsv(`carwash-${enterprise}-${exportPeriod}.csv`, [
    ['Операция', 'Дата', 'Заказ или назначение', 'Способ оплаты', 'Сумма (руб.)'],
    ...payments.map((payment) => ['Оплата', shortDate(payment.createdAt), payment.order.number, paymentLabels[payment.method], payment.amount]),
    ...refunds.map((refund) => ['Возврат', shortDate(refund.createdAt), `${refund.order.number} · ${refund.reason}`, paymentLabels[refund.method], -refund.amount]),
    ...expenses.map((expense) => ['Расход', shortDate(expense.createdAt), expense.name, '', -expense.amount]),
  ], { delimiter: ';', bom: true })

  function openReport() {
    if (service) {
      setReportOpen(true)
      return
    }

    setExportError('')
    setWashReport(buildWashFinanceExport({
      range, orders: state.orders, payments, salary, employeeNames, expenses, summary: washSummary,
    }))
  }

  async function exportWashReport(format) {
    if (exporting || !washReport) return
    setExporting(format)
    setExportError('')
    try {
      if (format === 'PDF') {
        const { downloadWashFinancePdf } = await import('./wash-finance-pdf.js')
        await downloadWashFinancePdf(washReport)
      } else {
        const { downloadWashFinanceWorkbook } = await import('./wash-finance-workbook.js')
        await downloadWashFinanceWorkbook(washReport)
      }
    } catch {
      setExportError(`Не удалось сформировать файл ${format}. Повторите выгрузку.`)
    } finally {
      setExporting('')
    }
  }

  const reportAction = <button type="button" className="btn ghost" disabled={Boolean(exporting)} onClick={openReport}>
    <Icon name="download" size={18} />Выгрузить отчёт
  </button>

  return (
    <>
      <Hero title="Финансы" actions={service && reportAction} />
      <FinancePeriodFilter range={range} onChange={setRange} actions={!service && reportAction} />
      <div className={service ? 'crm-finance-summary' : 'crm-finance-summary wash-finance-summary'}
        style={service ? undefined : washFinanceValueStyle(...summary.map(([, value]) => value))}>
        {summary.map(([name, value]) => (
          <section key={name} className="crm-panel crm-metric"><p>{name}</p>
            <strong>{service ? <CountUp value={value} format={money} /> : value}</strong>
          </section>
        ))}
      </div>
      <div className={service ? 'crm-finance-grid' : 'crm-finance-grid wash-finance-grid'}>
        <section className="crm-panel">
          <div className="crm-panel-heading"><h2>Оплаты по способам</h2></div>
          {methods.map(([name, value]) => <div key={name} className="crm-money-row"><span>{name}</span><FinanceAmount value={value} service={service} /></div>)}
          {!service && showPayrollDetails && (
            <section aria-labelledby="wash-finance-salaries">
              <h3 className="crm-history-heading" id="wash-finance-salaries">Зарплаты сотрудников</h3>
              {washSummary.salaries.map(({ id, name, amount }) => <div key={id} className="crm-money-row">
                <span>{name}</span><FinanceAmount value={amount} />
              </div>)}
              {!washSummary.salaries.length && <p className="crm-empty">Начислений за период нет.</p>}
            </section>
          )}
        </section>
        <section className="crm-panel">
          <div className="crm-panel-heading"><h2>{service ? 'Расходы' : washFinanceMetricLabels.operatingExpenses}</h2></div>
          {onAddExpense && <ExpenseForm onSave={onAddExpense} service={service} />}
          {expenses.map((expense) => {
            const found = expense.id === expenseId
            return <div key={expense.id} className={found ? 'crm-money-row crm-expense-search-result' : 'crm-money-row'}
              ref={found ? expenseResult : undefined} tabIndex={found ? -1 : undefined}>
              <span>{expense.name}<small>{shortDate(expense.createdAt)}</small></span><FinanceAmount value={expense.amount} service={service} />
            </div>
          })}
          {!expenses.length && <p className="crm-empty">Расходов за период нет.</p>}
        </section>
        {!service && <section className="crm-panel wash-finance-sold-goods" aria-labelledby="wash-finance-sold-goods">
          <div className="crm-panel-heading"><h2 id="wash-finance-sold-goods">Проданные товары</h2></div>
          {soldGoods.map(({ key, name, quantity, unit, soldAt, orderNumber, amount }) => (
            <div key={key} className="crm-money-row">
              <span>{name}<small>{[
                [retailQuantity.format(quantity), unit].filter(Boolean).join(' '),
                shortDate(soldAt),
                orderNumber == null ? '' : 'Продажа № ' + orderNumber,
              ].filter(Boolean).join(' · ')}</small></span>
              <FinanceAmount value={amount} />
            </div>
          ))}
          {!soldGoods.length && <p className="crm-empty">За выбранный период продаж со склада нет.</p>}
        </section>}
        {service && showPayrollDetails && <MarginReport orders={closedInPeriod} />}
      </div>
      {service && reportOpen && <Suspense fallback={<CrmLoading mode="screen" label="Загрузка отчёта" />}>
        <FinanceReport range={range} payments={payments} refunds={refunds} expenses={expenses} summary={summary}
          onClose={() => setReportOpen(false)} onCsv={exportReport} />
      </Suspense>}
      {!service && washReport && <Suspense fallback={<CrmLoading mode="screen" label="Загрузка отчёта" />}>
        <WashFinanceReport model={washReport} onClose={() => setWashReport(null)}
          onDownloadPdf={() => exportWashReport('PDF')} pdfExporting={exporting === 'PDF'}
          onDownloadExcel={() => exportWashReport('Excel')} exporting={exporting === 'Excel'} exportError={exportError} />
      </Suspense>}
    </>
  )
}

function serviceFinanceSummary(payments, refunds, expenses) {
  const sum = (entries) => entries.reduce((total, { amount }) => total + amount, 0)
  const received = sum(payments)
  const returned = sum(refunds)
  const spent = sum(expenses)
  return [['Поступления', received], ['Возвраты', returned], ['Расходы', spent], ['Разница', received - returned - spent]]
}
