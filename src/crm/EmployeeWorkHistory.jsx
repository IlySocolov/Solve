import { useState } from 'react'
import CrmSelect from '../components/CrmSelect.jsx'
import DateField from '../components/DateField.jsx'
import RecordRow from './RecordRow.jsx'
import { money, STATUS } from './data.js'
import './employee-work-history.css'

const dateLabel = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Moscow' })
const dateKey = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Europe/Moscow' })
const columns = ['Наряд', 'Дата', 'Мастер', 'Работа', 'Статус наряда', 'Ручное начисление']

export default function EmployeeWorkHistory({ state, onOpenOrder }) {
  const [employeeId, setEmployeeId] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const names = new Map(state.employees.map(({ id, name }) => [id, name]))
  const works = state.orders.flatMap((order) => {
    if (order.status === 'cancelled') return []
    const date = new Date(order.deliveredAt || order.completedAt || order.createdAt)
    const day = dateKey.format(date)
    if ((from && day < from) || (to && day > to)) return []
    return order.items.flatMap((item) => {
      const id = item.employeeId || order.employeeId
      if (!id || (employeeId && employeeId !== id) || (item.kind && item.kind !== 'service') || item.approval !== 'approved') return []
      return [{ id: `${order.id}-${item.id}`, employee: names.get(id) ?? 'Сотрудник из архива', date, order, item }]
    })
  }).sort((first, second) => second.date - first.date)
  const accrued = works.reduce((total, { item }) => total + Math.round((item.pieceworkAccrued ?? 0) * 100), 0) / 100

  return <section className="crm-employee-work-history">
    <header className="crm-service-page-heading"><h1>История работ</h1></header>
    <div className="crm-panel crm-employee-work-filters">
      <label>Сотрудник<CrmSelect value={employeeId} onChange={(event) => setEmployeeId(event.target.value)}>
        <option value="">Все сотрудники</option>
        {state.employees.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </CrmSelect></label>
      <div><span>С</span><DateField type="date" aria-label="Работы с" value={from} onChange={setFrom} /></div>
      <div><span>По</span><DateField type="date" aria-label="Работы по" value={to} onChange={setTo} /></div>
      <div className="crm-employee-work-total"><span>Ручные начисления по позициям</span><strong>{money(accrued)}</strong></div>
    </div>
    <div className="crm-panel crm-employee-work-table">
      <table role="table" aria-label="Работы сотрудников"><thead role="rowgroup"><tr role="row">
        {columns.map((label) => <th key={label} scope="col" role="columnheader">{label}</th>)}
      </tr></thead>
        <tbody role="rowgroup">{works.map(({ id, employee, date, order, item }) => {
          const values = [
            <button type="button" className="btn ghost" onClick={() => onOpenOrder(order.id)}>№ {order.number}</button>,
            dateLabel.format(date), employee, item.name, STATUS[order.status]?.[0] ?? '—',
            item.pieceworkAccrued == null ? '—' : money(item.pieceworkAccrued),
          ]
          return <RecordRow key={id} role="row" onActivate={() => onOpenOrder(order.id)}>
            {values.map((value, index) => <td key={columns[index]} role="cell">
              <span className="crm-employee-work-cell-label" aria-hidden="true">{columns[index]}</span>
              <span>{value}</span>
            </td>)}
          </RecordRow>
        })}
          {!works.length && <tr role="row"><td colSpan={6} role="cell">Назначенных работ за выбранный период нет.</td></tr>}
        </tbody>
      </table>
    </div>
  </section>
}
