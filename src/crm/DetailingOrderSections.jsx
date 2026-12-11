import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import Icon from '../components/Icon.jsx'
import { api, money } from './data.js'
import './detailing-order-sections.css'

const OrderDocuments = lazy(() => import('./ServiceDocumentsPage.jsx').then(({ OrderDocuments }) => ({ default: OrderDocuments })))
const OrderHistory = lazy(() => import('./OrderOperations.jsx').then(({ OrderHistory }) => ({ default: OrderHistory })))
const OrderPayments = lazy(() => import('./OrderOperations.jsx').then(({ OrderPayments }) => ({ default: OrderPayments })))

const sections = {
  order: ['Наряд'],
  documents: ['Документы', 'Загрузка документов наряда'],
  history: ['История', 'Загрузка истории наряда'],
  payments: ['Оплаты', 'Загрузка оплат наряда'],
}

export function DetailingOrderTabs({ tab = 'order', order, canManagePayments, canViewFinancials = canManagePayments, busy, onSelect }) {
  if (!order) return null
  return <nav className="crm-order-tabs detailing-order-tabs" aria-label="Разделы заказ-наряда">
    {Object.entries(sections).filter(([id]) => id !== 'payments' || canViewFinancials).map(([id, [label]]) =>
      <button key={id} type="button" className="btn ghost" aria-pressed={tab === id} disabled={busy} onClick={() => onSelect(id)}>{label}</button>)}
  </nav>
}

function VoidPayment({ order, receipt, onClose, onUpdate, onBusyChange, onSuccess }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const dialog = useRef(null)
  const passwordInput = useRef(null)
  const pending = useRef(false)
  const title = useId()
  const endpoint = `/orders/${encodeURIComponent(order.id)}`
  const versionChanged = stale || order.updatedAt !== receipt.expectedUpdatedAt

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    passwordInput.current?.focus()
    return () => element.close()
  }, [])

  async function run(action, message) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    onBusyChange?.(true)
    setError('')
    try {
      const saved = await action()
      onUpdate(saved)
      onSuccess?.(message)
      onClose()
    } catch (reason) {
      setStale(reason.code === 'ORDER_VERSION_CHANGED')
      setError(reason.message || 'Не удалось выполнить действие.')
      if (reason.status === 403) requestAnimationFrame(() => passwordInput.current?.focus())
    } finally {
      pending.current = false
      setBusy(false)
      onBusyChange?.(false)
    }
  }

  function submit(event) {
    event.preventDefault()
    if (versionChanged || busy) return
    const password = new FormData(event.currentTarget).get('password')
    if (!password) return
    event.currentTarget.reset()
    void run(() => api(`${endpoint}/payments/${encodeURIComponent(receipt.payment.id)}/void`, {
      method: 'POST', body: { expectedUpdatedAt: receipt.expectedUpdatedAt, password },
    }), 'Платёж отменён.')
  }

  return <dialog ref={dialog} className="crm-order-dialog crm-order-layer detailing-order-void-dialog" aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}
    onClick={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <div className="crm-order-dialog-inner crm-loading-region">
      <header className="crm-order-head">
        <h2 id={title}>Отменить платёж?</h2>
        <button type="button" className="crm-order-icon crm-order-close" onClick={onClose} disabled={busy} aria-label="Закрыть окно"><Icon name="close" size={20} /></button>
      </header>
      <div className="crm-order-scroll crm-order-layer-content">
        <form className="crm-order-protected-form" onSubmit={submit}>
          <p className="crm-order-note">Платёж {money(receipt.payment.amount)} будет исключён из оплаченной суммы в CRM.</p>
          {versionChanged && <p className="crm-order-error" role="status">Наряд изменился. Обновите данные и повторите действие.</p>}
          <label className="crm-order-field"><span>Пароль текущей учётной записи</span>
            <input ref={passwordInput} name="password" type="password" autoComplete="current-password" required disabled={busy || versionChanged} />
          </label>
          <div className="crm-order-layer-actions">
            <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>Назад</button>
            {versionChanged
              ? <button type="button" className="btn ghost" disabled={busy} onClick={() => void run(() => api(`${endpoint}/current`), 'Данные наряда обновлены.')}>Обновить наряд</button>
              : <button type="submit" className="btn ghost crm-order-danger" disabled={busy}>Отменить платёж</button>}
          </div>
          <CrmErrorNotice message={error} onDismiss={() => setError('')} />
        </form>
      </div>
      {busy && <CrmLoading mode="overlay" label="Обновляем оплаты наряда" />}
    </div>
  </dialog>
}

