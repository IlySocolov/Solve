import { useEffect, useRef, useState } from 'react'
import CrmLoading from '../components/CrmLoading.jsx'
import Icon from '../components/Icon.jsx'
import TenantSelect from '../platform/TenantSelect.jsx'
import MotivationRulesEditor from './MotivationRulesEditor.jsx'
import { requestCrm } from './data.js'
import './branch-staff-motivation.css'

const noScheme = 'Без мотивации'

function StaffMotivation({ employee, schemes, canWrite, onSave }) {
  const [selection, setSelection] = useState(null)
  const [editor, setEditor] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const saving = useRef(false)
  const motivationId = employee.motivationId ?? null
  const draft = selection ?? motivationId ?? ''
  const assigned = schemes.find(({ id }) => id === motivationId)

  async function save(method, fields) {
    if (!canWrite || saving.current) return
    saving.current = true
    setBusy(true)
    setError('')
    try {
      await onSave(method, { employeeId: employee.id, expectedMotivationId: motivationId, ...fields })
      setSelection(null)
      setEditor(null)
    } catch (reason) {
      if (reason.status === 409 || reason.status === 404) {
        setSelection(null)
        setEditor(null)
      }
      if (method === 'POST' && ![409, 404].includes(reason.status)) throw reason
      setError(reason.message || 'Не удалось сохранить мотивацию.')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  function saveIndividual({ name, rules, compensation }) {
    const scheme = editor?.scheme
    return save('POST', { schemeId: scheme?.id ?? null, expectedSchemeRevision: scheme?.revision ?? null,
      name, rules: rules ?? [], ...(compensation !== undefined && { compensation }) })
  }

  return <section className="crm-branch-motivation-detail" aria-label="Мотивация сотрудника">
    <div className="crm-branch-motivation-person">
      <strong>{employee.name}</strong>
      {employee.position && <span className="tc-muted">{employee.position}</span>}
    </div>
    {canWrite && !editor ? <>
      <TenantSelect label="Мотивация" value={draft} disabled={busy} onChange={(value) => { setSelection(value); setError('') }}>
        <option value="">{noScheme}</option>
        {Boolean(motivationId && !assigned) && <option value={motivationId}>Схема недоступна</option>}
        {schemes.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
      </TenantSelect>
      <div className="crm-branch-motivation-actions">
        <button type="button" className="btn solid" disabled={busy || (draft || null) === motivationId}
          onClick={() => save('PATCH', { motivationId: draft || null })}>Сохранить мотивацию</button>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => setEditor({ scheme: null })}>Создать мотивацию</button>
        {assigned && <button type="button" className="btn ghost" disabled={busy} onClick={() => setEditor({ scheme: assigned })}>Изменить правила</button>}
      </div>
    </> : !canWrite && <span className="tc-muted">{assigned?.name ?? (motivationId ? 'Схема недоступна' : noScheme)}</span>}
    {canWrite && editor && <>
      <h3>{editor.scheme ? 'Изменить правила' : 'Создать мотивацию'}</h3>
      {editor.scheme?.assignmentCount > 1 && <p className="tc-muted">Изменения сохранятся в отдельной схеме для этого сотрудника.</p>}
      <MotivationRulesEditor enterprise={employee.enterprise} scheme={editor.scheme} onSave={saveIndividual}
        onCancel={() => { setEditor(null); setError('') }} />
    </>}
    {error && <p className="tc-error" role="alert">{error}</p>}
  </section>
}

export default function BranchStaffMotivation({ endpoint, enterprise, onBack, onChanged, backLabel = 'К сотрудникам' }) {
  const [view, setView] = useState(null)
  const [revision, setRevision] = useState(0)
  const [employeeId, setEmployeeId] = useState('')
  const [message, setMessage] = useState('')
  const record = view?.endpoint === endpoint && view.revision === revision ? view : null
  const data = record?.data
  const employees = data?.employees ?? []
  const employee = employees.find(({ id }) => id === employeeId) ?? employees[0]

  useEffect(() => {
    const controller = new AbortController()
    requestCrm(endpoint, { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setView({ data, endpoint, revision })
    }).catch((error) => {
      if (!controller.signal.aborted) setView({ error, endpoint, revision })
    })
    return () => controller.abort()
  }, [endpoint, revision])

  async function save(method, body) {
    let data
    try {
      data = await requestCrm(endpoint, { method, body })
    } catch (reason) {
      if (reason.status === 404 || reason.status === 409) {
        setMessage(reason.message || 'Мотивация изменилась. Проверьте текущую схему.')
        setRevision((value) => value + 1)
      }
      throw reason
    }
    setView({ data, endpoint, revision })
    setMessage(data.copied ? 'Индивидуальная схема сохранена.' : body.motivationId === null ? 'Мотивация снята.' : 'Мотивация сохранена.')
    onChanged?.()
  }

  return <section className="crm-panel crm-branch-motivation" aria-label="Мотивация сотрудников">
    <header className="crm-panel-heading">
      <h2>Мотивация сотрудников</h2>
      {onBack && <button type="button" className="btn ghost" onClick={onBack}><Icon name="chevLeft" size={16} />{backLabel}</button>}
    </header>
    {message && <p role="status">{message}</p>}
    {!record && <CrmLoading label="Загрузка мотивации" />}
    {record?.error && <div className="crm-branch-motivation-actions">
      <p className="tc-error" role="alert">{record.error.message}</p>
      <button type="button" className="btn ghost" onClick={() => setRevision((value) => value + 1)}>Повторить</button>
    </div>}
    {data && (data.needsOwnCard ? <p className="tc-muted">Попросите владельца компании связать вашу учётную запись с карточкой сотрудника в филиале.</p> : employee ? <>
      <TenantSelect label="Сотрудник" value={employee.id} onChange={(id) => { setEmployeeId(id); setMessage('') }}>
        {employees.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
      </TenantSelect>
      <StaffMotivation key={employee.id} employee={{ ...employee, enterprise }} schemes={data.schemes ?? []}
        canWrite={data.canWrite} onSave={save} />
    </> : <p className="tc-muted">В филиале пока нет сотрудников, чью мотивацию вы можете настроить.</p>)}
  </section>
}
