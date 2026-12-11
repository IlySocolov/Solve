import { lazy, useCallback, useEffect, useState } from 'react'
import { WASH_STAFF_ORIGIN, washStaffPath } from '../../shared/wash-staff-route.mjs'
import { requestCrm, shortDate, STATUS } from './data.js'
import BranchWorkplaces from './BranchWorkplaces.jsx'
import { StaffAccessShell, StaffAccessStatus } from './StaffAccessShell.jsx'
import useWashLiveUpdates from './useWashLiveUpdates.js'
import { saveWashStaffBranch } from './wash-staff-branch-selection.js'

const DetailingInspectionDevice = lazy(() => import('./DetailingInspectionDevice.jsx'))

function isEmployeeSession(snapshot) {
  return Boolean(snapshot?.employee?.id && Array.isArray(snapshot.orders))
}

export default function DetailingStaffAccess({ branchId, apiBase }) {
  const endpoint = `/api${washStaffPath(branchId)}`
  const [session, setSession] = useState(null)
  const [phase, setPhase] = useState('checking')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [workplacesOpen, setWorkplacesOpen] = useState(false)
  const branchLink = window.location.origin === WASH_STAFF_ORIGIN &&
    <a className="staff-text-button staff-access-switch" href="/" onClick={() => saveWashStaffBranch(null)}>Сменить филиал</a>

  useEffect(() => {
    if (phase === 'authorized') saveWashStaffBranch(branchId)
  }, [branchId, phase])

  const acceptSession = useCallback((snapshot) => {
    if (!isEmployeeSession(snapshot)) return
    setSession(snapshot)
    setPhase('authorized')
    setError('')
  }, [])

  const sessionError = useCallback((reason) => {
    if (reason.status === 401 || reason.status === 403 || reason.status === 404) {
      setSession(null)
      setWorkplacesOpen(false)
      setPhase(reason.status === 401 ? 'guest' : 'denied')
      setError('')
    } else {
      setPhase((current) => current === 'authorized' ? current : 'offline')
      setError(reason.message)
    }
  }, [])

  useEffect(() => {
    const request = new AbortController()
    requestCrm(`${endpoint}/session`, { signal: request.signal, cache: 'no-store' }).then((snapshot) => {
      if (request.signal.aborted) return
      if (!isEmployeeSession(snapshot)) throw new Error('Сервис не вернул данные сотрудника.')
      acceptSession(snapshot)
    }).catch((reason) => { if (!request.signal.aborted) sessionError(reason) })
    return () => request.abort()
  }, [acceptSession, endpoint, revision, sessionError])

  useWashLiveUpdates(phase === 'authorized', acceptSession, {
    snapshotPath: `${endpoint}/session`, streamPath: `${endpoint}/stream`, streamSnapshot: isEmployeeSession, onError: sessionError,
  })

  async function loginEmployee(phone, pin) {
    const snapshot = await requestCrm(`${endpoint}/login`, { method: 'POST', body: { phone, pin } })
    if (!isEmployeeSession(snapshot)) throw new Error('Сервис не вернул данные сотрудника.')
    acceptSession(snapshot)
  }

  async function logout() {
    if (busy) return
    setBusy(true)
    try {
      await requestCrm(`${endpoint}/logout`, { method: 'POST' })
      setSession(null)
      setWorkplacesOpen(false)
      setPhase('guest')
      setError('')
    } catch (reason) { sessionError(reason) }
    finally { setBusy(false) }
  }

  if (phase === 'guest') return <DetailingInspectionDevice apiBase={apiBase} loginEmployee={loginEmployee} branchLink={branchLink} />
  if (!session) return <StaffAccessShell title="Кабинет сотрудника" state={phase}>
    <StaffAccessStatus status={phase} onRetry={() => {
      setPhase('checking')
      setRevision((value) => value + 1)
    }} />
    {branchLink}
  </StaffAccessShell>

  if (workplacesOpen) return <StaffAccessShell title="Посты" state="authorized" updateBlocked={busy}>
    <button type="button" className="staff-text-button" onClick={() => setWorkplacesOpen(false)}>К нарядам</button>
    <BranchWorkplaces endpoint={endpoint + '/workplaces'} compact showHeading={false} />
  </StaffAccessShell>

  return <StaffAccessShell title="Мои наряды" state="authorized" updateBlocked={busy}>
    <div className="staff-access-retry">
      <p className="staff-access-message">{session.employee.name} · {session.branch.name}</p>
      <button type="button" className="staff-text-button" onClick={() => setWorkplacesOpen(true)}>Посты</button>
      {error && <p className="staff-access-error" role="alert">{error}</p>}
      {session.orders.length ? <ul className="staff-orders" aria-label="Назначенные наряды">
        {session.orders.map((order) => <li className="staff-panel staff-order-card" key={order.id}>
          <strong>{order.vehicle || 'Автомобиль'} · № {order.number}</strong>
          <div className="staff-order-card-footer">
            <span>{order.plate || 'Без госномера'}</span>
            <span className="staff-status" data-wash-order-tone={STATUS[order.status]?.[1]}>{STATUS[order.status]?.[0] ?? order.status}</span>
          </div>
          {order.promisedAt && <small>Готовность {shortDate(order.promisedAt)}</small>}
        </li>)}
      </ul> : <p className="staff-access-message">Активных назначенных нарядов пока нет.</p>}
      <button type="button" className="staff-text-button" onClick={logout} disabled={busy}>Выйти</button>
      {branchLink}
    </div>
  </StaffAccessShell>
}
