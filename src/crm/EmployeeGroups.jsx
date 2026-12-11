import { useState } from 'react'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import CrmSelect from '../components/CrmSelect.jsx'
import Hero from '../components/Hero.jsx'
import Icon from '../components/Icon.jsx'
import { useConfirmAction } from '../components/confirmAction.js'
import { money } from './data.js'
import { describeCompensation } from './employeeStaff.js'
import MotivationRulesFields from './MotivationRulesFields.jsx'
import {
  discountBasisLabels, draftLegacyMotivationRule, draftMotivationRule, motivationRuleBases, serializeMotivationRules,
} from './motivationRules.js'

function motivationRuleSummary(rule) {
  const amount = rule.type === 'percent'
    ? `${rule.amount.toLocaleString('ru-RU')}% ${discountBasisLabels[rule.discountBasis ?? 'after']}` : money(rule.amount)
  return `${amount} · ${motivationRuleBases[rule.basis]}`
}

export function MotivationRulesSummary({ rules }) {
  return rules?.length ? <small className="crm-staff-form-help">
    {rules.map((rule, index) => <span key={rule.id}>{index > 0 && <br />}{motivationRuleSummary(rule)}</span>)}
  </small> : null
}

function motivationSummary({ rules, compensation }) {
  if (!rules?.length) return describeCompensation(compensation)
  if (rules.length > 1) return `Правил начисления — ${rules.length}`
  return motivationRuleSummary(rules[0])
}

function GroupEditor({ section, record, onSave, onCancel }) {
  const [name, setName] = useState(record?.name ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const motivation = section.kind === 'motivation'
  const [rules, setRules] = useState(() => {
    if (!motivation || (record?.compensation && !record.rules?.length)) return null
    return record?.rules?.length ? record.rules.map((rule) => draftMotivationRule(rule)) : [draftMotivationRule()]
  })

  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const fields = { kind: section.kind, name: name.trim() }
      if (rules) fields.rules = serializeMotivationRules(rules)
      const saved = await onSave(fields, record?.id)
      setName(saved.name)
      if (saved.rules?.length) setRules(saved.rules.map((rule) => draftMotivationRule(rule)))
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  return <form className="crm-record-form crm-staff-group-form crm-loading-region" onSubmit={submit}>
    <label>Название<input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} disabled={busy} /></label>
    {motivation && (rules ? <MotivationRulesFields rules={rules} setRules={setRules} busy={busy} />
      : <div className="crm-motivation-rules">
        <p className="crm-staff-form-help">{describeCompensation(record.compensation)}</p>
        <button type="button" className="btn ghost" onClick={() => setRules([draftLegacyMotivationRule(record.compensation)])} disabled={busy}>
          Настроить правила
        </button>
      </div>)}
    <div className="crm-form-actions">
      <button type="submit" className="btn solid" disabled={busy}>Сохранить</button>
      <button type="button" className="btn ghost" disabled={busy} onClick={onCancel}>Отмена</button>
    </div>
    <CrmErrorNotice message={error} onDismiss={() => setError('')} />
    {busy && <CrmLoading mode="overlay" label="Сохранение справочника" />}
  </form>
}

