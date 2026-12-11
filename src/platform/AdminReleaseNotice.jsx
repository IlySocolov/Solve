import { useEffect, useState } from 'react'
import { Button } from './AdminUI.jsx'

const releaseVersion = /^[a-f0-9]{16}$/

export default function AdminReleaseNotice() {
  const [available, setAvailable] = useState(false)

  useEffect(() => {
    const current = document.querySelector('meta[name="solve-release"]')?.content
    if (!releaseVersion.test(current)) return undefined

    let pending = null
    async function check() {
      if (pending || navigator.onLine === false || document.visibilityState === 'hidden') return
      const controller = new AbortController()
      pending = controller
      const timeout = window.setTimeout(() => controller.abort(), 5000)
      try {
        const response = await fetch('/solve-release.json', {
          cache: 'no-store', credentials: 'omit', signal: controller.signal,
        })
        if (!response.ok) return
        const { version } = await response.json()
        if (typeof version === 'string' && releaseVersion.test(version) && !controller.signal.aborted) {
          setAvailable(version !== current)
        }
      } catch {
        // The next check retries when the connection is available.
      } finally {
        window.clearTimeout(timeout)
        pending = null
      }
    }

    void check()
    const interval = window.setInterval(check, 120_000)
    window.addEventListener('focus', check)
    window.addEventListener('pageshow', check)
    window.addEventListener('online', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      pending?.abort()
      window.clearInterval(interval)
      window.removeEventListener('focus', check)
      window.removeEventListener('pageshow', check)
      window.removeEventListener('online', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [])

  if (!available) return null
  return <div className="pa-info pa-release-notice">
    <p role="status">Доступна новая версия админ-панели.</p>
    <Button onClick={() => window.location.reload()}>Обновить панель</Button>
  </div>
}
