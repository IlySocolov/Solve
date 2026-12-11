import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import CrmSelect from '../components/CrmSelect.jsx'
import { api, money } from './data.js'
import { demoBankLabels, demoCalculationLabels, demoOperationLabels, demoPaymentLabels, demoReceiptLabels } from './demo-payment-labels.js'
import { renderSVG } from './vendor/uqr-0.1.2.mjs'
import './demo-payments.css'

export function DemoPaymentFaultSelect({ value, onChange, disabled, method, fiscal = true }) {
  if (!fiscal && (!method || method === 'cash')) return null
  const selected = method === null && value?.startsWith('bank-') ? '' : value || ''
  return <label className="demo-payment-field">Сценарий эмулятора
    <CrmSelect value={selected} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
      <option value="">Обычный расчёт</option>
      {method !== null && <>
        <option value="bank-timeout" disabled={!method || method === 'cash'}>Банк не ответил</option>
        <option value="bank-declined" disabled={!method || method === 'cash'}>Банк отклонил операцию</option>
      </>}
      {fiscal && <option value="kkt-offline">Касса недоступна после расчёта</option>}
    </CrmSelect>
  </label>
}

export function FiscalModeNotice({ capabilities, inherited = false, className = 'crm-order-note' }) {
  if (!capabilities) return null
  let detail
  if (inherited && capabilities.fiscalMode === 'tracking') detail = 'Закрываем ранее начатый расчёт с чеком эмулятора'
  else if (capabilities.fiscalMode === 'tracking') detail = 'Демо · касса SOLVE выключена'
  else if (capabilities.fiscalStatus === 'error') detail = 'Демо · касса недоступна'
  else if (capabilities.fiscalStatus === 'needs_setup') detail = 'Демо · требуется настройка кассы'
  else if (!capabilities.shiftOpen) detail = 'Демо · кассовая смена закрыта'
  else detail = 'Демо · касса подключена, чек формируется эмулятором'
  return <p className={className}>{detail}</p>
}

const operationHeadings = {
  payment: 'Тестовая оплата',
  refund: 'Тестовый возврат',
  prepayment: 'Тестовая предоплата',
  settlement: 'Итоговый чек',
}
const receiptQuantity = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 })

function DemoQr({ payload }) {
  if (typeof payload !== 'string' || !payload.startsWith('solve-demo:') || payload.length > 256) return null
  const image = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderSVG(payload))
  return <figure className="demo-payment-qr">
    <img src={image} alt="Тестовый QR-код СБП с суммой операции" />
    <figcaption>QR-код эмулятора СБП</figcaption>
  </figure>
}

