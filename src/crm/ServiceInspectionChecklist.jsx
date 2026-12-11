import { useId } from 'react'
import { inspectionChecklistLimits, inspectionChecklistStatusLabels, orderInspectionChecklistRows } from '../../shared/service-inspection-checklist.mjs'
import './service-inspection-checklist.css'

export default function ServiceInspectionChecklist({ items, checklist, onChange, readOnly = false, disabled = false }) {
  const title = useId()
  const rows = readOnly ? checklist : orderInspectionChecklistRows(items, checklist)
  if (!rows.length) return null

  return <section className="service-inspection-checklist" aria-labelledby={title} data-order-field="inspectionChecklist" tabIndex={-1}>
    <h3 id={title}>Лист осмотра</h3>
    <ul className="service-inspection-checklist-rows">
      {rows.map((item) => <li key={item.id}>
        <div className="service-inspection-checklist-row">
          <strong>{item.label}</strong>
          {readOnly ? <span className="crm-badge" data-check-state={item.status}>{inspectionChecklistStatusLabels[item.status]}</span>
            : <div className="service-inspection-checklist-status" role="group" aria-label={item.label}>
              {Object.entries(inspectionChecklistStatusLabels).map(([status, label]) => <button key={status} type="button" className="btn ghost"
                aria-pressed={item.status === status} data-check-state={status} disabled={disabled}
                onClick={() => onChange(item, item.status === status ? null : { status, note: '' })}>{label}</button>)}
            </div>}
        </div>
        {item.status === 'issue' && (readOnly ? item.note && <p className="service-inspection-checklist-note">{item.note}</p>
          : <label className="service-inspection-checklist-comment">
            <span>Замечание к пункту «{item.label}»</span>
            <textarea rows={2} placeholder="Что обнаружили" value={item.note} maxLength={inspectionChecklistLimits.note}
              disabled={disabled} onChange={(event) => onChange(item, { status: item.status, note: event.target.value })} />
          </label>)}
      </li>)}
    </ul>
  </section>
}
