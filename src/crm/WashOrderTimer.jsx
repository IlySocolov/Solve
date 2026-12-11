import { useEffect, useState } from 'react'
import { formatWashDuration, hasWashWorkPlan, washWorkMinutes } from '../../shared/wash-booking.mjs'
import { moscowDate } from './data.js'

const clock = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit' })
const nextDayClock = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
})

function elapsedTime(milliseconds) {
  const seconds = Math.ceil(Math.max(0, milliseconds) / 1000)
  const hours = Math.floor(seconds / 3600)
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60].map(value => String(value).padStart(2, '0'))
  if (hours) parts.unshift(String(hours))
  return parts.join(':')
}

export default function WashOrderTimer({ order }) {
  const [now, setNow] = useState(Date.now)
  const started = Date.parse(order.startedAt)
  const completed = Date.parse(order.completedAt ?? order.deliveredAt)
  const finished = Number.isFinite(completed)
  const stopped = finished || ['ready', 'closed', 'delivered', 'cancelled'].includes(order.status)
  const duration = washWorkMinutes(order.items ?? []) * 60_000
  const planned = hasWashWorkPlan(order.items) ? started + duration : NaN

  useEffect(() => {
    if (stopped || !Number.isFinite(planned) || duration === 0) return
    const tick = () => setNow(Date.now())
    tick()
    const timer = window.setInterval(tick, 1000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [duration, planned, stopped])

  if (!Number.isFinite(started)) return null
  const plannedDate = Number.isFinite(planned) ? new Date(planned) : null
  const running = duration > 0 && plannedDate
  const overdue = Boolean(running && !stopped && planned < now)
  const progress = stopped || overdue ? 1 : (running ? Math.max(0, (now - started) / duration) : 0)

  return <aside className="crm-panel wash-order-timer" aria-label="Время выполнения" data-overdue={overdue || undefined}>
    <dl className="wash-order-timer-times">
      <div><dt>Начало</dt><dd><time dateTime={order.startedAt}>{clock.format(started)}</time></dd></div>
      {stopped ? <div className="wash-order-timer-result">
        <dt>{order.status === 'cancelled' ? 'Заказ отменён' : 'Работы завершены'}</dt>
        <dd>{finished && <strong><time dateTime={new Date(completed).toISOString()}>
          {(moscowDate(started) === moscowDate(completed) ? clock : nextDayClock).format(completed)}
        </time></strong>}</dd>
      </div> : plannedDate && <div className="wash-order-timer-result">
        <dt>{running ? (overdue ? 'Сверх плана' : 'Осталось') : 'Длительность'}</dt>
        <dd><strong role={running ? 'timer' : undefined}>
          {running ? elapsedTime(Math.abs(planned - now)) : formatWashDuration(0)}
        </strong></dd>
      </div>}
      {plannedDate && <div className="wash-order-timer-end"><dt>Конец</dt><dd><time dateTime={plannedDate.toISOString()}>
        {clock.format(plannedDate)}
      </time></dd></div>}
    </dl>
    {running && <div className="wash-order-timer-track" role="progressbar" aria-label="Выполнение по плану"
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
      <span style={{ '--wash-order-progress': progress }} />
    </div>}
  </aside>
}
