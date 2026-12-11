import { useEffect, useId, useRef, useState } from 'react'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import CrmSelect from '../components/CrmSelect.jsx'

export default function CatalogDuplicateDialog({ kind, record, folders, onDuplicate, onClose }) {
  const isFolder = kind === 'folders'
  const dialog = useRef(null)
  const titleId = useId()
  const [name, setName] = useState(record.name)
  const [destination, setDestination] = useState((isFolder ? record.parentId : record.bodyPartId) ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const destinations = isFolder ? folders.filter(({ path }) => !path.some(({ id }) => id === record.id)) : folders

  useEffect(() => {
    const element = dialog.current
    const opener = document.activeElement
    element.showModal()
    return () => {
      element.close()
      requestAnimationFrame(() => {
        if (document.activeElement === document.body && opener instanceof HTMLElement && opener.isConnected) {
          opener.focus({ preventScroll: true })
        }
      })
    }
  }, [])

  async function submit(event) {
    event.preventDefault()
    const copyName = name.trim()
    if (busy || !copyName) return
    setBusy(true)
    setError('')
    try {
      await onDuplicate({ kind, id: record.id, parentId: destination || null, name: copyName })
      onClose()
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  return <dialog ref={dialog} className="crm-client-dialog crm-catalog-entry-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
    <form className="crm-panel crm-client-dialog-content crm-catalog-entry-form crm-loading-region" onSubmit={submit}>
      <h2 id={titleId}>Дублировать {isFolder ? 'папку' : 'позицию'} «{record.name}»</h2>
      <label>Папка назначения
        <CrmSelect value={destination} disabled={busy} autoFocus
          onChange={(event) => { setDestination(event.target.value); setError('') }}>
          <option value="">Верхний уровень / Без папки</option>
          {destinations.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </CrmSelect>
      </label>
      <label>Название копии
        <input required maxLength={140} value={name} disabled={busy}
          onChange={(event) => { setName(event.target.value); setError('') }} />
      </label>
      <div className="crm-form-actions">
        <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Отмена</button>
        <button type="submit" className="btn solid" disabled={busy || !name.trim()}>Дублировать</button>
      </div>
      <CrmErrorNotice message={error} onDismiss={() => setError('')} />
      {busy && <CrmLoading mode="overlay" label="Создание копии" />}
    </form>
  </dialog>
}
