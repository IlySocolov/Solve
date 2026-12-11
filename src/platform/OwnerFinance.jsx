import { useEffect, useId, useState } from 'react'
import { requestCrm } from '../crm/data.js'
import { branchEnterpriseLabels, moneyLabel } from './adminApi.js'
import TenantSelect from './TenantSelect.jsx'
import './owner-finance.css'

const totalsFields = [
  ['netPaymentsKopecks', 'Оплаты'],
  ['expensesKopecks', 'Закупки и прочие расходы'],
  ['payrollAccrualsKopecks', 'Начислено сотрудникам'],
  ['payrollPayoutsKopecks', 'Выплаченная зарплата'],
]
const cashTotalsFields = [totalsFields[0], ['cashExpensesKopecks', 'Общие расходы'], totalsFields[1], totalsFields[3]]

const profitField = ['cashResultKopecks', 'Чистая прибыль']
const branchFields = [...totalsFields, profitField]
const payrollFields = [
  ['payrollAccrualsKopecks', 'Начислено'],
  ['payrollPayoutsKopecks', 'Выплачено'],
]
const payrollViews = [
  ['employees', 'По сотрудникам'],
  ['positions', 'По должностям'],
  ['managers', 'По управляющим филиалов'],
]

const managementBranchFields = [
  ...totalsFields.slice(0, 2),
  ['payrollAccrualsKopecks', 'Начислено остальным'],
  ['payrollPayoutsKopecks', 'Выплачено остальным'],
  ['management', 'Управляющие филиалов', (record) => <div className="tc-finance-management">
    <span><small>Начислено</small> {moneyLabel(record.managementAccrualsKopecks ?? 0)}</span>
    <span><small>Выплачено</small> {moneyLabel(record.managementPayoutsKopecks ?? 0)}</span>
  </div>],
  profitField,
]

function balanceTone(amount) {
  if (amount > 0) return 'positive'
  if (amount < 0) return 'negative'
  return undefined
}

function FinanceTable({ label, heading, fields, records, name, details }) {
  return <div className="tc-table-scroll tc-finance-table" role="region" aria-label={label} tabIndex={0}>
    <table role="table">
      <thead role="rowgroup">
        <tr role="row">
          <th role="columnheader" scope="col">{heading}</th>
          {fields.map(([key, title]) => <th key={key} role="columnheader" scope="col" data-field={key}>{title}</th>)}
        </tr>
      </thead>
      <tbody role="rowgroup">
        {records.map((record) => <tr key={record.id} role="row">
          <th scope="row" role="rowheader">{name(record)}{details && <small>{details(record)}</small>}</th>
          {fields.map(([key, title, render]) => <td key={key} role="cell" data-label={title} data-field={key}>
            {render ? render(record) : <span data-tone={key === profitField[0] ? balanceTone(record[key]) : undefined}>
              {moneyLabel(record[key])}
            </span>}
          </td>)}
        </tr>)}
      </tbody>
    </table>
  </div>
}

function FinancePayroll({ employees, branches, multiBranchManagers }) {
  const [view, setView] = useState('employees')
  const employeeRows = employees.map((employee) => ({
    ...employee,
    id: `${employee.branchId}:${employee.employeeId}`,
    position: employee.position || 'Должность не указана',
    branchName: branches.get(employee.branchId)?.name,
  }))
  const groupedPositions = new Map()
  for (const employee of employeeRows) {
    const position = groupedPositions.get(employee.position) ?? {
      id: employee.position,
      payrollAccrualsKopecks: 0,
      payrollPayoutsKopecks: 0,
    }
    position.payrollAccrualsKopecks += employee.payrollAccrualsKopecks
    position.payrollPayoutsKopecks += employee.payrollPayoutsKopecks
    groupedPositions.set(position.id, position)
  }
  const positions = [...groupedPositions.values()].sort((first, second) => first.id.localeCompare(second.id, 'ru'))
  const managers = multiBranchManagers.map((manager) => ({
    ...manager, id: manager.userId, branchNames: manager.branchIds.map((id) => branches.get(id)?.name).filter(Boolean).join(' · '),
  }))
  return <section className="tc-panel" aria-label="Начисления и выплаты сотрудникам">
    <div className="tc-panel-header">
      <h2>Начисления и выплаты сотрудникам</h2>
      {(employees.length > 0 || managers.length > 0) && <div className="tc-finance-switch" role="group" aria-label="Разбивка начислений и выплат">
        {payrollViews.filter(([id]) => id !== 'managers' || managers.length > 0).map(([id, label]) =>
          <button key={id} className="tc-button" type="button" aria-pressed={view === id || (id === 'employees' && view === 'managers' && !managers.length)}
            onClick={() => setView(id)}>{label}</button>)}
      </div>}
    </div>
    {view === 'managers' && managers.length > 0
      ? <FinanceTable label="Разбивка по управляющим филиалов" heading="Управляющий" fields={payrollFields} records={managers}
        name={(row) => row.name} details={(row) => row.branchNames} />
      : employees.length === 0 ? <p className="tc-muted">За этот период начислений и выплат нет.</p> : view === 'positions'
        ? <FinanceTable label="Разбивка по должностям" heading="Должность" fields={payrollFields} records={positions} name={(row) => row.id} />
        : <FinanceTable label="Разбивка по сотрудникам" heading="Сотрудник" fields={payrollFields} records={employeeRows}
          name={(row) => row.name} details={(row) => [row.position, row.branchName].filter(Boolean).join(' · ')} />}
  </section>
}

