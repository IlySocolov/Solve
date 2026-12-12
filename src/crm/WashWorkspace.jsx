import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import Icon from '../components/Icon.jsx'
import { selectableWashCategories, vehicleCategoryLabel } from '../../shared/wash-catalog.mjs'
import { hasWashIntakePhone } from '../../shared/wash-intake.mjs'
import { money, moscowDate, plateKey, shortDate, WASH_RETAIL_SALE_TITLE } from './data.js'
import { ServiceProfile } from './ServiceAccess.jsx'
import ServiceNavigation from './ServiceNavigation.jsx'
import { MARKETING_PAGE, serviceMarketingPages } from './serviceNavigation.js'
import WorkspaceNavigationDrawer, { workspacePhoneQuery as phoneNavigation } from './WorkspaceNavigationDrawer.jsx'
import OrderIdentifierLookup from './OrderIdentifierLookup.jsx'
import VehicleModelInput from './VehicleModelInput.jsx'
import WashIntakeCamera, { CameraIcon } from './WashIntakeCamera.jsx'
import { WashDiscountPill } from './WashCheckoutSettings.jsx'
import WashVehiclePhoto from './WashVehiclePhoto.jsx'
import { recognizeWashPlate } from './washPlateRecognition.js'
import { defaultWashClientDiscount, washOrderEmployeeNames } from './wash-service-selection.js'
import { restoreWashIntakeContact, washIntakeContactDraft } from './wash-intake-draft.js'
import { washOrderStatus, washOrdersInWorkByBay } from './wash-order-status.js'
import { washShiftCards } from './wash-shift-orders.js'
import './wash-workspace.css'

const navigation = [
  { id: 'shift', label: 'Смена', icon: 'dashboard' },
  { id: 'booking', label: 'Записи', icon: 'calendar' },
  { id: 'orders', label: 'Заказы', icon: 'briefcase' },
  { id: 'clients', label: 'Клиенты', icon: 'users' },
  { id: MARKETING_PAGE, label: 'Маркетинг', icon: 'megaphone', children: serviceMarketingPages },
  { id: 'messenger', label: 'Messenger', icon: 'mail' },
  { id: 'inventory', label: 'Склад', icon: 'layers' },
  { id: 'finance', label: 'Финансы', icon: 'chart' },
  { id: 'settings', label: 'Настройки', icon: 'layers' },
]
function phoneLayout() {
  return window.matchMedia(phoneNavigation).matches
}

