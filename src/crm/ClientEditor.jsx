import { useState } from 'react'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import { PlateInput } from './OrderInputFields.jsx'
import PhoneInput from './PhoneInput.jsx'
import VehicleModelInput from './VehicleModelInput.jsx'
import { formatStoredPhone } from './phone-format.js'

export default function ClientEditor({ client, draft, onSave, onCancel, busy, error, onDismissError, showHeading = true }) {
  const source = client ?? draft
  const contactOnly = client?.contactOnly === true
  const [phone, setPhone] = useState(() => formatStoredPhone(source?.phone))
  const [vehicle, setVehicle] = useState(source?.vehicle ?? '')

  function submit(event) {
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    onSave({ ...fields, phone: phone === '+7' ? '' : phone, ...(contactOnly && { contactOnly }),
      ...(draft?.ownerId && { ownerId: draft.ownerId }) })
  }

  return (
    <>
      {showHeading && <h2 id="crm-client-history-title">{client ? 'Редактировать клиента' : draft?.ownerId ? 'Новый автомобиль клиента' : 'Новый клиент'}</h2>}
      <form className="crm-client-editor" onSubmit={submit}>
        <fieldset disabled={busy}>
          <label>Имя клиента<input name="name" autoComplete="name" maxLength={160} defaultValue={source?.name ?? ''}
            required={!contactOnly && Boolean(draft && !draft.ownerId)} /></label>
          <label>Телефон<PhoneInput value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={48} required={contactOnly} /></label>
          {!contactOnly && <>
            <label>Госномер<PlateInput name="plate" required defaultValue={source?.plate?.toUpperCase() ?? ''} autoFocus={Boolean(draft && !draft.plate)} /></label>
            <label>VIN<input name="vin" autoComplete="off" autoCapitalize="characters" maxLength={17}
              pattern="[A-HJ-NPR-Z0-9]{17}" defaultValue={source?.vin?.toUpperCase() ?? ''}
              onInput={(event) => {
                const input = event.currentTarget
                const value = input.value.toUpperCase().slice(0, 17)
                if (value === input.value) return
                const { selectionStart, selectionEnd } = input
                input.value = value
                input.setSelectionRange(selectionStart, selectionEnd)
              }} /></label>
            <label>Марка и модель<VehicleModelInput name="vehicle" value={vehicle} onChange={setVehicle} disabled={busy} /></label>
            <label>Год выпуска<input name="productionYear" inputMode="numeric" maxLength={4} pattern="[1-9][0-9]{3}" defaultValue={source?.productionYear ?? ''} /></label>
            <label className="crm-client-editor-note">Заметка по машине<textarea name="note" maxLength={2000} rows={3} defaultValue={source?.note ?? ''} /></label>
          </>}
        </fieldset>
        <div className="crm-client-actions">
          <button type="submit" className="btn solid" disabled={busy}>{busy ? 'Сохраняем…' : 'Сохранить'}</button>
          <button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>Отмена</button>
        </div>
        <CrmErrorNotice message={error} onDismiss={onDismissError} />
      </form>
    </>
  )
}
