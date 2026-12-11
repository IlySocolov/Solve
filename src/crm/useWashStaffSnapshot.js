import { useCallback, useEffect, useState } from 'react'
import useWashLiveUpdates from './useWashLiveUpdates.js'

export function isWashStaffSnapshot(payload) {
  return Boolean(payload?.employee?.id && Array.isArray(payload?.orders) && Array.isArray(payload?.accruals))
}

export default function useWashStaffSnapshot({ initialSnapshot = null, endpoint, onSessionLost } = {}) {
  const [snapshot, setSnapshot] = useState(initialSnapshot)
  const [connection, setConnection] = useState(() => navigator.onLine ? (initialSnapshot ? 'online' : 'loading') : 'offline')
  const [reloadKey, setReloadKey] = useState(0)

  const acceptSnapshot = useCallback((data) => {
    if (!isWashStaffSnapshot(data)) {
      setConnection('offline')
      return
    }
    setSnapshot(data)
    setConnection('online')
  }, [])

  const showError = useCallback((error) => {
    if ([401, 403, 404].includes(error.status)) {
      setSnapshot(null)
      setConnection('denied')
      onSessionLost?.(error)
    } else {
      setConnection('offline')
    }
  }, [onSessionLost])

  useWashLiveUpdates(true, acceptSnapshot, {
    snapshotPath: endpoint ? endpoint + '/session' : '/staff',
    streamPath: endpoint ? endpoint + '/stream' : '/staff/stream',
    streamSnapshot: isWashStaffSnapshot,
    loadImmediately: true, onError: showError, reloadKey,
  })

  useEffect(() => {
    const offline = () => setConnection('offline')
    window.addEventListener('offline', offline)
    return () => window.removeEventListener('offline', offline)
  }, [])

  return { snapshot, connection, retry: () => setReloadKey(value => value + 1) }
}