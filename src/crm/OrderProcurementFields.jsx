import CrmSelect from '../components/CrmSelect.jsx'
import DateField from '../components/DateField.jsx'
import Icon from '../components/Icon.jsx'
import { SERVICE_PROCUREMENT_STATUS } from './data.js'
import './order-procurement.css'

const choices = {
  '': ['', 'ordered', 'received'],
  ordered: ['ordered', 'received', 'cancelled'],
  received: ['received', 'cancelled'],
  issued: ['issued', 'cancelled'],
  cancelled: ['cancelled', 'ordered', 'received'],
}

function Field({ label, children }) {
  return <div className="crm-order-field"><span>{label}</span>{children}</div>
}

export default function OrderProcurementFields({ item, savedStatus, suppliers, locked, onChange, onIssue, issueHint, busy, detailGroup }) {
  const status = item.procurementStatus || ''
  const immutableSource = ['received', 'issued'].includes(savedStatus) && status !== 'cancelled'
  const allowed = choices[savedStatus ?? ''] ?? choices['']
  const options = status === 'issued' && !allowed.includes(status) ? [...allowed, status] : allowed
  return (
    <details className="crm-order-procurement" name={detailGroup} data-order-item-detail="procurement">
      <summary><Icon name="chevDown" size={15} />
        <span>Закупка у поставщика</span>
        {status && <span className="crm-badge neutral">{SERVICE_PROCUREMENT_STATUS[status]}</span>}
      </summary>
      <div className="crm-order-procurement-fields">
        {(suppliers.length > 0 || item.supplierId) && <Field label="Поставщик из справочника">
          <CrmSelect aria-label="Поставщик из справочника" value={item.supplierId || ''} disabled={locked || immutableSource} onChange={(event) => {
            const supplier = suppliers.find(({ id }) => id === event.target.value)
            onChange({ supplierId: supplier?.id || '', supplier: supplier?.name || '' })
          }}>
            <option value="">Ввести вручную</option>
            {item.supplierId && !suppliers.some(({ id }) => id === item.supplierId) && <option value={item.supplierId}>{item.supplier}</option>}
            {suppliers.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </CrmSelect>
        </Field>}
        {!item.supplierId && <Field label="Название поставщика">
          <input aria-label="Название поставщика" value={item.supplier || ''} maxLength={160}
            onChange={(event) => onChange({ supplier: event.target.value })} disabled={locked || immutableSource} autoComplete="off" />
        </Field>}
        <Field label="Срок поставки">
          <DateField aria-label="Срок поставки" value={item.procurementEta || ''}
            onChange={(value) => onChange({ procurementEta: value })} disabled={locked} />
        </Field>
        <Field label="Статус закупки">
          <CrmSelect aria-label="Статус закупки" value={status}
            onChange={(event) => onChange({ procurementStatus: event.target.value })} disabled={locked}>
            {options.map((value) => (
              <option key={value} value={value}>
                {SERVICE_PROCUREMENT_STATUS[value] ?? 'Без закупки'}
              </option>
            ))}
          </CrmSelect>
        </Field>
      </div>
      {!locked && status === 'received' && onIssue && <div className="crm-order-procurement-action">
        <button type="button" className="btn ghost crm-order-stock-issue" disabled={busy || Boolean(issueHint)}
          onClick={onIssue}>Выдать в работу</button>
        {issueHint && <small className="crm-order-note">{issueHint}</small>}
      </div>}
    </details>
  )
}
