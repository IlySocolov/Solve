import { useEffect, useId, useRef, useState } from 'react'
import ConfirmActionProvider from '../components/ConfirmActionProvider.jsx'
import CrmSelect from '../components/CrmSelect.jsx'
import DateField from '../components/DateField.jsx'
import Icon from '../components/Icon.jsx'
import { useConfirmAction } from '../components/confirmAction.js'
import BranchMotivationViews from './BranchMotivationViews.jsx'
import { StaffAccess, StaffAppShare } from './StaffAppControls.jsx'
import { StaffAccrualForm } from './EmployeePayouts.jsx'
import PayrollSettlement from './PayrollSettlement.jsx'
import { api, crmApiPath, moscowDate, money, shortDate } from './data.js'
import { payoutAccruals, workDayMotivation } from './employeeStaff.js'
import PhoneInput from './PhoneInput.jsx'
import { washPhoneMatcher } from './orderPhone.js'
import { employeePositionChoices } from '../../shared/employee-positions.mjs'
import { confirmedMotivationBases, confirmedMotivationRules } from '../../shared/staff-motivation-confirmation.mjs'
import './wash-employees.css'

const weekdays = [
  ['Пн', 'Понедельник'], ['Вт', 'Вторник'], ['Ср', 'Среда'], ['Чт', 'Четверг'],
  ['Пт', 'Пятница'], ['Сб', 'Суббота'], ['Вс', 'Воскресенье'],
]
const basisLabels = {
  work: 'Свои выполненные услуги',
  order: 'Сумма заказа',
  month: 'Оклад за месяц',
  work_day: workDayMotivation.basisLabel,
  parts_revenue: 'Выручка за товары',
  parts_margin: 'Прибыль с товаров',
  ...Object.fromEntries(Object.entries(confirmedMotivationBases).map(([id, { label }]) => [id, label])),
}
const triggerLabels = {
  ready: 'Заказ готов',
  paid: 'Заказ полностью оплачен',
  delivered: 'Заказ закрыт',
  month_end: 'В конце месяца',
  confirmed: 'После подтверждения',
}
const discountBasisLabels = {
  before: 'Процент до вычета скидки',
  after: 'Процент после вычета скидки',
}
const tabLabels = { directory: 'Карточки', earnings: 'Заработок', history: 'История работ', motivation: 'Мотивация' }
const filesAllowed = '.pdf,.jpg,.jpeg,.png,.docx'
const maxFileSize = 10 * 1024 * 1024
const docSize = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })
const accrualQuantity = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
const completedStatuses = ['ready', 'delivered', 'closed']

const cents = amount => Math.round(Number(amount || 0) * 100)
const inPeriod = (day, { from, to }) => Boolean(day && day >= from && day <= to)
const normalizeName = value => String(value ?? '').toLocaleLowerCase('ru-RU').replace(/ё/g, 'е')
const isDismissed = employee => Boolean(employee?.dismissed || employee?.dismissedAt)

function fileLabel(file) {
  const size = file.size >= 1024 * 1024
    ? docSize.format(file.size / (1024 * 1024)) + '\u00a0МБ'
    : docSize.format(file.size / 1024) + '\u00a0КБ'
  return [size, file.createdAt && shortDate(file.createdAt)].filter(Boolean).join(' · ')
}

function readFileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1])
    reader.onerror = () => reject(new Error('Не удалось прочитать файл.'))
    reader.readAsDataURL(file)
  })
}