function OperationDialog({ operation, receipt, onAction, pending, error, onClose }) {
  const dialog = useRef(null)
  const closeButton = useRef(null)
  const title = useId()
  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    closeButton.current?.focus({ preventScroll: true })
    return () => { if (element.open) element.close() }
  }, [])

  const waiting = operation.status === 'pending'
  const canConfirm = waiting && operation.bankStatus === 'waiting'
  const canCheck = waiting || Boolean(operation.ledgerError)
  const isRefund = operation.kind === 'refund'
  const isSettlement = operation.kind === 'settlement'
  const hasReceiptAmounts = isSettlement && receipt
  const amount = hasReceiptAmounts ? receipt.amountKopecks / 100 : operation.amount

  return <dialog ref={dialog} className="demo-payment-dialog" aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); event.stopPropagation(); if (!pending) onClose() }}>
    <div className="demo-payment-dialog-body">
      <header className="demo-payment-heading">
        <button ref={closeButton} type="button" className="btn ghost demo-payment-close"
          aria-label="Закрыть сведения об операции" disabled={pending} onClick={onClose}><Icon name="close" size={20} /></button>
        <span className="demo-payment-mode">Демо</span>
      </header>
      <h2 id={title}>{operationHeadings[operation.kind]}</h2>
      <p className="demo-payment-amount">{money(amount)}</p>
      {waiting && !isRefund && operation.method === 'sbp' && <DemoQr payload={operation.qrPayload} />}
      <dl className="demo-payment-facts">
        {operation.method && <div><dt>Способ оплаты</dt><dd>{demoPaymentLabels[operation.method]}</dd></div>}
        {hasReceiptAmounts && <>
          <div><dt>Зачтено предоплатой</dt><dd>{money(receipt.prepaidKopecks / 100)}</dd></div>
          <div><dt>Получено при закрытии</dt><dd>{money(receipt.paymentKopecks / 100)}</dd></div>
        </>}
        <div><dt>Операция SOLVE</dt><dd>{operation.ledgerError ? 'Ожидает записи' : demoOperationLabels[operation.status]}</dd></div>
        {operation.bankStatus !== 'not_applicable' && <div><dt>Банк</dt><dd>{demoBankLabels[operation.bankStatus]}</dd></div>}
        {operation.bankId && <div><dt>Номер операции банка</dt><dd>{operation.bankId}</dd></div>}
        <div><dt>Чек</dt><dd>{receipt ? demoReceiptLabels[receipt.status] : operation.receiptRequired === false
          ? 'Учитывается без кассового чека SOLVE' : 'Появится после расчёта'}</dd></div>
        {receipt?.providerId && <div><dt>Номер тестового чека</dt><dd>{receipt.providerId}</dd></div>}
      </dl>
      {isSettlement && Boolean(receipt?.items?.length) && <section className="demo-payment-items" aria-label="Позиции чека">
        <h3>Позиции чека</h3>
        <dl className="demo-payment-facts">
          {receipt.items.map((item, index) => <div key={item.id ?? index}>
            <dt>{item.name} · ×{receiptQuantity.format(item.quantity)}</dt><dd>{money(item.amountKopecks / 100)}</dd>
          </div>)}
        </dl>
      </section>}
      {operation.bankError && <p className="demo-payment-error" role="status">{operation.bankError}</p>}
      {operation.ledgerError && <p className="demo-payment-error" role="status">{operation.ledgerError}</p>}
      {receipt?.error && <p className="demo-payment-error" role="status">{receipt.error}</p>}
      {error && <p className="demo-payment-error" role="alert">{error}</p>}
      <div className="demo-payment-actions">
        {canCheck && <button type="button" className="btn ghost" disabled={pending}
          onClick={() => onAction('check')}>Проверить статус</button>}
        {canConfirm && <button type="button" className="btn solid" disabled={pending}
          onClick={() => onAction('confirm')}>Подтвердить в эмуляторе</button>}
        {receipt?.status === 'pending' && <button type="button" className="btn solid" disabled={pending}
          onClick={() => onAction('retryReceipt')}>Повторить выпуск чека</button>}
      </div>
    </div>
  </dialog>
}

export function DemoPaymentOperation({ result, onAction, pending, error, onClose }) {
  if (!result?.operation) return null
  return <OperationDialog operation={result.operation} receipt={result.receipt}
    onAction={onAction} pending={pending} error={error} onClose={onClose} />
}

