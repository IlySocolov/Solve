import { useCallback, useEffect, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { requestCrm, SERVICE_METHOD } from '../crm/data.js'
import { countLabel, dateLabel, moneyLabel } from './adminApi.js'
import OwnerFinanceRecordDialog from './OwnerFinanceRecordDialog.jsx'
import { PayoutTable } from './OwnerPayoutHistory.jsx'
import TenantSelect from './TenantSelect.jsx'
import './owner-payout-history.css'
import './owner-finance-journal.css'

const headings = { order: 'Заказ', branch: 'Филиал', amount: 'Сумма', reason: 'Причина', method: 'Способ оплаты',
  quantity: 'Количество', unitPrice: 'Цена за единицу' }
const rowControls = 'button, a, input, select, textarea, summary, [contenteditable], [role="button"], [role="link"]'
const expenseCategories = [
  ['', 'Общие расходы'], ['purchases', 'Закупки'], ['other', 'Прочие расходы'], ['payroll', 'Выплаченная зарплата'],
]
const expenseRowLabels = { purchases: 'Закупка', other: 'Прочий расход', payroll: 'Выплаченная зарплата' }
const quantityFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 })
const details = {
  refunds: { title: 'Возвраты', region: 'Возвраты клиентам', history: 'История возвратов', date: 'Дата возврата',
    noun: 'возвраты', plural: 'возвратов', total: 'Сумма возвратов', subject: 'Клиент' },
  income: { title: 'Доходы', region: 'Доходы компании', history: 'История доходов', date: 'Дата оплаты',
    noun: 'доходы', plural: 'оплат', total: 'Сумма поступлений', subject: 'Клиент' },
  expenses: { title: 'Расходы', region: 'Расходы компании', history: 'История расходов', date: 'Дата записи',
    noun: 'расходы', plural: 'расходов', total: 'Сумма расходов', subject: 'Назначение' },
  payroll: { noun: 'выплаты', plural: 'выплат', total: 'Сумма выплат' },
}

function methodLabel(method) {
  return Object.hasOwn(SERVICE_METHOD, method) ? SERVICE_METHOD[method] : ''
}

function FinanceDetailRows({ kind, category, rows, branches, onOpenRecord }) {
  const detail = details[kind]
  const branchNames = new Map(branches.map(({ id, name }) => [id, name]))
  const showOrder = kind !== 'expenses'
  const showReason = kind === 'refunds' && rows.some(({ reason }) => reason)
  const showMethod = kind === 'income' && rows.some(({ method }) => methodLabel(method))
  const showPurchase = kind === 'expenses' && (category === 'purchases' || rows.some((entry) => entry.category === 'purchases'))
  const columns = [category === 'purchases' ? 'Позиция' : detail.subject, detail.date, ...(showOrder ? [headings.order] : []), headings.branch,
    ...(showMethod ? [headings.method] : []), ...(showPurchase ? [headings.quantity, headings.unitPrice] : []),
    headings.amount, ...(showReason ? [headings.reason] : [])]
  return <div className="tc-table-scroll tc-payout-table" role="region" aria-label={detail.history}>
    <table role="table">
      <thead role="rowgroup"><tr role="row">
        {columns.map((label) => <th key={label} role="columnheader" scope="col">{label}</th>)}
      </tr></thead>
      <tbody role="rowgroup">
        {rows.map((entry) => {
          const purchase = entry.purchase
          const isPayout = entry.category === 'payroll'
          const supplierReturn = entry.source === 'inventory_supplier_return'
          const subject = showOrder ? entry.clientName || 'Клиент не указан'
            : isPayout ? entry.employeeName || 'Сотрудник не указан' : purchase?.productName || entry.name || 'Назначение не указано'
          const branchName = branchNames.get(entry.branchId)
          const order = showOrder && entry.orderNumber ? `№ ${entry.orderNumber}` : ''
          const quantity = Number.isFinite(purchase?.quantity) ? [quantityFormat.format(purchase.quantity), purchase.unit].filter(Boolean).join(' ') : '—'
          const open = () => onOpenRecord({ kind: isPayout ? 'payout' : kind, entry, branchName })
          return <tr key={`${entry.branchId}:${entry.id}`} role="row" className="tc-finance-clickable-row" onClick={(event) => {
            if (event.defaultPrevented || event.target.closest?.(rowControls)) return
            event.currentTarget.querySelector('.tc-finance-record-link')?.focus({ preventScroll: true })
            open()
          }}>
            <th role="rowheader" scope="row">
              <button type="button" className="tc-finance-record-link" aria-haspopup="dialog"
                aria-label={`Открыть запись · ${subject}${order ? ` · заказ ${order}` : ''}`} onClick={open}>{subject}</button>
              {supplierReturn ? <small>Возврат поставщику</small>
                : !category && entry.category && <small>{expenseRowLabels[entry.category]}</small>}
            </th>
            <td role="cell" data-label={detail.date}>
              <time dateTime={isPayout ? entry.paidOn : entry.occurredAt}>
                {isPayout ? dateLabel(entry.paidOn) : dateLabel(entry.occurredAt, true)}
              </time>
            </td>
            {showOrder && <td role="cell" data-label={headings.order}>{order || '—'}</td>}
            <td role="cell" data-label={headings.branch}>{branchName ?? '—'}</td>
            {showMethod && <td role="cell" data-label={headings.method}>{methodLabel(entry.method) || '—'}</td>}
            {showPurchase && <>
              <td role="cell" data-label={headings.quantity} data-empty={!purchase || undefined}>{quantity}</td>
              <td role="cell" data-label={headings.unitPrice} data-empty={!purchase || undefined}>
                {Number.isFinite(purchase?.unitPriceKopecks) ? moneyLabel(purchase.unitPriceKopecks) : '—'}
              </td>
            </>}
            <td role="cell" data-label={headings.amount} className="tc-payout-value">{moneyLabel(entry.amountKopecks)}</td>
            {showReason && <td role="cell" data-label={headings.reason} className="tc-payout-note tc-refund-reason" data-empty={!entry.reason || undefined}>
              {entry.reason || '—'}
            </td>}
          </tr>
        })}
      </tbody>
    </table>
  </div>
}

