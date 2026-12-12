import { useState } from 'react'
import CrmSelect from '../components/CrmSelect.jsx'
import { formatWashDuration } from '../../shared/wash-booking.mjs'
import { washDiscountCents, washLineCents } from '../../shared/wash-checkout.mjs'
import { money } from './data.js'
import { WashDiscountPill } from './WashCheckoutSettings.jsx'
import { washOrdersInWorkByBay } from './wash-order-status.js'

function EmployeeOptions({ employees, selected, unassignedLabel }) {
  return <>
    <option value="">{unassignedLabel}</option>
    {selected && !employees.some(employee => employee.id === selected) && <option value={selected}>Исполнитель отсутствует в списке</option>}
    {employees.filter(employee => employee.id === selected || (!employee.dismissed && !employee.workforceAccount)).map(employee =>
      <option key={employee.id} value={employee.id}>{employee.name}</option>)}
  </>
}

export function WashServiceAssignments({ items, employees, onChange, disabled, missingAssignees, assignmentHint, unassignedLabel = 'Не назначен' }) {
  const [allEmployee, setAllEmployee] = useState('')
  const validBulkEmployee = !allEmployee ? !missingAssignees : employees
    .some(employee => employee.id === allEmployee && !employee.dismissed && !employee.dismissedAt && !employee.workforceAccount)
  const bulkDisabled = disabled || !items.length || !validBulkEmployee
  const pendingBulkAssignment = !bulkDisabled && allEmployee !== '' && items.some(item => item.employeeId !== allEmployee)
  return <div className="wash-service-checkout">
    <div className="wash-service-checkout-toolbar">
      <label className="wash-intake-step-field">Исполнитель для всех услуг
        <CrmSelect aria-label="Исполнитель для всех услуг" value={allEmployee}
          onChange={(event) => setAllEmployee(event.target.value)} disabled={disabled}>
          <EmployeeOptions employees={employees} selected={allEmployee} unassignedLabel={unassignedLabel} />
        </CrmSelect>
      </label>
      <button type="button" className={pendingBulkAssignment ? 'btn solid' : 'btn ghost'} disabled={bulkDisabled}
        onClick={() => { if (validBulkEmployee) onChange(items.map(item => ({ ...item, employeeId: allEmployee || null }))) }}>
        Назначить на весь заказ
      </button>
    </div>
    <ul className="wash-service-checkout-list">
      {items.map((item, index) => <li key={item.id ?? item.serviceId ?? index}>
        <span><strong>{item.name}</strong><small>{item.stockProductId
          ? item.quantity + ' ' + (item.stockUnit ?? 'шт.') : '×' + item.quantity + ' · ' + formatWashDuration(item.duration * item.quantity)}</small></span>
        <label className="wash-intake-step-field">{missingAssignees && item.stockProductId ? 'Исполнитель (необязательно)' : 'Исполнитель'}
          <CrmSelect aria-label={'Исполнитель · ' + item.name} value={item.employeeId ?? ''} disabled={disabled}
            aria-invalid={missingAssignees?.has(item) || undefined}
            aria-describedby={missingAssignees?.has(item) ? assignmentHint : undefined}
            onChange={(event) => onChange(items.map(entry => entry === item ? { ...entry, employeeId: event.target.value || null } : entry))}>
            <EmployeeOptions employees={employees} selected={item.employeeId} unassignedLabel={unassignedLabel} />
          </CrmSelect>
        </label>
      </li>)}
    </ul>
  </div>
}

function DiscountSelect({ options, selected, title, disabled, onChange }) {
  const choices = selected && !options.some(entry => entry.id === selected.id) ? [...options, selected] : options
  return <label className="wash-intake-step-field">
    <span className="wash-service-discount-label">{title} {selected && <WashDiscountPill percent={selected.percent} />}</span>
    <CrmSelect value={selected?.id ?? ''} disabled={disabled || !choices.length} onChange={(event) => {
      const id = event.target.value
      onChange(id && selected?.id === id ? selected : choices.find(entry => entry.id === id) ?? null)
    }}>
      <option value="">Без скидки</option>
      {choices.map(entry => <option key={entry.id} value={entry.id}>{entry.name} · {entry.percent}%</option>)}
    </CrmSelect>
  </label>
}

export function WashServiceDiscounts({ items, discounts, orderDiscount, onChange, disabled }) {
  return <div className="wash-service-checkout">
    <DiscountSelect options={discounts} selected={orderDiscount} title="Скидка на весь заказ" disabled={disabled}
      onChange={(value) => onChange(value ? items.map(item => ({ ...item, washDiscount: null })) : items, value)} />
    {!discounts.length && !orderDiscount && !items.some(item => item.washDiscount) &&
      <p className="wash-selection-empty">Скидки можно добавить в настройках автомойки.</p>}
    <ul className="wash-service-checkout-list">
      {items.map((item, index) => <li key={item.id ?? item.serviceId ?? index}>
        <span><strong>{item.name}</strong><small>{money((washLineCents(item) - washDiscountCents(washLineCents(item), item.washDiscount)) / 100)}</small></span>
        <DiscountSelect options={discounts} selected={item.washDiscount} title={'Скидка · ' + item.name} disabled={disabled || Boolean(orderDiscount)}
          onChange={(value) => onChange(items.map(entry => entry === item ? { ...entry, washDiscount: value } : entry), null)} />
      </li>)}
    </ul>
  </div>
}

export function WashBayField({ state, value, disabled, required, onChange, className = 'wash-intake-step-field' }) {
  const bays = state.bays ?? []
  const idle = !value || bays.some(bay => bay.id === value)
  const archived = idle ? null : state.archivedBays?.find(bay => bay.id === value)
  const occupied = washOrdersInWorkByBay(state.orders)
  return <label className={className}>Бокс
    <CrmSelect value={value} disabled={disabled} required={required} onChange={(event) => onChange(event.target.value)}>
      <option value="">{required ? 'Выберите бокс' : 'Назначить позже'}</option>
      {!idle && <option value={value}>{archived ? archived.name + ' · отключён' : 'Бокс недоступен'}</option>}
      {bays.map(bay => <option value={bay.id} key={bay.id}>{bay.name} · {occupied.has(bay.id) ? 'Занят' : 'Свободен'}</option>)}
    </CrmSelect>
  </label>
}
