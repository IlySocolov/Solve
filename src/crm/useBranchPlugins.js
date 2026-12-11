import { useCallback, useEffect, useState } from 'react'
import { BRANCH_PLUGINS, isBranchPluginKey } from '../../shared/branch-plugins.mjs'
import { api, crmApiPath } from './data.js'

const localRegistry = {
  plugins: BRANCH_PLUGINS.map((plugin) => ({ ...plugin, available: false, enabled: false, status: 'unavailable' })),
  canManage: false,
}

export default function useBranchPlugins(scope, offline) {
  const [snapshot, setSnapshot] = useState(null)
  const [failure, setFailure] = useState(null)
  const [revision, setRevision] = useState(0)
  const current = snapshot?.scope === scope ? snapshot.data : null
  const error = failure?.scope === scope ? failure.message : ''
  const refresh = useCallback(() => setRevision((value) => value + 1), [])

  useEffect(() => {
    if (!scope || offline) return
    const controller = new AbortController()
    const save = (data) => {
      if (controller.signal.aborted) return
      setSnapshot({ scope, data: { ...data, plugins: data.plugins.filter(({ key }) => isBranchPluginKey(key)) } })
      setFailure(null)
    }
    const load = () => api('/plugins', { signal: controller.signal, cache: 'no-store' }).then(save).catch((reason) => {
      if (!controller.signal.aborted) setFailure({ scope, message: reason.message })
    })
    const stream = typeof EventSource === 'function' ? new EventSource(crmApiPath('/plugins/stream')) : null
    stream?.addEventListener('plugins', (event) => {
      try { save(JSON.parse(event.data)) } catch { void load() }
    })
    const poll = window.setInterval(() => { if (stream?.readyState !== 1) void load() }, 10000)
    void load()
    window.addEventListener('focus', load)
    return () => {
      controller.abort()
      stream?.close()
      window.clearInterval(poll)
      window.removeEventListener('focus', load)
    }
  }, [scope, offline, revision])

  return {
    data: scope ? (offline && current ? { ...current, canManage: false } : current) : localRegistry,
    loading: Boolean(scope && !current && !error && !offline),
    error: offline ? 'Подключитесь к интернету, чтобы загрузить актуальное состояние плагинов.' : error,
    refresh,
  }
}
