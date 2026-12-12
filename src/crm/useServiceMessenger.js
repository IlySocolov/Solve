import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api } from './data.js'

const emptyInbox = { connections: [], conversations: [], unread: 0 }
const internalChatName = /^(?:чат(?:\s+[#№]?\s*-?\d+)?|-?\d+)$/iu

export function isMessengerAccessDenied(reason) {
  return reason?.status === 401 || reason?.status === 403 || reason?.code === 'MAX_SEND_ACCESS_CHANGED'
}

export function messengerAccessMessage(reason) {
  return reason?.status === 401 ? 'Войдите в сервис, чтобы открыть Messenger.'
    : 'У вашей учётной записи нет доступа к Messenger.'
}

function deniedSnapshot(previous, context, reason) {
  const cached = previous?.context === context ? previous : null
  return {
    context, inbox: emptyInbox, error: messengerAccessMessage(reason), accessDenied: true,
    accessVersion: (cached?.accessVersion ?? 0) + Number(!cached?.accessDenied),
  }
}

export default function useServiceMessenger(scope, { mayNotify = false, onNewUnread, onReadConversations } = {}) {
  const [context, setContext] = useState(() => ({ scope }))
  const [snapshot, setSnapshot] = useState(null)
  const [revision, setRevision] = useState(0)
  const activePoll = useRef(null)
  const notificationAccess = useRef(null)
  const notificationBaseline = useRef(null)
  if (context.scope !== scope) {
    setContext({ scope })
    setSnapshot(null)
  }
  const refresh = useCallback(() => setRevision((value) => value + 1), [])
  const current = scope && context.scope === scope && snapshot?.context === context ? snapshot : null

  useLayoutEffect(() => {
    notificationAccess.current = mayNotify ? { context, notify: onNewUnread, onReadConversations } : null
    if (!mayNotify) notificationBaseline.current = null
  }, [context, mayNotify, onNewUnread, onReadConversations])

  const onAccessDenied = useCallback((reason) => {
    const active = activePoll.current
    if (!context.scope || (active && active.context !== context)) return
    active?.controller.abort()
    notificationBaseline.current = null
    setSnapshot(previous => deniedSnapshot(previous, context, reason))
    refresh()
  }, [context, refresh])

  useEffect(() => {
    if (!context.scope) return
    const controller = new AbortController()
    const active = { context, controller }
    activePoll.current = active
    let timer
    let recoveringAccounts = new Set()
    let fastPollUntil = 0

    function checkNotifications(conversations) {
      const access = notificationAccess.current
      if (access?.context !== context) return
      const previous = notificationBaseline.current?.context === context ? notificationBaseline.current : null
      const unread = new Map()
      const readConversations = new Set()
      let cursor = previous?.cursor ?? 0
      const notices = []
      for (const { id, name, provider, demo, notificationCursor, notificationKey, notificationName, notificationPreview, notificationAttachment,
        notificationUnread } of conversations) {
        if (demo) continue
        if (notificationUnread === 0) readConversations.add(id)
        const count = notificationUnread ?? 0
        const last = previous?.unread.get(id)
        const recognizedKey = typeof notificationKey === 'string' && notificationKey ? notificationKey : last?.key
        unread.set(id, { count, key: recognizedKey })
        if (Number.isSafeInteger(notificationCursor)) {
          cursor = Math.max(cursor, notificationCursor)
        }
        if (!previous || count <= 0) continue
        const newUnread = Number.isSafeInteger(notificationCursor) ? notificationCursor > previous.cursor
          : count > (last?.count ?? 0) || Boolean(recognizedKey && last?.key && recognizedKey !== last.key)
        if (newUnread) {
          const sender = notificationName || (provider === 'avito' ? '' : name)
          const displayName = typeof sender === 'string' ? sender.trim() : ''
          notices.push({
            id, provider, name: displayName && !internalChatName.test(displayName) ? displayName : 'Клиент',
            preview: typeof notificationPreview === 'string' ? notificationPreview.trim() : '',
            attachment: notificationAttachment,
          })
        }
      }
      notificationBaseline.current = { context, cursor, unread }
      if (readConversations.size) access.onReadConversations?.(readConversations, context.scope)
      for (const notice of notices.reverse()) access.notify?.(notice, context.scope)
    }

    async function poll() {
      let delay = 15_000
      try {
        const inbox = await api('/messengers', { signal: controller.signal, cache: 'no-store' })
        if (controller.signal.aborted) return
        checkNotifications(inbox.conversations)
        setSnapshot(previous => ({
          context, inbox, error: '', accessDenied: false,
          accessVersion: previous?.context === context ? previous.accessVersion : 0,
        }))
        if (inbox.connections.length) delay = 4_000
        const now = Date.now()
        const nextRecoveringAccounts = new Set(inbox.conversations.filter(({ provider, connectionId, sendAvailability }) =>
          provider === 'max' && connectionId && sendAvailability === 'reconnecting').map(({ connectionId }) => connectionId))
        if ([...nextRecoveringAccounts].some(id => !recoveringAccounts.has(id))) fastPollUntil = now + 12_000
        recoveringAccounts = nextRecoveringAccounts
        if (recoveringAccounts.size && now < fastPollUntil && document.visibilityState === 'visible') delay = 1_500
      } catch (reason) {
        if (controller.signal.aborted) return
        if (isMessengerAccessDenied(reason)) notificationBaseline.current = null
        setSnapshot(previous => {
          if (isMessengerAccessDenied(reason)) return deniedSnapshot(previous, context, reason)
          const cached = previous?.context === context ? previous : null
          if (cached?.accessDenied) return cached
          return {
            context, inbox: cached?.inbox ?? emptyInbox, updating: true,
            accessDenied: false, accessVersion: cached?.accessVersion ?? 0,
          }
        })
      }
      timer = window.setTimeout(poll, delay)
    }

    void poll()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
      if (activePoll.current === active) activePoll.current = null
    }
  }, [context, revision])

  const inbox = current?.inbox ?? emptyInbox
  const hasDemo = inbox.connections.some(({ demo }) => demo === true) || inbox.conversations.some(({ demo }) => demo === true)
  const unread = hasDemo ? inbox.conversations.reduce((total, chat) => total + (chat.demo === true ? 0 : chat.unread ?? 0), 0) : inbox.unread

  return {
    ...inbox, unread, error: current?.error, loading: Boolean(scope && !current), refresh,
    updating: current?.updating === true,
    onAccessDenied, accessDenied: Boolean(current?.accessDenied), accessVersion: current?.accessVersion ?? 0,
  }
}
