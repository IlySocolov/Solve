import { useEffect, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { requestCrm } from '../crm/data.js'
import { countLabel, dateLabel, moneyLabel, todayValue } from './adminApi.js'
import OwnerFinanceRecordDialog from './OwnerFinanceRecordDialog.jsx'
import TenantSelect from './TenantSelect.jsx'
import './owner-payout-history.css'

const emptyLookups = { branches: [], employees: [] }
const column = {
  date: 'Дата выплаты', branch: 'Филиал', amount: 'Сумма', recorder: 'Кто записал', note: 'Комментарий',
}
const accrualColumn = {
  date: 'Дата начисления', branch: 'Филиал', order: 'Заказ', calculation: 'Расчёт', amount: 'Сумма',
}
const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 })
const monthFormat = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'Europe/Moscow' })

function payoutPeriods() {
  const to = todayValue()
  const startOfMonth = `${to.slice(0, 7)}-01`
  const endOfLastMonth = new Date(`${startOfMonth}T00:00:00Z`)
  endOfLastMonth.setUTCDate(0)
  const last = endOfLastMonth.toISOString().slice(0, 10)
  return [
    { label: 'Этот месяц', from: startOfMonth, to },
    { label: 'Прошлый месяц', from: `${last.slice(0, 7)}-01`, to: last },
  ]
}

function openFinanceRow(event, open) {
  if (event.target.closest('button, a')) return
  const selection = window.getSelection()
  if (selection?.anchorNode && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode)) return
  event.currentTarget.querySelector('[data-finance-record]')?.focus()
  open()
}

export function PayoutTable({ rows, branches, onEmployee, onRecord }) {
  const branchNames = new Map(branches.map(({ id, name }) => [id, name]))
  return <div className="tc-table-scroll tc-payout-table" role="region" aria-label="Выплаты сотрудникам">
    <table role="table">
      <thead role="rowgroup"><tr role="row">
        {['Сотрудник', ...Object.values(column)].map((label) => <th key={label} role="columnheader" scope="col">{label}</th>)}
      </tr></thead>
      <tbody role="rowgroup">
        {rows.map((entry) => <tr key={`${entry.branchId}:${entry.id}`} role="row" className="tc-finance-clickable-row"
          onClick={(event) => openFinanceRow(event, () => onRecord('payout', entry))}>
          <th role="rowheader" scope="row">
            {entry.employeeKey && onEmployee ? <button className="tc-payout-employee-link" type="button"
              onClick={() => onEmployee({ id: entry.employeeKey, name: entry.employeeName, position: entry.position })}>{entry.employeeName}</button>
              : entry.employeeName}
            {entry.position && <small>{entry.position}</small>}
          </th>
          <td role="cell" data-label={column.date}><time dateTime={entry.paidOn}>{dateLabel(entry.paidOn)}</time></td>
          <td role="cell" data-label={column.branch}>{branchNames.get(entry.branchId) ?? '—'}</td>
          <td role="cell" data-label={column.amount} className="tc-payout-value">
            <button type="button" className="tc-finance-record-link" data-finance-record
              aria-label={`Открыть выплату · ${entry.employeeName} · ${moneyLabel(entry.amountKopecks)}`}
              onClick={() => onRecord('payout', entry)}>
              {moneyLabel(entry.amountKopecks)} <Icon name="chevRight" size={14} />
            </button>
          </td>
          <td role="cell" data-label={column.recorder}>{entry.recordedBy || '—'}</td>
          <td role="cell" data-label={column.note} className="tc-payout-note">{entry.note || '—'}</td>
        </tr>)}
      </tbody>
    </table>
  </div>
}

function accrualPeriod(period) {
  if (!period || typeof period !== 'string') return ''
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return monthFormat.format(new Date(`${period}-01T12:00:00Z`))
  return period
}

function AccrualCalculation({ entry }) {
  const entries = []
  if (Number.isFinite(entry.baseKopecks)) entries.push(['База', moneyLabel(entry.baseKopecks)])
  if (Number.isFinite(entry.rateValue)) {
    if (entry.rateType === 'fixed') entries.push(['Ставка', moneyLabel(Math.round(entry.rateValue * 100))])
    if (entry.rateType === 'percent') entries.push(['Ставка', `${decimal.format(entry.rateValue)}%`])
  }
  if (Number.isFinite(entry.quantity)) entries.push(['Количество', decimal.format(entry.quantity)])
  return entries.length ? <dl className="tc-payout-calculation">{entries.map(([label, amount]) => <div key={label}>
    <dt>{label}</dt><dd>{amount}</dd>
  </div>)}</dl> : '—'
}