export default function OwnerFinance({ base, branches, filters, onFiltersChange, showPayroll = true, payoutRevision }) {
  const { from, to, branchId } = filters
  const [snapshot, setSnapshot] = useState(null)
  const resultTitleId = useId()
  const validRange = Boolean(from && to && from <= to)
  const query = new URLSearchParams({ from, to })
  if (branchId) query.set('branch', branchId)
  const endpoint = validRange ? `/api${base}/finance?${query}` : ''
  const current = endpoint && snapshot?.endpoint === endpoint ? snapshot : null
  const report = current?.report
  const cashTotals = report && { ...report.totals,
    cashExpensesKopecks: (report.totals.expensesKopecks ?? 0) + (report.totals.payrollPayoutsKopecks ?? 0) }
  const knownBranches = new Map([...branches, ...(report?.branches ?? [])].map((branch) => [branch.id, branch]))
  const multiBranchManagers = report?.multiBranchManagers ?? []
  const splitManagement = multiBranchManagers.length > 0 || report?.byBranch.some((row) => row.managementAccrualsKopecks || row.managementPayoutsKopecks)
  const branchRows = report?.byBranch.map((row) => ({
    ...row,
    id: row.branchId,
    branch: knownBranches.get(row.branchId),
    ...(splitManagement && {
      payrollAccrualsKopecks: row.payrollAccrualsKopecks - (row.managementAccrualsKopecks ?? 0),
      payrollPayoutsKopecks: row.payrollPayoutsKopecks - (row.managementPayoutsKopecks ?? 0),
    }),
  }))

  useEffect(() => {
    if (!endpoint) return undefined
    let active = null
    async function refresh() {
      if (active || document.visibilityState !== 'visible') return
      const request = new AbortController()
      active = request
      try {
        const report = await requestCrm(endpoint, { signal: request.signal, cache: 'no-store' })
        if (!request.signal.aborted) setSnapshot({ endpoint, report })
      } catch (error) {
        if (!request.signal.aborted) setSnapshot({ endpoint, error: error.message })
      } finally {
        if (active === request) active = null
      }
    }
    void refresh()
    const timer = window.setInterval(refresh, 60_000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active?.abort()
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [endpoint, payoutRevision])

  return <div className="tc-finance">
    <section className="tc-panel" aria-label="Финансы филиалов">
      <h2>Финансы филиалов</h2>
      <div className="tc-finance-filters">
        <label>Начало периода<input type="date" name="financeFrom" value={from}
          onChange={(event) => onFiltersChange({ ...filters, from: event.target.value })} /></label>
        <label>Конец периода<input type="date" name="financeTo" value={to}
          onChange={(event) => onFiltersChange({ ...filters, to: event.target.value })} /></label>
        <TenantSelect label="Филиал" name="financeBranch" value={branchId} onChange={(value) => onFiltersChange({ ...filters, branchId: value })}>
          <option value="">Все филиалы</option>
          {[...knownBranches.values()].map(({ id, name, status }) => <option key={id} value={id}>
            {name}{status === 'archived' ? ' · архив' : ''}
          </option>)}
        </TenantSelect>
      </div>
      {!validRange ? <p className="tc-error" role="alert">{from && to ? 'Начало периода должно быть раньше окончания или совпадать с ним.' : 'Укажите обе даты периода.'}</p>
        : current?.error ? <p className="tc-error" role="alert">{current.error}</p>
          : !report ? <p className="tc-muted" role="status">Загружаем финансовую сводку…</p> : <>
            <dl className="tc-finance-metrics">
              {cashTotalsFields.map(([key, label]) => <div key={key}>
                <dt>{label}</dt><dd>{moneyLabel(cashTotals[key])}</dd>
              </div>)}
            </dl>
            <section className="tc-finance-results" aria-labelledby={resultTitleId}>
              <h3 id={resultTitleId}>Чистая прибыль</h3>
              <p className="tc-finance-result-value" aria-live="polite" data-tone={balanceTone(report.totals.cashResultKopecks)}>
                {moneyLabel(report.totals.cashResultKopecks)}
              </p>
            </section>
          </>}
    </section>
    {report && <>
      <section className="tc-panel" aria-label="Отчёт по филиалам">
        <h2>Отчёт по филиалам</h2>
        {branchRows.length ? <FinanceTable label="Разбивка по филиалам" heading="Филиал" fields={splitManagement ? managementBranchFields : branchFields}
          records={branchRows}
          name={(row) => row.branch?.name ?? 'Филиал'}
          details={(row) => [branchEnterpriseLabels[row.branch?.enterprise], row.branch?.status === 'archived' ? 'В архиве' : null].filter(Boolean).join(' · ')} />
          : <p className="tc-muted">За этот период данных по филиалам нет.</p>}
      </section>
      {showPayroll && <FinancePayroll employees={report.employees} branches={knownBranches} multiBranchManagers={multiBranchManagers} />}
    </>}
  </div>
}
