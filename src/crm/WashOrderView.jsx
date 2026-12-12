import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import DateField from '../components/DateField.jsx'
import Icon from '../components/Icon.jsx'
import { minuteMs } from '../../shared/service-booking.mjs'
import { formatWashDuration, hasWashWorkPlan, washBookingTimeAllowed, washWorkMinutes } from '../../shared/wash-booking.mjs'
import { selectableWashCategories, vehicleCategoryLabel } from '../../shared/wash-catalog.mjs'
import {
  washCheckoutTotals, washDiscountCents, washLineCents, washRequiresServiceAssignments, washServiceNeedsAssignee,
} from '../../shared/wash-checkout.mjs'
import { pendingWashSplitPayment } from '../../shared/wash-payment.mjs'
import { METHOD, money, moscowDate, WASH_RETAIL_SALE_TITLE } from './data.js'
import PhoneInput from './PhoneInput.jsx'
import VehicleModelInput from './VehicleModelInput.jsx'
import WashVehiclePhoto from './WashVehiclePhoto.jsx'
import { prepareWashVehiclePhoto } from './washPlateRecognition.js'
import { WashServiceSelection } from './WashIntakeSteps.jsx'
import { WashDiscountPill, WashPaymentInstructions } from './WashCheckoutSettings.jsx'
import { WashDeliveryCorrectionsMark } from './WashDeliveryCorrections.jsx'
import WashOrderTimer from './WashOrderTimer.jsx'
import WashPaymentMethods from './WashPaymentMethods.jsx'
import WashPaymentMethodEditor from './WashPaymentMethodEditor.jsx'
import { DemoOrderPaymentHistory, DemoPaymentFaultSelect, FiscalModeNotice } from './DemoOrderPayment.jsx'
import { checkoutMethodEnabled } from './demo-payment-labels.js'
import { useDemoOrderSettlement } from './useDemoPaymentFlow.js'
import { SbpCheckoutNotice } from './SbpCheckout.jsx'
import { TerminalCheckoutNotice, TerminalReceipt } from './TerminalCheckout.jsx'
import { canUseDynamicSbp } from './useSbpCheckout.js'
import { terminalCardAvailable, terminalOrderEligible } from './useTerminalCheckout.js'
import { WashBayField, WashServiceAssignments, WashServiceDiscounts } from './WashServiceCheckout.jsx'
import WashStockOrderItems from './WashStockOrderItems.jsx'
import { washLineValues, washOrderEmployeeNames, washStockQuantity } from './wash-service-selection.js'
import { washNetPaidKopecks, washSettlement } from './wash-payment-settlement.js'
import { hasWashPaymentDetails } from './wash-payment-details.js'
import { washOrderStatus } from './wash-order-status.js'
import { intakeId } from './detailingIntakeId.js'
import { discardWashOrderDraft, readWashOrderDraft, storeWashOrderDraft } from './wash-intake-draft.js'
import './wash-order-view.css'

const dates = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Moscow' })
const inputDates = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Moscow' })
const closedStatuses = ['closed', 'delivered', 'cancelled']
const cents = (value) => Math.round((Number(value) || 0) * 100)
const timestamp = (value) => value && Number.isFinite(Date.parse(value)) ? dates.format(new Date(value)) : ''
const inputTimestamp = (value) => value && Number.isFinite(Date.parse(value)) ? inputDates.format(new Date(value)).replace(' ', 'T') : ''

function orderStatus(order) {
  if (order.status === 'cancelled') return 'cancelled'
  return order.status === 'closed' || order.deliveredAt ? 'delivered' : order.status
}

function orderFacts(order, bays, employees) {
  const start = Date.parse(order.startedAt ?? order.scheduledAt)
  const duration = washWorkMinutes(order.items ?? [])
  return [
    ['Бокс', bays.find(({ id }) => id === order.bayId)?.name],
    ['Исполнители', washOrderEmployeeNames(order, employees)],
    ['Запись', timestamp(order.scheduledAt)],
    ['Приём автомобиля', timestamp(order.receivedAt)],
    ['Начало работ', timestamp(order.startedAt)],
    ['Плановое окончание', !order.startedAt && Number.isFinite(start) && hasWashWorkPlan(order.items) && dates.format(new Date(start + duration * 60_000))],
    ['Работы завершены', timestamp(order.completedAt)],
    ['Закрыт', timestamp(order.deliveredAt)],
  ]
}

