import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { washPaymentBalanceKopecks } from '../../shared/wash-payment.mjs'
import { serviceUsesInvoicePayment } from '../../shared/service-payments.mjs'
import { crmApiPath, requestCrm } from './data.js'

const activeStatuses = new Set(['creating', 'pending', 'review'])
const payableStatuses = new Set(['scheduled', 'queued', 'in_progress', 'waiting', 'ready'])

export function canUseDynamicSbp(checkout, order) {
  const balance = order ? washPaymentBalanceKopecks(order) : 0
  return Boolean(checkout?.enabled && checkout.online && order?.id && order.updatedAt &&
    (payableStatuses.has(order.status) || (order.enterprise === 'service' && order.status === 'delivered')) &&
    balance >= checkout.minimumKopecks && balance <= checkout.maximumKopecks && !serviceUsesInvoicePayment(order) &&
    !order.items?.some(({ approval }) => approval === 'pending'))
}

export default function useSbpCheckout({ scope, order, configured, ready, enabled, online, minimumKopecks = 1_000,
  maximumKopecks = 10_000_000_000, refreshOrder }) {
  const endpoint = scope && order?.id ? crmApiPath(`/orders/${encodeURIComponent(order.id)}/sbp-checkout`) : ''
  const key = endpoint ? `${scope}:${order.id}` : ''
  const [snapshot, setSnapshot] = useState(null)
  const [request, setRequest] = useState(null)
  const [revision, setRevision] = useState(0)
  const requestInProgress = useRef(new Set())
  const activeKey = useRef('')
  const writeVersion = useRef(0)
  const check = useCallback(() => setRevision((value) => value + 1), [])
  const current = key && snapshot?.key === key ? snapshot : null
  const outgoing = key && request?.key === key ? request : null
  const operation = current?.operation ?? null
  const hasActive = activeStatuses.has(operation?.status)
  const waitingForLedger = operation?.status === 'paid' && operation.paymentId &&
    !order?.payments?.some(({ id }) => id === operation.paymentId) &&
    !order?.voidedPayments?.some(({ id }) => id === operation.paymentId)
  const keepRefreshing = Boolean(configured || hasActive)

  useLayoutEffect(() => {
    activeKey.current = key
    return () => { activeKey.current = '' }
  }, [key])

  useEffect(() => {
    if (!key || !online) return
    const controller = new AbortController()
    let timer
    async function read() {
      const version = writeVersion.current
      try {
        const { operation: incoming } = await requestCrm(endpoint, { cache: 'no-store', signal: controller.signal })
        if (!controller.signal.aborted && version === writeVersion.current && !requestInProgress.current.has(key)) {
          setSnapshot({ key, operation: incoming, loaded: true, error: '' })
        }
      } catch (reason) {
        if (!controller.signal.aborted && version === writeVersion.current && !requestInProgress.current.has(key)) {
          setSnapshot((previous) => ({ key, operation: previous?.key === key ? previous.operation : null,
            loaded: previous?.key === key && previous.loaded, error: reason.message }))
        }
      } finally {
        if (!controller.signal.aborted && keepRefreshing) timer = window.setTimeout(read, 5_000)
      }
    }
    void read()
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [endpoint, key, keepRefreshing, online, revision])

  useEffect(() => {
    if (!key || !waitingForLedger || !online) return
    refreshOrder()
    const timer = window.setInterval(refreshOrder, 5_000)
    return () => window.clearInterval(timer)
  }, [key, waitingForLedger, online, refreshOrder])

  async function start() {
    if (!canUseDynamicSbp({ enabled, online, minimumKopecks, maximumKopecks }, order) || !key || !current?.loaded || hasActive || waitingForLedger ||
      requestInProgress.current.has(key)) return null
    requestInProgress.current.add(key)
    writeVersion.current += 1
    setRequest({ key, busy: true, error: '' })
    try {
      const { operation: incoming } = await requestCrm(endpoint, { method: 'POST', body: { expectedUpdatedAt: order.updatedAt } })
      if (activeKey.current !== key) return null
      setSnapshot({ key, operation: incoming, loaded: true, error: '' })
      setRequest((previous) => previous?.key === key ? null : previous)
      return incoming
    } catch (reason) {
      if (activeKey.current === key) {
        setRequest((previous) => previous?.key === key ? { key, busy: false, error: reason.message } : previous)
        if (reason.code === 'ORDER_VERSION_CHANGED') refreshOrder()
      }
      return null
    } finally {
      requestInProgress.current.delete(key)
      writeVersion.current += 1
      check()
    }
  }

  if (!key) return null
  const reserved = Boolean(outgoing?.busy || hasActive || waitingForLedger)
  return { ready, enabled, minimumKopecks, maximumKopecks, loaded: current?.loaded === true, online,
    awaitingReply: reserved, operation, reserved, start, check,
    busy: outgoing?.busy === true, error: outgoing?.error || (enabled || operation ? current?.error : '') || '' }
}
