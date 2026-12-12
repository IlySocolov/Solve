import { lazy, useCallback, useEffect, useState } from 'react'
import { WASH_STAFF_ORIGIN, washStaffPath } from '../../shared/wash-staff-route.mjs'
import { requestCrm } from './data.js'
import DetailingStaffWorkspace from './DetailingStaffWorkspace.jsx'
import { detailingStaffText, getDetailingStaffLanguage } from './detailing-staff-i18n.js'
import { StaffAccessShell, StaffAccessStatus } from './StaffAccessShell.jsx'
import useWashLiveUpdates from './useWashLiveUpdates.js'
import { saveWashStaffBranch } from './wash-staff-branch-selection.js'

const DetailingInspectionDevice = lazy(() => import('./DetailingInspectionDevice.jsx'))
const languageKey = 'solve:detailing-staff-language'

function readLanguage() {
  try { return getDetailingStaffLanguage(window.localStorage.getItem(languageKey)).id }
  catch { return 'ru' }
}

function isEmployeeSession(snapshot) {
  return Boolean(snapshot?.employee?.id && Array.isArray(snapshot.orders))
}

export default function DetailingStaffAccess({ branchId, apiBase }) {
  const endpoint = `/api${washStaffPath(branchId)}`
  const [session, setSession] = useState(null)
  const [phase, setPhase] = useState('checking')
  const [hasError, setHasError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [language, setLanguage] = useState(readLanguage)
  const text = detailingStaffText(language)
  const branchLink = window.location.origin === WASH_STAFF_ORIGIN &&
    <a className="staff-text-button staff-access-switch" href="/" onClick={() => saveWashStaffBranch(null)}>{text.changeBranch}</a>

  useEffect(() => {
    if (phase === 'authorized') saveWashStaffBranch(branchId)
  }, [branchId, phase])

  const acceptSession = useCallback((snapshot) => {
    if (!isEmployeeSession(snapshot)) return
    setSession(snapshot)
    setPhase('authorized')
    setHasError(false)
  }, [])

  const sessionError = useCallback((reason) => {
    if (reason.status === 401 || reason.status === 403 || reason.status === 404) {
      setSession(null)
      setPhase(reason.status === 401 ? 'guest' : 'denied')
      setHasError(false)
    } else {
      setPhase((current) => current === 'authorized' ? current : 'offline')
      setHasError(true)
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
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
      setSession(null)
      setPhase('guest')
      setHasError(false)
    } catch (reason) { sessionError(reason) }
    finally { setBusy(false) }
  }

  function chooseLanguage(value) {
    const next = getDetailingStaffLanguage(value).id
    setLanguage(next)
    try { window.localStorage.setItem(languageKey, next) } catch { /* Preference remains active in this session. */ }
  }

  if (phase === 'guest') return <DetailingInspectionDevice apiBase={apiBase} loginEmployee={loginEmployee} branchLink={branchLink}
    loginLanguage={language} loginLabels={text} />
  if (!session) return <StaffAccessShell title={text.staffAccount} state={phase} lang={language} brandLabel={text.employee}>
    <StaffAccessStatus status={phase} labels={text} onRetry={() => {
      setPhase('checking')
      setRevision((value) => value + 1)
    }} />
    {branchLink}
  </StaffAccessShell>

  return <DetailingStaffWorkspace session={session} endpoint={endpoint} language={language} onLanguageChange={chooseLanguage}
    onLogout={logout} logoutBusy={busy} hasError={hasError} branchLink={branchLink} />
}
