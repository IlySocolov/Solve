import { useState } from 'react'
import ConfirmActionProvider from '../components/ConfirmActionProvider.jsx'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import Icon from '../components/Icon.jsx'
import { useConfirmAction } from '../components/confirmAction.js'
import { isDefaultWorkService, serviceDefaultWorkEntries } from '../../shared/service-default-works.mjs'
import OrderCatalogPicker from './OrderCatalogPicker.jsx'

function DefaultWorksForm({ services = [], groups = [], serviceIds, onSave }) {
  const confirm = useConfirmAction()
  const [edits, setEdits] = useState(null)
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const saved = serviceDefaultWorkEntries(services, serviceIds)
  const selectedIds = edits ?? saved.map(({ id }) => id)
  const selected = serviceDefaultWorkEntries(services, selectedIds)
  const included = new Set(selectedIds)
  const available = services.filter((entry) => isDefaultWorkService(entry) && !included.has(entry.id))
  const changed = selected.length !== saved.length || selected.some(({ id }, index) => id !== saved[index].id)
  const namesByGroup = new Map(groups.map(({ id, name }) => [id, name]))

  function choose(entries) {
    setEdits([...selected.map(({ id }) => id), ...entries.map(({ id }) => id)])
    setCatalogOpen(false)
  }

  async function save(event) {
    event.preventDefault()
    if (saving || !changed || !onSave) return
    if (!await confirm({ title: 'Сохранить работы по умолчанию?', confirmLabel: 'Сохранить' })) return
    setError('')
    setSaving(true)
    try {
      await onSave({ defaultWorkServiceIds: selected.map(({ id }) => id) })
      setEdits(null)
    } catch (reason) {
      setError(reason.message || 'Не удалось сохранить работы по умолчанию.')
    } finally {
      setSaving(false)
    }
  }

  return <section className="crm-panel crm-default-work-settings" aria-label="Работы по умолчанию">
    <div className="crm-panel-heading">
      <h2>Работы по умолчанию</h2>
      {onSave && <button type="button" className="btn ghost" aria-haspopup="dialog"
        disabled={saving || !available.length}
        onClick={() => setCatalogOpen(true)}><Icon name="plus" size={16} />Выбрать из каталога</button>}
    </div>
    <p>Эти работы автоматически подставляются в новые заказ-наряды филиала.</p>
    <form onSubmit={save} aria-busy={saving}>
      {selected.length > 0 && <ol className="crm-default-work-list">
        {selected.map(({ id, name, bodyPartId }) => <li key={id}>
          <div><strong>{name}</strong>{namesByGroup.has(bodyPartId) && <small>{namesByGroup.get(bodyPartId)}</small>}</div>
          {onSave && <button type="button" className="crm-order-icon" disabled={saving} aria-label={`Убрать работу «${name}»`}
            onClick={() => setEdits(selectedIds.filter((entryId) => entryId !== id))}><Icon name="close" size={16} /></button>}
        </li>)}
      </ol>}
      {onSave && <div className="crm-form-actions">
        <button type="submit" className="btn solid" disabled={saving || !changed}>Сохранить работы</button>
        {changed && <button type="button" className="btn ghost" onClick={() => setEdits(null)} disabled={saving}>Отмена</button>}
      </div>}
    </form>
    {catalogOpen && <OrderCatalogPicker services={available} groups={groups} onCloseCatalog={() => setCatalogOpen(false)} onAddMany={choose} />}
    <CrmErrorNotice message={error} onDismiss={() => setError('')} />
  </section>
}

export default function ServiceDefaultWorksSettings(props) {
  return <ConfirmActionProvider><DefaultWorksForm {...props} /></ConfirmActionProvider>
}
