import { useRef, useState } from 'react'
import TenantSelect from '../platform/TenantSelect.jsx'
import { compensationLabels } from './employeeStaff.js'
import MotivationRulesFields from './MotivationRulesFields.jsx'
import { draftLegacyMotivationRule, draftMotivationRule, serializeMotivationRules } from './motivationRules.js'
import './workspace-motivation-editor.css'

export default function MotivationRulesEditor({ enterprise, scheme, onSave, onCancel, submitLabel = 'Сохранить и назначить' }) {
  const [name, setName] = useState(scheme?.name ?? '')
  const [compensation, setCompensation] = useState(scheme?.compensation ?? null)
  const [rules, setRules] = useState(() => {
    if (scheme?.rules?.length) return scheme.rules.map((rule) => draftMotivationRule(rule, enterprise))
    return scheme?.compensation ? null : [draftMotivationRule(undefined, enterprise)]
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const saving = useRef(false)

  async function submit(event) {
    event.preventDefault()
    event.stopPropagation()
    if (saving.current) return
    const savedName = name.trim()
    if (!savedName) {
      setError('Введите название мотивации.')
      return
    }
    saving.current = true
    setBusy(true)
    setError('')
    try {
      const terms = rules ? { rules: serializeMotivationRules(rules) }
        : { compensation: { type: compensation.type, amount: Number(compensation.amount) } }
      await onSave({ name: savedName, ...terms })
    } catch (reason) {
      setError(reason.message || 'Не удалось сохранить мотивацию.')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return <form className="tc-motivation-editor" aria-busy={busy} onSubmit={submit}>
    <fieldset disabled={busy}>
      <label>Название мотивации
        <input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      {rules ? <MotivationRulesFields rules={rules} setRules={setRules} busy={busy} enterprise={enterprise} workspace /> :
        <div className="tc-motivation-legacy">
          <TenantSelect label="Способ начисления" value={compensation.type}
            onChange={(type) => setCompensation({ type, amount: '' })}>
            {Object.entries(compensationLabels).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
          </TenantSelect>
          <label>{compensation.type === 'percent' ? 'Процент, %' : 'Сумма, ₽'}
            <input type="number" inputMode="decimal" required min="0" max={compensation.type === 'percent' ? '100' : '100000000'} step=".01"
              value={compensation.amount} onChange={(event) => setCompensation({ ...compensation, amount: event.target.value })} />
          </label>
          <button type="button" className="tc-button" onClick={() => setRules([draftLegacyMotivationRule(compensation, enterprise)])}>
            Настроить правила
          </button>
        </div>}
    </fieldset>
    {error && <p className="tc-error" role="alert">{error}</p>}
    <footer>
      <button className="tc-button" type="button" onClick={onCancel} disabled={busy}>Отмена</button>
      <button className="tc-button primary" type="submit" disabled={busy}>{busy ? 'Сохраняем…' : submitLabel}</button>
    </footer>
  </form>
}
