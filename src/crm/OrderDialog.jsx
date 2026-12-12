import { lazy, memo, Suspense, useCallback, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import DateField from '../components/DateField.jsx'
import CrmSelect from '../components/CrmSelect.jsx'
import Icon from '../components/Icon'
import { Toasts } from '../components/ui.jsx'
import ClientEditor from './ClientEditor.jsx'
import OrderActions from './OrderActions.jsx'
import { DemoPaymentFaultSelect, FiscalModeNotice } from './DemoOrderPayment.jsx'
import { checkoutMethodEnabled } from './demo-payment-labels.js'
import { useDemoOrderSettlement } from './useDemoPaymentFlow.js'
import { OrderApprovalFix } from './OrderApprovalFix.jsx'
import { api, crmApiPath, hasOutstandingBalance, METHOD, SERVICE_METHOD, SERVICE_PROCUREMENT_STATUS, STATUS, money as formatAmount, plateKey } from './data'
import OrderCatalogPicker from './OrderCatalogPicker.jsx'
import OrderProcurementFields from './OrderProcurementFields.jsx'
import ServiceBookings from './ServiceBookings.jsx'
import { ServiceStaticSbpQr } from './ServiceSbpSettings.jsx'
import { SbpCheckoutNotice } from './SbpCheckout.jsx'
import { TerminalCheckoutNotice } from './TerminalCheckout.jsx'
import { canUseDynamicSbp } from './useSbpCheckout.js'
import { terminalCardAvailable } from './useTerminalCheckout.js'
import { estimateServiceReadiness, formatServiceWorkDuration, nextServiceBookingTime, serviceReadinessMode, serviceWorkMinutes, serviceWorkStart } from '../../shared/service-readiness.mjs'
import OrderIdentifierLookup from './OrderIdentifierLookup.jsx'
import OrderClientLookup from './OrderClientLookup.jsx'
import { knownOrderVehicle, phoneKey, VIN_PATTERN } from './orderClientIndex.js'
import { ExpandingTextarea, NumberInput } from './OrderInputFields.jsx'
import VehicleModelInput from './VehicleModelInput.jsx'
import { orderDrafts, removeDraft, writeDraft } from './orderDrafts.js'
import { formatSavedPhone } from './orderPhone.js'
import { formatStoredPhone } from './phone-format.js'
import useDetailingPhotoDraft from './useDetailingPhotoDraft.js'
import { normalizeOrderDraft } from '../../shared/order-draft.mjs'
import { serviceOrderRecommendations, serviceOrderRecommendationsLimit } from '../../shared/service-order-recommendations.mjs'
import { serviceDiscountKopecks, serviceLineKopecks } from '../../shared/service-order-money.mjs'
import { withoutDetailingPhoto } from '../../shared/detailing-intake.mjs'
import useWorkspaceLiveUpdates from './useWashLiveUpdates.js'
import { defaultServiceHours, minuteMs, serviceBookingTimeAllowed } from '../../shared/service-booking.mjs'
import { serviceInvoiceMethod, serviceUsesInvoicePayment } from '../../shared/service-payments.mjs'
import { serviceStartAssignmentIssue } from '../../shared/service-start-assignments.mjs'
import { documentProfileGaps, primaryServiceCompanyId, serviceCompanyOptions, serviceDocumentCompany } from '../../shared/service-document-profile.mjs'
import { serviceDefaultWorkEntries } from '../../shared/service-default-works.mjs'
import { findWashSlots, formatWashDuration, hasWashWorkPlan, washWorkMinutes } from '../../shared/wash-booking.mjs'
import { vehicleCategoryLabel } from '../../shared/wash-catalog.mjs'
import ServiceDocumentParties from './ServiceDocumentParties.jsx'
import { prepareServiceDocumentPrint } from './service-document-print.js'
import './order.css'
import './service-intake-print.css'

const MOSCOW_INPUT_DATE = new Intl.DateTimeFormat('sv-SE', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Europe/Moscow',
})

const MOSCOW_DISPLAY_DATE = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Europe/Moscow',
})
const MOSCOW_DOCUMENT_DATE = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeZone: 'Europe/Moscow' })

const PRODUCTION_YEAR = /^[1-9][0-9]{3}$/
const fullVinPattern = new RegExp(`^${VIN_PATTERN}$`)
const EMPTY_LIST = []
const CLOSED_ORDER_STATUSES = ['delivered', 'cancelled']
const mileageNumber = new Intl.NumberFormat('ru-RU')
const stockQuantity = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
const orderEntryField = 'input:not([type="hidden"]), textarea, select, .crm-date-trigger'
const serviceItemGroups = [['service', 'Работы'], ['part', 'Запчасти'], ['consumable', 'Расходные материалы']]
const OrderDocuments = lazy(() => import('./ServiceDocumentsPage.jsx').then(({ OrderDocuments }) => ({ default: OrderDocuments })))
const OrderPhotos = lazy(() => import('./OrderPhotos.jsx'))
const ServiceOrderInspection = lazy(() => import('./ServiceOrderInspection.jsx'))
const inspectionFields = ['inspection', 'detailDefects', 'inspectionChecklist']
const approvalLabels = { approved: 'Подтверждено', pending: 'Ждёт согласования', declined: 'Отклонено', deferred: 'Отложено до следующего визита' }
const OrderHistory = lazy(() => import('./OrderOperations.jsx').then((module) => ({ default: module.OrderHistory })))
const OrderPayments = lazy(() => import('./OrderOperations.jsx').then((module) => ({ default: module.OrderPayments })))
const ApprovalLink = lazy(() => import('./OrderOperations.jsx').then((module) => ({ default: module.ApprovalLink })))
const approvalIssueFields = ['approval', 'approvalReason', 'approvedBy']
const discountIssueFields = ['discount', 'pieceworkCost', 'contractorCost']
const orderIssueFields = {
  ORDER_MASTER_REQUIRED: 'employeeId',
  SERVICE_BAY_REQUIRED: 'bayId',
  SERVICE_POST_INACTIVE: 'bayId',
  SERVICE_BOOKING_CONFLICT: 'scheduledAt',
  SERVICE_BOOKING_OUTSIDE_HOURS: 'scheduledAt',
  STOCK_NOT_ISSUED: 'stock',
  STOCK_INSUFFICIENT: 'stock',
  PROCUREMENT_NOT_ISSUED: 'procurement',
  ORDER_DELETE_STOCK_ISSUED: 'stock',
  ORDER_DELETE_PROCUREMENT_RECEIVED: 'procurement',
  ORDER_DELETE_PAYMENTS_EXIST: 'payments',
  PAYMENT_HAS_REFUNDS: 'payments',
  ORDER_VERSION_CHANGED: 'version',
}
const approvalItemChanges = ['name', 'partName', 'bodyPartId', 'price', 'quantity', 'kind', 'approval', 'approvalReason', 'approvalPhotoId']

function focusNextOrderField(control) {
  const form = control.closest('.crm-order-form')
  const layer = control.closest('.crm-order-layer')
  const fields = [...(layer || form).querySelectorAll(orderEntryField)]
  const index = fields.indexOf(control)
  if (index < 0) return
  for (let nextIndex = index + 1; nextIndex < fields.length; nextIndex += 1) {
    const candidate = fields[nextIndex]
    if (candidate.matches(':disabled') || candidate.closest('[popover], details:not([open]), dialog:not([open])') ||
      candidate.closest('.crm-order-layer') !== layer || !candidate.getClientRects().length) continue
    candidate.focus()
    if (document.activeElement === candidate) return
  }
  if (layer) {
    layer.querySelector('.crm-order-meta-done')?.focus()
    return
  }
  form.closest('.crm-order-dialog')?.querySelector(':is(.crm-order-toolbar, .crm-order-footer-actions) :is(.crm-order-save, .btn.solid):not(:disabled)')?.focus()
}

function advanceOnEnter(event) {
  const control = event.target
  if (event.key !== 'Enter' || event.defaultPrevented || event.nativeEvent.isComposing ||
    event.altKey || event.ctrlKey || event.metaKey || !control.matches(orderEntryField) || control.closest('[popover]')) return
  if (event.shiftKey && control.matches('textarea')) return
  if (control.classList.contains('crm-date-trigger') &&
    (control.getAttribute('aria-expanded') === 'true' || control.querySelector('.crm-date-placeholder'))) return
  event.preventDefault()
  focusNextOrderField(control)
}

function localValue(value) {
  return value ? MOSCOW_INPUT_DATE.format(new Date(value)).replace(' ', 'T') : ''
}

function defaultOrderTime(profile) {
  return localValue(nextServiceBookingTime(Date.now(), profile))
}

function displayedDate(value) {
  return value ? MOSCOW_DISPLAY_DATE.format(new Date(value)).replace(', ', ' ') : ''
}

function priceWithQuantity(item) {
  return serviceLineKopecks(item.price, item.quantity)
}

function isBillable(item) {
  return (item.approval ?? 'approved') === 'approved'
}

function filledOrderItemDetails(item, { canViewFinancials, warehouseName, reserved = 0, issued = 0 }) {
  const isWork = orderItemKind(item) === 'service'
  const stocked = hasStockLink(item)
  const duration = Number(item.duration)
  const minutes = isWork && duration > 0 && Number.isInteger(duration) ? formatServiceWorkDuration(duration) : ''
  const accrual = isWork && canViewFinancials && item.pieceworkAccrued != null && item.pieceworkAccrued !== ''
    ? formatAmount(Number(item.pieceworkAccrued)) : ''
  const hasApproval = !isBillable(item) || item.approvedAt || item.approvedBy || item.approvalReason || item.approvalPhotoId || item.decisionAt
  const approval = hasApproval ? [approvalLabels[item.approval || 'approved'], item.approvedBy || item.approvalReason,
    displayedDate(item.approvedAt || item.decisionAt),
  ].filter(Boolean).join(' · ') : ''
  const eta = item.procurementEta?.split('-').reverse().join('.')
  const procurement = !isWork && !stocked
    ? [SERVICE_PROCUREMENT_STATUS[item.procurementStatus], item.supplier, eta].filter(Boolean).join(' · ') : ''
  const unit = item.stockUnit || 'шт.'
  const stock = stocked ? [warehouseName,
    reserved > 0 && `В резерве ${stockQuantity.format(reserved)} ${unit}`,
    issued > 0 && `Выдано ${stockQuantity.format(issued)} ${unit}`,
  ].filter(Boolean).join(' · ') : ''
  return [
    { key: 'duration', label: 'Время работы', value: minutes },
    { key: 'accrual', label: 'Начисление мастеру', value: accrual },
    { key: 'approval', label: 'Согласование', value: approval },
    { key: 'procurement', label: 'Закупка у поставщика', value: procurement },
    { key: 'stock', label: 'Склад', value: stock },
  ].filter(({ value }) => value)
}

function subtotalCents(items, repair = true) {
  return items.reduce((sum, item) => isBillable(item) ? sum + (repair ? priceWithQuantity(item)
    : Math.round(Number(item.price) * Number(item.quantity) * 100)) : sum, 0)
}

function discountCents(subtotal, form) {
  const value = Number(form.discount)
  return form.discountMode === 'percent' ? serviceDiscountKopecks(subtotal, value) : Math.round(value * 100)
}

function vinKey(value = '') {
  return value.trim().toUpperCase()
}

function yearValue(value) {
  const year = String(value ?? '')
  return PRODUCTION_YEAR.test(year) ? year : ''
}

function splitPosition(item, parts = []) {
  const marker = item.bodyPartId ? item.name?.indexOf(' · ') ?? -1 : -1
  if (marker > -1) return { partName: item.name.slice(0, marker), name: item.name.slice(marker + 3) }
  return { partName: parts.find(({ id }) => id === item.bodyPartId)?.name || '', name: item.name || '' }
}

function orderItemKind(item) {
  if (item.kind === 'part') return 'part'
  if (item.kind === 'consumable' || item.kind === 'material') return 'consumable'
  return 'service'
}

function hasStockLink(item) {
  return Boolean(item?.stockProductId && item.stockWarehouseId)
}

function makeOrderItem(kind, source, { repair, bodyParts, recordStatus }) {
  return {
    id: crypto.randomUUID(),
    name: source?.name || '',
    price: source?.price ?? '',
    duration: source?.duration ?? 0,
    quantity: source?.quantity ?? 1,
    kind,
    bodyPartId: source?.bodyPartId,
    ...(repair ? {
      partName: bodyParts.find(({ id }) => id === source?.bodyPartId)?.name || '',
      ...(kind === 'service' && source?.id ? { serviceId: source.id } : {}),
      employeeId: '', costPrice: source?.costPrice ?? '', supplier: source?.supplier || '',
      approval: recordStatus === 'in_progress' ? 'pending' : 'approved',
      ...(source?.procurementStatus ? { procurementStatus: source.procurementStatus } : {}),
      ...(hasStockLink(source) ? { stockProductId: source.stockProductId, stockWarehouseId: source.stockWarehouseId, stockUnit: source.unit } : {}),
    } : {}),
  }
}

function stockKey(warehouseId, productId) {
  return `${warehouseId}/${productId}`
}

function inventoryForOrder(inventory, saved, items) {
  if (!inventory) return null
  const savedItems = saved?.status === 'cancelled' ? [] : saved?.items || []
  if (!savedItems.some(hasStockLink) && !items.some(hasStockLink)) return inventory
  const changes = new Map()
  const balances = new Map(inventory.balances.map((balance) => [stockKey(balance.warehouseId, balance.productId), balance]))
  for (const [lines, sign] of [[savedItems, 1], [items, -1]]) {
    for (const item of lines) {
      if (!hasStockLink(item) || !isBillable(item)) continue
      const key = stockKey(item.stockWarehouseId, item.stockProductId)
      changes.set(key, (changes.get(key) || 0) + sign * Math.round(Number(item.quantity) * 100))
      if (sign === 1 && !balances.has(key)) balances.set(key, {
        warehouseId: item.stockWarehouseId, productId: item.stockProductId, quantity: 0, costPrice: item.costPrice,
      })
    }
  }
  return {
    ...inventory,
    balances: [...balances].map(([key, balance]) => ({
      ...balance,
      available: Math.max(0, Math.round((balance.availableQuantity ?? balance.quantity) * 100) + (changes.get(key) || 0)) / 100,
    })),
  }
}

function serviceOrderStatus(order) {
  if (!order || order.status === 'cancelled') return order?.status
  return order.status === 'closed' || order.deliveredAt ? 'delivered' : order.status
}

function formCompanyId(order, fallback) {
  if (order?.issuerCompanyId === null) return ''
  return order?.issuerCompanyId ?? (order?.id ? primaryServiceCompanyId : fallback)
}

function formValues(source, status, repair, parts, defaultDate = '', defaultCompanyId = '') {
  return {
    plate: source?.plate || '',
    vin: repair ? vinKey(source?.vin || '') : source?.vin || '',
    vehicle: source?.vehicle || '',
    ...(repair ? { productionYear: yearValue(source?.productionYear), mileage: String(source?.mileage ?? '') } : {}),
    ...(!repair ? { vehicleCategoryId: source?.vehicleCategoryId || '' } : {}),
    clientName: source?.clientName || '',
    ...(repair ? { ownerId: source?.ownerId || '', issuerCompanyId: formCompanyId(source, defaultCompanyId) } : {}),
    organizationId: source?.organizationId || '',
    pieceworkCost: source?.pieceworkCost ?? '',
    contractorCost: source?.contractorCost ?? '',
    phone: repair ? formatStoredPhone(source?.phone) : source?.phone || '',
    notes: source?.notes || '',
    clientNote: source?.clientNote || '',
    bayId: source?.bayId || '',
    employeeId: source?.employeeId || '',
    status: (repair ? serviceOrderStatus(source) : source?.status) || status,
    scheduledAt: localValue(source?.scheduledAt) || defaultDate,
    promisedAt: localValue(source?.promisedAt),
    ...(repair && { readinessMode: serviceReadinessMode(source) }),
    items: (source?.items || []).map((item) => ({
      ...item,
      ...(repair ? splitPosition(item, parts) : {}),
      id: item.id || crypto.randomUUID(),
      quantity: item.quantity ?? 1,
      price: item.price ?? 0,
      ...(repair ? { kind: orderItemKind(item), employeeId: item.employeeId || '', costPrice: item.costPrice ?? '' } : {}),
      duration: item.duration ?? 0,
    })),
    inspection: source?.inspection || '',
    ...(repair && {
      detailDefects: source?.detailDefects ?? EMPTY_LIST,
      inspectionChecklist: source?.inspectionChecklist ?? EMPTY_LIST,
      recommendations: serviceOrderRecommendations(source),
    }),
    intakeEquipment: source?.intakeEquipment || '',
    diagnosis: source?.diagnosis || '',
    waitReason: source?.waitReason || '',
    discount: repair ? source?.discountValue ?? source?.discount ?? 0 : source?.discount ?? 0,
    discountMode: repair && source?.discountMode === 'percent' ? 'percent' : 'rubles',
  }
}

function restoreDraftForm(base, source, repair) {
  const saved = normalizeOrderDraft(source)
  if (Object.hasOwn(saved, 'urgentRecommendations')) {
    saved.recommendations = serviceOrderRecommendations(saved)
    delete saved.urgentRecommendations
  }
  const fields = { ...base, ...saved }
  if (repair) fields.readinessMode = serviceReadinessMode({ ...fields,
    readinessMode: saved.readinessMode ?? (Object.hasOwn(saved, 'promisedAt') ? undefined : fields.readinessMode) })
  fields.vin = vinKey(fields.vin)
  fields.productionYear = String(fields.productionYear ?? '')
  if (saved.items) fields.items = saved.items.map((item) => ({
    name: '', kind: 'service', price: 0, quantity: 1, duration: 0, ...item, id: item.id || crypto.randomUUID(),
  }))
  return fields
}

function draftConflict(draft, record) {
  return draft?.recordVersion && draft.recordVersion !== record?.updatedAt
    ? { done: false, code: 'ORDER_VERSION_CHANGED', message: 'Наряд изменялся после сохранения черновика. Сверьте данные перед сохранением.' }
    : null
}

function plannedTime(value, savedValue) {
  if (!value) return null
  if (savedValue && localValue(savedValue) === value) return savedValue
  const moment = Date.parse(value + ':00+03:00')
  return Number.isFinite(moment) ? new Date(moment).toISOString() : null
}

function bookingTimeError(form, record, profile) {
  const start = plannedTime(form.scheduledAt, record?.scheduledAt)
  const end = plannedTime(form.promisedAt, record?.promisedAt)
  const startChanged = start !== (record?.scheduledAt ?? null)
  const endChanged = end !== (record?.promisedAt ?? null)
  if (form.scheduledAt && (!start || (startChanged && !serviceBookingTimeAllowed(start, profile)))) {
    return { field: 'scheduledAt', message: 'Выберите время записи в рабочие часы СТО.' }
  }
  if (form.promisedAt && (!end || (endChanged && !serviceBookingTimeAllowed(end, profile, { closingAllowed: true })))) {
    return { field: 'promisedAt', message: 'Укажите время готовности в рабочие часы СТО.' }
  }
  if ((startChanged || endChanged) && start && end && Date.parse(end) <= Date.parse(start)) {
    return { field: 'promisedAt', message: 'Время готовности должно быть позже начала записи.' }
  }
  return null
}

function workflowError(form, status, repair, record, profile) {
  if (!plateKey(form.plate)) return { field: 'plate', message: 'Укажите госномер автомобиля.' }
  if (repair && form.productionYear && !PRODUCTION_YEAR.test(form.productionYear)) return { field: 'productionYear', message: 'Введите год выпуска четырьмя цифрами.' }
  if (status === 'scheduled' && !form.scheduledAt) return { field: 'scheduledAt', message: 'Выберите дату и время записи.' }
  if (status === 'waiting' && !form.waitReason.trim()) return { field: 'waitReason', message: 'Укажите причину ожидания.' }
  if (!repair && (!record || form.vehicleCategoryId !== (record.vehicleCategoryId || ''))) {
    if (!form.vehicleCategoryId) return { message: 'Выберите категорию машины.' }
    if (!form.items.some(({ serviceId }) => serviceId)) return { message: 'Добавьте услугу из прайса выбранной категории.' }
  }
  if (['in_progress', 'ready'].includes(status) && !form.items.some(isBillable)) {
    return { field: 'items', message: repair ? 'Добавьте хотя бы одну согласованную работу или материал.' : 'Добавьте хотя бы одну услугу.' }
  }
  return repair ? bookingTimeError(form, record, profile) : null
}

function encodeOrderDetails(form, repair, record, canViewFinancials, subtotal, canViewPayroll = canViewFinancials) {
  const fields = { ...form }
  delete fields.items
  if (!canViewPayroll) delete fields.pieceworkCost
  if (!canViewFinancials) delete fields.contractorCost
  if (!repair) {
    delete fields.discount
    delete fields.discountMode
  }
  return {
    ...fields,
    plate: form.plate.trim().toUpperCase(),
    vin: vinKey(form.vin),
    phone: repair && form.phone === '+7' ? '' : form.phone,
    bayId: form.bayId || null,
    employeeId: form.employeeId || null,
    scheduledAt: plannedTime(form.scheduledAt, record?.scheduledAt),
    promisedAt: plannedTime(form.promisedAt, repair ? record?.promisedAt : undefined),
    ...(repair ? {
      urgentRecommendations: '',
      discount: discountCents(subtotal, form) / 100,
      productionYear: form.productionYear ? Number(form.productionYear) : null,
      mileage: form.mileage ? Number(form.mileage) : null,
      issuerCompanyId: form.issuerCompanyId || null,
      organizationId: form.organizationId || null,
      ownerId: form.organizationId ? null : form.ownerId || null,
      ...(canViewPayroll && { pieceworkCost: Number(form.pieceworkCost || 0) }),
      ...(canViewFinancials && { contractorCost: Number(form.contractorCost || 0) }),
      discountMode: form.discountMode,
      discountValue: Number(form.discount),
    } : { vehicleCategoryId: form.vehicleCategoryId || null }),
  }
}

function serviceItemName(item) {
  return item.bodyPartId && item.partName ? `${item.partName} · ${item.name.trim()}` : item.name.trim()
}

function savedServiceItemName(item, previous, parts) {
  const initial = previous && splitPosition(previous, parts)
  return initial && previous.bodyPartId === item.bodyPartId &&
    initial.partName === item.partName && initial.name.trim() === item.name.trim() ? previous.name ?? '' : serviceItemName(item)
}

function awaitingApproval(item, previous, parts) {
  if (item.approval === 'pending') return true
  if (!isBillable(item) || !previous?.approvedAt || item.confirmApproval) return false
  // The server resets a prior confirmation when the quoted work or price changes.
  return savedServiceItemName(item, previous, parts).trim() !== previous.name ||
    Math.round(Number(item.price) * 100) / 100 !== previous.price ||
    Math.round(Number(item.quantity) * 100) / 100 !== previous.quantity
}