function Facts({ entries }) {
  const filled = entries.filter(([, value]) => value || value === 0)
  return filled.length > 0 && <dl className="wash-order-facts">
    {filled.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
  </dl>
}

function Amount({ value }) {
  return <span className="wash-number">{money(value)}</span>
}

function OrderSectionHeading({ title, editLabel, onEdit, pending }) {
  return <header className="wash-order-section-head">
    <h2>{title}</h2>
    {onEdit && <button type="button" className="btn ghost wash-order-edit-action" aria-label={editLabel}
      aria-haspopup="dialog" disabled={pending} onClick={onEdit}><Icon name="pencil" size={16} /></button>}
  </header>
}

function ServiceRows({ items, employeeId, employees }) {
  const names = new Map(employees.map(employee => [employee.id, employee.name]))
  return items.length ? <ul className="wash-order-services">
    {items.map((item, index) => {
      const { id, serviceId, name, price, duration, quantity = 1, approval, washDiscount } = item
      const worker = names.get(item.employeeId === undefined ? employeeId : item.employeeId)
      const subtotal = washLineCents(item)
      return (
      <li key={id || serviceId || index}>
        <span><strong>{name || 'Услуга'}</strong>
          <small><Amount value={price} /> × {quantity}
            {item.stockProductId ? ' ' + (item.stockUnit ?? 'шт.') : ' · ' + formatWashDuration(duration * quantity)}
            {approval === 'pending' ? ' · Ждёт согласования' : approval === 'declined' ? ' · Отклонена' : ''}</small>
          {worker && <small>{worker}</small>}
          {washDiscount && <small className="wash-service-discount-label">{washDiscount.name} <WashDiscountPill percent={washDiscount.percent} /></small>}
        </span>
        <strong>{money((subtotal - washDiscountCents(subtotal, washDiscount)) / 100)}</strong>
      </li>)
    })}
  </ul> : <p className="wash-order-muted">Услуги ещё не выбраны.</p>
}

function newDraft(order) {
  return {
    version: order.updatedAt, items: (order.items ?? []).map(item => item.employeeId === undefined && order.employeeId
      ? { ...item, employeeId: order.employeeId } : item), vehicleCategoryId: order.vehicleCategoryId || '',
    clientName: order.clientName || '', phone: order.phone || '', vehicle: order.vehicle || '', plate: order.plate || '',
    notes: order.notes || '', bayId: order.bayId || '', employeeId: order.employeeId || '',
    scheduledAt: inputTimestamp(order.scheduledAt), washDiscount: order.washDiscount,
  }
}

function draftChanges(draft, saved) {
  const changes = {}
  for (const field of ['clientName', 'phone', 'vehicle', 'plate', 'notes']) {
    if (draft[field].trim() !== saved[field]) changes[field] = draft[field].trim()
  }
  for (const field of ['bayId', 'employeeId', 'vehicleCategoryId']) {
    if (draft[field] !== saved[field]) changes[field] = draft[field] || null
  }
  if (draft.scheduledAt !== saved.scheduledAt) changes.scheduledAt = draft.scheduledAt ? draft.scheduledAt + ':00+03:00' : null
  if ((draft.washDiscount?.id ?? draft.washDiscount) !== (saved.washDiscount?.id ?? saved.washDiscount)) {
    changes.washDiscountId = draft.washDiscount?.id ?? null
  }
  const lines = washLineValues(draft.items)
  if (JSON.stringify(lines) !== JSON.stringify(washLineValues(saved.items))) changes.items = lines
  return changes
}

function isEditableDeliveredService(item) {
  return !item.stockProductId && !item.stockWarehouseId && (!item.kind || item.kind === 'service')
}

function deliveredServiceChanges(items, savedItems) {
  const saved = new Map(savedItems.filter(isEditableDeliveredService).map(item => [item.id, item]))
  const lines = items.map(({ id, serviceId, quantity = 1 }) => ({ id, serviceId, quantity }))
  const unchanged = lines.length === saved.size && lines.every(({ id, serviceId, quantity }) => {
    const item = id && saved.get(id)
    return item && item.serviceId === serviceId && (item.quantity ?? 1) === quantity
  })
  return unchanged ? {} : { items: lines }
}

function paymentFacts(total, paid) {
  const settlement = washSettlement(total, paid)
  return [['Оплачено', <Amount value={paid} />], ...(settlement ? [[settlement[0], <Amount value={settlement[1]} />]] : [])]
}

function DetailsFields({ order, state, draft, setDraft, pending }) {
  const notesId = useId()
  const status = orderStatus(order)
  const canEditSchedule = status === 'scheduled' || (status === 'queued' && Boolean(order.scheduledAt))
  const duration = draft.items.length ? washWorkMinutes(draft.items) : order.bookingHoldMinutes ?? 0
  const bookingDay = draft.scheduledAt.slice(0, 10) || moscowDate()
  const hours = state.washHours
  const timeAllowed = useCallback((time) => {
    const start = Date.parse(bookingDay + 'T' + time + ':00+03:00')
    return washBookingTimeAllowed(start, start + duration * minuteMs, hours)
  }, [bookingDay, duration, hours])
  const set = (field, value) => setDraft((current) => ({ ...current, [field]: value }))
  return <div className="wash-order-detail-fields">
    <div className="wash-order-fields">
      <WashBayField className="wash-order-field" state={state} value={draft.bayId}
        onChange={value => set('bayId', value)} disabled={pending} />
      <label className="wash-order-field">Исполнитель на весь заказ
        <select value={draft.employeeId} onChange={(event) => set('employeeId', event.target.value)} disabled={pending}>
          <option value="">Не назначен</option>
          {draft.employeeId && !state.employees?.some(({ id }) => id === draft.employeeId) &&
            <option value={draft.employeeId}>Исполнитель отсутствует в списке</option>}
          {(state.employees ?? []).filter(({ id, dismissed }) => !dismissed || id === draft.employeeId)
            .map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
    </div>
    {canEditSchedule && <div className="wash-order-fields">
      <div className="wash-order-field">
        <span>Дата и время записи</span>
        <DateField type="datetime-local" value={draft.scheduledAt} onChange={(value) => set('scheduledAt', value)}
          required={status === 'scheduled'} disabled={pending} aria-label="Дата и время записи"
          isTimeAllowed={hours ? timeAllowed : undefined} />
      </div>
    </div>}
    <div className="wash-order-field">
      <label htmlFor={notesId}>Комментарий к заказу</label>
      <textarea className="wash-order-textarea" id={notesId} value={draft.notes} rows={3}
        onChange={(event) => set('notes', event.target.value)} disabled={pending} maxLength={4000} />
    </div>
  </div>
}

function CustomerFields({ draft, setDraft, pending }) {
  const set = (field, value) => setDraft(current => ({ ...current, [field]: value }))
  return <div className="wash-order-fields">
    <label className="wash-order-field">Имя клиента<input value={draft.clientName} maxLength={160} disabled={pending}
      onChange={(event) => set('clientName', event.target.value)} /></label>
    <label className="wash-order-field">Телефон<PhoneInput value={draft.phone} maxLength={48} disabled={pending}
      onChange={(event) => set('phone', event.target.value)} /></label>
    <label className="wash-order-field">Автомобиль
      <VehicleModelInput wash value={draft.vehicle} disabled={pending} onChange={(value) => set('vehicle', value)} />
    </label>
    <label className="wash-order-field">Госномер<input value={draft.plate} maxLength={32} disabled={pending} required
      autoCapitalize="characters" spellCheck={false} onChange={(event) => set('plate', event.target.value.toLocaleUpperCase('ru-RU'))} /></label>
  </div>
}

function OrderEditor({ order, state, draft, setDraft, onSave, onBack, pending, feedback }) {
  const dialog = useRef(null)
  const back = useRef(null)
  const title = useId()
  const assignmentHint = useId()
  const servicesOnly = draft.servicesOnly
  const categories = selectableWashCategories(state.vehicleCategories)
  const services = (state.services ?? []).filter(({ vehicleCategoryId }) => vehicleCategoryId === draft.vehicleCategoryId)
  const activeCategory = categories.some(category => category.id === draft.vehicleCategoryId)
  const previouslySaved = state.vehicleCategories?.find(category => category.id === draft.vehicleCategoryId)
  const set = (field, value) => setDraft((current) => ({ ...current, [field]: value }))
  const items = draft.items
  const isService = servicesOnly ? isEditableDeliveredService : item => !item.stockProductId
  const serviceItems = items.filter(isService)
  const stockItems = items.filter(item => !isService(item))
  const duration = washWorkMinutes(items)
  const savedItems = order.items ?? []
  const discountItems = servicesOnly ? savedItems : items
  const legacyDiscount = draft.washDiscount === undefined && !discountItems.some(item => item.washDiscount)
    ? (servicesOnly ? order.washLegacyDiscount ?? order.discount : order.discount) : 0
  const checkout = washCheckoutTotals(items, draft.washDiscount, legacyDiscount)
  const total = servicesOnly ? Math.max(0, checkout.total) : checkout.total
  const changes = servicesOnly ? deliveredServiceChanges(serviceItems, savedItems) : draftChanges(draft, newDraft(order))
  const reclassifying = !servicesOnly && draft.vehicleCategoryId !== (order.vehicleCategoryId ?? '')
  const needsCategory = reclassifying && !activeCategory
  const missingServices = reclassifying && serviceItems.length === 0
  const invalidStock = !servicesOnly && stockItems.some(item => washStockQuantity(item.quantity) === null)
  const requireAssignments = !servicesOnly && washRequiresServiceAssignments(orderStatus(order))
  const missingAssignees = requireAssignments || draft.assignmentsOnly
    ? new Set(serviceItems.filter(item => washServiceNeedsAssignee(item))) : undefined
  const needsAssignee = requireAssignments && missingAssignees.size > 0
  const canSave = !pending && !needsCategory && !missingServices && !invalidStock && !needsAssignee && Object.keys(changes).length > 0

  function changeServices(value) {
    if (!servicesOnly) {
      set('items', [...value, ...stockItems])
      return
    }
    const savedByService = new Map(savedItems.filter(item => item.serviceId && isEditableDeliveredService(item)).map(item => [item.serviceId, item]))
    const chosen = value.map(item => {
      const previous = !item.id && savedByService.get(item.serviceId)
      return previous ? { ...previous, quantity: item.quantity } : item
    })
    set('items', [...chosen, ...stockItems])
  }

  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    back.current?.focus({ preventScroll: true })
    return () => { if (element.open) element.close() }
  }, [])

  return <dialog ref={dialog} className="wash-order-confirm wash-order-service-dialog" aria-labelledby={title}
    onCancel={(event) => {
      if (event.target !== event.currentTarget) return
      event.preventDefault()
      if (!pending) onBack()
    }}>
    <form className="wash-order-editor wash-order-confirm-body" onSubmit={(event) => {
      event.preventDefault()
      if (canSave) onSave(changes)
    }}>
    <header className="wash-order-service-heading">
      <button ref={back} type="button" className="btn ghost wash-order-back" onClick={onBack} disabled={pending}>
        <Icon name="chevLeft" size={16} />К заказу
      </button>
      <div className="wash-order-section-head">
        <h2 id={title}>{draft.assignmentsOnly ? 'Назначить исполнителей' : 'Изменить услуги'}</h2>
        <strong className="wash-order-editor-total"><Amount value={total} />{!servicesOnly && ' · ' + formatWashDuration(duration)}</strong>
      </div>
      {servicesOnly && <div aria-live="polite"><Facts entries={paymentFacts(total, (washNetPaidKopecks(order) ?? 0) / 100)} /></div>}
    </header>
    {!draft.assignmentsOnly && <section className="crm-panel wash-order-section" aria-label="Услуги заказа">
      {!servicesOnly && <label className="wash-order-field">Класс автомобиля
        <select aria-label="Класс автомобиля" value={draft.vehicleCategoryId} disabled={pending} onChange={(event) => {
          const vehicleCategoryId = event.target.value
          setDraft(current => ({ ...current, vehicleCategoryId, items: current.items.filter(item => item.stockProductId) }))
        }}>
          <option value="" disabled>Выберите класс и подкласс</option>
          {draft.vehicleCategoryId && !activeCategory && <option value={draft.vehicleCategoryId} disabled>
            {previouslySaved ? vehicleCategoryLabel(previouslySaved) + ' · выберите подкласс' : 'Класс недоступен'}
          </option>}
          {categories.map((category) => <option key={category.id} value={category.id}>{vehicleCategoryLabel(category)}</option>)}
        </select>
      </label>}
      {needsCategory ? <p className="wash-order-muted">Категория изменилась. Выберите действующий класс или подкласс.</p>
        : missingServices && <p className="wash-order-muted">Выберите услуги по тарифу выбранного класса.</p>}
      {servicesOnly || (draft.vehicleCategoryId && (activeCategory || serviceItems.length > 0)) ? <WashServiceSelection
        services={servicesOnly && !activeCategory ? [] : services} folders={state.washSetup?.folders ?? []}
        items={serviceItems} onChange={changeServices} disabled={pending}
        capacity={100 - stockItems.length} />
        : <p className="wash-order-muted">Выберите класс, чтобы добавить услуги.</p>}
    </section>}
    {!servicesOnly && !draft.assignmentsOnly && (state.inventory || stockItems.length > 0) && <WashStockOrderItems inventory={state.inventory} items={stockItems}
      otherCount={serviceItems.length} onChange={value => set('items', [...serviceItems, ...value])} disabled={pending} />}
    {!servicesOnly && items.length > 0 && <>
      <details className="crm-panel wash-order-editor-block" open={draft.assignmentsOnly || needsAssignee || undefined}>
        <summary>Исполнители</summary>
        <WashServiceAssignments items={items} employees={state.employees ?? []} disabled={pending}
          missingAssignees={missingAssignees} assignmentHint={needsAssignee ? assignmentHint : undefined}
          onChange={value => set('items', value)} />
      </details>
      {!draft.assignmentsOnly && <details className="crm-panel wash-order-editor-block">
        <summary>Скидки</summary>
        <WashServiceDiscounts items={items} discounts={state.washCheckoutSettings?.discounts ?? []}
          orderDiscount={draft.washDiscount} disabled={pending} onChange={(lines, selected) => {
            setDraft(current => ({ ...current, items: lines, washDiscount: selected }))
          }} />
      </details>}
    </>}
    <footer className="wash-order-actions">
      {(feedback || invalidStock) && <p className="wash-order-error" role="alert">{feedback || 'Проверьте количество товаров.'}</p>}
      {needsAssignee && <p className="wash-order-error" id={assignmentHint} role="alert">Назначьте исполнителя.</p>}
      {servicesOnly && !feedback && !pending && !canSave && <p className="wash-order-muted">Измените состав услуг или количество, чтобы сохранить заказ.</p>}
      <button className="btn solid" type="submit" disabled={!canSave}>
        {pending ? 'Сохраняем…' : 'Сохранить изменения'}
      </button>
    </footer>
    </form>
  </dialog>
}

