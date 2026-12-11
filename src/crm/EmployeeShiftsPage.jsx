import { useEffect, useRef, useState } from 'react'
import DateField from '../components/DateField.jsx'
import Hero from '../components/Hero.jsx'
import Icon from '../components/Icon.jsx'
import CrmSelect from '../components/CrmSelect.jsx'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import { defaultServiceHours, serviceBookingHours } from '../../shared/service-booking.mjs'
import './employee-shifts.css'

const zone = 'Europe/Moscow'
const localDateTime = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short', timeStyle: 'short' })
const dateLabel = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'short' })
const weekdayLabel = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', weekday: 'short' })
const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
const allWeekdays = [1, 2, 3, 4, 5, 6, 7]
const maxPeriodDays = 366
const minutesPerDay = 24 * 60

function localValue(date) {
  return localDateTime.format(new Date(date)).replace(' ', 'T')
}

function dateInWeek(day, offset) {
  const date = new Date(`${day}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + offset)
  return date.toISOString().slice(0, 10)
}

function startOfWeek(day) {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay()
  return dateInWeek(day, -((weekday + 6) % 7))
}

function moscowTimestamp(localDate) {
  return new Date(`${localDate}+03:00`).toISOString()
}

function timeRange(shift, day) {
  const startsAt = localValue(shift.startsAt)
  const endsAt = localValue(shift.endsAt)
  const start = startsAt.slice(0, 10) < day ? '00:00' : startsAt.slice(11)
  const end = endsAt.slice(0, 10) > day ? '24:00' : endsAt.slice(11)
  return `${start}–${end}`
}

function regularTimes(workdays, date, { opensAt, closesAt }) {
  const index = (date.getUTCDay() + 6) % 7 + 1
  const previous = (index + 5) % 7 + 1
  const overnight = closesAt < opensAt
  const times = []
  if (overnight && closesAt !== '00:00' && workdays.includes(previous)) times.push(`00:00–${closesAt}`)
  if (workdays.includes(index)) times.push(`${opensAt}–${overnight ? '24:00' : closesAt}`)
  return times
}

function clockValue(minute) {
  const hours = String(Math.floor(minute / 60) % 24).padStart(2, '0')
  const minutes = String(minute % 60).padStart(2, '0')
  return `${hours}:${minutes}`
}

function ShiftPeriod({ start, end, hours, max, busy, onStart, onEnd }) {
  const firstDay = startOfWeek(start)
  const { opens, closes } = serviceBookingHours(hours)

  return <>
    <div className="crm-employee-shift-field"><span>Дата начала</span>
      <DateField aria-label="Дата начала периода" value={start} onChange={onStart} required disabled={busy} commitOnDaySelect />
    </div>
    <div className="crm-employee-shift-field"><span>Дата окончания</span>
      <DateField aria-label="Дата окончания периода" value={end} onChange={onEnd} min={start} max={max} required disabled={busy} commitOnDaySelect />
    </div>
    <div className="crm-employee-shift-period-days" role="group" aria-label="Быстрый выбор даты окончания">
      {weekdays.map((weekday, index) => {
        const day = dateInWeek(firstDay, index)
        const date = new Date(`${day}T12:00:00Z`)
        return <button type="button" key={day} aria-label={`Окончание: ${weekday}, ${dateLabel.format(date)}`}
          aria-pressed={day === end} data-in-period={day >= start && day <= end || undefined}
          disabled={busy || day < start} onClick={() => onEnd(day)}>
          <span>{weekday}</span><strong>{date.getUTCDate()}</strong>
        </button>
      })}
    </div>
    <p className="crm-employee-shift-hours">
      <span>Часы работы предприятия</span>
      <strong>{clockValue(opens)}–{clockValue(closes)}{closes >= minutesPerDay ? ' (+1 день)' : ''}</strong>
    </p>
  </>
}

function ShiftEditor({ employees, initial, hours, onSave, onRemove, onClose }) {
  const dialog = useRef(null)
  const editing = Boolean(initial.id)
  const [employeeId, setEmployeeId] = useState(initial.employeeId)
  const [start, setStart] = useState(() => editing ? localValue(initial.startsAt) : initial.date)
  const [end, setEnd] = useState(() => editing ? localValue(initial.endsAt) : initial.date)
  const [note, setNote] = useState(initial.note ?? '')
  const [busy, setBusy] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [error, setError] = useState('')
  const title = editing ? 'Редактировать смену' : 'Новая смена'
  const maxEnd = editing ? null : dateInWeek(start, maxPeriodDays - 1)

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    if (editing ? !start || !end || end <= start : !start || !end || end < start || end > maxEnd) {
      setError(editing ? 'Окончание смены должно быть позже начала.' : 'Укажите период до 366 дней включительно.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const fields = {
        employeeId, note: note.trim(),
        ...(editing ? { startsAt: moscowTimestamp(start), endsAt: moscowTimestamp(end) }
          : { startDate: start, endDate: end, weekdays: allWeekdays }),
      }
      await onSave(fields, initial.id)
      onClose()
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  function changePeriodStart(nextStart) {
    setStart(nextStart)
    if (end < nextStart || end > dateInWeek(nextStart, maxPeriodDays - 1)) setEnd(nextStart)
  }

  async function remove() {
    setBusy(true)
    setError('')
    try {
      await onRemove(initial.id)
      onClose()
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog className="crm-client-dialog crm-employee-shift-dialog" ref={dialog} aria-label={title}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
      <div className="crm-panel crm-client-dialog-content crm-loading-region">
        <div className="crm-panel-heading">
          <h2>{title}</h2>
          <button type="button" className="btn ghost crm-icon-control" aria-label="Закрыть" onClick={onClose} disabled={busy}><Icon name="close" size={18} /></button>
        </div>
        <form className="crm-record-form crm-employee-shift-form" onSubmit={submit}>
          <label className="crm-employee-shift-field">Сотрудник
            <span className="crm-select">
              <CrmSelect required value={employeeId} onChange={(event) => setEmployeeId(event.target.value)} disabled={busy}>
                {employees.map(({ id, name, dismissed }) => <option key={id} value={id}>{name}{dismissed ? ' (уволен)' : ''}</option>)}
              </CrmSelect>
              <Icon name="chevDown" size={15} />
            </span>
          </label>
          {editing ? <>
            <div className="crm-employee-shift-field"><span>Начало</span><DateField type="datetime-local" aria-label="Начало смены" value={start} onChange={setStart} required disabled={busy} /></div>
            <div className="crm-employee-shift-field"><span>Окончание</span><DateField type="datetime-local" aria-label="Окончание смены" value={end} onChange={setEnd} required disabled={busy} /></div>
          </> : <ShiftPeriod start={start} end={end} hours={hours} max={maxEnd} busy={busy} onStart={changePeriodStart} onEnd={setEnd} />}
          <label className="crm-employee-shift-field">Комментарий
            <input value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)} disabled={busy} />
          </label>
          <CrmErrorNotice message={error} onDismiss={() => setError('')} />
          <div className="crm-form-actions">
            <button type="submit" className="btn solid" disabled={busy || confirmRemove}>Сохранить</button>
            {editing && (confirmRemove ? <>
              <button type="button" className="btn ghost crm-employee-shift-remove" onClick={remove} disabled={busy}>Удалить смену</button>
              <button type="button" className="btn ghost" onClick={() => setConfirmRemove(false)} disabled={busy}>Отмена</button>
            </> : <button type="button" className="btn ghost" onClick={() => setConfirmRemove(true)} disabled={busy}>Удалить</button>)}
          </div>
        </form>
        {busy && <CrmLoading mode="overlay" label={confirmRemove ? 'Удаление смены' : 'Сохранение смены'} />}
      </div>
    </dialog>
  )
}

export default function EmployeeShiftsPage({ state, onSave, onRemove, onEmployees }) {
  const today = localValue(new Date()).slice(0, 10)
  const [week, setWeek] = useState(() => startOfWeek(today))
  const [selectedDate, setSelectedDate] = useState('')
  const [editor, setEditor] = useState(null)
  const { employees, employeeShifts = [], enterpriseProfile } = state
  const hours = { ...defaultServiceHours, ...enterpriseProfile }
  const days = Array.from({ length: 7 }, (_, index) => {
    const id = dateInWeek(week, index)
    const date = new Date(`${id}T12:00:00Z`)
    return {
      id, date, label: dateLabel.format(date), weekday: weekdayLabel.format(date),
      start: Date.parse(`${id}T00:00:00+03:00`), end: Date.parse(`${dateInWeek(id, 1)}T00:00:00+03:00`),
    }
  })
  const selectedDay = days.find((day) => day.id === selectedDate) ?? days.find((day) => day.id === today) ?? days[0]
  const weeksShifts = employeeShifts.filter((shift) => Date.parse(shift.startsAt) < days[6].end && Date.parse(shift.endsAt) > days[0].start)
  const activeEmployees = employees.filter(({ dismissed, workspaceManaged }) => !dismissed && !workspaceManaged)
  const visibleEmployees = employees.filter((employee) =>
    !employee.dismissed || weeksShifts.some((shift) => shift.employeeId === employee.id) || days[0].id <= employee.dismissedAt)
  const firstYear = days[0].date.getUTCFullYear()
  const lastYear = days[6].date.getUTCFullYear()
  const period = `${days[0].label}${firstYear === lastYear ? '' : ` ${firstYear}`} – ${days[6].label} ${lastYear}`

  function add(employeeId, day) {
    setEditor({ employeeId, date: day })
  }

  return (
    <>
      <Hero title="График смен" actions={<>
        <button type="button" className="btn solid" disabled={!activeEmployees.length}
          onClick={() => add(activeEmployees[0].id, selectedDay.id)}>
          <Icon name="plus" size={17} />Добавить смену
        </button>
        <button type="button" className="btn ghost" onClick={onEmployees}>К сотрудникам</button>
      </>} />
      <section className="crm-panel crm-employee-shifts">
        {!employees.length ? <div className="crm-employee-shifts-empty">
          <p className="crm-empty">Добавьте сотрудников, чтобы составить график смен.</p>
          <button type="button" className="btn ghost" onClick={onEmployees}>Открыть сотрудников</button>
        </div> : <>
          <div className="crm-employee-shifts-toolbar">
            <div className="crm-employee-week-picker" aria-label="Выбор недели">
              <button type="button" className="btn ghost crm-icon-control" aria-label="Предыдущая неделя" onClick={() => setWeek(dateInWeek(week, -7))}><Icon name="chevLeft" size={18} /></button>
              <strong aria-live="polite">{period}</strong>
              <button type="button" className="btn ghost crm-icon-control" aria-label="Следующая неделя" onClick={() => setWeek(dateInWeek(week, 7))}><Icon name="chevRight" size={18} /></button>
            </div>
            <button type="button" className="btn ghost" onClick={() => { setWeek(startOfWeek(today)); setSelectedDate('') }}>Текущая неделя</button>
            <span className="crm-employee-shifts-zone">Время московское</span>
          </div>
          <div className="crm-employee-day-picker" role="group" aria-label="День недели">
            {days.map((day) => <button key={day.id} type="button" aria-label={`${day.weekday}, ${day.label}`}
              aria-pressed={day.id === selectedDay.id} aria-current={day.id === today ? 'date' : undefined}
              onClick={() => setSelectedDate(day.id)}>
              <span>{day.weekday}</span><strong>{day.date.getUTCDate()}</strong>
            </button>)}
          </div>
          {visibleEmployees.length ? <div className="crm-employee-shifts-scroll">
            <table className="crm-employee-shifts-table" aria-label="График смен">
              <thead><tr>
                <th scope="col">Сотрудник</th>
                {days.map((day) => <th key={day.id} scope="col" data-today={day.id === today}
                  data-selected-day={day.id === selectedDay.id}>{day.weekday}<span>{day.label}</span></th>)}
              </tr></thead>
              <tbody>
                {visibleEmployees.map((employee) => {
                  const employeeShifts = weeksShifts.filter((shift) => shift.employeeId === employee.id)
                  return <tr key={employee.id}>
                    <th scope="row">{employee.name}{employee.dismissed && <small className="crm-staff-status"> (уволен)</small>}
                      {employee.workspaceManaged && <small className="crm-staff-status"> · График в «Команде»</small>}
                    </th>
                    {days.map((day) => {
                      const dayShifts = employeeShifts.filter((shift) => Date.parse(shift.startsAt) < day.end && Date.parse(shift.endsAt) > day.start)
                        .sort((first, second) => first.startsAt.localeCompare(second.startsAt))
                      return <td key={day.id} data-selected-day={day.id === selectedDay.id}>
                        {dayShifts.map((shift) => {
                          const time = timeRange(shift, day.id)
                          if (employee.workspaceManaged) return <div key={shift.id} className="crm-employee-shift">
                            <strong>{time}</strong>{shift.note && <small>{shift.note}</small>}
                          </div>
                          return <button key={shift.id} type="button" className="crm-employee-shift" onClick={() => setEditor(shift)}
                            aria-label={`Редактировать смену: ${employee.name}, ${day.label}, ${time}`}>
                            <strong>{time}</strong>{shift.note && <small>{shift.note}</small>}
                          </button>
                        })}
                        {!dayShifts.length && (!employee.dismissedAt || day.id < employee.dismissedAt) && regularTimes(employee.workdays ?? [], day.date, hours).map((time) => (
                          <div key={time} className="crm-employee-shift crm-employee-shift-regular">
                            <strong>{time}</strong><small>По графику</small>
                          </div>
                        ))}
                        {!employee.dismissed && !employee.workspaceManaged && <button type="button" className="crm-employee-shift-add" onClick={() => add(employee.id, day.id)}
                          aria-label={`Добавить смену: ${employee.name}, ${day.label}`}><Icon name="plus" size={17} /></button>}
                      </td>
                    })}
                  </tr>
                })}
              </tbody>
            </table>
          </div> : <p className="crm-empty">На выбранной неделе сотрудников в графике нет.</p>}
        </>}
      </section>
      {editor && <ShiftEditor employees={employees.filter(({ id, dismissed, workspaceManaged }) => !workspaceManaged && (!dismissed || id === editor.employeeId))}
        initial={editor} hours={hours} onSave={onSave} onRemove={onRemove} onClose={() => setEditor(null)} />}
    </>
  )
}