function AccrualTable({ rows, branches, onRecord, canOpenOrders }) {
  const branchNames = new Map(branches.map(({ id, name }) => [id, name]))
  const showOrders = rows.some(({ orderNumber, orderId }) => orderNumber || orderId)
  const columns = ['Основание', accrualColumn.date, accrualColumn.branch,
    ...(showOrders ? [accrualColumn.order] : []), accrualColumn.calculation, accrualColumn.amount]
  return <div className="tc-table-scroll tc-payout-table" role="region" aria-label="Начисления сотрудника">
    <table role="table">
      <thead role="rowgroup"><tr role="row">
        {columns.map((label) => <th key={label} role="columnheader" scope="col">{label}</th>)}
      </tr></thead>
      <tbody role="rowgroup">
        {rows.map((entry) => <tr key={`${entry.branchId}:${entry.id}`} role="row" className="tc-finance-clickable-row"
          onClick={(event) => openFinanceRow(event, () => onRecord('accrual', entry))}>
          <th role="rowheader" scope="row">
            <button type="button" className="tc-finance-record-link" data-finance-record aria-haspopup="dialog"
              onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); onRecord('accrual', entry) }}>
              {entry.reason || 'Начисление'}
            </button>
            {entry.workNames?.length > 0 && <small>{entry.workNames.join(' · ')}</small>}
            {entry.note && <small className="tc-payout-note">{entry.note}</small>}
          </th>
          <td role="cell" data-label={accrualColumn.date}>
            <time dateTime={entry.occurredAt}>{dateLabel(entry.occurredAt, true)}</time>
            {entry.period && <small>{accrualPeriod(entry.period)}</small>}
          </td>
          <td role="cell" data-label={accrualColumn.branch}>{branchNames.get(entry.branchId) ?? '—'}</td>
          {showOrders && <td role="cell" data-label={accrualColumn.order}>
            {entry.orderId && canOpenOrders ? <button type="button" className="tc-finance-record-link" aria-haspopup="dialog"
              aria-label={entry.orderNumber ? `Открыть заказ № ${entry.orderNumber}` : 'Открыть заказ'}
              onClick={() => onRecord('order', entry)}>
              {entry.orderNumber ? `№ ${entry.orderNumber}` : 'Заказ'} <Icon name="chevRight" size={14} />
            </button> : entry.orderNumber ? `№ ${entry.orderNumber}` : '—'}
          </td>}
          <td role="cell" data-label={accrualColumn.calculation}><AccrualCalculation entry={entry} /></td>
          <td role="cell" data-label={accrualColumn.amount} className="tc-payout-value">
            {moneyLabel(entry.amountKopecks)}{entry.adjustment && <small>Корректировка</small>}
          </td>
        </tr>)}
      </tbody>
    </table>
  </div>
}

function Pagination({ report, go, label }) {
  const { totals, page, pageSize, rows } = report
  const pages = Math.ceil(totals.count / pageSize)
  if (!pages) return null
  if (page > pages) return <button className="tc-button" type="button" onClick={() => go(pages)}>К последней странице</button>
  if (pages <= 1) return null
  const start = (page - 1) * pageSize + 1
  const end = start + rows.length - 1
  return <nav className="tc-payout-pagination" aria-label={label}>
    <p>{countLabel(start)}–{countLabel(end)} из {countLabel(totals.count)}</p>
    <div>
      <button type="button" className="tc-button" disabled={page === 1} onClick={() => go(page - 1)}>
        <Icon name="chevLeft" size={15} /> Назад
      </button>
      <button type="button" className="tc-button" disabled={page >= pages} onClick={() => go(page + 1)}>
        Вперёд <Icon name="chevRight" size={15} />
      </button>
    </div>
  </nav>
}