function DetailPagination({ title, report, onChange }) {
  const { totals, page, pageSize, rows } = report
  const pages = Math.ceil(totals.count / pageSize)
  if (!pages) return null
  if (page > pages) return <button type="button" className="tc-button" onClick={() => onChange(pages)}>К последней странице</button>
  if (pages <= 1) return null
  const start = (page - 1) * pageSize + 1
  return <nav className="tc-payout-pagination" aria-label={title}>
    <p>{countLabel(start)}–{countLabel(start + rows.length - 1)} из {countLabel(totals.count)}</p>
    <div>
      <button type="button" className="tc-button" disabled={page === 1} onClick={() => onChange(page - 1)}>
        <Icon name="chevLeft" size={15} /> Назад
      </button>
      <button type="button" className="tc-button" disabled={page >= pages} onClick={() => onChange(page + 1)}>
        Вперёд <Icon name="chevRight" size={15} />
      </button>
    </div>
  </nav>
}

export default function OwnerFinanceJournal({ base, branches, filters, onFiltersChange, kind = 'refunds', payoutRevision, teamPayrollOnly }) {
  const detail = details[kind]
  const [category, setCategory] = useState('')
  const payroll = category === 'payroll'
  const activeDetail = payroll ? details.payroll : detail
  const reportPayoutRevision = kind === 'expenses' && (!category || payroll) ? payoutRevision : undefined
  const fieldPrefix = kind === 'refunds' ? 'refund' : kind
  const { from, to, branchId } = filters
  const filterKey = `${base}/${kind}/${category}/${from}/${to}/${branchId ?? ''}`
  const [paging, setPaging] = useState({ filterKey, page: 1 })
  if (paging.filterKey !== filterKey) setPaging({ filterKey, page: 1 })
  const page = paging.filterKey === filterKey ? paging.page : 1
  const [snapshot, setSnapshot] = useState(null)
  const [revision, setRevision] = useState(0)
  const [record, setRecord] = useState(null)
  const closeRecord = useCallback(() => setRecord(null), [])
  const query = new URLSearchParams({ from, to, page })
  if (branchId) query.set('branch', branchId)
  if (category && !payroll) query.set('category', category)
  const endpoint = from && to && from <= to ? `/api${base}/finance/${payroll ? 'payouts' : kind}?${query}` : ''
  const current = endpoint && snapshot?.endpoint === endpoint && snapshot.revision === revision ? snapshot : null
  const report = current?.report
  const expenseBreakdown = kind === 'expenses' && !category && report?.categoryTotals
  const categoryLabel = (id, label) => id === 'payroll' && teamPayrollOnly ? 'Выплаты команде' : label
  const knownBranches = [...new Map([...branches, ...(snapshot?.branches ?? [])].map((branch) => [branch.id, branch])).values()]

  useEffect(() => {
    if (!endpoint) return undefined
    let active = null
    async function read() {
      if (active || document.visibilityState !== 'visible') return
      const request = new AbortController()
      active = request
      try {
        const report = await requestCrm(endpoint, { signal: request.signal, cache: 'no-store' })
        if (!request.signal.aborted) setSnapshot({ endpoint, revision, report, branches: report.branches })
      } catch (reason) {
        if (!request.signal.aborted) setSnapshot((previous) => ({
          endpoint, revision, error: reason.message || `Не удалось загрузить ${activeDetail.noun}.`, branches: previous?.branches,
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
  }, [activeDetail.noun, endpoint, revision, reportPayoutRevision])

  return <section className="tc-panel tc-payout-history tc-finance-detail" aria-label={detail.region}>
    <h2>{detail.title}</h2>
    {kind === 'expenses' && <div className="tc-payout-periods" role="group" aria-label="Категории расходов">
      {expenseCategories.map(([id, label]) => <button key={id} type="button" className="tc-button"
        aria-pressed={category === id} onClick={() => setCategory(id)}>{categoryLabel(id, label)}</button>)}
    </div>}
    <div className="tc-payout-filters tc-finance-detail-filters">
      <label>Начало периода<input type="date" name={`${fieldPrefix}From`} value={from}
        onChange={(event) => onFiltersChange({ ...filters, from: event.target.value })} /></label>
      <label>Конец периода<input type="date" name={`${fieldPrefix}To`} value={to}
        onChange={(event) => onFiltersChange({ ...filters, to: event.target.value })} /></label>
      <TenantSelect label="Филиал" name={`${fieldPrefix}Branch`} value={branchId || ''} onChange={(value) => onFiltersChange({ ...filters, branchId: value })}>
        <option value="">Все филиалы</option>
        {knownBranches.map(({ id, name, status }) => <option key={id} value={id}>{name}{status === 'archived' ? ' · архив' : ''}</option>)}
      </TenantSelect>
    </div>
    {!endpoint && <p className="tc-error" role="alert">{from && to ? 'Начало периода должно быть раньше окончания или совпадать с ним.' : 'Укажите обе даты периода.'}</p>}
    {current?.error && <div className="tc-payout-error">
      <p className="tc-error" role="alert">{current.error}</p>
      <button type="button" className="tc-button" onClick={() => setRevision((value) => value + 1)}>Повторить загрузку</button>
    </div>}
    {endpoint && !current && <p className="tc-muted" role="status">Загружаем {activeDetail.noun}…</p>}
    {report && <>
      <dl className={`tc-payout-totals${expenseBreakdown ? ' tc-expense-totals' : ''}`} aria-label="Итог по выбранным фильтрам">
        <div><dt>Всего {activeDetail.plural}</dt><dd>{countLabel(report.totals.count)}</dd></div>
        <div><dt>{kind === 'expenses' && !category ? (teamPayrollOnly ? 'Расходы по журналу' : 'Общие расходы') : activeDetail.total}</dt>
          <dd>{moneyLabel(report.totals.amountKopecks)}</dd></div>
        {expenseBreakdown && <>
          {expenseCategories.slice(1).map(([id, label]) => <div key={id}>
            <dt>{categoryLabel(id, label)}</dt><dd>{moneyLabel(expenseBreakdown[id]?.amountKopecks ?? 0)}</dd>
          </div>)}
        </>}
      </dl>
      {report.rows.length ? (payroll ? <PayoutTable rows={report.rows} branches={knownBranches} onRecord={(recordKind, entry) =>
        setRecord({ kind: recordKind, entry, branchName: knownBranches.find(({ id }) => id === entry.branchId)?.name })} />
        : <FinanceDetailRows kind={kind} category={category} rows={report.rows} branches={knownBranches} onOpenRecord={setRecord} />)
        : <p className="tc-muted">
          {report.totals.count ? `На этой странице ${activeDetail.plural} больше нет.` : `За выбранный период ${activeDetail.plural} нет.`}
        </p>}
      <DetailPagination title={`Страницы истории ${kind === 'income' ? 'доходов' : activeDetail.plural}`} report={report}
        onChange={(value) => setPaging({ filterKey, page: value })} />
    </>}
    {record && <OwnerFinanceRecordDialog base={base} record={record} onClose={closeRecord} />}
  </section>
}
