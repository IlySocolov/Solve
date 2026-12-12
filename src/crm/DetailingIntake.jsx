import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import CrmSelect from '../components/CrmSelect.jsx'
import DateField from '../components/DateField.jsx'
import Icon from '../components/Icon.jsx'
import { useConfirmAction } from '../components/confirmAction.js'
import DetailingInspectionPanel from '../components/detailing/DetailingInspectionPanel.jsx'
import { detailingClientIssue, detailingIntakeIssue, readDetailingDefects, readDetailingPerformers, withoutDetailingPhoto } from '../../shared/detailing-intake.mjs'
import { normalizeOrderDraft } from '../../shared/order-draft.mjs'
import { detailingReadyTime, detailingWorkDuration, minuteMs, serviceBookingStart, serviceBookingTimeAllowed } from '../../shared/service-booking.mjs'
import { primaryServiceCompanyId } from '../../shared/service-document-profile.mjs'
import { serviceDiscountKopecks, serviceLineKopecks } from '../../shared/service-order-money.mjs'
import { serviceStartAssignmentIssue } from '../../shared/service-start-assignments.mjs'
import OrderActions from './OrderActions.jsx'
import OrderStatus from './OrderStatus.jsx'
import DetailingOrderActions from './DetailingOrderActions.jsx'
import DetailingOrderSections, { DetailingOrderTabs } from './DetailingOrderSections.jsx'
import { ApprovalLink } from './OrderOperations.jsx'
import { OrderLayer } from './OrderDialog.jsx'
import { DetailingClient, DetailingTeam, DetailingWork } from './DetailingIntakeFields.jsx'
import DetailingIntakePhotos from './DetailingIntakePhotos.jsx'
import DetailingIntakeSteps from './DetailingIntakeSteps.jsx'
import { api, money, shortDate } from './data.js'
import { intakeId } from './detailingIntakeId.js'
import { compactDetailingViewport } from './detailingViewport.js'
import { phoneKey } from './orderClientIndex.js'
import { formatStoredPhone } from './phone-format.js'
import { SbpCheckoutNotice } from './SbpCheckout.jsx'
import { TerminalCheckoutNotice } from './TerminalCheckout.jsx'
import { useDemoOrderSettlement } from './useDemoPaymentFlow.js'
import useDetailingPhotoDraft from './useDetailingPhotoDraft.js'
import './order.css'
import './detailing.css'

const stages = [
  { title: 'Клиент и авто', icon: 'user', heading: 'Клиент и автомобиль' },
  { title: 'Дефекты', icon: 'target', heading: 'Осмотр автомобиля' },
  { id: 'photos', title: 'Фото приёмки', icon: 'video', heading: 'Общий вид автомобиля' },
  { title: 'Услуги и материалы', icon: 'layers', heading: 'Услуги и материалы' },
  { title: 'Итог', icon: 'file', heading: 'Итог приёмки' },
]

const intakeFields = {
  plate: [0, 'detail-plate'], vehicle: [0, 'detail-vehicle'], clientName: [0, 'detail-client'], phone: [0, 'detail-phone'],
  detailDefects: [1], intakePhotos: [2], items: [3], stock: [3], approval: [3], discount: [3], detailPerformers: [4],
}

const noVisibleDefects = 'Видимых дефектов нет.'

function subscribeToIntakeViewport(listener) {
  const media = window.matchMedia(compactDetailingViewport)
  media.addEventListener('change', listener)
  return () => media.removeEventListener('change', listener)
}

function compactIntakeViewport() {
  return window.matchMedia(compactDetailingViewport).matches
}

const toLocal = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})

function localTime(value) {
  return value && Number.isFinite(Date.parse(value)) ? toLocal.format(new Date(value)).replace(' ', 'T') : ''
}

function crmTime(value, previous) {
  if (!value) return null
  if (localTime(previous) === value) return previous
  return new Date(value + ':00+03:00').toISOString()
}

function workDurationLabel(minutes) {
  if (!minutes) return '—'
  const rounded = Math.ceil(minutes)
  const hours = Math.floor(rounded / 60)
  const rest = rounded % 60
  return [hours && `${hours} ч`, rest && `${rest} мин`].filter(Boolean).join(' ')
}

function makeForm(order, preset) {
  const source = order ?? preset ?? {}
  return {
    plate: source.plate ?? '', vehicle: source.vehicle ?? '', clientName: source.clientName ?? '', phone: formatStoredPhone(source.phone),
    vin: source.vin ?? '', mileage: String(source.mileage ?? ''), productionYear: source.productionYear ?? null,
    ownerId: source.ownerId ?? null, organizationId: source.organizationId ?? null, clientNote: source.clientNote ?? '',
    inspection: source.inspection ?? '', notes: source.notes ?? '', intakeEquipment: source.intakeEquipment ?? '',
    bayId: source.bayId ?? '', scheduledAt: localTime(source.scheduledAt), promisedAt: localTime(source.promisedAt),
    detailDefects: source.detailDefects ?? [],
    detailPerformers: source.detailPerformers ?? (source.employeeId ? [{ employeeId: source.employeeId, percent: 0 }] : []),
    items: (source.items ?? []).map((item) => ({ ...item, kind: item.kind ?? 'service' })),
  }
}

function cents(items) {
  return items.reduce((total, item) => !item.approval || item.approval === 'approved'
    ? total + serviceLineKopecks(item.price, item.quantity) : total, 0)
}

function linesError(form) {
  if (form.items.some(({ quantity, price }) => quantity === '' || price === '' ||
    !Number.isFinite(Number(quantity)) || !Number.isFinite(Number(price)) || Number(quantity) <= 0 || Number(quantity) > 10_000 || Number(price) < 0)) {
    return 'Проверьте количество и цену услуг и материалов.'
  }
  return ''
}

function serializedItems(items, canViewFinancials, canViewPayroll) {
  return items.map((item) => {
    const fields = { ...item, quantity: Number(item.quantity), price: Number(item.price) }
    delete fields.stockUnit
    if (!canViewFinancials) delete fields.costPrice
    if (!canViewPayroll) delete fields.pieceworkAccrued
    return fields
  })
}

