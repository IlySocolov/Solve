import { useEffect, useRef, useState } from 'react'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import { api, crmBranchPath, METHOD, SERVICE_METHOD, money } from './data.js'
import { serviceInvoiceMethod, serviceUsesInvoicePayment } from '../../shared/service-payments.mjs'
import CrmSelect from '../components/CrmSelect.jsx'
import OrderActions from './OrderActions.jsx'
import { DemoOrderPaymentHistory, DemoPaymentFaultSelect, FiscalModeNotice } from './DemoOrderPayment.jsx'
import { checkoutMethodEnabled } from './demo-payment-labels.js'
import { ServiceStaticSbpQr } from './ServiceSbpSettings.jsx'
import { SbpCheckoutNotice } from './SbpCheckout.jsx'
import { TerminalCheckoutNotice, TerminalReceipt } from './TerminalCheckout.jsx'
import { canUseDynamicSbp } from './useSbpCheckout.js'
import { terminalCardAvailable } from './useTerminalCheckout.js'
import './order-operations.css'

const clock = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Moscow' })
const time = (value) => value ? clock.format(new Date(value)) : '—'
const sum = (value) => Math.round(value.reduce((total, entry) => total + Math.round(entry.amount * 100), 0)) / 100
const states = { scheduled: 'Записан', queued: 'В очереди', in_progress: 'В работе', waiting: 'Ожидает', ready: 'Готов', delivered: 'Выдан', cancelled: 'Отменён' }
const approvals = { pending: 'Ждёт согласования', approved: 'Подтверждено', declined: 'Отклонено', deferred: 'Отложено' }
const titles = {
  'order.created': 'Наряд создан', 'order.updated': 'Наряд обновлён', 'order.closed_edited': 'Изменён выданный наряд',
  'order.photo_added': 'Добавлено фото', 'stock.issued': 'Выдано со склада', 'payment.recorded': 'Оплата',
  'payment.refunded': 'Возврат', 'payment.voided': 'Платёж отменён', 'order.approval_link_created': 'Создана ссылка согласования',
  'order.document_issued': 'Сохранена версия документа',
}
const scheduleNames = { scheduledAt: 'Запись', promisedAt: 'Готовность к', bayId: 'Пост', employeeId: 'Исполнитель' }

function paymentPath(orderId, tail) { return `/orders/${encodeURIComponent(orderId)}/${tail}` }

