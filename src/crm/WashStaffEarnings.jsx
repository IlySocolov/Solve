import { useLayoutEffect, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { money, moscowDate } from './data.js'
import { calendarDate, createDateCalendar, dateKey, moveDays, moveMonths } from './wash-staff-calendar.js'
import { readWashStaffPreference, saveWashStaffPreference } from './wash-staff-preferences.js'

const modes = [
  ['day', 'День', 'Выбрать день'],
  ['week', 'Неделя', 'Выбрать неделю'],
  ['month', 'Месяц', 'Выбрать месяц'],
  ['range', 'Период'],
]
const periodNavigation = {
  week: { previous: 'Предыдущая неделя', next: 'Следующая неделя', move: (day, offset) => moveDays(day, offset * 7) },
  month: { previous: 'Предыдущий месяц', next: 'Следующий месяц', move: moveMonths },
}
const rowDate = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'short' })

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return false
  const date = calendarDate(value)
  return Number.isFinite(date.getTime()) && dateKey(date) === value
}

function initialSelection(scope) {
  const saved = readWashStaffPreference(scope, 'earnings')
  const mode = modes.find(([key]) => key === saved?.mode)?.[0] ?? 'day'
  const days = Object.fromEntries(modes.flatMap(([key]) => {
    const value = saved?.days?.[key]
    return validDate(value) ? [[key, value]] : []
  }))
  const range = validDate(saved?.range?.from) && validDate(saved?.range?.to) ? saved.range : null
  return { mode, days, range }
}

function selectedPeriod(mode, day, range) {
  if (mode === 'range') return range.from <= range.to ? range : null
  if (mode === 'week') {
    const daysFromMonday = (calendarDate(day).getUTCDay() + 6) % 7
    const monday = moveDays(day, -daysFromMonday)
    return { from: monday, to: moveDays(monday, 6) }
  }
  if (mode === 'month') {
    const date = calendarDate(day)
    date.setUTCDate(1)
    const from = dateKey(date)
    date.setUTCMonth(date.getUTCMonth() + 1, 0)
    return { from, to: dateKey(date) }
  }
  return { from: day, to: day }
}

function numericDate(value) {
  return value.split('-').reverse().join('.')
}

function numericInterval({ from, to }) {
  const start = numericDate(from)
  const end = numericDate(to)
  return from.slice(0, 4) === to.slice(0, 4)
    ? start.slice(0, 5) + ' — ' + end
    : start.slice(0, 6) + start.slice(-2) + ' — ' + end.slice(0, 6) + end.slice(-2)
}

function DateField({ name, label, value, picker, interval, onSelect, navigation, onStep, showLabel }) {
  const id = 'staff-earnings-' + name
  const caption = navigation && interval ? numericInterval(interval) : numericDate(value)
  const dateButton = <button type="button" className="staff-date-field" aria-haspopup="dialog" aria-controls="staff-date-calendar"
    aria-expanded="false" aria-labelledby={showLabel ? id + '-label ' + id + '-value' : undefined}
    aria-label={showLabel ? undefined : label + ', ' + caption}
    onClick={event => picker.current?.open({ trigger: event.currentTarget, label, value, interval, onSelect })}>
    <span className="staff-date-value" id={id + '-value'}>{caption}</span>
    <span className="staff-date-icon" aria-hidden="true" />
  </button>

  return <div className="staff-earnings-field">
    {showLabel && <span id={id + '-label'}>{label}</span>}
    {navigation ? <div className="staff-earnings-stepper" role="group" aria-label="Переключение периода">
      <button type="button" className="staff-earnings-step" aria-label={navigation.previous} onClick={() => onStep(-1)}>
        <Icon name="chevLeft" size={18} />
      </button>
      {dateButton}
      <button type="button" className="staff-earnings-step" aria-label={navigation.next} onClick={() => onStep(1)}>
        <Icon name="chevRight" size={18} />
      </button>
    </div> : dateButton}
  </div>
}

