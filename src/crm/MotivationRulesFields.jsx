import CrmSelect from '../components/CrmSelect.jsx'
import Icon from '../components/Icon.jsx'
import TenantSelect from '../platform/TenantSelect.jsx'
import { confirmedMotivationBases } from '../../shared/staff-motivation-confirmation.mjs'
import { workDayMotivation } from './employeeStaff.js'

import { discountBasisLabels, draftMotivationRule, motivationRuleBases, orderTriggers, washRuleBases } from './motivationRules.js'

function RuleSelect({ workspace, label, value, disabled, onChange, children }) {
  if (workspace) return <TenantSelect label={label} value={value} onChange={onChange} disabled={disabled}>{children}</TenantSelect>
  return <label>{label}
    <CrmSelect value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>{children}</CrmSelect>
  </label>
}

function MotivationRule({ rule, index, removable, busy, canChooseWorkDay, onChange, onRemove, enterprise, workspace }) {
  const monthly = rule.basis === 'month'
  const daily = rule.basis === 'work_day'
  const confirmed = Object.hasOwn(confirmedMotivationBases, rule.basis) && confirmedMotivationBases[rule.basis]
  const fixedMethod = monthly || daily || Boolean(confirmed)
  const percentage = rule.type === 'percent'
  const wash = enterprise === 'wash'
  const bases = Object.entries(wash ? washRuleBases : motivationRuleBases)
  const button = workspace ? 'tc-button' : 'btn ghost'

  function chooseBasis(basis) {
    const fixedTrigger = basis === 'month' ? 'month_end' : basis === 'work_day' ? 'ready'
      : Object.hasOwn(confirmedMotivationBases, basis) ? 'confirmed' : null
    if (fixedTrigger) {
      onChange({ basis, type: 'fixed', trigger: fixedTrigger,
        discountBasis: undefined, ...(percentage && { amount: '' }) })
    } else {
      onChange({ basis, trigger: fixedMethod ? 'delivered' : rule.trigger })
    }
  }

  function chooseMethod(method) {
    const type = method === 'fixed' ? 'fixed' : 'percent'
    onChange({
      type, discountBasis: type === 'percent' ? method : undefined,
      ...(type !== rule.type && { amount: '' }),
    })
  }

  return <section className="crm-motivation-rule" aria-label={`Правило начисления ${index + 1}`}>
    <header className="crm-motivation-rule-heading">
      <h3>Правило {index + 1}</h3>
      {removable && <button type="button" className={button}
        aria-label={`Удалить правило ${index + 1}`} onClick={onRemove} disabled={busy}>Удалить</button>}
    </header>
    <RuleSelect workspace={workspace} label="От чего начислять" value={rule.basis} onChange={chooseBasis} disabled={busy}>
      {bases.filter(([id]) => !workspace || id !== 'work_day' || canChooseWorkDay)
        .map(([id, label]) => <option key={id} value={id} disabled={id === 'work_day' && !canChooseWorkDay}>{label}</option>)}
    </RuleSelect>
    <RuleSelect key={rule.basis} workspace={workspace} label="Когда начислять" value={rule.trigger}
      onChange={(trigger) => onChange({ trigger })} disabled={busy || fixedMethod}>
      {monthly ? <option value="month_end">По окончании месяца</option>
        : daily ? <option value="ready">{workDayMotivation.triggerLabel}</option>
          : confirmed ? <option value="confirmed">После ручного подтверждения</option>
            : Object.entries(orderTriggers).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </RuleSelect>
    <RuleSelect workspace={workspace} label="Способ начисления" value={percentage ? rule.discountBasis : rule.type}
      onChange={chooseMethod} disabled={busy || fixedMethod}>
      <option value="fixed">Фиксированная сумма</option>
      {!fixedMethod && Object.entries(discountBasisLabels).map(([id, label]) => <option key={id} value={id}>Процент {label}</option>)}
    </RuleSelect>
    <label>{percentage ? 'Процент, %' : monthly ? 'Оклад, ₽' : daily ? workDayMotivation.amountLabel
      : confirmed?.amountLabel ?? (wash ? 'Сумма за заказ, ₽' : 'Сумма за наряд, ₽')}
      <input type="number" inputMode="decimal" required min=".01" max={percentage ? '100' : '100000000'} step=".01"
        value={rule.amount} onChange={(event) => onChange({ amount: event.target.value })} disabled={busy} />
    </label>
  </section>
}

export default function MotivationRulesFields({ rules, setRules, busy, enterprise = 'service', workspace = false }) {
  const hasWorkDay = rules.some(({ basis }) => basis === 'work_day')
  return <div className="crm-motivation-rules">
    {rules.map((rule, index) => <MotivationRule key={rule.key} rule={rule} index={index} busy={busy} removable={rules.length > 1}
      enterprise={enterprise} workspace={workspace} canChooseWorkDay={rule.basis === 'work_day' || !hasWorkDay}
      onChange={(changes) => setRules((current) => current.map((item) => item.key === rule.key ? { ...item, ...changes } : item))}
      onRemove={() => setRules((current) => current.filter((item) => item.key !== rule.key))} />)}
    <button type="button" className={workspace ? 'tc-button' : 'btn ghost'} onClick={() => {
      const rule = draftMotivationRule({ type: 'percent', basis: 'work', trigger: 'delivered' }, enterprise)
      setRules((current) => [...current, rule])
    }} disabled={busy || rules.length >= 50}><Icon name="plus" size={16} />Добавить правило</button>
  </div>
}