function DetailsEditor({ order, state, draft, setDraft, pending, feedback, onSave, onBack, mode }) {
  const dialog = useRef(null)
  const back = useRef(null)
  const title = useId()
  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    back.current?.focus({ preventScroll: true })
    return () => { if (element.open) element.close() }
  }, [])
  const changes = draftChanges(draft, newDraft(order))
  return <dialog ref={dialog} className="wash-order-confirm wash-order-details-dialog" aria-labelledby={title}
    onCancel={(event) => {
      event.preventDefault()
      const popup = event.currentTarget.querySelector('[popover]:popover-open')
      if (popup) popup.hidePopover()
      else if (!pending) onBack()
    }}>
    <form className="wash-order-confirm-body wash-order-details-form" onSubmit={(event) => {
      event.preventDefault()
      onSave(changes, draft.photoFile)
    }}>
      <button ref={back} type="button" className="btn ghost wash-order-back" disabled={pending} onClick={onBack}>
        <Icon name="chevLeft" size={16} />Назад
      </button>
      <h2 id={title}>{mode === 'contact' ? 'Клиент и автомобиль' : 'Изменить детали заказа'}</h2>
      {mode === 'contact' ? <>
        <CustomerFields draft={draft} setDraft={setDraft} pending={pending} />
        <label className="wash-order-field">{order.washVehiclePhotoId ? 'Заменить фото автомобиля' : 'Добавить фото автомобиля'}
          <input type="file" accept="image/*" disabled={pending}
            onChange={(event) => {
              const photoFile = event.target.files?.[0]
              setDraft(current => ({ ...current, photoFile }))
            }} />
        </label>
      </>
        : <DetailsFields state={state} order={order} draft={draft} setDraft={setDraft} pending={pending} />}
      <footer className="wash-order-detail-actions">
        {feedback && <p className="wash-order-error" role="alert">{feedback}</p>}
        <button type="submit" className="btn solid" disabled={pending || (!draft.photoFile && !Object.keys(changes).length)}>
          {mode === 'contact' ? 'Сохранить клиента и автомобиль' : 'Сохранить детали'}
        </button>
      </footer>
    </form>
  </dialog>
}

function Confirmation({ prompt, orderTitle, pending, feedback, onConfirm, onBack }) {
  const dialog = useRef(null)
  const back = useRef(null)
  const title = useId()
  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    back.current?.focus({ preventScroll: true })
    return () => { if (element.open) element.close() }
  }, [])
  return <dialog ref={dialog} className="wash-order-confirm" aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); if (!pending) onBack() }}>
    <div className="wash-order-confirm-body">
      <button ref={back} type="button" className="btn ghost wash-order-back" disabled={pending} onClick={onBack}>
        <Icon name="chevLeft" size={16} />Назад
      </button>
      <h2 id={title}>{prompt.title}</h2>
      <p>{orderTitle}</p>
      {prompt.description && <p className="wash-order-muted">{prompt.description}</p>}
      {feedback && <p className="wash-order-error" role="alert">{feedback}</p>}
      <button type="button" className="btn solid" disabled={pending} onClick={onConfirm}>{prompt.action}</button>
    </div>
  </dialog>
}

