import { useEffect, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { requestCrm, STATUS } from './data.js'
import { detailingStaffFinancePeriod, detailingStaffMoscowDay, shiftDetailingStaffFinancePeriod } from './detailing-staff-finance-period.js'
import { formatDetailingStaffDateRange, formatDetailingStaffTime, formatDetailingStaffWeekday } from './detailing-staff-i18n.js'

const weekDays = Array.from({ length: 7 }, (_, index) => index)

function StaffScheduleWeek({ from, today, schedule, language, text }) {
  return <div className="detailing-staff-schedule-week">
    {weekDays.map((offset) => {
      const day = shiftDetailingStaffFinancePeriod('day', from, offset)
      const nextDay = shiftDetailingStaffFinancePeriod('day', day, 1)
      const opensAt = Date.parse(`${day}T00:00:00+03:00`)
      const closesAt = Date.parse(`${nextDay}T00:00:00+03:00`)
      const shifts = schedule.shifts.filter(({ startsAt, endsAt }) => Date.parse(startsAt) < closesAt && Date.parse(endsAt) > opensAt)
      return <section className="staff-panel detailing-staff-schedule-day" key={day} aria-label={formatDetailingStaffWeekday(day, language)}>
        <header>
          <h2><time dateTime={day} aria-current={day === today ? 'date' : undefined}>{formatDetailingStaffWeekday(day, language)}</time></h2>
          {day === today && <span className="detailing-staff-today">{text.today}</span>}
        </header>
        {shifts.length > 0 && <div className="detailing-staff-schedule-group">
          <h3>{text.shifts}</h3>
          <ul aria-label={text.shifts}>
            {shifts.map(({ id, startsAt, endsAt, status }) => {
              const start = new Date(Math.max(Date.parse(startsAt), opensAt)).toISOString()
              const end = new Date(Math.min(Date.parse(endsAt), closesAt)).toISOString()
              return <li key={id}>
                <div className="detailing-staff-schedule-row">
                  <strong><time dateTime={start}>{formatDetailingStaffTime(start, language)}</time>{'–'}<time dateTime={end}>{formatDetailingStaffTime(end, language)}</time></strong>
                  <span className="staff-status" data-wash-order-tone={status === 'worked' ? 'green' : STATUS[status]?.[1]}>
                    {text.shiftStatuses[status] ?? text.shift}
                  </span>
                </div>
              </li>
            })}
          </ul>
        </div>}
        {shifts.length === 0 && <p className="detailing-staff-muted detailing-staff-empty">{text.noScheduleDay}</p>}
      </section>
    })}
  </div>
}

export default function DetailingStaffSchedule({ endpoint, revision, from, onWeekChange, language, text }) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null)
  const today = detailingStaffMoscowDay()
  const currentWeek = detailingStaffFinancePeriod('week', today).from
  const { to } = detailingStaffFinancePeriod('week', from)
  const query = endpoint + '/schedule?' + new URLSearchParams({ from, to })
  const key = JSON.stringify([query, revision, attempt])
  const displayed = result?.key === key ? result : null

  useEffect(() => {
    let active
    function load() {
      active?.abort()
      const controller = new AbortController()
      active = controller
      requestCrm(query, { signal: controller.signal, cache: 'no-store' }).then((schedule) => {
        if (!controller.signal.aborted) setResult({ key, schedule })
      }).catch(() => {
        if (!controller.signal.aborted) setResult({ key, error: true })
      })
    }
    load()
    window.addEventListener('focus', load)
    return () => {
      active?.abort()
      window.removeEventListener('focus', load)
    }
  }, [key, query])

  return <div className="detailing-staff-schedule">
    <div className="staff-panel detailing-staff-info detailing-staff-period" role="group" aria-label={text.selectedPeriod}>
      <div className="detailing-staff-period-navigation">
        <button className="staff-icon-button" type="button" aria-label={text.previousPeriod}
          onClick={() => onWeekChange(shiftDetailingStaffFinancePeriod('week', from, -1))}><Icon name="chevLeft" size={19} /></button>
        <output aria-live="polite">{formatDetailingStaffDateRange(from, to, language, 'week')}</output>
        <button className="staff-icon-button" type="button" aria-label={text.nextPeriod}
          onClick={() => onWeekChange(shiftDetailingStaffFinancePeriod('week', from, 1))}><Icon name="chevRight" size={19} /></button>
      </div>
      {from !== currentWeek && <button className="staff-text-button" type="button" onClick={() => onWeekChange(currentWeek)}>{text.backToToday}</button>}
    </div>
    {displayed?.schedule ? <StaffScheduleWeek from={from} today={today} schedule={displayed.schedule} language={language} text={text} />
      : displayed?.error ? <div className="staff-panel detailing-staff-info">
        <p className="staff-access-error" role="alert">{text.scheduleError}</p>
        <button className="staff-text-button" type="button" onClick={() => setAttempt((value) => value + 1)}>{text.retry}</button>
      </div> : <p className="staff-panel staff-note" role="status">{text.scheduleLoading}</p>}
  </div>
}