function encodeServiceItem(item, canViewFinancials, name = serviceItemName(item), canViewPayroll = canViewFinancials) {
  const stocked = hasStockLink(item)
  const service = orderItemKind(item) === 'service'
  return {
    id: item.id,
    name,
    price: Number(item.price),
    ...(stocked ? {
      stockProductId: item.stockProductId,
      stockWarehouseId: item.stockWarehouseId,
    } : canViewFinancials ? { costPrice: item.costPrice == null || item.costPrice === '' ? null : Number(item.costPrice) } : {}),
    quantity: Number(item.quantity),
    kind: item.kind || 'service',
    ...(service && { duration: Number(item.duration || 0), ...(item.serviceId && { serviceId: item.serviceId }) }),
    bodyPartId: item.bodyPartId || null,
    employeeId: item.employeeId || null,
    ...(canViewPayroll && service && {
      pieceworkAccrued: item.pieceworkAccrued === '' || item.pieceworkAccrued == null ? null : Number(item.pieceworkAccrued),
    }),
    ...(!service && !stocked && {
      supplier: (item.supplier || '').trim(),
      supplierId: item.supplierId || null,
      procurementStatus: item.procurementStatus || null,
      procurementEta: item.procurementEta || null,
    }),
    approval: item.approval || 'approved',
    approvalReason: item.approvalReason || '',
    approvalPhotoId: item.approvalPhotoId || null,
    approvedBy: item.approval === 'approved' ? (item.approvedBy || '') : '',
    ...(item.approval === 'approved' && item.confirmApproval ? { confirmApproval: true } : {}),
  }
}

function encodeFields(form, repair, record, canViewFinancials, subtotal, parts, canViewPayroll = canViewFinancials) {
  const saved = new Map((record?.items ?? []).map((item) => [item.id, item]))
  return {
    ...encodeOrderDetails(form, repair, record, canViewFinancials, subtotal, canViewPayroll),
    items: form.items.map((item) => {
      if (!repair) return { id: item.id, ...(item.serviceId ? { serviceId: item.serviceId } : {}), quantity: Number(item.quantity) }
      return encodeServiceItem(item, canViewFinancials, savedServiceItemName(item, saved.get(item.id), parts), canViewPayroll)
    }),
  }
}

function comparableServiceDetails(form, record, canViewFinancials, subtotal) {
  const fields = encodeOrderDetails(form, true, record, canViewFinancials, subtotal)
  delete fields.status
  return JSON.stringify({
    ...fields,
    ...Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, typeof value === 'string' ? value.trim() : value])),
    plate: fields.plate.replace(/\s+/g, ' '),
  })
}

function serviceItemsChanged(items, baseline, canViewFinancials) {
  if (items === baseline) return false
  if (items.length !== baseline.length) return true
  return items.some((item, index) => item !== baseline[index] && (
    JSON.stringify(encodeServiceItem(item, canViewFinancials)) !== JSON.stringify(encodeServiceItem(baseline[index], canViewFinancials))
  ))
}

function mergeApprovalResponses(form, baseline, latest, record, canViewFinancials) {
  const decided = new Map(latest.items.filter(({ approval, decisionAt }) =>
    decisionAt && ['approved', 'declined'].includes(approval)).map((item) => [item.id, item]))
  for (const { id, decisionAt } of baseline.items) {
    if ((decided.get(id)?.decisionAt ?? '') <= (decisionAt ?? '')) decided.delete(id)
  }
  if (!baseline.items.some(({ id }) => decided.has(id))) return null

  function apply(item) {
    const decision = decided.get(item.id)
    if (!decision) return item
    const needsApproval = decision.approval === 'approved' && decision.approvedAt &&
      (serviceItemName(item) !== serviceItemName(decision) || Number(item.price) !== Number(decision.price) ||
        Number(item.quantity) !== Number(decision.quantity))
    return { ...item, approval: needsApproval ? 'pending' : decision.approval,
      approvedAt: needsApproval ? undefined : decision.approvedAt, approvedBy: needsApproval ? '' : decision.approvedBy,
      decisionAt: needsApproval ? undefined : decision.decisionAt, decisionBy: needsApproval ? undefined : decision.decisionBy,
      decisionSource: needsApproval ? undefined : decision.decisionSource }
  }

  const updatedAutoTime = baseline.readinessMode === 'auto' && latest.readinessMode === 'auto'
    ? { promisedAt: latest.promisedAt } : {}
  const refreshedBaseline = { ...baseline, ...updatedAutoTime, items: baseline.items.map(apply) }
  const compareDetails = (values) => comparableServiceDetails(values, record, canViewFinancials, subtotalCents(values.items))
  const sameEditableFields = latest.status === refreshedBaseline.status &&
    !serviceItemsChanged(latest.items, refreshedBaseline.items, canViewFinancials) &&
    compareDetails(latest) === compareDetails(refreshedBaseline)
  return {
    form: { ...form, ...(form.readinessMode === 'auto' && updatedAutoTime), items: form.items.map(apply) },
    baseline: sameEditableFields ? latest : refreshedBaseline,
    sameEditableFields,
  }
}

function sameOrderValue(first, second) {
  return first === second || JSON.stringify(first) === JSON.stringify(second)
}

function mergeInspectionUpdates(previous, form, baseline, latest, record, canViewFinancials) {
  const updatedForm = { ...(previous?.form ?? form) }
  const updatedBaseline = { ...(previous?.baseline ?? baseline) }
  let changed = false
  let conflict = false
  for (const field of inspectionFields) {
    if (sameOrderValue(baseline[field], latest[field])) continue
    changed = true
    if (sameOrderValue(form[field], baseline[field])) updatedForm[field] = latest[field]
    else if (!sameOrderValue(form[field], latest[field])) conflict = true
    updatedBaseline[field] = latest[field]
  }
  if (!changed) return previous

  const compareDetails = (values) => comparableServiceDetails(values, record, canViewFinancials, subtotalCents(values.items))
  const sameEditableFields = latest.status === updatedBaseline.status &&
    !serviceItemsChanged(latest.items, updatedBaseline.items, canViewFinancials) &&
    compareDetails(latest) === compareDetails(updatedBaseline)
  return { form: updatedForm, baseline: sameEditableFields ? latest : updatedBaseline, sameEditableFields, conflict }
}

function Field({ label, wide = false, className = '', children }) {
  return (
    <label className={`crm-order-field${wide ? ' crm-order-field-wide' : ''}${className ? ` ${className}` : ''}`}>
      <span>{label}</span>
      {children}
    </label>
  )
}

function OrderStockBlock({ issue, draft, editable, delivered, messageId }) {
  const draftRows = new Set(draft.map(({ id }) => id))
  const allRemoved = issue.stockItems.every(({ id }) => !draftRows.has(id))
  return (
    <div id={messageId} className="crm-order-issue-note crm-order-stock-block" data-order-field="stockBlock" tabIndex={-1} role="alert">
      <strong>Выдача со склада по сохранённому наряду</strong>
      <ul>
        {issue.stockItems.map(({ id, name, quantity, unit, warehouseName }) => (
          <li key={id}>
            <span>{name} · {stockQuantity.format(quantity)} {unit}{warehouseName ? ` · ${warehouseName}` : ''}</span>
            {!draftRows.has(id) && <small>Убрано из формы, изменения не сохранены</small>}
          </li>
        ))}
      </ul>
      <p>{!editable || (!delivered && !allRemoved) ? issue.message : allRemoved
        ? 'Эти позиции уже убраны из формы. Если материалы вернулись на склад, сохраните изменения и повторите удаление наряда.'
        : 'Если материалы вернулись на склад, уберите возвращённые позиции или измените их количество и сохраните наряд.'}</p>
    </div>
  )
}

export function WorkApproval({ item, savedItem, index, photos, loadingPhotos, orderId, locked, onOpen, onChange, detailGroup }) {
  const approval = item.approval || 'approved'
  const confirmedByRequired = approval === 'approved' && Boolean(item.approvalReason || savedItem?.approval === 'pending')
  const photo = photos.find(({ id }) => id === item.approvalPhotoId)
  return <details className="crm-order-approval" name={detailGroup} data-order-item-detail="approval" data-approval={approval} onToggle={(event) => {
    if (event.currentTarget.open) onOpen()
  }}>
    <summary>{approval === 'approved' && !item.approvedAt ? 'Согласование' : approvalLabels[approval]}</summary>
    <div className="crm-order-approval-fields">
      <Field label="Согласование позиции">
        <CrmSelect aria-label={`Согласование позиции ${index + 1}`} value={approval} disabled={locked}
          onChange={(event) => onChange({ approval: event.target.value })}>
          {Object.entries(approvalLabels).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
        </CrmSelect>
      </Field>
      <Field label="Причина допработ">
        <input value={item.approvalReason || ''} onChange={(event) => onChange({ approvalReason: event.target.value })}
          maxLength={1500} disabled={locked} />
      </Field>
      {approval === 'approved' && (confirmedByRequired || item.approvedBy) && <Field label="Кто подтвердил">
        <input value={item.approvedBy || ''} onChange={(event) => onChange({ approvedBy: event.target.value })}
          maxLength={160} disabled={locked} />
        {item.approvedAt && <small>{displayedDate(item.approvedAt)}</small>}
      </Field>}
      {orderId && (photos.length > 0 || item.approvalPhotoId) && <Field label="Фото дефекта">
        <CrmSelect value={item.approvalPhotoId || ''} disabled={locked} onChange={(event) => onChange({ approvalPhotoId: event.target.value })}>
          <option value="">Без фото</option>
          {item.approvalPhotoId && !photo && <option value={item.approvalPhotoId}>Фото из наряда</option>}
          {photos.map(({ id, name, createdAt }) => <option key={id} value={id}>{name} · {displayedDate(createdAt)}</option>)}
        </CrmSelect>
      </Field>}
      {loadingPhotos && <CrmLoading mode="inline" label="Загрузка фотографий для согласования" />}
      {item.decisionAt && <small>{item.decisionBy || 'Согласовано'} · {displayedDate(item.decisionAt)}</small>}
      {orderId && item.approvalPhotoId && (
        <a className="crm-order-approval-photo" target="_blank" rel="noreferrer"
          href={crmApiPath(`/orders/${encodeURIComponent(orderId)}/photos/${encodeURIComponent(item.approvalPhotoId)}`)}>Посмотреть фото</a>
      )}
    </div>
  </details>
}

const ItemFields = memo(function ItemFields({ item, index, bodyParts, employees, employeeId, savedItem, warehouse, issueMoment, suppliers,
  approvalPhotos, loadingApprovalPhotos, onOpenApproval, orderId, locked, onChangeItem, onRemoveItem, orderInWork, onIssueStock,
  onIssueSupplierPart, busy, offline, formChanged, canViewFinancials = true, canViewPayroll = canViewFinancials,
  canCoordinateServiceShift, normalizeServiceNumbers }) {
  const onChange = (fields) => onChangeItem(item.id, fields)
  const label = 'Позиция ' + (index + 1)
  const kind = orderItemKind(item)
  const replaceLeadingZero = normalizeServiceNumbers && kind === 'service'
  const stocked = hasStockLink(item)
  const unit = stocked ? item.stockUnit || 'шт.' : ''
  const stockMatchesSaved = stocked && savedItem?.stockProductId === item.stockProductId && savedItem.stockWarehouseId === item.stockWarehouseId
  const savedStock = stockMatchesSaved && Number(savedItem.quantity) === Number(item.quantity)
  const reserved = savedStock && isBillable(savedItem) ? savedItem.stockReservedQuantity || 0 : 0
  const issued = stockMatchesSaved ? savedItem.stockIssuedQuantity ?? (issueMoment || savedItem.stockCostTotal != null
    ? Math.max(0, savedItem.quantity - (savedItem.stockReservedQuantity ?? 0)) : 0) : 0
  const showIssueStock = !locked && onIssueStock && reserved > 0 && isBillable(item)
  const stockIssueHint = !orderInWork ? 'Сначала начните работы по наряду.'
    : offline ? 'Подключитесь к интернету, чтобы выдать со склада.'
    : formChanged ? 'Сначала сохраните изменения в наряде.' : ''
  const supplierIssueHint = !isBillable(item) ? 'Сначала согласуйте запчасть с клиентом.'
    : savedItem?.procurementStatus !== 'received' ? 'Сначала сохраните получение запчасти.'
    : !orderInWork ? 'Сначала начните работы по наряду.'
    : offline ? 'Подключитесь к интернету, чтобы выдать запчасть.'
    : formChanged ? 'Сначала сохраните изменения в наряде.' : ''
  const costCents = savedStock && savedItem.stockCostTotal != null ? Math.round(savedItem.stockCostTotal * 100)
    : item.costPrice != null && item.costPrice !== '' ? priceWithQuantity({ ...item, price: item.costPrice }) : null
  const margin = canViewPayroll && costCents !== null && item.price !== ''
    ? priceWithQuantity(item) - costCents - Math.round(Number(item.pieceworkAccrued || 0) * 100) : null
  const detailGroup = useId()
  const detailsRef = useRef(null)
  const openDetail = useCallback((key) => {
    const section = detailsRef.current?.querySelector(`[data-order-item-detail="${key}"]`)
    if (!section) return
    section.open = true
    section.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    section.querySelector('summary')?.focus({ preventScroll: true })
  }, [])
  const approvalStatus = !isBillable(item) ? approvalLabels[item.approval] : ''
  const filledDetails = filledOrderItemDetails(item, { canViewFinancials: canViewPayroll, warehouseName: warehouse?.name, reserved, issued })
  function openFilledDetail(event) {
    openDetail(event.currentTarget.dataset.detail)
  }
  const actions = [
    ...(kind === 'service' ? [
      { label: 'Время работы', onSelect: () => openDetail('duration') },
      ...(canViewPayroll ? [{ label: 'Начисление мастеру', onSelect: () => openDetail('accrual') }] : []),
    ] : []),
    { label: 'Согласование', onSelect: () => openDetail('approval') },
    ...(stocked ? [{ label: 'Склад', onSelect: () => openDetail('stock') }]
      : kind !== 'service' ? [{ label: 'Закупка у поставщика', onSelect: () => openDetail('procurement') }] : []),
    ...(canViewFinancials && margin !== null && isBillable(item)
      ? [{ label: 'Прибыль до скидки', onSelect: () => openDetail('margin') }] : []),
  ]
  return (
    <div className="crm-order-item crm-order-item-repair" data-order-item={item.id} tabIndex={-1} data-approval={item.approval || 'approved'}>
      <Field label={kind === 'part' ? 'Запчасть' : kind === 'consumable' ? 'Расходный материал' : 'Работа'}>
        <input id={`crm-work-${item.id}-name`} aria-label={label} value={item.name} onChange={(event) => onChange({ name: event.target.value })} disabled={locked} required />
      </Field>
      <Field label="Группа каталога">
        <CrmSelect aria-label={'Группа позиции ' + (index + 1)} value={item.bodyPartId || ''} disabled={locked} onChange={(event) => {
          const id = event.target.value
          onChange({ bodyPartId: id || undefined, partName: bodyParts.find((part) => part.id === id)?.name || '' })
        }}>
          <option value="">Без группы</option>
          {item.bodyPartId && !bodyParts.some(({ id }) => id === item.bodyPartId) &&
            <option value={item.bodyPartId} disabled>{item.partName || 'Удалённая папка'}</option>}
          {bodyParts.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </CrmSelect>
      </Field>
      {canViewFinancials && <Field label={kind === 'service' ? 'Себестоимость, ₽' : 'Цена закупки, ₽'}>
        <NumberInput id={`crm-work-${item.id}-cost`} aria-label={'Себестоимость позиции ' + (index + 1)} min="0" max="100000000" step="0.01"
          value={item.costPrice ?? ''} replaceLeadingZero={replaceLeadingZero}
          onChange={(costPrice) => onChange({ costPrice })} disabled={locked || stocked} />
      </Field>}
      <Field label="Цена продажи, ₽">
        <NumberInput id={`crm-work-${item.id}-price`} aria-label={'Цена позиции ' + (index + 1)} min="0" max="100000000" step="0.01"
          value={item.price} replaceLeadingZero={replaceLeadingZero} onChange={(price) => onChange({ price })} disabled={locked} required />
      </Field>
      <Field label={unit ? <>Кол-во, <span className="crm-order-stock-unit">{unit}</span></> : 'Кол-во'}>
        <input aria-label={`Количество позиции ${index + 1}${unit ? `, ${unit}` : ''}`} type="number" min="0.01" max="10000" step="0.01" value={item.quantity} onChange={(event) => onChange({ quantity: event.target.value })} disabled={locked} required />
      </Field>
      <Field label="Исполнитель">
        <CrmSelect data-order-item-field="employeeId" aria-label={'Исполнитель позиции ' + (index + 1)} value={employeeId}
          disabled={locked || !canCoordinateServiceShift}
          onChange={(event) => onChange({ employeeId: event.target.value })}>
          <option value="">Не указан</option>
          {employees.filter(({ id, dismissed, workforceAccount }) => id === employeeId || (!dismissed && !workforceAccount))
            .map(({ id, name, dismissed }) => <option key={id} value={id}>{name}{dismissed ? ' (уволен)' : ''}</option>)}
        </CrmSelect>
      </Field>
      {!locked ? (
        <button type="button" className="crm-order-icon" aria-label={'Удалить позицию ' + (index + 1)} onClick={() => onRemoveItem(item.id)}>
          <Icon name="close" size={16} />
        </button>
      ) : null}
      <div className="crm-order-line-actions">
        <OrderActions actions={actions} label={`Действия позиции ${index + 1}`} placement="item" disabled={busy} />
      </div>
      {filledDetails.length > 0 && <div className="crm-order-item-filled">
        {filledDetails.map(({ key, label: detailLabel, value }) => {
          const text = `${detailLabel} · ${value}`
          return <button key={key} type="button" title={text} data-detail={key} disabled={busy} onClick={openFilledDetail}>{text}</button>
        })}
      </div>}
      <div ref={detailsRef} className="crm-order-item-details" onInvalidCapture={(event) => {
        const section = event.target.closest('details[data-order-item-detail]')
        if (section) section.open = true
      }}>
        {stocked ? <details className="crm-order-approval" name={detailGroup} data-order-item-detail="stock">
          <summary>Склад</summary>
          <p className="crm-order-note crm-order-stock-source"><Icon name="layers" size={16} />
            <span>{[warehouse?.name || 'Склад', approvalStatus,
              reserved ? `В резерве ${stockQuantity.format(reserved)} ${unit}` : '',
              issued ? `Выдано ${stockQuantity.format(issued)} ${unit}` : '',
              !reserved && !issued && isBillable(item) ? 'Резерв после сохранения' : ''].filter(Boolean).join(' · ')}
            {issued && issueMoment ? ` · ${displayedDate(issueMoment)}` : ''}</span>
          </p>
          {showIssueStock && <>
            <button type="button" className="btn ghost crm-order-stock-issue" disabled={busy || Boolean(stockIssueHint)}
              onClick={() => onIssueStock(item.id)}>Выдать в работу</button>
            {stockIssueHint && <small className="crm-order-note">{stockIssueHint}</small>}
          </>}
        </details> : kind !== 'service' && <OrderProcurementFields item={item} savedStatus={savedItem?.procurementStatus} detailGroup={detailGroup}
          suppliers={suppliers} locked={locked} onChange={onChange} busy={busy} issueHint={supplierIssueHint}
          onIssue={onIssueSupplierPart && (() => onIssueSupplierPart(item.id))} />}
        {canViewFinancials && margin !== null && isBillable(item) && <details className="crm-order-approval" name={detailGroup} data-order-item-detail="margin">
          <summary>Прибыль до скидки</summary>
          <p className="crm-order-note">{formatAmount(margin / 100)}</p>
        </details>}
        {canViewPayroll && kind === 'service' && <details className="crm-order-approval" name={detailGroup} data-order-item-detail="accrual">
          <summary>{item.pieceworkAccrued ? `Начисление мастеру · ${formatAmount(Number(item.pieceworkAccrued))}` : 'Начисление мастеру'}</summary>
          <Field label="Сумма за работу, ₽">
            <input type="number" min="0" max="100000000" step="0.01" value={item.pieceworkAccrued ?? ''} disabled={locked}
              onChange={(event) => onChange({ pieceworkAccrued: event.target.value })} />
          </Field>
        </details>}
        {kind === 'service' && <details className="crm-order-approval" name={detailGroup} data-order-item-detail="duration">
          <summary>Время работы{Number(item.duration) > 0 && Number.isInteger(Number(item.duration))
            ? ` · ${formatServiceWorkDuration(Number(item.duration))}` : ''}</summary>
          <Field label="Длительность, мин">
            <NumberInput min="0" max="10080" step="1" value={item.duration ?? ''} disabled={locked}
              replaceLeadingZero={replaceLeadingZero} onChange={(duration) => onChange({ duration })} />
          </Field>
        </details>}
        <WorkApproval item={item} savedItem={savedItem} index={index} photos={approvalPhotos} loadingPhotos={loadingApprovalPhotos} orderId={orderId}
          locked={locked} onOpen={onOpenApproval} onChange={onChange} detailGroup={detailGroup} />
      </div>
    </div>
  )
})

const OrderWorkGroups = memo(function OrderWorkGroups({ positions, locked, bodyParts, canViewFinancials, canViewPayroll, employees, employeeId,
  savedItems, warehouses, stockIssues, suppliers, orderId, approvalPhotos, loadingApprovalPhotos, onOpenApproval,
  orderInWork, busy, offline, formChanged, onIssueStock, onIssueSupplierPart, onChangeItem, onRemoveItem,
  canCoordinateServiceShift, normalizeServiceNumbers }) {
  return serviceItemGroups.map(([kind, title]) => {
    const lines = positions.get(kind)
    if (!lines?.length) return null
    return <section className="crm-work-group" key={kind}>
      <h3>{title}</h3>
      <div className="crm-order-line-head" aria-hidden="true">
        <span>Наименование</span>
        <span>Группа каталога</span>
        {canViewFinancials && <span>{kind === 'service' ? 'Себестоимость, ₽' : 'Цена закупки, ₽'}</span>}
        <span>Цена продажи, ₽</span>
        <span>Кол-во</span>
        <span>Исполнитель</span>
        <span />
        <span />
      </div>
      <div className="crm-order-items">
        {lines.map(({ item, index }) => {
          const stocked = hasStockLink(item)
          return <ItemFields key={item.id} item={item} index={index} locked={locked} bodyParts={bodyParts}
            canViewFinancials={canViewFinancials} canViewPayroll={canViewPayroll} employees={employees} employeeId={item.employeeId || employeeId || ''}
            savedItem={savedItems.get(item.id)} warehouse={warehouses.get(item.stockWarehouseId)} issueMoment={stockIssues.get(item.id)}
            suppliers={suppliers} orderId={orderId} approvalPhotos={approvalPhotos}
            loadingApprovalPhotos={loadingApprovalPhotos} onOpenApproval={onOpenApproval}
            orderInWork={orderInWork} busy={busy} offline={offline}
            formChanged={(stocked || item.procurementStatus === 'received') && formChanged}
            onIssueStock={stocked ? onIssueStock : undefined} onIssueSupplierPart={stocked ? undefined : onIssueSupplierPart}
            onChangeItem={onChangeItem} onRemoveItem={onRemoveItem} canCoordinateServiceShift={canCoordinateServiceShift}
            normalizeServiceNumbers={normalizeServiceNumbers} />
        })}
      </div>
    </section>
  })
})

function WashServiceItem({ item, locked, onChange, onRemove }) {
  const editQuantity = item.repeatable && !locked
  return (
    <div className="crm-order-wash-item">
      <div>
        <strong>{item.name}</strong>
        <span>
          {formatAmount(item.price)} · {item.duration} мин{!editQuantity && item.quantity !== 1 ? ` · ${item.quantity} шт.` : ''}
        </span>
      </div>
      {editQuantity && (
        <Field label="Количество">
          <input aria-label={`Количество · ${item.name}`} type="number" min="1" max="10000" step="1"
            value={item.quantity} onChange={(event) => onChange({ quantity: event.target.value })} required />
        </Field>
      )}
      {!locked && (
        <button type="button" className="crm-order-icon" aria-label={`Удалить услугу ${item.name}`} onClick={onRemove}>
          <Icon name="close" size={16} />
        </button>
      )}
    </div>
  )
}

function OrderPaperEnterprise({ profile, detailing }) {
  const { name, legalForm, inn, kpp, ogrn, phone, address, opensAt, closesAt } = profile ?? {}
  const title = legalForm && name?.toLocaleLowerCase('ru-RU').startsWith(`${legalForm.toLocaleLowerCase('ru-RU')} `)
    ? name
    : [legalForm, name].filter(Boolean).join(' ')
  const fields = [
    ['ИНН', inn],
    ['КПП', kpp],
    [ogrn?.length === 15 ? 'ОГРНИП' : 'ОГРН', ogrn],
    ['Телефон', phone],
    ['Адрес', address],
    ['Время работы', opensAt && closesAt ? `${opensAt}–${closesAt}` : ''],
  ].filter(([, value]) => value)

  return (
    <div className="crm-order-paper-caption">
      <strong>{title || (detailing ? 'Детейлинг' : 'Автосервис КУЗОВТЕХ')}</strong>
      {fields.length > 0 && (
        <dl className="crm-order-paper-requisites">
          {fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      )}
    </div>
  )
}

function OrderWorkspaceScroll({ payment, children, scrollRef }) {
  if (!payment) return <div ref={scrollRef} className="crm-order-scroll">{children}</div>
  return (
    <div className="crm-service-order-layout">
      <div ref={scrollRef} className="crm-order-scroll crm-service-order-content">{children}</div>
      {payment}
    </div>
  )
}

function OrderPaymentSummary({ total, paid }) {
  const titleId = useId()
  const balance = Math.max(0, Math.round((total - paid) * 100) / 100)
  return (
    <aside className="crm-service-order-payment crm-service-order-payment-inline" aria-labelledby={titleId}>
      <h3 id={titleId}>Оплата</h3>
      <dl>
        <div><dt>Стоимость</dt><dd>{formatAmount(total)}</dd></div>
        <div><dt>Оплачено</dt><dd>{formatAmount(paid)}</dd></div>
        <div className="crm-service-order-balance"><dt>К оплате</dt><dd>{formatAmount(balance)}</dd></div>
      </dl>
    </aside>
  )
}

export function OrderDocument({ order, parts, printable = false, documentPreview = false, workspaceView = false, enterpriseProfile,
  detailing = false, inventory, phoneAction, notice, canViewFinancials, onOpenInspection }) {
  const serviceBrand = order.enterprise !== 'wash'
  const serviceDocument = serviceBrand && !detailing
  const servicePaper = serviceBrand && (printable || documentPreview)
  const detailingPaper = servicePaper && detailing
  const buyer = order.clientOrganization
  const items = printable || documentPreview ? order.items.filter(isBillable) : order.items
  const vehicleFields = [
    ['Автомобиль', order.vehicle],
    ['Госномер', order.plate],
    ['Год выпуска', order.productionYear],
    ...(order.mileage == null ? [] : [['Пробег', `${mileageNumber.format(order.mileage)} км`]]),
    ['VIN', order.vin],
  ]
  const phone = formatSavedPhone(order.phone || buyer?.phone)
  const clientFields = [
    ['Заказчик', buyer?.name || order.clientName],
    ...(buyer ? [['Контактное лицо', order.clientName], ['ИНН', buyer.inn], ['КПП', buyer.kpp], ['Адрес', buyer.address]].filter(([, value]) => value) : []),
    ['Телефон заказчика', workspaceView && phoneAction ? <span className="crm-order-phone-with-action">{phone}{phoneAction}</span> : phone],
  ]
  const documentDeliveryAt = detailingPaper ? order.deliveredAt || order.promisedAt
    : order.promisedAt || (serviceDocument ? null : order.deliveredAt)
  const showDocumentDelivery = printable || servicePaper
  const visitFields = [
    ['Приём', displayedDate(order.receivedAt)],
    ['Выдача', displayedDate(showDocumentDelivery ? documentDeliveryAt : order.deliveredAt)],
  ]
  const notes = [
    ['Причина обращения', order.notes],
    ...(servicePaper && !detailing ? [['Комплектность', order.intakeEquipment]] : [['Приёмка', order.inspection]]),
    ['Диагностика', order.diagnosis],
  ]
  const recommendations = serviceDocument || detailingPaper ? serviceOrderRecommendations(order) : ''
  const subtotal = subtotalCents(order.items, order.enterprise !== 'wash') / 100
  const balance = Math.max(0, Math.round((order.total - order.paid) * 100) / 100)
  const discount = order.discountMode === 'percent' && order.discountValue > 0 ? ` ${order.discountValue}%` : ''

  function paperFields(fields, className) {
    return <dl className={className}>
      {fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  }

  const positions = <div className="crm-order-paper-table"><table>
    <thead><tr><th>№</th><th>Деталь</th><th>Работа / материал</th><th>Кол-во</th><th>Цена за ед.</th><th>Сумма</th></tr></thead>
    <tbody>
      {items.map((item, index) => {
        const { partName, name } = splitPosition(item, parts)
        const stocked = hasStockLink(item)
        const warehouse = !printable && stocked ? inventory?.warehouses.find(({ id }) => id === item.stockWarehouseId) : null
        const filledDetails = workspaceView ? filledOrderItemDetails(item, {
          canViewFinancials,
          warehouseName: warehouse?.name,
          reserved: item.stockReservedQuantity,
          issued: order.status !== 'cancelled' ? item.stockIssuedQuantity : 0,
        }) : []
        return (
          <tr key={item.id} data-order-item={workspaceView ? item.id : undefined} tabIndex={workspaceView ? -1 : undefined}>
            <td>{index + 1}</td>
            <td>{partName}</td>
            <td>{name}
              {!workspaceView && warehouse && <small className="crm-order-stock-readonly">Со склада · {warehouse.name}</small>}
              {!workspaceView && !isBillable(item) && <small className="crm-order-stock-readonly">{approvalLabels[item.approval]}{item.approvalReason ? ` · ${item.approvalReason}` : ''}</small>}
              {!workspaceView && !printable && !documentPreview && item.approvedAt && <small className="crm-order-stock-readonly">
                {item.approvedBy} · {displayedDate(item.approvedAt)}
              </small>}
              {filledDetails.map(({ key, label, value }) => <small key={key} className="crm-order-stock-readonly">{label} · {value}</small>)}
            </td>
            <td>{stocked ? <span className="crm-order-stock-unit">{`${stockQuantity.format(item.quantity)} ${item.stockUnit || 'шт.'}`}</span> : item.quantity}</td>
            <td>{formatAmount(item.price)}</td>
            <td>{isBillable(item) ? formatAmount((order.enterprise === 'wash'
              ? Math.round(Number(item.price) * Number(item.quantity) * 100) : priceWithQuantity(item)) / 100) : '—'}</td>
          </tr>
        )
      })}
    </tbody>
  </table></div>

  const recommendationSection = recommendations && <section className="crm-order-paper-recommendations">
    <h2 className="crm-order-paper-positions">Рекомендации</h2>
    <p>{recommendations}</p>
  </section>

  if (workspaceView) return (
    <article className="crm-order-readonly crm-service-order-preview">
      <div className="crm-order-compact-meta">
        <section className="crm-service-order-vehicle-readonly">
          <h3>Автомобиль и клиент</h3>
          {paperFields([
            ['Госномер', order.plate],
            ['Марка и модель', order.vehicle],
            ['Клиент', buyer?.name || order.clientName],
            ...vehicleFields.slice(2),
            ...clientFields.slice(1),
          ], 'crm-order-paper-meta')}
        </section>
        <section className="crm-service-order-vehicle-readonly">
          <h3>Данные визита</h3>
          {paperFields([
            ...visitFields,
            ['Обещали подготовить к', displayedDate(order.promisedAt)],
            ['Компания-исполнитель', enterpriseProfile?.name],
          ], 'crm-order-paper-meta')}
          {notes.some(([, value]) => value) && <OrderMetaSection title="Причина обращения, приёмка и диагностика">
            {paperFields(notes.filter(([, value]) => value), 'crm-order-paper-notes')}
          </OrderMetaSection>}
          {onOpenInspection && <button type="button" className="btn ghost crm-order-meta-trigger" onClick={onOpenInspection}>Открыть осмотр</button>}
        </section>
      </div>
      <section className="crm-service-order-work-readonly">
        <h3>Работы и материалы</h3>
        {notice}
        {items.length ? positions : <p className="crm-order-note">Позиции не добавлены.</p>}
        {order.discount > 0 && paperFields([
          ['Сумма позиций', formatAmount(subtotal)],
          [`Скидка${discount}`, formatAmount(-order.discount)],
        ], 'crm-order-paper-totals')}
      </section>
      {recommendationSection}
    </article>
  )

  const totals = <dl className="crm-order-paper-totals">
    <div><dt>Сумма позиций</dt><dd>{formatAmount(subtotal)}</dd></div>
    <div><dt>Скидка{discount}</dt><dd>{order.discount > 0 ? formatAmount(-order.discount) : ''}</dd></div>
    <div><dt>Итого</dt><dd>{formatAmount(order.total)}</dd></div>
    <div><dt>Оплачено</dt><dd>{formatAmount(order.paid)}</dd></div>
    <div className={hasOutstandingBalance(order) ? 'crm-order-debt' : undefined}><dt>К оплате</dt><dd>{formatAmount(balance)}</dd></div>
  </dl>

  const identity = <div className="crm-order-paper-details">
    {paperFields(vehicleFields, 'crm-order-paper-meta')}
    {paperFields(clientFields, 'crm-order-paper-meta')}
  </div>
  const workTable = <>
    <h2 className="crm-order-paper-positions">Работы и материалы</h2>
    {positions}
  </>
  const signatures = <div className="crm-order-paper-signatures"><span>Подпись приёмщика</span><span>Подпись заказчика</span></div>
  const printedVisit = paperFields(visitFields, 'crm-order-paper-visit')

  return (
    <article className={printable ? 'crm-order-print' : 'crm-order-readonly'} data-service-paper={servicePaper || undefined}>
      <header className="crm-order-paper-head">
        <div className={`crm-order-paper-brand${serviceBrand ? ' crm-order-paper-brand-service' : ''}`}>
          {serviceBrand ? <img src="/brand/solve-logo.svg" alt="SOLVE" /> : <picture>
            {!printable && <source media="screen" srcSet="/car-wash-logo.webp" type="image/webp" />}
            <img src="/car-wash-logo.png" alt="CAR WASH" decoding={printable ? undefined : 'async'} />
          </picture>}
        </div>
        <div className="crm-order-paper-title">
          <h1>Заказ-наряд</h1>
          <p className="crm-order-paper-number">{order.number ? `№ ${order.number}` : ''}</p>
          {servicePaper && order.createdAt ? <p>{MOSCOW_DOCUMENT_DATE.format(new Date(order.createdAt))}</p>
            : !printable && <p>{order.createdAt ? `Оформлен ${displayedDate(order.createdAt)}` : ''}</p>}
        </div>
      </header>
      {servicePaper ? <>
        <ServiceDocumentParties profile={enterpriseProfile} order={order} includeBank includeHours
          providerLabel={detailingPaper ? 'Исполнитель' : undefined} />
        {printedVisit}
        {workTable}
        {totals}
        {notes.some(([, value]) => value) && paperFields(notes.filter(([, value]) => value), 'crm-order-paper-notes crm-order-paper-order-notes')}
        <footer className="crm-order-paper-footer">
          {signatures}
          {enterpriseProfile?.documentFooterTexts?.order && <p className="crm-service-document-footer-text">
            {enterpriseProfile.documentFooterTexts.order}
          </p>}
        </footer>
        {recommendationSection}
      </> : <>
        {identity}
        {printedVisit}
        {paperFields(notes, 'crm-order-paper-notes')}
        {workTable}
        {totals}
        {printable && <footer className="crm-order-paper-footer">
          {signatures}
          <OrderPaperEnterprise profile={enterpriseProfile} detailing={detailing} />
        </footer>}
      </>}
    </article>
  )
}

export function OrderLayer({ title, children, onClose, busy, brandedLoading, open = true, fullscreen = false, wide = false, wash = false }) {
  const dialog = useRef(null)
  const titleId = useId()
  useEffect(() => {
    if (!open) return
    const node = dialog.current
    node.showModal()
    node.querySelector('[data-dialog-initial-focus]')?.focus()
    return () => node.close()
  }, [open])
  return (
    <dialog ref={dialog} className={`crm-order-dialog crm-order-layer${fullscreen ? ' crm-order-workspace' : ''}${wide ? ' crm-order-layer-wide' : ''}${wash ? ' wash-order-layer' : ''}`} aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); event.stopPropagation(); if (!busy) onClose() }}
      onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget && !busy) onClose() }}>
      <div className={`crm-order-dialog-inner${brandedLoading ? ' crm-loading-region' : ''}`}>
        <header className="crm-order-head">
          {wash && <button type="button" className="crm-order-icon crm-order-close wash-order-back" aria-label="Назад"
            onClick={onClose} disabled={busy}><Icon name="chevLeft" size={20} /></button>}
          <h2 id={titleId}>{title}</h2>
          {!wash && <button type="button" className="crm-order-icon crm-order-close" aria-label="Закрыть окно" onClick={onClose} disabled={busy}><Icon name="close" size={20} /></button>}
        </header>
        <div className="crm-order-scroll crm-order-layer-content">{children}</div>
        {brandedLoading && busy && <CrmLoading mode="overlay" label="Выполняем действие по наряду" />}
      </div>
    </dialog>
  )
}

