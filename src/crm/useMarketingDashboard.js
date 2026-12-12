import { useCallback, useEffect, useRef, useState } from 'react'
import { api, crmApiPath } from './data.js'

const emptyItems = []
const itemKey = ({ source, itemId }) => JSON.stringify([source, itemId])

export default function useMarketingDashboard(scope, { offline, canWrite }) {
  const [snapshot, setSnapshot] = useState(null)
  const pendingWrites = useRef(new Map())
  const writeVersion = useRef(0)
  const snapshotVersion = useRef(0)
  const connection = useRef(null)
  const current = scope && snapshot?.scope === scope ? snapshot : null

  useEffect(() => {
    if (!scope || offline) return
    const controller = new AbortController()
    const stream = typeof EventSource === 'function' ? new EventSource(crmApiPath('/dashboard/stream')) : null
    let loading = false
    function save(items) {
      if (controller.signal.aborted || !Array.isArray(items)) return
      snapshotVersion.current += 1
      setSnapshot({ scope, items })
    }
    async function load() {
      if (loading || controller.signal.aborted) return
      loading = true
      const version = writeVersion.current
      const readVersion = snapshotVersion.current
      const isCurrent = () => !controller.signal.aborted && writeVersion.current === version && snapshotVersion.current === readVersion
      try {
        const { items } = await api('/dashboard', { cache: 'no-store', signal: controller.signal })
        if (isCurrent()) save(items)
      } catch (reason) {
        if (!isCurrent()) return
        setSnapshot((previous) => ({ scope, error: reason.message,
          items: previous?.scope === scope && ![401, 403, 404].includes(reason.status) ? previous.items : emptyItems }))
      } finally {
        loading = false
      }
    }
    const connected = () => stream?.readyState === 1
    const fallback = () => { if (!connected()) void load() }
    connection.current = { scope, fallback }
    stream?.addEventListener('dashboard', (event) => {
      try { save(JSON.parse(event.data).items) } catch { void load() }
    })
    stream?.addEventListener('error', fallback)
    const timer = window.setInterval(() => { if (!document.hidden) fallback() }, 4000)
    window.addEventListener('focus', fallback)
    void load()
    return () => {
      controller.abort()
      stream?.close()
      connection.current = null
      window.removeEventListener('focus', fallback)
      window.clearInterval(timer)
    }
  }, [scope, offline])

  const setStatus = useCallback(async (item, status) => {
    if (!scope || !canWrite || offline) return
    const key = `${scope}:${itemKey(item)}`
    if (pendingWrites.current.has(key)) return pendingWrites.current.get(key)
    writeVersion.current += 1
    const readVersion = snapshotVersion.current
    const { source, itemId, provider, sourceCreatedAt } = item
    const write = api('/dashboard', { method: 'PATCH', body: { source, itemId, provider, sourceCreatedAt, status } })
      .then(({ item: saved }) => {
        if (snapshotVersion.current !== readVersion) return
        setSnapshot((previous) => {
          if (previous?.scope !== scope) return previous
          const items = previous.items.filter((entry) => itemKey(entry) !== itemKey(item))
          if (saved) items.unshift(saved)
          return { scope, items }
        })
      }).finally(() => {
        writeVersion.current += 1
        pendingWrites.current.delete(key)
        if (connection.current?.scope === scope) connection.current.fallback()
      })
    pendingWrites.current.set(key, write)
    return write
  }, [scope, canWrite, offline])

  if (!scope) return null
  return {
    items: current?.items ?? emptyItems,
    loading: !current && !offline,
    error: offline ? 'Подключитесь к интернету, чтобы обновить дашборд.' : current?.error,
    canWrite: canWrite && !offline && Boolean(current) && !current.error,
    setStatus,
  }
}
