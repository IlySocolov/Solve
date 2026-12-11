import { useEffect, useRef, useState } from 'react'
import DateField from '../components/DateField.jsx'
import Icon from '../components/Icon.jsx'
import { washBookingHours } from '../../shared/wash-booking.mjs'
import './wash-organization-settings.css'

const detailFields = [
  ['Юридическое наименование', 'legalName'], ['ИНН', 'inn'],
  ['КПП', 'kpp'], ['ОГРН', 'ogrn'], ['Юридический адрес', 'legalAddress'],
  ['Банк', 'bankName'], ['БИК', 'bankBik'], ['Расчётный счёт', 'bankAccount'],
  ['Корреспондентский счёт', 'bankCorrespondentAccount'],
]

function BranchRequisites({ branch }) {
  const requisites = branch?.requisites
  const fields = [['Филиал', branch?.name], ['Адрес филиала', branch?.address],
    ...detailFields.map(([label, key]) => [label, requisites?.[key]])].filter(([, value]) => value)
  return <section className="crm-panel wash-organization-panel" aria-label="Реквизиты">
    <h2>Реквизиты</h2>
    {fields.length > 0 && <dl className="wash-organization-requisites">
      {fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>}
    {!detailFields.some(([, key]) => requisites?.[key]) && <p className="wash-organization-muted">
      Реквизиты филиала пока недоступны.
    </p>}
  </section>
}

function WashHours({ hours, onSave }) {
  const busyRef = useRef(false)
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const version = hours?.version ?? 0
  const opensAt = draft?.opensAt ?? hours?.opensAt ?? ''
  const closesAt = draft?.closesAt ?? hours?.closesAt ?? ''
  const interval = washBookingHours({ opensAt, closesAt })
  const equalTimes = Boolean(opensAt && opensAt === closesAt)
  const outOfDate = Boolean(draft && draft.expectedVersion !== version)

  function change(field, value) {
    setError('')
    setDraft(current => ({ opensAt: hours?.opensAt ?? '', closesAt: hours?.closesAt ?? '',
      expectedVersion: version, ...current, [field]: value }))
  }

  function cancel() {
    setError('')
    setDraft(null)
  }

  async function submit(event) {
    event.preventDefault()
    if (!draft || !interval || outOfDate || busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError('')
    try {
      await onSave(draft)
      setDraft(null)
    } catch (reason) {
      setError(reason?.message || 'Не удалось сохранить рабочие часы.')
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  return <section className="crm-panel wash-organization-panel" aria-label="Часы работы">
    <h2>Часы работы</h2>
    {onSave ? <form className="wash-organization-hours" onSubmit={submit}
      aria-busy={busy} data-wash-update-blocked={Boolean(draft || busy)}>
      <div className="wash-organization-time-fields">
        <div><span>Открытие</span><DateField type="time" aria-label="Время открытия" value={opensAt}
          required disabled={busy} onChange={(value) => change('opensAt', value)} /></div>
        <div><span>Закрытие</span><DateField type="time" aria-label="Время закрытия" value={closesAt}
          required disabled={busy} onChange={(value) => change('closesAt', value)} /></div>
      </div>
      <p className="wash-organization-muted">Ежедневно, по московскому времени.
        {interval?.closes >= 1440 && ' Закрытие на следующий день.'}
        {!hours && ' Пока часы не заданы, запись доступна круглосуточно.'}</p>
      {(error || outOfDate || equalTimes) && <p className="crm-form-error" role="alert">{error || (outOfDate
        ? 'Часы работы уже изменились. Отмените правки и проверьте новые часы.'
        : 'Время открытия и закрытия должно отличаться.')}</p>}
      <div className="crm-form-actions">
        <button type="submit" className="btn solid" disabled={!draft || !interval || outOfDate || busy ||
          (opensAt === hours?.opensAt && closesAt === hours?.closesAt)}>
          {busy ? 'Сохраняем…' : 'Сохранить часы работы'}
        </button>
        {draft && <button type="button" className="btn ghost" onClick={cancel} disabled={busy}>Отмена</button>}
      </div>
    </form> : <p className="wash-organization-muted">{hours
      ? 'Ежедневно ' + hours.opensAt + '–' + hours.closesAt + ' по московскому времени.'
      : 'Часы работы не заданы.'}</p>}
  </section>
}

export default function WashOrganizationSettings({ branch, hours, onSave, onBack }) {
  const heading = useRef(null)
  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [])
  return <div className="wash-organization-settings">
    <button type="button" className="btn ghost wash-settings-back" onClick={onBack}>
      <Icon name="chevLeft" size={17} />К настройкам
    </button>
    <h1 ref={heading} tabIndex={-1}>Реквизиты и рабочие часы</h1>
    <div className="wash-organization-grid">
      <BranchRequisites branch={branch} />
      <WashHours hours={hours} onSave={onSave} />
    </div>
  </div>
}