export function DemoOrderPaymentHistory({ order, onOpen, onRefund, revision }) {
  const [shown, setShown] = useState(false)
  const [result, setResult] = useState(null)
  const [refund, setRefund] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const working = useRef(false)
  const listId = useId()
  const { id, updatedAt } = order
  const source = JSON.stringify([id, updatedAt, reload, revision])
  const current = result?.source === source ? result : null
  const receipts = new Map((current?.receipts ?? []).map(receipt => [receipt.operationId, receipt]))
  const payments = new Map((order.payments ?? []).map(payment => [payment.id, payment]))
  const refunded = new Map()
  for (const { paymentId, amount } of order.refunds ?? []) {
    refunded.set(paymentId, (refunded.get(paymentId) ?? 0) + Math.round(amount * 100))
  }

  useEffect(() => {
    if (!shown) return
    const controller = new AbortController()
    api('/demo-payments?orderId=' + encodeURIComponent(id), { signal: controller.signal }).then((incoming) => {
      if (!controller.signal.aborted) setResult({ ...incoming, source })
    }).catch((failure) => {
      if (!controller.signal.aborted) setResult({ source, error: failure.message || 'Не удалось загрузить тестовые операции.' })
    })
    return () => controller.abort()
  }, [shown, id, source])

  async function submitRefund(event) {
    event.preventDefault()
    if (!refund || !onRefund || working.current) return
    const fields = new FormData(event.currentTarget)
    const amount = Number(fields.get('amount'))
    if (!Number.isFinite(amount) || amount <= 0 || amount > refund.limit) {
      setError('Введите сумму в пределах остатка к возврату.')
      return
    }
    working.current = true
    setBusy(true)
    setError('')
    try {
      await onRefund(refund.payment, amount, refund.requestId)
      setRefund(null)
      setReload(value => value + 1)
    } catch (failure) {
      setError(failure.message || 'Не удалось проверить результат возврата.')
    } finally {
      working.current = false
      setBusy(false)
    }
  }

  return <section className="demo-payment-history" aria-label="Демонстрационные операции заказа">
    <div className="demo-payment-actions">
      <button type="button" className="btn ghost" aria-expanded={shown} aria-controls={listId}
        onClick={() => { setShown(value => !value); if (!shown) setReload(value => value + 1) }}>Демо-операции заказа</button>
      {shown && <button type="button" className="btn ghost" disabled={busy}
        onClick={() => setReload(value => value + 1)}>Обновить операции</button>}
    </div>
    <div id={listId} hidden={!shown}>
      {!current ? <p role="status">Загружаем тестовые операции…</p> : current.error ? <p role="alert">{current.error}</p>
        : current.operations?.length ? <ul className="demo-payment-history-list">
          {current.operations.map(operation => {
            const receipt = receipts.get(operation.id)
            const payment = payments.get(operation.nativeLedgerId)
            const limit = payment ? (Math.round(payment.amount * 100) - (refunded.get(payment.id) ?? 0)) / 100 : 0
            return <li key={operation.id} className="demo-payment-provider">
              <div className="demo-payment-provider-details">
                <strong>{demoCalculationLabels[operation.kind]} · {money(receipt ? receipt.amountKopecks / 100 : operation.amount)}</strong>
                <p>{[demoPaymentLabels[operation.method], demoOperationLabels[operation.status]].filter(Boolean).join(' · ')}</p>
                {operation.kind === 'settlement' && receipt && <p>Зачтено предоплатой · {money(receipt.prepaidKopecks / 100)}</p>}
                {receipt && <p>{demoReceiptLabels[receipt.status]}{receipt.providerId && ' · ' + receipt.providerId}</p>}
              </div>
              <div className="demo-payment-actions">
                {onOpen && <button type="button" className="btn ghost" disabled={busy}
                  onClick={() => onOpen({ operation, receipt })}>Подробнее</button>}
                {onRefund && operation.kind !== 'refund' && operation.status === 'confirmed' && limit > 0 &&
                  <button type="button" className="btn ghost" disabled={busy} onClick={() => {
                    setError('')
                    setRefund({ payment, limit, requestId: crypto.randomUUID() })
                  }}>Оформить возврат</button>}
              </div>
            </li>
          })}
        </ul> : <p className="crm-empty">Тестовых операций по заказу пока нет.</p>}
      {refund && <form key={refund.requestId} className="demo-payment-panel" aria-label="Тестовый возврат платежа" onSubmit={submitRefund}>
        <p>Доступно к возврату · {money(refund.limit)}</p>
        <label className="demo-payment-field">Сумма возврата, ₽
          <input name="amount" type="number" step="0.01" min="0.01" max={refund.limit} defaultValue={refund.limit}
            required disabled={busy} />
        </label>
        {error && <p className="demo-payment-error" role="alert">{error}</p>}
        <div className="demo-payment-actions">
          <button type="button" className="btn ghost" disabled={busy} onClick={() => setRefund(null)}>Отмена</button>
          <button type="submit" className="btn solid" disabled={busy}>Подтвердить тестовый возврат</button>
        </div>
      </form>}
    </div>
  </section>
}
