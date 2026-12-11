import { useId, useLayoutEffect, useRef, useState } from 'react'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import CrmSelect from '../components/CrmSelect.jsx'
import Icon from '../components/Icon.jsx'
import { useConfirmAction } from '../components/confirmAction.js'
import { serviceInvoiceMethod, serviceUsesInvoicePayment } from '../../shared/service-payments.mjs'
import { SERVICE_METHOD, money, shortDate } from './data.js'
import { DemoPaymentFaultSelect, FiscalModeNotice } from './DemoOrderPayment.jsx'
import { checkoutMethodEnabled } from './demo-payment-labels.js'
import { ServiceStaticSbpQr } from './ServiceSbpSettings.jsx'
import { TerminalCheckoutNotice } from './TerminalCheckout.jsx'
import { SbpCheckoutNotice } from './SbpCheckout.jsx'
import { terminalCardAvailable } from './useTerminalCheckout.js'
import { canUseDynamicSbp } from './useSbpCheckout.js'
import './detailing-order-actions.css'

const primaryActions = {
  scheduled: ['queued', 'Принять автомобиль', 'check'],
  queued: ['in_progress', 'Начать работу', 'arrowRight'],
  in_progress: ['ready', 'Завершить работу', 'check'],
  waiting: ['in_progress', 'Продолжить работу', 'arrowRight'],
  ready: ['delivered', 'Выдать автомобиль', 'check'],
}

function DeliveryFields({ canManagePayments, balance, amount, onAmount, disabled, formId, methods, method, onMethod, fixed }) {
  if (!canManagePayments || balance <= 0) return null
  return <div className="detail-lifecycle-payment">
    <p>Остаток к оплате <strong>{money(balance)}</strong></p>
    <label htmlFor={formId + '-amount'}>Оплата при выдаче, ₽
      <input id={formId + '-amount'} type="text" inputMode="decimal" value={fixed ? balance : amount} disabled={disabled} readOnly={fixed}
        onChange={(event) => onAmount(event.target.value)} />
    </label>
    {(fixed || Number(amount.replace(',', '.')) > 0) && <label htmlFor={formId + '-method'}>Способ оплаты
      <CrmSelect id={formId + '-method'} name="method" value={method} onChange={(event) => onMethod(event.target.value)} required disabled={disabled}>
        <option value="">Выберите способ</option>
        {methods.map((value) => <option key={value} value={value}>{SERVICE_METHOD[value]}</option>)}
      </CrmSelect>
    </label>}
  </div>
}