function GroupMembers({ members, employees, groups, section, selected, onSaveEmployee }) {
  const [candidateId, setCandidateId] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const canChangeMembership = (item) => section.kind !== 'motivation' || !item.payrollRestricted
  const candidates = employees.filter((item) => !item.dismissed && item[section.property] !== selected.id && canChangeMembership(item))
  const candidate = candidates.find(({ id }) => id === candidateId)
  const groupNames = new Map(groups.map(({ id, name }) => [id, name]))

  async function changeMembership(employeeId, groupId) {
    setError('')
    setBusy(true)
    try {
      await onSaveEmployee('employees', { [section.property]: groupId }, employeeId)
      setCandidateId('')
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  return <div className="crm-staff-members crm-loading-region">
    <h3>Сотрудники ({members.length})</h3>
    {members.length > 0 && <ul>{members.map((item) => <li key={item.id}>
      <span>{item.name}<small>{[item.position, item.dismissed && 'Уволен'].filter(Boolean).join(' · ')}</small></span>
      {canChangeMembership(item) && <button type="button" className="btn ghost" aria-label={`Убрать сотрудника ${item.name} из группы`}
        onClick={() => changeMembership(item.id, null)} disabled={busy}>Убрать</button>}
    </li>)}</ul>}
    {candidates.length > 0 && <div className="crm-staff-member-actions">
      <CrmSelect value={candidate?.id ?? ''} aria-label="Сотрудник для назначения" disabled={busy}
        onChange={(event) => setCandidateId(event.target.value)}>
        <option value="">Выберите сотрудника</option>
        {candidates.map((item) => <option key={item.id} value={item.id}>
          {item.name}{item[section.property] ? ` (${groupNames.get(item[section.property])})` : ''}
        </option>)}
      </CrmSelect>
      <button type="button" className="btn ghost" disabled={busy || !candidate}
        onClick={() => changeMembership(candidate.id, selected.id)}>
        {candidate?.[section.property] ? 'Переназначить' : 'Назначить'}
      </button>
    </div>}
    <CrmErrorNotice message={error} onDismiss={() => setError('')} />
    {busy && <CrmLoading mode="overlay" label="Сохранение назначения" />}
  </div>
}

export default function EmployeeGroups({ section, groups, employees, onSave, onDelete, onSaveEmployee, onEmployees }) {
  const confirm = useConfirmAction()
  const [selectedId, setSelectedId] = useState(null)
  const [revision, setRevision] = useState(0)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const available = groups.filter(({ kind }) => kind === section.kind).sort((a, b) => a.name.localeCompare(b.name, 'ru'))
  const selected = selectedId === '' ? null : available.find(({ id }) => id === selectedId) ?? available[0]
  const members = selected ? employees.filter((item) => item[section.property] === selected.id) : []
  const payrollRestricted = section.kind === 'motivation' && selected?.payrollRestricted

  async function save(fields, id) {
    const result = await onSave('staffGroups', fields, id)
    setSelectedId(result.id)
    return result
  }

  async function remove() {
    if (!selected || payrollRestricted || !onDelete || deleting) return
    const accepted = await confirm({
      title: 'Удалить запись из справочника?',
      message: members.length && section.kind !== 'motivation'
        ? `«${selected.name}». Назначение будет снято с карточек сотрудников.` : selected.name,
      confirmLabel: 'Удалить',
      danger: true,
    })
    if (!accepted) return
    setDeleteError('')
    setDeleting(true)
    try {
      await onDelete(selected.id)
      setSelectedId(null)
    } catch (reason) {
      setDeleteError(reason.message || 'Не удалось удалить запись.')
    } finally {
      setDeleting(false)
    }
  }

  return <>
    <Hero title={section.title} actions={<button type="button" className="btn ghost" onClick={onEmployees}>Карточки сотрудников</button>} />
    <div className="crm-staff-split">
      <section className="crm-panel crm-staff-directory-list" aria-label={section.title}>
        <div className="crm-panel-heading">
          <h2>{section.title}</h2>
          <button type="button" className="btn solid" disabled={deleting} onClick={() => setSelectedId('')}><Icon name="plus" size={17} /> Добавить</button>
        </div>
        <ul className="crm-staff-list">
          {available.map((record) => <li key={record.id}>
            <button type="button" className="crm-staff-list-choice" aria-pressed={selected?.id === record.id} disabled={deleting}
              onClick={() => setSelectedId(record.id)}>
              <strong>{record.name}</strong>
              <small>{motivationSummary(record)}</small>
            </button>
          </li>)}
        </ul>
        {!available.length && <p className="crm-empty">Записей пока нет.</p>}
      </section>
      <section className="crm-panel crm-staff-directory-detail crm-loading-region">
        <div className="crm-panel-heading">
          <h2>{selected?.name ?? section.newName}</h2>
          {selected && !payrollRestricted && onDelete && <button type="button" className="btn ghost crm-employee-remove" disabled={deleting} onClick={remove}>
            <Icon name="trash" size={16} />Удалить
          </button>}
        </div>
        <div inert={deleting || undefined}>
          {payrollRestricted ? <p className="crm-staff-form-help">Оплату меняет владелец компании.</p>
            : <GroupEditor key={(selected?.id ?? 'new') + ':' + revision} section={section} record={selected} onSave={save}
              onCancel={() => { setSelectedId(selected?.id ?? null); setRevision((value) => value + 1) }} />}
          {selected && <GroupMembers key={selected.id} members={members} employees={employees} groups={groups}
            section={section} selected={selected} onSaveEmployee={onSaveEmployee} />}
        </div>
        <CrmErrorNotice message={deleteError} onDismiss={() => setDeleteError('')} />
        {deleting && <CrmLoading mode="overlay" label="Удаление записи" />}
      </section>
    </div>
  </>
}
