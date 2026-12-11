import { useEffect, useRef, useState } from 'react'
import { api } from './data.js'

const pendingMessage = 'Операцию можно продолжить из списка демо-операций заказа.'

export function useDemoOrderSettlement(order, demoPayment) {
  const [snapshot, setSnapshot] = useState(null)
  const id = demoPayment ? order?.id : null
  const key = id ? `${id}:${order.updatedAt}` : null
  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    api('/demo-payments?orderId=' + encodeURIComponent(id), { signal: controller.signal }).then(({ settlement }) => {
      if (!controller.signal.aborted) setSnapshot({ id, key, settlement: settlement ?? null })
    }).catch(() => {
      if (!controller.signal.aborted) setSnapshot((previous) => ({ id, key,
        settlement: previous?.id === id ? previous.settlement : null }))
    })
    return () => controller.abort()
  }, [id, key])
  if (!id) return null
  return snapshot?.key === key ? snapshot.settlement : undefined
}

export default function useDemoPaymentFlow(onOrder) {
  const [result, setResult] = useState(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const waiter = useRef(null)
  const starting = useRef(false)
  const acting = useRef(false)
  const requests = useRef(new Map())

  function rejectWaiter(message) {
    const active = waiter.current
    waiter.current = null
    active?.reject(new Error(message))
  }

  useEffect(() => () => {
    const active = waiter.current
    waiter.current = null
    active?.reject(new Error(pendingMessage))
  }, [])

  function open(next) {
    setError('')
    setResult(next)
  }

  function apply(next) {
    setResult(next)
    if (next.order) onOrder(next.order)
    const active = waiter.current
    if (next.operation.id !== active?.operationId) return
    if (next.operation.status === 'failed') {
      requests.current.delete(active.fingerprint)
      rejectWaiter(next.operation.error || 'Демо-провайдер отклонил операцию.')
    } else if (next.operation.status === 'confirmed' && next.order) {
      waiter.current = null
      active.resolve(next.order)
    }
  }

  async function start(input) {
    if (starting.current || acting.current || waiter.current) throw new Error('Дождитесь результата демо-операции.')
    starting.current = true
    setError('')
    const fingerprint = JSON.stringify([input.requestId, input.orderId, input.kind, input.method, input.amount,
      input.originalPaymentId, input.splitPart, input.splitFrom, input.fault, input.reason])
    const requestId = requests.current.get(fingerprint) ?? crypto.randomUUID()
    requests.current.set(fingerprint, requestId)
    try {
      const next = await api('/demo-payments/operations', { method: 'POST', body: { ...input, requestId } })
      apply(next)
      if (next.operation.status === 'failed') {
        requests.current.delete(fingerprint)
        throw new Error(next.operation.error || 'Демо-провайдер отклонил операцию.')
      }
      if (next.operation.status === 'confirmed' && next.order) return next.order
      return await new Promise((resolve, reject) => {
        waiter.current = { operationId: next.operation.id, fingerprint, resolve, reject }
      })
    } finally {
      starting.current = false
    }
  }

  async function advance(action) {
    if (!result?.operation.id || acting.current) return
    acting.current = true
    setPending(true)
    setError('')
    try {
      const next = await api(`/demo-payments/operations/${encodeURIComponent(result.operation.id)}`, { method: 'POST', body: { action } })
      apply(next)
    } catch (reason) {
      setError(reason.message || 'Не удалось проверить демо-операцию.')
    } finally {
      acting.current = false
      setPending(false)
    }
  }

  function close() {
    if (acting.current) return
    setResult(null)
    rejectWaiter(pendingMessage)
  }

  return { result, pending, error, start, advance, open, close }
}
