import { lazy, useCallback, useEffect, useRef, useState } from 'react'
import { WASH_STAFF_ORIGIN, WASH_STAFF_RESOLVE_PATH, washStaffBranchCode, washStaffPageRoute, washStaffPath } from '../../shared/wash-staff-route.mjs'
import { requestCrm } from './data.js'
import { StaffAccessShell, StaffAccessStatus, StaffLoginForm } from './StaffAccessShell.jsx'
import { WashStaffDashboard } from './WashStaffWorkspace.jsx'
import useWashStaffSnapshot, { isWashStaffSnapshot } from './useWashStaffSnapshot.js'
import { saveWashStaffBranch } from './wash-staff-branch-selection.js'

const DetailingInspectionDevice = lazy(() => import('./DetailingInspectionDevice.jsx'))

function StaffBranchSelection() {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(null)

  useEffect(() => () => pending.current?.abort(), [])

  async function selectBranch(event) {
    event.preventDefault()
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    try {
      const { branchId } = await requestCrm(WASH_STAFF_RESOLVE_PATH, {
        method: 'POST', body: { code: code.trim() }, signal: controller.signal,
      })
      if (controller.signal.aborted) return
      const destination = typeof branchId === 'string' && washStaffPath(branchId)
      if (!destination || !washStaffPageRoute.test(destination)) throw new Error()
      saveWashStaffBranch(branchId)
      window.location.replace(destination)
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason.status ? reason.message : 'Не удалось открыть филиал. Попробуйте ещё раз.')
    } finally {
      pending.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <StaffAccessShell title="Вход" updateBlocked={busy || Boolean(code)}>
    <form className="staff-access-form" onSubmit={selectBranch} aria-busy={busy}>
      <label>Код филиала
        <input type="text" name="branch-code" value={code} onChange={(event) => setCode(event.target.value)}
          autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-describedby="staff-branch-hint"
          maxLength={36} required disabled={busy} />
      </label>
      <p className="staff-access-hint" id="staff-branch-hint">Код филиала можно получить у управляющего.</p>
      {error && <p className="staff-access-error" role="alert">{error}</p>}
      <button className="staff-access-submit" type="submit" disabled={busy}>
        {busy ? 'Проверяем…' : 'Продолжить'}
      </button>
    </form>
  </StaffAccessShell>
}

function AuthorizedStaff({ branchId, endpoint, initialSnapshot, onSessionLost, onLogout, logoutBusy, logoutError }) {
  const staff = useWashStaffSnapshot({ initialSnapshot, endpoint, onSessionLost })
  const branch = staff.snapshot?.branch ?? initialSnapshot.branch
  const expireSession = useCallback((reason) => {
    if (reason.status === 401) onSessionLost(reason)
  }, [onSessionLost])
  return <WashStaffDashboard {...staff} photoEndpoint={endpoint} requestEndpoint={endpoint + '/session'}
    workplacesEndpoint={endpoint + '/workplaces'} onSessionLost={expireSession}
    branch={{ ...branch, id: branchId, name: branch?.name ?? 'Филиал' }}
    onLogout={onLogout} logoutBusy={logoutBusy} logoutError={logoutError} />
}

function StaffBranchAccess({ branchId, inspectionApiBase }) {
  const endpoint = '/api/wash-staff/' + branchId
  const canChangeBranch = window.location.origin === WASH_STAFF_ORIGIN
  const [gate, setGate] = useState({ status: 'checking' })
  const [recheck, setRecheck] = useState(0)
  const [operation, setOperation] = useState('')
  const [error, setError] = useState('')
  const currentOperation = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    async function checkSession() {
      try {
        const snapshot = await requestCrm(endpoint + '/session', { cache: 'no-store', signal: controller.signal })
        if (controller.signal.aborted) return
        if (isWashStaffSnapshot(snapshot)) {
          saveWashStaffBranch(branchId)
          setGate({ status: 'authorized', snapshot })
        } else setGate({ status: 'offline' })
      } catch (reason) {
        if (controller.signal.aborted) return
        setGate({ status: reason.status === 401 ? 'login' : reason.status === 403 || reason.status === 404 ? 'denied' : 'offline' })
      }
    }
    void checkSession()
    return () => controller.abort()
  }, [branchId, endpoint, recheck])

  useEffect(() => () => currentOperation.current?.abort(), [])

  const endSession = useCallback((reason) => {
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname + window.location.search)
    setError(reason?.status === 401 ? 'Сессия истекла. Войдите снова.' : '')
    setGate({ status: reason && reason.status !== 401 ? 'denied' : 'login' })
  }, [])

  function retrySession() {
    setError('')
    setGate({ status: 'checking' })
    setRecheck(value => value + 1)
  }

  async function authenticate(phone, pin, signal) {
    const snapshot = await requestCrm(endpoint + '/login', { method: 'POST', body: { phone, pin }, signal })
    if (signal?.aborted) return
    if (!isWashStaffSnapshot(snapshot)) throw new Error('Не удалось загрузить кабинет. Попробуйте ещё раз.')
    saveWashStaffBranch(branchId)
    setGate({ status: 'authorized', snapshot })
  }

  async function login(event) {
    event.preventDefault()
    if (currentOperation.current) return
    const values = new FormData(event.currentTarget)
    const phone = String(values.get('phone') ?? '').trim()
    const pin = String(values.get('pin') ?? '')
    const controller = new AbortController()
    currentOperation.current = controller
    setOperation('login')
    setError('')
    try {
      await authenticate(phone, pin, controller.signal)
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason.status === 401
        ? 'Неверный номер телефона или пароль. Проверьте код филиала.' : reason.message)
    } finally {
      if (currentOperation.current === controller) currentOperation.current = null
      if (!controller.signal.aborted) setOperation('')
    }
  }

  async function logout() {
    if (currentOperation.current) return
    const controller = new AbortController()
    currentOperation.current = controller
    setOperation('logout')
    setError('')
    try {
      await requestCrm(endpoint + '/logout', { method: 'POST', body: {}, signal: controller.signal })
      if (!controller.signal.aborted) endSession()
    } catch (reason) {
      if (controller.signal.aborted) return
      if (reason.status === 401) endSession()
      else setError('Не удалось выйти. Попробуйте ещё раз.')
    } finally {
      if (currentOperation.current === controller) currentOperation.current = null
      if (!controller.signal.aborted) setOperation('')
    }
  }

  function changeBranch(event) {
    event.preventDefault()
    saveWashStaffBranch(null)
    window.location.replace('/')
  }

  if (gate.status === 'authorized') return <AuthorizedStaff branchId={branchId} endpoint={endpoint} initialSnapshot={gate.snapshot}
    onSessionLost={endSession} onLogout={logout} logoutBusy={operation === 'logout'} logoutError={error} />

  const branchLink = canChangeBranch && gate.status !== 'checking' && !operation &&
    <a className="staff-text-button staff-access-switch" href="/" onClick={changeBranch}>Сменить филиал</a>
  if (inspectionApiBase && gate.status === 'login') {
    return <DetailingInspectionDevice apiBase={inspectionApiBase} branchEnterprise="service"
      loginEmployee={authenticate} branchLink={branchLink} />
  }

  return <StaffAccessShell title={gate.status === 'login' ? 'Вход' : 'Кабинет исполнителя'} state={gate.status}
    updateBlocked={gate.status === 'checking' || Boolean(operation)}>
    {gate.status === 'login' ? <>
      <p className="staff-access-hint">Код филиала {washStaffBranchCode(branchId)}</p>
      <StaffLoginForm credential="pin" busy={operation === 'login'} error={error} onSubmit={login} />
    </>
      : <StaffAccessStatus status={gate.status} onRetry={retrySession} />}
    {branchLink}
  </StaffAccessShell>
}

export default function WashStaffAccess({ branchId, inspectionApiBase }) {
  return branchId ? <StaffBranchAccess key={branchId} branchId={branchId} inspectionApiBase={inspectionApiBase} /> : <StaffBranchSelection />
}