export default function DetailingOrderActions({ order, previewTotal, canManagePayments, disabled, busy, dirty, hidePrimary = false, onChange,
  checkout, onDemoDelivery }) {
  const confirm = useConfirmAction()
  const formId = useId()
  const dialog = useRef(null)
  const pending = useRef(false)
  const paymentRequest = useRef(null)
  const [dialogState, setDialogState] = useState(null)
  const [amount, setAmount] = useState('')
  const [chosenMethod, setChosenMethod] = useState('')
  const [fault, setFault] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const status = order?.status === 'cancelled' ? 'cancelled'
    : order?.status === 'closed' || order?.deliveredAt ? 'delivered' : order?.status
  const next = primaryActions[status]
  const paymentPending = checkout?.terminalCheckout?.awaitingReply || checkout?.sbpCheckout?.reserved
  const locked = Boolean(disabled || busy || saving || paymentPending)
  const balance = Math.max(0, Math.round(((previewTotal ?? order?.total ?? 0) - (order?.paid ?? 0)) * 100)) / 100
  const paid = Math.round((order?.paid ?? 0) * 100) > 0
  const delivery = dialogState?.mode === 'delivery'
  const { terminalCheckout, sbpCheckout, staticSbpVersion, sbpEnabled, demoPayment, settlement, paymentCapabilities } = checkout ?? {}
  const advance = Boolean(demoPayment && settlement?.hasPrepayment)
  const settlementLoading = Boolean(demoPayment && settlement === undefined)
  const invoiceOnly = serviceUsesInvoicePayment(order)
  const terminalAvailable = !demoPayment && !invoiceOnly && terminalCardAvailable(terminalCheckout, order)
  const dynamicSbp = Boolean(sbpCheckout?.ready || sbpCheckout?.reserved)
  const sbpLink = !demoPayment && !invoiceOnly && !advance && canUseDynamicSbp(sbpCheckout, order)
  const selectSbp = !invoiceOnly && sbpEnabled !== false && (!dynamicSbp || sbpLink)
  const methods = invoiceOnly ? [serviceInvoiceMethod] : Object.keys(SERVICE_METHOD).filter((value) => value !== serviceInvoiceMethod &&
    checkoutMethodEnabled(value, demoPayment, selectSbp, terminalAvailable))
  const method = invoiceOnly ? serviceInvoiceMethod : methods.includes(chosenMethod) ? chosenMethod : ''
  const terminalCard = method === 'card' && terminalAvailable
  const sbpSelected = method === 'sbp' && dynamicSbp
  const fixedAmount = advance || terminalCard || sbpSelected
  const fiscalFault = advance || paymentCapabilities?.fiscalMode !== 'tracking'
  const debtAfterDelivery = !advance && canManagePayments && Number(amount.replace(',', '.')) < balance

  useLayoutEffect(() => {
    if (!dialogState) return
    const element = dialog.current
    if (!element) return
    element.showModal()
    return () => element.close()
  }, [dialogState])

  if (!order?.id || !next) return null

  function close() {
    if (pending.current) return
    setDialogState(null)
    setError('')
  }

  function open(mode) {
    if (locked || pending.current) return
    setError('')
    if (mode === 'delivery') {
      setAmount(String(canManagePayments ? balance : 0))
      setChosenMethod('')
      setFault('')
    }
    setDialogState({ mode, id: order.id, status })
  }

  function chooseMethod(value) {
    setChosenMethod(value)
    if (value === 'cash' && fault.startsWith('bank-')) setFault('')
  }

  function paymentRecorded() {
    setAmount('0')
    setChosenMethod('')
    setFault('')
    paymentRequest.current = null
  }

  async function apply(fields, prompt) {
    if (locked || pending.current) return
    pending.current = true
    try {
      if (prompt && !(await confirm({ ...prompt, message: `Заказ-наряд № ${order.number}` }))) return
      setSaving(true)
      setError('')
      const { demoSettlement, ...changes } = fields
      const result = demoSettlement ? await onDemoDelivery?.(demoSettlement) : await onChange(changes)
      if (result === false || (demoSettlement && !result)) return
      setDialogState(null)
      if (fields.status === 'delivered') paymentRequest.current = null
    } catch (reason) {
      setError(reason.message || 'Не удалось изменить заказ.')
    } finally {
      pending.current = false
      setSaving(false)
    }
  }

  async function submitDialog(event) {
    event.preventDefault()
    if (locked || !dialogState) return
    if (order.id !== dialogState.id || status !== dialogState.status) {
      setError('Статус заказа изменился. Закройте окно и проверьте заказ.')
      return
    }
    const fields = new FormData(event.currentTarget)
    if (!delivery) {
      const waitReason = String(fields.get('reason') ?? '').trim()
      if (!waitReason) {
        setError('Укажите причину ожидания.')
        return
      }
      return apply({ status: 'waiting', waitReason })
    }
    if (paymentPending || settlementLoading) return
    if (terminalCard || sbpSelected) {
      if (dirty) { setError('Сохраните изменения перед оплатой.'); return }
      if (terminalCard ? await terminalCheckout.start(balance) : await sbpCheckout.start()) paymentRecorded()
      return
    }
    if (advance && (dirty || !canManagePayments || (balance > 0 && invoiceOnly))) {
      setError(dirty ? 'Сохраните изменения перед формированием итогового чека.' :
        'Для итогового чека примите весь остаток через кассу.')
      return
    }
    const value = canManagePayments && balance > 0 ? (advance ? balance : Number(amount.replace(',', '.'))) : 0
    if (!Number.isFinite(value) || value < 0 || value > balance || Math.round(value * 100) / 100 !== value) {
      setError(`Укажите сумму оплаты от 0 до ${money(balance)} с точностью до копейки.`)
      return
    }
    if (value > 0 && !methods.includes(method)) {
      setError('Выберите способ оплаты.')
      return
    }
    const payload = { status: 'delivered' }
    if (value > 0 || advance) {
      const key = `${order.id}:${method}:${value}`
      if (paymentRequest.current?.key !== key) paymentRequest.current = { key, id: crypto.randomUUID() }
      if (demoPayment && (advance || ['cash', 'card', 'sbp'].includes(method))) {
        if (dirty) { setError('Сохраните изменения перед оплатой.'); return }
        payload.demoSettlement = { amount: value, method: value > 0 ? method : undefined,
          requestId: paymentRequest.current.id, fault: !fiscalFault && fault === 'kkt-offline' ? '' : fault, advance,
          onRecorded: paymentRecorded }
      } else payload.payment = { amount: value, method, requestId: paymentRequest.current.id }
    }
    return apply(payload)
  }

  const [nextStatus, nextLabel, icon] = next
  return <div className="detail-lifecycle">
    <div className="detail-lifecycle-actions" role="group" aria-label="Действия с заказом">
      {status === 'in_progress' && <button type="button" className="btn ghost" disabled={locked} onClick={() => open('wait')}>
        <Icon name="clock" size={17} />Поставить в ожидание
      </button>}
      {status === 'ready' && !order.notifiedAt && <button type="button" className="btn ghost" disabled={locked}
        onClick={() => apply({ status: 'ready', notifiedAt: true },
          { title: 'Отметить, что клиент уведомлён?', confirmLabel: 'Отметить уведомление' })}>
        <Icon name="bell" size={17} />Клиент уведомлён
      </button>}
      {status === 'ready' && <button type="button" className="btn ghost" disabled={locked}
        onClick={() => apply({ status: 'in_progress' }, { title: 'Вернуть заказ в работу?', confirmLabel: 'Вернуть в работу' })}>
        Вернуть в работу
      </button>}
      {!paid && <button type="button" className="btn ghost detail-lifecycle-cancel" disabled={locked}
        onClick={() => apply({ status: 'cancelled' }, { title: 'Отменить заказ?', confirmLabel: 'Отменить заказ', danger: true })}>
        Отменить заказ
      </button>}
      {!hidePrimary && <button type="button" className="btn solid" disabled={locked || (nextStatus === 'delivered' && (paymentPending || settlementLoading))}
        onClick={() => nextStatus === 'delivered' ? open('delivery') : apply({ status: nextStatus }, { title: `${nextLabel}?`, confirmLabel: nextLabel })}>
        <Icon name={icon} size={17} />{nextLabel}
      </button>}
    </div>
    {status === 'waiting' && order.waitReason && <p className="detail-lifecycle-note">{order.waitReason}</p>}
    {status === 'ready' && order.notifiedAt && <p className="detail-lifecycle-note">Клиент уведомлён · {shortDate(order.notifiedAt)}</p>}
    {saving && !busy && !dialogState && <CrmLoading mode="inline" label="Сохраняем статус заказа" />}
    {!dialogState && error && <CrmErrorNotice message={error} onDismiss={() => setError('')} />}
    {dialogState && <dialog ref={dialog} className="detail-lifecycle-dialog" aria-labelledby={formId + '-title'}
      onCancel={(event) => { event.preventDefault(); close() }}
      onClick={(event) => { if (event.target === event.currentTarget) close() }}>
      <form className="detail-lifecycle-form crm-loading-region" onSubmit={submitDialog} aria-busy={saving}>
        <h2 id={formId + '-title'}>{delivery ? 'Выдача автомобиля' : 'Поставить заказ в ожидание'}</h2>
        {delivery ? <>
          {canManagePayments && !terminalCard && !terminalCheckout?.awaitingReply &&
            <FiscalModeNotice capabilities={paymentCapabilities} inherited={advance} />}
          {canManagePayments && <>
            <TerminalCheckoutNotice checkout={terminalCheckout} active={terminalCard} />
            <SbpCheckoutNotice checkout={sbpCheckout} />
          </>}
          <DeliveryFields canManagePayments={canManagePayments} balance={balance} amount={amount} methods={methods} method={method}
            onMethod={chooseMethod} fixed={fixedAmount} onAmount={setAmount} disabled={locked || paymentPending} formId={formId} />
          {balance > 0 && method === 'sbp' && !dynamicSbp && Number.isSafeInteger(staticSbpVersion) &&
            <ServiceStaticSbpQr key={staticSbpVersion} version={staticSbpVersion} checkout />}
          {canManagePayments && demoPayment && (advance || (!invoiceOnly && method)) &&
            <DemoPaymentFaultSelect value={fault} onChange={setFault}
              method={advance && balance === 0 ? null : method} disabled={locked} fiscal={fiscalFault} />}
        </> :
          <label htmlFor={formId + '-reason'}>Причина ожидания
            <textarea id={formId + '-reason'} name="reason" rows={3} maxLength={1500} required disabled={locked}
              placeholder="Например, ждём согласование клиента" />
          </label>}
        {error && <CrmErrorNotice message={error} onDismiss={() => setError('')} />}
        <div className="detail-lifecycle-form-buttons">
          <button type="button" className="btn ghost" disabled={saving || busy} onClick={close}>Назад</button>
          <button type="submit" className="btn solid"
            disabled={locked || (delivery && (paymentPending || settlementLoading || ((terminalCard || sbpSelected) && (dirty ||
              (terminalCard ? !terminalCheckout.canStart : !sbpCheckout.loaded)))))}>{delivery
            ? terminalCard ? 'Оплатить' : sbpSelected ? 'Создать ссылку' : debtAfterDelivery ? 'Выдать с долгом' : 'Отметить выдачу'
            : 'Поставить в ожидание'}</button>
        </div>
        {saving && <CrmLoading mode="overlay" label="Сохраняем статус заказа" />}
      </form>
    </dialog>}
  </div>
}