function EmployeeDocuments({ employeeId, canManage }) {
  const endpoint = '/employees/' + encodeURIComponent(employeeId) + '/documents'
  const [documents, setDocuments] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [pending, setPending] = useState(false)
  const [confirmId, setConfirmId] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    api(endpoint + '?enterprise=wash', { signal: controller.signal }).then((records) => {
      if (!controller.signal.aborted) setDocuments(records)
    }).catch((reason) => {
      if (!controller.signal.aborted) setLoadError(reason.message || 'Не удалось открыть список документов.')
    })
    return () => controller.abort()
  }, [endpoint, revision])

  function downloadPath(id) {
    return endpoint + '/' + encodeURIComponent(id) + '?enterprise=wash'
  }

  async function upload(event) {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (!file || pending || !canManage) return
    if (!/\.(pdf|jpe?g|png|docx)$/i.test(file.name)) {
      setError('Выберите PDF, JPEG, PNG или DOCX.')
      return
    }
    if (!file.size || file.size > maxFileSize) {
      setError('Размер файла должен быть больше нуля и не превышать 10 МБ.')
      return
    }
    setPending(true)
    setError('')
    try {
      const base64 = await readFileBase64(file)
      const document = await api(endpoint + '?enterprise=wash', { method: 'POST', body: { name: file.name, base64 } })
      setDocuments(previous => [document, ...previous])
    } catch (reason) {
      setError(reason.message || 'Не удалось прикрепить документ.')
    } finally {
      setPending(false)
    }
  }

  async function remove(id) {
    if (pending || !canManage) return
    setPending(true)
    setError('')
    try {
      await api(downloadPath(id), { method: 'DELETE' })
      setDocuments(previous => previous.filter(document => document.id !== id))
      setConfirmId(null)
    } catch (reason) {
      setError(reason.message || 'Не удалось убрать документ.')
    } finally {
      setPending(false)
    }
  }

  return <section className="wash-employee-documents" aria-label="Документы сотрудника" aria-busy={pending}
    data-wash-update-blocked={Boolean(confirmId || pending)}>
    <header className="wash-employee-panel-heading">
      <h3>Документы</h3>
      {canManage && <label className="btn ghost wash-employee-upload">
        <Icon name="plus" size={16} />Прикрепить файл
        <input type="file" aria-label="Прикрепить файл" accept={filesAllowed} disabled={pending || documents === null} onChange={upload} />
      </label>}
    </header>
    {canManage && <p className="wash-employee-muted">PDF, JPEG, PNG или DOCX · до 10 МБ</p>}
    {error && <p className="wash-employee-error" role="alert">{error}</p>}
    {documents === null && (loadError ? <>
      <p className="wash-employee-error" role="alert">{loadError}</p>
      <button type="button" className="btn ghost" onClick={() => {
        setLoadError('')
        setRevision(value => value + 1)
      }}>Повторить</button>
    </> : <p className="wash-employee-muted" role="status">Загружаем документы…</p>)}
    {documents?.length === 0 && <p className="wash-employee-muted">Документов пока нет.</p>}
    {documents?.length > 0 && <ul className="wash-employee-items">
      {documents.map(document => <li key={document.id} className="wash-employee-attachment">
        <span><strong>{document.name}</strong><small>{fileLabel(document)}</small></span>
        <div className="wash-employee-actions">
          <a className="btn ghost" href={crmApiPath(downloadPath(document.id))} download={document.name}>
            <Icon name="download" size={16} />Скачать
          </a>
          {canManage && (confirmId === document.id ? <>
            <button type="button" className="btn ghost" onClick={() => remove(document.id)} disabled={pending}>Удалить файл</button>
            <button type="button" className="btn ghost" onClick={() => setConfirmId(null)} disabled={pending}>Отмена</button>
          </> : <button type="button" className="btn ghost" onClick={() => setConfirmId(document.id)} disabled={pending}
            aria-label={'Удалить документ ' + document.name}><Icon name="trash" size={16} />Удалить</button>)}
        </div>
      </li>)}
    </ul>}
  </section>
}

