import { useEffect, useRef, useState } from 'react'
import OfflineConnection from './OfflineConnection.jsx'

const retryInterval = 3500
const healthInterval = 10_000
const healthTimeout = 5000

export default function WashConnection({ onReconnect, onOfflineChange, sessionOffline = false }) {
  const [networkOffline, setNetworkOffline] = useState(() => !navigator.onLine)
  const wasOffline = useRef(networkOffline)
  const offline = networkOffline || sessionOffline
  const wasUnavailable = useRef(offline)

  useEffect(() => { onOfflineChange?.(offline) }, [offline, onOfflineChange])

  useEffect(() => {
    const restored = wasUnavailable.current && !offline
    wasUnavailable.current = offline
    if (restored) onReconnect()
  }, [offline, onReconnect])

  useEffect(() => {
    let probe = null
    let timeout = 0
    let lastCheck = 0

    function updateOffline(next) {
      if (next === wasOffline.current) return
      wasOffline.current = next
      setNetworkOffline(next)
    }

    function cancelProbe() {
      window.clearTimeout(timeout)
      const pending = probe
      probe = null
      pending?.abort()
    }

    async function checkConnection(force = false) {
      if (probe || !navigator.onLine || document.hidden) return
      if (!force && !wasOffline.current && Date.now() - lastCheck < healthInterval) return
      lastCheck = Date.now()
      const controller = new AbortController()
      probe = controller
      timeout = window.setTimeout(() => controller.abort(), healthTimeout)

      let healthy = false
      try {
        const response = await fetch('/api/health', { signal: controller.signal, cache: 'no-store', redirect: 'error' })
        healthy = response.ok && (await response.json()).ok === true
      } catch {
        // A connected network can still be unable to reach the CRM.
      }
      if (probe !== controller) return
      window.clearTimeout(timeout)
      probe = null
      updateOffline(!healthy)
    }

    function disconnect() {
      cancelProbe()
      updateOffline(true)
    }

    const checkNow = () => { void checkConnection(true) }
    const timer = window.setInterval(() => { void checkConnection() }, retryInterval)
    window.addEventListener('offline', disconnect)
    window.addEventListener('online', checkNow)
    window.addEventListener('focus', checkNow)
    document.addEventListener('visibilitychange', checkNow)
    checkNow()

    return () => {
      window.clearInterval(timer)
      cancelProbe()
      window.removeEventListener('offline', disconnect)
      window.removeEventListener('online', checkNow)
      window.removeEventListener('focus', checkNow)
      document.removeEventListener('visibilitychange', checkNow)
    }
  }, [])

  return <OfflineConnection offline={offline} inline />
}
