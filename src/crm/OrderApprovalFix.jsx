import { useState } from 'react'
import CrmSelect from '../components/CrmSelect.jsx'
import './order-approval-fix.css'

const decisions = [
  ['approved', 'Подтвердить'],
  ['declined', 'Отклонить'],
  ['deferred', 'Отложить до следующего визита'],
]

export function OrderApprovalFix({
  items, issueIds, field = 'approval', onChange, onRetry, onClose, busy, message, retryLabel = 'Сохранить',
}) {
  const [choices, setChoices] = useState({})
  const ids = new Set(issueIds)
  const affected = items.filter(({ id }) => ids.has(id)).map((item) => {
    const decision = choices[item.id] || ''
    const missingChoice = field === 'approval' && !decision
    const needsApprover = field === 'approvedBy' || (field === 'approval' && decision === 'approved')
    const missingApprover = needsApprover && !item.approvedBy?.trim()
    const missingReason = field === 'approvalReason' && !item.approvalReason?.trim()
    return { item, decision, missingChoice, needsApprover, missingApprover, missingReason,
      incomplete: missingChoice || missingApprover || missingReason }
  })

  function choose(item, decision) {
    setChoices((previous) => ({ ...previous, [item.id]: decision }))
    onChange(item.id, { approval: decision, confirmApproval: decision === 'approved' && Boolean(item.approvedBy?.trim()) })
  }

  return <section className="crm-order-approval-fix">
    {message && <p className="crm-order-approval-fix-message">{message}</p>}
    <div className="crm-order-approval-fix-items">
      {affected.map(({ item, decision, missingChoice, needsApprover, missingApprover, missingReason, incomplete }, index) => (
        <fieldset key={item.id} className="crm-order-approval-fix-item" data-incomplete={incomplete || undefined}>
          <legend>{item.name || 'Позиция без названия'}{item.partName && <small>{item.partName}</small>}</legend>
          {field === 'approval' && <label className="crm-order-field">
            <span>Решение по позиции</span>
            <CrmSelect value={decision} aria-invalid={missingChoice || undefined} disabled={busy}
              data-dialog-initial-focus={index === 0 || undefined}
              onChange={(event) => choose(item, event.target.value)}>
              <option value="" disabled>Выберите решение</option>
              {decisions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </CrmSelect>
          </label>}
          {needsApprover && <label className="crm-order-field">
            <span>Кто подтвердил</span>
            <input value={item.approvedBy || ''} aria-invalid={missingApprover || undefined} disabled={busy}
              maxLength={160} data-dialog-initial-focus={field === 'approvedBy' && index === 0 || undefined}
              onChange={(event) => {
                const approvedBy = event.target.value
                onChange(item.id, { approvedBy, confirmApproval: Boolean(approvedBy.trim()) })
              }} />
          </label>}
          {field === 'approvalReason' && <label className="crm-order-field">
            <span>Причина допработ</span>
            <input value={item.approvalReason || ''} aria-invalid={missingReason || undefined} disabled={busy}
              maxLength={1500} data-dialog-initial-focus={index === 0 || undefined}
              onChange={(event) => onChange(item.id, { approvalReason: event.target.value })} />
          </label>}
        </fieldset>
      ))}
    </div>
    <div className="crm-order-layer-actions">
      <button type="button" className="btn solid" disabled={busy || !affected.length || affected.some(({ incomplete }) => incomplete)}
        onClick={onRetry}>{retryLabel}</button>
      <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Вернуться к наряду</button>
    </div>
  </section>
}