function StaffCard({ employee, motivations, canViewFinancials, onSave, onCancel }) {
  const payrollRestricted = employee?.payrollRestricted
  const positions = employeePositionChoices(employee?.position, 'wash')
  const [name, setName] = useState(employee?.name ?? '')
  const [phone, setPhone] = useState(employee?.phone ?? '')
  const [position, setPosition] = useState(employee ? employee.position ?? '' : positions[0])
  const [motivationId, setMotivationId] = useState(employee?.motivationId ?? '')
  const [dismissedAt, setDismissedAt] = useState(() => isDismissed(employee) ? employee.dismissedAt || moscowDate() : '')
  const [workdays, setWorkdays] = useState(employee?.workdays ?? [])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  const today = moscowDate()
  const originalWorkdays = employee?.workdays ?? []
  const confirmedRules = canViewFinancials && !payrollRestricted ? confirmedMotivationRules({ ...employee, motivationId }, motivations) : []
  const dailyRules = canViewFinancials && !payrollRestricted ? motivations.find(({ id }) => id === motivationId)?.rules
    ?.filter(({ basis }) => basis === 'work_day') ?? [] : []
  const payrollChanged = !payrollRestricted && (position !== (employee?.position ?? '') || motivationId !== (employee?.motivationId ?? '') ||
    dismissedAt !== (isDismissed(employee) ? employee.dismissedAt || today : ''))
  const dirty = Boolean(onSave && (!employee || name !== (employee.name ?? '') || phone !== (employee.phone ?? '') ||
    payrollChanged ||
    workdays.length !== originalWorkdays.length || workdays.some(day => !originalWorkdays.includes(day))))

  async function submit(event) {
    event.preventDefault()
    if (!onSave || saving.current) return
    if (!name.trim()) { setError('Введите ФИО сотрудника.'); return }
    saving.current = true
    setBusy(true)
    setError('')
    try {
      await onSave({ name: name.trim(), phone: phone.trim(), workdays: [...workdays].sort(),
        ...(!payrollRestricted && { position: position.trim(), motivationId: motivationId || null, dismissedAt: dismissedAt || null }),
      }, employee?.id)
    } catch (reason) {
      setError(reason.message || 'Не удалось сохранить сотрудника.')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return <form className="wash-employee-form" onSubmit={submit} aria-busy={busy} data-wash-update-blocked={dirty || busy}>
    <fieldset className="wash-employee-fields" disabled={busy || !onSave}>
      <label>ФИО сотрудника<input required maxLength={140} autoComplete="name" value={name} onChange={event => setName(event.target.value)} /></label>
      <label>Телефон<PhoneInput maxLength={48} value={phone} onChange={event => setPhone(event.target.value)} /></label>
      <label>Должность
        <CrmSelect value={payrollRestricted ? employee.position ?? '' : position} disabled={payrollRestricted} onChange={event => setPosition(event.target.value)}>
          {employee && !employee.position && <option value="">Не указана</option>}
          {positions.map(role => <option key={role} value={role}>{role}</option>)}
        </CrmSelect>
      </label>
      <label>Статус<CrmSelect aria-label="Статус" value={(payrollRestricted ? isDismissed(employee) : dismissedAt) ? 'dismissed' : 'active'}
        disabled={payrollRestricted}
        onChange={event => setDismissedAt(event.target.value === 'dismissed' ? today : '')}>
        <option value="active">Работает</option><option value="dismissed">Уволен</option>
      </CrmSelect></label>
      {!payrollRestricted && dismissedAt && <div className="wash-employee-control"><span>Дата увольнения</span>
        <DateField type="date" aria-label="Дата увольнения" value={dismissedAt} onChange={setDismissedAt} max={today} required />
      </div>}
      {!payrollRestricted && <label>Мотивация<CrmSelect aria-label="Мотивация" value={motivationId} onChange={event => setMotivationId(event.target.value)}>
        <option value="">Не назначена</option>
        {motivations.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </CrmSelect></label>}
    </fieldset>
    {payrollRestricted && <p className="wash-employee-muted">{employee.workspaceManaged
      ? 'График и оплату управляющего ведут в рабочем пространстве, в «Команде».'
      : 'Оплату меняет владелец компании.'}</p>}
    {(dailyRules.length > 0 || confirmedRules.length > 0) && <div className="wash-employee-control" aria-label="Ставки по мотивации">
      {dailyRules.map(rule => <small key={rule.id}>{workDayMotivation.basisLabel} · {money(rule.amount)} · {workDayMotivation.triggerLabel}</small>)}
      {confirmedRules.map(rule => <small key={rule.id}>{basisLabels[rule.basis]} · {money(rule.amount)} · {triggerLabels.confirmed}</small>)}
    </div>}
    <fieldset className="wash-employee-week" disabled={busy || !onSave || employee?.workspaceManaged}>
      <legend>Рабочие дни</legend>
      <div>
        {weekdays.map(([dayLabel, label], index) => {
          const day = index + 1
          return <label key={day}>
            <input type="checkbox" aria-label={label} checked={workdays.includes(day)}
              onChange={event => setWorkdays(event.target.checked ? [...workdays, day] : workdays.filter(item => item !== day))} />
            <span>{dayLabel}</span>
          </label>
        })}
      </div>
    </fieldset>
    {error && <p className="wash-employee-error" role="alert">{error}</p>}
    {onSave && <div className="wash-employee-actions">
      <button type="submit" className="btn solid" disabled={busy}>{busy ? 'Сохраняем…' : 'Сохранить сотрудника'}</button>
      {onCancel && <button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>Отмена</button>}
    </div>}
  </form>
}

function EmployeeDirectory({ employees, motivations, todayTotals, canViewFinancials, targetId, onSave, onSettlePayroll, payrollBalances, staffAppBranchId, onStaffAccessSaved }) {
  const [selectedId, setSelectedId] = useState(targetId ?? null)
  const [creating, setCreating] = useState(false)
  const [revision, setRevision] = useState(0)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState(() => isDismissed(employees.find(employee => employee.id === targetId)) ? 'all' : 'active')
  const search = normalizeName(query).trim()
  const matchesPhone = washPhoneMatcher(query)
  const matches = employees.filter(employee => {
    if (status !== 'all' && isDismissed(employee) !== (status === 'dismissed')) return false
    return !search || [employee.name, employee.phone, employee.position].some(field => normalizeName(field).includes(search))
      || matchesPhone(employee.phone)
  })
  const employee = creating ? null : matches.find(item => item.id === selectedId) ?? matches[0]
  const canManage = Boolean(onSave)

  async function save(fields, id) {
    const result = await onSave(fields, id)
    setSelectedId(result.id)
    if (status !== 'all') setStatus(isDismissed(result) ? 'dismissed' : 'active')
    setQuery('')
    setCreating(false)
    setRevision(value => value + 1)
  }

  return <div className="wash-employee-directory">
    <section className="crm-panel wash-employee-panel" aria-label="Список сотрудников">
      <header className="wash-employee-panel-heading"><h2>Сотрудники</h2>
        {canManage && <button type="button" className="btn solid" onClick={() => setCreating(true)} disabled={creating}>
          <Icon name="plus" size={16} />Добавить сотрудника
        </button>}
      </header>
      <div className="wash-employee-roster-filters">
        <input type="search" aria-label="Поиск сотрудника" placeholder="ФИО или телефон" value={query} onChange={event => setQuery(event.target.value)} />
        <CrmSelect aria-label="Статус сотрудников" value={status} onChange={event => setStatus(event.target.value)}>
          <option value="active">Работают</option><option value="dismissed">Уволенные</option><option value="all">Все сотрудники</option>
        </CrmSelect>
      </div>
      {matches.length ? <ul className="wash-employee-items">
        {matches.map(item => <li key={item.id}>
          <button type="button" className="wash-employee-person" aria-pressed={employee?.id === item.id}
            onClick={() => { setSelectedId(item.id); setCreating(false) }}>
            <span><strong>{item.name}</strong><small className="wash-employee-person-meta">
              {item.position && <span>{item.position}</span>}
              {item.phone && <span className="wash-employee-unbroken">{item.phone}</span>}
              {isDismissed(item) && <span>Уволен</span>}
            </small></span>
            {canViewFinancials && <span className="wash-employee-person-pay">
              <strong>{money((todayTotals.get(item.id) ?? 0) / 100)}</strong><small>За сегодня</small>
            </span>}
          </button>
        </li>)}
      </ul> : <p className="wash-employee-muted">{employees.length ? 'Сотрудников с такими параметрами нет.' : 'Сотрудников пока нет.'}</p>}
    </section>
    {(employee || creating) && <section className="crm-panel wash-employee-panel" aria-label="Карточка сотрудника">
      <header className="wash-employee-panel-heading">
        <h2>{employee?.name ?? 'Новый сотрудник'}</h2>
        {employee && <span className={'crm-badge ' + (isDismissed(employee) ? 'neutral' : 'green')}>{isDismissed(employee) ? 'Уволен' : 'Работает'}</span>}
      </header>
      <StaffCard key={(employee?.id ?? 'new') + ':' + revision} employee={employee} motivations={motivations} canViewFinancials={canViewFinancials}
        onSave={canManage ? save : undefined} onCancel={creating ? () => setCreating(false) : undefined} />
      <PayrollSettlement employee={employee} balance={payrollBalances.get(employee?.id)} onSettle={onSettlePayroll} />
      {employee && staffAppBranchId && canManage &&
        <StaffAccess key={employee.id + ':access:' + revision} employee={employee} onSaved={onStaffAccessSaved} />}
      {employee && canManage && <EmployeeDocuments key={employee.id} employeeId={employee.id} canManage />}
    </section>}
  </div>
}

function draftRule(rule = { type: 'percent', basis: 'work', trigger: 'delivered', amount: '' }) {
  return {
    ...rule,
    discountBasis: rule.discountBasis ?? (rule.id && rule.type === 'percent' ? 'before' : ''),
    key: rule.id ?? crypto.randomUUID(),
  }
}

function RuleEditor({ rule, index, removable, canChooseWorkDay, onChange, onRemove }) {
  const daily = rule.basis === 'work_day'
  const confirmed = Object.hasOwn(confirmedMotivationBases, rule.basis) ? confirmedMotivationBases[rule.basis] : null
  const fixedTrigger = rule.basis === 'month' ? 'month_end' : daily ? 'ready' : confirmed ? 'confirmed' : null
  const isPercent = rule.type === 'percent'

  function changeMethod(method) {
    const type = method === 'fixed' ? 'fixed' : 'percent'
    onChange({
      type,
      discountBasis: type === 'percent' ? method : '',
      ...(type !== rule.type && { amount: '' }),
    })
  }

  function changeBasis(basis) {
    const fixed = basis === 'month' ? 'month_end' : basis === 'work_day' ? 'ready'
      : Object.hasOwn(confirmedMotivationBases, basis) ? 'confirmed' : null
    if (fixed) {
      onChange({ basis, type: 'fixed', discountBasis: '', trigger: fixed,
        ...(isPercent && { amount: '' }) })
    } else onChange({ basis, trigger: fixedTrigger ? 'delivered' : rule.trigger })
  }

  return <section className="wash-employee-rule" aria-label={'Правило начисления ' + (index + 1)}>
    <div className="wash-employee-panel-heading"><h3>Правило {index + 1}</h3>
      {removable && <button type="button" className="btn ghost" aria-label={'Убрать правило ' + (index + 1)} onClick={onRemove}>Убрать</button>}
    </div>
    <div className="wash-employee-fields">
      <label>Основание<CrmSelect aria-label="Основание" value={rule.basis} onChange={event => changeBasis(event.target.value)}>
        {Object.entries(basisLabels).map(([id, title]) => <option key={id} value={id} disabled={id === 'work_day' && !canChooseWorkDay}>{title}</option>)}
      </CrmSelect></label>
      <label>Когда начислять<CrmSelect key={rule.basis} aria-label="Когда начислять" value={rule.trigger} disabled={Boolean(fixedTrigger)}
        onChange={event => onChange({ trigger: event.target.value })}>
        {fixedTrigger ? <option value={fixedTrigger}>{daily ? workDayMotivation.triggerLabel : triggerLabels[fixedTrigger]}</option> :
          Object.entries(triggerLabels).filter(([id]) => id !== 'month_end' && id !== 'confirmed')
            .map(([id, title]) => <option key={id} value={id}>{title}</option>)}
      </CrmSelect></label>
      <label>Способ начисления<CrmSelect aria-label="Способ начисления" value={isPercent ? rule.discountBasis : rule.type}
        required disabled={Boolean(fixedTrigger)} onChange={event => changeMethod(event.target.value)}>
        <option value="" disabled>Выберите способ</option>
        <option value="fixed">Фиксированная сумма</option>
        {Object.entries(discountBasisLabels).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
      </CrmSelect></label>
      <label>{daily ? workDayMotivation.amountLabel : confirmed?.amountLabel ?? (isPercent ? 'Процент, %' : 'Сумма, ₽')}<input type="number" inputMode="decimal" min=".01" max={isPercent ? 100 : 100000000}
        step=".01" required value={rule.amount} onChange={event => onChange({ amount: event.target.value })} /></label>
    </div>
  </section>
}

function MotivationEditor({ scheme, onSave, onCancel }) {
  const [name, setName] = useState(scheme?.name ?? '')
  const [rules, setRules] = useState(() => scheme?.rules?.length ? scheme.rules.map(draftRule) : [draftRule()])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const saving = useRef(false)

  async function submit(event) {
    event.preventDefault()
    if (saving.current) return
    if (!name.trim()) { setError('Введите название мотивации.'); return }
    saving.current = true
    setBusy(true)
    setError('')
    try {
      await onSave({ kind: 'motivation', name: name.trim(),
        rules: rules.map(({ id, type, basis, trigger, amount, discountBasis }) => ({
          id, type, basis, trigger, amount: Number(amount),
          ...(type === 'percent' && { discountBasis }),
        })) }, scheme?.id)
      onCancel()
    } catch (reason) {
      setError(reason.message || 'Не удалось сохранить мотивацию.')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return <form className="wash-employee-form wash-employee-rule-form" onSubmit={submit} aria-busy={busy} data-wash-update-blocked="true">
    <fieldset className="wash-employee-form" disabled={busy}>
      <label className="wash-employee-control">Название мотивации<input required maxLength={120} value={name}
        onChange={event => setName(event.target.value)} /></label>
      {rules.map((rule, index) => <RuleEditor key={rule.key} rule={rule} index={index} removable={rules.length > 1}
        canChooseWorkDay={rule.basis === 'work_day' || !rules.some(({ basis }) => basis === 'work_day')}
        onChange={changes => setRules(previous => previous.map(item => item.key === rule.key ? { ...item, ...changes } : item))}
        onRemove={() => setRules(previous => previous.filter(item => item.key !== rule.key))} />)}
      <button type="button" className="btn ghost wash-employee-rule-add" onClick={() => setRules(previous => [...previous, draftRule()])}
        disabled={rules.length >= 50}><Icon name="plus" size={16} />Добавить правило</button>
    </fieldset>
    {error && <p className="wash-employee-error" role="alert">{error}</p>}
    <div className="wash-employee-actions">
      <button type="submit" className="btn solid" disabled={busy}>{busy ? 'Сохраняем…' : 'Сохранить мотивацию'}</button>
      <button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>Отмена</button>
    </div>
  </form>
}

function MotivationList({ motivations, onSave, onDelete }) {
  const confirm = useConfirmAction()
  const [editorId, setEditorId] = useState(null)
  const [deletingId, setDeletingId] = useState(null)
  const [error, setError] = useState('')
  const scheme = motivations.find(item => item.id === editorId)
  const editing = editorId === '' || Boolean(scheme && !scheme.payrollRestricted)
  const locked = editing || deletingId !== null

  function edit(id) {
    setError('')
    setEditorId(id)
  }

  async function remove(item) {
    if (locked || item.payrollRestricted || !onDelete) return
    if (!await confirm({ title: 'Удалить схему мотивации?', message: item.name, confirmLabel: 'Удалить', danger: true })) return
    setError('')
    setDeletingId(item.id)
    try {
      await onDelete(item.id)
    } catch (reason) {
      setError(reason.message || 'Не удалось удалить схему мотивации.')
    } finally {
      setDeletingId(null)
    }
  }

  return <section className="crm-panel wash-employee-panel" aria-label="Настройка мотивации"
    aria-busy={deletingId !== null} data-wash-update-blocked={deletingId !== null}>
    <header className="wash-employee-panel-heading"><h2>Мотивация</h2>
      {onSave && <button type="button" className="btn solid" disabled={locked} onClick={() => edit('')}>
        <Icon name="plus" size={16} />Добавить мотивацию
      </button>}
    </header>
    {editing && onSave && <MotivationEditor key={editorId} scheme={scheme}
      onSave={onSave} onCancel={() => setEditorId(null)} />}
    {error && <p className="wash-employee-error" role="alert">{error}</p>}
    {!motivations.length && !editing && <p className="wash-employee-muted">Схем начисления пока нет.</p>}
    {motivations.length > 0 && <ul className="wash-employee-items">
      {motivations.map(item => <li key={item.id} className="wash-employee-attachment">
        <span><strong>{item.name}</strong>{item.rules?.map(rule => <small key={rule.id}>
          {basisLabels[rule.basis]} · {rule.type === 'percent'
            ? <><span className="wash-employee-unbroken">{rule.amount}%</span> {rule.discountBasis === 'after' ? 'после вычета скидки' : 'до вычета скидки'}</>
            : <span className="wash-employee-unbroken">{money(rule.amount)}</span>} · {rule.basis === 'work_day' ? workDayMotivation.triggerLabel : triggerLabels[rule.trigger]}
        </small>)}</span>
        {item.payrollRestricted && <small className="wash-employee-muted">Оплату меняет владелец компании.</small>}
        {!item.payrollRestricted && (onSave || onDelete) && <div className="wash-employee-actions">
          {onSave && <button type="button" className="btn ghost" disabled={locked} onClick={() => edit(item.id)}
            aria-label={'Изменить мотивацию ' + item.name}>Изменить</button>}
          {onDelete && <button type="button" className="btn ghost" disabled={locked} onClick={() => remove(item)}
            aria-label={'Удалить мотивацию ' + item.name} aria-haspopup="dialog">
            <Icon name="trash" size={16} />{deletingId === item.id ? 'Удаляем…' : 'Удалить'}
          </button>}
        </div>}
      </li>)}
    </ul>}
  </section>
}

function AutoPayrollPayoutSetting({ settings, onSave }) {
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const helpId = useId()
  const enabled = settings?.washAutoPayrollPayout === true
  const checked = draft ?? enabled

  async function save(event) {
    event.preventDefault()
    if (busy || checked === enabled) return
    setBusy(true)
    setError('')
    try {
      await onSave({ expectedVersion: settings?.version ?? 0, washAutoPayrollPayout: checked })
      setDraft(null)
    } catch (reason) {
      setError(reason?.message || 'Не удалось сохранить настройку выплат.')
    } finally {
      setBusy(false)
    }
  }

  return <form className="crm-panel wash-employee-panel wash-employee-auto-payout" aria-label="Выплаты при закрытии заказа"
    aria-busy={busy} data-wash-update-blocked={busy || checked !== enabled} onSubmit={save}>
    <label className="wash-employee-auto-payout-check">
      <input type="checkbox" checked={checked} disabled={busy} aria-describedby={helpId} onChange={(event) => {
        setError('')
        setDraft(event.target.checked === enabled ? null : event.target.checked)
      }} />
      <strong>Автоматически фиксировать выплату при закрытии заказа</strong>
    </label>
    <p id={helpId} className="wash-employee-muted">Включайте, если филиал выдаёт деньги сотрудникам сразу. При закрытии заказа Solve запишет начисленную за него зарплату как выплаченную. Начисления, сделанные до включения, остаются к ручной выплате.</p>
    {error && <p className="wash-employee-error" role="alert">{error}</p>}
    <div className="wash-employee-actions">
      <button type="submit" className="btn solid" disabled={busy || checked === enabled}>
        {busy ? 'Сохраняем…' : 'Сохранить настройку'}
      </button>
    </div>
  </form>
}

function totalsByEmployee(records) {
  const totals = new Map()
  for (const record of records) totals.set(record.employeeId, (totals.get(record.employeeId) ?? 0) + cents(record.amount))
  return totals
}

function PeriodFilters({ employees, employeeId, setEmployeeId, period, setPeriod, today }) {
  return <div className="crm-panel wash-employee-period" aria-label="Период сотрудников">
    <label className="wash-employee-control">Сотрудник<CrmSelect aria-label="Сотрудник" value={employeeId} onChange={event => setEmployeeId(event.target.value)}>
      <option value="">Все сотрудники</option>
      {employees.map(item => <option key={item.id} value={item.id}>{item.name}{isDismissed(item) ? ' · уволен' : ''}</option>)}
    </CrmSelect></label>
    <div className="wash-employee-control"><span>С</span>
      <DateField type="date" aria-label="Начало периода" value={period.from} max={period.to} required commitOnDaySelect
        onChange={from => setPeriod(previous => ({ ...previous, from }))} />
    </div>
    <div className="wash-employee-control"><span>По</span>
      <DateField type="date" aria-label="Конец периода" value={period.to} min={period.from} max={today} required commitOnDaySelect
        onChange={to => setPeriod(previous => ({ ...previous, to }))} />
    </div>
    <button type="button" className="btn ghost" onClick={() => setPeriod({ from: today, to: today })}>
      <Icon name="calendar" size={16} />Сегодня
    </button>
  </div>
}

function Earnings({ employees, accruals, payouts, payrollBalances, onSettlePayroll, onEmployeeHistory, onConfirmAccrual, accrualForm }) {
  const accrued = totalsByEmployee(accruals)
  const paid = totalsByEmployee(payouts)
  const total = index => [...index.values()].reduce((sum, amount) => sum + amount, 0) / 100
  return <>
    <dl className="wash-employee-totals">
      <div className="crm-panel"><dt>Начислено</dt><dd>{money(total(accrued))}</dd></div>
      <div className="crm-panel"><dt>Выплачено</dt><dd>{money(total(paid))}</dd></div>
    </dl>
    <section className="crm-panel wash-employee-panel" aria-label="Заработок сотрудников">
      <header className="wash-employee-panel-heading">
        <h2>Заработок сотрудников</h2>
        {onConfirmAccrual && <button type="button" className="btn solid" disabled={Boolean(accrualForm) || !employees.length}
          onClick={onConfirmAccrual}><Icon name="plus" size={16} />Подтвердить начисление</button>}
      </header>
      {accrualForm}
      {employees.length ? <ul className="wash-employee-items">
        {employees.map(item => <li key={item.id}>
          <button type="button" className="wash-employee-person wash-employee-income" onClick={() => onEmployeeHistory(item.id)}>
            <span><strong>{item.name}</strong><small>{item.position}</small></span>
            <span><small>Начислено</small><strong>{money((accrued.get(item.id) ?? 0) / 100)}</strong></span>
            <span><small>Выплачено</small><strong>{money((paid.get(item.id) ?? 0) / 100)}</strong></span>
            <Icon name="chevRight" size={16} />
          </button>
          <PayrollSettlement employee={item} balance={payrollBalances.get(item.id)} onSettle={onSettlePayroll} />
        </li>)}
      </ul> : <p className="wash-employee-muted">Сотрудников пока нет.</p>}
    </section>
  </>
}

function workHistory(orders, accruals, period, employeeId) {
  const work = new Map()
  const keyOf = (orderId, employee, day) => [orderId, employee, day].join(':')
  for (const order of orders) {
    const stamp = Date.parse(order.completedAt || order.deliveredAt)
    const day = moscowDate(stamp)
    if (!completedStatuses.includes(order.status) || !inPeriod(day, period)) continue
    for (const item of order.items ?? []) {
      const assigned = item.employeeId === undefined ? order.employeeId : item.employeeId
      if (!assigned || (employeeId && assigned !== employeeId) || (item.approval && item.approval !== 'approved')) continue
      const key = keyOf(order.id, assigned, day)
      if (!work.has(key)) work.set(key, { key, stamp, orderId: order.id, orderNumber: order.number,
        employeeId: assigned, names: [], accruals: [] })
      work.get(key).names.push(item.quantity > 1 ? item.name + ' × ' + item.quantity : item.name)
    }
  }
  for (const entry of accruals) {
    const key = entry.orderId ? keyOf(entry.orderId, entry.employeeId, moscowDate(entry.stamp)) : entry.id
    if (!work.has(key)) work.set(key, { key, stamp: entry.stamp, orderId: entry.orderId, orderNumber: entry.orderNumber,
      employeeId: entry.employeeId, names: [], accruals: [] })
    const row = work.get(key)
    row.stamp = Math.max(row.stamp, entry.stamp)
    row.accruals.push(entry)
  }
  return [...work.values()].sort((first, second) => second.stamp - first.stamp)
}

function WorkHistory({ state, entries, period, employeeId, onOpenOrder }) {
  const rows = workHistory(state.orders, entries, period, employeeId)
  const names = new Map(state.employees.map(employee => [employee.id, employee.name]))
  return <section className="crm-panel wash-employee-panel" aria-label="Работы сотрудников и начисления">
    <h2>Работы и начисления</h2>
    {!rows.length && <p className="wash-employee-muted">За выбранный период работ и начислений нет.</p>}
    {rows.length > 0 && <ul className="wash-employee-items">
      {rows.map(row => <li key={row.key} className="wash-employee-work">
        <header className="wash-employee-panel-heading">
          <div><strong>{names.get(row.employeeId) || 'Сотрудник из архива'}</strong>
            <small className="wash-employee-unbroken">{shortDate(row.stamp)}</small></div>
          <div className="wash-employee-actions">
            {row.orderId && onOpenOrder && <button type="button" className="btn ghost" onClick={() => onOpenOrder(row.orderId)}>
              {row.orderNumber ? 'Заказ № ' + row.orderNumber : 'Открыть заказ'}
            </button>}
            <strong className="wash-employee-unbroken">{money(row.accruals.reduce((sum, entry) => sum + cents(entry.amount), 0) / 100)}</strong>
          </div>
        </header>
        {row.names.length > 0 && <p>{row.names.join(' · ')}</p>}
        {row.accruals.length === 0 && <p className="wash-employee-muted">Начислений за этот день нет.</p>}
        {row.accruals.length > 0 && <ul className="wash-employee-components">
          {row.accruals.map(entry => <li key={entry.id}>
            <span><strong>{entry.name || basisLabels[entry.basis] || 'Начисление за работу'}</strong>
              {Number.isFinite(entry.baseAmount) && <small>База начисления <span className="wash-employee-unbroken">{money(entry.baseAmount)}</span></small>}
              {entry.trigger === 'confirmed' && (entry.basis === 'hour' || entry.basis === 'shift') &&
                Number.isFinite(entry.quantity) && Number.isFinite(entry.rate) && <small>
                  {confirmedMotivationBases[entry.basis].quantityLabel} {accrualQuantity.format(entry.quantity)} · Ставка <span className="wash-employee-unbroken">{money(entry.rate)}</span>
                </small>}
              {entry.trigger === 'confirmed' && entry.note && <small>{entry.note}</small>}
              {entry.sourceLines?.length > 0 && <small>{entry.sourceLines.map((line, index) =>
                <span key={index}>{index > 0 && ' / '}{line.name} · <span className="wash-employee-unbroken">{money(line.netAmount)}</span></span>)}</small>}
            </span>
            <strong>{money(entry.amount)}</strong>
          </li>)}
        </ul>}
      </li>)}
    </ul>}
  </section>
}

export default function WashEmployees({
  state, searchTarget, onBack, onSaveEmployee, onSaveMotivation, onDeleteMotivation, onOpenOrder, canViewFinancials = true,
  staffAppBranchId, onStaffAccessSaved, onSaveAccrual, onSettlePayroll, onSaveAutoPayroll, staffMotivationEndpoint, onStaffMotivationChanged,
}) {
  const today = moscowDate()
  const [section, setSection] = useState('directory')
  const [employeeId, setEmployeeId] = useState('')
  const [period, setPeriod] = useState(() => ({ from: today, to: today }))
  const [creatingAccrual, setCreatingAccrual] = useState(false)
  const motivations = (state.staffGroups ?? []).filter(group => group.kind === 'motivation')
  const executors = state.employees.filter(({ workforceAccount }) => !workforceAccount)
  const payrollBalances = new Map((state.employeePayrollBalances ?? []).map((item) => [item.employeeId, item]))
  const todayTotals = canViewFinancials ? totalsByEmployee(payoutAccruals(state.orders, {
    from: today, to: today, monthly: state.employeeMotivationAccruals,
  })) : new Map()
  const showPeriod = canViewFinancials && ['earnings', 'history'].includes(section)
  const accruals = showPeriod ? payoutAccruals(state.orders, { ...period, employeeId, monthly: state.employeeMotivationAccruals }) : []
  const payouts = showPeriod ? (state.employeePayouts ?? []).filter(item =>
    !item.voidedAt && (!employeeId || item.employeeId === employeeId) && inPeriod(item.paidOn, period)) : []
  const tabs = canViewFinancials ? ['directory', 'earnings', 'history', 'motivation'] : ['directory']
  const accrualEmployees = state.employees.filter((employee) => !employee.payrollRestricted && confirmedMotivationRules(employee, motivations).length)
  const confirmAccrual = canViewFinancials && typeof onSaveAccrual === 'function' && accrualEmployees.length > 0

  async function saveAccrual(fields) {
    const record = await onSaveAccrual(fields)
    if (employeeId && fields.employeeId !== employeeId) setEmployeeId(fields.employeeId)
    setPeriod(previous => previous.to < today ? { ...previous, to: today } : previous)
    return record
  }

  async function settle(fields) {
    const record = await onSettlePayroll(fields)
    setPeriod(previous => previous.to < today ? { ...previous, to: today } : previous)
    return record
  }

  return <section className="wash-employees" aria-label="Сотрудники автомойки">
    <header className="wash-employee-heading">
      <button type="button" className="btn ghost" onClick={onBack}><Icon name="chevLeft" size={16} />К настройкам</button>
      <div className="wash-employee-panel-heading wash-employee-page-title">
        <h1>Сотрудники</h1>
        {staffAppBranchId && <StaffAppShare key={staffAppBranchId} branchId={staffAppBranchId} />}
      </div>
    </header>
    <nav className="wash-employee-tabs" aria-label="Разделы сотрудников">
      {tabs.map(id => <button key={id} type="button" className="btn ghost" aria-pressed={section === id}
        onClick={() => {
          setSection(id)
          if (id !== 'earnings') setCreatingAccrual(false)
        }}>{tabLabels[id]}</button>)}
    </nav>
    <div hidden={section !== 'directory'}>
      <EmployeeDirectory employees={executors} motivations={motivations} todayTotals={todayTotals}
        canViewFinancials={canViewFinancials} targetId={searchTarget?.kind === 'wash-staff' ? searchTarget.id : undefined}
        onSettlePayroll={onSettlePayroll} payrollBalances={payrollBalances}
        onSave={onSaveEmployee} staffAppBranchId={staffAppBranchId} onStaffAccessSaved={onStaffAccessSaved} />
    </div>
    {canViewFinancials && <div className="wash-employee-motivation-settings" hidden={section !== 'motivation'}>
      <BranchMotivationViews endpoint={staffMotivationEndpoint} enterprise="wash" onChanged={onStaffMotivationChanged}>
        {onSaveAutoPayroll && <AutoPayrollPayoutSetting settings={state.washCheckoutSettings} onSave={onSaveAutoPayroll} />}
        <ConfirmActionProvider><MotivationList motivations={motivations} onSave={onSaveMotivation} onDelete={onDeleteMotivation} /></ConfirmActionProvider>
      </BranchMotivationViews>
    </div>}
    {showPeriod && <PeriodFilters employees={state.employees} employeeId={employeeId} setEmployeeId={setEmployeeId}
      period={period} setPeriod={setPeriod} today={today} />}
    {showPeriod && section === 'earnings' && <Earnings employees={state.employees.filter(item => !employeeId || item.id === employeeId)}
      accruals={accruals} payouts={payouts} onEmployeeHistory={id => { setEmployeeId(id); setSection('history'); setCreatingAccrual(false) }}
      payrollBalances={payrollBalances} onSettlePayroll={onSettlePayroll && settle}
      onConfirmAccrual={confirmAccrual ? () => setCreatingAccrual(true) : undefined}
      accrualForm={confirmAccrual && creatingAccrual ? <div data-wash-update-blocked="true">
        <StaffAccrualForm employees={accrualEmployees} groups={motivations} initialEmployee={employeeId} today={today}
          onSave={saveAccrual} onClose={() => setCreatingAccrual(false)} />
      </div> : null} />}
    {showPeriod && section === 'history' && <WorkHistory state={state} entries={accruals} period={period} employeeId={employeeId} onOpenOrder={onOpenOrder} />}
  </section>
}

