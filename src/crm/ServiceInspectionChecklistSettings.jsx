import { useState } from 'react'
import ConfirmActionProvider from '../components/ConfirmActionProvider.jsx'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import { useConfirmAction } from '../components/confirmAction.js'
import Icon from '../components/Icon.jsx'
import { defaultServiceInspectionChecklistItems, inspectionChecklistLimits, readServiceInspectionChecklistItems } from '../../shared/service-inspection-checklist.mjs'
import { intakeId } from './detailingIntakeId.js'
import './service-inspection-checklist.css'

function ChecklistSettings({ items = defaultServiceInspectionChecklistItems, onSave }) {
  const confirm = useConfirmAction()
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const rows = draft ?? items
  const changed = Boolean(draft && JSON.stringify(draft) !== JSON.stringify(items))

  function edit(next) {
    setDraft(next)
    setError('')
  }

  async function submit(event) {
    event.preventDefault()
    if (!changed || busy) return
    const inspectionChecklistItems = readServiceInspectionChecklistItems(rows)
    if (!inspectionChecklistItems) {
      setError('Проверьте названия пунктов осмотра. Названия должны быть уникальными.')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (!await confirm({ title: 'Сохранить лист осмотра?', confirmLabel: 'Сохранить' })) return
      await onSave({ inspectionChecklistItems })
      setDraft(null)
    } catch (reason) { setError(reason.message) }
    finally { setBusy(false) }
  }

  return <section className="crm-panel service-inspection-checklist-settings" aria-label="Настройки листа осмотра">
    <h2>Лист осмотра</h2>
    <CrmErrorNotice message={error} onDismiss={() => setError('')} />
    <form onSubmit={submit}>
      <ol className="service-inspection-checklist-rows">
        {rows.map(({ id, label }, index) => <li key={id} className="service-inspection-checklist-setting">
          <input aria-label={`Пункт осмотра ${index + 1}`} placeholder="Название пункта" value={label} required
            maxLength={inspectionChecklistLimits.label} disabled={busy} onChange={(event) => {
              const label = event.target.value
              edit(rows.map((item) => item.id === id ? { id, label } : item))
            }} />
          <button type="button" className="icon-btn" disabled={busy} aria-label={`Удалить пункт ${label || index + 1}`}
            onClick={() => edit(rows.filter((item) => item.id !== id))}><Icon name="trash" size={17} /></button>
        </li>)}
      </ol>
      <div className="service-inspection-checklist-status">
        <button type="button" className="btn ghost" disabled={busy || rows.length >= inspectionChecklistLimits.items}
          onClick={() => edit([...rows, { id: intakeId(), label: '' }])}><Icon name="plus" size={17} />Добавить пункт</button>
        <button type="submit" className="btn solid" disabled={busy || !changed}>Сохранить</button>
      </div>
    </form>
  </section>
}

export default function ServiceInspectionChecklistSettings(props) {
  return <ConfirmActionProvider><ChecklistSettings {...props} /></ConfirmActionProvider>
}
