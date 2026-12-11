import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { crmApiPath, requestCrm } from './data.js'

const pendingBanks = new Set(['queued', 'awaiting_card', 'unknown'])
const pendingReceipts = new Set(['not_started', 'pending', 'unknown', 'failed'])

export function terminalAmountKopecks(value) {
  const amount = String(value ?? '').trim().replace(',', '.')
  if (!/^\d+(?:\.\d{1,2})?$/.test(amount)) return null
  const kopecks = Math.round(Number(amount) * 100)
  return Number.isSafeInteger(kopecks) && kopecks > 0 ? kopecks : null
}

export function terminalOrderEligible(order) {
  return Boolean(order?.id && order.updatedAt && ['ready', 'delivered'].includes(order.status) && order.paid === 0 &&
    terminalAmountKopecks(order.total) && !order.payments?.length && !order.refunds?.length && !order.voidedPayments?.length &&
    !order.items?.some(({ approval }) => approval === 'pending'))
}

export function terminalCardAvailable(checkout, order) {
  return Boolean(checkout?.enabled && checkout.ready && checkout.online && terminalOrderEligible(order))
}

function readIntent(key) {
  try { return JSON.parse(sessionStorage.getItem(key)) }
  catch { return null }
}

function rememberIntent(key, intent) {
  try {
    if (intent) sessionStorage.setItem(key, JSON.stringify(intent))
    else sessionStorage.removeItem(key)
  } catch { /* The active order can recover accepted operations from the server. */ }
}

function bankInProgress(operation) {
  return pendingBanks.has(operation.bankStatus) || (operation.bankStatus === 'approved' && !operation.paymentId)
}

function stillProcessing(operation) {
  return bankInProgress(operation) || (operation.bankStatus === 'approved' && pendingReceipts.has(operation.receiptStatus))
}

export default function useTerminalCheckout({ scope, order, enabled, ready, online, refreshOrder }) {
  const endpoint = scope && order?.id ? crmApiPath(`/orders/${encodeURIComponent(order.id)}/terminal-checkout`) : ''
  const key = endpoint ? `solve-terminal-checkout:${scope}:${order.id}` : ''
  const [snapshot, setSnapshot] = useState(null)
  const [attempt, setAttempt] = useState(null)
  const [revision, setRevision] = useState(0)
  const activeRequests = useRef(new Set())
  const activeKey = useRef('')
  const discovery = useRef(null)
  const remembered = useRef(new Map())
  const refresh = useCallback(() => setRevision((value) => value + 1), [])
  const current = endpoint && snapshot?.key === key ? snapshot : null
  const sending = endpoint && attempt?.key === key ? attempt : null
  const operations = current?.operations ?? []
  const authorized = Boolean(endpoint && enabled)
  const pending = operations.find(stillProcessing)
  const pendingSync = operations.find(({ paymentId }) => paymentId && !order?.payments?.some(({ id }) => id === paymentId) &&
    !order?.voidedPayments?.some(({ id }) => id === paymentId))
  const pendingPaymentId = pendingSync?.paymentId
  const intent = sending ? sending.intent : current?.intent
  const awaitingReply = Boolean(sending?.busy || pending || pendingSync || intent)
  const needsPolling = Boolean(pending || intent)
  const loaded = Boolean(current?.loaded)
  const canStart = authorized && ready && online && loaded && !current?.error && !awaitingReply

  useLayoutEffect(() => {
    activeKey.current = key
    return () => { activeKey.current = '' }
  }, [key])

  useEffect(() => {
    if (!endpoint || !online) return
    const controller = new AbortController()
    let timer
    let hasUnfinished = needsPolling
    async function load() {
      const readVersion = discovery.current
      try {
        const { operations: incoming } = await requestCrm(endpoint, { cache: 'no-store', signal: controller.signal })
        if (controller.signal.aborted || readVersion !== discovery.current) return
        if (!Array.isArray(incoming)) throw new Error('Сервер не вернул данные оплаты.')
        const stored = remembered.current.get(key) ?? readIntent(key)
        const recovered = stored && incoming.some(({ requestId }) => requestId === stored.requestId)
        if (recovered) {
          remembered.current.delete(key)
          rememberIntent(key, null)
          setAttempt((previous) => previous?.key === key && previous.intent?.requestId === stored.requestId && !previous.busy ? null : previous)
        }
        setSnapshot({ key, operations: incoming, loaded: true, intent: recovered ? null : stored, error: '' })
        hasUnfinished = incoming.some(stillProcessing) || Boolean(stored && !recovered)
        if (hasUnfinished) timer = window.setTimeout(load, 2_500)
      } catch (reason) {
        if (controller.signal.aborted || readVersion !== discovery.current) return
        const stored = remembered.current.get(key) ?? readIntent(key)
        setSnapshot((previous) => ({
          key, operations: previous?.key === key ? previous.operations : [],
          loaded: previous?.key === key && previous.loaded, intent: stored, error: reason.message,
        }))
        if (hasUnfinished || stored) timer = window.setTimeout(load, 5_000)
      }
    }
    void load()
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [endpoint, key, needsPolling, online, revision])

  useEffect(() => {
    if (!pendingPaymentId || !online) return
    refreshOrder()
    const timer = window.setInterval(refreshOrder, 5_000)
    return () => window.clearInterval(timer)
  }, [key, online, pendingPaymentId, refreshOrder])

  async function send(intent) {
    if (!online || activeKey.current !== key || activeRequests.current.has(key)) return
    activeRequests.current.add(key)
    discovery.current = intent.requestId
    remembered.current.set(key, intent)
    rememberIntent(key, intent)
    setAttempt({ key, intent, busy: true, error: '' })
    try {
      const { operation } = await requestCrm(endpoint, { method: 'POST', body: intent })
      if (!operation?.id || operation.requestId !== intent.requestId) throw new Error('Сервер не подтвердил операцию.')
      remembered.current.delete(key)
      rememberIntent(key, null)
      if (activeKey.current !== key) return operation
      setSnapshot((previous) => ({ key, loaded: true, intent: null, error: '',
        operations: [operation, ...(previous?.key === key ? previous.operations.filter(({ id }) => id !== operation.id) : [])],
      }))
      setAttempt(null)
      return operation
    } catch (reason) {
      const uncertain = !reason.status || reason.status >= 500
      if (!uncertain) {
        remembered.current.delete(key)
        rememberIntent(key, null)
      }
      if (activeKey.current === key) setAttempt({ key, intent: uncertain ? intent : null, busy: false, error: reason.message })
      return null
    } finally {
      activeRequests.current.delete(key)
      if (activeKey.current === key) refresh()
    }
  }

  function start(value) {
    const amountKopecks = terminalAmountKopecks(value)
    if (!canStart || !terminalOrderEligible(order) || amountKopecks !== terminalAmountKopecks(order.total)) return
    return send({ requestId: crypto.randomUUID(), expectedUpdatedAt: order.updatedAt, amountKopecks })
  }

  function check() {
    if (pendingSync) refreshOrder()
    refresh()
  }

  function retry() {
    if (!intent || sending?.busy || pending) return
    return send(intent)
  }

  if (!endpoint) return null
  return { enabled: authorized, ready, online, loaded, canStart, operations, pending, awaitingReply, start, check, retry,
    pendingSync: Boolean(pendingSync), uncertain: Boolean(intent && !sending?.busy && !pending), sending: Boolean(sending?.busy),
    error: sending?.error || (authorized || operations.length || intent ? current?.error : '') || '',
  }
}