function DetailingOrderPayments({ order, dirty, readOnly, offline, canVoidPayments, onPayment, onUpdate, onBusyChange, onSuccess, checkout }) {
  const [voidReceipt, setVoidReceipt] = useState(null)
  const [paymentBusy, setPaymentBusy] = useState(false)
  const editable = !readOnly && Boolean(onPayment && onUpdate)
  const editableVoid = editable && canVoidPayments && !dirty && !offline

  function changePaymentBusy(value) {
    setPaymentBusy(value)
    onBusyChange?.(value)
  }

  return <>
    <OrderPayments {...checkout} order={order} dirty={dirty} readOnly={!editable} offline={offline}
      onPayment={onPayment} onUpdate={onUpdate} onSuccess={onSuccess} onBusyChange={changePaymentBusy}
      onVoidPayment={editableVoid ? (payment) => setVoidReceipt({ payment, expectedUpdatedAt: order.updatedAt }) : undefined} />
    {paymentBusy && <CrmLoading mode="overlay" label="Обновляем оплаты наряда" />}
    {editableVoid && voidReceipt && <VoidPayment key={voidReceipt.payment.id}
      order={order} receipt={voidReceipt} onUpdate={onUpdate} onClose={() => setVoidReceipt(null)} onBusyChange={onBusyChange} onSuccess={onSuccess} />}
  </>
}

export default function DetailingOrderSections({ tab = 'order', order, state, dirty, readOnly = false, offline,
  canManagePayments, canViewFinancials = canManagePayments, canVoidPayments, onPayment, onUpdate, onBusyChange, onConfigureProfile,
  onSuccess, initialDocumentType, buyerChangePending, checkout, children }) {
  if (!order || tab === 'order' || !Object.hasOwn(sections, tab) || (tab === 'payments' && !canViewFinancials)) return children
  const [title, loading] = sections[tab]

  return <section key={tab} className="crm-panel detailing-order-section crm-loading-region" aria-label={title} data-section={tab}>
    <Suspense fallback={<CrmLoading label={loading} />}>
      {tab === 'documents' && <>
        {dirty && <p className="crm-order-note" role="status">Документы сформированы из сохранённой версии наряда.</p>}
        <OrderDocuments order={order} readOnly={readOnly || offline} initialType={initialDocumentType} detailing
          onConfigureProfile={onConfigureProfile && !offline ? (type, issuerCompanyId) => onConfigureProfile({
            ...order, issuerCompanyId: issuerCompanyId ?? order.issuerCompanyId,
          }, type) : undefined}
          profileSetupBlocked={Boolean(dirty)} buyerChangePending={buyerChangePending}
          onSuccess={onSuccess} onBusyChange={onBusyChange} />
      </>}
      {tab === 'history' && <OrderHistory order={order} employees={state.employees}
        bays={[...state.bays, ...(state.archivedBays ?? [])]} />}
      {tab === 'payments' && <DetailingOrderPayments key={order.id} order={order} dirty={dirty} offline={offline}
        readOnly={readOnly || !canManagePayments} canVoidPayments={canVoidPayments} onPayment={onPayment} onUpdate={onUpdate}
        onSuccess={onSuccess} onBusyChange={onBusyChange} checkout={checkout} />}
    </Suspense>
  </section>
}