export function OrderPayments({ order, dirty, readOnly, offline, onPayment, onVoidPayment, onUpdate, onBusyChange, onSuccess,
  demoPayment, settlement, paymentCapabilities = demoPayment?.capabilities, terminalCheckout, sbpCheckout, sbpEnabled, staticSbpVersion }) {
  const [entry, setEntry] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fault, setFault] = useState('')
  const [chosenMethod, setChosenMethod] = useState('')
  const pending = useRef(false)
  const entryPanel = useRef(null)
  const paymentSummary = useRef(null)
  const payments = order.payments ?? []
  const refunds = order.refunds ?? []
  const voidedPayments = order.voidedPayments ?? []
  const debt = Math.max(0, Math.round((order.total - order.paid) * 100)) / 100
  const refundedAmounts = new Map()
  for (const { paymentId, amount } of refunds) {
    refundedAmounts.set(paymentId, (refundedAmounts.get(paymentId) ?? 0) + Math.round(amount * 100))
  }
  const remaining = (payment) => (Math.round(payment.amount * 100) - (refundedAmounts.get(payment.id) ?? 0)) / 100
  const editable = !dirty && !readOnly && !offline && !terminalCheckout?.awaitingReply && !sbpCheckout?.reserved
  const invoiceOnly = serviceUsesInvoicePayment(order)
  const canUseTerminal = !demoPayment && !invoiceOnly && !entry?.prepayment && terminalCardAvailable(terminalCheckout, order)
  const terminalCard = canUseTerminal && !entry?.payment && chosenMethod === 'card'
  const dynamicSbpConfigured = Boolean(sbpCheckout?.ready || sbpCheckout?.reserved)
  const canUseSbpLink = !demoPayment && !invoiceOnly && !entry?.prepayment && !settlement?.hasPrepayment && canUseDynamicSbp(sbpCheckout, order)
  const canSelectSbp = sbpEnabled !== false && (!dynamicSbpConfigured || canUseSbpLink)
  const dynamicSbpSelected = canSelectSbp && canUseSbpLink && !entry?.payment && chosenMethod === 'sbp'
  const fixedAmount = terminalCard || dynamicSbpSelected
  const terminalPayments = new Map(terminalCheckout?.operations.filter(({ paymentId }) => paymentId).map((operation) => [operation.paymentId, operation]))
  const settlementChecking = Boolean(demoPayment) && settlement === undefined
  const canPrepay = demoPayment && paymentCapabilities?.prepayment !== false && editable && !invoiceOnly && debt > 0 && !['delivered', 'cancelled'].includes(order.status) &&
    (order.paid === 0 || settlement?.hasPrepayment)
  const needsFinalSettlement = settlement?.hasPrepayment && order.status !== 'delivered'
  const fiscalFault = paymentCapabilities?.fiscalMode !== 'tracking'
  const returned = sum(refunds)
  const manuallyManagedPayments = payments.filter(({ id }) => !terminalPayments.has(id) && id !== sbpCheckout?.operation?.paymentId)
  const refundablePayments = manuallyManagedPayments.filter((payment) => remaining(payment) > 0)
  const voidablePayments = onVoidPayment ? manuallyManagedPayments.filter((payment) => !refundedAmounts.has(payment.id)) : []
  const totals = [
    ['Поступило', sum(payments)],
    ...(returned > 0 ? [['Возвращено', returned], ['Оплачено за вычетом возвратов', order.paid]] : []),
    ...(debt > 0 ? [['Долг', debt]] : []),
  ]

  useEffect(() => {
    if (!entry || !entryPanel.current) return
    entryPanel.current.scrollIntoView({ block: 'nearest' })
    entryPanel.current.querySelector('.crm-order-payment-choice:not(:disabled), input:not(:disabled)')?.focus({ preventScroll: true })
  }, [entry])

  async function refundPayment(payment, amount, requestId, reason) {
    try {
      return await api(paymentPath(order.id, 'refunds'), { method: 'POST', body: {
        enterprise: 'service', paymentId: payment.id, requestId, amount, reason,
      } })
    } catch (failure) {
      if (!demoPayment || failure.code !== 'DEMO_PAYMENT_MANAGED') throw failure
      return demoPayment.onRefund(order.id, payment, amount, requestId, reason)
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (pending.current || !entry || !editable || (!entry.payment && settlementChecking)) return
    const fields = new FormData(event.currentTarget)
    const amount = Number(fields.get('amount'))
    const method = invoiceOnly ? serviceInvoiceMethod : fields.get('method')
    if (!entry.payment && (!method || !checkoutMethodEnabled(method, demoPayment, canSelectSbp, canUseTerminal))) {
      setError('Этот способ оплаты выключен. Выберите другой.')
      return
    }
    if (!entry.payment && method === 'card') {
      if (await terminalCheckout.start(fields.get('amount'))) setEntry(null)
      return
    }
    if (!entry.payment && method === 'sbp' && dynamicSbpConfigured) {
      if (sbpCheckout.loaded && await sbpCheckout.start()) setEntry(null)
      return
    }
    pending.current = true
    setBusy(true)
    onBusyChange?.(true)
    setError('')
    try {
      const saved = entry.payment
        ? await refundPayment(entry.payment, amount, entry.requestId, fields.get('reason'))
        : await onPayment(order.id, amount, method,
          entry.requestId, { quiet: Boolean(onSuccess), fault: !fiscalFault && fault === 'kkt-offline' ? '' : fault,
            ...(entry.prepayment && { calculationKind: 'prepayment', expectedUpdatedAt: order.updatedAt }) })
      onUpdate(saved)
      onSuccess?.(entry.payment ? 'Возврат записан.' : entry.prepayment ? 'Предоплата принята.' : 'Оплата записана.')
      setEntry(null)
    } catch (reason) { setError(reason.message) }
    finally {
      pending.current = false
      setBusy(false)
      onBusyChange?.(false)
    }
  }

  function select(next) { setEntry(next); setError(''); setFault(''); setChosenMethod('') }

  function chooseRefund(payment) {
    select({ payment, max: remaining(payment), requestId: crypto.randomUUID() })
  }

  function closePaymentChoice() {
    paymentSummary.current?.querySelector('button')?.focus({ preventScroll: true })
    select(null)
  }

  function chooseVoid(payment) {
    closePaymentChoice()
    onVoidPayment(payment)
  }

  const paymentActions = []
  if (refundablePayments.length > 0) paymentActions.push({ label: 'Оформить возврат', onSelect: () => {
    if (refundablePayments.length === 1) chooseRefund(refundablePayments[0])
    else select({ choosePayment: 'refund' })
  } })
  if (voidablePayments.length > 0) paymentActions.push({ label: 'Отменить платёж', danger: true, onSelect: () => {
    if (voidablePayments.length === 1) {
      select(null)
      onVoidPayment(voidablePayments[0])
    }
    else select({ choosePayment: 'void' })
  } })
  const choosingRefund = entry?.choosePayment === 'refund'
  const choiceTitle = choosingRefund ? 'Выберите платёж для возврата' : 'Выберите платёж для отмены'
  const paymentChoices = choosingRefund ? refundablePayments : voidablePayments

  return <section className="crm-order-operations" aria-label="Оплаты наряда">
    {!canUseTerminal && !terminalPayments.size && <FiscalModeNotice capabilities={paymentCapabilities} inherited={needsFinalSettlement} />}
    <TerminalCheckoutNotice checkout={terminalCheckout} active={terminalCard} />
    <SbpCheckoutNotice checkout={sbpCheckout} />
    <div className="crm-order-payment-summary">{totals.map(([label, amount], index) => (
      <div key={label} className="crm-order-payment-total" ref={index === totals.length - 1 ? paymentSummary : undefined}>
        <div><span>{label}</span><strong>{money(amount)}</strong></div>
        {index === totals.length - 1 && editable && paymentActions.length > 0 && <OrderActions
          placement="payment-summary" label="Действия с оплатой" disabled={busy || Boolean(entry?.requestId)} actions={paymentActions} />}
      </div>
    ))}</div>
    {!readOnly && offline && <p className="crm-order-note">Для изменения оплат и возвратов подключитесь к интернету.</p>}
    {!offline && dirty && <p className="crm-order-note">Сохраните наряд перед изменением оплат.</p>}
    {editable && debt > 0 && order.status !== 'cancelled' && !needsFinalSettlement && <button type="button" className="btn solid"
      onClick={() => select({ max: debt, requestId: crypto.randomUUID() })} disabled={busy || settlementChecking || Boolean(entry)}>Записать оплату</button>}
    {canPrepay && <button type="button" className={settlement?.hasPrepayment ? 'btn solid' : 'btn ghost'}
      onClick={() => select({ max: debt, prepayment: true, requestId: crypto.randomUUID() })} disabled={busy || settlementChecking || Boolean(entry)}>
      Принять предоплату
    </button>}
    {payments.length > 0 || voidedPayments.length > 0 ? <ul className="crm-order-payments">
      {payments.map((payment) => <li key={payment.id}>
        <span className="crm-order-refund-description">
          <strong>{money(payment.amount)}</strong>
          <span>{SERVICE_METHOD[payment.method]} · {time(payment.createdAt)}{payment.actor?.name ? ` · ${payment.actor.name}` : ''}</span>
          <TerminalReceipt operation={terminalPayments.get(payment.id)} />
          {editable && onVoidPayment && refundedAmounts.has(payment.id) &&
            <small className="crm-order-note">Платёж с возвратом нельзя отменить.</small>}
        </span>
      </li>)}
      {refunds.map((refund) => <li key={refund.id}>
        <span className="crm-order-refund-description">
          <span className="crm-badge amber">Возврат</span>
          <strong>−{money(refund.amount)}</strong>
          <span>{time(refund.createdAt)} · {refund.reason}{refund.actor?.name ? ` · ${refund.actor.name}` : ''}</span>
        </span>
      </li>)}
      {voidedPayments.map((payment) => <li key={payment.id} className="crm-order-payment-voided">
        <span className="crm-order-refund-description">
          <span className="crm-badge amber">Платёж отменён</span>
          <strong>{money(payment.amount)}</strong>
          <span>{SERVICE_METHOD[payment.method]} · {time(payment.createdAt)}</span>
          <span>Отмена {time(payment.voidedAt)}{payment.voidedBy?.name ? ` · ${payment.voidedBy.name}` : ''}</span>
        </span>
      </li>)}
    </ul> : <p className="crm-order-note">Поступлений пока нет.</p>}
    {demoPayment && <DemoOrderPaymentHistory order={order} onOpen={demoPayment.onOpen} revision={demoPayment.revision} />}
    {entry?.choosePayment && <section ref={entryPanel} className="crm-operation-form crm-panel" aria-label={choiceTitle}>
      <h3>{choiceTitle}</h3>
      {paymentChoices.length === 0 && <p className="crm-order-note">Доступных платежей больше нет.</p>}
      {paymentChoices.map((payment) => <button key={payment.id} type="button" className="btn ghost crm-order-payment-choice"
        onClick={() => choosingRefund ? chooseRefund(payment) : chooseVoid(payment)} disabled={busy || !editable}>
        <span>{SERVICE_METHOD[payment.method]} · {time(payment.createdAt)}{payment.actor?.name ? ` · ${payment.actor.name}` : ''}</span>
        <span>{money(payment.amount)}{choosingRefund && ` · доступно к возврату ${money(remaining(payment))}`}</span>
      </button>)}
      <div className="crm-operation-actions"><button className="btn ghost" type="button" onClick={closePaymentChoice}>Отмена</button></div>
    </section>}
    {entry && !entry.choosePayment && <form key={entry.requestId} ref={entryPanel} className="crm-operation-form crm-panel crm-loading-region" onSubmit={submit}>
      <h3>{entry.payment ? `Возврат платежа от ${time(entry.payment.createdAt)}` : entry.prepayment ? 'Новая предоплата' : 'Новая оплата'}</h3>
      {entry.payment && <p className="crm-order-note">{SERVICE_METHOD[entry.payment.method]} · {money(entry.payment.amount)}</p>}
      <label>Сумма, ₽<input key={fixedAmount ? `fixed-${debt}` : 'manual'} name="amount" type="number" min="0.01" max={fixedAmount ? debt : entry.max}
        defaultValue={fixedAmount ? debt : entry.max} step="0.01" required readOnly={fixedAmount} disabled={busy || !editable} /></label>
      {entry.payment ? <label>Причина возврата<textarea name="reason" required maxLength={1000} disabled={busy || !editable} /></label>
        : <label>Способ оплаты<CrmSelect name="method"
          value={invoiceOnly ? serviceInvoiceMethod : checkoutMethodEnabled(chosenMethod, demoPayment, canSelectSbp, canUseTerminal) ? chosenMethod : ''}
          required disabled={busy || !editable}
          onChange={(event) => {
            const method = event.target.value
            setChosenMethod(method)
            if (method === 'cash' && fault.startsWith('bank-')) setFault('')
          }}>
          {invoiceOnly ? <option value={serviceInvoiceMethod}>{SERVICE_METHOD[serviceInvoiceMethod]}</option> : <>
            <option value="">Выберите способ</option>{Object.entries(METHOD).filter(([method]) => checkoutMethodEnabled(method, demoPayment, canSelectSbp, canUseTerminal))
              .map(([method, label]) => <option key={method} value={method}>{label}</option>)}
          </>}
        </CrmSelect></label>}
      {!dynamicSbpConfigured && !entry.payment && !invoiceOnly && chosenMethod === 'sbp' && Number.isSafeInteger(staticSbpVersion) &&
        <ServiceStaticSbpQr key={staticSbpVersion} version={staticSbpVersion} checkout />}
      {demoPayment && !entry.payment && !invoiceOnly && <DemoPaymentFaultSelect value={fault} onChange={setFault}
        method={chosenMethod} disabled={busy || !editable} fiscal={fiscalFault} />}
      {error && <CrmErrorNotice message={error} onDismiss={() => setError('')} />}
      <div className="crm-operation-actions"><button className="btn ghost" type="button" disabled={busy} onClick={() => select(null)}>Отмена</button>
        <button className="btn solid" type="submit" disabled={busy || !editable || (!entry.payment && settlementChecking) ||
          (terminalCard && !terminalCheckout.canStart) || (dynamicSbpSelected && !sbpCheckout.loaded)}>
          {entry.payment ? 'Записать возврат' : entry.prepayment ? 'Подтвердить предоплату' : terminalCard ? 'Оплатить'
            : dynamicSbpSelected ? 'Создать ссылку' : 'Записать оплату'}
        </button></div>
      {busy && !onBusyChange && <CrmLoading mode="overlay" label={entry.payment ? 'Записываем возврат' : 'Записываем оплату'} />}
    </form>}
  </section>
}

