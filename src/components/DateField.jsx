import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Icon from './Icon.jsx'
import './date-field.css'

const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
const moscow = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short',
})
const monthLabel = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', month: 'long', year: 'numeric' })
const dayLabel = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', dateStyle: 'full' })
const pad = (number) => String(number).padStart(2, '0')
const hours = Array.from({ length: 24 }, (_, hour) => pad(hour))
const minutes = Array.from({ length: 60 }, (_, minute) => pad(minute))

function calendarDays(month) {
  const first = new Date(`${month}-01T12:00:00Z`)
  const offset = (first.getUTCDay() + 6) % 7
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(first)
    date.setUTCDate(index - offset + 1)
    return { date, iso: date.toISOString().slice(0, 10) }
  })
}

function placeDatePopover(panel, trigger) {
  const viewport = window.visualViewport
  const left = viewport?.offsetLeft ?? 0
  const top = viewport?.offsetTop ?? 0
  const right = left + (viewport?.width ?? document.documentElement.clientWidth)
  const bottom = top + (viewport?.height ?? window.innerHeight)
  const gutter = 8
  const anchor = trigger.getBoundingClientRect()

  panel.style.maxWidth = `${right - left - 2 * gutter}px`
  panel.style.maxHeight = `${bottom - top - 2 * gutter}px`
  const { offsetWidth: width, offsetHeight: height } = panel
  const below = anchor.bottom + gutter
  const above = anchor.top - height - gutter
  panel.style.left = `${Math.max(left + gutter, Math.min(anchor.left, right - width - gutter))}px`
  panel.style.top = `${Math.max(top + gutter, Math.min(below + height <= bottom - gutter ? below : above, bottom - height - gutter))}px`
}