function serializedPerformers(performers, canViewPayroll) {
  if (!canViewPayroll) return performers.map(({ employeeId }) => ({ employeeId, percent: 0 }))
  return performers.map(({ percent, rateOverrides, ...member }) => ({
    ...member, percent: Number(percent),
    ...(rateOverrides && { rateOverrides: Object.fromEntries(Object.entries(rateOverrides).map(([id, rate]) => [id, Number(rate)])) }),
  }))
}

function sameIntakeField(left, right) {
  return left === right || (Array.isArray(left) && Array.isArray(right) && JSON.stringify(left) === JSON.stringify(right))
}

function retainIntakeEdits(snapshot, baseline, form) {
  const updated = Object.entries(form).filter(([field, value]) =>
    !sameIntakeField(value, baseline[field]) && !sameIntakeField(value, snapshot[field]))
  return updated.length ? { ...snapshot, ...Object.fromEntries(updated) } : snapshot
}

function sameSavedPerformers(saved, requested, canViewFinancials) {
  const actual = readDetailingPerformers(saved ?? [])
  const expected = readDetailingPerformers(requested)
  return actual && expected && actual.length === expected.length &&
    expected.every(({ employeeId, percent, payMode, rateOverrides }, index) => {
      const member = actual[index]
      return member.employeeId === employeeId && (!canViewFinancials || (member.percent === percent && member.payMode === payMode &&
        (rateOverrides === undefined || JSON.stringify(member.rateOverrides ?? {}) === JSON.stringify(rateOverrides))))
    })
}

function unconfirmedIntakeField(saved, fields, canViewFinancials) {
  if (fields.detailDefects && JSON.stringify(readDetailingDefects(saved.detailDefects ?? [])) !==
      JSON.stringify(readDetailingDefects(fields.detailDefects))) return 'detailDefects'
  if (fields.detailPerformers && !sameSavedPerformers(saved.detailPerformers, fields.detailPerformers, canViewFinancials)) {
    return 'detailPerformers'
  }
  return null
}

function Summary({ form, order, labor, materials, total, workDuration, showIdentity, onDocuments }) {
  return <section className="crm-panel detail-summary" aria-label="Сводка по приёмке">
    <header className="crm-panel-heading"><div>
      <h2>{showIdentity ? 'Сводка приёмки' : 'Итог приёмки'}</h2>
      {showIdentity && form.vehicle && <p>{form.vehicle}</p>}
    </div></header>
    {showIdentity && form.plate && <span className="detail-plate">{form.plate}</span>}
    {showIdentity && form.clientName && <p className="detail-summary-client">{form.clientName}{form.phone && <small>{form.phone}</small>}</p>}
    <dl>
      <div><dt>Отметки осмотра</dt><dd>{form.detailDefects.length}</dd></div>
      <div><dt>Работы</dt><dd>{money(labor)}</dd></div>
      <div><dt>Материалы</dt><dd>{money(materials)}</dd></div>
      {order?.discount > 0 && <div><dt>Скидка</dt><dd>−{money(Math.max(0, labor + materials - total))}</dd></div>}
    </dl>
    <div className="detail-summary-total">
      <div><span>Плановое время</span><strong>{workDurationLabel(workDuration.minutes)}</strong>
        {workDuration.missing > 0 && <small>Без времени: {workDuration.missing}</small>}
      </div>
      <div><span>Сумма заказа</span><strong>{money(total)}</strong></div>
    </div>
    {order && <div className="detail-summary-actions">
      <button type="button" className="btn ghost" onClick={onDocuments}><Icon name="print" size={17} />Наряд и акты</button>
    </div>}
  </section>
}

