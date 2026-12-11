import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import './wash-app-update.css'

const checkInterval = 30_000
const checkTimeout = 5000

async function fetchRelease(signal) {
  const response = await fetch('/solve-release.json', { cache: 'no-store', redirect: 'error', signal })
  if (!response.ok) return null
  const { version } = await response.json() ?? {}
  return typeof version === 'string' ? version.trim() || null : null
}

export default function WashAppUpdate({ blocked = false, canReload, beforeReload }) {
  const [currentVersion] = useState(() => document.querySelector('meta[name="solve-release"]')?.content.trim())
  const [available, setAvailable] = useState(false)
  const [checking, setChecking] = useState(false)
  const guard = useRef({ blocked, canReload, beforeReload })
  const pending = useRef(null)
  const reloading = useRef(false)

  useLayoutEffect(() => {
    guard.current = { blocked, canReload, beforeReload }
  }, [blocked, canReload, beforeReload])

  const mayReload = useCallback(() => !document.hidden && navigator.onLine && !guard.current.blocked &&
    guard.current.canReload?.() !== false, [])

  const check = useCallback(async (interactive = false) => {
    if (!currentVersion || document.hidden || !navigator.onLine || reloading.current ||
        (interactive && !mayReload())) return
    if (pending.current && (!interactive || pending.current.interactive)) return

    pending.current?.controller.abort()
    const request = { controller: new AbortController(), interactive }
    pending.current = request
    const timeout = window.setTimeout(() => request.controller.abort(), checkTimeout)
    if (interactive) setChecking(true)

    let version = null
    try {
      version = await fetchRelease(request.controller.signal)
    } catch {
      // Recheck on reconnect, tab visibility, or the next interval.
    } finally {
      window.clearTimeout(timeout)
    }

    if (pending.current !== request) return
    pending.current = null
    if (interactive) setChecking(false)
    if (!version || !navigator.onLine) return
    const isAvailable = version !== currentVersion
    setAvailable(isAvailable)
    if (interactive && isAvailable && mayReload()) {
      reloading.current = true
      guard.current.beforeReload?.()
      window.location.reload()
    }
  }, [currentVersion, mayReload])

  useEffect(() => {
    if (!currentVersion) return

    function cancel() {
      const request = pending.current
      pending.current = null
      request?.controller.abort()
    }
    function checkNow() { void check() }
    function onOffline() {
      cancel()
      setChecking(false)
      setAvailable(false)
    }
    function onVisibilityChange() {
      if (document.hidden) {
        cancel()
        setChecking(false)
      } else {
        checkNow()
      }
    }

    const timer = window.setInterval(checkNow, checkInterval)
    window.addEventListener('online', checkNow)
    window.addEventListener('focus', checkNow)
    window.addEventListener('pageshow', checkNow)
    window.addEventListener('offline', onOffline)
    document.addEventListener('visibilitychange', onVisibilityChange)
    checkNow()

    return () => {
      cancel()
      window.clearInterval(timer)
      window.removeEventListener('online', checkNow)
      window.removeEventListener('focus', checkNow)
      window.removeEventListener('pageshow', checkNow)
      window.removeEventListener('offline', onOffline)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [currentVersion, check])

  useEffect(() => {
    if (blocked) return
    const timer = window.setTimeout(() => { void check() }, 0)
    return () => window.clearTimeout(timer)
  }, [blocked, check])

  if (!currentVersion) return null
  const visible = available && !blocked
  return <div className="wash-app-update" data-visible={visible || undefined}>
    <span className="wash-app-update-announcement" role="status">{visible ? 'Доступно обновление' : ''}</span>
    {visible && <>
      <span className="wash-app-update-label" aria-hidden="true">Доступно обновление</span>
      <button type="button" className="btn ghost wash-app-update-button" disabled={checking} aria-label="Обновить"
        onPointerDown={(event) => { if (!mayReload()) event.preventDefault() }}
        onClick={() => { void check(true) }}>{checking ? 'Проверяем…' : 'Обновить'}</button>
    </>}
  </div>
}
