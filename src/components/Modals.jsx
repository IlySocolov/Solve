import { useState } from 'react'
import Icon from './Icon'
import { Modal } from './ui'
import { LEAD_SOURCES, STAGES, TEAM } from '../data/seed'
import { useApp } from '../lib/store'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const toNumber = (s) => Number(String(s).replace(/[^0-9.]/g, ''))

function Field({ label, error, children }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {error ? <small className="err">{error}</small> : null}
    </label>
  )
}

function OwnerSelect({ value, onChange }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {TEAM.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name}
        </option>
      ))}
    </select>
  )
}

/* ---------------- New lead ---------------- */
function LeadForm({ onClose }) {
  const { addLead } = useApp()
  const [f, setF] = useState({ name: '', company: '', email: '', source: 'Website', value: '', owner: 'u2' })
  const [tried, setTried] = useState(false)
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target ? e.target.value : e }))
  const errors = {
    name: f.name.trim().length < 2 ? 'Enter the lead’s full name' : null,
    company: f.company.trim() ? null : 'Which company are they from?',
    email: EMAIL.test(f.email.trim()) ? null : 'Enter a valid email address',
  }
  const ok = !errors.name && !errors.company && !errors.email

  const submit = (e) => {
    e.preventDefault()
    setTried(true)
    if (!ok) return
    addLead({ ...f, name: f.name.trim(), company: f.company.trim(), email: f.email.trim(), value: toNumber(f.value) || 0 })
    onClose()
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <div className="field-row">
        <Field label="Full name" error={tried && errors.name}>
          <input value={f.name} onChange={set('name')} placeholder="Olivia Martin" autoComplete="off" />
        </Field>
        <Field label="Company" error={tried && errors.company}>
          <input value={f.company} onChange={set('company')} placeholder="Kinetic Labs" autoComplete="off" />
        </Field>
      </div>
      <Field label="Work email" error={tried && errors.email}>
        <input type="email" value={f.email} onChange={set('email')} placeholder="olivia@kineticlabs.io" autoComplete="off" />
      </Field>
      <div className="field-row">
        <Field label="Source">
          <select value={f.source} onChange={set('source')}>
            {LEAD_SOURCES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </Field>
        <Field label="Estimated value">
          <input inputMode="decimal" value={f.value} onChange={set('value')} placeholder="$24,000" />
        </Field>
      </div>
      <Field label="Owner">
        <OwnerSelect value={f.owner} onChange={set('owner')} />
      </Field>
      <div className="modal-actions">
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="btn solid">
          <Icon name="userPlus" size={18} />
          Create lead
        </button>
      </div>
    </form>
  )
}

export function NewLeadModal({ open, onClose }) {
  return (
    <Modal open={open} onClose={onClose} title="New lead" sub="Add a prospect to your inbox. It is scored and routed to the owner.">
      {open ? <LeadForm onClose={onClose} /> : null}
    </Modal>
  )
}

/* ---------------- New deal ---------------- */
function DealForm({ onClose, preset }) {
  const { addDeal } = useApp()
  const [f, setF] = useState({ title: '', company: preset?.company ?? '', value: preset?.value ? String(preset.value) : '', stage: 'Qualified', owner: preset?.owner ?? 'u1', close: '' })
  const [tried, setTried] = useState(false)
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target ? e.target.value : e }))
  const value = toNumber(f.value)
  const errors = {
    title: f.title.trim().length < 3 ? 'Give the deal a short name' : null,
    company: f.company.trim() ? null : 'Which company is buying?',
    value: value > 0 ? null : 'Enter the deal amount',
  }
  const ok = !errors.title && !errors.company && !errors.value

  const submit = (e) => {
    e.preventDefault()
    setTried(true)
    if (!ok) return
    const close = f.close ? new Date(`${f.close}T00:00`).toLocaleDateString('en-US', { month: 'short', day: '2-digit' }) : 'TBD'
    addDeal({ title: f.title.trim(), company: f.company.trim(), value, stage: f.stage, owner: f.owner, close })
    onClose()
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <Field label="Deal name" error={tried && errors.title}>
        <input value={f.title} onChange={set('title')} placeholder="Enterprise license renewal" autoComplete="off" />
      </Field>
      <div className="field-row">
        <Field label="Company" error={tried && errors.company}>
          <input value={f.company} onChange={set('company')} placeholder="Brightwave" autoComplete="off" />
        </Field>
        <Field label="Amount" error={tried && errors.value}>
          <input inputMode="decimal" value={f.value} onChange={set('value')} placeholder="$48,000" />
        </Field>
      </div>
      <div className="field-row">
        <Field label="Stage">
          <select value={f.stage} onChange={set('stage')}>
            {STAGES.filter((s) => s.id !== 'Lost').map((s) => (
              <option key={s.id}>{s.id}</option>
            ))}
          </select>
        </Field>
        <Field label="Expected close">
          <input type="date" value={f.close} onChange={set('close')} min="2026-11-20" />
        </Field>
      </div>
      <Field label="Owner">
        <OwnerSelect value={f.owner} onChange={set('owner')} />
      </Field>
      <div className="modal-actions">
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="btn solid">
          <Icon name="briefcase" size={18} />
          Add deal
        </button>
      </div>
    </form>
  )
}

export function NewDealModal({ open, onClose, preset }) {
  return (
    <Modal open={open} onClose={onClose} title="Add deal" sub="Track a new opportunity through your pipeline.">
      {open ? <DealForm onClose={onClose} preset={preset} /> : null}
    </Modal>
  )
}