export function OrderHistory({ order, employees, bays }) {
  const [result, setResult] = useState(null)
  const revision = `${order.id}:${order.updatedAt}`
  const data = result?.revision === revision ? result : null
  useEffect(() => {
    const controller = new AbortController()
    api(paymentPath(order.id, 'history'), { signal: controller.signal })
      .then((rows) => { if (!controller.signal.aborted) setResult({ revision, rows }) })
      .catch((error) => { if (!controller.signal.aborted) setResult({ revision, error: error.message }) })
    return () => controller.abort()
  }, [order.id, revision])
  function display(field, value) {
    if (!value) return '—'
    if (field === 'bayId') return bays.find(({ id }) => id === value)?.name ?? 'Пост из архива'
    if (field === 'employeeId') return employees.find(({ id }) => id === value)?.name ?? 'Сотрудник из архива'
    return time(value)
  }
  return <section className="crm-order-operations" aria-label="История наряда">
    {!data ? <CrmLoading label="Загрузка истории наряда" /> : data.error ? <p role="alert" className="crm-order-error">{data.error}</p>
      : !data.rows.length ? <p className="crm-order-note">Действий пока нет.</p> : <ul className="crm-operation-history">
        {data.rows.map(({ id, event, createdAt, details }) => <li key={id} className="crm-panel">
          <header><strong>{titles[event] ?? 'Действие по наряду'}</strong><small>{time(createdAt)}{details.actor?.name ? ` · ${details.actor.name}` : ''}</small></header>
          {details.previousStatus && details.previousStatus !== details.status && <p>{states[details.previousStatus]} → {states[details.status]}</p>}
          {details.amount != null && <p>{event === 'payment.refunded' ? '−' : ''}{money(details.amount)}{details.reason ? ` · ${details.reason}` : ''}</p>}
          {details.schedule?.map(({ field, from, to }) => <p key={field}>{scheduleNames[field]} · {display(field, from)} → {display(field, to)}</p>)}
          {details.lines?.map(({ id: itemId, from, to }) => <p key={itemId}>
            {!from ? 'Добавлено · ' : !to ? 'Удалено · ' : ''}{(to ?? from).name}
            {from && to && from.price !== to.price ? ` · ${money(from.price)} → ${money(to.price)}` : ''}
            {from && to && from.quantity !== to.quantity ? ` · ${from.quantity} → ${to.quantity}` : ''}
            {from && to && from.approval !== to.approval ? ` · ${approvals[to.approval]}` : ''}
          </p>)}
        </li>)}
      </ul>}
  </section>
}