export default function DateField({
  type = 'date', value = '', onChange, disabled, required, min, max, presets,
  commitOnDaySelect = false, iconOnly = false, isTimeAllowed, minuteStep = 1, extraTimes, 'aria-label': label,
}) {
  const id = useId()
  const trigger = useRef(null)
  const panel = useRef(null)
  const [open, setOpen] = useState(false)
  const [day, setDay] = useState('')
  const [clock, setClock] = useState('00:00')
  const [month, setMonth] = useState('')
  const dateEnabled = type !== 'time'
  const timeEnabled = type !== 'date'
  const dateTime = type === 'datetime-local'
  const immediate = commitOnDaySelect && type === 'date'
  const today = moscow.format(new Date()).slice(0, 10)
  const candidate = dateTime ? `${day}T${clock}` : dateEnabled ? day : clock
  const calendar = month ? calendarDays(month) : []
  const allowedMinutes = useMemo(() => timeEnabled && (minuteStep > 1 || isTimeAllowed) && hours.map((hour) =>
    minutes.filter((minute) => {
      const time = hour + ':' + minute
      return (Number(minute) % minuteStep === 0 || extraTimes?.includes(time)) && (!isTimeAllowed || isTimeAllowed(time))
    })), [timeEnabled, minuteStep, extraTimes, isTimeAllowed])
  const hour = clock.slice(0, 2)
  const selectedMinutes = allowedMinutes ? allowedMinutes[Number(hour)] : minutes
  const savedClock = value && (dateTime ? value.slice(11, 16) : value)
  const keepSavedClock = minuteStep > 1 && clock === savedClock && (!dateTime || day === value.slice(0, 10))
  const validClock = !allowedMinutes || selectedMinutes.includes(clock.slice(3))
  const displayed = dateEnabled && value
    ? `${value.slice(0, 10).split('-').reverse().join('.')}${timeEnabled ? ' ' + value.slice(11, 16) : ''}`
    : value

  function close() {
    if (panel.current.matches(':popover-open')) panel.current.hidePopover()
  }

  useLayoutEffect(() => {
    if (!open) return
    const viewport = window.visualViewport
    let frame
    function place() {
      if (panel.current?.matches(':popover-open')) placeDatePopover(panel.current, trigger.current)
    }
    function schedule() {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(place)
    }
    place()
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    viewport?.addEventListener('resize', schedule)
    viewport?.addEventListener('scroll', schedule)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      viewport?.removeEventListener('resize', schedule)
      viewport?.removeEventListener('scroll', schedule)
    }
  }, [open])

  function workingClock(time) {
    if (!allowedMinutes || allowedMinutes[Number(time.slice(0, 2))]?.includes(time.slice(3))) return time
    const validTimes = hours.flatMap((option, index) => allowedMinutes[index].map((minute) => option + ':' + minute))
    return validTimes.find((option) => option >= time) ?? validTimes[0] ?? time
  }

  function changeHour(next) {
    const minute = clock.slice(3)
    const choices = allowedMinutes ? allowedMinutes[Number(next)] : minutes
    setClock(next + ':' + (choices.includes(minute) ? minute : choices[0]))
  }

  function toggle() {
    if (panel.current.matches(':popover-open')) {
      close()
      return
    }
    const [currentDay, currentClock] = moscow.format(new Date()).split(' ')
    const initialDay = dateEnabled && value ? value.slice(0, 10) : currentDay
    const initialClock = timeEnabled && value ? (dateTime ? value.slice(11, 16) : value) : currentClock
    setDay(initialDay)
    setClock(minuteStep > 1 && savedClock ? savedClock : workingClock(initialClock))
    setMonth(initialDay.slice(0, 7))
    panel.current.showPopover()
    placeDatePopover(panel.current, trigger.current)
  }

  function moveMonth(offset) {
    const date = new Date(`${month}-01T12:00:00Z`)
    date.setUTCMonth(date.getUTCMonth() + offset)
    setMonth(date.toISOString().slice(0, 7))
  }

  function useToday() {
    const [date, time] = moscow.format(new Date()).split(' ')
    setDay(date)
    setMonth(date.slice(0, 7))
    if (timeEnabled) setClock(workingClock(time))
  }

  function submit(next) {
    onChange(next)
    close()
    trigger.current.focus()
  }

  return (
    <div className="crm-date-field">
      <button type="button" ref={trigger} className={`crm-date-trigger${iconOnly ? ' crm-date-trigger-icon' : ''}`}
        onClick={toggle} aria-label={label} title={iconOnly ? label : undefined}
        aria-expanded={open} aria-controls={id} aria-haspopup="dialog" disabled={disabled}>
        {!iconOnly && <span className={value ? undefined : 'crm-date-placeholder'}>
          {displayed || (dateTime ? 'дд.мм.гггг  чч:мм' : dateEnabled ? 'дд.мм.гггг' : 'чч:мм')}
        </span>}
        <Icon name={dateEnabled ? 'calendar' : 'clock'} size={17} />
      </button>
      <div ref={panel} id={id} popover="auto" className="crm-date-popover" role="dialog" aria-label={label || 'Выбор даты и времени'}
        onToggle={(event) => setOpen(event.newState === 'open')}>
        {dateEnabled && month && (
          <>
            <div className="crm-date-nav">
              <button type="button" aria-label="Предыдущий месяц" onClick={() => moveMonth(-1)}><Icon name="chevLeft" size={19} /></button>
              <strong aria-live="polite">{monthLabel.format(new Date(`${month}-01T12:00:00Z`))}</strong>
              <button type="button" aria-label="Следующий месяц" onClick={() => moveMonth(1)}><Icon name="chevRight" size={19} /></button>
            </div>
            <div className="crm-date-days">
              {weekdays.map((weekday) => <span key={weekday} aria-hidden="true">{weekday}</span>)}
              {calendar.map(({ date, iso }) => (
                <button key={iso} type="button" onClick={() => {
                  if (immediate) submit(iso)
                  else {
                    if (dateTime && minuteStep > 1 && iso !== value.slice(0, 10)) setClock(workingClock(clock))
                    setDay(iso)
                    setMonth(iso.slice(0, 7))
                  }
                }}
                  aria-label={dayLabel.format(date)} aria-pressed={iso === day}
                  data-outside={iso.slice(0, 7) !== month} data-today={iso === today}
                  disabled={(min && iso < min.slice(0, 10)) || (max && iso > max.slice(0, 10))}>
                  {date.getUTCDate()}
                </button>
              ))}
            </div>
          </>
        )}
        {timeEnabled && (
          <div className="crm-date-clock">
            <label>Часы
              <select value={hour} onChange={(event) => changeHour(event.target.value)}>
                {keepSavedClock && allowedMinutes && !selectedMinutes.length && <option hidden>{hour}</option>}
                {hours.filter((_, index) => !allowedMinutes || allowedMinutes[index].length).map((option) => <option key={option}>{option}</option>)}
              </select>
            </label>
            <label>Минуты
              <select value={clock.slice(3)} onChange={(event) => setClock(clock.slice(0, 3) + event.target.value)}>
                {keepSavedClock && !validClock && <option hidden>{clock.slice(3)}</option>}
                {selectedMinutes.map((option) => <option key={option}>{option}</option>)}
              </select>
            </label>
          </div>
        )}
        {presets?.length > 0 && (
          <div className="crm-date-presets">
            {presets.map((preset) => (
              <button key={preset.id} type="button" className="btn ghost" aria-pressed={preset.selected}
                onClick={() => { preset.onSelect(); close(); trigger.current.focus() }}>{preset.label}</button>
            ))}
          </div>
        )}
        {!immediate && <div className="crm-date-actions">
          {!required && <button type="button" className="btn ghost" onClick={() => submit('')}>Очистить</button>}
          <button type="button" className="btn ghost" onClick={useToday}>{dateEnabled ? 'Сегодня' : 'Сейчас'}</button>
          <button type="button" className="btn solid" onClick={() => submit(candidate)}
            disabled={!candidate || (min && candidate < min) || (max && candidate > max) || (timeEnabled && !validClock && !keepSavedClock)}>Выбрать</button>
        </div>}
      </div>
    </div>
  )
}