function subscribePhoneLayout(onChange) {
  const media = window.matchMedia(phoneNavigation)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

function Plate({ value }) {
  return <span className="wash-workspace-plate">{value || '—'}</span>
}

export function WashTopBar({
  page, theme, user, links, switchers, onSelect, onSearch, onAction, canViewPage, searchId, searchOpen, searchButtonRef, connectionNotice, accountControls,
  messengerUnread = 0, messengerNotices, marketingUnread,
}) {
  const section = page.startsWith('settings') ? 'settings' : page.startsWith('inventory') ? 'inventory' : page

  return <header className="crm-service-topbar wash-workspace-topbar">
    <div className="crm-service-brand">
      <WorkspaceNavigationDrawer page={page} activePage={section} theme={theme} sections={navigation}
        canViewPage={canViewPage} onNavigate={onSelect} messengerUnread={messengerUnread} marketingUnread={marketingUnread}
        dialogLabel="Меню автомойки" sectionsLabel="Разделы автомойки" />
      <button type="button" className="brand crm-brand crm-service-brand-button" onClick={() => onSelect('shift')} aria-label="Solve · Автомойка · Смена">
        <img className="crm-service-brand-logo" src={theme === 'dark' ? '/brand/solve-logo-dark.svg' : '/brand/solve-logo.svg'}
          alt="" width={124} height={33} />
        <span className="wash-workspace-brand-label">Автомойка</span>
      </button>
    </div>
    <div className="wash-workspace-connection">{connectionNotice}</div>
    <div className="crm-service-account-controls">
      {accountControls}
      <button ref={searchButtonRef} type="button" className="btn ghost crm-service-search wash-workspace-search"
        onClick={onSearch} aria-label="Поиск по CRM" aria-haspopup="dialog" aria-expanded={searchOpen}
        aria-controls={searchOpen ? searchId : undefined}>
        <Icon name="search" size={18} />
      </button>
      <ServiceProfile name={user?.fullName || user?.name} position={user?.position} canLock={false}
        onAction={onAction} links={links} switchers={switchers} />
      {messengerNotices}
    </div>
    <ServiceNavigation page={page} activePage={section} enterprise="wash" sections={navigation}
      canViewPage={canViewPage} onNavigate={onSelect} messengerUnread={messengerUnread} marketingUnread={marketingUnread} />
  </header>
}

const resumableIntakeStatuses = ['in_progress', 'waiting', 'ready']
const finishedStatuses = ['delivered', 'cancelled']
const weekday = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', weekday: 'long', month: 'long', day: 'numeric' })
const shiftClock = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

function WashShiftOrderCard({ order, carryOver, closedWithBalance, bay, employees, onOpenOrder, phone }) {
  const [status, tone] = closedWithBalance ? ['К оплате', 'red'] : washOrderStatus(order)
  const sale = order.washRetailSale === true
  const vehicle = order.vehicle || 'Автомобиль'
  const executor = washOrderEmployeeNames(order, employees)
  const visitAt = order.scheduledAt || order.createdAt
  const visitTime = Date.parse(visitAt)

  return <button type="button" className="wash-workspace-order-card" onClick={() => onOpenOrder(order.id)}
    aria-label={[sale ? 'Открыть продажу № ' + order.number : 'Открыть заказ',
      !sale && !phone && vehicle, !sale && (order.plate || 'Без госномера'), status, carryOver && 'С прошлой смены']
      .filter(Boolean).join(' · ')}>
    <span className="wash-workspace-order-photo">
      {sale ? <span className="wash-workspace-order-photo-icon" aria-hidden="true"><Icon name="cart" size={28} /></span>
        : <WashVehiclePhoto order={order} fallback={
          <span className="wash-workspace-order-photo-icon" aria-hidden="true"><CameraIcon size={28} /></span>
        } />}
      <span className="wash-workspace-order-vehicle">
        {sale ? <strong>{WASH_RETAIL_SALE_TITLE}</strong> : <>
          <Plate value={order.plate || 'Без госномера'} />
          {!phone && <strong>{vehicle}</strong>}
        </>}
      </span>
    </span>
    <span className="wash-workspace-order-details">
      <span className="wash-workspace-order-summary">
        <span className="crm-badge" data-wash-order-tone={tone}>{status}</span>
        <strong className="wash-number">{order.items?.length ? money(order.total) : '—'}</strong>
      </span>
      {carryOver && <small className="wash-workspace-order-carry">С прошлой смены</small>}
      <span className="wash-workspace-order-context">
        {sale ? <strong>№ {order.number}</strong> : <span className="wash-workspace-order-assignment">
          <strong>{bay || 'Бокс не назначен'}</strong>
          <small>{executor || 'Исполнитель не назначен'}</small>
        </span>}
        {Number.isFinite(visitTime) && <time dateTime={visitAt}>{shiftClock.format(visitTime)}</time>}
      </span>
    </span>
  </button>
}

export function WashShift({ state, onNewOrder, onResumeIntake, onOpenOrder, onOpenSales }) {
  const phone = useSyncExternalStore(subscribePhoneLayout, phoneLayout)
  const [today, setToday] = useState(moscowDate)
  useEffect(() => {
    const updateDay = () => setToday(moscowDate())
    const timer = window.setInterval(updateDay, 30_000)
    window.addEventListener('focus', updateDay)
    document.addEventListener('visibilitychange', updateDay)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', updateDay)
      document.removeEventListener('visibilitychange', updateDay)
    }
  }, [])
  const current = washShiftCards(state.orders, today)
  const occupied = washOrdersInWorkByBay(state.orders)
  const bays = new Map([...state.bays, ...(state.archivedBays ?? [])].map(({ id, name }) => [id, name]))

  return <div className="wash-workspace-shift">
    <header className="wash-workspace-heading">
      <h1>Смена</h1>
    </header>
    <div className="wash-workspace-shift-grid">
      <section className="crm-panel wash-workspace-card" aria-label="Текущие заказы">
        <div className="crm-panel-heading wash-workspace-current-heading">
          <div>
            <h2>Текущие заказы</h2>
            <time className="wash-workspace-shift-day" dateTime={today}>{weekday.format(new Date(today + 'T12:00:00+03:00'))}</time>
          </div>
          <div className="wash-workspace-shift-actions">
            {onOpenSales && <button type="button" className="btn ghost wash-workspace-sales-button"
              onClick={onOpenSales} aria-haspopup="dialog">Продажа</button>}
            {onResumeIntake
              ? <button type="button" className="btn solid" onClick={onResumeIntake}>Продолжить приёмку</button>
              : <button type="button" className="btn solid" onClick={onNewOrder}><Icon name="plus" size={18} />Новый заказ</button>}
          </div>
        </div>
        {current.length ? <ul className="wash-workspace-order-list">
          {current.map(({ order, carryOver, closedWithBalance }) => <li key={order.id}
            data-long-plate={order.plate?.length > 13 || undefined}>
            <WashShiftOrderCard order={order} carryOver={carryOver} closedWithBalance={closedWithBalance}
              bay={bays.get(order.bayId)} employees={state.employees}
              onOpenOrder={onOpenOrder} phone={phone} />
          </li>)}
        </ul> : <p className="wash-workspace-empty">Текущих заказов пока нет.</p>}
      </section>
      <section className="crm-panel wash-workspace-card" aria-label="Боксы">
        <div className="crm-panel-heading"><h2>Боксы</h2><small>Занято {state.bays.filter(({ id }) => occupied.has(id)).length} из {state.bays.length}</small></div>
        {state.bays.length ? <ul className="wash-workspace-bays">{state.bays.map((bay) => {
          const orders = occupied.get(bay.id) ?? []
          const single = orders.length === 1 ? orders[0] : null
          const busy = orders.length > 0
          const subtitle = single ? (phone ? 'Занят' : single.vehicle || 'Автомобиль')
            : busy ? 'Заказов в работе — ' + orders.length : 'Свободен'
          const content = <>
            <span className="wash-workspace-bay-icon" data-occupied={busy} aria-hidden={phone || undefined}
              role={!phone && busy ? 'img' : undefined} aria-label={!phone && busy ? 'Занят' : undefined}>
              <Icon name={busy ? 'close' : 'check'} size={16} />
            </span>
            <span className="wash-workspace-bay-info">
              <strong>{bay.name}</strong>
              <small>{subtitle}</small>
            </span>
            {single && <small className="wash-workspace-bay-order">
              {washOrderEmployeeNames(single, state.employees) || 'Исполнитель не назначен'}
            </small>}
          </>
          return <li key={bay.id}>{single ? <button type="button" onClick={() => onOpenOrder(single.id)}>{content}</button>
            : <div>{content}</div>}</li>
        })}</ul> : <p className="wash-workspace-empty">Для филиала ещё не настроены боксы.</p>}
      </section>
    </div>
  </div>
}