function OrderMetaSection({ title, className, children, modal = true, defaultOpen, triggerRef, busy }) {
  const [open, setOpen] = useState(false)
  if (!modal) return <details className={className} open={defaultOpen}><summary>{title}</summary>{children}</details>

  function close() {
    setOpen(false)
  }

  return <>
    <button type="button" className="btn ghost crm-order-meta-trigger" ref={triggerRef} aria-haspopup="dialog" disabled={busy}
      onClick={() => setOpen(true)}>{title}</button>
    <OrderLayer title={title} open={open} onClose={close} wide>
      <div className={className ? `crm-order-meta-content ${className}` : 'crm-order-meta-content'}
        onClick={(event) => { if (event.target.closest('[data-order-meta-dismiss]')) close() }}
        onInvalidCapture={(event) => {
          if (open) return
          const field = event.target
          event.preventDefault()
          setOpen(true)
          requestAnimationFrame(() => field.reportValidity())
        }}>
        {children}
      </div>
      <div className="crm-order-layer-actions"><button type="button" className="btn solid crm-order-meta-done" onClick={close}>Готово</button></div>
    </OrderLayer>
  </>
}

export default function OrderDialog({
  enterprise, order, state, onClose, onSave, onSaveClient, onPayment, onAuthorizeEdit, onOperationalOrderUpdate, offlineService, lookupUserId,
  initialStatus = 'queued', initialDocumentType = '', preset, readOnly = false, canViewFinancials = true, canManagePayments = true,
  canViewPayroll = canViewFinancials, canUseStock = true,
  onConfigureProfile, onDeleteOrder, onCallPhone, getOutgoingCall, sbpEnabled, staticSbpVersion, demoPayment,
  paymentCapabilities = demoPayment?.capabilities,
  terminalCheckout, sbpCheckout,
  canInspectVehicle = false, canHandoffInspection = false, canCoordinateServiceShift = true, detailing = false,
  normalizeServiceNumbers = false, recoveryScope, recoveryUserId, recoveryDraft, onRecoveryDraftChange,
}) {
  const repair = enterprise === 'service'
  const autoservice = repair && !detailing
  const recovered = autoservice && recoveryDraft?.orderId === (order?.id ?? null) ? recoveryDraft : undefined
  const WorkflowSelect = repair ? CrmSelect : 'select'
  const bodyParts = state.bodyParts || EMPTY_LIST
  const vehicleCategories = state.vehicleCategories || []
  const { opensAt, closesAt } = state.enterpriseProfile ?? defaultServiceHours
  const timePickerOptions = useMemo(() => {
    const hours = { opensAt, closesAt }
    return {
      scheduled: { minuteStep: 30, extraTimes: [opensAt], isTimeAllowed: (time) => serviceBookingTimeAllowed(time, hours) },
      promised: { minuteStep: 30, extraTimes: [opensAt, closesAt],
        isTimeAllowed: (time) => serviceBookingTimeAllowed(time, hours, { closingAllowed: true }) },
    }
  }, [opensAt, closesAt])
  const issuerChoices = repair ? serviceCompanyOptions(state.enterpriseProfile, state.enterpriseCompanies) : EMPTY_LIST
  const defaultCompanyId = issuerChoices.length === 1 ? issuerChoices[0].id : ''
  const dialog = useRef(null)
  const formRef = useRef(null)
  const orderFormId = useId()
  const clientInputRef = useRef(null)
  const formScroll = useRef(null)
  const saveButton = useRef(null)
  const nextActionButton = useRef(null)
  const savePosition = useRef(null)
  const [lastSavedRecord, setRecord] = useState(order)
  const appointmentTimingLocked = repair && !canCoordinateServiceShift && lastSavedRecord?.status === 'scheduled'
  const [initialForm] = useState(() => {
    const source = !repair && order && preset ? { ...order, ...preset } : order || preset
    const initial = formValues(source, initialStatus, repair, bodyParts,
      repair && !order ? defaultOrderTime(state.enterpriseProfile) : '', defaultCompanyId)
    if (autoservice && !order && !readOnly && !Array.isArray(preset?.items)) {
      const defaults = serviceDefaultWorkEntries(state.services, state.enterpriseProfile?.defaultWorkServiceIds)
      if (defaults.length) {
        const items = defaults.map((entry) => ({
          ...makeOrderItem('service', entry, { repair, bodyParts }),
          employeeId: initial.employeeId,
        }))
        return { ...initial, items }
      }
    }
    return initial
  })
  const [rawForm, setForm] = useState(() => recovered ? { ...initialForm, ...recovered.form } : initialForm)
  const [baseline, setBaseline] = useState(() => !repair && order && preset
    ? formValues(order, initialStatus, repair, bodyParts) : initialForm)
  const [openedAt] = useState(() => recovered?.openedAt ?? Date.now())
  const workMinutes = useMemo(() => repair ? serviceWorkMinutes(rawForm.items) : 0, [repair, rawForm.items])
  const pendingWorkMinutes = useMemo(() => repair ? serviceWorkMinutes(rawForm.items, 'pending') : 0, [repair, rawForm.items])
  const baselineWorkMinutes = useMemo(() => repair ? serviceWorkMinutes(baseline.items) : 0, [repair, baseline.items])
  const canEstimateReadiness = repair && !appointmentTimingLocked && !['ready', 'delivered', 'cancelled'].includes(rawForm.status)
  const workStart = serviceWorkStart({ ...lastSavedRecord,
    scheduledAt: plannedTime(rawForm.scheduledAt, lastSavedRecord?.scheduledAt) }, openedAt)
  const calculatedReadiness = canEstimateReadiness && workMinutes
    ? localValue(estimateServiceReadiness(workStart, workMinutes, state.enterpriseProfile)) : ''
  const scheduleChanged = !lastSavedRecord || rawForm.readinessMode !== baseline.readinessMode ||
    rawForm.scheduledAt !== baseline.scheduledAt || workMinutes !== baselineWorkMinutes
  const useCalculatedReadiness = canEstimateReadiness && rawForm.readinessMode === 'auto' && scheduleChanged
  const form = useMemo(() => {
    if (appointmentTimingLocked) {
      return { ...rawForm, scheduledAt: localValue(lastSavedRecord.scheduledAt), promisedAt: localValue(lastSavedRecord.promisedAt),
        readinessMode: serviceReadinessMode(lastSavedRecord) }
    }
    return useCalculatedReadiness && rawForm.promisedAt !== calculatedReadiness
      ? { ...rawForm, promisedAt: calculatedReadiness } : rawForm
  }, [appointmentTimingLocked, lastSavedRecord, useCalculatedReadiness, rawForm, calculatedReadiness])
  const companyOptions = form.issuerCompanyId === primaryServiceCompanyId && !issuerChoices.some(({ id }) => id === primaryServiceCompanyId)
    ? serviceCompanyOptions(state.enterpriseProfile, state.enterpriseCompanies, primaryServiceCompanyId) : issuerChoices
  const [baselineVersion, setBaselineVersion] = useState(recovered?.recordVersion ?? order?.updatedAt ?? null)
  const [busy, setBusy] = useState(false)
  const [savingForm, setSavingForm] = useState(false)
  const [tabBusy, setTabBusy] = useState(false)
  const [directPrint, setDirectPrint] = useState(null)
  const directPrintArea = useRef(null)
  const [washServiceQuery, setWashServiceQuery] = useState('')
  const [feedback, setFeedback] = useState(() => draftConflict(recovered, order))
  const [attention, setAttention] = useState(null)
  const attentionMessageId = useId()
  const notifySuccess = useCallback((message) => setFeedback({ done: true, message }), [setFeedback])
  const [bookingSearch, setBookingSearch] = useState(null)
  const [paymentMethod, setPaymentMethod] = useState('cash')
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentFault, setPaymentFault] = useState('')
  const paymentRequestId = useRef(null)
  const deliveryPaymentRequestId = useRef(null)
  const [overlay, setOverlay] = useState(null)
  const [showBookingSchedule, setShowBookingSchedule] = useState(false)
  const [orderTab, setOrderTab] = useState(() => recovered?.tab ?? (initialDocumentType ? 'documents' : 'order'))
  const [inspectionRecord, setInspectionRecord] = useState(null)
  const [inspectionHandoff, setInspectionHandoff] = useState(null)
  const [inspectionDraftId, setInspectionDraftId] = useState(null)
  const [inspectionError, setInspectionError] = useState('')
  const inspectionDraftRequest = useRef(null)
  const inspectionPhotoWork = useRef(new Set())
  useEffect(() => {
    if (!attention) return
    const root = dialog.current
    if (!root) return
    const scope = attention.layer ? root.querySelector('.crm-order-layer[open]') : root
    if (!scope) return
    const rows = (attention.itemIds ?? []).map((id) =>
      scope.querySelector(`[data-order-item="${CSS.escape(id)}"]`)).filter(Boolean)
    if (attention.field === 'procurement') {
      for (const row of rows) {
        row.querySelector('[data-order-item-detail="procurement"]')?.setAttribute('open', '')
      }
    }
    const stockBlock = attention.stockItems?.length && scope.querySelector('[data-order-field="stockBlock"]')
    const save = stockBlock && !rows.length && scope.querySelector('.crm-order-save')
    const field = scope.querySelector({
      plate: 'input[placeholder="А123ВС 77"]',
      scheduledAt: '.crm-date-trigger[aria-label="Дата и время записи"]',
      promisedAt: '.crm-date-trigger[aria-label="Обещали подготовить к"]',
      stock: '[data-order-field="items"]',
      procurement: '[data-order-field="items"]',
    }[attention.field] ?? `[data-order-field="${CSS.escape(attention.field)}"]`)
    const targets = rows.length ? rows.map((row) => row.querySelector(`[data-order-item-field="${CSS.escape(attention.field)}"]`) || row)
      : save ? [save] : !stockBlock && field ? [field] : []
    const first = save || stockBlock || targets[0]
    if (!first) return
    for (const target of targets) target.setAttribute('data-order-issue', '')
    const previousDescription = first.getAttribute('aria-describedby')
    const previousInvalid = first.getAttribute('aria-invalid')
    if (first.matches(orderEntryField)) first.setAttribute('aria-invalid', 'true')
    if (first !== stockBlock) first.setAttribute('aria-describedby', [previousDescription, attentionMessageId].filter(Boolean).join(' '))
    const frame = requestAnimationFrame(() => {
      first.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      if (!first.matches(':disabled')) first.focus({ preventScroll: true })
    })
    function clear(event) {
      if (!stockBlock && targets.some((target) => target.contains(event.target))) setAttention(null)
    }
    const clearInFieldHandler = attention.field === 'bayId' || (attention.layer && discountIssueFields.includes(attention.field))
    if (!clearInFieldHandler) {
      scope.addEventListener('input', clear)
      scope.addEventListener('change', clear)
    }
    return () => {
      cancelAnimationFrame(frame)
      scope.removeEventListener('input', clear)
      scope.removeEventListener('change', clear)
      for (const target of targets) target.removeAttribute('data-order-issue')
      if (previousDescription) first.setAttribute('aria-describedby', previousDescription)
      else first.removeAttribute('aria-describedby')
      if (previousInvalid === null) first.removeAttribute('aria-invalid')
      else first.setAttribute('aria-invalid', previousInvalid)
    }
  }, [attention, attentionMessageId, orderTab])
  const [documentType, setDocumentType] = useState(initialDocumentType)
  const [approvalImages, setApprovalImages] = useState({ orderId: null, items: [] })
  const [loadingPhotoOrder, setLoadingPhotoOrder] = useState(null)
  const loadingPhotos = useRef(null)
  const confirmationPending = useRef(false)
  const [editGrant, setEditGrant] = useState(null)
  const [resumedDraft, setResumedDraft] = useState(recovered?.managedDraftId ?? null)
  const [vehicleBeforeEdit, setVehicleBeforeEdit] = useState(null)
  const [newDraftId, setNewDraftId] = useState(() => recovered?.id ?? crypto.randomUUID())
  const [photoRecoveryId, setPhotoRecoveryId] = useState(() => recovered?.photoRecoveryId ?? newDraftId)
  const [photoCheckpoint, setPhotoCheckpoint] = useState(Boolean(recovered?.photoCheckpoint))
  const recoveryActive = useRef(Boolean(recovered))
  const savedDraftForm = useRef(null)
  const draftsSummary = useRef(null)
  const [drafts, setDrafts] = useState(() => repair ? orderDrafts(enterprise, order?.id ?? null) : [])
  const washServices = repair || !form.vehicleCategoryId ? [] : state.services.filter(({ vehicleCategoryId }) => vehicleCategoryId === form.vehicleCategoryId)
  const washFolders = new Map((state.washSetup?.folders ?? []).map((folder) => [folder.id, folder]))
  const washServiceGroups = Map.groupBy(washServices.filter((service) => {
    const folder = washFolders.get(service.folderId)
    const parent = washFolders.get(folder?.parentId)
    return [service.name, parent?.name, folder?.name].filter(Boolean).join(' ').toLocaleLowerCase('ru-RU')
      .includes(washServiceQuery.trim().toLocaleLowerCase('ru-RU'))
  }), (service) => {
    const folder = washFolders.get(service.folderId)
    return [washFolders.get(folder?.parentId)?.name, folder?.name].filter(Boolean).join(' / ') || 'Услуги мойки'
  })
  const selectedWashServices = repair ? null : new Map(form.items.filter(({ serviceId }) => serviceId).map((item) => [item.serviceId, item]))
  const inspectionOrderIsNewer = inspectionRecord && inspectionRecord.id === (order?.id ?? lastSavedRecord?.id) &&
    inspectionRecord.updatedAt > (order?.updatedAt ?? '')
  const incomingOrder = inspectionOrderIsNewer ? inspectionRecord : order
  const shouldRefreshRecord = repair && incomingOrder && (
    incomingOrder.id !== lastSavedRecord?.id || incomingOrder.updatedAt > (lastSavedRecord?.updatedAt ?? '') ||
    (CLOSED_ORDER_STATUSES.includes(serviceOrderStatus(incomingOrder)) && !CLOSED_ORDER_STATUSES.includes(serviceOrderStatus(lastSavedRecord)))
  )
  const sourceRecord = shouldRefreshRecord ? incomingOrder : lastSavedRecord
  const recordStatus = repair ? serviceOrderStatus(sourceRecord) : sourceRecord?.status
  const record = useMemo(() => sourceRecord?.status === recordStatus ? sourceRecord : { ...sourceRecord, status: recordStatus }, [sourceRecord, recordStatus])
  const settlement = useDemoOrderSettlement(record, demoPayment)
  const orderId = record?.id
  const orderRevision = record?.updatedAt
  const status = record?.status || form.status
  const orderInWork = ['in_progress', 'waiting', 'ready'].includes(status)
  const delivered = status === 'delivered'
  const terminal = CLOSED_ORDER_STATUSES.includes(status)
  const canUnlockEdit = repair && record && delivered && !readOnly && typeof onAuthorizeEdit === 'function'
  const editToken = canUnlockEdit && editGrant && editGrant.orderId === record.id && editGrant.revision === record.updatedAt ? editGrant.token : null
  const locked = terminal && !editToken
  const view = repair && record && (readOnly || locked)
  const dialPhone = view ? (record.phone || record.clientOrganization?.phone) : form.phone
  const canCall = repair && onCallPhone && record && (orderInWork || (delivered && record.startedAt)) && phoneKey(dialPhone)
  const isDialing = canCall && getOutgoingCall?.(dialPhone)?.status === 'dialing'
  const phoneAction = canCall ? <button type="button" className="crm-order-icon crm-order-call-button"
    aria-label={isDialing ? 'Набор номера' : 'Позвонить клиенту'} title={isDialing ? 'Набор номера' : 'Позвонить клиенту'}
    disabled={busy || isDialing} onClick={() => onCallPhone(dialPhone)}>
    <Icon name={isDialing ? 'clock' : 'phone'} size={18} />
  </button> : null
  const showDocuments = repair && record && orderTab === 'documents'
  const offline = offlineService?.offline === true
  const canDeleteOrder = repair && record && !readOnly && typeof onDeleteOrder === 'function'
  const canVoidPayment = canDeleteOrder && canManagePayments && !offline
  const deleteHint = offline ? 'Для удаления подключитесь к интернету.'
    : record?.refunds?.length ? 'В наряде оформлены возвраты.'
    : record?.payments?.length || record?.paid > 0 ? 'Сначала отмените ошибочно принятые платежи.' : ''
  const photoDraftId = !record && offlineService ? resumedDraft || newDraftId : null
  const syncedInspectionDraftId = !record && (resumedDraft === inspectionDraftId || offlineService?.isDraftSynced(resumedDraft))
    ? resumedDraft : null
  const showInspection = repair && canInspectVehicle && orderTab === 'inspection'
  const inspectionOnDevice = Boolean(orderId && orderId === inspectionHandoff?.orderId)
  const watchInspection = Boolean(!offline && canInspectVehicle && (showInspection || inspectionOnDevice))
  const showPhotos = repair && (record || photoDraftId) && orderTab === 'photos'
  const showHistory = repair && record && orderTab === 'history'
  const showPayments = repair && record && orderTab === 'payments' && canViewFinancials
  const inventory = repair && canUseStock && !view && orderTab === 'order' ? state.inventory : null
  const prepareInventory = useCallback((inventory) => inventoryForOrder(inventory, record, form.items), [record, form.items])
  const customerOrganizations = useMemo(() => (state.organizations ?? EMPTY_LIST).filter(({ kinds }) => kinds.includes('customer')), [state.organizations])
  const suppliers = useMemo(() => (state.organizations ?? EMPTY_LIST).filter(({ kinds }) => kinds.includes('supplier')), [state.organizations])
  const approvalPhotos = approvalImages.orderId === orderId ? approvalImages.items : EMPTY_LIST
  const warehouses = useMemo(() => new Map((state.inventory?.warehouses || EMPTY_LIST).map((warehouse) => [warehouse.id, warehouse])), [state.inventory?.warehouses])
  const savedItems = useMemo(() => new Map((record?.items || EMPTY_LIST).map((item) => [item.id, item])), [record?.items])
  const stockIssues = useMemo(() => {
    const issues = new Map()
    if (!orderId) return issues
    for (const movement of state.inventory?.movements || EMPTY_LIST) {
      if (movement.orderId !== orderId || movement.type !== 'order_issue') continue
      if (movement.createdAt > (issues.get(movement.orderItemId) || '')) issues.set(movement.orderItemId, movement.createdAt)
    }
    return issues
  }, [orderId, state.inventory?.movements])
  const statusStyle = repair ? `crm-badge ${STATUS[status][1]} crm-order-badge${hasOutstandingBalance(record) ? ' red' : ''}` : `crm-order-state crm-order-state-${status}`
  const formSubtotal = useMemo(() => subtotalCents(form.items, repair), [form.items, repair])
  const draftTotal = Math.max(0, formSubtotal - discountCents(formSubtotal, form)) / 100
  const baselineSubtotal = useMemo(() => repair ? subtotalCents(baseline.items) : 0, [repair, baseline.items])
  const savedFields = useMemo(() => repair ? comparableServiceDetails(baseline, record, canViewFinancials, baselineSubtotal) : JSON.stringify(baseline),
    [repair, baseline, record, canViewFinancials, baselineSubtotal])
  const itemsChanged = useMemo(() => repair && serviceItemsChanged(form.items, baseline.items, canViewFinancials),
    [repair, form.items, baseline.items, canViewFinancials])
  const formChanged = useMemo(() => itemsChanged || (form !== baseline &&
    (repair ? comparableServiceDetails(form, record, canViewFinancials, formSubtotal) : JSON.stringify(form)) !== savedFields),
  [itemsChanged, form, baseline, repair, record, canViewFinancials, formSubtotal, savedFields])
  const rawChanges = useMemo(() => autoservice && Boolean(onRecoveryDraftChange) && !sameOrderValue(rawForm, baseline),
    [autoservice, baseline, onRecoveryDraftChange, rawForm])
  const unsavedPreset = !orderId && Boolean(preset?.scheduledAt || preset?.clientName || preset?.phone ||
    preset?.plate || preset?.vehicle || preset?.items?.length)
  const hasWorkInProgress = formChanged || rawChanges || unsavedPreset || photoCheckpoint || Boolean(resumedDraft && !orderId)
  const clearRecovery = useCallback(() => {
    if (!recoveryActive.current) return
    recoveryActive.current = false
    onRecoveryDraftChange?.(null)
  }, [onRecoveryDraftChange])
  const checkpoint = useCallback((hasPhotos, managedDraftId = resumedDraft) => {
    if (!autoservice || !onRecoveryDraftChange || readOnly) return
    recoveryActive.current = true
    onRecoveryDraftChange({
      id: managedDraftId || newDraftId, orderId: orderId ?? null, recordVersion: baselineVersion,
      managedDraftId, initialStatus, preset, tab: orderTab, openedAt, form: rawForm,
      photoRecoveryId, photoCheckpoint: hasPhotos,
    })
  }, [autoservice, baselineVersion, initialStatus, newDraftId,
    onRecoveryDraftChange, openedAt, orderId, orderTab, photoRecoveryId, preset, rawForm, readOnly, resumedDraft])
  useLayoutEffect(() => {
    if (hasWorkInProgress) checkpoint(photoCheckpoint)
    else clearRecovery()
  }, [checkpoint, clearRecovery, hasWorkInProgress, photoCheckpoint])
  const checkpointPhoto = useCallback(() => {
    checkpoint(true)
    setPhotoCheckpoint(true)
  }, [checkpoint])
  const linkInspectionPhoto = useCallback((defectId, photoId) => {
    setForm((previous) => {
      const defect = previous.detailDefects.find(({ id }) => id === defectId)
      if (!defect || defect.photoIds?.includes(photoId)) return previous
      return { ...previous, detailDefects: previous.detailDefects.map((entry) =>
        entry === defect ? { ...entry, photoIds: [...(entry.photoIds ?? []), photoId] } : entry) }
    })
  }, [])
  const inspectionPhotoDraft = useDetailingPhotoDraft({
    recoveryScope: autoservice && canInspectVehicle ? recoveryScope : undefined, recoveryId: photoRecoveryId,
    recoveryUserId, orderId, offline, onEnsureDraft: ensureInspectionDraft,
    onCheckpoint: checkpointPhoto, onDefectPhotoSaved: linkInspectionPhoto,
  })
  const inspectionPhotoDraftId = syncedInspectionDraftId || (!orderId && inspectionPhotoDraft?.photos
    .find(({ destination }) => destination?.draftId)?.destination.draftId) || null
  const pendingInspectionPhotos = Boolean(inspectionPhotoDraft?.pendingCount ||
    (inspectionPhotoDraft && photoCheckpoint && !inspectionPhotoDraft.ready))
  const pendingDraftFile = !orderId && inspectionPhotoDraft?.photos.some(({ photoId, destination }) =>
    !photoId && destination?.draftId)
  const inspectionDirty = inspectionFields.some((field) => !sameOrderValue(form[field], baseline[field]))
  if (shouldRefreshRecord && !busy) {
    setRecord(incomingOrder)
    if (editGrant) setEditGrant(null)
    const fields = formValues(incomingOrder, initialStatus, repair, bodyParts)
    if (!formChanged && !rawChanges) {
      setForm(fields)
      setBaseline(fields)
      setBaselineVersion(incomingOrder.updatedAt)
    } else if (incomingOrder.id === lastSavedRecord?.id) {
      const approval = mergeApprovalResponses(rawForm, baseline, fields, incomingOrder, canViewFinancials)
      const merged = canInspectVehicle
        ? mergeInspectionUpdates(approval, rawForm, baseline, fields, incomingOrder, canViewFinancials)
        : approval
      if (merged) {
        setForm(merged.form)
        setBaseline(merged.baseline)
        if (merged.sameEditableFields && baselineVersion === lastSavedRecord.updatedAt) setBaselineVersion(incomingOrder.updatedAt)
        if (merged.conflict) setInspectionError('Осмотр изменился на другом устройстве. Ваши правки остались в форме.')
      }
    }
  }
  useWorkspaceLiveUpdates(Boolean(orderId && watchInspection), setInspectionRecord, {
    snapshotPath: orderId ? `/orders/${encodeURIComponent(orderId)}/current` : undefined,
    loadImmediately: true,
  })

  useEffect(() => {
    if (!watchInspection || !canHandoffInspection || busy) return
    const request = new AbortController()
    api('/inspection-device/handoff', { signal: request.signal, cache: 'no-store' }).then((result) => {
      if (!request.signal.aborted) setInspectionHandoff(result)
    }).catch(() => {})
    return () => request.abort()
  }, [watchInspection, canHandoffInspection, orderId, inspectionRecord, busy])
  const positionsByType = useMemo(() => repair ? Map.groupBy(form.items.map((item, index) => ({ item, index })),
    ({ item }) => orderItemKind(item)) : null, [repair, form.items])
  const documentCompany = record && serviceDocumentCompany(state.enterpriseProfile, state.enterpriseCompanies, record.issuerCompanyId)
  const canPrintOrder = Boolean(repair && documentCompany && (view || !formChanged) && !documentProfileGaps(documentCompany).length)
  useEffect(() => {
    if (!directPrint) return
    return prepareServiceDocumentPrint(directPrintArea.current, {
      title: 'Заказ-наряд № ' + directPrint.order.number,
      allowPagination: detailing,
      onFinish: () => setDirectPrint(null),
    })
  }, [detailing, directPrint])
  const savedBalance = Math.max(0, Math.round(((record?.total || 0) - (record?.paid || 0)) * 100) / 100)
  const paymentPending = terminalCheckout?.awaitingReply || sbpCheckout?.reserved
  const canPayClosedOrder = canManagePayments && repair && record && delivered && view && !readOnly && savedBalance > 0 &&
    !paymentPending && typeof onPayment === 'function'
  const deliveryBalance = formChanged ? Math.max(0, Math.round((draftTotal - (record?.paid || 0)) * 100) / 100) : savedBalance
  const balanceAtDelivery = Math.max(0, Math.round((deliveryBalance - Number(paymentAmount.replace(',', '.'))) * 100) / 100)
  const paymentBalance = overlay?.kind === 'deliver' ? deliveryBalance : savedBalance
  const usesAdvanceSettlement = overlay?.kind === 'deliver' && settlement?.hasPrepayment
  const fiscalFault = Boolean(usesAdvanceSettlement || paymentCapabilities?.fiscalMode !== 'tracking')
  const paymentBuyer = status === 'ready' && form.organizationId !== (record?.organizationId || '') ? { organizationId: form.organizationId } : record
  const invoiceOnly = repair && serviceUsesInvoicePayment(paymentBuyer)
  const canUseTerminal = !demoPayment && !invoiceOnly && !usesAdvanceSettlement && terminalCardAvailable(terminalCheckout, record)
  const dynamicSbpConfigured = Boolean(sbpCheckout?.ready || sbpCheckout?.reserved)
  const canUseSbpLink = !demoPayment && !invoiceOnly && !settlement?.hasPrepayment && canUseDynamicSbp(sbpCheckout, record)
  const canSelectSbp = sbpEnabled !== false && (!dynamicSbpConfigured || canUseSbpLink)
  const selectedPaymentMethod = invoiceOnly ? serviceInvoiceMethod : paymentMethod === serviceInvoiceMethod ||
    !checkoutMethodEnabled(paymentMethod, demoPayment, canSelectSbp, canUseTerminal) ? '' : paymentMethod
  const terminalCard = selectedPaymentMethod === 'card'
  const dynamicSbpSelected = dynamicSbpConfigured && selectedPaymentMethod === 'sbp'
  const fixedPayment = terminalCard || dynamicSbpSelected
  const hasTerminalPayment = terminalCheckout?.operations.some(({ paymentId }) => paymentId)
  const showSave = !locked && (!repair || !record || formChanged)
  const duration = repair ? 0 : washWorkMinutes(form.items)
  const hasWashPlan = !repair && hasWashWorkPlan(form.items)
  const canFindBooking = !repair && (status === 'scheduled' || (status === 'queued' && Boolean(form.scheduledAt)))
  const bookingDay = form.scheduledAt.slice(0, 10) || (bookingSearch === null ? '' : localValue(bookingSearch).slice(0, 10))
  const bookingDayStart = Date.parse(`${bookingDay}T00:00:00+03:00`)
  const preferredStart = form.scheduledAt ? Date.parse(`${form.scheduledAt}:00+03:00`) : bookingDayStart
  const bookingSlots = canFindBooking && bookingSearch !== null && hasWashPlan ? findWashSlots({
    orders: state.orders,
    bays: state.bays,
    start: bookingDayStart,
    end: bookingDayStart + (24 * 60 + duration) * minuteMs,
    duration,
    now: bookingSearch,
    ignoreId: record?.id,
    hours: state.washHours,
  }).filter(({ start }) => start < bookingDayStart + 24 * 60 * minuteMs)
    .sort((first, second) => Math.abs(first.start - preferredStart) - Math.abs(second.start - preferredStart))
    .slice(0, 6) : []
  const storedDrafts = (offlineService?.drafts || drafts).filter((draft) => draft.orderId === (record?.id ?? null))
  const successMessage = repair && feedback?.done ? feedback.message : ''
  const createTitle = status === 'scheduled' ? 'Новая запись на мойку' : 'Приёмка автомобиля'
  const title = record ? (repair ? 'Заказ-наряд № ' : 'Заказ ') + record.number : repair ? 'Новый заказ-наряд' : createTitle
  const vin = vinKey(form.vin)
  const plate = plateKey(form.plate)
  // Keep vehicle history in place while plate suggestions follow the typed number.
  const historyVin = useDeferredValue(!repair && fullVinPattern.test(vin) ? vin : '')
  const historyPlate = useDeferredValue(vehicleBeforeEdit ?? plate)
  const matchedVehicle = useMemo(() => knownOrderVehicle(state.clients, historyVin, historyPlate), [state.clients, historyVin, historyPlate])
  const previousOrders = useMemo(() => {
    if (!repair || !historyPlate) return EMPTY_LIST
    return (state.orders || EMPTY_LIST).filter((entry) => {
      if (entry.id === orderId) return false
      return (matchedVehicle?.id && entry.clientId === matchedVehicle.id) || plateKey(entry.plate) === historyPlate
    }).sort((first, second) => Date.parse(second.createdAt) - Date.parse(first.createdAt)).slice(0, 6)
  }, [orderId, repair, state.orders, matchedVehicle, historyPlate])

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  useLayoutEffect(() => {
    if (busy || !savePosition.current || !formScroll.current) return
    const { scrollTop, restoreFocus } = savePosition.current
    savePosition.current = null
    formScroll.current.scrollTop = scrollTop
    if (restoreFocus) (saveButton.current || nextActionButton.current)?.focus({ preventScroll: true })
  }, [busy, record?.updatedAt])

  function setField(name, value) {
    setForm((existing) => ({ ...existing, [name]: value }))
    if (feedback?.done) setFeedback(null)
  }

  function changeOrderPost(event) {
    const { value } = event.currentTarget
    setField('bayId', value)
    if (repair && value) setAttention((current) => current?.field === 'bayId' ? null : current)
  }

  function setReadiness(mode, value) {
    setForm((current) => ({ ...current, readinessMode: mode, promisedAt: value }))
    if (feedback?.done) setFeedback(null)
  }

  function beginVehicleEdit() {
    setVehicleBeforeEdit((current) => current ?? plate)
  }

  function setVehiclePlate(value) {
    beginVehicleEdit()
    setField('plate', value)
  }

  function chooseBookingSlot({ start, bay }) {
    setForm((existing) => ({ ...existing, scheduledAt: localValue(start), bayId: bay.id }))
    setBookingSearch(null)
    setFeedback(null)
  }

  function fillClient() {
    if (record) return
    const client = knownOrderVehicle(state.clients, repair ? '' : vin, plate)
    if (!client || (repair && vin && client.vin && vinKey(client.vin) !== vin)) return
    setForm((existing) => ({
      ...existing,
      plate: existing.plate || client.plate || '',
      clientName: existing.clientName || client.name || '',
      organizationId: existing.organizationId || client.organizationId || '',
      phone: existing.phone || (repair ? formatStoredPhone(client.phone) : client.phone) || '',
      vehicle: existing.vehicle || client.vehicle || '',
      clientNote: existing.clientNote || client.note || '',
      vin: existing.vin || (repair ? vinKey(client.vin || '') : client.vin || ''),
      ...(repair ? {
        ownerId: existing.ownerId || client.ownerId || '',
        productionYear: existing.productionYear || yearValue(client.productionYear),
      } : {}),
    }))
  }

  function selectClient(client, { keepPlate = false } = {}) {
    setVehicleBeforeEdit(null)
    setForm((existing) => ({
      ...existing,
      plate: (keepPlate && existing.plate.trim() ? existing.plate : client.plate) || '',
      vin: vinKey(client.vin || ''),
      vehicle: client.vehicle || '',
      productionYear: yearValue(client.productionYear),
      clientName: client.name || '',
      ownerId: client.ownerId || '',
      organizationId: client.organizationId || '',
      phone: formatStoredPhone(client.phone),
      clientNote: client.note || '',
    }))
  }

  function openNewClient() {
    openLayer({ kind: 'client', draft: {
      name: form.clientName.trim(), phone: form.phone, plate: form.plate, vin: form.vin,
      vehicle: form.vehicle, productionYear: form.productionYear, note: form.clientNote,
      organizationId: form.organizationId || null,
      ownerId: form.ownerId || null,
    } })
  }

  function selectClientOwner(client) {
    setForm((existing) => ({
      ...existing,
      clientName: client.name || '',
      ownerId: client.ownerId || '',
      organizationId: '',
      phone: formatStoredPhone(client.phone),
    }))
  }

  function closeClientEditor() {
    setOverlay(null)
    setFeedback(null)
    requestAnimationFrame(() => clientInputRef.current?.focus())
  }

  const loadApprovalPhotos = useCallback(async () => {
    if (!orderId || approvalImages.orderId === orderId || loadingPhotos.current === orderId) return
    loadingPhotos.current = orderId
    setLoadingPhotoOrder(orderId)
    try {
      const items = await api(`/orders/${encodeURIComponent(orderId)}/photos`)
      setApprovalImages({ orderId, items })
    } catch {
      // Opening the agreement again retries the photo list.
    } finally {
      if (loadingPhotos.current === orderId) {
        loadingPhotos.current = null
        setLoadingPhotoOrder(null)
      }
    }
  }, [approvalImages.orderId, orderId])

  async function createClient(fields) {
    if (!onSaveClient || locked || readOnly || busy) return
    setBusy(true)
    setFeedback(null)
    try {
      const client = await onSaveClient({ ...fields, organizationId: overlay?.draft?.organizationId ?? null })
      selectClient(client)
      closeClientEditor()
    } catch (error) {
      setFeedback({ done: false, message: error.message || 'Не удалось создать карточку клиента.' })
    } finally {
      setBusy(false)
    }
  }

  const createItem = useCallback((kind, source) => makeOrderItem(kind, source, { repair, bodyParts, recordStatus }),
    [bodyParts, recordStatus, repair])

  const addItems = useCallback((items) => {
    if (!items.length) return
    const first = items[0]
    setForm((current) => {
      const additions = repair && current.employeeId
        ? items.map((item) => ({ ...item, employeeId: current.employeeId }))
        : items
      return { ...current, items: [...current.items, ...additions] }
    })
    setFeedback((current) => current?.done ? null : current)
    if (repair) {
      const canSetPurchasePrice = canViewFinancials && orderItemKind(first) !== 'service' && !hasStockLink(first)
      const field = first.name ? (canSetPurchasePrice ? 'cost' : 'price') : 'name'
      requestAnimationFrame(() => document.getElementById(`crm-work-${first.id}-${field}`)?.focus())
    }
  }, [canViewFinancials, repair, setFeedback])

  const addItem = useCallback((kind, source) => {
    addItems([createItem(kind, source)])
  }, [addItems, createItem])

  const addCatalogItems = useCallback((entries) => {
    addItems(entries.map((entry) => createItem(orderItemKind(entry), entry)))
  }, [addItems, createItem])

  function changeWashCategory(vehicleCategoryId) {
    setForm((current) => ({ ...current, vehicleCategoryId, items: current.items.filter(({ serviceId }) => !serviceId) }))
    setFeedback(null)
  }

  function addWashService(service) {
    const existing = selectedWashServices.get(service.id)
    if (existing) {
      if (existing.repeatable && Number(existing.quantity) < 10000) {
        setItem(existing.id, { quantity: Math.floor(Number(existing.quantity)) + 1 })
      }
      if (!existing.repeatable) removeItem(existing.id)
      return
    }
    const { id: serviceId, name, price, duration, repeatable } = service
    setField('items', [...form.items, { id: crypto.randomUUID(), serviceId, name, price, duration, repeatable, quantity: 1, kind: 'service' }])
  }

  const setItem = useCallback((id, fields) => {
    setForm((current) => {
      const changedEmployee = repair && Object.hasOwn(fields, 'employeeId') && current.items.some((item) =>
        item.id === id && (item.employeeId || current.employeeId || '') !== (fields.employeeId || ''))
      return {
        ...current,
        ...(changedEmployee ? { employeeId: '' } : {}),
        items: current.items.map((item) => {
          if (item.id === id) {
            const resetApproval = approvalItemChanges.some((field) =>
              Object.hasOwn(fields, field) && fields[field] !== item[field])
            return { ...item, ...(resetApproval ? { confirmApproval: false } : {}), ...fields }
          }
          if (changedEmployee && current.employeeId && !item.employeeId) return { ...item, employeeId: current.employeeId }
          return item
        }),
      }
    })
    setFeedback((current) => current?.done ? null : current)
  }, [repair, setFeedback])

  const removeItem = useCallback((id) => {
    setForm((current) => ({ ...current, items: current.items.filter((item) => item.id !== id) }))
    setFeedback((current) => current?.done ? null : current)
  }, [setFeedback])

  function setOrderEmployee(employeeId) {
    if (!repair || !employeeId) {
      setField('employeeId', employeeId)
      return
    }
    setForm((current) => ({
      ...current,
      employeeId,
      items: current.items.map((item) => item.employeeId === employeeId ? item : { ...item, employeeId }),
    }))
    if (feedback?.done) setFeedback(null)
  }

  function switchDiscountMode(mode) {
    if (mode === form.discountMode) return
    const cents = discountCents(formSubtotal, form)
    const equivalent = mode === 'percent'
      ? (formSubtotal ? Math.round(Math.min(cents / formSubtotal, 1) * 10000) / 100 : 0)
      : cents / 100
    setForm((current) => ({ ...current, discountMode: mode, discount: equivalent }))
  }

  function openLayer(next) {
    setFeedback(null)
    setAttention(null)
    setOverlay(next)
  }

  function showFieldIssue(issue) {
    setFeedback(issue.code ? { done: false, code: issue.code } : null)
    if (repair && discountIssueFields.includes(issue.field)) {
      setOrderTab('order')
      setOverlay({ kind: 'discount' })
      setAttention({ ...issue, layer: true })
      return
    }
    if (!issue.layer) {
      setOverlay(null)
      setOrderTab(issue.field === 'payments' && canViewFinancials ? 'payments' : 'order')
    }
    setAttention(issue)
  }

  function closeDiscountLayer() {
    setOverlay(null)
    setAttention(null)
  }

  function changeDiscountField(event) {
    const { dataset, value } = event.currentTarget
    setField(dataset.orderField, value)
    if (attention?.layer && attention.field === dataset.orderField) setAttention(null)
  }

  function showApprovalIssue({ field = 'approval', itemIds, message }, continuation) {
    if (!itemIds?.some((id) => form.items.some((item) => item.id === id))) return false
    setOrderTab('order')
    openLayer({ kind: 'resolve-approval', field, itemIds, message, continuation })
    return true
  }

  function resolveOrderError(error, continuation) {
    if (!repair) return false
    const action = error.action ?? {}
    const field = action.field ?? (error.code === 'ORDER_APPROVALS_PENDING' ? 'approval' : orderIssueFields[error.code])
    if (!field) return false
    const itemIds = action.itemIds ?? (field === 'approval' ? form.items.filter(({ approval }) => approval === 'pending').map(({ id }) => id) : [])
    if (approvalIssueFields.includes(field) && continuation &&
        showApprovalIssue({ field, itemIds, message: error.message }, continuation)) return true
    if (approvalIssueFields.includes(field)) return false
    if (['ORDER_DELETE_STOCK_ISSUED', 'ORDER_DELETE_PROCUREMENT_RECEIVED'].includes(error.code) && canUnlockEdit && action.editAccess) {
      openOrderEditor(action.editAccess.editToken, action.editAccess.updatedAt)
    }
    showFieldIssue({ field, itemIds, message: error.message, code: error.code,
      stockItems: error.code === 'ORDER_DELETE_STOCK_ISSUED' ? action.stockItems : undefined })
    return true
  }

  function requestClose() {
    if (busy || tabBusy || inspectionPhotoDraft?.busy) return
    if (repair && !readOnly && (formChanged || rawChanges || (autoservice && recoveryActive.current))) openLayer({ kind: 'close' })
    else onClose()
  }

  async function persistDraft() {
    const id = resumedDraft || newDraftId
    const draft = { id, enterprise, orderId: record?.id ?? null, savedAt: new Date().toISOString(),
      recordVersion: baselineVersion, form }
    if (offlineService) {
      if (savedDraftForm.current?.id !== id || savedDraftForm.current?.form !== form) {
        await offlineService.enqueue('draft', draft, { entityId: id })
        savedDraftForm.current = { id, form }
      }
    } else writeDraft(draft)
    setResumedDraft(id)
    return id
  }

  async function ensureInspectionDraft() {
    if (inspectionPhotoDraftId) return inspectionPhotoDraftId
    if (inspectionDraftRequest.current) return inspectionDraftRequest.current
    const id = resumedDraft || newDraftId
    const draft = { id, enterprise, savedAt: new Date().toISOString(), orderId: null, form: normalizeOrderDraft(form) }
    const request = offlineService ? offlineService.saveDraft(draft)
      : api('/order-drafts', { method: 'POST', body: draft })
    inspectionDraftRequest.current = request.then((saved) => {
      setResumedDraft(id)
      if (saved.offlinePending) throw new Error('Дождитесь синхронизации черновика и повторите загрузку фотографии.')
      setInspectionDraftId(id)
      return id
    }).finally(() => { inspectionDraftRequest.current = null })
    return inspectionDraftRequest.current
  }

  function inspectionPhotoBusy(kind, value) {
    if (value) inspectionPhotoWork.current.add(kind)
    else inspectionPhotoWork.current.delete(kind)
    setTabBusy(inspectionPhotoWork.current.size > 0)
  }

  function inspectionPhotoDeleted({ photoId, order: saved }) {
    setForm((current) => ({ ...current, detailDefects: withoutDetailingPhoto(current.detailDefects, photoId) }))
    if (!saved) return
    setInspectionRecord(saved)
    onOperationalOrderUpdate?.(saved)
  }

  function acceptSavedInspection(saved, fields) {
    const values = formValues(saved, initialStatus, repair, bodyParts)
    const retained = Object.entries(rawForm).filter(([field, value]) => field !== 'status' &&
      !Object.hasOwn(fields, field) && (!record || !sameOrderValue(baseline[field], value)))
    setRecord(saved)
    setForm({ ...values, ...Object.fromEntries(retained) })
    setBaseline(values)
    setBaselineVersion(saved.updatedAt)
  }

  async function saveInspection({ transfer = false } = {}) {
    if (busy || tabBusy || inspectionPhotoDraft?.busy || readOnly || terminal || offline || inspectionOnDevice ||
        (transfer && !canHandoffInspection) || (!transfer && (!record || !inspectionDirty))) return
    if (pendingDraftFile) {
      setInspectionError('Отправьте фотографии из черновика перед передачей осмотра.')
      return
    }
    setBusy(true)
    setInspectionError('')
    try {
      if (transfer) {
        const status = await api('/inspection-device/handoff', { cache: 'no-store' })
        if (!status.configured) {
          setInspectionError('Сначала настройте «Вспомогательный аккаунт» в разделе «Сотрудники».')
          return
        }
      }
      let saved = record
      if (!saved || inspectionDirty) {
        const fields = Object.fromEntries(inspectionFields.filter((field) => !record || !sameOrderValue(form[field], baseline[field]))
          .map((field) => [field, form[field]]))
        if (!saved) {
          Object.assign(fields, {
            status: 'queued', partialDetailingIntake: true, inspectionHandoff: true,
            plate: form.plate.trim().toUpperCase(), vehicle: form.vehicle.trim(),
          })
        } else fields.expectedUpdatedAt = baselineVersion ?? record.updatedAt
        const sourceDraftId = !saved && (inspectionPhotoDraftId || (offlineService && resumedDraft)) || undefined
        saved = await onSave(fields, record?.id, { quiet: true, sourceDraftId })
        acceptSavedInspection(saved, fields)
        if (sourceDraftId) {
          await forgetDraft(sourceDraftId)
          setResumedDraft(null)
          setInspectionDraftId(null)
        }
      }
      if (transfer) {
        const handoff = await api('/inspection-device/handoff', { method: 'POST', body: { orderId: saved.id } })
        setInspectionHandoff(handoff)
      } else notifySuccess('Осмотр сохранён')
      if (!pendingInspectionPhotos) {
        await inspectionPhotoDraft?.clear().catch(() => {})
        setPhotoCheckpoint(false)
      }
    } catch (reason) {
      if (reason.code === 'ORDER_VERSION_CHANGED' && record) {
        const latest = await api(`/orders/${encodeURIComponent(record.id)}/current`, { cache: 'no-store' }).catch(() => null)
        if (latest) setInspectionRecord(latest)
      }
      setInspectionError(reason.message || 'Не удалось сохранить осмотр.')
    } finally { setBusy(false) }
  }

  async function saveDraft() {
    if (readOnly || busy || inspectionPhotoDraft?.busy || (locked && !hasWorkInProgress)) return false
    setBusy(true)
    try {
      const draftId = await persistDraft()
      if (pendingInspectionPhotos) checkpoint(true, draftId)
      else {
        await inspectionPhotoDraft?.clear().catch(() => {})
        clearRecovery()
      }
      onClose()
      return true
    } catch (error) {
      setOverlay(null)
      setFeedback({ done: false, message: error.message || 'Не удалось сохранить черновик в этом браузере.' })
      return false
    } finally { setBusy(false) }
  }

  async function removeStoredDraft(id) {
    if (offlineService) await offlineService.deleteDraft(id)
    else removeDraft(id)
    setDrafts((previous) => previous.filter((draft) => draft.id !== id))
  }

  async function forgetDraft(id) {
    if (!id) return
    try {
      await removeStoredDraft(id)
    } catch {
      // Failure to clear a local copy cannot undo a saved order.
    }
  }

  async function confirmDraftRemoval() {
    if (!repair || locked || readOnly || busy || overlay?.kind !== 'delete-draft') return
    const { id } = overlay.draft
    setBusy(true)
    setOverlay({ ...overlay, error: '' })
    try {
      await removeStoredDraft(id)
      if (id === resumedDraft) setResumedDraft(null)
      if (id === resumedDraft || id === newDraftId) setNewDraftId(crypto.randomUUID())
      if (savedDraftForm.current?.id === id) savedDraftForm.current = null
      setOverlay(null)
      setFeedback({ done: true, message: 'Черновик удалён.' })
      requestAnimationFrame(() => {
        const target = draftsSummary.current || formRef.current?.querySelector('button:not(:disabled), input:not(:disabled), textarea:not(:disabled)')
        target?.focus({ preventScroll: true })
      })
    } catch (error) {
      setOverlay({ ...overlay, error: error.message || 'Не удалось удалить черновик.' })
    } finally { setBusy(false) }
  }

  function selectDraft(draft) {
    if (formChanged) {
      openLayer({ kind: 'draft', draft })
      return
    }
    restoreDraft(draft)
  }

  function restoreDraft(draft) {
    if (locked || readOnly || busy) return
    const fields = restoreDraftForm(formValues(record, initialStatus, repair, bodyParts, '', defaultCompanyId), draft.form, repair)
    setForm(fields)
    setBaselineVersion(draft.recordVersion ?? record?.updatedAt ?? null)
    setResumedDraft(draft.id)
    savedDraftForm.current = { id: draft.id, form: fields }
    setOverlay(null)
    setFeedback(draftConflict(draft, record))
  }

  const run = useCallback(async (operation, message, syncForm = true, onFailure) => {
    setBusy(true)
    setFeedback(null)
    setAttention(null)
    try {
      const result = await operation()
      setRecord(result)
      if (syncForm) {
        const values = formValues(result, initialStatus, repair, bodyParts)
        setForm(values)
        setBaseline(values)
        setBaselineVersion(result.updatedAt)
      }
      setFeedback({ done: true, message })
      return true
    } catch (error) {
      if (repair && (error.code === 'ORDER_CLOSED_EDIT_REQUIRED' || error.status === 401)) {
        setEditGrant(null)
        if (error.code === 'ORDER_CLOSED_EDIT_REQUIRED') {
          const freshRecord = await api(`/orders/${encodeURIComponent(orderId)}/current`).catch(() => null)
          if (freshRecord) setRecord(freshRecord)
          setOverlay({ kind: 'edit', orderId, expectedUpdatedAt: freshRecord?.updatedAt ?? orderRevision })
        } else setOverlay(null)
      }
      if (!onFailure?.(error)) setFeedback({
        done: false,
        message: error.message || 'Не удалось сохранить изменения. Попробуйте ещё раз.',
        conflict: error.conflict,
        code: error.code,
      })
      return false
    } finally {
      setBusy(false)
    }
  }, [bodyParts, initialStatus, orderId, orderRevision, repair, setAttention, setBusy, setFeedback, setOverlay])

  const issueStock = useCallback(async (itemId) => {
    if (!orderId || !orderRevision || !orderInWork || offline || formChanged || busy) return
    await run(async () => {
      const saved = await api(`/orders/${encodeURIComponent(orderId)}/stock-issue`, {
        method: 'PATCH', body: { itemId, expectedUpdatedAt: orderRevision },
      })
      onOperationalOrderUpdate?.(saved)
      return saved
    }, 'Позиция выдана в работу', true, (error) => {
      if (error.code === 'ORDER_VERSION_CHANGED' || (!error.action && !orderIssueFields[error.code])) return false
      setAttention({ field: 'stock', itemIds: [itemId], message: error.message })
      return true
    })
  }, [busy, formChanged, offline, onOperationalOrderUpdate, orderId, orderInWork, orderRevision, run, setAttention])

  const requestSupplierIssue = useCallback((itemId) => {
    const item = savedItems.get(itemId)
    if (locked || readOnly || offline || busy || formChanged || !orderInWork || !orderRevision || !item ||
        item.procurementStatus !== 'received' || !isBillable(item)) return
    setFeedback(null)
    setAttention(null)
    setOverlay({ kind: 'issue-supplier-part', orderId, revision: orderRevision, item })
  }, [busy, formChanged, locked, offline, orderId, orderInWork, orderRevision, readOnly, savedItems, setAttention, setFeedback, setOverlay])

  async function confirmSupplierIssue() {
    if (locked || readOnly || offline || busy || formChanged || !orderInWork) return
    if (overlay.orderId !== orderId || overlay.revision !== record.updatedAt) {
      setOverlay(null)
      setFeedback({ done: false, code: 'ORDER_VERSION_CHANGED', message: 'Наряд изменился. Проверьте текущий статус запчасти.' })
      return
    }
    const { items } = encodeFields(form, true, record, canViewFinancials, formSubtotal, bodyParts, canViewPayroll)
    const updatedItems = items.map((item) => item.id === overlay.item.id ? { ...item, procurementStatus: 'issued' } : item)
    const saved = await run(() => onSave({ items: updatedItems, expectedUpdatedAt: overlay.revision }, orderId, { quiet: true }),
      'Запчасть выдана в работу', true, (error) => resolveOrderError(error, { kind: 'save', nextStatus: status }))
    if (saved) setOverlay(null)
  }

  function applyOperationalOrder(saved) {
    const values = formValues(saved, initialStatus, repair, bodyParts)
    setRecord(saved)
    setForm(values)
    setBaseline(values)
    setBaselineVersion(saved.updatedAt)
    onOperationalOrderUpdate?.(saved)
  }

  async function reloadChangedOrder() {
    if (!record || busy) return
    setBusy(true)
    try {
      const latest = await api(`/orders/${encodeURIComponent(record.id)}/current`)
      if (hasWorkInProgress) {
        await persistDraft()
        if (!offlineService) setDrafts(orderDrafts(enterprise, record.id))
        setResumedDraft(null)
        setNewDraftId(crypto.randomUUID())
      }
      applyOperationalOrder(latest)
      setAttention(null)
      setFeedback({ done: true, message: hasWorkInProgress ? 'Данные обновлены. Ваши правки сохранены в черновике.' : 'Данные наряда обновлены.' })
    } catch (error) { setFeedback({ done: false, message: error.message, code: 'ORDER_VERSION_CHANGED' }) }
    finally { setBusy(false) }
  }

  function validateChanges(nextStatus, waitReason = form.waitReason, continuation = { kind: 'save', nextStatus }) {
    if (!formRef.current?.reportValidity()) return false
    if (repair) {
      const pendingWithoutReason = form.items.find((item) => {
        const savedItem = savedItems.get(item.id)
        return item.approval === 'pending' && !item.approvalReason?.trim() && savedItem?.approval !== 'pending' &&
          (recordStatus !== 'in_progress' || Boolean(savedItem))
      })
      const confirmedWithoutName = form.items.find((item) =>
        isBillable(item) && (item.approvalReason?.trim() || savedItems.get(item.id)?.approval === 'pending') && !item.approvedBy?.trim())
      const item = pendingWithoutReason || confirmedWithoutName
      if (item) {
        showApprovalIssue({
          field: pendingWithoutReason ? 'approvalReason' : 'approvedBy',
          itemIds: [item.id],
          message: pendingWithoutReason ? 'Укажите причину допработ по выделенной позиции.' : 'Укажите, кто подтвердил выделенную позицию.',
        }, continuation)
        return false
      }
    }
    const issue = workflowError({ ...form, waitReason }, nextStatus, repair, record, state.enterpriseProfile)
    if (issue && repair && issue.field) showFieldIssue(issue)
    else if (issue) setFeedback({ done: false, message: issue.message })
    return !issue
  }

  function needsIssuerCompany(nextStatus) {
    return repair && !form.issuerCompanyId && status !== nextStatus && !['scheduled', 'cancelled'].includes(nextStatus)
  }

  function blockUnresolvedApprovals(nextStatus, continuation) {
    if (!repair || (nextStatus !== 'ready' && nextStatus !== 'delivered')) return false
    const itemIds = form.items.filter((item) => awaitingApproval(item, savedItems.get(item.id), bodyParts)).map(({ id }) => id)
    if (!itemIds.length) return false
    const before = nextStatus === status ? 'сохранением наряда'
      : nextStatus === 'delivered' ? 'выдачей автомобиля' : 'отметкой о готовности'
    return showApprovalIssue({
      itemIds, message: `Перед ${before} подтвердите, отклоните или отложите выделенные позиции.`,
    }, continuation)
  }

  function blockMissingStartAssignments(nextStatus) {
    if (!repair || nextStatus !== 'in_progress' || status === 'in_progress') return false
    const items = formChanged
      ? form.items.filter((item) => !awaitingApproval(item, savedItems.get(item.id), bodyParts))
      : form.items
    const issue = serviceStartAssignmentIssue({ ...form, items }, state)
    if (!issue) return false
    if (canCoordinateServiceShift) showFieldIssue(issue)
    else setFeedback({ done: false, message: 'Перед началом работ администратор должен назначить действующий пост и исполнителя.' })
    return true
  }

  function requestOrderChange(nextStatus = status, label = 'Сохранить') {
    if (locked || readOnly || busy) return
    if (!repair) return save(nextStatus)
    if (offline) return saveDraft()
    if (record && nextStatus === status && !formChanged) return
    const continuation = { kind: 'request', nextStatus, label }
    if (blockMissingStartAssignments(nextStatus) || blockUnresolvedApprovals(nextStatus, continuation) ||
        ((!record || formChanged || needsIssuerCompany(nextStatus)) &&
          !validateChanges(nextStatus, form.waitReason, continuation))) return
    const title = record
      ? nextStatus === status ? 'Сохранить изменения?' : label + '?'
      : nextStatus === 'scheduled' ? 'Создать запись?' : 'Создать заказ-наряд?'
    openLayer({
      kind: 'confirm-change',
      orderId,
      previousStatus: status,
      nextStatus,
      title,
      label: record ? label : nextStatus === 'scheduled' ? 'Записать' : 'Создать заказ',
      restoreFocus: document.activeElement === saveButton.current,
    })
  }

  function confirmOrderChange() {
    if (busy) return
    if (overlay.orderId !== orderId || overlay.previousStatus !== status) {
      setOverlay(null)
      setFeedback({ done: false, code: 'ORDER_VERSION_CHANGED', message: 'Наряд изменился. Проверьте текущий статус.' })
      return
    }
    return save(overlay.nextStatus)
  }

  async function save(nextStatus = repair ? status : form.status, extra = {}) {
    if (locked || readOnly || busy || inspectionPhotoDraft?.busy) return
    if (sbpCheckout?.reserved && ['delivered', 'cancelled'].includes(nextStatus)) return
    if (offline) return saveDraft()
    if (pendingDraftFile) {
      setOverlay(null)
      setOrderTab('inspection')
      setInspectionError('Отправьте фотографии из черновика перед созданием наряда.')
      return
    }
    if (repair && record && !formChanged && nextStatus === status && !Object.keys(extra).length) return
    const terminalTransition = !editToken && (nextStatus === 'delivered' || nextStatus === 'cancelled')
    const includeFields = repair ? !record || formChanged : !terminalTransition
    const continuation = nextStatus === 'delivered' && status !== 'delivered'
      ? { kind: 'deliver' }
      : { kind: 'save', nextStatus, extra }
    if (blockMissingStartAssignments(nextStatus) || blockUnresolvedApprovals(nextStatus, continuation)) return false
    if ((includeFields || needsIssuerCompany(nextStatus)) && !validateChanges(nextStatus, extra.waitReason, continuation)) return false
    const fields = includeFields ? encodeFields(form, repair, record, canViewFinancials, formSubtotal, bodyParts, canViewPayroll) : {}
    if (appointmentTimingLocked) {
      delete fields.scheduledAt
      delete fields.promisedAt
      delete fields.readinessMode
    }
    const payload = { ...fields, status: nextStatus, ...extra,
      ...(record ? { expectedUpdatedAt: includeFields ? baselineVersion ?? record.updatedAt : record.updatedAt } : {}) }
    const sourceDraftId = !record ? inspectionPhotoDraftId || (offlineService && resumedDraft) || null : null
    const inlineSave = repair && nextStatus === status && (!overlay || overlay.kind === 'confirm-change')
    const restoreFocus = inlineSave && (overlay?.restoreFocus || document.activeElement === saveButton.current)
    if (inlineSave) setSavingForm(true)
    const saved = await run(async () => {
      const savedOrder = await onSave(payload, record?.id, { editToken, sourceDraftId, quiet: repair })
      if (inlineSave && formScroll.current) savePosition.current = { scrollTop: formScroll.current.scrollTop, restoreFocus }
      return savedOrder
    }, terminalTransition && nextStatus === 'delivered' ? 'Выдача автомобиля отмечена.' : 'Изменения сохранены.', true, (error) => resolveOrderError(error, continuation))
    if (inlineSave) setSavingForm(false)
    if (saved) {
      if (!pendingInspectionPhotos) {
        await inspectionPhotoDraft?.clear().catch(() => {})
        setPhotoCheckpoint(false)
        clearRecovery()
      }
      setOverlay(null)
      setBookingSearch(null)
      await forgetDraft(resumedDraft)
      setResumedDraft(null)
      setEditGrant(null)
      const nextDraftId = crypto.randomUUID()
      setNewDraftId(nextDraftId)
      if (!pendingInspectionPhotos) setPhotoRecoveryId(nextDraftId)
    }
    return saved
  }

  async function takePayment(event) {
    event.preventDefault()
    if (!canManagePayments || !record || busy || paymentPending ||
      (repair ? !canPayClosedOrder || overlay?.orderId !== record.id : formChanged)) return
    if (terminalCard) {
      if (await terminalCheckout.start(savedBalance)) setOverlay(null)
      return
    }
    if (dynamicSbpSelected) {
      if (sbpCheckout.loaded) await sbpCheckout.start()
      return
    }
    const amount = paymentAmount === '' ? savedBalance : Number(paymentAmount.replace(',', '.'))
    if (!Number.isFinite(amount) || amount <= 0 || amount > savedBalance || !selectedPaymentMethod) {
      if (repair) {
        if (!Number.isFinite(amount) || amount <= 0 || amount > savedBalance) {
          showFieldIssue({ layer: true, field: 'paymentAmount', message: `Укажите сумму больше нуля и не выше ${formatAmount(savedBalance)}.` })
        } else showFieldIssue({ layer: true, field: 'paymentMethod', message: 'Выберите способ оплаты.' })
      } else setFeedback({ done: false, message: 'Введите сумму больше нуля и не выше остатка к оплате.' })
      return
    }
    const requestId = paymentRequestId.current ??= crypto.randomUUID()
    const paidOk = await run(() => onPayment(record.id, amount, selectedPaymentMethod, requestId, {
      quiet: repair, fault: !fiscalFault && paymentFault === 'kkt-offline' ? '' : paymentFault,
    }), 'Оплата записана.', false)
    if (paidOk) {
      paymentRequestId.current = null
      setPaymentAmount('')
      if (repair) {
        setOverlay(null)
        setEditGrant(null)
      }
    }
  }

  function openPayment(kind) {
    if (busy || paymentPending || (kind === 'deliver' ? status !== 'ready' || locked || readOnly : !canPayClosedOrder)) return
    if (kind === 'deliver' && blockUnresolvedApprovals('delivered', { kind: 'deliver' })) return
    if (kind === 'deliver' && !form.items.some(isBillable)) {
      showFieldIssue({ field: 'items', message: 'Для выдачи добавьте хотя бы одну согласованную работу или материал.' })
      return
    }
    if (kind === 'deliver' && formChanged) {
      if (!validateChanges('delivered', form.waitReason, { kind: 'deliver' })) return
      if (draftTotal < record.paid) {
        showFieldIssue({ field: 'discount', message: 'Итог наряда меньше принятой оплаты. Проверьте сумму позиций и скидку или исправьте оплату во вкладке «Оплаты».' })
        return
      }
    }
    setPaymentMethod(invoiceOnly ? serviceInvoiceMethod : '')
    setPaymentAmount(String(canManagePayments ? (kind === 'deliver' ? deliveryBalance : savedBalance) : 0))
    setPaymentFault('')
    openLayer({ kind, orderId: record.id })
  }

  async function completeDelivery(event) {
    event.preventDefault()
    if (status !== 'ready' || overlay?.orderId !== record?.id || settlement === undefined || paymentPending) return
    if (terminalCard) {
      if (!formChanged && await terminalCheckout.start(deliveryBalance)) setPaymentAmount('0')
      return
    }
    if (dynamicSbpSelected) {
      if (!formChanged && sbpCheckout.loaded && await sbpCheckout.start()) setPaymentAmount('0')
      return
    }
    const amount = canManagePayments ? (usesAdvanceSettlement ? deliveryBalance : Number(paymentAmount.replace(',', '.'))) : 0
    if (!Number.isFinite(amount) || amount < 0 || amount > deliveryBalance || (amount > 0 && !selectedPaymentMethod)) {
      if (!Number.isFinite(amount) || amount < 0 || amount > deliveryBalance) {
        showFieldIssue({ layer: true, field: 'paymentAmount', message: `Укажите сумму оплаты от 0 до ${formatAmount(deliveryBalance)}.` })
      } else showFieldIssue({ layer: true, field: 'paymentMethod', message: 'Выберите способ оплаты.' })
      return
    }
    if (usesAdvanceSettlement) {
      if (formChanged) {
        setFeedback({ done: false, message: 'Сохраните изменения наряда перед формированием итогового чека.' })
        return
      }
      if (!canManagePayments || (amount > 0 && invoiceOnly)) {
        showFieldIssue({ layer: true, field: 'paymentAmount', message: 'Для итогового чека примите весь остаток через кассу, СБП или терминал.' })
        return
      }
      const requestId = deliveryPaymentRequestId.current ??= crypto.randomUUID()
      const fault = amount === 0 && paymentFault.startsWith('bank-') ? '' : paymentFault
      const saved = await run(() => onPayment(record.id, amount, amount > 0 ? selectedPaymentMethod : undefined, requestId,
        { quiet: true, calculationKind: 'settlement', fault, expectedUpdatedAt: record.updatedAt }), 'Выдача автомобиля отмечена.')
      if (saved) {
        deliveryPaymentRequestId.current = null
        setOverlay(null)
      }
      return
    }
    const payment = amount > 0
      ? { amount, method: selectedPaymentMethod, requestId: deliveryPaymentRequestId.current ??= crypto.randomUUID() }
      : null
    if (demoPayment && payment && ['cash', 'card', 'sbp'].includes(payment.method)) {
      if (formChanged) {
        setFeedback({ done: false, message: 'Сохраните изменения наряда перед проведением демо-оплаты.' })
        return
      }
      const saved = await run(async () => {
        const paid = await onPayment(record.id, amount, payment.method, payment.requestId, {
          quiet: true, fault: !fiscalFault && paymentFault === 'kkt-offline' ? '' : paymentFault,
        })
        setRecord(paid)
        setBaselineVersion(paid.updatedAt)
        setPaymentAmount('0')
        deliveryPaymentRequestId.current = null
        return onSave({ status: 'delivered', expectedUpdatedAt: paid.updatedAt }, record.id, { quiet: true })
      }, 'Выдача автомобиля отмечена.')
      if (saved) setOverlay(null)
      return
    }
    if (await save('delivered', { payment })) deliveryPaymentRequestId.current = null
  }

  function continueAfterApproval() {
    const { continuation } = overlay
    if (continuation.kind === 'deliver') return openPayment('deliver')
    if (continuation.kind === 'request') return requestOrderChange(continuation.nextStatus, continuation.label)
    return save(continuation.nextStatus, continuation.extra)
  }

  function openOrderEditor(token, revision) {
    if (typeof token !== 'string' || !token || revision !== record?.updatedAt) return false
    if (!formChanged) {
      const values = formValues(record, initialStatus, repair, bodyParts)
      setForm(values)
      setBaseline(values)
      setBaselineVersion(record.updatedAt)
      setResumedDraft(null)
    }
    setEditGrant({ orderId: record.id, revision, token })
    setOverlay(null)
    setOrderTab('order')
    return true
  }

  function openOrderConfirmation(kind, payment) {
    openLayer({ kind, orderId, expectedUpdatedAt: record.updatedAt, payment })
  }

  async function submitOrderConfirmation(event) {
    event.preventDefault()
    if (!record || busy || confirmationPending.current || !overlay || feedback?.code === 'ORDER_VERSION_CHANGED') return
    const editing = overlay.kind === 'edit'
    const deleting = overlay.kind === 'delete-order'
    const permitted = editing ? canUnlockEdit && locked : deleting ? canDeleteOrder : canVoidPayment && !formChanged
    if (!permitted) return
    const { orderId: id, expectedUpdatedAt, payment } = overlay
    if (id !== orderId || expectedUpdatedAt !== record.updatedAt) {
      setFeedback({ done: false, code: 'ORDER_VERSION_CHANGED', message: 'Наряд изменился. Обновите данные и повторите действие.' })
      return
    }
    if (offline || (deleting && deleteHint)) {
      setFeedback({ done: false, message: deleting ? deleteHint : 'Подключитесь к интернету, чтобы выполнить действие.' })
      return
    }

    confirmationPending.current = true
    setBusy(true)
    setFeedback(null)
    try {
      if (editing) {
        const token = await onAuthorizeEdit(id, expectedUpdatedAt)
        if (!openOrderEditor(token, expectedUpdatedAt)) throw new Error('Не удалось открыть редактирование.')
      } else if (deleting) {
        await onDeleteOrder(id, expectedUpdatedAt)
      } else {
        const saved = await api(`/orders/${encodeURIComponent(id)}/payments/${encodeURIComponent(payment.id)}/void`, {
          method: 'POST', body: { confirmed: true, expectedUpdatedAt },
        })
        applyOperationalOrder(saved)
        setEditGrant(null)
        setOverlay(null)
        notifySuccess('Платёж отменён.')
      }
    } catch (error) {
      if (editing || !resolveOrderError(error)) setFeedback({
        done: false,
        code: error.code,
        message: error.message || (editing ? 'Не удалось открыть редактирование.' : deleting ? 'Не удалось удалить наряд.' : 'Не удалось отменить платёж.'),
      })
    } finally {
      confirmationPending.current = false
      setBusy(false)
    }
  }

  const showOrderConfirmation = ['edit', 'delete-order', 'void-payment'].includes(overlay?.kind)
  const nextAction = {
    scheduled: ['queued', 'Принять автомобиль'],
    queued: ['in_progress', repair ? 'Начать работу' : 'Подтвердить начало'],
    in_progress: ['ready', repair ? 'Отметить готовность' : 'Подтвердить завершение'],
    waiting: ['in_progress', 'Продолжить работу'],
    ready: ['delivered', 'Отметить выдачу'],
  }[status]

  function dismissError() {
    setFeedback((current) => current?.code === 'ORDER_VERSION_CHANGED' ? { ...current, message: '' } : null)
  }

  const stockBlock = attention?.stockItems?.length > 0 &&
    <OrderStockBlock issue={attention} draft={form.items} editable={!view} delivered={delivered} messageId={attentionMessageId} />
  const attentionNote = attention && !stockBlock && <p id={attentionMessageId} className="crm-order-issue-note" role="alert">{attention.message}</p>
  const discountTitle = canViewFinancials ? 'Скидка и затраты' : 'Скидка'
  const showDiscountLayer = overlay?.kind === 'discount'

  const orderActions = (
    <div className={repair ? 'crm-order-toolbar' : 'crm-order-footer-actions'}>
      {!repair && record && status === 'ready' && !record.notifiedAt ? (
        <button type="button" className="btn ghost" onClick={() => save('ready', { notifiedAt: new Date().toISOString() })} disabled={busy}>
          <Icon name="bell" size={16} /> Клиент уведомлён
        </button>
      ) : null}
      {!repair && record && status === 'ready' ? (
        <button type="button" className="btn ghost" onClick={() => save('in_progress')} disabled={busy}>
          Вернуть в работу
        </button>
      ) : null}
      {!repair && record && !record.completedAt && !record.deliveredAt && ['scheduled', 'queued'].includes(status) ? (
        <button type="button" className="btn ghost" disabled={busy || record.paid > 0} onClick={() => {
          if (window.confirm('Отменить этот заказ?')) save('cancelled')
        }}>
          Отменить заказ
        </button>
      ) : null}
      {offlineService && !locked && (hasWorkInProgress || !record) && (
        <button type="button" className={'btn ' + (offline ? 'solid' : 'ghost')} onClick={saveDraft} disabled={busy}>
          Сохранить черновик
        </button>
      )}
      {showSave && !offline ? (
        <button ref={saveButton} type="submit" form={repair ? orderFormId : undefined} className={'btn ' + (record ? 'ghost' : 'solid') + ' crm-order-save'} disabled={busy}
          data-saving={savingForm || undefined}
          aria-label={savingForm ? 'Сохраняем заказ-наряд' : undefined}>
          <span className="crm-order-save-label">
            {busy && !repair ? 'Сохраняем…' : record ? 'Сохранить' : status === 'scheduled' ? 'Записать' : 'Создать заказ'}
          </span>
          {savingForm && <CrmLoading mode="inline" label="Сохраняем заказ-наряд" />}
        </button>
      ) : null}
      {repair && record && status === 'waiting' && !offline && (
        <button type="button" className="btn ghost" disabled={busy}
          onClick={() => requestOrderChange('ready', 'Отметить готовность')}>
          Отметить готовность
        </button>
      )}
      {record && nextAction && !offline ? (
        <button ref={nextActionButton} type="button" className="btn solid" disabled={busy || (status === 'ready' && paymentPending) ||
          (!repair && status === 'ready' && (formChanged || savedBalance > 0))}
          onClick={() => {
            if (!repair && status === 'in_progress') return openLayer({ kind: 'wash-finish', orderId: record.id })
            if (repair && status === 'ready') return openPayment('deliver')
            return repair ? requestOrderChange(...nextAction) : save(nextAction[0])
          }}>
          {nextAction[1]}
        </button>
      ) : null}
    </div>
  )
  const vehicleDetails = (
    <>
      {canInspectVehicle && <button type="button" className="btn ghost crm-order-meta-trigger" disabled={busy || tabBusy}
        onClick={() => setOrderTab('inspection')}>Открыть осмотр</button>}
      {repair && <OrderMetaSection title="Пробег, приёмка и диагностика" busy={busy}>
        <div className="crm-order-grid crm-order-inspection">
          <Field label="Пробег, км">
            <input aria-label="Пробег, км" data-order-field="mileage" inputMode="numeric" pattern="[0-9]{1,9}" maxLength={9} value={form.mileage ?? ''}
              onChange={(event) => setField('mileage', event.target.value.replace(/\D/g, ''))} />
          </Field>
          <Field label="Состояние кузова при приёмке">
            <ExpandingTextarea value={form.inspection} onChange={(event) => setField('inspection', event.target.value)}
              readOnly={inspectionOnDevice} rows={1} maxLength={canInspectVehicle ? 4000 : 3000} placeholder="Повреждения и замечания" />
          </Field>
          <Field label="Комплектность и переданные вещи">
            <ExpandingTextarea value={form.intakeEquipment} onChange={(event) => setField('intakeEquipment', event.target.value)} rows={1} maxLength={2000} placeholder="Ключи, документы, вещи" />
          </Field>
          <Field label="Диагностика">
            <ExpandingTextarea value={form.diagnosis} onChange={(event) => setField('diagnosis', event.target.value)} rows={1} maxLength={3000}
              placeholder={autoservice ? 'Результаты диагностики' : 'Результаты и рекомендации'} />
          </Field>
        </div>
      </OrderMetaSection>}
      {!repair && (
        <details className="crm-order-note-toggle crm-order-wash-client" open={Boolean(record) || undefined}>
          <summary>Данные клиента и автомобиля</summary>
          <div className="crm-order-grid">
            <Field label="Марка и модель">
              <input value={form.vehicle} onChange={(event) => setField('vehicle', event.target.value)} maxLength={120} />
            </Field>
            <Field label="Имя клиента">
              <input value={form.clientName} onChange={(event) => setField('clientName', event.target.value)} maxLength={120} />
            </Field>
            <Field label="Телефон">
              <input type="tel" value={form.phone} onChange={(event) => setField('phone', event.target.value)} placeholder="+7" maxLength={32} />
            </Field>
          </div>
        </details>
      )}
      <OrderMetaSection className="crm-order-note-toggle" title="Заметка по машине" modal={repair}
        defaultOpen={Boolean(form.clientNote || matchedVehicle?.note) || undefined} busy={busy}>
        <Field label="Для следующих визитов">
          <input value={form.clientNote} onChange={(event) => setField('clientNote', event.target.value)} maxLength={1500} />
        </Field>
      </OrderMetaSection>
      {previousOrders.length ? (
        <OrderMetaSection className="crm-order-note-toggle crm-vehicle-history" title="Наряды автомобиля" modal={repair} busy={busy}>
          <ul>
            {previousOrders.map((entry) => (
              <li key={entry.id}>
                <button type="button" data-order-meta-dismiss={repair || undefined} onClick={() => openLayer({ kind: 'history', order: entry })}
                  className={hasOutstandingBalance(entry) ? 'crm-order-unpaid crm-order-debt' : undefined}>
                  <strong>№ {entry.number}</strong><span>{displayedDate(entry.createdAt)}</span><span>{formatAmount(entry.total)}</span>
                </button>
              </li>
            ))}
          </ul>
        </OrderMetaSection>
      ) : null}
    </>
  )
  const vinInput = repair && <OrderIdentifierLookup
    field="vin" value={form.vin} clients={state.clients} autoFocus={autoservice && !record}
    disabled={locked || busy} offline={offline} lookupUserId={lookupUserId}
    onChange={(value) => setField('vin', value)} onSelect={(client) => selectClient(client, { keepPlate: autoservice })}
    onFocus={beginVehicleEdit} onBlur={() => setVehicleBeforeEdit(null)}
  />
  const vehicleFields = (
    <fieldset className={repair ? 'crm-order-section crm-order-compact-client' : 'crm-order-section'} disabled={locked || busy}>
      <legend>Автомобиль и клиент</legend>
      <div className={repair ? 'crm-order-grid crm-service-order-vehicle' : 'crm-order-grid'}>
        {repair ? (
          <>
            {autoservice && vinInput}
            <OrderIdentifierLookup
              field="plate" value={form.plate} clients={state.clients} autoFocus={!autoservice && !record}
              disabled={locked || busy} offline={offline} lookupUserId={lookupUserId}
              onChange={setVehiclePlate} onSelect={selectClient} onFocus={beginVehicleEdit}
              onBlur={() => { setVehicleBeforeEdit(null); fillClient() }}
            />
            <Field label="Марка и модель">
              <VehicleModelInput value={form.vehicle} onChange={(value) => setField('vehicle', value)} disabled={busy} />
            </Field>
            <OrderClientLookup inputRef={clientInputRef} value={form.clientName} clients={state.clients} disabled={locked || busy}
              onChange={(value) => setField('clientName', value)} onSelect={(client) => client.contactOnly ? selectClientOwner(client) : selectClient(client)}
              onCreate={onSaveClient ? openNewClient : undefined} />
            {!autoservice && vinInput}
            <Field label="Год выпуска">
              <input aria-label="Год выпуска" data-order-field="productionYear" inputMode="numeric" autoComplete="off" pattern="[1-9][0-9]{3}" maxLength={4}
                value={form.productionYear} onChange={(event) => setField('productionYear', event.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="Например, 2019" />
            </Field>
            <OrderIdentifierLookup field="phone" value={form.phone} clients={state.clients} currentPlate={form.plate}
              disabled={locked || busy} offline={offline} lookupUserId={lookupUserId}
              afterInput={phoneAction}
              onChange={(value) => setField('phone', value)} onSelect={selectClient} onSelectOwner={selectClientOwner} />
          </>
        ) : (
          <>
            <Field label="Госномер">
              <input
                autoComplete="off"
                autoFocus={!record}
                value={form.plate}
                onChange={(event) => setField('plate', event.target.value)}
                onBlur={fillClient}
                placeholder="А123ВС 77"
                maxLength={24}
                required
              />
            </Field>
            <Field label="Категория машины">
              <select value={form.vehicleCategoryId} onChange={(event) => changeWashCategory(event.target.value)} required={!record}>
                <option value="" disabled>Выберите категорию</option>
                {vehicleCategories.map((category) => (
                  <option key={category.id} value={category.id}>{vehicleCategoryLabel(category)}</option>
                ))}
              </select>
            </Field>
          </>
        )}
        {repair && (customerOrganizations.length > 0 || form.organizationId) && <Field label="Организация заказчика" className="crm-order-customer-organization">
          <CrmSelect value={form.organizationId || ''} onChange={(event) => setField('organizationId', event.target.value)}>
            <option value="">Физическое лицо</option>
            {form.organizationId && !customerOrganizations.some(({ id }) => id === form.organizationId) &&
              <option value={form.organizationId}>{record?.clientOrganization?.name || 'Организация'}</option>}
            {customerOrganizations.map(({ id, name, inn }) => <option value={id} key={id}>{name}{inn ? ` · ${inn}` : ''}</option>)}
          </CrmSelect>
        </Field>}
        {repair ? (
          <Field label="Причина обращения" className="crm-order-visit-reason" wide>
            <ExpandingTextarea value={form.notes} onChange={(event) => setField('notes', event.target.value)} rows={1} maxLength={2000} placeholder="Со слов клиента" />
          </Field>
        ) : null}
      </div>
      {repair ? <div className="crm-order-compact-client-links">{vehicleDetails}</div> : vehicleDetails}
    </fieldset>
  )
  const scheduleFields = (
    <fieldset className={repair ? 'crm-order-section crm-order-compact-schedule' : 'crm-order-section'} disabled={locked || busy}>
      <legend>{repair ? 'Пост и исполнитель' : 'Бокс и исполнитель'}</legend>
      <div className="crm-order-grid">
        <Field label={repair ? 'Пост СТО' : 'Бокс'}>
          <WorkflowSelect data-order-field="bayId" value={form.bayId} onChange={changeOrderPost}
            disabled={repair && !canCoordinateServiceShift && (Boolean(record) || status !== 'scheduled')}>
            <option value="">{repair ? 'Не указан' : 'Позже'}</option>
            {state.bays.map((bay) => <option key={bay.id} value={bay.id}>{bay.name}</option>)}
            {repair && state.archivedBays?.filter(({ id }) => id === form.bayId)
              .map(({ id, name }) => <option key={id} value={id} disabled>{name} (отключён)</option>)}
          </WorkflowSelect>
        </Field>
        <Field label={repair ? 'Исполнитель по наряду' : 'Исполнитель'}>
          <WorkflowSelect data-order-field="employeeId" value={form.employeeId} onChange={(event) => setOrderEmployee(event.target.value)}
            disabled={repair && !canCoordinateServiceShift}>
            <option value="">{repair ? 'Не указан' : 'Позже'}</option>
            {state.employees.filter(({ id, dismissed, workforceAccount }) => id === form.employeeId || (!workforceAccount && (!repair || !dismissed)))
              .map(({ id, name, dismissed }) => <option key={id} value={id}>{name}{repair && dismissed ? ' (уволен)' : ''}</option>)}
          </WorkflowSelect>
        </Field>
        {repair || status === 'scheduled' || form.scheduledAt || !record ? (
          <Field label="Дата и время записи">
            <DateField type="datetime-local" {...(repair && timePickerOptions.scheduled)} aria-label="Дата и время записи" value={form.scheduledAt}
              onChange={(value) => setField('scheduledAt', value)} required={status === 'scheduled'} disabled={busy || appointmentTimingLocked} />
          </Field>
        ) : null}
        <Field label={repair ? 'Обещали подготовить к' : 'Готовность к'}>
          <DateField type="datetime-local" {...(repair && timePickerOptions.promised)} aria-label={repair ? 'Обещали подготовить к' : 'Готовность к'} value={form.promisedAt}
            onChange={(value) => {
              if (repair) setReadiness('manual', value)
              else setField('promisedAt', value)
            }} disabled={busy || appointmentTimingLocked} />
        </Field>
        {repair && (
          <Field label="Компания-исполнитель">
            <CrmSelect data-order-field="issuerCompanyId" value={form.issuerCompanyId} required onChange={(event) => setField('issuerCompanyId', event.target.value)}>
              <option disabled value="">Выберите компанию</option>
              {companyOptions.map(({ id, name, inn }) => <option key={id} value={id}>
                {name}{inn && companyOptions.length > 1 ? ` · ИНН ${inn}` : ''}
              </option>)}
            </CrmSelect>
          </Field>
        )}
        {repair && (workMinutes > 0 || pendingWorkMinutes > 0) && <div className="crm-order-readiness crm-order-field-wide">
          {workMinutes > 0 && <p className="crm-order-duration"><Icon name="clock" size={17} /> Работы · {formatServiceWorkDuration(workMinutes)}</p>}
          {pendingWorkMinutes > 0 && <p className="crm-order-duration">На согласовании · {formatServiceWorkDuration(pendingWorkMinutes)}</p>}
          {calculatedReadiness && (form.readinessMode === 'manual' || calculatedReadiness !== form.promisedAt) && <button type="button" className="btn ghost"
            onClick={() => setReadiness('auto', calculatedReadiness)}>
            Рассчитать по услугам · {displayedDate(plannedTime(calculatedReadiness))}
          </button>}
        </div>}
        {hasWashPlan && <p className="crm-order-duration"><Icon name="clock" size={17} /> Длительность мойки · {formatWashDuration(duration)}</p>}
        {canFindBooking && (
          <div className="crm-order-booking-options crm-order-field-wide">
            <button type="button" className="btn ghost" aria-expanded={bookingSearch !== null} disabled={!hasWashPlan}
              onClick={() => setBookingSearch(bookingSearch === null ? Date.now() : null)}>
              <Icon name="calendar" size={16} /> Подобрать время
            </button>
            {!hasWashPlan && <p className="crm-order-note">Укажите услуги для записи.</p>}
            {bookingSearch !== null && hasWashPlan && (bookingSlots.length ? (
              <div className="crm-order-booking-slots" role="group" aria-label="Свободные окна на выбранный день">
                {bookingSlots.map((slot) => (
                  <button type="button" className="btn ghost" key={`${slot.bay.id}-${slot.start}`} onClick={() => chooseBookingSlot(slot)}>
                    {localValue(slot.start).slice(11)}{slot.end > slot.start && '–' + localValue(slot.end).slice(11)} · {slot.bay.name}
                  </button>
                ))}
              </div>
            ) : <p className="crm-order-note" role="status">На выбранный день свободных окон нет.</p>)}
          </div>
        )}
        {!repair ? (
          <Field label="Комментарий к заказу" wide>
            <textarea value={form.notes} onChange={(event) => setField('notes', event.target.value)} rows={2} maxLength={2000} />
          </Field>
        ) : null}
        {repair && status === 'waiting' ? (
          <Field label="Причина ожидания" wide>
            <input data-order-field="waitReason" value={form.waitReason} onChange={(event) => setField('waitReason', event.target.value)} placeholder="Например, ждём деталь" maxLength={500} />
          </Field>
        ) : null}
      </div>
    </fieldset>
  )
  const orderPositions = (
    <fieldset className={repair ? 'crm-order-section crm-order-compact-positions' : 'crm-order-section'} data-order-field="items" tabIndex={-1} disabled={locked || busy}>
      <legend>{repair ? 'Работы и материалы' : 'Услуги'}</legend>
      {stockBlock}
      {!repair && !locked && (
        <div className="crm-order-wash-picker wash-order-catalog">
          {washServices.length ? (
            <>
              <Field label="Найти услугу"><input type="search" value={washServiceQuery}
                onChange={(event) => setWashServiceQuery(event.target.value)} placeholder="Название услуги или папки" /></Field>
              {[...washServiceGroups].map(([group, entries]) => <section key={group} className="wash-order-catalog-group">
                <h3>{group}</h3>
                <div>
                  {entries.map((entry) => {
                    const item = selectedWashServices.get(entry.id)
                    const repeatable = item?.repeatable ?? entry.repeatable
                    return <button type="button" className="btn ghost wash-order-catalog-option" key={entry.id}
                      aria-pressed={repeatable ? undefined : Boolean(item)} disabled={repeatable && item?.quantity >= 10000}
                      onClick={() => addWashService(entry)}>
                      <span><strong>{entry.name}</strong><small>{formatAmount(item?.price ?? entry.price)} · {item?.duration ?? entry.duration} мин</small></span>
                      {item && <span className="crm-badge accent">×{item.quantity}</span>}
                    </button>
                  })}
                </div>
              </section>)}
              {!washServiceGroups.size && <p className="crm-order-note">Услуги по этому запросу не найдены.</p>}
            </>
          ) : <p className="crm-order-note">{form.vehicleCategoryId ? 'В прайсе этой категории пока нет услуг.' : 'Выберите категорию машины.'}</p>}
        </div>
      )}
      {repair ? (
        <>
          <div className="crm-order-compact-catalog">
            <OrderCatalogPicker groups={bodyParts} services={state.services} inventory={inventory} prepareInventory={prepareInventory} onAdd={addItem}
              onAddMany={addCatalogItems} disabled={locked || busy} canManageCosts={canViewFinancials} />
          </div>
          <div className="crm-order-compact-lines" role="region" aria-label="Позиции заказ-наряда" tabIndex={0}>
            {!form.items.length && <p className="crm-order-empty-lines">Добавьте работы или материалы</p>}
            <OrderWorkGroups positions={positionsByType} locked={locked} bodyParts={bodyParts}
              canViewFinancials={canViewFinancials} canViewPayroll={canViewPayroll} employees={state.employees} employeeId={form.employeeId}
              canCoordinateServiceShift={canCoordinateServiceShift}
              savedItems={savedItems} warehouses={warehouses} stockIssues={stockIssues} suppliers={suppliers}
              orderId={orderId} approvalPhotos={approvalPhotos} loadingApprovalPhotos={loadingPhotoOrder === orderId}
              onOpenApproval={loadApprovalPhotos} orderInWork={orderInWork} busy={busy} offline={offline} formChanged={formChanged}
              onIssueStock={canUseStock ? issueStock : undefined}
              onIssueSupplierPart={canUseStock ? requestSupplierIssue : undefined} onChangeItem={setItem} onRemoveItem={removeItem}
              normalizeServiceNumbers={normalizeServiceNumbers} />
          </div>
        </>
      ) : form.items.length ? (
        <div className="crm-order-items">
          {form.items.map((item) => (
            <WashServiceItem key={item.id} item={item} locked={locked}
              onChange={(fields) => setItem(item.id, fields)}
              onRemove={() => setField('items', form.items.filter((candidate) => candidate.id !== item.id))}
            />
          ))}
        </div>
      ) : null}
      {!repair && <div className="crm-order-price-row">
        {Number(form.discount) > 0 && <span>Скидка по заказу · {formatAmount(form.discount)}</span>}
        <div className="crm-order-total">
          <span>Сумма заказа</span>
          <strong>{formatAmount(draftTotal)}</strong>
        </div>
      </div>}
    </fieldset>
  )

  return (
    <dialog
      ref={dialog}
      className={`crm-order-dialog crm-order-workspace${repair ? ' crm-service-compact-order' : ' wash-order-workspace'}${repair && hasOutstandingBalance(record) ? ' crm-order-unpaid crm-order-dialog-debt' : ''}`}
      aria-labelledby="crm-order-title"
      onKeyDown={(event) => {
        if (!repair || event.key !== 'Escape' || event.defaultPrevented) return
        const popup = event.currentTarget.querySelector('[popover]:popover-open')
        if (!popup) return
        event.preventDefault()
        popup.hidePopover()
      }}
      onCancel={(event) => { event.preventDefault(); requestClose() }}
      onClick={(event) => { if (event.target === dialog.current) requestClose() }}
    >
      <div className={`crm-order-dialog-inner${repair ? ' crm-loading-region' : ''}`}>
        <header className={repair && !record ? 'crm-order-head crm-service-new-order-head' : 'crm-order-head'}>
          {!repair && <button type="button" className="crm-order-icon crm-order-close wash-order-back" aria-label="Назад"
            onClick={requestClose} disabled={busy || tabBusy}><Icon name="chevLeft" size={21} /></button>}
          <div>
            {repair ? <div className="crm-service-order-title">
              <h2 id="crm-order-title">{title}</h2>
              <button type="button" className="crm-order-icon" aria-label="Посмотреть график записей"
                title="Посмотреть график записей" aria-haspopup="dialog" disabled={busy || tabBusy}
                onClick={() => setShowBookingSchedule(true)}><Icon name="calendar" size={19} /></button>
            </div> : <h2 id="crm-order-title">{title}</h2>}
            {repair ? record && <p className="crm-order-identity">
              {[record.plate, record.vehicle].filter(Boolean).join(' · ')}
            </p> : record && <p className="wash-order-identity">
              {record.vehicle && <span>{record.vehicle}</span>}
              {record.plate && <span className="wash-workspace-plate">{record.plate}</span>}
            </p>}
          </div>
          {repair && !view && orderTab === 'order' && orderActions}
          <div className="crm-order-head-actions">
            {record && <div className="crm-order-head-statuses">
              <span className={statusStyle}>{STATUS[status][0]}</span>
              {repair && canViewFinancials && record.refunds?.length > 0 && <span className="crm-badge amber crm-order-badge">Возврат</span>}
            </div>}
            {repair && record && orderTab === 'order' && <OrderActions disabled={busy || tabBusy} label="Действия с заказ-нарядом" actions={[
              { label: 'Печать', icon: 'download', disabled: busy || Boolean(directPrint) || (!view && formChanged), onSelect: () => {
                if (canPrintOrder) setDirectPrint({ order: record, profile: documentCompany, parts: bodyParts })
                else {
                  setDocumentType('order')
                  setOrderTab('documents')
                }
              },
                hint: !view && formChanged ? 'Сохраните изменения перед печатью' : undefined },
              ...(canUnlockEdit && locked ? [{ label: 'Редактировать завершённый наряд', icon: 'pencil', disabled: offline,
                hint: offline ? 'Подключитесь к интернету, чтобы открыть редактирование' : undefined,
                onSelect: () => openOrderConfirmation('edit') }] : []),
              ...(canPayClosedOrder ? [{ label: 'Внести оплату', icon: 'plus', onSelect: () => openPayment('payment') }] : []),
              ...(!view && !terminal ? [
                ...(status === 'in_progress' && !offline ? [{ label: 'Поставить в ожидание', onSelect: () => openLayer({ kind: 'waiting', reason: '' }) }] : []),
                ...(!offline && record.items.some(({ approval }) => approval === 'pending') ? [{
                  label: 'Ссылка на согласование', icon: 'share', disabled: formChanged, onSelect: () => openLayer({ kind: 'approval' }),
                  hint: formChanged ? 'Сохраните изменения перед согласованием' : undefined,
                }] : []),
                ...(status === 'ready' ? [{ label: 'Вернуть в работу', onSelect: () => requestOrderChange('in_progress', 'Вернуть в работу') }] : []),
                { label: 'Отменить заказ', disabled: record.paid > 0, danger: true,
                  hint: record.paid > 0 ? 'Проверьте принятые платежи во вкладке «Оплаты».' : undefined, onSelect: () => {
                  if (!formChanged || validateChanges('cancelled')) openLayer({ kind: 'cancel', orderId: record.id })
                } },
              ] : []),
              ...(canDeleteOrder ? [{
                label: 'Удалить заказ-наряд', icon: 'trash', danger: true, disabled: Boolean(deleteHint), hint: deleteHint || undefined,
                onSelect: () => openOrderConfirmation('delete-order'),
              }] : []),
            ]} />}
            {repair && <button type="button" className="crm-order-icon crm-order-close" aria-label="Закрыть окно" onClick={requestClose} disabled={busy || tabBusy}>
              <Icon name="close" size={21} />
            </button>}
          </div>
        </header>

        {repair && <div className="crm-order-tabs" role="group" aria-label="Разделы заказ-наряда">
          <button type="button" className="btn ghost" aria-pressed={orderTab === 'order'} disabled={busy || tabBusy} onClick={() => setOrderTab('order')}>Наряд</button>
          {canInspectVehicle && <button type="button" className="btn ghost" aria-pressed={showInspection} disabled={busy || tabBusy}
            onClick={() => setOrderTab('inspection')}>Осмотр</button>}
          {(record || photoDraftId) && <button type="button" className="btn ghost" aria-pressed={orderTab === 'photos'} disabled={busy || tabBusy} onClick={() => setOrderTab('photos')}>Фото</button>}
          {record && <button type="button" className="btn ghost" aria-pressed={orderTab === 'documents'} disabled={busy || tabBusy} onClick={() => setOrderTab('documents')}>Документы</button>}
          {record && <button type="button" className="btn ghost" aria-pressed={orderTab === 'history'} disabled={busy || tabBusy} onClick={() => setOrderTab('history')}>История</button>}
          {record && canViewFinancials && <button type="button" className="btn ghost" aria-pressed={orderTab === 'payments'} disabled={busy || tabBusy} onClick={() => setOrderTab('payments')}>Оплаты</button>}
        </div>}
        {!showPayments && !overlay && <TerminalCheckoutNotice checkout={terminalCheckout} />}
        {!showPayments && !overlay && <SbpCheckoutNotice checkout={sbpCheckout} />}

        {showHistory || showPayments ? <div className="crm-order-scroll crm-order-document-section" data-order-field={showPayments ? 'payments' : undefined} tabIndex={showPayments ? -1 : undefined}>
          {showPayments && !attention?.layer && attentionNote}
          <Suspense fallback={<CrmLoading label={showHistory ? 'Загрузка истории наряда' : 'Загрузка оплат наряда'} />}>
            {showHistory ? <OrderHistory order={record} employees={state.employees}
              bays={repair ? [...state.bays, ...(state.archivedBays ?? [])] : state.bays} />
              : <OrderPayments order={record} dirty={formChanged} readOnly={readOnly || !canManagePayments} offline={offline} onPayment={onPayment}
                  demoPayment={demoPayment} settlement={settlement} paymentCapabilities={paymentCapabilities} terminalCheckout={terminalCheckout}
                  sbpCheckout={sbpCheckout} sbpEnabled={sbpEnabled} staticSbpVersion={staticSbpVersion}
                  onVoidPayment={canVoidPayment ? (payment) => openOrderConfirmation('void-payment', payment) : undefined}
                  onUpdate={applyOperationalOrder} onBusyChange={setBusy} onSuccess={notifySuccess} />}
          </Suspense>
        </div> : showDocuments ? <section className="crm-order-scroll crm-order-document-section" aria-label="Документы по наряду">
          {!view && formChanged && <p className="crm-order-note" role="status">Документы сформированы из сохранённой версии наряда.</p>}
          <Suspense fallback={<CrmLoading label="Загрузка документов наряда" />}>
            <OrderDocuments order={record} readOnly={readOnly} initialType={documentType}
              onConfigureProfile={onConfigureProfile && ((type, issuerCompanyId) => onConfigureProfile({
                ...record, issuerCompanyId: issuerCompanyId ?? record.issuerCompanyId,
              }, type))}
              onBusyChange={setTabBusy} onSuccess={notifySuccess} profileSetupBlocked={Boolean(!view && formChanged)}
              buyerChangePending={!view && form.organizationId !== (record.organizationId || '')} />
          </Suspense>
        </section> : showInspection ? (
          <div className="crm-order-scroll crm-order-document-section">
            <Suspense fallback={<CrmLoading label="Загрузка осмотра автомобиля" />}>
              <ServiceOrderInspection orderId={orderId} orderVersion={orderRevision} draftId={inspectionPhotoDraftId}
                inspection={form.inspection} defects={form.detailDefects} onInspectionChange={(value) => setField('inspection', value)}
                onDefectsChange={(defects, inspection) => setForm((previous) => ({ ...previous, detailDefects: defects, inspection }))}
                checklistItems={state.enterpriseProfile?.inspectionChecklistItems} checklist={form.inspectionChecklist}
                onChecklistChange={(value) => setField('inspectionChecklist', value)}
                onEnsureDraft={ensureInspectionDraft} onPhotoDeleted={inspectionPhotoDeleted} photoRevision={inspectionRecord}
                photoDraft={inspectionPhotoDraft}
                onPhotoBusyChange={inspectionPhotoBusy} readOnly={readOnly || terminal} busy={busy || tabBusy} offline={offline}
                canHandoff={canHandoffInspection} handoff={inspectionHandoff} dirty={inspectionDirty}
                error={inspectionError} onDismissError={() => setInspectionError('')}
                onSave={() => saveInspection()} onTransfer={() => saveInspection({ transfer: true })} />
            </Suspense>
          </div>
        ) : showPhotos ? (
          <section className="crm-order-scroll crm-order-document-section" aria-label="Фото по наряду">
            <Suspense fallback={<CrmLoading label="Загрузка фотографий наряда" />}>
              <OrderPhotos orderId={record?.id} draftId={offlineService?.isDraftSynced(photoDraftId) ? photoDraftId : undefined}
                bodyParts={bodyParts} readOnly={Boolean(view) || terminal} serviceOrderControls
                offline={offline} photoRevision={offlineService?.photoRevision} onBusyChange={setTabBusy}
                pendingPhotos={offlineService?.getPhotos(record?.id || photoDraftId, !record)}
                onQueuePhoto={offlineService && (async (photo) => {
                  const entityId = record?.id || await persistDraft()
                  await offlineService.enqueue('photo', photo, { entityId, draftPhoto: !record })
                })} onRemoveQueuedPhoto={offlineService?.remove}
                onPhotoAdded={() => setApprovalImages({ orderId: null, items: [] })} />
            </Suspense>
          </section>
        ) : view ? (
          <div className="crm-order-form crm-order-view">
            <OrderWorkspaceScroll payment={<OrderPaymentSummary total={record.total} paid={record.paid ?? 0} />}>
              <OrderDocument order={record} parts={bodyParts} enterpriseProfile={documentCompany} inventory={state.inventory} workspaceView phoneAction={phoneAction}
                detailing={detailing} canViewFinancials={canViewFinancials}
                onOpenInspection={canInspectVehicle && !busy && !tabBusy ? () => setOrderTab('inspection') : undefined}
                notice={!attention?.layer && (stockBlock || attentionNote)} />
            </OrderWorkspaceScroll>
            {feedback?.message && !feedback.done && !overlay && <CrmErrorNotice message={feedback.message} onDismiss={dismissError} />}
          </div>
        ) : <form
          ref={formRef}
          id={repair ? orderFormId : undefined}
          className="crm-order-form"
          aria-busy={repair && busy || undefined}
          onKeyDown={repair ? advanceOnEnter : undefined}
          onSubmit={(event) => { event.preventDefault(); requestOrderChange(repair ? status : form.status) }}
        >
          <OrderWorkspaceScroll scrollRef={formScroll} payment={repair && <OrderPaymentSummary total={draftTotal} paid={record?.paid ?? 0} />}>
            {repair ? (
              <div className="crm-order-compact-meta">
                {vehicleFields}
                {scheduleFields}
                <div className="crm-order-compact-extras">
                  {repair && storedDrafts.length > 0 && (
                    <OrderMetaSection className="crm-order-history crm-order-drafts" title={`Черновики · ${storedDrafts.length}`} triggerRef={draftsSummary} busy={busy}>
                      <ul>
                        {storedDrafts.map((draft) => {
                          const label = [draft.form.plate || 'Без госномера', draft.form.vehicle, displayedDate(draft.savedAt)].filter(Boolean).join(' · ')
                          return (
                            <li key={draft.id}>
                              <button type="button" className="crm-order-icon crm-order-draft-delete" disabled={locked || readOnly || busy}
                                aria-label={`Удалить черновик ${label}`} onClick={() => openLayer({ kind: 'delete-draft', draft, label })}>
                                <Icon name="close" size={17} />
                              </button>
                              <span className="crm-order-draft-label">{label}</span>
                              {draft.id === resumedDraft ? <span className="crm-order-draft-action">Открыт</span> :
                                <button type="button" className="btn ghost crm-order-draft-action" data-order-meta-dismiss disabled={locked || readOnly || busy}
                                  onClick={() => selectDraft(draft)}>Продолжить черновик</button>}
                            </li>
                          )
                        })}
                      </ul>
                    </OrderMetaSection>
                  )}
                  <button type="button" className="btn ghost crm-order-discount-trigger" aria-haspopup="dialog" disabled={locked || busy || tabBusy}
                    onClick={() => openLayer({ kind: 'discount' })}>{discountTitle}</button>
                  {autoservice && <OrderMetaSection title="Рекомендации" busy={busy || tabBusy}>
                    <fieldset className="crm-order-recommendation-fields" disabled={locked || busy || tabBusy}>
                      <ExpandingTextarea aria-label="Рекомендации" value={form.recommendations}
                        onChange={(event) => setField('recommendations', event.target.value)} rows={4} maxLength={serviceOrderRecommendationsLimit} />
                    </fieldset>
                  </OrderMetaSection>}

                  {repair && record?.estimateHistory?.length > 1 ? (
                    <OrderMetaSection className="crm-order-history" title="История сметы" busy={busy}>
                      <ul>
                        {record.estimateHistory.map((revision, index) => (
                          <li key={revision.id || revision.version || index}>
                            <strong>Версия {revision.version || index + 1}</strong>
                            {revision.createdAt ? <span>{displayedDate(revision.createdAt)}</span> : null}
                            {revision.total != null ? <span>{formatAmount(revision.total)}</span> : null}
                            {revision.items?.length ? (
                              <ul>
                                {revision.items.map((item) => (
                                  <li key={item.id}>{item.name} · {formatAmount(item.price)} × {item.quantity}</li>
                                ))}
                              </ul>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </OrderMetaSection>
                  ) : null}
                </div>
              </div>
            ) : vehicleFields}
            {orderPositions}
            {!repair && scheduleFields}
            {record && status !== 'cancelled' && !repair ? (
              <fieldset className="crm-order-section" disabled={busy || formChanged}>
                <legend>Оплата</legend>
                <div className="crm-order-payment-summary">
                  <div><span>Оплачено</span><strong>{formatAmount(record.paid)}</strong></div>
                  <div><span>Остаток</span><strong>{formatAmount(savedBalance)}</strong></div>
                </div>
                {canViewFinancials && record.payments?.length ? (
                  <ul className="crm-order-payments">
                    {record.payments.map((payment) => (
                      <li key={payment.id}><span>{METHOD[payment.method]} · {displayedDate(payment.createdAt)}</span><strong>{formatAmount(payment.amount)}</strong></li>
                    ))}
                  </ul>
                ) : null}
                {!repair && !locked && savedBalance ? (
                  <>
                    <div className="crm-order-payment">
                      <Field label="Способ оплаты">
                        <select value={selectedPaymentMethod} onChange={(event) => setPaymentMethod(event.target.value)}>
                          {!selectedPaymentMethod && <option value="">Выберите способ</option>}
                          {Object.entries(METHOD).filter(([method]) => checkoutMethodEnabled(method, demoPayment, canSelectSbp, canUseTerminal))
                            .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                      </Field>
                      <Field label="Сумма, ₽">
                        <input
                          type="text" inputMode="decimal"
                          value={fixedPayment ? savedBalance : paymentAmount} readOnly={fixedPayment}
                          placeholder={String(savedBalance)} onChange={(event) => setPaymentAmount(event.target.value)}
                        />
                      </Field>
                      <button type="button" className="btn ghost" onClick={takePayment}
                        disabled={paymentPending || (terminalCard && !terminalCheckout.canStart) || (dynamicSbpSelected && !sbpCheckout.loaded)}>
                        {terminalCard ? 'Оплатить' : dynamicSbpSelected ? 'Создать ссылку' : 'Записать оплату'}
                      </button>
                    </div>
                    <TerminalCheckoutNotice checkout={terminalCheckout} active={terminalCard} />
                    {!dynamicSbpConfigured && selectedPaymentMethod === 'sbp' && Number.isSafeInteger(staticSbpVersion) &&
                      <ServiceStaticSbpQr key={staticSbpVersion} version={staticSbpVersion} checkout />}
                  </>
                ) : null}
                {!repair && formChanged ? <p className="crm-order-note">Сохраните изменения, чтобы записать оплату.</p> : null}
                {record.notifiedAt ? <p className="crm-order-note">Клиент уведомлён · {displayedDate(record.notifiedAt)}</p> : null}
                {record.deliveredAt ? <p className="crm-order-note">Автомобиль выдан · {displayedDate(record.deliveredAt)}</p> : null}
              </fieldset>
            ) : null}
          </OrderWorkspaceScroll>

          {(!repair || attention || (!feedback?.done && feedback?.message) || feedback?.code === 'ORDER_VERSION_CHANGED') && <footer className="crm-order-footer">
            {!attention?.layer && attentionNote}
            {repair && feedback && !feedback.done
              ? !overlay && <CrmErrorNotice message={feedback.message} onDismiss={dismissError} />
              : !repair && feedback && (
              <p className={feedback.done ? 'crm-order-feedback' : 'crm-order-feedback crm-order-error'} role={feedback.done ? 'status' : 'alert'}>
                {feedback.message}
              </p>
            )}
            {repair && feedback?.code === 'ORDER_VERSION_CHANGED' && <button type="button" data-order-field="version" className="btn ghost" disabled={busy} onClick={reloadChangedOrder}>Обновить наряд</button>}
            {!repair && orderActions}
          </footer>}
        </form>}
        {successMessage && <Toasts key={successMessage} topLayer fade items={[{ id: 1, title: successMessage, tone: 'good' }]} onDismiss={dismissError} />}
        {repair && busy && !savingForm && !overlay && <CrmLoading mode="overlay" label="Выполняем действие по наряду" />}
        {canPrintOrder && !directPrint && !showDocuments && !showPhotos && <OrderDocument order={record} parts={bodyParts} printable enterpriseProfile={documentCompany} detailing={detailing} />}
        {directPrint && createPortal(
          <div className="crm-service-document-print" data-one-sheet ref={directPrintArea}>
            <div className="crm-service-intake-page">
              <div className="crm-service-intake-content">
                <OrderDocument order={directPrint.order} parts={directPrint.parts} enterpriseProfile={directPrint.profile} detailing={detailing} printable />
              </div>
            </div>
          </div>,
          document.body,
        )}
        {showBookingSchedule && <OrderLayer title="График записей" fullscreen onClose={() => setShowBookingSchedule(false)}>
          <ServiceBookings state={state} readOnly offline={offline} lookupUserId={lookupUserId} initialDay={form.scheduledAt.slice(0, 10)} />
        </OrderLayer>}
        {repair && !view && orderTab === 'order' && <OrderLayer title={discountTitle} open={showDiscountLayer} fullscreen onClose={closeDiscountLayer} busy={busy}>
          {showDiscountLayer && attention?.layer && attentionNote}
          <fieldset className="crm-order-discount-fields" aria-label={discountTitle} disabled={locked || busy}
            onInvalidCapture={(event) => {
              if (showDiscountLayer) return
              event.preventDefault()
              showFieldIssue({ field: event.target.dataset.orderField, message: event.target.validationMessage })
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing || !event.target.matches('input')) return
              event.preventDefault()
              if (event.target.reportValidity()) closeDiscountLayer()
            }}>
            <div className="crm-order-discount">
              <Field label="Скидка">
                <input data-order-field="discount" data-dialog-initial-focus form={orderFormId} type="number" min="0"
                  max={form.discountMode === 'percent' ? 100 : 100000000} step="0.01" value={form.discount}
                  onChange={changeDiscountField} />
              </Field>
              <div className="crm-order-discount-modes" role="group" aria-label="Вид скидки">
                <button type="button" aria-label="Скидка в рублях" aria-pressed={form.discountMode === 'rubles'} onClick={() => switchDiscountMode('rubles')}>₽</button>
                <button type="button" aria-label="Скидка в процентах" aria-pressed={form.discountMode === 'percent'} onClick={() => switchDiscountMode('percent')}>%</button>
              </div>
            </div>
            {canViewFinancials && <>
              <div className="crm-order-grid">
                {canViewPayroll && <Field label="Дополнительные сдельные выплаты, ₽">
                  <input data-order-field="pieceworkCost" form={orderFormId} type="number" min="0" max="100000000" step="0.01" value={form.pieceworkCost ?? ''}
                    onChange={changeDiscountField} />
                </Field>}
                <Field label="Услуги подрядчиков, ₽">
                  <input data-order-field="contractorCost" form={orderFormId} type="number" min="0" max="100000000" step="0.01" value={form.contractorCost ?? ''}
                    onChange={changeDiscountField} />
                </Field>
              </div>
              {canViewPayroll && record?.motivationAccruals?.length > 0 && <p className="crm-order-motivation-total">
                Начислено по мотивации <strong>{formatAmount(record.motivationAccruals.reduce((sum, entry) => sum + Math.round(entry.amount * 100), 0))}</strong>
              </p>}
            </>}
          </fieldset>
          <div className="crm-order-layer-actions">
            <button type="button" className="btn solid" onClick={closeDiscountLayer} disabled={busy}>Готово</button>
          </div>
        </OrderLayer>}
        {overlay && !showDiscountLayer && (
          <OrderLayer key={overlay.kind} title={{
            close: 'Сохранить черновик?', cancel: 'Отменить заказ?', deliver: 'Выдача автомобиля', payment: 'Оплата задолженности',
            waiting: 'Поставить в ожидание', approval: 'Ссылка на согласование', 'confirm-change': overlay.title,
            'issue-supplier-part': 'Выдать запчасть в работу?',
            'resolve-approval': 'Согласование позиций',
            'delete-order': 'Удалить заказ-наряд?', 'delete-draft': 'Удалить черновик?', 'void-payment': 'Отменить платёж?',
            'wash-finish': 'Завершить мойку?',
            edit: 'Открыть редактирование?', draft: 'Открыть черновик?', client: 'Новый клиент', history: `Заказ-наряд ${overlay.order?.number ?? ''}`,
          }[overlay.kind]} fullscreen={overlay.kind === 'history'} wide={['close', 'client', 'resolve-approval'].includes(overlay.kind)} busy={busy} brandedLoading={repair} wash={!repair} onClose={() => {
            if (overlay.kind === 'client') {
              closeClientEditor()
              return
            }
            setOverlay(null)
            setAttention(null)
          }}>
            {attention?.layer && attentionNote}
            {overlay.kind === 'resolve-approval' && <OrderApprovalFix
              key={`${overlay.field}:${overlay.itemIds.join(',')}`} items={form.items} issueIds={overlay.itemIds}
              field={overlay.field} message={overlay.message} busy={busy} onChange={setItem}
              retryLabel={overlay.continuation.kind === 'deliver' ? 'Продолжить к выдаче'
                : overlay.continuation.nextStatus === 'ready' && status !== 'ready' ? 'Отметить готовность' : 'Сохранить'}
              onRetry={continueAfterApproval} onClose={() => setOverlay(null)} />}
            {overlay.kind === 'wash-finish' && <>
              <p className="crm-order-note">{['Заказ ' + record?.number, record?.vehicle, record?.plate].filter(Boolean).join(' · ')}</p>
              <p className="crm-order-note">После подтверждения заказ перейдёт к оплате.</p>
              {feedback && !feedback.done && <p className="crm-order-error" role="alert">{feedback.message}</p>}
              <div className="crm-order-layer-actions">
                <button type="button" className="btn solid" disabled={busy || status !== 'in_progress' || overlay.orderId !== record?.id}
                  onClick={() => save('ready')}>Завершить мойку</button>
              </div>
            </>}
            {overlay.kind === 'close' && <>
              <p className="crm-order-note">В наряде есть несохранённые изменения.</p>
              <div className="crm-order-layer-actions crm-order-draft-actions">
                <button type="button" className="btn solid" onClick={saveDraft}>Сохранить в черновики</button>
                <button type="button" className="btn ghost crm-order-danger" onClick={async () => {
                  await inspectionPhotoDraft?.clear().catch(() => {})
                  await forgetDraft(resumedDraft)
                  clearRecovery()
                  onClose()
                }}>Закрыть без сохранения</button>
                <button type="button" className="btn ghost" onClick={() => setOverlay(null)}>Продолжить заполнение</button>
              </div>
            </>}
            {overlay.kind === 'draft' && <>
              <p className="crm-order-note">При открытии черновика текущие изменения будут потеряны.</p>
              <div className="crm-order-layer-actions">
                <button type="button" className="btn solid" onClick={() => restoreDraft(overlay.draft)}>Открыть черновик</button>
                <button type="button" className="btn ghost" onClick={() => setOverlay(null)}>Вернуться к наряду</button>
              </div>
            </>}
            {overlay.kind === 'delete-draft' && <>
              <p className="crm-order-note">{overlay.label}</p>
              <p className="crm-order-note">Удалится сохранённая копия черновика и его вложения. Текущие изменения останутся в форме.</p>
              {overlay.error && <p className="crm-order-error" role="alert">{overlay.error}</p>}
              <div className="crm-order-layer-actions">
                <button type="button" className="btn ghost crm-order-danger" disabled={busy} onClick={confirmDraftRemoval}>Удалить черновик</button>
                <button type="button" className="btn ghost" data-dialog-initial-focus disabled={busy} onClick={() => setOverlay(null)}>Назад</button>
              </div>
            </>}
            {overlay.kind === 'confirm-change' && <>
              {overlay.nextStatus !== overlay.previousStatus &&
                <p className="crm-order-note">Заказ-наряд № {record?.number} получит статус «{STATUS[overlay.nextStatus][0]}».</p>}
              <div className="crm-order-layer-actions">
                <button type="button" className="btn solid" disabled={busy} onClick={confirmOrderChange}>{overlay.label}</button>
                <button type="button" className="btn ghost" autoFocus disabled={busy} onClick={() => setOverlay(null)}>Назад</button>
              </div>
            </>}
            {overlay.kind === 'issue-supplier-part' && <>
              <p className="crm-order-note">{overlay.item.name} · {stockQuantity.format(overlay.item.quantity)} шт.</p>
              {offline && <p className="crm-order-note">Подключитесь к интернету, чтобы выдать запчасть.</p>}
              <div className="crm-order-layer-actions">
                <button type="button" className="btn solid" disabled={busy || offline || !orderInWork} onClick={confirmSupplierIssue}>Подтвердить выдачу</button>
                <button type="button" className="btn ghost" autoFocus disabled={busy} onClick={() => setOverlay(null)}>Назад</button>
              </div>
            </>}
            {overlay.kind === 'cancel' && <>
              <p className="crm-order-note">Заказ-наряд № {record.number} получит статус «Отменён».</p>
              <div className="crm-order-layer-actions">
                <button type="button" className="btn ghost crm-order-danger" disabled={busy} onClick={() => {
                  if (!terminal && overlay.orderId === record?.id) save('cancelled')
                }}>Подтвердить отмену</button>
                <button type="button" className="btn ghost" disabled={busy} onClick={() => setOverlay(null)}>Назад</button>
              </div>
            </>}
            {overlay.kind === 'waiting' && (
              <form onSubmit={(event) => {
                event.preventDefault()
                if (status === 'in_progress' && overlay.reason.trim()) save('waiting', { waitReason: overlay.reason.trim() })
              }}>
                <Field label="Причина ожидания">
                  <input value={overlay.reason} required autoFocus placeholder="Например, ждём деталь" maxLength={500} disabled={busy}
                    onChange={(event) => setOverlay({ kind: 'waiting', reason: event.target.value })} />
                </Field>
                <div className="crm-order-layer-actions">
                  <button type="submit" className="btn solid" disabled={busy || !overlay.reason.trim()}>Поставить в ожидание</button>
                  <button type="button" className="btn ghost" disabled={busy} onClick={() => setOverlay(null)}>Назад</button>
                </div>
              </form>
            )}
            {overlay.kind === 'approval' && record && <Suspense fallback={<CrmLoading label="Загрузка согласования" />}>
              <ApprovalLink order={record} dirty={formChanged} onBusyChange={setBusy} />
            </Suspense>}
            {overlay.kind === 'history' && <OrderDocument order={overlay.order} parts={bodyParts} inventory={state.inventory} />}
            {overlay.kind === 'client' && <ClientEditor draft={overlay.draft} busy={busy} onSave={createClient}
              onCancel={closeClientEditor} showHeading={false} />}
            {showOrderConfirmation && (
              <form onSubmit={submitOrderConfirmation}>
                <p className="crm-order-note">{{
                  edit: `Изменения выданного наряда № ${record.number} будут видны в истории.`,
                  'delete-order': `Наряд № ${record.number} исчезнет из журнала, графика и истории клиента.`,
                  'void-payment': overlay.payment && `Платёж ${formatAmount(overlay.payment.amount)} будет исключён из оплаченной суммы в сервисе.`,
                }[overlay.kind]}</p>
                {overlay.kind === 'delete-order' && formChanged &&
                  <p className="crm-order-note">Несохранённые изменения будут потеряны.</p>}
                {feedback?.message && !feedback.done && <p className="crm-order-error" role="alert">{feedback.message}</p>}
                <div className="crm-order-layer-actions">
                  <button type="submit" className={overlay.kind === 'edit' ? 'btn solid' : 'btn ghost crm-order-danger'}
                    disabled={busy || feedback?.code === 'ORDER_VERSION_CHANGED'}>{{
                      edit: 'Открыть редактирование', 'delete-order': 'Удалить наряд', 'void-payment': 'Отменить платёж',
                    }[overlay.kind]}</button>
                  {feedback?.code === 'ORDER_VERSION_CHANGED' && <button type="button" className="btn ghost" disabled={busy} onClick={() => {
                    setOverlay(null)
                    void reloadChangedOrder()
                  }}>Обновить наряд</button>}
                  <button type="button" className="btn ghost" data-dialog-initial-focus disabled={busy}
                    onClick={() => { setOverlay(null); setFeedback(null) }}>Назад</button>
                </div>
              </form>
            )}
            {(overlay.kind === 'deliver' || overlay.kind === 'payment') && (
              <form onSubmit={overlay.kind === 'payment' ? takePayment : completeDelivery}>
                {!terminalCard && !hasTerminalPayment && !terminalCheckout?.awaitingReply &&
                  <FiscalModeNotice capabilities={paymentCapabilities} inherited={usesAdvanceSettlement} />}
                <TerminalCheckoutNotice checkout={terminalCheckout} active={terminalCard} />
                <SbpCheckoutNotice checkout={sbpCheckout} />
                {fixedPayment && formChanged && <p className="crm-order-note">
                  {dynamicSbpSelected ? 'Сохраните изменения перед созданием ссылки на оплату.' : 'Сохраните изменения перед оплатой на терминале.'}
                </p>}
                <div className="crm-order-payment-summary">
                  <div><span>Оплачено</span><strong>{formatAmount(record.paid)}</strong></div>
                  <div><span>К оплате</span><strong>{formatAmount(paymentBalance)}</strong></div>
                  {usesAdvanceSettlement && <div><span>Принято предоплатой</span><strong>{formatAmount(settlement.prepaidKopecks / 100)}</strong></div>}
                </div>
                {canManagePayments && paymentBalance > 0 && (
                  <div className="crm-order-payment">
                    <Field label="Способ оплаты">
                      <CrmSelect data-order-field="paymentMethod" value={selectedPaymentMethod}
                        required={usesAdvanceSettlement || Number(paymentAmount.replace(',', '.')) > 0}
                        onChange={(event) => {
                          const method = event.target.value
                          setPaymentMethod(method)
                          if (method === 'cash' && paymentFault.startsWith('bank-')) setPaymentFault('')
                        }} disabled={busy || paymentPending}>
                        {invoiceOnly ? <option value={serviceInvoiceMethod}>{SERVICE_METHOD[serviceInvoiceMethod]}</option> : <>
                          <option value="">Выберите способ</option>
                          {Object.entries(METHOD).filter(([value]) => checkoutMethodEnabled(value, demoPayment, canSelectSbp, canUseTerminal))
                            .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </>}
                      </CrmSelect>
                    </Field>
                    <Field label="Сумма оплаты, ₽">
                        <input data-order-field="paymentAmount" type="text" inputMode="decimal" value={usesAdvanceSettlement || fixedPayment ? paymentBalance : paymentAmount}
                          onChange={(event) => setPaymentAmount(event.target.value)} readOnly={usesAdvanceSettlement || fixedPayment}
                          disabled={busy || paymentPending} />
                    </Field>
                    {demoPayment && !invoiceOnly && <DemoPaymentFaultSelect value={paymentFault} onChange={setPaymentFault}
                      method={selectedPaymentMethod} disabled={busy} fiscal={fiscalFault} />}
                  </div>
                )}
                {usesAdvanceSettlement && paymentBalance === 0 && <DemoPaymentFaultSelect value={paymentFault}
                  onChange={setPaymentFault} method={null} disabled={busy} />}
                {!dynamicSbpConfigured && canManagePayments && paymentBalance > 0 && selectedPaymentMethod === 'sbp' && Number.isSafeInteger(staticSbpVersion) &&
                  <ServiceStaticSbpQr key={staticSbpVersion} version={staticSbpVersion} checkout />}
                {overlay.kind === 'deliver' && !usesAdvanceSettlement && !fixedPayment && !!balanceAtDelivery &&
                  <p className="crm-order-note crm-order-debt">Долг после выдачи · {formatAmount(balanceAtDelivery)}</p>}
                <div className="crm-order-layer-actions">
                  <button type="submit" className="btn solid" disabled={busy || paymentPending || (fixedPayment && formChanged) ||
                    (overlay.kind === 'deliver' && settlement === undefined) || (terminalCard && !terminalCheckout.canStart) ||
                    (dynamicSbpSelected && !sbpCheckout.loaded)}>
                    {terminalCard ? 'Оплатить' : dynamicSbpSelected ? 'Создать ссылку' : overlay.kind === 'payment' ? 'Записать оплату'
                      : !usesAdvanceSettlement && balanceAtDelivery ? 'Выдать с долгом' : 'Отметить выдачу'}
                  </button>
                  <button type="button" className="btn ghost" disabled={busy} onClick={() => setOverlay(null)}>Вернуться к наряду</button>
                </div>
              </form>
            )}
            {!showOrderConfirmation && feedback && !feedback.done && <CrmErrorNotice message={feedback.message} onDismiss={dismissError} />}
          </OrderLayer>
        )}
      </div>
    </dialog>
  )
}
