import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { platformRequest } from './adminApi.js'

export const AdminUpdates = createContext(0)

export function useAdminUpdates(active, onSession, supportUserId) {
  const [revision, setRevision] = useState(0)
  const [unread, setUnread] = useState(null)
  useEffect(() => {
    if (!active) return undefined
    const controller = new AbortController()
    const source = typeof EventSource === 'function' ? new EventSource('/api/platform/updates') : null
    let checking = false
    let unreadPending = false
    let liveUnreadVersion = 0
    const refresh = () => setRevision((previous) => previous + 1)
    function updateUnread(count) {
      if (!supportUserId || !Number.isSafeInteger(count) || count < 0) return
      setUnread({ userId: supportUserId, count })
    }
    function receivedUpdate(event) {
      try {
        const { supportUnread } = JSON.parse(event.data)
        if (Number.isSafeInteger(supportUnread) && supportUnread >= 0) {
          liveUnreadVersion += 1
          updateUnread(supportUnread)
        }
      } catch {
        // The revision still prompts a refresh if the event body could not be read.
      }
      refresh()
    }
    async function loadUnread() {
      if (!supportUserId || unreadPending || controller.signal.aborted) return
      unreadPending = true
      const version = liveUnreadVersion
      try {
        const { supportUnread } = await platformRequest('support/unread', 'GET', undefined, controller.signal)
        if (!controller.signal.aborted && version === liveUnreadVersion) updateUnread(supportUnread)
      } catch {
        // The stream or next session check can recover the badge.
      } finally {
        unreadPending = false
      }
    }
    async function recover(event) {
      const connected = event?.type === 'open'
      if (checking || (!connected && (document.hidden || source?.readyState === 1))) return
      checking = true
      try {
        const { user } = await platformRequest('session', 'GET', undefined, controller.signal)
        if (controller.signal.aborted) return
        onSession(user ?? null)
        if (user && !connected) {
          refresh()
          if (user.id === supportUserId) void loadUnread()
        }
      } catch (error) {
        if (!controller.signal.aborted && error.status === 401) onSession(null)
      } finally {
        checking = false
      }
    }
    source?.addEventListener('platform', receivedUpdate)
    source?.addEventListener('open', recover)
    source?.addEventListener('error', recover)
    void loadUnread()
    const timer = window.setInterval(recover, 10_000)
    const expirationTimer = window.setInterval(() => {
      if (!document.hidden && source?.readyState === 1) refresh()
    }, 60_000)
    window.addEventListener('focus', recover)
    window.addEventListener('online', recover)
    document.addEventListener('visibilitychange', recover)
    return () => {
      controller.abort()
      source?.close()
      window.clearInterval(timer)
      window.clearInterval(expirationTimer)
      window.removeEventListener('focus', recover)
      window.removeEventListener('online', recover)
      document.removeEventListener('visibilitychange', recover)
    }
  }, [active, onSession, supportUserId])
  return { revision, supportUnread: active && supportUserId && unread?.userId === supportUserId ? unread.count : 0 }
}

export default function useAdminResources(paths, onUnauthorized) {
  const token = paths.join('|')
  const revision = useContext(AdminUpdates)
  const [version, setVersion] = useState(0)
  const [state, setState] = useState({})
  const reload = useCallback(() => setVersion((current) => current + 1), [])

  useEffect(() => {
    const controller = new AbortController()
    let retryTimer
    const requestedPaths = token ? token.split('|') : []
    Promise.all(requestedPaths.map(async (path) => [path, await platformRequest(path, 'GET', undefined, controller.signal)]))
      .then((entries) => {
        if (!controller.signal.aborted) setState({ token, data: Object.fromEntries(entries) })
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        if (error.status === 401) onUnauthorized?.()
        const retry = !error.status || error.status >= 500
        setState((previous) => retry && previous.token === token && previous.data ? previous : { token, error })
        if (retry) retryTimer = window.setTimeout(reload, 5_000)
      })
    return () => {
      controller.abort()
      window.clearTimeout(retryTimer)
    }
  }, [token, version, revision, onUnauthorized, reload])

  return { ...(state.token === token ? state : {}), reload }
}