function PayoutHistory({ base, initialEmployee, payoutRevision, personal }) {
  const periods = payoutPeriods()
  const [filters, setFilters] = useState(() => ({ from: periods[0].from, to: periods[0].to, branch: '', employee: initialEmployee ?? '', page: 1 }))
  const [accrualTarget, setAccrualTarget] = useState(null)
  const [personalJournal, setPersonalJournal] = useState('accruals')
  const [record, setRecord] = useState(null)
  const [snapshot, setSnapshot] = useState({ lookups: emptyLookups })
  const [revision, setRevision] = useState(0)
  const heading = useRef(null)
  const { from, to, branch, employee, page } = filters
  const accruals = personal ? personalJournal === 'accruals' : Boolean(accrualTarget)
  const journal = accruals ? 'accruals' : 'payouts'
  const entryLabel = accruals ? 'начислений' : 'выплат'
  const selectedEmployee = accrualTarget?.id ?? employee
  const query = new URLSearchParams({ from, to, page: accrualTarget?.page ?? page })
  if (branch) query.set('branch', branch)
  if (personal) query.set('kind', journal)
  else if (selectedEmployee) query.set('employee', selectedEmployee)
  const endpoint = from && to && from <= to ? `/api${base}/finance/${personal ? 'personal' : journal}?${query}` : ''
  const current = endpoint && snapshot.endpoint === endpoint && snapshot.revision === revision ? snapshot : null
  const report = current?.report
  const { branches, employees } = snapshot.lookups
  const employeeOptions = employees.filter(({ branchIds }) => !branch || branchIds.includes(branch))
  const employeeDetails = report?.employee ?? (accrualTarget?.name ? accrualTarget : employees.find(({ id }) => id === selectedEmployee))

  useEffect(() => {
    if (!endpoint) return undefined
    let active = null
    async function read() {
      if (active || document.visibilityState !== 'visible') return
      const request = new AbortController()
      active = request
      try {
        const report = await requestCrm(endpoint, { signal: request.signal, cache: 'no-store' })
        if (!request.signal.aborted) setSnapshot((previous) => ({
          endpoint, revision, report, lookups: { branches: report.branches, employees: report.employees ?? previous.lookups.employees },
        }))
      } catch (reason) {
        if (!request.signal.aborted) setSnapshot((previous) => ({
          endpoint, revision, error: reason.message || `Не удалось загрузить журнал ${entryLabel}.`, lookups: previous.lookups,
        }))
      } finally {
        if (active === request) active = null
      }
    }
    void read()
    const timer = window.setInterval(read, 60_000)
    document.addEventListener('visibilitychange', read)
    window.addEventListener('focus', read)
    return () => {
      active?.abort()
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', read)
      window.removeEventListener('focus', read)
    }
  }, [endpoint, entryLabel, revision, payoutRevision])

  function filter(changes) {
    setFilters((previous) => ({ ...previous, page: 1, ...changes }))
    setAccrualTarget((current) => current && { ...current, page: 1 })
  }

  function openAccruals(target) {
    setAccrualTarget({ ...target, page: 1 })
    requestAnimationFrame(() => heading.current?.focus())
  }

  function openRecord(kind, entry) {
    setRecord({ kind, entry, employeeName: employeeDetails?.name,
      branchName: branches.find(({ id }) => id === entry.branchId)?.name })
  }

  function openPayoutAccruals(entry) {
    if (!entry.employeeKey) return
    setRecord(null)
    openAccruals({ id: entry.employeeKey, name: entry.employeeName, position: entry.position })
  }

  function backToPayouts() {
    setAccrualTarget(null)
    requestAnimationFrame(() => heading.current?.focus())
  }

  function chooseEmployee(id) {
    if (!accruals) {
      filter({ employee: id })
    } else if (id) {
      openAccruals(employeeOptions.find((option) => option.id === id) ?? { id })
    } else {
      filter({ employee: '' })
      backToPayouts()
    }
  }

  function goToPage(value) {
    if (accrualTarget) setAccrualTarget((current) => current && { ...current, page: value })
    else setFilters((previous) => ({ ...previous, page: value }))
  }

  function choosePersonalJournal(value) {
    setPersonalJournal(value)
    filter({})
  }

  return <section className="tc-panel tc-payout-history" aria-label={personal ? 'Моя зарплата' : 'Журнал выплат сотрудникам'}>
    <div className="tc-payout-title">
      <div>
        <h2 ref={heading} tabIndex={-1}>{personal ? 'Моя зарплата' : accruals ? 'Начисления' : 'Журнал выплат'}</h2>
        {accruals && employeeDetails?.name && <p className="tc-muted tc-payout-person">
          {employeeDetails.name}{employeeDetails.position ? ` · ${employeeDetails.position}` : ''}
        </p>}
      </div>
      {!personal && (accruals ? <button className="tc-button" type="button" onClick={backToPayouts}><Icon name="chevLeft" size={15} />К выплатам</button>
        : Boolean(employee) && <button className="tc-button" type="button"
          onClick={() => openAccruals(employeeDetails ?? { id: employee })}>Начисления</button>)}
    </div>
    {personal && <nav className="tc-subnav" aria-label="Личная зарплата">
      <button type="button" aria-current={accruals ? 'page' : undefined} onClick={() => choosePersonalJournal('accruals')}>Начисления</button>
      <button type="button" aria-current={!accruals ? 'page' : undefined} onClick={() => choosePersonalJournal('payouts')}>Выплаты</button>
    </nav>}
    <div className="tc-payout-periods" role="group" aria-label="Быстрый выбор периода">
      {periods.map((period) => <button key={period.label} className="tc-button" type="button" aria-pressed={from === period.from && to === period.to}
        onClick={() => filter({ from: period.from, to: period.to })}>{period.label}</button>)}
    </div>
    <div className="tc-payout-filters">
      <label>Начало периода<input type="date" name="payoutFrom" value={from} onChange={(event) => filter({ from: event.target.value })} /></label>
      <label>Конец периода<input type="date" name="payoutTo" value={to} onChange={(event) => filter({ to: event.target.value })} /></label>
      <TenantSelect label="Филиал" name="payoutBranch" value={branch} onChange={(value) => filter({ branch: value, employee: '' })}>
        <option value="">Все филиалы</option>
        {branches.map(({ id, name, status }) => <option key={id} value={id}>{name}{status === 'archived' ? ' · архив' : ''}</option>)}
      </TenantSelect>
      {!personal && <TenantSelect label="Сотрудник" name="payoutEmployee" value={selectedEmployee} onChange={chooseEmployee}>
        <option value="">Все сотрудники</option>
        {Boolean(selectedEmployee) && !employeeOptions.some(({ id }) => id === selectedEmployee) &&
          <option value={selectedEmployee}>{employeeDetails?.name || 'Выбранный сотрудник'}</option>}
        {employeeOptions.map(({ id, name, position }) => <option key={id} value={id}>{name}{position ? ` · ${position}` : ''}</option>)}
      </TenantSelect>}
    </div>
    {!endpoint && <p className="tc-error" role="alert">{from && to ? 'Начало периода должно быть раньше окончания или совпадать с ним.' : 'Укажите обе даты периода.'}</p>}
    {current?.error && <div className="tc-payout-error">
      <p className="tc-error" role="alert">{current.error}</p>
      <button type="button" className="tc-button" onClick={() => setRevision((value) => value + 1)}>Повторить загрузку</button>
    </div>}
    {endpoint && !current && <p className="tc-muted" role="status">Загружаем журнал {entryLabel}…</p>}
    {report && <>
      {personal && report.balance && <dl className="tc-payout-totals" aria-label="Расчёты за всё время">
        <div><dt>Начислено всего</dt><dd>{moneyLabel(report.balance.accruedKopecks)}</dd></div>
        <div><dt>Выплачено всего</dt><dd>{moneyLabel(report.balance.paidKopecks)}</dd></div>
        <div><dt>Осталось к выплате</dt><dd>{moneyLabel(report.balance.amountKopecks)}</dd></div>
      </dl>}
      <dl className="tc-payout-totals" aria-label="Итог по выбранным фильтрам">
        <div><dt>Всего {entryLabel}</dt><dd>{countLabel(report.totals.count)}</dd></div>
        <div><dt>Сумма {entryLabel}</dt><dd>{moneyLabel(report.totals.amountKopecks)}</dd></div>
      </dl>
      {report.rows.length > 0 && (accruals ? <AccrualTable rows={report.rows} branches={branches} onRecord={openRecord} canOpenOrders={!personal} />
        : <PayoutTable rows={report.rows} branches={branches} onEmployee={personal ? undefined : openAccruals} onRecord={openRecord} />)}
      {report.rows.length === 0 && <p className="tc-muted">
        {report.totals.count ? `На этой странице ${entryLabel} больше нет.` : `За выбранный период ${entryLabel} нет.`}
      </p>}
      <Pagination report={report} go={goToPage} label={`Страницы журнала ${entryLabel}`} />
    </>}
    {record && <OwnerFinanceRecordDialog base={base} record={record} onClose={() => setRecord(null)}
      onOpenAccruals={personal ? undefined : openPayoutAccruals} onOpenOrder={personal ? undefined : (entry) => openRecord('order', entry)} />}
  </section>
}

export default function OwnerPayoutHistory({ base, initialEmployee, payoutRevision, personal = false }) {
  return <PayoutHistory key={`${base}:${personal}:${initialEmployee ?? ''}`} base={base} initialEmployee={initialEmployee}
    payoutRevision={payoutRevision} personal={personal} />
}