export default function DetailingIntake({ state, order, preset, draft, initialStep = 0, initialTab = 'order', initialDocumentType,
  canViewFinancials, canViewPayroll = canViewFinancials, canUseStock = true, canManagePayments, canVoidPayments, offline, offlineService,
  readOnly: accessReadOnly = false, onSave, onSaved, onBack, onDeleteOrder,
  onOperationalUpdate, onPayment, onConfigureProfile, onNotice, terminalCheckout, sbpCheckout, sbpEnabled, staticSbpVersion, demoPayment,
  paymentCapabilities, onCallPhone, getOutgoingCall, workspaceRevision, canHandoffInspection, canCoordinateServiceShift = true,
  recoveryScope, recoveryUserId, recoveryDraft, onRecoveryDraftChange }) {
  const confirm = useConfirmAction()
  const settlement = useDemoOrderSettlement(order, demoPayment)
  const compact = useSyncExternalStore(subscribeToIntakeViewport, compactIntakeViewport, () => false)
  const recovered = recoveryDraft?.orderId === (order?.id ?? null) ? recoveryDraft : undefined
  const staleDraft = Boolean(draft?.recordVersion && order && draft.recordVersion !== order.updatedAt)
  const restoredDraft = staleDraft ? null : draft
  const [form, setForm] = useState(() => recovered?.form ?? (restoredDraft?.form ? makeForm(null, restoredDraft.form) : makeForm(order, preset)))
  const [baseline, setBaseline] = useState(() => recovered?.baseline ?? (order && restoredDraft?.form ? makeForm(order) : form))
  const [version, setVersion] = useState(recovered?.recordVersion ?? restoredDraft?.recordVersion ?? order?.updatedAt)
  const [now, setNow] = useState(() => Date.now())
  const [step, setStep] = useState(recovered?.step ?? initialStep)
  const [tab, setTab] = useState(recovered?.tab ?? initialTab)
  const [draftId, setDraftId] = useState(recovered?.draftId ?? restoredDraft?.id ?? null)
  const [recoveryId] = useState(() => recovered?.recoveryId ?? restoredDraft?.id ?? intakeId())
  const [photoCheckpoint, setPhotoCheckpoint] = useState(Boolean(recovered?.photoCheckpoint))
  const [exitOpen, setExitOpen] = useState(false)
  const [defectPhotoBusy, setDefectPhotoBusy] = useState(false)
  const [generalPhotoBusy, setGeneralPhotoBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [operationBusy, setOperationBusy] = useState(false)
  const [sectionBusy, setSectionBusy] = useState(false)
  const [approvalBusy, setApprovalBusy] = useState(false)
  const [handoffBusy, setHandoffBusy] = useState(false)
  const [handoffStatus, setHandoffStatus] = useState(null)
  const [problem, setProblem] = useState(staleDraft ? 'Наряд уже обновлён. Черновик прежней версии сохранён отдельной записью.' : '')
  const draftRequest = useRef(null)
  const sheet = useRef(null)
  const heading = useRef(null)
  const savePending = useRef(false)
  const checkpointAvailable = useRef(Boolean(recovered))
  const paymentPending = terminalCheckout?.awaitingReply || sbpCheckout?.reserved
  const checkout = { terminalCheckout, sbpCheckout, sbpEnabled, staticSbpVersion, demoPayment, paymentCapabilities, settlement }
  const terminal = ['delivered', 'closed', 'cancelled'].includes(order?.status)
  const localDrafts = offlineService?.enabled === true
  const pendingPhotoDraft = !order && draftId && offlineService?.entries?.find((entry) => entry.kind === 'draft' && entry.entityId === draftId)
  const photoOffline = offline || Boolean(pendingPhotoDraft)
  const readOnly = terminal || accessReadOnly || (offline && !localDrafts) || paymentPending
  const booking = order?.status === 'scheduled' || (!order && (recovered?.status ?? draft?.form.status ?? preset?.initialStatus) === 'scheduled')
  const appointmentTimingLocked = !canCoordinateServiceShift && order?.status === 'scheduled'
  const pendingIntake = Boolean(order?.detailIntakePending)
  const canSavePartial = !booking && (!order || (order.status === 'queued' && !order.detailIntakeCompletedAt))
  const changed = Object.keys(form).some((field) => !sameIntakeField(form[field], baseline[field])) || Boolean(draftId && !draft)
  const canDeleteOrder = order && !accessReadOnly && typeof onDeleteOrder === 'function'
  const canDeleteDraft = !order && draftId && !readOnly
  const deleteHint = offline ? 'Для удаления подключитесь к интернету.'
    : order?.refunds?.length ? 'В наряде оформлены возвраты.'
    : order?.payments?.length || order?.paid > 0 ? 'Сначала отмените ошибочно принятые платежи.' : ''
  const checkpoint = useCallback((hasLocalPhotos) => {
    if (accessReadOnly || terminal || !onRecoveryDraftChange) return
    checkpointAvailable.current = onRecoveryDraftChange({
      recoveryId, draftId, orderId: order?.id ?? null, recordVersion: version,
      form, baseline, step, tab, status: booking ? 'scheduled' : 'queued', photoCheckpoint: hasLocalPhotos,
    })
  }, [accessReadOnly, baseline, booking, draftId, form, onRecoveryDraftChange, order?.id, recoveryId, step, tab, terminal, version])
  const savePhotoCheckpoint = useCallback(() => {
    checkpoint(true)
    setPhotoCheckpoint(true)
  }, [checkpoint])
  const linkDraftPhoto = useCallback((defectId, photoId) => {
    setForm((previous) => {
      const defect = previous.detailDefects.find(({ id }) => id === defectId)
      if (!defect || defect.photoIds?.includes(photoId)) return previous
      return { ...previous, detailDefects: previous.detailDefects.map((entry) =>
        entry === defect ? { ...entry, photoIds: [...(entry.photoIds ?? []), photoId] } : entry) }
    })
  }, [])
  const photoDraft = useDetailingPhotoDraft({ recoveryScope, recoveryId, recoveryUserId, orderId: order?.id, offline,
    onEnsureDraft: ensureDraft, onCheckpoint: savePhotoCheckpoint, onDefectPhotoSaved: linkDraftPhoto })
  const busy = saving || defectPhotoBusy || generalPhotoBusy || sectionBusy || operationBusy || approvalBusy || photoDraft?.busy
  const pendingDraftPhotos = Boolean(photoDraft?.pendingCount || (photoDraft && photoCheckpoint && !photoDraft.ready))
  const handoffOrderId = order?.id
  const inspectionOnDevice = handoffOrderId && handoffStatus?.orderId === handoffOrderId
  const handoffMessage = inspectionOnDevice ? 'Осмотр передан на устройство'
    : handoffOrderId && handoffStatus?.lastCompleted?.orderId === handoffOrderId ? 'Осмотр получен' : ''
  const serviceItems = form.items.filter(({ kind }) => kind === 'service')
  const workAmount = cents(serviceItems)
  const materialAmount = cents(form.items.filter(({ kind }) => kind !== 'service'))
  const subtotal = workAmount + materialAmount
  const discount = order?.discountMode === 'percent' ? serviceDiscountKopecks(subtotal, order.discountValue) : Math.round((order?.discount ?? 0) * 100)
  const total = Math.max(0, subtotal - discount) / 100
  const workDuration = detailingWorkDuration(form.items)
  const orderStart = order ? serviceBookingStart(order) : NaN
  const intakeStart = order ? Date.parse(order.receivedAt ?? order.createdAt) : NaN
  const readinessStart = booking ? crmTime(form.scheduledAt, order?.scheduledAt) :
    Number.isFinite(orderStart) ? orderStart : Number.isFinite(intakeStart) ? intakeStart : now
  const suggestedReadiness = terminal || appointmentTimingLocked || order?.status === 'ready' ? null
    : detailingReadyTime(readinessStart, form.items, state.enterpriseProfile)
  const current = stages[step]
  const dialPhone = form.phone || order?.phone || ''
  const canCall = onCallPhone && order && (['in_progress', 'waiting', 'ready'].includes(order.status) ||
    (order.status === 'delivered' && order.startedAt)) && phoneKey(dialPhone)
  const outgoingCall = canCall && getOutgoingCall?.(dialPhone)

  if (order?.updatedAt && order.updatedAt > (version ?? '') && !busy) {
    const snapshot = makeForm(order)
    const conflicting = Object.keys(form).some((field) => !sameIntakeField(form[field], baseline[field]) &&
      !sameIntakeField(snapshot[field], baseline[field]) && !sameIntakeField(form[field], snapshot[field]))
    setForm(retainIntakeEdits(snapshot, baseline, form))
    setBaseline(snapshot)
    setVersion(order.updatedAt)
    if (conflicting) setProblem('Наряд изменился на другом устройстве. Ваши правки остались в форме. Проверьте их перед сохранением.')
  }

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), minuteMs)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!handoffOrderId || !canHandoffInspection || offline || handoffBusy) return
    const request = new AbortController()
    api('/inspection-device/handoff', { signal: request.signal, cache: 'no-store' }).then((status) => {
      if (!request.signal.aborted) setHandoffStatus(status)
    }).catch(() => {})
    return () => request.abort()
  }, [handoffOrderId, canHandoffInspection, offline, handoffBusy, workspaceRevision])

  useLayoutEffect(() => {
    if (changed || photoCheckpoint) checkpoint(photoCheckpoint)
  }, [changed, checkpoint, photoCheckpoint])

  useEffect(() => {
    if (!changed) return
    function preventLoss(event) {
      if (checkpointAvailable.current) return
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', preventLoss)
    return () => window.removeEventListener('beforeunload', preventLoss)
  }, [changed])

  function update(field, value) {
    setForm((previous) => ({
      ...previous, [field]: value, ...(field === 'clientName' ? { ownerId: null, organizationId: null } : {}),
    }))
    setProblem('')
  }

  const inspectionLines = form.inspection.split('\n')
  const confirmedNoDefects = inspectionLines.includes(noVisibleDefects)

  function changeDefects(defects) {
    setForm((previous) => ({ ...previous, detailDefects: defects,
      inspection: defects.length ? previous.inspection.split('\n').filter((line) => line !== noVisibleDefects).join('\n') : previous.inspection,
    }))
    setProblem('')
  }

  function confirmNoDefects() {
    const inspection = confirmedNoDefects ? inspectionLines.filter((line) => line !== noVisibleDefects).join('\n')
      : [form.inspection.trim(), noVisibleDefects].filter(Boolean).join('\n')
    update('inspection', inspection)
  }

  function selectClient(client) {
    setForm((previous) => ({
      ...previous, plate: client.plate || previous.plate, vehicle: client.vehicle || previous.vehicle, clientName: client.name ?? '',
      phone: formatStoredPhone(client.phone) || previous.phone, ownerId: client.ownerId ?? null, organizationId: client.organizationId ?? null,
      vin: client.vin ?? '', mileage: String(client.mileage ?? ''), productionYear: client.productionYear ?? null,
    }))
    setProblem('')
  }

  function selectClientOwner(client) {
    setForm((previous) => ({
      ...previous, clientName: client.name ?? '', phone: formatStoredPhone(client.phone) || previous.phone,
      ownerId: client.ownerId ?? null, organizationId: null,
    }))
    setProblem('')
  }

  function moveTo(target) {
    setStep(target)
    requestAnimationFrame(() => {
      const element = compact ? heading.current : sheet.current?.querySelector(`[data-intake-section="${target}"] h2`)
      element?.focus({ preventScroll: true })
      element?.scrollIntoView({ block: 'nearest' })
    })
  }

  function showProblem(message, location, field) {
    setProblem(message)
    moveTo(location)
    if (field) requestAnimationFrame(() => {
      const input = ['detail-client', 'detail-vehicle'].includes(field)
        ? document.querySelector(field === 'detail-client' ? '.detail-intake .crm-order-client-lookup input' : '.detail-intake input[name="detail-vehicle"]')
        : field === 'detail-booking' ? document.querySelector('#detail-booking button') : document.getElementById(field)
      input?.focus()
    })
  }

  function showIntakeIssue({ message, field }) {
    const [location, input] = intakeFields[field] ?? [4]
    return showProblem(message, location, input)
  }

  function go(target) {
    if (busy || target < 0 || target >= stages.length) return
    setProblem('')
    moveTo(target)
  }

  function ensureDraft() {
    if (draftId) return Promise.resolve(draftId)
    if (!draftRequest.current) {
      const id = recoveryId
      draftRequest.current = api('/order-drafts', {
        method: 'POST', body: { id, savedAt: new Date().toISOString(), ...(recoveryUserId && { offlineUserId: recoveryUserId }),
          form: { plate: form.plate, vehicle: form.vehicle, clientName: form.clientName, phone: form.phone } },
      }).then(() => { setDraftId(id); return id }).catch((reason) => { draftRequest.current = null; throw reason })
    }
    return draftRequest.current
  }

  function leave() {
    if (busy) return
    if (changed || pendingDraftPhotos) setExitOpen(true)
    else {
      onRecoveryDraftChange?.(null)
      onBack()
    }
  }

  function removeDraft(id) {
    return localDrafts ? offlineService.deleteDraft(id) : api(`/order-drafts/${encodeURIComponent(id)}`, { method: 'DELETE' })
  }

  async function discardAndLeave() {
    if (busy) return
    setOperationBusy(true)
    try {
      if (draftId) await removeDraft(draftId)
      await photoDraft?.clear()
      onRecoveryDraftChange?.(null)
      onBack()
    } catch (reason) {
      setProblem(reason.message)
      setExitOpen(false)
    } finally { setOperationBusy(false) }
  }

  async function deleteSavedDraft() {
    if (!canDeleteDraft || busy || handoffBusy) return
    if (await confirm({ title: 'Удалить черновик?', message: 'Заполненные данные и вложения черновика будут удалены.',
      confirmLabel: 'Удалить черновик', danger: true })) await discardAndLeave()
  }

  async function deleteCurrentOrder() {
    if (!canDeleteOrder || busy || handoffBusy || paymentPending || deleteHint || !version) return
    const confirmed = await confirm({ title: 'Удалить заказ-наряд?',
      message: `Наряд № ${order.number} исчезнет из журнала, графика и истории клиента.${changed ? ' Несохранённые изменения будут потеряны.' : ''}`,
      confirmLabel: 'Удалить наряд', danger: true })
    if (!confirmed) return
    setOperationBusy(true)
    setProblem('')
    try {
      await onDeleteOrder(order.id, version)
      onRecoveryDraftChange?.(null)
      onBack()
      void photoDraft?.clear().catch(() => {})
    } catch (reason) {
      setProblem(reason.message || 'Не удалось удалить наряд.')
    } finally { setOperationBusy(false) }
  }

  async function saveAndLeave() {
    if (busy || readOnly) return
    setExitOpen(false)
    if (pendingDraftPhotos) return saveDraftAndLeave()
    if (!offline && canSavePartial && !detailingClientIssue(form)) return savePartialAndLeave()
    if (order && !offline && !canSavePartial) {
      if (await submit(order.status)) onBack()
      return
    }
    return saveDraftAndLeave()
  }

  async function savePartialAndLeave() {
    if (!canSavePartial) return
    if (await submit('queued', {}, { partial: true })) onBack()
  }

  async function saveDraftAndLeave() {
    if (busy || readOnly || savePending.current) return
    setExitOpen(false)
    setOperationBusy(true)
    setProblem('')
    try {
      const id = draftId ?? recoveryId
      const { detailPerformers, ...draftFields } = form
      const draftForm = normalizeOrderDraft({ ...draftFields, status: booking ? 'scheduled' : 'queued', detailPayBasis: 'team_services',
        scheduledAt: crmTime(form.scheduledAt) ?? '', promisedAt: crmTime(form.promisedAt) ?? '',
      })
      const savedDraft = { id, savedAt: new Date().toISOString(), orderId: order?.id ?? null, recordVersion: version,
        form: { ...draftForm, detailPerformers: serializedPerformers(detailPerformers) },
      }
      const saved = localDrafts && offlineService.saveDraft
        ? await offlineService.saveDraft(savedDraft)
        : await api('/order-drafts', { method: 'POST', body: savedDraft })
      if (!pendingDraftPhotos) onRecoveryDraftChange?.(null)
      onNotice?.(saved?.offlinePending ? 'Черновик сохранён на устройстве' : 'Черновик сохранён', form.vehicle)
      onBack()
    } catch (reason) {
      setProblem(reason.message || 'Не удалось сохранить черновик.')
    } finally { setOperationBusy(false) }
  }

  async function submit(status, operationalFields = {}, { partial = false, inspectionHandoff = false } = {}) {
    if (readOnly || offline || busy || savePending.current) return
    if (pendingDraftPhotos) {
      return showProblem('Загрузите сохранённые фотографии перед завершением приёмки.', 2)
    }
    const scheduled = status === 'scheduled'
    const inspectionOnly = inspectionHandoff && partial && !order
    const basicIssue = inspectionOnly ? null : partial ? detailingClientIssue(form)
      : detailingIntakeIssue(form, { clientOnly: true, requirePlate: !scheduled })
    if (basicIssue) return showIntakeIssue(basicIssue)
    if (scheduled && !form.scheduledAt) return showProblem('Укажите дату и время записи.', 4, 'detail-booking')
    savePending.current = true
    setSaving(true)
    setProblem('')
    try {
      if (pendingPhotoDraft) {
        if (pendingPhotoDraft.error) return showProblem(pendingPhotoDraft.error, 2)
        if (!await offlineService.sync()) return showProblem('Дождитесь синхронизации черновика и повторите.', 2)
      }
      if (!scheduled && !partial) {
        const path = order ? `/orders/${encodeURIComponent(order.id)}/photos`
          : draftId ? `/order-drafts/${encodeURIComponent(draftId)}/photos` : null
        let photos
        try {
          photos = path ? await api(path) : []
        } catch (reason) {
          return showProblem(reason.message || 'Не удалось проверить фотографии приёмки.', 2)
        }
        const issue = detailingIntakeIssue(form, { photos })
        if (issue) return showIntakeIssue(issue)
      }
      const itemError = linesError(form)
      if (itemError) return showProblem(itemError, 3)
      const rates = canViewPayroll
        ? form.detailPerformers.flatMap(({ percent, rateOverrides }) => [percent, ...Object.values(rateOverrides ?? {})]) : []
      if (rates.some((rate) => rate === '' || !Number.isFinite(Number(rate)) || Number(rate) < 0 || Number(rate) > 100)) {
        return showProblem('Укажите процент каждого исполнителя от 0 до 100%.', 4)
      }
      const fields = {
        plate: form.plate.trim(), vehicle: form.vehicle.trim(), clientName: form.clientName.trim(), phone: form.phone.trim(), vin: form.vin.trim(),
        mileage: form.mileage ? Number(form.mileage) : null, productionYear: form.productionYear, ownerId: form.ownerId,
        organizationId: form.organizationId, clientNote: form.clientNote, inspection: form.inspection, notes: form.notes,
        intakeEquipment: form.intakeEquipment, bayId: form.bayId || null, status,
        ...(canViewPayroll && { detailPayBasis: 'team_services' }),
        ...(!appointmentTimingLocked && {
          scheduledAt: crmTime(form.scheduledAt, order?.scheduledAt), promisedAt: crmTime(form.promisedAt, order?.promisedAt),
        }),
        ...(partial ? { partialDetailingIntake: true } : (!scheduled && { completeDetailingIntake: true })),
        ...(inspectionOnly && { inspectionHandoff: true }),
        ...(!order ? { issuerCompanyId: primaryServiceCompanyId } : { expectedUpdatedAt: version }),
        ...(!order || form.items !== baseline.items ? { items: serializedItems(form.items, canViewFinancials, canViewPayroll) } : {}),
        ...(!order || form.detailDefects !== baseline.detailDefects ? { detailDefects: form.detailDefects } : {}),
        ...(!order || form.detailPerformers !== baseline.detailPerformers
          ? { detailPerformers: serializedPerformers(form.detailPerformers, canViewPayroll) } : {}),
        ...operationalFields,
      }
      const sourceDraftId = order || (partial && !draftId) ? undefined : await ensureDraft()
      const saved = await onSave(fields, order?.id, { sourceDraftId, quiet: true })
      const field = unconfirmedIntakeField(saved, fields, canViewPayroll)
      applySavedIntake(saved, field ? baseline : form)
      if (!partial) onSaved(saved)
      if (field) {
        const label = field === 'detailDefects' ? 'отметок осмотра' : 'исполнителей'
        return showIntakeIssue({ field, message: `Не удалось подтвердить сохранение ${label}. Изменения остались в форме.` })
      }
      setDraftId(null)
      setPhotoCheckpoint(false)
      onRecoveryDraftChange?.(null)
      await photoDraft?.clear().catch(() => {})
      onNotice?.(order ? 'Заказ сохранён' : 'Заказ создан', saved.number)
      if (order && draftId) await removeDraft(draftId).catch(() => {
        onNotice?.('Наряд сохранён. Не удалось удалить прежний черновик.', saved.number)
      })
      return saved
    } catch (reason) {
      if (reason?.code === 'ORDER_VERSION_CHANGED' && order) {
        const latest = await api(`/orders/${encodeURIComponent(order.id)}/current`).catch(() => null)
        if (latest) {
          applySavedIntake(latest, baseline)
          onOperationalUpdate?.(latest)
          return showIntakeIssue({ message: 'Наряд обновился. Изменения остались в форме. Проверьте их и сохраните ещё раз.' })
        }
      }
      const field = reason?.details?.field ?? reason?.action?.field
      showIntakeIssue({ field, message: reason.message || 'Не удалось сохранить приёмку.' })
    } finally {
      setSaving(false)
      savePending.current = false
    }
  }

  function applySavedIntake(saved, comparedForm) {
    const snapshot = makeForm(saved)
    setForm((currentForm) => retainIntakeEdits(snapshot, comparedForm, currentForm))
    setBaseline(snapshot)
    setVersion(saved.updatedAt)
  }

  async function sendInspection() {
    if (busy || handoffBusy || offline || readOnly) return
    setHandoffBusy(true)
    setProblem('')
    try {
      if (!order) {
        const { configured } = await api('/inspection-device/handoff')
        if (!configured) return showProblem('Сначала заполните «Вспомогательный аккаунт» в настройках филиала.', 1)
      }
      const saveAsBooking = booking && form.scheduledAt && !detailingIntakeIssue(form, { clientOnly: true, requirePlate: false })
      const saved = order ?? await submit(saveAsBooking ? 'scheduled' : 'queued', {}, {
        partial: !saveAsBooking, inspectionHandoff: true,
      })
      if (!saved) return
      if (!order && !saveAsBooking) onSaved(saved)
      const sent = await api('/inspection-device/handoff', { method: 'POST', body: { orderId: saved.id } })
      setHandoffStatus((status) => ({ ...status, ...sent }))
    } catch (reason) {
      showProblem(reason.message || 'Не удалось передать осмотр на устройство.', 1)
    } finally {
      setHandoffBusy(false)
    }
  }

  function applyOperationalUpdate(saved) {
    const snapshot = makeForm(saved)
    setForm(snapshot)
    setBaseline(snapshot)
    setVersion(saved.updatedAt)
    onOperationalUpdate?.(saved)
  }

  function photoDeleted({ photoId, order: saved }) {
    function withoutPhoto(formValue) {
      const defects = withoutDetailingPhoto(formValue.detailDefects, photoId)
      return defects === formValue.detailDefects ? formValue : { ...formValue, detailDefects: defects }
    }
    const cleanBaseline = withoutPhoto(baseline)
    setBaseline(cleanBaseline)
    setForm((previous) => previous === baseline ? cleanBaseline : withoutPhoto(previous))
    if (saved) {
      setVersion(saved.updatedAt)
      onOperationalUpdate?.(saved)
    }
  }

  async function transition({ status = order?.status, ...fields }) {
    if (!order || readOnly || offline || busy) return false
    if (!canCoordinateServiceShift && status === 'in_progress' && order.status !== 'in_progress' &&
        serviceStartAssignmentIssue(order, state)) {
      showProblem('Перед началом работ администратор должен назначить действующий пост и исполнителя.', 4)
      return false
    }
    if (status !== 'cancelled' && status !== order.status) return (await submit(status, fields)) ?? false
    if (changed) {
      setProblem('Сохраните изменения приёмки.')
      return false
    }
    try {
      setOperationBusy(true)
      const saved = await onSave({ ...fields, status, expectedUpdatedAt: version }, order.id)
      applyOperationalUpdate(saved)
      return saved
    } catch (reason) {
      setProblem(reason.message)
      return false
    } finally { setOperationBusy(false) }
  }

  async function completeDemoDelivery({ amount, method, requestId, fault, advance, onRecorded }) {
    if (!order || readOnly || offline || busy || changed || !onPayment) return false
    setOperationBusy(true)
    try {
      const photos = await api(`/orders/${encodeURIComponent(order.id)}/photos`)
      const issue = detailingIntakeIssue(form, { photos })
      if (issue) throw new Error(issue.message)
      const paid = await onPayment(order.id, amount, method, requestId, {
        quiet: true, fault: advance && amount === 0 && fault.startsWith('bank-') ? '' : fault,
        expectedUpdatedAt: version, ...(advance && { calculationKind: 'settlement' }),
      })
      if (!paid) return false
      applyOperationalUpdate(paid)
      if (advance) return paid
      onRecorded()
      const issued = await onSave({ status: 'delivered', expectedUpdatedAt: paid.updatedAt }, order.id, { quiet: true })
      applyOperationalUpdate(issued)
      return issued
    } finally { setOperationBusy(false) }
  }

  async function issueMaterial(id) {
    if (!order || busy || offline || readOnly || changed || !['in_progress', 'waiting', 'ready'].includes(order.status)) return
    const item = order.items.find((line) => line.id === id)
    if (!item || !(await confirm({ title: 'Выдать позицию со склада?', message: item.name, confirmLabel: 'Выдать' }))) return
    setOperationBusy(true)
    try {
      const saved = await api(`/orders/${encodeURIComponent(order.id)}/stock-issue`, { method: 'PATCH', body: { itemId: id } })
      applyOperationalUpdate(saved)
      onNotice?.('Материал выдан', item.name)
    } catch (reason) {
      setProblem(reason.message)
    } finally { setOperationBusy(false) }
  }

  function chooseTab(next) {
    if (busy) return
    if (changed && next === 'documents') {
      setProblem('Сохраните изменения перед оформлением документов.')
      return
    }
    setProblem('')
    setTab(next)
  }

  const summary = { form, order, total, workDuration, showIdentity: compact, labor: workAmount / 100, materials: materialAmount / 100,
    onDocuments: () => chooseTab('documents') }
  const primaryLabel = order && !booking ? 'Сохранить приёмку' : 'Принять автомобиль'
  const handoffButton = canHandoffInspection && !readOnly && <button type="button" className="btn ghost"
    disabled={busy || handoffBusy || offline} onClick={sendInspection}>
    <Icon name="phone" size={17} />{handoffBusy ? 'Передаём…' : 'Передать на устройство'}
  </button>
  const handoffBadge = handoffButton && handoffMessage && <span
    className={`crm-badge ${inspectionOnDevice ? 'accent' : 'green'} inspection-transfer-status`} role="status">
    <Icon name={inspectionOnDevice ? 'clock' : 'check'} size={17} />{handoffMessage}
  </span>
  const archivedBay = state.archivedBays?.find(({ id }) => id === form.bayId)

  const sections = [
    <DetailingClient form={form} clients={state.clients} onChange={update} onSelect={selectClient}
      onSelectOwner={selectClientOwner} readOnly={readOnly} plateRequired={!booking} touchSelect={compact} offline={offline} />,
    <div className="detail-inspection-step">
      <DetailingInspectionPanel desktop={!compact} defects={form.detailDefects} onChange={changeDefects} readOnly={readOnly} offline={photoOffline}
        photoDraft={photoDraft}
        orderId={order?.id} orderVersion={version} draftId={draftId} onEnsureDraft={ensureDraft}
        onBusyChange={setDefectPhotoBusy} onPhotoDeleted={photoDeleted} showHeading={false}
        desktopAction={handoffButton}
        emptyDefects={!readOnly && <button type="button" className="btn ghost detailing-no-defects" aria-pressed={confirmedNoDefects}
          disabled={busy} onClick={confirmNoDefects}><Icon name="check" size={17} />Без дефектов</button>}
        notes={<label className="crm-order-field"><span>Заметка по осмотру</span>
          <textarea rows={2} maxLength={4000} value={form.inspection} placeholder="Комплектность, особенности кузова или салона"
            readOnly={readOnly} onChange={(event) => update('inspection', event.target.value)} />
        </label>} />
      {compact ? handoffButton && <div className="detail-inspection-handoff">{handoffButton}{handoffBadge}</div> : handoffBadge}
    </div>,
    <>
            <DetailingIntakePhotos orderId={order?.id} orderVersion={version} draftId={draftId} defects={form.detailDefects}
              photoDraft={photoDraft}
              onEnsureDraft={ensureDraft} onBusyChange={setGeneralPhotoBusy} onPhotoDeleted={photoDeleted}
              readOnly={readOnly} offline={photoOffline} allowCamera={compact} workspaceRevision={workspaceRevision} />
            <label className="crm-order-field detail-photo-equipment"><span>Комплектность при приёмке</span>
              <textarea rows={2} maxLength={2000} value={form.intakeEquipment} placeholder="Ключи, коврики, вещи в салоне или багажнике"
                readOnly={readOnly} onChange={(event) => update('intakeEquipment', event.target.value)} />
            </label>
    </>,
    <>
      <DetailingWork state={state} form={form} order={order} compact={compact} onChange={update} canUseStock={canUseStock}
        onIssueMaterial={canUseStock ? issueMaterial : undefined}
        dirty={changed} busy={busy} offline={offline} readOnly={readOnly} canViewFinancials={canViewFinancials} />
      {order && !readOnly && order.items.some(({ approval }) => approval === 'pending') &&
        <ApprovalLink key={order.id} order={order} dirty={changed} onBusyChange={setApprovalBusy} />}
    </>,
    <div className="detail-review">
            <DetailingTeam state={state} form={form} order={order} onChange={update}
              readOnly={readOnly || !canCoordinateServiceShift} canViewFinancials={canViewPayroll} />
            <div className="crm-order-grid detail-form-grid">
              <label className="crm-order-field"><span>Пост</span>
                <CrmSelect value={form.bayId} disabled={readOnly || (!canCoordinateServiceShift && (Boolean(order) || !booking))}
                  onChange={(event) => update('bayId', event.target.value)}>
                  <option value="">Не выбран</option>
                  {state.bays.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                  {archivedBay && <option value={archivedBay.id} disabled>{archivedBay.name} (отключён)</option>}
                </CrmSelect>
              </label>
              {booking && <div className="crm-order-field" id="detail-booking"><span>Время записи (МСК)</span>
                <DateField type="datetime-local" value={appointmentTimingLocked ? localTime(order.scheduledAt) : form.scheduledAt}
                  aria-label="Время записи (МСК)" disabled={readOnly || busy || appointmentTimingLocked}
                  required isTimeAllowed={(time) => serviceBookingTimeAllowed(time, state.enterpriseProfile)}
                  onChange={(value) => update('scheduledAt', value)} />
              </div>}
              <div className="detail-ready-field">
                <div className="crm-order-field"><span>Плановая готовность (МСК)</span>
                  <DateField type="datetime-local" value={appointmentTimingLocked ? localTime(order.promisedAt) : form.promisedAt}
                    aria-label="Плановая готовность (МСК)" disabled={readOnly || busy || appointmentTimingLocked}
                    isTimeAllowed={booking ? (time) => serviceBookingTimeAllowed(time, state.enterpriseProfile, { closingAllowed: true }) : undefined}
                    onChange={(value) => update('promisedAt', value)} />
                </div>
                {!readOnly && suggestedReadiness && <button type="button" className="btn ghost"
                  onClick={() => update('promisedAt', localTime(suggestedReadiness))}>
                  <Icon name="clock" size={17} />Подставить {shortDate(suggestedReadiness)}
                </button>}
              </div>
              <label className="crm-order-field crm-order-field-wide"><span>Комментарий к заказу</span>
                <textarea rows={2} maxLength={4000} value={form.notes} placeholder="Просьбы клиента и договорённости"
                  readOnly={readOnly} onChange={(event) => update('notes', event.target.value)} />
              </label>
            </div>
      {compact && <div className="detail-mobile-summary"><Summary {...summary} /></div>}
    </div>,
  ]

  function orderSection(index, title = stages[index].heading) {
    const id = `detail-intake-section-${index}`
    return <section className="crm-panel detail-sheet-section" data-intake-section={index} aria-labelledby={id}>
      <header className="crm-panel-heading"><h2 id={id} tabIndex={-1}>{title}</h2></header>
      {sections[index]}
    </section>
  }

  const feedback = <>
    {problem && <CrmErrorNotice message={problem} onDismiss={() => setProblem('')} />}
    {!offline && pendingPhotoDraft && !pendingPhotoDraft.error && <p className="crm-order-note" role="status">Синхронизируем черновик приёмки.</p>}
  </>
  const actions = <footer className="crm-order-footer detail-step-actions">
          {compact && step > 0 && <button type="button" className="btn ghost" disabled={busy} onClick={() => go(step - 1)}><Icon name="chevLeft" size={17} />Назад</button>}
          <div className="detail-step-next">
            {!offline && !readOnly && canSavePartial && changed &&
              <button type="button" className="btn ghost" disabled={busy} onClick={savePartialAndLeave}>
                <Icon name="file" size={17} />Сохранить наряд
              </button>}
            {order && (!compact || step === stages.length - 1) && <DetailingOrderActions key={order.id}
              order={order} previewTotal={changed ? total : undefined} canManagePayments={canManagePayments}
              hidePrimary={booking || (order.status === 'queued' && (changed || pendingIntake))}
              disabled={offline || accessReadOnly} busy={busy} dirty={changed} checkout={checkout}
              onChange={transition} onDemoDelivery={completeDemoDelivery} />}
            {compact && step < stages.length - 1
              ? <button type="button" className="btn solid" disabled={busy} onClick={() => go(step + 1)}>Далее <Icon name="arrowRight" size={18} /></button>
              : readOnly ? <button type="button" className="btn ghost" disabled={busy} onClick={leave}>К приёмке</button>
                : offline ? <button type="button" className="btn solid" disabled={busy} onClick={saveDraftAndLeave}>Сохранить черновик</button>
                : <>
                  {booking && <button type="button" className="btn ghost" disabled={busy} onClick={() => submit('scheduled')}>Сохранить запись</button>}
                  {(order ? booking || changed || pendingIntake : !booking) && <button type="button" className="btn solid" disabled={busy}
                    onClick={() => submit(booking ? 'queued' : order?.status ?? 'queued')}>
                    {saving ? <CrmLoading mode="inline" label="Сохраняем заказ-наряд" /> : <Icon name="check" size={19} />}
                    {primaryLabel}
                  </button>}
                </>}
          </div>
  </footer>

  return <div className="detail-intake" data-layout={tab !== 'order' ? 'panels' : compact ? 'steps' : 'order'} ref={sheet}>
    <header className="detail-intake-title">
      <div className="detail-intake-top">
        <button type="button" className="btn ghost" onClick={leave} disabled={busy}><Icon name="chevLeft" size={18} />Главная</button>
        {canCall && <button type="button" className="btn ghost" disabled={busy || offline || Boolean(outgoingCall)}
          onClick={() => onCallPhone(dialPhone)}><Icon name="phone" size={17} />Позвонить клиенту</button>}
        {(order || canDeleteDraft) && <div className="detail-lifecycle-actions">
          {order && <OrderStatus status={order.status} />}
          {(canDeleteOrder || canDeleteDraft) && <OrderActions disabled={busy || handoffBusy || paymentPending}
            label={order ? 'Действия с заказ-нарядом' : 'Действия с черновиком'} actions={canDeleteOrder ? [{
              label: 'Удалить заказ-наряд', icon: 'trash', danger: true, disabled: Boolean(deleteHint), hint: deleteHint || undefined,
              onSelect: deleteCurrentOrder,
            }] : [{ label: 'Удалить черновик', icon: 'trash', danger: true, onSelect: deleteSavedDraft }]} />}
        </div>}
      </div>
      <h1>{order ? form.vehicle || 'Приёмка автомобиля' : booking ? 'Новая запись' : 'Приёмка автомобиля'}</h1>
      <p>{order ? `Наряд № ${order.number}` : 'Новый заказ-наряд'}{order && form.plate && ` · ${form.plate}`}
        {pendingIntake && ' · Приёмка не завершена'}</p>
    </header>
    <DetailingOrderTabs tab={tab} order={order} canViewFinancials={canViewFinancials} canManagePayments={canManagePayments}
      busy={busy} onSelect={chooseTab} />
    {canViewFinancials && tab !== 'payments' && <>
      <TerminalCheckoutNotice checkout={terminalCheckout} />
      <SbpCheckoutNotice checkout={sbpCheckout} />
    </>}
    {tab !== 'order' && order ? <>
      {feedback}
      <DetailingOrderSections tab={tab} order={order} state={state} dirty={changed} offline={offline} readOnly={accessReadOnly} checkout={checkout}
        canViewFinancials={canViewFinancials} canManagePayments={canManagePayments} canVoidPayments={canVoidPayments}
        onPayment={onPayment} onUpdate={applyOperationalUpdate} onBusyChange={setSectionBusy}
        initialDocumentType={initialDocumentType ?? 'handover'} onConfigureProfile={onConfigureProfile}
        buyerChangePending={(form.organizationId ?? null) !== (order.organizationId ?? null)}
        onSuccess={(message) => onNotice?.(message, order.number)} />
    </> : compact ? <DetailingIntakeSteps stages={stages} step={step} heading={current.heading} headingRef={heading}
      busy={busy} onStep={go} feedback={feedback} actions={actions}>{sections[step]}</DetailingIntakeSteps> : <>
      <div className="detail-intake-grid">
        <div className="detail-sheet-top">
          {orderSection(0)}
          {orderSection(1)}
          <Summary {...summary} />
        </div>
        {orderSection(3)}
        <div className="detail-sheet-bottom">
          {orderSection(2, 'Фото приёмки')}
          {orderSection(4, 'Исполнители и сроки')}
        </div>
      </div>
      <div className="crm-panel detail-sheet-actions">
        {feedback}
        {actions}
      </div>
    </>}
    {exitOpen && <OrderLayer title="Выйти из приёмки?" onClose={() => setExitOpen(false)} busy={busy} wide>
      <p className="crm-order-note">В наряде есть несохранённые изменения.</p>
      <div className="crm-order-layer-actions crm-order-draft-actions">
        <button type="button" className="btn solid" disabled={busy || readOnly} onClick={saveAndLeave}>Сохранить и выйти</button>
        <button type="button" className="btn ghost crm-order-danger" disabled={busy} onClick={discardAndLeave}>Выйти без сохранения</button>
        <button type="button" className="btn ghost" disabled={busy} data-dialog-initial-focus onClick={() => setExitOpen(false)}>Продолжить заполнение</button>
      </div>
    </OrderLayer>}
  </div>
}