function intakeHistory(orders, plate, clientId) {
  const key = plateKey(plate)
  return orders.filter(order => order.clientId
    ? order.clientId === clientId : key && plateKey(order.plate || '') === key)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
}

function intakeClient(clients, plate, clientId) {
  if (clientId) return clients.find(client => client.id === clientId)
  const key = plateKey(plate)
  return key ? clients.find(client => plateKey(client.plate || '') === key) : undefined
}

function intakeDetails(value, history, client, order) {
  const visit = order || history[0]
  return {
    client, order, history, plate: client?.plate || value.trim(),
    vehicle: order?.vehicle || client?.vehicle || visit?.vehicle || '',
    clientName: order?.clientName || client?.name || visit?.clientName || '',
    phone: [order?.phone, client?.phone, visit?.phone].find(hasWashIntakePhone) || order?.phone || client?.phone || visit?.phone || '',
  }
}

function intakeClass(details, preset, categories) {
  const id = preset?.vehicleCategoryId || details?.order?.vehicleCategoryId || details?.client?.vehicleCategoryId
    || details?.history[0]?.vehicleCategoryId
  return categories.some(category => category.id === id) ? id : ''
}

function prefersCameraIntake() {
  const { maxTouchPoints, userAgent, userAgentData } = navigator
  // iPad Safari can advertise a desktop Mac even with a keyboard or trackpad attached.
  return Boolean(userAgentData?.mobile || /Android|iPad|iPhone|iPod/i.test(userAgent)
    || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1)
    || window.matchMedia('(pointer: coarse) and (hover: none)').matches)
}

