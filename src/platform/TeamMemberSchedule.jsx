import { useEffect, useRef, useState } from 'react'
import DateField from '../components/DateField.jsx'
import Icon from '../components/Icon.jsx'
import { requestCrm } from '../crm/data.js'
import { confirmedAccrualAmount, confirmedMotivationBases, confirmedShiftAccrualKopecks, confirmedShiftDurationLabel } from '../../shared/staff-motivation-confirmation.mjs'
import { moneyLabel, todayValue } from './adminApi.js'
import TenantSelect from './TenantSelect.jsx'
import './team-member-schedule.css'

const moscowClock = new Intl.DateTimeFormat('sv-SE', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Moscow',
})
const monthFormat = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const dayFormat = new Intl.DateTimeFormat('ru-RU', { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' })
const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
const formLabels = {
  schedule: 'Запланировать смену', 'schedule-range': 'Запланировать повторения',
  update: 'Изменить смену', cancel: 'Отменить смену', confirm: 'Подтвердить отработку',
  accrual: 'Начислить часы или премию',
}
const completedLabels = {
  schedule: 'Смена запланирована.', 'schedule-range': 'График сохранён.', update: 'Смена изменена.',
  cancel: 'Смена отменена.', confirm: 'Отработка подтверждена.', accrual: 'Начисление записано.',
}

function monthDay(month, offset = 0, day = 1) {
  const [year, number] = month.split('-').map(Number)
  return new Date(Date.UTC(year, number - 1 + offset, day))
}

function shiftDateTime(stamp) {
  const [day, time] = moscowClock.format(new Date(stamp)).split(' ')
  return { day, time }
}

function shortDate(day) {
  return dayFormat.format(new Date(`${day}T12:00:00Z`))
}

function ShiftAccrual({ accrual }) {
  const amount = accrual.amountKopecks ?? Math.round(Number(accrual.amount) * 100)
  const rate = accrual.rateKopecks ?? Math.round(Number(accrual.rate) * 100)
  const basis = accrual.basis === 'hour' ? 'за час' : accrual.basis === 'shift' ? 'за смену' : ''
  return <div className="tc-team-schedule-accrual">
    {Number.isFinite(amount) && <strong>Начислено {moneyLabel(amount)}</strong>}
    {basis && Number.isFinite(rate) && <span className="tc-muted">Ставка {moneyLabel(rate)} {basis}</span>}
  </div>
}

function shiftEndDay(date, startTime, endTime) {
  if (endTime >= startTime) return date
  const end = new Date(`${date}T12:00:00Z`)
  end.setUTCDate(end.getUTCDate() + 1)
  return end.toISOString().slice(0, 10)
}

function shiftDuration(shift) {
  return Date.parse(shift.endsAt) - Date.parse(shift.startsAt)
}

function newEditor(action, today, month, shift, rules) {
  const initialDay = today.startsWith(month) ? today : `${month}-01`
  const start = shift ? shiftDateTime(shift.startsAt) : { day: initialDay, time: '09:00' }
  const end = shift ? shiftDateTime(shift.endsAt) : { day: initialDay, time: '18:00' }
  const intervalEnd = action === 'schedule-range' ? monthDay(month, 1, 0).toISOString().slice(0, 10) : end.day
  return {
    action, shift, date: start.day, through: intervalEnd, startTime: start.time, endTime: end.time,
    note: shift?.note ?? '', weekdays: [1, 2, 3, 4, 5], ruleId: rules[0] ? String(rules[0].id) : '', quantity: '1',
  }
}

function ScheduleEditor({ editor, change, close, submit, busy, today, rules, employee, error }) {
  const { action, date, startTime, endTime, note, ruleId, quantity, shift } = editor
  const recurring = action === 'schedule-range'
  const confirming = action === 'confirm'
  const cancelling = action === 'cancel'
  const manual = action === 'accrual'
  const selectedRule = rules.find((rule) => String(rule.id) === ruleId)
  const basis = selectedRule && confirmedMotivationBases[selectedRule.basis]
  const actionQuantity = manual && selectedRule?.basis === 'hour' ? Number(quantity) : 1
  const calculated = selectedRule && (confirming && selectedRule.basis === 'hour'
    ? confirmedShiftAccrualKopecks(Math.round(Number(selectedRule.amount) * 100), shiftDuration(shift))
    : Math.round(confirmedAccrualAmount(Number(selectedRule.amount), actionQuantity) * 100))

  function dateField(label, field, bounds = {}) {
    return <label>{label}<DateField aria-label={label} value={editor[field]} required disabled={busy}
      commitOnDaySelect onChange={(value) => change({ [field]: value })} {...bounds} /></label>
  }

  return <form className="tc-form" onSubmit={submit}>
    <h3>{formLabels[action]}</h3>
    {cancelling ? <p className="tc-team-schedule-info">Смена {shortDate(date)}, {startTime}–{endTime}. Подтвердите отмену.</p> : <>
      {confirming || manual ? <p className="tc-muted tc-team-schedule-info">
        {confirming ? <>{shortDate(date)}, {startTime}–{endTime} · {confirmedShiftDurationLabel(shiftDuration(shift))}</> : `Дата начисления ${shortDate(today)}`}
      </p> : <div className="tc-team-schedule-fields">
        {dateField(recurring ? 'Начало периода' : 'Дата', 'date')}
        {recurring && dateField('Конец периода', 'through', { min: date })}
      </div>}
      {recurring && <fieldset className="tc-team-schedule-weekdays" disabled={busy}>
        <legend>Дни недели</legend>
        <div>{weekdays.map((label, index) => {
          const value = index + 1
          const checked = editor.weekdays.includes(value)
          return <label className="tc-check" key={label}>
            <input type="checkbox" checked={checked} onChange={(event) => change({
              weekdays: event.target.checked ? [...editor.weekdays, value] : editor.weekdays.filter((day) => day !== value),
            })} />{label}
          </label>
        })}</div>
      </fieldset>}
      {(confirming || manual) && rules.length > 0 && <>
        <TenantSelect label="Правило начисления" value={ruleId} disabled={busy} required={manual}
          onChange={(value) => change({ ruleId: value })}>
          {confirming && <option value="">Без отдельного начисления</option>}
          {rules.map((rule) => <option key={rule.id} value={String(rule.id)}>
            {rule.name || confirmedMotivationBases[rule.basis]?.label} · {moneyLabel(Math.round(Number(rule.amount) * 100))}
          </option>)}
        </TenantSelect>
        {manual && selectedRule?.basis === 'hour' && <label>{basis.quantityLabel}
          <input type="number" inputMode="decimal" min={basis.step} step={basis.step} required disabled={busy}
            value={quantity} onChange={(event) => change({ quantity: event.target.value })} />
        </label>}
        {selectedRule && calculated >= 0 && actionQuantity > 0 && <strong>
          К начислению {moneyLabel(calculated)}
        </strong>}
      </>}
      {!confirming && !manual && <div className="tc-team-schedule-fields">
        <label>Начало смены
          <input type="time" required value={startTime} disabled={busy} onChange={(event) => change({ startTime: event.target.value })} />
        </label>
        <label>Окончание смены
          <input type="time" required value={endTime} disabled={busy} onChange={(event) => change({ endTime: event.target.value })} />
        </label>
      </div>}
      {!confirming && !manual && endTime < startTime && <p className="tc-muted tc-team-schedule-info">Смена закончится на следующий день.</p>}
      {confirming && <p className="tc-muted tc-team-schedule-info">Проверьте фактическое время. Если оно изменилось, исправьте смену перед подтверждением.</p>}
      {(manual || (confirming && selectedRule)) && <p className="tc-muted tc-team-schedule-info">Начисление будет записано сотруднику {employee} в выбранном филиале.</p>}
      {!confirming && <label>Примечание
        <textarea rows={2} value={note} disabled={busy} onChange={(event) => change({ note: event.target.value })} />
      </label>}
    </>}
    {error && <p className="tc-error" role="alert">{error}</p>}
    <div className="tc-actions">
      <button className="tc-button primary" disabled={busy} type="submit">{busy ? 'Сохраняем…' : formLabels[action]}</button>
      <button className="tc-button" disabled={busy} type="button" onClick={close}>Назад</button>
    </div>
  </form>
}

export default function TeamMemberSchedule({ base, member, branches = [], roster, onChanged }) {
  const [branchChoice, setBranchChoice] = useState('')
  const [clock, setClock] = useState(Date.now)
  const [month, setMonth] = useState(() => todayValue().slice(0, 7))
  const [result, setResult] = useState(null)
  const [reload, setReload] = useState(0)
  const [editor, setEditor] = useState(null)
  const [mutationError, setMutationError] = useState('')
  const [success, setSuccess] = useState('')
  const [busy, setBusy] = useState(false)
  const write = useRef(null)
  const operation = useRef(null)
  const editorPane = useRef(null)
  const activeBranches = branches.filter(({ id, status }) => status === 'active' &&
    member.branchIds?.includes(id) && member.employeeLinks?.[id])
  const branch = activeBranches.find(({ id }) => id === branchChoice) ?? activeBranches[0]
  const branchId = branch?.id
  const employeeId = branchId && member.employeeLinks[branchId]
  const from = `${month}-01`
  const to = monthDay(month, 1, 0).toISOString().slice(0, 10)
  const query = new URLSearchParams({ memberId: member.id, branchId, from, to })
  const readUrl = branchId ? `/api${base}/staff-schedule?${query}` : ''
  const writeUrl = `/api${base}/staff-schedule?${new URLSearchParams({ from, to })}`
  const scope = `${readUrl}|${employeeId}`
  const response = result?.scope === scope && result.reload === reload ? result : null
  const schedule = response?.data
  const activeEditor = editor?.scope === scope ? editor : null
  const { day: today } = shiftDateTime(clock)
  const employee = schedule?.employeeName ?? roster?.[branchId]?.find(({ id }) => id === employeeId)?.name ?? member.name
  const rules = Array.isArray(schedule?.rules) ? schedule.rules : []
  const manualRules = rules.filter(({ basis }) => basis === 'hour' || basis === 'bonus')
  const shiftRules = rules.filter(({ basis }) => basis === 'hour' || basis === 'shift')
  const editorAction = activeEditor?.action
  const editorShift = activeEditor?.shift?.id

  useEffect(() => {
    if (!branchId) return
    const timer = setInterval(() => setClock(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [branchId])

  useEffect(() => {
    if (!readUrl) return
    const controller = new AbortController()
    requestCrm(readUrl, { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setResult({ scope, reload, data })
    }).catch((error) => {
      if (!controller.signal.aborted) setResult({ scope, reload, error: error.message })
    })
    return () => controller.abort()
  }, [readUrl, scope, reload])

  useEffect(() => {
    if (editorAction) editorPane.current?.focus()
  }, [editorAction, editorShift])

  useEffect(() => () => write.current?.abort(), [])

  function closeEditor() {
    setEditor(null)
    setMutationError('')
    operation.current = null
  }

  function selectBranch(value) {
    setBranchChoice(value)
    closeEditor()
    setSuccess('')
  }

  function changeMonth(offset) {
    setMonth(monthDay(month, offset).toISOString().slice(0, 7))
    closeEditor()
    setSuccess('')
  }

  function openEditor(action, shift) {
    setSuccess('')
    setMutationError('')
    operation.current = null
    setEditor({ ...newEditor(action, today, month, shift, action === 'confirm' ? shiftRules : manualRules), scope })
  }

  async function submit(event) {
    event.preventDefault()
    if (!activeEditor || !schedule?.canWrite || write.current) return
    const { action, date, through, weekdays: selectedDays, startTime, endTime, note, shift, ruleId, quantity } = activeEditor
    const body = { memberId: member.id, branchId, employeeId, action }
    if (shift) Object.assign(body, { shiftId: shift.id, expectedStartsAt: shift.startsAt, expectedEndsAt: shift.endsAt })
    if (action !== 'cancel' && action !== 'confirm') body.note = note.trim()
    if (action === 'accrual') {
      const rule = manualRules.find(({ id }) => String(id) === ruleId)
      const actualQuantity = rule?.basis === 'bonus' ? 1 : Number(quantity)
      if (!rule || !Number.isFinite(actualQuantity) || actualQuantity <= 0) {
        setMutationError('Выберите правило и укажите положительное количество часов, если начисление почасовое.')
        return
      }
      Object.assign(body, { ruleId: rule.id, rate: rule.amount, quantity: actualQuantity })
    } else if (action === 'confirm') {
      if (date > today || Date.parse(shift.endsAt) > clock) {
        setMutationError('Смену можно подтвердить после её окончания.')
        return
      }
      const rule = shiftRules.find(({ id }) => String(id) === ruleId)
      if (rule) Object.assign(body, { ruleId: rule.id, rate: rule.amount })
    } else if (action !== 'cancel') {
      if (!date || !startTime || !endTime || startTime === endTime) {
        setMutationError('Укажите дату. Время начала и окончания должно различаться.')
        return
      }
      if (action === 'schedule-range' && (!through || through < date || !selectedDays.length)) {
        setMutationError('Проверьте даты периода и выберите хотя бы один день недели.')
        return
      }
      if (action === 'schedule-range') Object.assign(body, { startDate: date, endDate: through,
        startTime, endTime, weekdays: [...selectedDays].sort((a, b) => a - b) })
      else Object.assign(body, { startsAt: `${date}T${startTime}`, endsAt: `${shiftEndDay(date, startTime, endTime)}T${endTime}` })
    }

    if (action === 'accrual') {
      const signature = JSON.stringify(body)
      if (operation.current?.signature !== signature) operation.current = { signature, id: crypto.randomUUID() }
      body.requestId = operation.current.id
    }
    const controller = new AbortController()
    write.current = controller
    setBusy(true)
    setMutationError('')
    try {
      const data = await requestCrm(writeUrl, { method: 'POST', body, signal: controller.signal })
      if (controller.signal.aborted) return
      setResult({ scope, reload, data })
      closeEditor()
      setSuccess(completedLabels[action])
      if ((action === 'schedule' || action === 'update') && !date.startsWith(month)) setMonth(date.slice(0, 7))
    } catch (error) {
      if (!controller.signal.aborted) setMutationError(error.message)
      return
    } finally {
      write.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
    onChanged?.()
  }

  return <section className="tc-panel tc-team-schedule" aria-label="График работы">
    <header className="tc-panel-header tc-team-schedule-header">
      <div className="tc-team-schedule-heading"><h2>График работы</h2>
        {branch && <span className="tc-muted tc-team-schedule-timezone">Время московское</span>}
      </div>
      {branch && <div className="tc-team-schedule-branch">
        <TenantSelect label="Филиал" value={branchId} disabled={busy} onChange={selectBranch}>
          {activeBranches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </TenantSelect>
      </div>}
    </header>
    {branch ? <div className="tc-team-schedule-layout">
      <div>
        <div className="tc-team-schedule-month">
          <button type="button" className="tc-button" aria-label="Предыдущий месяц" disabled={busy} onClick={() => changeMonth(-1)}><Icon name="chevLeft" size={17} /></button>
          <strong aria-live="polite">{monthFormat.format(monthDay(month))}</strong>
          <button type="button" className="tc-button" aria-label="Следующий месяц" disabled={busy} onClick={() => changeMonth(1)}><Icon name="chevRight" size={17} /></button>
        </div>
        {!response && <p className="tc-team-schedule-empty tc-muted" role="status">Загружаем график…</p>}
        {response?.error && <div>
          <p className="tc-error" role="alert">{response.error}</p>
          <button type="button" className="tc-button" onClick={() => setReload((value) => value + 1)}>Повторить</button>
        </div>}
        {schedule && (schedule.shifts?.length ? <ul className="tc-team-schedule-shifts">
          {schedule.shifts.map((shift) => {
            const start = shiftDateTime(shift.startsAt)
            const end = shiftDateTime(shift.endsAt)
            const worked = shift.status === 'worked'
            return <li className="tc-team-schedule-row" key={shift.id}>
              <div className="tc-team-schedule-row-title">
                <strong>{shortDate(start.day)}</strong>
                <span className={`tc-status${worked ? ' tc-team-schedule-status-worked' : ''}`}>{worked ? 'Отработана' : 'Запланирована'}</span>
              </div>
              <div className="tc-team-schedule-times">
                <span>{start.time}–{end.time}{end.day !== start.day ? `, до ${shortDate(end.day)}` : ''}</span>
                {shift.note && <p className="tc-muted tc-team-schedule-note">{shift.note}</p>}
              </div>
              {shift.accrual && <ShiftAccrual accrual={shift.accrual} />}
              {schedule.canWrite && !worked && <div className="tc-actions">
                {start.day <= today && Date.parse(shift.endsAt) <= clock && <button className="tc-button primary" disabled={busy} type="button"
                  onClick={() => openEditor('confirm', shift)}>Подтвердить отработку</button>}
                <button className="tc-button" disabled={busy} type="button" onClick={() => openEditor('update', shift)}>Изменить</button>
                <button className="tc-button" disabled={busy} type="button" onClick={() => openEditor('cancel', shift)}>Отменить смену</button>
              </div>}
            </li>
          })}
        </ul> : <p className="tc-team-schedule-empty tc-muted">На этот месяц смен нет.</p>)}
      </div>
      {schedule && <div className="tc-team-schedule-editor" ref={editorPane} tabIndex={-1}>
        {success && <p className="tc-team-schedule-info" role="status">{success}</p>}
        {schedule.canWrite ? activeEditor ? <ScheduleEditor editor={activeEditor} today={today} busy={busy} rules={editorAction === 'confirm' ? shiftRules : manualRules}
          employee={employee} error={mutationError} close={closeEditor} submit={submit}
          change={(patch) => setEditor((prior) => ({ ...prior, ...patch }))} /> : <>
          <strong>{employee}</strong>
          <div className="tc-actions">
            <button type="button" className="tc-button primary" onClick={() => openEditor('schedule')}>Запланировать смену</button>
            <button type="button" className="tc-button" onClick={() => openEditor('schedule-range')}>Настроить повторения</button>
            {manualRules.length > 0 && <button type="button" className="tc-button" onClick={() => openEditor('accrual')}>Начислить часы или премию</button>}
          </div>
        </> : <span className="tc-muted">График доступен для просмотра.</span>}
      </div>}
    </div> : <p className="tc-muted">Свяжите карточку сотрудника в действующем филиале, чтобы настроить график.</p>}
  </section>
}
