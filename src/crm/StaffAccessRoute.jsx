import { lazy, useEffect, useState } from 'react'
import { washStaffPath } from '../../shared/wash-staff-route.mjs'
import { requestCrm } from './data.js'
import { StaffAccessShell, StaffAccessStatus } from './StaffAccessShell.jsx'

const WashStaffAccess = lazy(() => import('./WashStaffAccess.jsx'))
const DetailingStaffAccess = lazy(() => import('./DetailingStaffAccess.jsx'))

export default function StaffAccessRoute({ branchId }) {
  const [access, setAccess] = useState({ status: 'checking' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const request = new AbortController()
    requestCrm(`/api${washStaffPath(branchId)}/access`, { signal: request.signal, cache: 'no-store' })
      .then(({ enterprise, apiBase }) => {
        if (request.signal.aborted) return
        if (enterprise === 'wash' || enterprise === 'service' || (enterprise === 'detailing' && apiBase)) {
          setAccess({ enterprise, apiBase })
        } else setAccess({ status: 'denied' })
      }).catch((error) => {
        if (request.signal.aborted) return
        // The existing staff login also works against servers that predate discovery.
        if (error.status === 404) setAccess({ enterprise: 'wash' })
        else setAccess({ status: error.status === 403 ? 'denied' : 'offline' })
      })
    return () => request.abort()
  }, [branchId, attempt])

  if (access.enterprise === 'wash' || access.enterprise === 'service') return <WashStaffAccess branchId={branchId}
    inspectionApiBase={access.enterprise === 'service' ? access.apiBase : undefined} />
  if (access.enterprise === 'detailing') return <DetailingStaffAccess branchId={branchId} apiBase={access.apiBase} />
  return <StaffAccessShell title="Кабинет сотрудника" state={access.status}>
    <StaffAccessStatus status={access.status} onRetry={() => {
      setAccess({ status: 'checking' })
      setAttempt((previous) => previous + 1)
    }} />
  </StaffAccessShell>
}
