import { useEffect, useId, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { selectableWashCategories, vehicleCategoryLabel } from '../../shared/wash-catalog.mjs'
import { plateKey } from './data.js'
import { PlateInput } from './OrderInputFields.jsx'
import PhoneInput from './PhoneInput.jsx'
import VehicleModelInput from './VehicleModelInput.jsx'
import './wash-client-editor.css'

export default function WashClientCreate({ clients, categories, client, focusComment = false, onSave, onSelect, onClose }) {
  const heading = useId()
  const plateMessage = useId()
  const dialog = useRef(null)
  const closeButton = useRef(null)
  const plateInput = useRef(null)
  const commentInput = useRef(null)
  const saving = useRef(false)
  const editing = Boolean(client)
  const [initial] = useState(() => Object.fromEntries(
    ['plate', 'name', 'phone', 'vehicle', 'vehicleCategoryId', 'note'].map(field => [field, client?.[field] ?? '']),
  ))
  const [plate, setPlate] = useState(initial.plate)
  const [vehicle, setVehicle] = useState(initial.vehicle)
  const [categoryId, setCategoryId] = useState(initial.vehicleCategoryId)
  const availableCategories = selectableWashCategories(categories)
  const unavailableCategory = categoryId !== '' && !availableCategories.some(category => category.id === categoryId)
  const legacyCategory = editing && categoryId === initial.vehicleCategoryId
  const selectedCategory = unavailableCategory && categories.find(category => category.id === categoryId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const key = plateKey(plate)
  const existing = key && clients.find(row => row.id !== client?.id && plateKey(row.plate) === key)
  const duplicatePlate = editing && Boolean(existing)
  const openExisting = !editing && Boolean(existing)

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    const target = focusComment ? commentInput.current : editing ? closeButton.current : plateInput.current
    target?.focus({ preventScroll: !focusComment })
    return () => element.close()
  }, [editing, focusComment])

  async function submit(event) {
    event.preventDefault()
    if (saving.current || duplicatePlate) return
    if (openExisting) { onSelect(existing.id); return }
    if (unavailableCategory && !legacyCategory) {
      setError('Выбранный подкласс недоступен. Выберите другой или оставьте поле пустым.')
      return
    }
    const form = Object.fromEntries(new FormData(event.currentTarget))
    const fields = editing ? Object.fromEntries(
      Object.entries(form).filter(([field, value]) => value !== initial[field]),
    ) : form
    if (editing && !Object.keys(fields).length) {
      onSelect(client.id)
      return
    }
    saving.current = true
    setBusy(true)
    setError('')
    try {
      const record = await onSave(fields)
      onSelect(record.id)
    } catch (reason) {
      setError(reason?.message || 'Не удалось сохранить клиента.')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="crm-client-dialog wash-client-editor-dialog" aria-labelledby={heading}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}
      onClick={(event) => { if (!busy && event.target === event.currentTarget) onClose() }}>
      <section className="crm-panel crm-client-dialog-content">
        <div className="crm-panel-heading wash-client-editor-heading">
          <button ref={closeButton} type="button" className="btn ghost crm-icon-control" aria-label="Закрыть форму"
            disabled={busy} onClick={onClose}><Icon name="close" size={18} /></button>
          <h2 id={heading}>{editing ? 'Изменить данные клиента' : 'Добавить клиента'}</h2>
        </div>
        <form className="crm-client-editor" onSubmit={submit} onChange={() => { if (error) setError('') }}>
          <fieldset disabled={busy}>
            <label>Госномер<PlateInput ref={plateInput} name="plate" value={plate} required placeholder="А123ВС 77"
              onChange={setPlate} aria-invalid={duplicatePlate || undefined}
              aria-describedby={existing ? plateMessage : undefined} /></label>
            {!openExisting && <>
              <label>Имя клиента<input name="name" autoComplete="name" maxLength={160} defaultValue={initial.name} /></label>
              <label>Телефон<PhoneInput name="phone" maxLength={48} defaultValue={initial.phone} /></label>
              <label>Марка и модель<VehicleModelInput wash name="vehicle" value={vehicle} onChange={setVehicle} maxLength={160} disabled={busy} /></label>
              {(availableCategories.length > 0 || unavailableCategory) && <label>Подкласс автомобиля
                <select name="vehicleCategoryId" value={categoryId} aria-label="Подкласс автомобиля"
                  onChange={(event) => setCategoryId(event.target.value)}>
                  {unavailableCategory && <option value={categoryId} disabled>
                    {selectedCategory ? `${vehicleCategoryLabel(selectedCategory)} · недоступен` : 'Прежний подкласс недоступен'}
                  </option>}
                  <option value="">Не выбран</option>
                  {availableCategories.map((category) => <option key={category.id} value={category.id}>{vehicleCategoryLabel(category)}</option>)}
                </select>
              </label>}
              <label className="crm-client-editor-note">Комментарий
                <textarea ref={commentInput} name="note" rows={3} maxLength={2000} aria-label="Комментарий"
                  defaultValue={initial.note} />
              </label>
            </>}
          </fieldset>
          {duplicatePlate && <p id={plateMessage} className="crm-form-error" role="alert">Этот госномер уже указан в другой карточке клиента.</p>}
          {openExisting && <p id={plateMessage} className="crm-inline-note" role="status">Автомобиль уже в базе{existing.name ? ' · ' + existing.name : ''}.</p>}
          {error && <p className="crm-form-error" role="alert">{error}</p>}
          <div className="crm-client-actions">
            <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>Отмена</button>
            <button type="submit" className="btn solid" disabled={busy || duplicatePlate}>
              {busy ? 'Сохраняем…' : openExisting ? 'Открыть карточку' : editing ? 'Сохранить изменения' : 'Сохранить клиента'}
            </button>
          </div>
        </form>
      </section>
    </dialog>
  )
}
