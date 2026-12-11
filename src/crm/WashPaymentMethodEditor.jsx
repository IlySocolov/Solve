import { useId, useLayoutEffect, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import WashPaymentMethods from './WashPaymentMethods.jsx'
import { METHOD, money } from './data.js'

export default function WashPaymentMethodEditor({ payments, pending, error, onBack, onSave, staticSbpReady }) {
  const [paymentId, setPaymentId] = useState(payments[0].id)
  const [method, setMethod] = useState(payments[0].method)
  const payment = payments.find(({ id }) => id === paymentId)
  const changed = method !== 'card' && (method !== 'sbp' || staticSbpReady) && method !== payment.method
  const dialog = useRef(null)
  const back = useRef(null)
  const title = useId()

  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    back.current?.focus({ preventScroll: true })
    return () => { if (element.open) element.close() }
  }, [])

  return <dialog ref={dialog} className="wash-order-confirm wash-order-payment-dialog" aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); if (!pending) onBack() }}>
    <form className="wash-order-confirm-body wash-order-payment" onSubmit={(event) => {
      event.preventDefault()
      if (changed && !pending) onSave(paymentId, method)
    }}>
      <button ref={back} type="button" className="btn ghost wash-order-back" disabled={pending} onClick={onBack}>
        <Icon name="chevLeft" size={16} />К заказу
      </button>
      <h2 id={title}>Изменить способ оплаты</h2>
      {payments.length > 1 ? <label className="wash-order-field">Платёж
        <select value={paymentId} onChange={(event) => {
          const nextPayment = payments.find(({ id }) => id === event.target.value)
          setPaymentId(nextPayment.id)
          setMethod(nextPayment.method)
        }} disabled={pending}>
          {payments.map(({ id, amount, method }, index) => <option value={id} key={id}>
            Платёж {index + 1} · {money(amount)} · {METHOD[method] ?? 'Оплата'}
          </option>)}
        </select>
      </label> : <p className="wash-order-muted">Сумма платежа <strong>{money(payment.amount)}</strong></p>}
      <WashPaymentMethods value={method} onChange={setMethod} disabled={pending} cardEnabled={payment.method === 'card'}
        sbpEnabled={staticSbpReady || payment.method === 'sbp'} />
      {error && <p className="wash-order-error" role="alert">{error}</p>}
      <button type="submit" className="btn solid" disabled={pending || !changed}>Сохранить</button>
    </form>
  </dialog>
}
