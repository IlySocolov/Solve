import { useState } from 'react'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import CrmSelect from '../components/CrmSelect.jsx'
import DateField from '../components/DateField.jsx'
import Hero from '../components/Hero.jsx'
import Icon from '../components/Icon.jsx'
import PayrollSettlement from './PayrollSettlement.jsx'
import { money } from './data.js'
import { dateDisplay, dateKey, payoutAccruals } from './employeeStaff.js'
import { confirmedAccrualAmount, confirmedMotivationBases, confirmedMotivationRules } from '../../shared/staff-motivation-confirmation.mjs'

const payoutTypes = { piecework: 'Сдельная выплата', salary: 'Оклад', advance: 'Аванс', other: 'Другое' }
const totalAmount = (records) => records.reduce((sum, record) => sum + Math.round(record.amount * 100), 0) / 100

function PayoutForm({ employees, initialEmployee, today, onSave, onClose }) {
  const [requestId] = useState(() => crypto.randomUUID())
  const [employeeId, setEmployeeId] = useState(initialEmployee)
  const [kind, setKind] = useState('piecework')
  const [paidOn, setPaidOn] = useState(today)
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const employee = employees.find(({ id }) => id === employeeId)

  async function submit(event) {
    event.preventDefault()
    if (!employee || busy) return
    setBusy(true)
    setError('')
    try {
      await onSave({ requestId, employeeId, kind, paidOn, amount: Number(amount), note: note.trim() })
      onClose()
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  return <section className="crm-panel">
    <div className="crm-panel-heading"><h2>Записать выплату</h2></div>
    <form className="crm-record-form crm-staff-payout-form crm-loading-region" onSubmit={submit}>
      <label>Сотрудник<CrmSelect value={employee?.id ?? ''} required onChange={(event) => setEmployeeId(event.target.value)} disabled={busy}>
        <option value="">Выберите сотрудника</option>
        {employees.map(({ id, name, dismissed }) => <option key={id} value={id}>{name}{dismissed ? ' (уволен)' : ''}</option>)}
      </CrmSelect></label>
      <label>Вид выплаты<CrmSelect value={kind} onChange={(event) => setKind(event.target.value)} disabled={busy}>
        {Object.entries(payoutTypes).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
      </CrmSelect></label>
      <div className="crm-staff-date-control"><span>Дата выплаты</span>
        <DateField type="date" aria-label="Дата выплаты" required max={today} value={paidOn} onChange={setPaidOn} disabled={busy} />
      </div>
      <label>Сумма, ₽<input type="number" min=".01" max="100000000" step=".01" required value={amount}
        onChange={(event) => setAmount(event.target.value)} disabled={busy} /></label>
      <label className="crm-staff-payout-note">Комментарий<input maxLength={500} value={note}
        onChange={(event) => setNote(event.target.value)} disabled={busy} /></label>
      <div className="crm-form-actions">
        <button type="submit" className="btn solid" disabled={busy || !employee}>Записать</button>
        <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>Отмена</button>
      </div>
      <CrmErrorNotice message={error} onDismiss={() => setError('')} />
      {busy && <CrmLoading mode="overlay" label="Сохранение выплаты" />}
    </form>
  </section>
}

export function StaffAccrualForm({ employees, groups, initialEmployee, today, onSave, onClose }) {
  const [requestId] = useState(() => crypto.randomUUID())
  const eligible = employees.filter(({ payrollRestricted }) => !payrollRestricted)
    .map((employee) => ({ ...employee, rules: confirmedMotivationRules(employee, groups) }))
    .filter(({ rules }) => rules.length)
  const [employeeId, setEmployeeId] = useState(() =>
    eligible.find(({ id }) => id === initialEmployee)?.id ?? eligible[0]?.id ?? '')
  const [ruleId, setRuleId] = useState('')
  const [quantity, setQuantity] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const employee = eligible.find(({ id }) => id === employeeId)
  const rule = employee?.rules.find(({ id }) => id === ruleId) ?? employee?.rules[0]
  const basis = rule && confirmedMotivationBases[rule.basis]
  const units = basis?.quantityLabel ? Number(quantity) : 1
  const amount = rule ? confirmedAccrualAmount(rule.amount, units) : 0

  async function submit(event) {
    event.preventDefault()
    if (!rule || !amount || busy) return
    setBusy(true)
    setError('')
    try {
      await onSave({ requestId, employeeId, ruleId: rule.id, quantity: units, rate: rule.amount, note: note.trim() })
      onClose()
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  return <section className="crm-panel">
    <div className="crm-panel-heading"><h2>Подтвердить начисление</h2></div>
    <form className="crm-record-form crm-staff-payout-form crm-loading-region" onSubmit={submit}>
      <label>Сотрудник<CrmSelect value={employee?.id ?? ''} required disabled={busy || eligible.length < 2 && Boolean(employee)}
        onChange={(event) => { setEmployeeId(event.target.value); setRuleId(''); setQuantity('') }}>
        {!employee && <option value="">Выберите сотрудника</option>}
        {eligible.map(({ id, name, dismissed }) => <option key={id} value={id}>{name}{dismissed ? ' (уволен)' : ''}</option>)}
      </CrmSelect></label>
      <label>Правило мотивации<CrmSelect value={rule?.id ?? ''} required disabled={busy || !employee}
        onChange={(event) => { setRuleId(event.target.value); setQuantity('') }}>
        {employee?.rules.map(({ id, basis, amount: rate }) => <option key={id} value={id}>
          {confirmedMotivationBases[basis].label} · {money(rate)}
        </option>)}
      </CrmSelect></label>
      {basis?.quantityLabel && <label>{basis.quantityLabel}
        <input type="number" required min={basis.step} step={basis.step} disabled={busy}
          value={quantity} onChange={(event) => setQuantity(event.target.value)} />
      </label>}
      <label className="crm-staff-payout-note">Комментарий<input maxLength={500}
        placeholder="Период работы или основание премии" value={note} onChange={(event) => setNote(event.target.value)} disabled={busy} /></label>
      <div className="crm-form-actions">
        <button type="submit" className="btn solid" disabled={busy || !amount}>Начислить {amount > 0 ? money(amount) : ''}</button>
        <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>Отмена</button>
      </div>
      {today && <p className="crm-staff-form-help">Дата начисления — {dateDisplay.format(new Date(today + 'T12:00:00Z'))}.</p>}
      <CrmErrorNotice message={error} onDismiss={() => setError('')} />
      {busy && <CrmLoading mode="overlay" label="Сохранение начисления" />}
    </form>
  </section>
}

export default function EmployeePayouts({ state, onSave, onSaveAccrual, onSettlePayroll, onOpenOrder }) {
  const today = dateKey.format(new Date())
  const [employeeId, setEmployeeId] = useState('')
  const [from, setFrom] = useState(() => today.slice(0, 8) + '01')
  const [to, setTo] = useState(today)
  const [tab, setTab] = useState('accruals')
  const [creating, setCreating] = useState(false)
  const groups = state.staffGroups ?? []
  const [toVoid, setToVoid] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const employees = state.employees.filter(({ payrollRestricted }) => !payrollRestricted)
  const restrictedIds = new Set(state.employees.filter(({ payrollRestricted, workspaceManaged }) =>
    payrollRestricted && (!workspaceManaged || state.canManageSeniorPayroll === false)).map(({ id }) => id))
  const canConfirm = onSaveAccrual && employees.some((employee) => confirmedMotivationRules(employee, groups).length)
  const employeeNames = new Map(state.employees.map(({ id, name }) => [id, name]))
  const selectedEmployee = employees.find(({ id }) => id === employeeId)
  const payrollBalance = state.employeePayrollBalances?.find((item) => item.employeeId === employeeId)
  const accruals = payoutAccruals(state.orders, { employeeId, from, to, monthly: state.employeeMotivationAccruals })
  const payouts = (state.employeePayouts ?? []).filter((item) =>
    (!employeeId || item.employeeId === employeeId) && (!from || item.paidOn >= from) && (!to || item.paidOn <= to))
    .sort((a, b) => b.paidOn.localeCompare(a.paidOn) || b.createdAt.localeCompare(a.createdAt))
  const activePayouts = payouts.filter(({ voidedAt }) => !voidedAt)
  const canVoid = activePayouts.some((item) => item.id === toVoid && !restrictedIds.has(item.employeeId))

  function showPayout(record) {
    if (employeeId && employeeId !== record.employeeId) setEmployeeId(record.employeeId)
    if (from && record.paidOn < from) setFrom(record.paidOn)
    if (to && record.paidOn > to) setTo(record.paidOn)
    setTab('payouts')
  }

  async function save(fields) {
    showPayout(await onSave('employeePayouts', fields))
  }

  async function settle(fields) {
    showPayout(await onSettlePayroll(fields))
  }

  async function confirmAccrual(fields) {
    const record = await onSaveAccrual(fields)
    const posted = dateKey.format(new Date(record.stamp))
    if (employeeId && employeeId !== record.employeeId) setEmployeeId(record.employeeId)
    if (from && posted < from) setFrom(posted)
    if (to && posted > to) setTo(posted)
    setTab('accruals')
  }

  async function voidEntry() {
    if (!canVoid || busy) return
    setBusy(true)
    setError('')
    try {
      await onSave('employeePayouts', { void: true }, toVoid)
      setToVoid('')
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  return <>
    <Hero title="Начисления и выплаты" actions={<>
      {canConfirm && <button type="button" className="btn ghost" disabled={Boolean(creating)}
        onClick={() => setCreating('accrual')}><Icon name="plus" size={17} />Подтвердить начисление</button>}
      <button type="button" className="btn solid" disabled={!employees.length || Boolean(creating)}
        onClick={() => setCreating('payout')}><Icon name="plus" size={17} />Записать выплату</button>
    </>} />
    <div className="crm-staff-payouts">
      {creating === 'payout' && <PayoutForm employees={employees} today={today} initialEmployee={employeeId} onSave={save} onClose={() => setCreating(false)} />}
      {creating === 'accrual' && onSaveAccrual && <StaffAccrualForm employees={employees} groups={groups} today={today}
        initialEmployee={employeeId} onSave={confirmAccrual} onClose={() => setCreating(false)} />}
      <div className="crm-panel crm-record-form crm-staff-payout-filters">
        <label>Сотрудник<CrmSelect value={employeeId} onChange={(event) => setEmployeeId(event.target.value)}>
          <option value="">Все сотрудники</option>
          {state.employees.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </CrmSelect></label>
        <div className="crm-staff-date-control"><span>С</span><DateField type="date" aria-label="Начало периода" value={from} onChange={setFrom} max={to || today} /></div>
        <div className="crm-staff-date-control"><span>По</span><DateField type="date" aria-label="Конец периода" value={to} min={from} max={today} onChange={setTo} /></div>
        {selectedEmployee && <PayrollSettlement employee={selectedEmployee} balance={payrollBalance} onSettle={onSettlePayroll && settle} />}
      </div>
      <dl className="crm-staff-payout-totals">
        <div className="crm-panel"><dt>Начислено</dt><dd>{money(totalAmount(accruals))}</dd>
          <small>Оклад, работы и подтверждённые начисления</small></div>
        <div className="crm-panel"><dt>Выплачено</dt><dd>{money(totalAmount(activePayouts))}</dd>
          <small>Выплаты, записанные вручную за период</small></div>
      </dl>
      <section className="crm-panel crm-staff-payout-log crm-loading-region">
        <div className="crm-segments" aria-label="Журналы начислений и выплат">
          <button type="button" aria-pressed={tab === 'accruals'} onClick={() => { setTab('accruals'); setToVoid('') }}>Журнал начислений</button>
          <button type="button" aria-pressed={tab === 'payouts'} onClick={() => setTab('payouts')}>Журнал выплат</button>
        </div>
        {canVoid && <div className="crm-staff-payout-confirm">
          <span>Отменить запись выплаты? Она останется в журнале с отметкой «Отменена».</span>
          <button type="button" className="btn ghost" onClick={() => setToVoid('')} disabled={busy}>Назад</button>
          <button type="button" className="btn ghost crm-employee-remove" onClick={voidEntry} disabled={busy}>Отменить выплату</button>
        </div>}
        <CrmErrorNotice message={error} onDismiss={() => setError('')} />
        <div className="crm-staff-payout-table">
          {tab === 'accruals' ? <table aria-label="Журнал начислений" role="table">
            <thead role="rowgroup"><tr role="row">
              {['Дата начисления', 'Сотрудник', 'Наряд', 'Основание', 'Начислено'].map((label) => <th key={label} scope="col" role="columnheader">{label}</th>)}
            </tr></thead>
            <tbody role="rowgroup">
              {accruals.map((item) => <tr key={item.id} role="row">
                <td role="cell" data-label="Дата начисления">{dateDisplay.format(item.stamp)}</td>
                <td role="cell" data-label="Сотрудник">{employeeNames.get(item.employeeId) ?? 'Сотрудник из архива'}</td>
                <td role="cell" data-label="Наряд">{item.orderId
                  ? <button type="button" className="btn ghost" onClick={() => onOpenOrder(item.orderId)}>№ {item.orderNumber}</button> : '—'}</td>
                <td role="cell" data-label="Основание">{item.name}
                  {item.trigger === 'confirmed' && item.basis !== 'bonus' &&
                    <small className="crm-staff-form-help"><br />{item.quantity.toLocaleString('ru-RU')} × {money(item.rate)}</small>}
                  {item.note && <small className="crm-staff-form-help"><br />{item.note}</small>}
                </td>
                <td role="cell" data-label="Начислено">{money(item.amount)}</td>
              </tr>)}
              {!accruals.length && <tr role="row"><td role="cell" colSpan="5">Начислений за выбранный период нет.</td></tr>}
            </tbody>
          </table> : <table aria-label="Журнал выплат" role="table">
            <thead role="rowgroup"><tr role="row">
              {['Дата выплаты', 'Сотрудник', 'Вид выплаты', 'Сумма', 'Комментарий', 'Статус'].map((label) => <th key={label} scope="col" role="columnheader">{label}</th>)}
            </tr></thead>
            <tbody role="rowgroup">
              {payouts.map((item) => <tr key={item.id} role="row">
                <td role="cell" data-label="Дата выплаты">{dateDisplay.format(new Date(item.paidOn + 'T12:00:00Z'))}</td>
                <td role="cell" data-label="Сотрудник">{employeeNames.get(item.employeeId) ?? 'Сотрудник из архива'}</td>
                <td role="cell" data-label="Вид выплаты">{payoutTypes[item.kind]}</td>
                <td role="cell" data-label="Сумма">{money(item.amount)}</td>
                <td role="cell" data-label="Комментарий" className="crm-staff-payout-note">{item.note || '—'}</td>
                <td role="cell" data-label="Статус">{item.voidedAt ? <span className="crm-staff-status">Отменена</span> :
                  restrictedIds.has(item.employeeId) ? 'Проведена' : <button type="button" className="btn ghost" disabled={busy || canVoid}
                    aria-label={`Отменить выплату ${money(item.amount)} для ${employeeNames.get(item.employeeId) ?? 'сотрудника'}`}
                    onClick={() => setToVoid(item.id)}>Отменить</button>}</td>
              </tr>)}
              {!payouts.length && <tr role="row"><td role="cell" colSpan="6">Выплат за выбранный период нет.</td></tr>}
            </tbody>
          </table>}
        </div>
        {busy && <CrmLoading mode="overlay" label="Отмена выплаты" />}
      </section>
    </div>
  </>
}