const finishPrompt = {
  title: 'Завершить мойку?', action: 'Подтвердить завершение', status: 'ready',
}
const cancelPrompt = {
  title: 'Отменить заказ?', action: 'Подтвердить отмену', status: 'cancelled',
}
const cancelSalePrompt = {
  title: 'Отменить продажу?', action: 'Подтвердить отмену', status: 'cancelled',
}

function PaymentDetailsDialog({ method, settings, onClose }) {
  const dialog = useRef(null)
  const closeButton = useRef(null)
  const title = useId()
  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    closeButton.current?.focus({ preventScroll: true })
    return () => { if (element.open) element.close() }
  }, [])

  function close() {
    dialog.current.close()
    onClose()
  }

  return <dialog ref={dialog} className="wash-order-confirm wash-payment-details-dialog" aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); close() }}>
    <div className="wash-order-confirm-body">
      <header className="wash-payment-details-heading">
        <button ref={closeButton} type="button" className="btn ghost wash-payment-details-close"
          aria-label="Закрыть реквизиты оплаты" onClick={close}>
          <Icon name="close" size={20} />
        </button>
        <h2 id={title}>{method === 'transfer' ? 'Оплата переводом' : 'Оплата по QR-коду'}</h2>
      </header>
      <WashPaymentInstructions method={method} payment={settings} />
    </div>
  </dialog>
}

function PaymentDialog({ payment, settings, balance, firstPayment, pending, error, onChange, onSplit, onSubmit, onBack, demoPayment, paymentCapabilities, settlement, settling,
  terminalCheckout, terminalCard, sbpCheckout, dynamicSbpConfigured, dynamicSbpSelected, sbpEnabled, cardEnabled, sale }) {
  const dialog = useRef(null)
  const back = useRef(null)
  const heading = useRef(null)
  const showDetailsButton = useRef(null)
  const [preview, setPreview] = useState(null)
  const title = useId()
  const { splitPart, splitFrom, mode } = payment
  const method = checkoutMethodEnabled(payment.method, demoPayment, sbpEnabled, cardEnabled) ? payment.method : ''
  const demo = Boolean(demoPayment)
  const remainder = splitPart === 'remainder'
  const zeroBalanceClosing = settling && balance === 0
  const fixedAmount = remainder || settling || terminalCard || dynamicSbpSelected
  const blocked = pending || terminalCheckout?.awaitingReply || sbpCheckout?.reserved
  const hasDetails = !demo && !dynamicSbpSelected && hasWashPaymentDetails(method, settings)
  const detailsOpen = hasDetails && preview && preview.method === method && preview.splitPart === splitPart && preview.splitFrom === splitFrom
  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    back.current?.focus({ preventScroll: true })
    return () => { if (element.open) element.close() }
  }, [])
  useLayoutEffect(() => {
    if (!splitPart) return
    dialog.current.scrollTop = 0
    heading.current.focus({ preventScroll: true })
  }, [splitPart])
  const amountField = <label className="wash-order-field">
    {terminalCard ? 'Сумма на терминал, ₽' : dynamicSbpSelected ? 'Сумма по ссылке, ₽' : 'Внесено, ₽'}
    <input value={fixedAmount ? String(balance) : payment.amount} inputMode="decimal" required disabled={blocked}
      readOnly={fixedAmount} onChange={(event) => onChange({ ...payment, amount: event.target.value })} />
  </label>
  function showDetails(nextMethod) {
    setPreview(!demo && !(nextMethod === 'sbp' && dynamicSbpConfigured) && hasWashPaymentDetails(nextMethod, settings)
      ? { method: nextMethod, splitPart, splitFrom } : null)
  }

  return <>
    <dialog ref={dialog} className="wash-order-confirm wash-order-payment-dialog" aria-labelledby={title}
      onCancel={(event) => { event.preventDefault(); if (!pending) onBack() }}>
      <form className="wash-order-confirm-body wash-order-payment" onSubmit={onSubmit}>
        <button ref={back} type="button" className="btn ghost wash-order-back" disabled={pending} onClick={onBack}>
          <Icon name="chevLeft" size={16} />К заказу
        </button>
        <h2 ref={heading} id={title} tabIndex={-1}>{zeroBalanceClosing ? 'Закрытие заказа'
          : mode === 'prepayment' ? 'Предоплата заказа' : splitPart ? 'Смежный платёж' : sale ? 'Оплата продажи' : 'Оплата заказа'}</h2>
        {!terminalCard && !terminalCheckout?.awaitingReply && <FiscalModeNotice capabilities={paymentCapabilities} inherited={settling} className="wash-order-muted" />}
        <TerminalCheckoutNotice checkout={terminalCheckout} active={terminalCard} />
        <SbpCheckoutNotice checkout={sbpCheckout} />
        {splitPart && <p className="wash-order-muted" role="status">Часть {remainder ? '2' : '1'} из 2</p>}
        <Facts entries={[[ 'К оплате', <Amount value={balance} /> ]]} />
        {settlement?.hasPrepayment && <Facts entries={[[ 'Принято предоплатой', <Amount value={settlement.prepaidKopecks / 100} /> ]]} />}
        {remainder && firstPayment && <Facts entries={[[
          'Первая часть принята', <><Amount value={firstPayment.amount} />{METHOD[firstPayment.method] && ' · ' + METHOD[firstPayment.method]}</>,
        ]]} />}
        {!mode && !splitPart && !settlement?.hasPrepayment && cents(balance) > 1 && <button type="button" className="btn ghost" disabled={blocked} onClick={onSplit}>
          Смежный платёж
        </button>}
        {splitPart && amountField}
        {!zeroBalanceClosing && <WashPaymentMethods value={method} onChange={(nextMethod) => {
          onChange({ ...payment, method: nextMethod,
            ...(nextMethod === 'cash' && payment.fault?.startsWith('bank-') && { fault: '' }) })
          showDetails(nextMethod)
        }} disabled={blocked} demoPayment={demoPayment} sbpEnabled={sbpEnabled} cardEnabled={cardEnabled} />}
        {hasDetails ? <button ref={showDetailsButton} type="button" className="btn ghost"
          aria-haspopup="dialog" disabled={pending} onClick={() => showDetails(method)}>
          {method === 'transfer' ? 'Показать номер' : 'Показать QR-код'}
        </button> : !demo && !dynamicSbpSelected && <WashPaymentInstructions method={method} payment={settings} />}
        {!splitPart && !zeroBalanceClosing && amountField}
        {demo && <DemoPaymentFaultSelect value={payment.fault} onChange={(fault) => onChange({ ...payment, fault })}
          method={zeroBalanceClosing ? null : method} disabled={pending}
          fiscal={settling || paymentCapabilities?.fiscalMode !== 'tracking'} />}
        {error && <p className="wash-order-error" role="alert">{error}</p>}
        <button type="submit" className="btn solid" disabled={blocked || (terminalCard && !terminalCheckout.canStart) ||
          (dynamicSbpSelected && !sbpCheckout.loaded)}>
          {terminalCard ? 'Оплатить' : dynamicSbpSelected ? 'Создать ссылку' : zeroBalanceClosing ? 'Подтвердить закрытие'
            : mode === 'prepayment' ? 'Подтвердить предоплату' : splitPart ? 'Принять' : 'Подтвердить оплату'}
        </button>
      </form>
    </dialog>
    {detailsOpen && <PaymentDetailsDialog method={method} settings={settings} onClose={() => {
      setPreview(null)
      showDetailsButton.current?.focus({ preventScroll: true })
    }} />}
  </>
}