export function WashIntake({ state, preset, active = true, restored, draftRef, onDraftChange, offline = false,
  cameraSession, onBack, onArrive, onProceed, onHistoryOrder }) {
  const plateEntry = useRef(null)
  const contactId = useId()
  const allCategories = state.vehicleCategories ?? []
  const categories = selectableWashCategories(allCategories)
  const arrival = state.orders.find(order => order.id === preset?.arrivalOrderId)
  const recognition = useRef(null)
  const lookupPending = useRef(false)
  const previewUrl = useRef('')
  const [cameraIntake] = useState(prefersCameraIntake)
  const [arrivalCamera, setArrivalCamera] = useState(Boolean(restored?.arrivalCamera))
  const arrivalPlate = arrival?.plate?.trim() || ''
  const [plate, setPlate] = useState(() => restored?.plate ?? arrivalPlate)
  const [plateStage, setPlateStage] = useState(() => restored?.plateStage ?? (arrival ? 'arrival' : cameraIntake ? 'camera' : 'manual'))
  const [plateEntryOrigin, setPlateEntryOrigin] = useState(() => restored?.plateEntryOrigin ?? 'camera')
  const [initialDetails] = useState(() => {
    if (!arrival) return null
    const client = intakeClient(state.clients, arrival.plate, arrival.clientId)
    const savedPlate = arrivalPlate || client?.plate || ''
    const history = intakeHistory(state.orders, savedPlate, arrival.clientId || client?.id)
    return { ...intakeDetails(savedPlate, history, client, arrival), plate: savedPlate }
  })
  const [found, setFound] = useState(() => {
    const saved = restoreWashIntakeContact(restored?.found, state)
    if (!saved) return initialDetails
    return { ...saved, history: intakeHistory(state.orders, saved.plate, saved.order?.clientId || saved.client?.id) }
  })
  const [contactOpen, setContactOpen] = useState(true)
  const initialClass = intakeClass(initialDetails, preset, categories)
  const [selectedClass, setSelectedClass] = useState(() => restored?.selectedClass ?? initialClass)
  const [editingClass, setEditingClass] = useState(() => restored?.editingClass ?? !selectedClass)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [photo, setPhoto] = useState(() => restored?.photoFile ? { file: restored.photoFile, url: '', unavailable: false } : null)
  const [scanning, setScanning] = useState(false)
  const [photoError, setPhotoError] = useState('')
  const [recognizedPlate, setRecognizedPlate] = useState(() => restored?.recognizedPlate ?? '')
  const category = categories.find(({ id }) => id === selectedClass)
  const foundOrder = found?.order
  const latestOrder = foundOrder && (state.orders.find(order => order.id === foundOrder.id) ?? foundOrder)
  const resumeOrder = resumableIntakeStatuses.includes(latestOrder?.status) ? latestOrder : null
  const clientDiscount = defaultWashClientDiscount(found?.client, latestOrder, state.washCheckoutSettings?.discounts, preset?.items)
  const displayedCategory = resumeOrder
    ? allCategories.find(({ id }) => id === resumeOrder.vehicleCategoryId) : category
  const choosingCategory = !resumeOrder && (editingClass || !category)
  if (selectedClass && !category && !resumeOrder) setSelectedClass('')
  const recognizedKey = recognizedPlate ? plateKey(recognizedPlate) : ''
  const recognizedMatches = !!recognizedKey && plateKey(plate) === recognizedKey
  const matchedVehicle = recognizedMatches
    ? intakeClient(state.clients, plate)
      || state.orders.find(order => !order.clientId && plateKey(order.plate || '') === recognizedKey)
    : null

  useEffect(() => {
    let frame
    if (restored?.photoFile) {
      previewUrl.current = URL.createObjectURL(restored.photoFile)
      const url = previewUrl.current
      frame = requestAnimationFrame(() => setPhoto(current => current?.file === restored.photoFile ? { ...current, url } : current))
    }
    return () => {
      if (frame) cancelAnimationFrame(frame)
      recognition.current?.abort()
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current)
    }
  }, [restored])

  useEffect(() => {
    if (!active) recognition.current?.abort()
  }, [active])

  useEffect(() => {
    if (!cameraIntake) plateEntry.current?.querySelector('input')?.focus({ preventScroll: true })
  }, [cameraIntake])

  async function lookup(value, selectedClient) {
    if (lookupPending.current) return
    const keyedPlate = plateKey(value)
    if (!keyedPlate) { setError('Введите буквы или цифры госномера.'); return }
    cameraSession?.release()
    if (found && plateKey(found.plate) === keyedPlate) {
      setPlateStage('camera')
      return
    }
    lookupPending.current = true
    setBusy(true)
    setError('')
    try {
      const client = selectedClient ?? intakeClient(state.clients, value)
      const history = intakeHistory(state.orders, client?.plate || value, client?.id)
      const today = moscowDate()
      const scheduled = history.filter((order) => order.status === 'scheduled' && moscowDate(order.scheduledAt) === today)
        .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))[0]
      const current = history.find((order) => ![...finishedStatuses, 'scheduled'].includes(order.status))
      const bookingPhone = [scheduled?.phone, client?.phone].find(hasWashIntakePhone)
      const order = arrival || (preset?.initialStatus === 'scheduled' ? null
        : current || (scheduled && (offline ? scheduled : await onArrive(scheduled, bookingPhone))))
      const details = intakeDetails(value, history, client, order)
      const anotherVehicle = arrival && client && client.id !== arrival.clientId && keyedPlate !== plateKey(arrivalPlate)
      if (arrival) details.plate = value.trim()
      if (anotherVehicle) {
        details.vehicle = client.vehicle || ''
        details.clientName = client.name || ''
        if (hasWashIntakePhone(client.phone)) details.phone = client.phone
        details.clientNote = client.note || ''
      }
      const classId = (anotherVehicle && categories.find(category => category.id === client.vehicleCategoryId)?.id)
        || intakeClass(details, preset, categories)
      setSelectedClass(classId)
      setEditingClass(!classId)
      setHistoryOpen(false)
      setContactOpen(true)
      setPlateStage('camera')
      setFound(details)
    } catch (reason) {
      setError(reason.message || 'Не удалось проверить госномер. Повторите ещё раз.')
    } finally {
      lookupPending.current = false
      setBusy(false)
    }
  }

  function cancelRecognition() {
    recognition.current?.abort()
    recognition.current = null
    setScanning(false)
  }

  function clearPhoto() {
    cancelRecognition()
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current)
    previewUrl.current = ''
    if (recognizedMatches) setPlate('')
    setPhoto(null)
    setPhotoError('')
    setError('')
    setRecognizedPlate('')
    setPlateStage(arrival ? 'arrival' : 'camera')
  }

  function previewFailed(url) {
    setPhoto(current => current?.url === url ? { ...current, unavailable: true } : current)
  }

  async function readPhoto(file) {
    if (!file || lookupPending.current || !active) return
    clearPhoto()
    if (!file.size || (file.type && !file.type.startsWith('image/'))) {
      setPhotoError('Выберите фотографию или введите госномер вручную.')
      return
    }

    cameraSession?.release()
    const request = new AbortController()
    recognition.current = request
    const url = URL.createObjectURL(file)
    previewUrl.current = url
    setPhoto({ url, file, unavailable: false })
    if (offline) {
      recognition.current = null
      setPhotoError('Для распознавания нужен интернет. Введите госномер вручную.')
      return
    }
    setScanning(true)
    try {
      const result = await recognizeWashPlate(file, { signal: request.signal })
      if (recognition.current !== request || request.signal.aborted) return
      const recognized = typeof result?.plate === 'string' ? result.plate.trim().toLocaleUpperCase('ru-RU') : ''
      const length = plateKey(recognized).length
      if (length < 6 || length > 20) {
        setPhotoError('Не удалось прочитать госномер. Сделайте фото ближе или введите номер вручную.')
        return
      }
      setPlate(recognized)
      setRecognizedPlate(recognized)
      setPlateStage('candidate')
    } catch (reason) {
      if (recognition.current === request && !request.signal.aborted) {
        const message = reason?.status >= 500 ? 'Сервис распознавания временно недоступен. Повторите попытку или введите госномер вручную.'
          : reason?.message
        setPhotoError(message || 'Распознавание не удалось. Попробуйте другое фото или введите госномер вручную.')
      }
    } finally {
      if (recognition.current === request) {
        recognition.current = null
        setScanning(false)
      }
    }
  }

  function submitPlate(event) {
    event.preventDefault()
    confirmPlate(plate)
  }

  function confirmPlate(value) {
    cancelRecognition()
    setPhotoError('')
    void lookup(value)
  }

  function changePlate(value) {
    cancelRecognition()
    setPlate(value.toLocaleUpperCase('ru-RU'))
    setError('')
    setPhotoError('')
  }

  function choosePlate(client) {
    if (!client.plate) return
    changePlate(client.plate)
    void lookup(client.plate, client)
  }

  function chooseContact(client) {
    setError('')
    const sameVehicle = plateKey(client.plate || '') === plateKey(found.plate)
    setFound(current => ({ ...current,
      client: sameVehicle ? client : current.client,
      clientName: client.name || current.clientName,
      phone: client.phone || current.phone,
      vehicle: sameVehicle && client.vehicle ? client.vehicle : current.vehicle,
    }))
  }

  function showPlateEntry(stage) {
    cancelRecognition()
    cameraSession?.release()
    flushSync(() => {
      if (found && plateStage !== 'candidate') setPlate(found.plate)
      setPlateEntryOrigin(plateStage)
      setPlateStage(stage)
      setError('')
      setPhotoError('')
    })
    const input = plateEntry.current?.querySelector('input')
    input?.focus({ preventScroll: true })
    if (stage === 'edit') input?.select()
  }

  function leavePlateEntry() {
    if (plateEntryOrigin === 'candidate' && recognizedPlate) setPlate(recognizedPlate)
    else if (found) setPlate(found.plate)
    setError('')
    setPhotoError('')
    setPlateStage(plateEntryOrigin)
  }

  async function chooseServices(event) {
    event.preventDefault()
    if (lookupPending.current || (!resumeOrder && !category)) return
    const photoFile = !photo?.unavailable ? photo?.file : undefined
    lookupPending.current = true
    setBusy(true)
    setError('')
    try {
      await onProceed(resumeOrder ? { ...found, photoFile, order: resumeOrder }
        : { ...found, photoFile, vehicleCategoryId: category.id })
    } catch (reason) {
      setError(reason.message || 'Не удалось сохранить фото автомобиля.')
    } finally {
      lookupPending.current = false
      setBusy(false)
    }
  }

  function leaveIntake() {
    cameraSession?.release()
    cancelRecognition()
    onBack()
  }

  const known = found && Boolean(found.client || found.history.length)
  const enteringPlate = plateStage === 'manual' || plateStage === 'edit'
  const showingCandidate = plateStage === 'candidate' && recognizedMatches
  const confirmingArrival = Boolean(arrival && (plateStage === 'arrival' || plateStage === 'candidate'))
  const showingCamera = !enteringPlate && (cameraIntake || (confirmingArrival && arrivalCamera))
  const hasDraft = Boolean(photo || found !== initialDetails || selectedClass !== initialClass ||
    (plate.trim() && plateKey(plate) !== plateKey(initialDetails?.plate || '')))
  const photoFile = photo && !photo.unavailable ? photo.file : undefined
  useLayoutEffect(() => {
    const snapshot = hasDraft ? {
      arrivalCamera, plate, plateStage, plateEntryOrigin, found: washIntakeContactDraft(found),
      selectedClass, editingClass, photoFile, recognizedPlate,
    } : null
    if (draftRef) draftRef.current = snapshot
    onDraftChange?.()
  }, [arrivalCamera, draftRef, editingClass, found, hasDraft, onDraftChange, photoFile, plate, plateEntryOrigin,
    plateStage, recognizedPlate, selectedClass])
  return <section className="wash-intake" aria-label="Приёмка автомобиля" data-wash-update-blocked={hasDraft || undefined}>
    <button type="button" className="btn ghost wash-intake-exit" onClick={leaveIntake} disabled={busy}>
      <Icon name="chevLeft" size={16} />Выйти из приёмки
    </button>
    {(!found || enteringPlate || confirmingArrival) ? <form className="wash-intake-content" onSubmit={submitPlate}>
      <header><h1>{arrival ? 'Приёмка по записи' : 'Новый заказ'}</h1>
        {enteringPlate ? <p>Введите госномер автомобиля.</p>
          : showingCamera && !showingCandidate && <p>Сфотографируйте автомобиль так, чтобы госномер был виден.</p>}
      </header>
      {showingCamera && <WashIntakeCamera active={active} photo={photo} scanning={scanning} disabled={busy} cameraSession={cameraSession}
        onPhoto={readPhoto} onPreviewError={previewFailed} onRetake={clearPhoto}
        onManual={showingCandidate ? undefined : () => showPlateEntry('manual')} />}
      {confirmingArrival && !showingCamera && <div className="wash-intake-photo-actions">
        <button type="button" className="btn ghost" onClick={() => setArrivalCamera(true)}>
          <CameraIcon size={18} />Сфотографировать госномер
        </button>
        {(!arrivalPlate || !found) && <button type="button" className="btn ghost" onClick={() => showPlateEntry('manual')}>
          Ввести номер вручную
        </button>}
      </div>}
      {confirmingArrival && arrivalPlate && <div className="wash-intake-suggestion" role="group" aria-label="Госномер из записи">
        <div className="wash-intake-suggestion-number"><small>Госномер из записи</small><Plate value={arrivalPlate} /></div>
        <button type="button" className={showingCandidate ? 'btn ghost' : 'btn solid'} disabled={busy} onClick={() => {
          setPlate(arrivalPlate)
          confirmPlate(arrivalPlate)
        }}>Оставить этот номер</button>
      </div>}
      {!enteringPlate && photoError && <p className="wash-intake-error" role="alert">{photoError}</p>}
      {showingCandidate && <div className="wash-intake-suggestion">
        {matchedVehicle ? <button type="submit" className="wash-intake-suggestion-number wash-intake-known-match" disabled={busy}>
          <small>Распознанный госномер</small>
          <Plate value={plate} />
          <small>{[matchedVehicle.vehicle, matchedVehicle.name || matchedVehicle.clientName].filter(Boolean).join(' · ') || 'Машина в базе'}</small>
        </button> : <div className="wash-intake-suggestion-number" role="status">
          <small>Распознанный госномер</small>
          <Plate value={plate} />
        </div>}
        <div className="wash-intake-suggestion-actions">
          <button type="button" className="btn ghost" onClick={() => showPlateEntry('edit')} disabled={busy}>Изменить госномер</button>
          <button type="submit" className="btn solid" disabled={busy}>
            {busy ? 'Проверяем…' : confirmingArrival ? 'Использовать распознанный номер' : 'Подтвердить номер'}
          </button>
        </div>
      </div>}
      {enteringPlate && <>
        <div className="wash-intake-manual" ref={plateEntry}>
          <OrderIdentifierLookup field="plate" value={plate} clients={state.clients} onChange={changePlate} onSelect={choosePlate}
            disabled={busy} offline touchSelect />
          <button className="btn solid" type="submit" disabled={busy}>
            {busy ? 'Проверяем…' : plateStage === 'edit' ? 'Подтвердить номер' : 'Найти машину'}
          </button>
        </div>
        {(plateStage === 'edit' || cameraIntake || plateEntryOrigin === 'arrival') &&
          <button type="button" className="btn ghost wash-intake-return-camera" disabled={busy} onClick={leavePlateEntry}>
          {plateStage === 'edit' ? 'Отменить изменение' : plateEntryOrigin === 'arrival' && !arrivalCamera && !cameraIntake
            ? 'К номеру из записи' : 'К камере'}
        </button>}
      </>}
      {error && <p className="wash-intake-error" role="alert">{error}</p>}
    </form> : <form className="wash-intake-content wash-intake-details-stage" onSubmit={chooseServices}>
      <header><h1>{known ? 'Машина в базе' : 'Новый автомобиль'}</h1>
        {found.order?.scheduledAt
          ? <p>{found.order.receivedAt ? 'Приехал · ' : ''}Запись на {shortDate(found.order.scheduledAt)}</p>
          : (resumeOrder || categories.length > 0) && <p>{resumeOrder ? 'У автомобиля есть открытый заказ.'
            : category && !editingClass && known ? 'Используется сохранённый класс автомобиля.'
              : 'Выберите класс или подкласс для расчёта стоимости услуг.'}</p>}
      </header>
      <div className="crm-panel wash-intake-vehicle">
        {photo?.url && !photo.unavailable ? <img className="wash-intake-photo-thumb" src={photo.url} alt="Фото госномера"
          onError={() => previewFailed(photo.url)} /> : <span className="wash-workspace-bay-icon"><Icon name="briefcase" size={19} /></span>}
        <div><strong>{found.vehicle || 'Автомобиль'}</strong><Plate value={found.plate} /></div>
        {displayedCategory && <span className="crm-badge accent">{vehicleCategoryLabel(displayedCategory)}</span>}
      </div>
      {clientDiscount && <p className="wash-intake-client-discount">
        Скидка клиента · {clientDiscount.name} <WashDiscountPill percent={clientDiscount.percent} />
      </p>}
      {choosingCategory && (categories.length ? <label className="wash-intake-field">Класс автомобиля
        <select value={category?.id ?? ''} onChange={(event) => setSelectedClass(event.target.value)} required>
          <option value="">Выберите класс или подкласс</option>
          {categories.map((entry) => <option value={entry.id} key={entry.id}>{vehicleCategoryLabel(entry)}</option>)}
        </select>
      </label> : <p className="crm-empty">Добавьте первый класс автомобиля в настройках «Классы и тарифы».</p>)}
      <div className="wash-intake-phone">
        <OrderIdentifierLookup field="phone" value={found.phone} clients={state.clients} onSelect={chooseContact}
          onChange={(phone) => {
            setError('')
            setFound(current => ({ ...current, phone }))
          }} disabled={busy} offline touchSelect washPhone required={false} />
      </div>
      {error && <p className="wash-intake-error" role="alert">{error}</p>}
      <section className="wash-intake-contact">
        <button type="button" className="wash-intake-contact-toggle" aria-expanded={contactOpen} aria-controls={contactId}
          onClick={() => setContactOpen(open => !open)}>
          Данные клиента и машины <Icon name="chevDown" size={16} />
        </button>
        <div id={contactId} className="wash-intake-contact-fields" hidden={!contactOpen}>
          <label className="wash-intake-field wash-intake-contact-field">Марка и модель
            <VehicleModelInput wash name="vehicle" value={found.vehicle}
              onChange={(vehicle) => setFound(current => ({ ...current, vehicle }))} />
          </label>
          <label className="wash-intake-field wash-intake-contact-field">Имя клиента
            <input value={found.clientName} maxLength={140} autoComplete="name" onChange={(event) => {
              const { value } = event.target
              setFound(current => ({ ...current, clientName: value }))
            }} />
          </label>
        </div>
      </section>
      {historyOpen && <ul className="wash-intake-history">
        {found.history.map((order) => <li key={order.id}><button type="button" className="btn ghost" onClick={() => onHistoryOrder(order)}>
          <span>Заказ {order.number} · {shortDate(order.createdAt)} · <span className="wash-number">{money(order.total)}</span></span>
        </button></li>)}
      </ul>}
      <div className="wash-intake-actions">
        <button type="button" className="btn ghost" onClick={() => showPlateEntry('edit')}>Изменить госномер</button>
        {!resumeOrder && category && !editingClass &&
          <button type="button" className="btn ghost" onClick={() => setEditingClass(true)}>Изменить подкласс</button>}
        {found.history.length > 0 && <button type="button" className="btn ghost" aria-expanded={historyOpen}
          onClick={() => setHistoryOpen(!historyOpen)}><Icon name="clock" size={16} />История</button>}
        <button type="submit" className="btn solid" disabled={busy || (!resumeOrder && !category)}>
          {resumeOrder ? 'Открыть заказ' : 'К услугам'} <Icon name="arrowRight" size={17} />
        </button>
      </div>
    </form>}
  </section>
}