export default function WashStaffEarnings({ accruals, scope }) {
  const [today, setToday] = useState(moscowDate)
  const [selection, setSelection] = useState(() => initialSelection(scope))
  const host = useRef(null)
  const picker = useRef(null)
  const { mode, days: chosenDays, range: chosenRange } = selection
  const day = chosenDays[mode] ?? today
  const range = chosenRange ?? { from: moveDays(today, -6), to: today }
  const selected = selectedPeriod(mode, day, range)
  const entries = selected ? accruals.filter(({ date }) => date >= selected.from && date <= selected.to)
    .sort((a, b) => b.date.localeCompare(a.date) || String(b.time ?? '').localeCompare(String(a.time ?? ''))) : []
  const total = entries.reduce((sum, item) => sum + Math.round((Number(item.amount) || 0) * 100), 0) / 100

  useLayoutEffect(() => {
    saveWashStaffPreference(scope, 'earnings', selection)
  }, [scope, selection])

  useLayoutEffect(() => {
    const calendar = createDateCalendar(moscowDate(), host.current)
    picker.current = calendar
    let timer

    function refreshToday() {
      const now = Date.now()
      const currentDay = moscowDate(now)
      setToday(currentDay)
      calendar.setToday(currentDay)
      window.clearTimeout(timer)
      const nextMidnight = Date.parse(`${moveDays(currentDay, 1)}T00:00:00+03:00`)
      timer = window.setTimeout(refreshToday, Math.max(1, nextMidnight - now))
    }

    function refreshIfVisible() {
      if (document.visibilityState === 'visible') refreshToday()
    }

    refreshToday()
    window.addEventListener('focus', refreshToday)
    window.addEventListener('pageshow', refreshToday)
    document.addEventListener('visibilitychange', refreshIfVisible)
    return () => {
      picker.current = null
      calendar.destroy()
      window.clearTimeout(timer)
      window.removeEventListener('focus', refreshToday)
      window.removeEventListener('pageshow', refreshToday)
      document.removeEventListener('visibilitychange', refreshIfVisible)
    }
  }, [])

  function field(name, label, value, onSelect) {
    const navigation = periodNavigation[mode]
    return <DateField name={name} label={label} value={value} picker={picker} interval={selected} onSelect={onSelect}
      showLabel={mode === 'range'} navigation={navigation} onStep={(offset) => {
        setSelection(current => ({
          ...current, days: { ...current.days, [mode]: navigation.move(current.days[mode] ?? day, offset) },
        }))
      }} />
  }

  return <div className="staff-earnings">
    <div className="staff-earnings-modes" role="group" aria-label="Период начислений">
      {modes.map(([key, label]) => <button type="button" key={key} aria-pressed={key === mode}
        onClick={() => setSelection(current => ({ ...current, mode: key }))}>{label}</button>)}
    </div>
    {mode === 'range' ? <div className="staff-earnings-range">
      {field('from', 'Начало периода', range.from, from =>
        setSelection(current => ({ ...current, range: { ...(current.range ?? range), from } })))}
      {field('to', 'Конец периода', range.to, to =>
        setSelection(current => ({ ...current, range: { ...(current.range ?? range), to } })))}
    </div> : field('day', modes.find(([key]) => key === mode)[2], day,
      picked => setSelection(current => ({ ...current, days: { ...current.days, [mode]: picked } })))}
    {selected ? <>
      <section className="staff-earnings-summary" aria-label="Итого за период" aria-live="polite" aria-atomic="true">
        <span>Зарплата</span><strong>{money(total)}</strong>
      </section>
      <section className="staff-earnings-records" aria-labelledby="staff-earnings-records-title">
        <h2 id="staff-earnings-records-title">По услугам</h2>
        {entries.length ? <ul>{entries.map(({ id, date, time, plate, amount, orderId }) => {
          const linked = Boolean(orderId)
          const content = <>
            <strong className="staff-earnings-description">
              <span>{rowDate.format(calendarDate(date))}</span>
              {time && <span>· {time}</span>}
              {plate && <span className="staff-earnings-plate"
                style={{ '--staff-plate-width': Array.from(plate).length * .85 }}>· {plate}</span>}
              {linked && <Icon className="staff-earnings-chevron" name="chevRight" size={15} />}
            </strong>
            <strong className="staff-earnings-amount">{money(amount)}</strong>
          </>
          return <li key={id}>{linked
            ? <a className="staff-earnings-entry" href={'#staff/earnings/order/' + encodeURIComponent(orderId)}>{content}</a>
            : <div className="staff-earnings-entry">{content}</div>}</li>
        })}</ul>
          : <p className="staff-earnings-empty">За этот период начислений нет.</p>}
      </section>
    </> : <p className="staff-earnings-error" role="status">Начало периода должно быть раньше окончания или совпадать с ним.</p>}
    <div ref={host} />
  </div>
}