function remainderPayment(firstPayment) {
  return { method: '', splitPart: 'remainder', splitFrom: firstPayment.id }
}

export default function WashOrderView({
  state, order, readOnly = false, canManage = true, onClose, onSave, onPayment, onEditPaymentMethod, onEditDeliveredServices,
  onShowCorrections, onIntake, onReportDraft, onRequestDiscard, demoPayment, paymentCapabilities = demoPayment?.capabilities, terminalCheckout,
  sbpCheckout, sbpEnabled, canManagePayments = canManage, canViewPaymentDetails = true, openPayment = false,
  draftScope, onDraftChange, offline = false,
}) {
  const [draft, setDraft] = useState(null)
  const [detailDraft, setDetailDraft] = useState(null)
  const [detailMode, setDetailMode] = useState('details')
  const [detailFeedback, setDetailFeedback] = useState('')
  const [methodEdit, setMethodEdit] = useState(null)
  const [prompt, setPrompt] = useState(null)
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [storageProblem, setStorageProblem] = useState('')
  const working = useRef(false)
  const editIntent = useRef(null)
  const storedIntent = useRef(null)
  const paymentRequest = useRef(null)
  const errorMessage = useRef(null)
  const heading = useRef(null)
  const orderGrid = useRef(null)
  const revealTimer = useRef(false)
  const workAction = useRef(null)
  const restoreActionFocus = useRef(false)
  const [editBaseline, setEditBaseline] = useState(null)
  const sale = order.washRetailSale === true
  const status = orderStatus(order)
  const terminal = closedStatuses.includes(status)
  const paymentPending = terminalCheckout?.awaitingReply || sbpCheckout?.reserved
  const editable = canManage && !readOnly && !terminal
  const canEditDeliveredServices = !sale && canManage && !readOnly && status === 'delivered' && Boolean(onEditDeliveredServices)
  const canEditPaymentMethod = canManagePayments && !readOnly && !offline && status === 'delivered' && !paymentPending && Boolean(onEditPaymentMethod)
  const terminalPayments = new Map(terminalCheckout?.operations.filter(({ paymentId }) => paymentId).map((operation) => [operation.paymentId, operation]))
  const editablePayments = canEditPaymentMethod ? (order.payments ?? []).filter(({ id }) =>
    id && !terminalPayments.has(id) && id !== sbpCheckout?.operation?.paymentId) : []
  const items = order.items ?? []
  const serviceItems = items.filter(item => !item.stockProductId)
  const stockItems = items.filter(item => item.stockProductId)
  const total = cents(order.total) / 100
  const paid = (washNetPaidKopecks(order) ?? 0) / 100
  const balance = Math.max(0, cents(total) - cents(paid)) / 100
  const pendingSplit = pendingWashSplitPayment(order)
  const settlement = useDemoOrderSettlement(order, demoPayment)
  const settlementChecking = settlement === undefined
  const canTakePayment = canManagePayments && editable && !offline && balance > 0 && !paymentPending
  const canTakeAdvance = !sale && demoPayment && paymentCapabilities?.prepayment !== false && canTakePayment && !pendingSplit && (paid === 0 || settlement?.hasPrepayment)
  const canTakeRegularPayment = canTakePayment && (status === 'ready' || !settlement?.hasPrepayment || pendingSplit)
  const [payment, setPayment] = useState(() => openPayment && sale && canTakeRegularPayment
    ? { method: 'cash', amount: String(balance) } : null)
  const activePayment = payment && pendingSplit && payment.splitFrom !== pendingSplit.id ? remainderPayment(pendingSplit) : payment
  const showPaymentDialog = canManagePayments && activePayment && editable && !offline && (balance > 0 || activePayment.mode === 'settlement')
  const settling = Boolean(activePayment && status === 'ready' && activePayment.mode !== 'prepayment' &&
    (activePayment.mode === 'settlement' || settlement?.hasPrepayment))
  const cardEnabled = Boolean(activePayment && !demoPayment && !activePayment.splitPart && !activePayment.mode &&
    !settling && terminalCardAvailable(terminalCheckout, order))
  const terminalCard = cardEnabled && activePayment.method === 'card'
  const dynamicSbpConfigured = Boolean(sbpCheckout?.ready || sbpCheckout?.reserved)
  const canUseSbpLink = Boolean(activePayment && !demoPayment && !activePayment.mode && activePayment.splitPart !== 'first' &&
    !settlement?.hasPrepayment && !settling && canUseDynamicSbp(sbpCheckout, order))
  const canSelectSbp = sbpEnabled !== false && (!dynamicSbpConfigured || canUseSbpLink)
  const dynamicSbpSelected = canSelectSbp && canUseSbpLink && activePayment.method === 'sbp'
  const [label, tone] = washOrderStatus(order)
  const category = state.vehicleCategories?.find(({ id }) => id === order.vehicleCategoryId)
  const duration = washWorkMinutes(items)
  const canCancel = editable && (sale ? canManagePayments && status === 'ready' && !paymentPending : ['scheduled', 'queued'].includes(status)) &&
    !order.completedAt && !order.deliveredAt && !paid && !sbpCheckout?.reserved
  const hasWork = serviceItems.some(({ approval }) => !approval || approval === 'approved')
  const hasBay = (state.bays ?? []).some(bay => bay.id === order.bayId)
  const canResume = !sale && (status === 'waiting' || (status === 'ready' && paid === 0))
  const canEnterWork = (status === 'queued' && hasWork) || canResume
  const requiresAssignee = (canEnterWork || status === 'in_progress') &&
    serviceItems.some(item => washServiceNeedsAssignee(item, order.employeeId))
  const timer = Number.isFinite(Date.parse(order.startedAt))
  const titleLabel = sale ? 'Продажа' : 'Заказ'
  const title = order.number != null ? titleLabel + ' №\u00a0' + order.number : titleLabel
  const changes = editBaseline && (draft ? draft.servicesOnly
    ? deliveredServiceChanges(draft.items.filter(isEditableDeliveredService), editBaseline.items ?? [])
    : draftChanges(draft, editBaseline)
    : detailDraft ? draftChanges(detailDraft, editBaseline) : null)
  const edited = Boolean(detailDraft?.photoFile || (changes && Object.keys(changes).length))

  const discard = useCallback(async () => {
    const intent = storedIntent.current
    if (!draftScope || !intent) return
    await discardWashOrderDraft(draftScope, order.id, intent)
    if (storedIntent.current === intent) {
      storedIntent.current = null
      onDraftChange?.(order.id, false)
    }
  }, [draftScope, onDraftChange, order.id])

  useEffect(() => {
    if (!draftScope) return
    let active = true
    readWashOrderDraft(draftScope, order.id).then((saved) => {
      if (!active || !saved?.form || editIntent.current) return
      if (!(saved.form.servicesOnly ? canEditDeliveredServices : editable)) {
        setFeedback('Черновик сохранён на устройстве. Заказ сейчас недоступен для редактирования.')
        return
      }
      editIntent.current = saved.intent
      storedIntent.current = saved.intent
      setPayment(null)
      setEditBaseline(saved.baseline)
      if (saved.editor === 'services') {
        setDraft(saved.form)
      } else {
        setDetailMode(saved.mode)
        setDetailDraft(saved.form)
      }
      if (saved.form.version !== order.updatedAt) {
        const warning = 'Заказ изменён на сервере. Правки остались в черновике.'
        if (saved.editor === 'services') setFeedback(warning)
        else setDetailFeedback(warning)
      }
    }).catch(() => {})
    return () => { active = false }
  }, [canEditDeliveredServices, draftScope, editable, order.id, order.updatedAt])

  useLayoutEffect(() => {
    if (!draftScope || !editIntent.current || !editBaseline || (!draft && !detailDraft)) return
    if (!edited) {
      void discard().catch(() => setStorageProblem('Не удалось удалить черновик с устройства.'))
      return
    }
    const intent = editIntent.current
    void storeWashOrderDraft(draftScope, order.id, {
      intent, form: draft ?? detailDraft, baseline: editBaseline,
      editor: draft ? 'services' : 'details', mode: detailMode,
    }).then(() => setStorageProblem('')).catch(() => setStorageProblem('Не удалось полностью сохранить черновик на устройстве.'))
    if (storedIntent.current !== intent) {
      storedIntent.current = intent
      onDraftChange?.(order.id, true)
    }
  }, [detailDraft, detailMode, discard, draft, draftScope, editBaseline, edited, onDraftChange, order.id])

  useLayoutEffect(() => {
    onReportDraft?.({ edited, pending, discard })
    return () => onReportDraft?.(null)
  }, [discard, edited, pending, onReportDraft])

  useEffect(() => {
    if (!edited || (draftScope && !storageProblem)) return
    const warn = (event) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [draftScope, edited, storageProblem])

  function closeEditor(close) {
    if (pending) return
    async function closeAfterDiscard() {
      try {
        await discard()
        editIntent.current = null
        setStorageProblem('')
        close()
      } catch {
        setStorageProblem('Не удалось удалить черновик с устройства.')
      }
    }
    if (edited && onRequestDiscard) onRequestDiscard(closeAfterDiscard)
    else void closeAfterDiscard()
  }

  useLayoutEffect(() => {
    if (feedback && !prompt && !payment && !draft && !methodEdit) errorMessage.current?.scrollIntoView({ block: 'nearest' })
  }, [feedback, prompt, payment, draft, methodEdit])

  useLayoutEffect(() => {
    if (pending || draft || detailDraft || !restoreActionFocus.current) return
    restoreActionFocus.current = false
    const target = workAction.current ?? heading.current
    target?.focus({ preventScroll: true })
  }, [pending, draft, detailDraft])

  useLayoutEffect(() => {
    if (pending || status !== 'in_progress' || !timer || !revealTimer.current) return
    revealTimer.current = false
    const panel = orderGrid.current?.querySelector('.wash-order-timer')
    const workArea = panel?.closest('.crm-main')
    if (workArea) {
      const scrollNeeded = panel.getBoundingClientRect().bottom - workArea.getBoundingClientRect().bottom
      if (scrollNeeded > 0) workArea.scrollTop += scrollNeeded + 8
    }
  }, [pending, status, timer])

  async function perform(action, after, report = setFeedback, allowed = editable) {
    if (!allowed || working.current) return
    if (offline) {
      report('Подключитесь к интернету, чтобы сохранить изменения.')
      return
    }
    working.current = true
    setPending(true)
    report('')
    try {
      const saved = await action()
      after?.(saved)
    } catch (error) {
      report(error?.message || 'Не удалось сохранить изменения.')
    } finally {
      working.current = false
      setPending(false)
    }
  }

  function closeMethodEditor() {
    setFeedback('')
    setMethodEdit(null)
  }

  function showPaymentMethodEditor() {
    setFeedback('')
    setMethodEdit({ payments: editablePayments, version: order.updatedAt })
  }

  function savePaymentMethod(paymentId, method) {
    return perform(() => onEditPaymentMethod(paymentId, method, methodEdit.version),
      closeMethodEditor, setFeedback, canEditPaymentMethod)
  }

  function showEditor(assignmentsOnly = false) {
    setFeedback('')
    setPayment(null)
    const baseline = newDraft(order)
    editIntent.current = intakeId()
    setEditBaseline(baseline)
    setDraft({ ...baseline, assignmentsOnly, servicesOnly: canEditDeliveredServices })
  }

  function saveDraft(changes) {
    if (!draft || !Object.keys(changes).length) return
    if (draft.version !== order.updatedAt) {
      setFeedback('Заказ уже изменён. Откройте редактирование заново, чтобы сохранить правки по текущей версии.')
      return
    }
    const save = draft.servicesOnly ? () => onEditDeliveredServices(changes.items, draft.version) : () => onSave(changes)
    return perform(save, () => {
      if (draft.assignmentsOnly) restoreActionFocus.current = true
      void discard().catch(() => setStorageProblem('Не удалось удалить черновик с устройства.'))
      editIntent.current = null
      setDraft(null)
    }, setFeedback, draft.servicesOnly ? canEditDeliveredServices : editable)
  }

  function showDetails(mode, assigningBay = false) {
    setDetailMode(mode)
    setDetailFeedback('')
    const baseline = newDraft(order)
    editIntent.current = intakeId()
    setEditBaseline(baseline)
    setDetailDraft({ ...baseline, assigningBay })
  }

  function saveDetails(changes, photoFile) {
    if (!detailDraft || (!photoFile && !Object.keys(changes).length)) return
    if (detailDraft.version !== order.updatedAt) {
      setDetailFeedback('Заказ уже изменён. Откройте редактирование заново, чтобы сохранить правки по текущей версии.')
      return
    }
    return perform(async () => {
      const washVehiclePhoto = photoFile ? await prepareWashVehiclePhoto(photoFile) : null
      return onSave(washVehiclePhoto ? { ...changes, washVehiclePhoto } : changes)
    }, () => {
      if (detailDraft.assigningBay) restoreActionFocus.current = true
      void discard().catch(() => setStorageProblem('Не удалось удалить черновик с устройства.'))
      editIntent.current = null
      setDetailDraft(null)
    }, setDetailFeedback)
  }

  function changeStatus(next, after) {
    if (sbpCheckout?.reserved && ['delivered', 'cancelled'].includes(next)) return
    setPayment(null)
    return perform(() => onSave({ status: next }), after)
  }

  function enterWork() {
    if (!canEnterWork || !hasBay || requiresAssignee) return
    return changeStatus('in_progress', () => {
      revealTimer.current = true
      const workArea = heading.current?.closest('.crm-main')
      if (workArea) workArea.scrollTop = 0
      heading.current?.focus({ preventScroll: true })
    })
  }

  function showPrompt(next) {
    setFeedback('')
    setPayment(null)
    setPrompt(next)
  }

  function closePrompt() {
    setFeedback('')
    setPrompt(null)
  }

  function showPayment(amount, mode) {
    if (!canManagePayments) return
    setFeedback('')
    setPayment(pendingSplit ? remainderPayment(pendingSplit) : { method: amount > 0 ? 'cash' : undefined, amount: String(amount), mode })
  }

  function showSplitPayment() {
    setFeedback('')
    setPayment({ method: '', amount: '', splitPart: 'first' })
  }

  function closePayment() {
    setPayment(null)
    setFeedback('')
  }

  function confirm() {
    if (!prompt || (prompt.status === 'ready' && (status !== 'in_progress' || requiresAssignee)) ||
        (prompt.status === 'cancelled' && !canCancel)) return closePrompt()
    return changeStatus(prompt.status, (saved) => {
      closePrompt()
      const remainder = cents(saved?.total) - cents(saved?.paid)
      if (prompt.status === 'ready' && remainder > 0) showPayment(remainder / 100)
    })
  }

  async function recordPayment(event) {
    event.preventDefault()
    if (!canManagePayments || !activePayment || settlementChecking || working.current || paymentPending) return
    if (terminalCard) {
      if (await terminalCheckout.start(balance)) closePayment()
      return
    }
    const { method, splitPart, splitFrom, mode } = activePayment
    const zeroBalanceClosing = settling && balance === 0
    if (!zeroBalanceClosing && !balance) return
    const raw = splitPart === 'remainder' || settling ? String(balance) : activePayment.amount.trim()
    const amount = Number(raw.replace(',', '.'))
    const validAmount = /^\d+(?:[,.]\d{1,2})?$/.test(raw) && Number.isFinite(amount) && amount > 0
    if (!zeroBalanceClosing && method && !checkoutMethodEnabled(method, demoPayment, canSelectSbp, cardEnabled)) {
      setFeedback('Этот способ оплаты выключен. Выберите другой.')
      return
    }
    if (dynamicSbpSelected) {
      if (sbpCheckout.loaded) await sbpCheckout.start()
      return
    }
    if (splitPart && !METHOD[method]) {
      setFeedback('Выберите способ оплаты.')
      return
    }
    if (splitPart === 'first' && (!validAmount || cents(amount) >= cents(balance))) {
      setFeedback('Первая часть должна быть больше нуля и меньше остатка по заказу.')
      return
    }
    if (!zeroBalanceClosing && (!validAmount || amount > balance || !METHOD[method])) {
      setFeedback('Укажите способ оплаты и сумму не больше остатка.')
      return
    }
    let calculationKind = 'payment'
    if (mode === 'prepayment') calculationKind = 'prepayment'
    else if (settling) calculationKind = 'settlement'
    else if (settlement?.hasPrepayment) calculationKind = 'prepayment'
    const signature = [calculationKind, splitPart, splitFrom, method, cents(amount), activePayment.fault].join(':')
    if (paymentRequest.current?.signature !== signature) {
      const id = crypto.randomUUID?.() ?? Array.from(
        crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0'),
      ).join('')
      paymentRequest.current = { signature, id }
    }
    const bankFaultWithoutTender = zeroBalanceClosing && activePayment.fault?.startsWith('bank-')
    const fiscalFaultWithoutKkt = !settling && paymentCapabilities?.fiscalMode === 'tracking' && activePayment.fault === 'kkt-offline'
    const options = {
      ...(splitPart && { splitPart, expectedBalanceKopecks: cents(balance), ...(splitFrom && { splitFrom }) }),
      ...(demoPayment && { fault: bankFaultWithoutTender || fiscalFaultWithoutKkt ? '' : activePayment.fault,
        calculationKind, expectedUpdatedAt: order.updatedAt }),
    }
    return perform(() => onPayment(amount, method, paymentRequest.current.id, options), (saved) => {
      paymentRequest.current = null
      const remaining = cents(saved?.total) - cents(saved?.paid)
      const firstPayment = pendingWashSplitPayment(saved)
      if (calculationKind === 'prepayment') closePayment()
      else if (firstPayment && remaining > 0) setPayment(remainderPayment(firstPayment))
      else if (remaining > 0) setPayment({ method, amount: String(remaining / 100) })
      else {
        closePayment()
        if (saved?.status === 'delivered') onClose()
      }
    })
  }

  function back() {
    if (pending) return
    onClose()
  }

  return <section className="wash-order-view" aria-label={sale ? WASH_RETAIL_SALE_TITLE : 'Заказ автомойки'}>
    <header className="wash-order-toolbar">
      <div className="wash-order-controls">
        <button type="button" className="btn ghost wash-order-back" onClick={back} disabled={pending}>
          <Icon name="chevLeft" size={16} />Назад
        </button>
        {editable && <div className="wash-order-actions" role="group" aria-label="Действия с заказом">
          {canCancel && <button type="button" className="btn ghost" disabled={pending}
            onClick={() => showPrompt(sale ? cancelSalePrompt : cancelPrompt)}>{sale ? 'Отменить продажу' : 'Отменить заказ'}</button>}
          {status === 'scheduled' && onIntake && <button type="button" className="btn solid" disabled={pending} onClick={() => onIntake(order)}>
            Принять автомобиль
          </button>}
          {status === 'queued' && !hasWork && <button type="button" className="btn solid" disabled={pending} onClick={() => showEditor()}>Добавить услуги</button>}
          {canEnterWork && !hasBay && <button ref={workAction} type="button" className="btn solid" disabled={pending}
            aria-haspopup="dialog" onClick={() => showDetails('details', true)}>
            Назначить бокс
          </button>}
          {requiresAssignee && <button ref={hasBay ? workAction : undefined} type="button" className={hasBay ? 'btn solid' : 'btn ghost'}
            disabled={pending} aria-haspopup="dialog" onClick={() => showEditor(true)}>
            Назначить исполнителей
          </button>}
          {canEnterWork && hasBay && !requiresAssignee && <button ref={workAction} type="button" className={status === 'ready' ? 'btn ghost' : 'btn solid'}
            disabled={pending} onClick={enterWork}>
            {status === 'queued' ? 'Подтвердить начало' : status === 'waiting' ? 'Продолжить работу' : 'Вернуть в работу'}
          </button>}
          {status === 'in_progress' && !requiresAssignee && <button type="button" className="btn solid" disabled={pending} onClick={() => {
            const [nextLabel] = washOrderStatus({ ...order, status: 'ready' })
            showPrompt({ ...finishPrompt, description: `Статус после завершения мойки — «${nextLabel}».` })
          }}>Завершить мойку</button>}
          {status === 'ready' && balance === 0 && (!sale || canManagePayments) && <button type="button" className="btn solid" disabled={pending || settlementChecking || sbpCheckout?.reserved}
            onClick={() => settlement?.hasPrepayment ? showPayment(0, 'settlement') : changeStatus('delivered', onClose)}>{sale ? 'Закрыть продажу' : 'Закрыть заказ'}</button>}
        </div>}
      </div>
      <div className="wash-order-heading">
        <h1 className="wash-order-title" ref={heading} tabIndex={-1}>{title}</h1>
        <span className="wash-order-status crm-badge" data-wash-order-tone={tone}>{label}</span>
        <WashDeliveryCorrectionsMark order={order} onOpen={onShowCorrections} disabled={pending} />
      </div>
    </header>
    {feedback && !prompt && !payment && !draft && !methodEdit && <p ref={errorMessage} className="wash-order-error" role="alert">{feedback}</p>}
    {storageProblem && !draft && !detailDraft && <p className="wash-order-error" role="alert">{storageProblem}</p>}
    <div className="wash-order-grid" ref={orderGrid}>
      {timer && <WashOrderTimer key={order.startedAt} order={order} />}
      <div className="wash-order-column wash-order-client-column">
        {!sale && <section className="crm-panel wash-order-section" aria-label="Клиент и автомобиль">
          <OrderSectionHeading title="Клиент и автомобиль" editLabel="Изменить клиента и автомобиль"
            onEdit={editable ? () => showDetails('contact') : undefined} pending={pending} />
          <WashVehiclePhoto order={order} className="wash-order-car-photo" alt="Фото автомобиля" />
          <Facts entries={[
            ['Автомобиль', order.vehicle], ['Класс', category && vehicleCategoryLabel(category)],
            ['Госномер', order.plate && <span className="wash-workspace-plate">{order.plate}</span>],
            ['Клиент', order.clientName], ['Телефон', order.phone && <span className="wash-number">{order.phone}</span>],
          ]} />
          {order.clientNote && <div className="wash-order-note"><strong>Комментарий к автомобилю</strong><p>{order.clientNote}</p></div>}
        </section>}
        <section className="crm-panel wash-order-section" aria-label={sale ? 'Товары' : 'Услуги заказа'}>
          <OrderSectionHeading title={sale ? 'Товары со склада' : 'Услуги'} editLabel="Изменить услуги"
            onEdit={!sale && (editable || canEditDeliveredServices) ? () => showEditor() : undefined} pending={pending} />
          {!sale && <ServiceRows items={serviceItems} employeeId={order.employeeId} employees={state.employees ?? []} />}
          {stockItems.length > 0 && <>
            {!sale && <h3 className="wash-order-stock-title">Товары со склада</h3>}
            <ServiceRows items={stockItems} employeeId={order.employeeId} employees={state.employees ?? []} />
          </>}
          <Facts entries={[
            ['Длительность', hasWashWorkPlan(serviceItems) && formatWashDuration(duration)],
            ...(!items.length && order.bookingHoldMinutes ? [['Зарезервировано', formatWashDuration(order.bookingHoldMinutes)]] : []),
            ...(order.washDiscount ? [['Скидка на заказ', <span className="wash-service-discount-label">
              {order.washDiscount.name} <WashDiscountPill percent={order.washDiscount.percent} />
            </span>]] : []),
            ...(order.discount ? [['Сумма скидки', <Amount value={order.discount} />]] : []),
            ['Итого', <Amount value={total} />],
          ]} />
        </section>
      </div>
      <div className="wash-order-column wash-order-details-column">
        {!sale && <section className="crm-panel wash-order-section" aria-label="Детали заказа">
          <OrderSectionHeading title="Детали заказа" editLabel="Изменить детали"
            onEdit={editable ? () => showDetails('details') : undefined} pending={pending} />
          <Facts entries={orderFacts(order, [...(state.bays ?? []), ...(state.archivedBays ?? [])], state.employees ?? [])} />
          {order.waitReason && status === 'waiting' && <div className="wash-order-note"><strong>Причина ожидания</strong><p>{order.waitReason}</p></div>}
          {order.notes && <div className="wash-order-note"><strong>Комментарий</strong><p>{order.notes}</p></div>}
        </section>}
        <section className="crm-panel wash-order-section" aria-label={sale ? 'Оплата продажи' : canViewPaymentDetails ? 'Оплата заказа' : 'Расчёт по заказу'}>
          <OrderSectionHeading title={canViewPaymentDetails ? 'Оплата' : 'Расчёт по заказу'} editLabel="Изменить способ оплаты"
            onEdit={editablePayments.length ? showPaymentMethodEditor : undefined} pending={pending} />
          {canViewPaymentDetails && <>
            {!(terminalCheckout?.enabled && terminalOrderEligible(order)) && !terminalPayments.size &&
              <FiscalModeNotice capabilities={paymentCapabilities} className="wash-order-muted" />}
            <TerminalCheckoutNotice checkout={terminalCheckout} />
            {!showPaymentDialog && <SbpCheckoutNotice checkout={sbpCheckout} />}
          </>}
          <Facts entries={status === 'cancelled' ? [['Оплачено', <Amount value={paid} />]] : paymentFacts(total, paid)} />
          {canViewPaymentDetails && !!order.payments?.length && <ul className="wash-order-services">{order.payments.map((entry) => (
            <li key={entry.id || entry.requestId}>
              <div><span><strong>{METHOD[entry.method] ?? 'Оплата'}</strong>
                <small>{[timestamp(entry.createdAt), entry.actor?.name].filter(Boolean).join(' · ')}</small></span>
                <TerminalReceipt operation={terminalPayments.get(entry.id)} />
              </div>
              <strong>{money(entry.amount)}</strong>
            </li>
          ))}</ul>}
          {canTakeRegularPayment && <button type="button" className="btn solid wash-order-payment-action"
            aria-haspopup="dialog" disabled={pending || settlementChecking} onClick={() => showPayment(balance)}>Принять оплату</button>}
          {canTakeAdvance && <button type="button"
            className={`btn ${canTakeRegularPayment ? 'ghost' : 'solid'} wash-order-payment-action`} aria-haspopup="dialog" disabled={pending || settlementChecking}
            onClick={() => showPayment(balance, 'prepayment')}>Принять предоплату</button>}
          {canViewPaymentDetails && demoPayment && <DemoOrderPaymentHistory order={order} onOpen={demoPayment.onOpen} revision={demoPayment.revision}
            onRefund={canManagePayments && !readOnly ? (payment, amount, requestId) => demoPayment.onRefund(order.id, payment, amount, requestId) : undefined} />}
        </section>
      </div>
    </div>
    {draft && (draft.servicesOnly ? canEditDeliveredServices : editable) && <OrderEditor state={state} order={order} draft={draft} setDraft={setDraft}
      onSave={saveDraft} pending={pending} feedback={feedback || storageProblem}
      onBack={() => closeEditor(() => { setDraft(null); setFeedback('') })} />}
    {detailDraft && editable && <DetailsEditor order={order} state={state} draft={detailDraft} setDraft={setDetailDraft}
      feedback={detailFeedback || storageProblem} pending={pending} mode={detailMode} onSave={saveDetails}
      onBack={() => closeEditor(() => setDetailDraft(null))} />}
    {prompt && editable && <Confirmation prompt={prompt} orderTitle={title} pending={pending}
      feedback={feedback} onConfirm={confirm} onBack={closePrompt} />}
    {methodEdit && canEditPaymentMethod && <WashPaymentMethodEditor payments={methodEdit.payments}
      pending={pending} error={feedback} onBack={closeMethodEditor} onSave={savePaymentMethod}
      staticSbpReady={sbpEnabled === true && !dynamicSbpConfigured} />}
    {showPaymentDialog && <PaymentDialog payment={activePayment} sale={sale}
      settings={state.washCheckoutSettings?.payment} demoPayment={demoPayment} paymentCapabilities={paymentCapabilities}
      terminalCheckout={terminalCheckout} terminalCard={terminalCard} sbpCheckout={sbpCheckout} sbpEnabled={canSelectSbp} cardEnabled={cardEnabled}
      dynamicSbpConfigured={dynamicSbpConfigured} dynamicSbpSelected={dynamicSbpSelected}
      settlement={settlement} settling={settling}
      balance={balance} firstPayment={pendingSplit} pending={pending || settlementChecking} error={feedback}
      onSubmit={recordPayment} onBack={closePayment} onSplit={showSplitPayment}
      onChange={(value) => { setPayment(value); setFeedback('') }} />}
  </section>
}
