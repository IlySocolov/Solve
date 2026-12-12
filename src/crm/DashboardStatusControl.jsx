import { useState } from 'react'
import Icon from '../components/Icon.jsx'
import { dashboardStatuses } from './dashboardStatuses.js'
import './dashboard-status-control.css'

export function DashboardStatusControl({ dashboard, item }) {
  if (!dashboard || !item?.itemId) return null
  return <StatusSelect key={`${item.source}:${item.itemId}`} dashboard={dashboard} item={item} />
}

export function DashboardStatusBadge({ status, className }) {
  const label = dashboardStatuses.find(([key]) => key === status)?.[1]
  if (!label) return null
  return <span className={['dashboard-status-badge', className].filter(Boolean).join(' ')} data-status={status}>
    <span className="dashboard-status-dot" aria-hidden="true" />{label}
  </span>
}

function StatusSelect({ dashboard, item }) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const status = dashboard.items.find((entry) => entry.source === item.source && entry.itemId === item.itemId)?.status ?? ''
  const label = dashboardStatuses.find(([key]) => key === status)?.[1] ?? 'Статус'

  async function change(value) {
    setError('')
    setPending(true)
    try { await dashboard.setStatus(item, value || null) }
    catch (reason) { setError(reason.message || 'Не удалось сохранить статус.') }
    finally { setPending(false) }
  }

  return <span className="dashboard-status-control">
    <label className="dashboard-status-select" data-status={status || undefined}>
      <span className="dashboard-status-dot" aria-hidden="true" />
      <span aria-hidden="true">{label}</span>
      <Icon name="chevDown" size={13} />
      <select aria-label={`Статус · ${item.title || 'обращение'}`} value={status}
        disabled={pending || !dashboard.canWrite} onChange={(event) => void change(event.target.value)}>
        <option value="">{status ? 'Снять статус' : 'Без статуса'}</option>
        {dashboardStatuses.map(([value, name]) => <option key={value} value={value} data-status={value}>{name}</option>)}
      </select>
    </label>
    {error && <span className="dashboard-status-error" role="alert">{error}</span>}
  </span>
}
