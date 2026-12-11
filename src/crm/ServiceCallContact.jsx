import { useEffect, useId, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import { formatStoredPhone } from './phone-format.js'

export default function ServiceCallContact({ phone, onSave, onClose }) {
  const dialog = useRef(null)
  const pending = useRef(false)
  const titleId = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  async function submit(event) {
    event.preventDefault()
    if (pending.current) return
    const name = new FormData(event.currentTarget).get('name')?.trim() || ''
    pending.current = true
    setBusy(true)
    setError('')
    try { await onSave({ name, phone }) }
    catch (reason) { setError(reason.message || 'Не удалось добавить клиента.') }
    finally { pending.current = false; setBusy(false) }
  }

  return <dialog ref={dialog} className="crm-client-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
    <section className="crm-panel crm-client-dialog-content">
      <header className="crm-panel-heading">
        <h2 id={titleId}>Добавить клиента</h2>
        <button type="button" className="btn ghost" aria-label="Закрыть добавление клиента" disabled={busy} onClick={onClose}>
          <Icon name="close" size={18} />
        </button>
      </header>
      <form className="crm-record-form" onSubmit={submit}>
        <label>Имя клиента<input name="name" maxLength={160} autoComplete="off" disabled={busy} autoFocus /></label>
        <label>Телефон<input type="tel" value={formatStoredPhone(phone)} readOnly /></label>
        <CrmErrorNotice message={error} onDismiss={() => setError('')} />
        <div className="crm-operation-actions">
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Отмена</button>
          <button type="submit" className="btn solid" disabled={busy}>{busy ? 'Сохраняем…' : 'Добавить клиента'}</button>
        </div>
      </form>
    </section>
  </dialog>
}
