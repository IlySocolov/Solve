import { useEffect, useRef } from 'react'
import { crmApiPath, hasPendingCrmWrites, requestCrm, subscribeToCrmWrites } from './data.js'

const fallbackInterval = 4_000
const reopenInterval = 30_000

const scopedPath = path => path.startsWith('/api/') ? path : crmApiPath(path)

export default function useWorkspaceLiveUpdates(enabled, onSnapshot, {
  snapshotPath = '/state?enterprise=wash', streamPath = '/updates/stream', loadImmediately = false, onError, streamSnapshot, reloadKey, refreshKey,
} = {}) {
  const requestRefresh = useRef(null)

  useEffect(() => {
    if (!enabled) return undefined

    let source
    let receivedRevision
    let lastStreamAttempt = -Infinity
    let streamReady = false
    let stopped = false
    let activeRead
    let queued = false
    let retry = false

    const visibleOnline = () => document.visibilityState === 'visible' && navigator.onLine

    async function drain() {
      if (stopped || !queued || activeRead || !visibleOnline() || hasPendingCrmWrites()) return
      queued = false
      retry = false
      const request = new AbortController()
      activeRead = request
      try {
        const snapshot = await requestCrm(scopedPath(snapshotPath), { signal: request.signal, cache: 'no-store' })
        if (!stopped && !request.signal.aborted) onSnapshot(snapshot)
      } catch (reason) {
        if (!stopped && !request.signal.aborted) {
          retry = true
          onError?.(reason)
        }
      } finally {
        activeRead = undefined
        if (!stopped && queued) void drain()
      }
    }

    function refresh() {
      queued = true
      void drain()
    }
    requestRefresh.current = refresh

    function connect() {
      if (typeof EventSource !== 'function' || !visibleOnline() ||
          (source && source.readyState !== EventSource.CLOSED) ||
          Date.now() - lastStreamAttempt < reopenInterval) return
      lastStreamAttempt = Date.now()
      streamReady = false
      const connection = new EventSource(scopedPath(streamPath))
      source = connection
      connection.addEventListener('workspace', ({ data }) => {
        if (stopped || source !== connection) return
        let payload
        try { payload = JSON.parse(data) } catch { return }
        if (streamSnapshot) {
          if (!streamSnapshot(payload)) return
          streamReady = true
          if (!visibleOnline() || hasPendingCrmWrites()) {
            queued = true
            return
          }
          activeRead?.abort()
          queued = false
          retry = false
          onSnapshot(payload)
          return
        }
        const revision = payload?.revision
        if (typeof revision !== 'string' || !revision) return
        streamReady = true
        if (revision !== receivedRevision) {
          receivedRevision = revision
          refresh()
        }
      })
      connection.addEventListener('error', () => {
        if (stopped || source !== connection) return
        const wasReady = streamReady
        streamReady = false
        if (wasReady) refresh()
      })
    }

    function resume() {
      if (!visibleOnline()) return
      connect()
      refresh()
    }

    const unsubscribe = subscribeToCrmWrites(() => {
      if (hasPendingCrmWrites() && activeRead) {
        queued = true
        activeRead.abort()
      } else if (!hasPendingCrmWrites()) {
        void drain()
      }
    })

    connect()
    if (loadImmediately) refresh()
    const timer = window.setInterval(() => {
      if (!visibleOnline()) return
      connect()
      if (!streamReady || source?.readyState !== EventSource.OPEN || retry) refresh()
    }, fallbackInterval)
    window.addEventListener('online', resume)
    window.addEventListener('focus', resume)
    window.addEventListener('pageshow', resume)
    document.addEventListener('visibilitychange', resume)

    return () => {
      stopped = true
      requestRefresh.current = null
      source?.close()
      activeRead?.abort()
      unsubscribe()
      window.clearInterval(timer)
      window.removeEventListener('online', resume)
      window.removeEventListener('focus', resume)
      window.removeEventListener('pageshow', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [enabled, onSnapshot, snapshotPath, streamPath, loadImmediately, onError, streamSnapshot, reloadKey])

  useEffect(() => {
    if (refreshKey !== undefined) requestRefresh.current?.()
  }, [refreshKey])
}
