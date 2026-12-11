import { useState } from 'react'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmSelect from '../components/CrmSelect.jsx'
import { normalizeServiceDocumentFooterText, serviceDocumentFooterLabels, serviceDocumentFooterLimit } from '../../shared/service-document-footers.mjs'

export default function ServiceDocumentFooterSettings({ texts, onSave }) {
  const [type, setType] = useState('order')
  const [drafts, setDrafts] = useState({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const savedText = texts?.[type] ?? ''
  const text = drafts[type] ?? savedText
  const normalized = normalizeServiceDocumentFooterText(text)
  const changed = normalized !== savedText

  async function save(event) {
    event.preventDefault()
    if (!changed || saving) return
    setSaving(true)
    setError('')
    try {
      await onSave({ documentFooterTexts: { [type]: normalized } })
      setDrafts((previous) => {
        const remaining = { ...previous }
        delete remaining[type]
        return remaining
      })
    } catch (reason) {
      setError(reason.message || 'Не удалось сохранить текст документа.')
    } finally {
      setSaving(false)
    }
  }

  return <section className="crm-panel crm-document-footer-settings" aria-label="Тексты документов">
    <h2>Тексты документов</h2>
    <form className="crm-record-form" onSubmit={save} aria-busy={saving}>
      <label>Документ
        <CrmSelect value={type} onChange={(event) => {
          setType(event.target.value)
          setError('')
        }} disabled={saving}>
          {Object.entries(serviceDocumentFooterLabels).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
        </CrmSelect>
      </label>
      <label>Текст в конце документа
        <textarea value={text} onChange={(event) => {
          const value = event.target.value
          setDrafts((previous) => ({ ...previous, [type]: value }))
          setError('')
        }} rows={5} maxLength={serviceDocumentFooterLimit} disabled={saving}
          placeholder={type === 'order' ? 'Например, условия гарантии' : undefined} />
      </label>
      <button type="submit" className="btn solid" disabled={saving || !changed}>Сохранить текст</button>
    </form>
    <CrmErrorNotice message={error} onDismiss={() => setError('')} />
  </section>
}