export function ApprovalLink({ order, dirty, onBusyChange }) {
  const [link, setLink] = useState(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const updating = useRef(false)
  const pending = order.items.filter(({ approval }) => approval === 'pending')

  async function createLink() {
    if (updating.current || dirty || !pending.length) return
    updating.current = true
    setBusy(true)
    onBusyChange?.(true)
    setStatus('')
    setError('')
    try {
      const result = await api(paymentPath(order.id, 'approval-link'), { method: 'POST', body: {} })
      const params = new URLSearchParams({ token: result.token, branch: crmBranchPath() })
      setLink({ url: `${location.origin}/approval#${params}`, expiresAt: result.expiresAt })
    } catch (reason) { setError(reason.message) }
    finally {
      updating.current = false
      setBusy(false)
      onBusyChange?.(false)
    }
  }

  async function copyLink() {
    setStatus('')
    setError('')
    try {
      await navigator.clipboard.writeText(link.url)
      setStatus('Ссылка скопирована.')
    } catch {
      setError('Не удалось скопировать ссылку. Выделите её в поле и скопируйте вручную.')
    }
  }

  return <div className="crm-approval-share">
    {dirty && <p className="crm-order-note">Сохраните изменения перед отправкой сметы.</p>}
    <div className="crm-operation-actions">
      <button type="button" className="btn ghost" disabled={busy || dirty || !pending.length} onClick={createLink}>{link ? 'Создать новую ссылку' : 'Создать ссылку для клиента'}</button>
      {busy && !onBusyChange && <CrmLoading mode="inline" label="Загрузка согласования с клиентом" />}
    </div>
    {link && <label>Ссылка действует до {time(link.expiresAt)}
      <input readOnly value={link.url} onFocus={(event) => event.target.select()} />
      <button type="button" className="btn ghost" onClick={copyLink} disabled={busy}>Скопировать ссылку</button>
    </label>}
    {error && <CrmErrorNotice message={error} onDismiss={() => setError('')} />}
    {status && <p role="status">{status}</p>}
  </div>
}
