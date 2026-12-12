import { useId, useLayoutEffect, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { formatWashDuration, hasWashWorkPlan, washWorkMinutes } from '../../shared/wash-booking.mjs'
import { selectableWashCategories, vehicleCategoryLabel } from '../../shared/wash-catalog.mjs'
import { washCheckoutTotals } from '../../shared/wash-checkout.mjs'
import { money, plateKey, shortDate } from './data.js'
import { defaultWashClientDiscount, washLineValues, washStockQuantity } from './wash-service-selection.js'
import { WashDiscountPill } from './WashCheckoutSettings.jsx'
import WashStockOrderItems from './WashStockOrderItems.jsx'
import { WashBayField, WashServiceAssignments, WashServiceDiscounts } from './WashServiceCheckout.jsx'
import './wash-intake-steps.css'

const maxQuantity = 10_000
const maxLines = 100
const lockedStatuses = new Set(['delivered', 'closed', 'cancelled'])

function searchKey(value) {
  return String(value ?? '').toLocaleLowerCase('ru-RU').replace(/ё/gu, 'е')
}

function draftLine(service, quantity = 1) {
  return {
    serviceId: service.id, name: service.name, price: service.price, duration: service.duration,
    repeatable: service.repeatable === true, quantity, approval: 'approved',
  }
}

function resolveItems(items, services) {
  const rates = new Map(services.map(service => [service.id, service]))
  return items.map(item => {
    const rate = rates.get(item.serviceId)
    if (item.id || !rate) return item
    return { ...item, ...draftLine(rate, rate.repeatable ? item.quantity : 1) }
  })
}

function ServiceOption({ service, item, disabled, unavailable, onPick, onDecrease }) {
  const selected = Boolean(item)
  const display = item ?? service
  const repeatable = !!display.repeatable && Boolean(display.serviceId || service)
  const quantity = item?.quantity ?? 1
  const remove = unavailable || (selected && !repeatable)
  const label = !unavailable && !repeatable ? display.name
    : (remove ? 'Убрать услугу ' : 'Добавить услугу ') + display.name + (selected ? ' · выбрано ' + quantity : '')
  return <div className="wash-selection-option" data-selected={selected} data-repeatable={repeatable}>
    <button type="button" className="wash-selection-choice" aria-label={label}
      aria-pressed={!unavailable && !repeatable ? selected : undefined}
      disabled={disabled || (repeatable && !unavailable && selected && quantity >= maxQuantity)} onClick={onPick}>
      <span className="wash-selection-title">
        <strong>{display.name}</strong>
        <small><span className="wash-number">{money(display.price)}</span> · {formatWashDuration(display.duration)}</small>
      </span>
      <span className="wash-selection-count">×{quantity}</span>
    </button>
    {repeatable && <button type="button" className="wash-selection-decrease"
      aria-label={'Уменьшить количество · ' + display.name} disabled={disabled || !selected} onClick={onDecrease}>−</button>}
  </div>
}

function serviceGroups(services, folders, query) {
  const folderById = new Map(folders.map(folder => [folder.id, folder]))
  const groups = new Map()
  for (const service of services) {
    const folder = folderById.get(service.folderId)
    const parent = folderById.get(folder?.parentId)
    if (query && ![service.name, parent?.name, folder?.name].some(value => searchKey(value).includes(query))) continue
    const key = (parent || folder)?.id ?? null
    if (!groups.has(key)) groups.set(key, { name: (parent || folder)?.name ?? 'Услуги мойки', sections: new Map() })
    const sections = groups.get(key).sections
    const section = parent ? folder : null
    if (!sections.has(section)) sections.set(section, [])
    sections.get(section).push(service)
  }
  return groups
}

function SelectionFolder({ name, nested = false, collapsible, expanded, onToggle, children }) {
  const contentId = useId()
  const Heading = nested ? 'h3' : 'h2'
  return <section className={nested ? 'wash-selection-subgroup' : 'wash-selection-group'}>
    {name && <Heading>{collapsible
      ? <button type="button" className="wash-selection-folder-toggle" aria-expanded={expanded}
        aria-controls={contentId} onClick={onToggle}>
        <Icon name="folder" size={18} /><span>{name}</span><Icon name="chevDown" size={18} className="wash-selection-folder-chevron" />
      </button> : name}</Heading>}
    <div id={contentId} className="wash-selection-folder-body" hidden={!expanded}>{children}</div>
  </section>
}

export function WashServiceSelection({
  services = [], folders = [], items = [], onChange, disabled = false, capacity = maxLines, collapseFolders = false,
}) {
  const [query, setQuery] = useState('')
  const [openFolders, setOpenFolders] = useState(() => new Set())
  const normalized = searchKey(query.trim())
  const groups = serviceGroups(services, folders, normalized)
  const folderOrder = new Map(folders.map(({ id }, index) => [id, index]))
  const folderPosition = (id) => folderOrder.get(id) ?? folders.length
  const selected = new Map(items.filter(item => item.serviceId).map(item => [item.serviceId, item]))
  const available = new Set(services.map(service => service.id))
  const older = items.filter(item => !available.has(item.serviceId) && searchKey(item.name).includes(normalized))
  const isExpanded = (id) => !collapseFolders || openFolders.has(id)

  function toggleFolder(id) {
    setOpenFolders(current => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function remove(item) {
    onChange(items.filter(current => current !== item))
  }

  function changeQuantity(item, quantity) {
    if (quantity < 1) return remove(item)
    onChange(items.map(current => current === item ? { ...current, quantity } : current))
  }

  function pick(service, item) {
    if (!item) {
      if (items.length < capacity) onChange([...items, draftLine(service)])
    } else if (item.repeatable) {
      if (item.quantity < maxQuantity) changeQuantity(item, item.quantity + 1)
    } else remove(item)
  }

  function renderEntries(entries) {
    return <div className="wash-selection-grid">{entries.map((service) => {
      const item = selected.get(service.id)
      return <ServiceOption key={service.id} service={service} item={item} disabled={disabled || (!item && items.length >= capacity)}
        onPick={() => pick(service, item)} onDecrease={() => changeQuantity(item, item.quantity - 1)} />
    })}</div>
  }

  return <div className="wash-selection">
    <label className="wash-selection-search">
      <Icon name="search" size={18} />
      <input type="search" aria-label="Найти услугу или папку" placeholder="Найти услугу или папку" value={query} disabled={disabled}
        onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault()
        }} />
    </label>
    {[...groups].sort(([a], [b]) => folderPosition(a) - folderPosition(b)).map(([key, { name, sections }]) => {
      const expanded = isExpanded(key)
      return <SelectionFolder key={key ?? 'uncategorized'} name={collapseFolders || key || groups.size > 1 ? name : undefined}
        collapsible={collapseFolders} expanded={expanded} onToggle={() => toggleFolder(key)}>
        {expanded && [...sections].sort(([a], [b]) => (a ? folderPosition(a.id) : -1) - (b ? folderPosition(b.id) : -1))
          .map(([folder, entries]) => {
            if (!folder) return <div key="direct">{renderEntries(entries)}</div>
            const nestedExpanded = isExpanded(folder.id)
            return <SelectionFolder key={folder.id} name={folder.name} nested collapsible={collapseFolders}
              expanded={nestedExpanded} onToggle={() => toggleFolder(folder.id)}>
              {nestedExpanded && renderEntries(entries)}
            </SelectionFolder>
          })}
      </SelectionFolder>
    })}
    {older.length > 0 && <section className="wash-selection-group">
      <h2>Выбранные услуги вне текущего прайса</h2>
      <div className="wash-selection-grid">{older.map((item, index) => <ServiceOption key={item.id ?? item.serviceId ?? index}
        item={item} disabled={disabled} unavailable onPick={() => remove(item)} onDecrease={() => changeQuantity(item, item.quantity - 1)} />)}</div>
    </section>}
    {!groups.size && !older.length && <p className="wash-selection-empty" role="status">
      {normalized ? 'Услуги не найдены.' : 'Для выбранного класса пока нет услуг с тарифом.'}
    </p>}
    {items.length >= capacity && <p className="wash-selection-empty" role="status">В заказе может быть до 100 позиций.</p>}
  </div>
}

const steps = [
  { title: 'Услуги мойки', back: 'К приёмке', next: 'К исполнителям' },
  { title: 'Исполнители услуг', back: 'К услугам', next: 'К скидкам' },
  { title: 'Скидки', back: 'К исполнителям', next: 'К выбору бокса' },
  { title: 'Бокс и комментарий', back: 'К скидкам' },
]

export function WashIntakeSteps({ state, intake, restored, draftRef, onDraftChange, offline = false, onBack, onExit, onSave }) {
  const existing = intake.order
  const categoryId = intake.vehicleCategoryId
  const category = selectableWashCategories(state.vehicleCategories).find(entry => entry.id === categoryId)
  const services = (state.services ?? []).filter(service => service.vehicleCategoryId === categoryId)
  const folders = state.washSetup?.folders ?? []
  const bays = state.bays ?? []
  const status = intake.arrivalOrderId ? 'queued' : existing?.status || intake.initialStatus || 'queued'
  const scheduledAt = existing?.scheduledAt || intake.scheduledAt || ''
  const [step, setStep] = useState(() => restored?.step ?? 0)
  const [selection, setSelection] = useState(() => {
    if (restored) return restored.selection
    const source = existing?.items ?? intake.items ?? []
    const initial = existing?.vehicleCategoryId && existing.vehicleCategoryId !== categoryId
      ? source.filter(item => item.stockProductId) : source
    return initial.map(item => ({
      ...item, quantity: item.quantity ?? 1, employeeId: item.employeeId === undefined ? existing?.employeeId ?? null : item.employeeId,
    }))
  })
  const [bayId, setBayId] = useState(() => restored?.bayId ?? (existing?.bayId || intake.bayId || ''))
  const [notes, setNotes] = useState(() => restored?.notes ?? existing?.notes ?? intake.notes ?? '')
  const [discount, setDiscount] = useState(() => restored ? restored.discount : existing?.washDiscount === undefined
    ? defaultWashClientDiscount(intake.client, existing, state.washCheckoutSettings?.discounts, intake.items)
    : existing.washDiscount)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const heading = useRef(null)
  const previousStep = useRef(step)
  const saving = useRef(false)
  const assignmentForm = useId()
  const items = resolveItems(selection, services)
  const serviceItems = items.filter(item => !item.stockProductId)
  const stockItems = items.filter(item => item.stockProductId)
  const available = new Set(services.map(service => service.id))
  const staleItem = serviceItems.some(item => !item.id && !available.has(item.serviceId))
  const invalidStock = stockItems.some(item => washStockQuantity(item.quantity) === null)
  const locked = Boolean(existing?.deliveredAt || lockedStatuses.has(status))
  const minutes = washWorkMinutes(items)
  const legacyDiscount = discount === undefined && !items.some(item => item.washDiscount) ? existing?.discount : 0
  const totals = washCheckoutTotals(items, discount, legacyDiscount)
  const reservedBay = scheduledAt && !existing ? intake.bayId : ''
  const bayLocked = Boolean(reservedBay && bays.some(bay => bay.id === reservedBay))
  const unavailableBay = Boolean(bayId && !bays.some(bay => bay.id === bayId) && bayId !== existing?.bayId)
  const employees = state.employees ?? []
  const discounts = state.washCheckoutSettings?.discounts ?? []
  const invalidServices = staleItem ? 'Тариф одной из услуг изменился. Уберите её из заказа и выберите действующую услугу.'
    : invalidStock ? 'Проверьте количество товаров.' : !serviceItems.length ? 'Выберите хотя бы одну услугу.' : ''

  useLayoutEffect(() => {
    if (draftRef) draftRef.current = { step, selection, bayId, notes, discount }
    onDraftChange?.()
  }, [bayId, discount, draftRef, notes, onDraftChange, selection, step])

  useLayoutEffect(() => {
    if (previousStep.current === step) return
    previousStep.current = step
    const title = heading.current
    const main = title?.closest('.crm-main')
    if (main) main.scrollTop = 0
    title?.focus({ preventScroll: true })
  }, [step])

  function goBack() {
    if (saving.current) return
    if (step === 0) onBack()
    else {
      setError('')
      setStep(step - 1)
    }
  }

  function goNext() {
    if (locked || !category || invalidServices || saving.current) return
    setError('')
    setStep(step + 1)
  }

  async function submit(event) {
    event.preventDefault()
    if (saving.current || locked) return
    if (offline) { setError('Черновик сохранён на устройстве. Для оформления заказа подключитесь к интернету.'); return }
    if (!category || invalidServices) {
      setStep(0)
      return
    }
    if (!plateKey(intake.plate || '')) { setError('Вернитесь к приёмке и укажите госномер.'); return }
    if (status === 'scheduled' && !scheduledAt) { setError('Вернитесь к записям и выберите время.'); return }
    if (unavailableBay || (scheduledAt && !bayId)) { setError('Выберите действующий бокс.'); return }
    if (scheduledAt && !hasWashWorkPlan(serviceItems)) { setError('Укажите длительность услуг для записи.'); return }
    saving.current = true
    setBusy(true)
    setError('')
    try {
      const saved = await onSave({
        status, vehicleCategoryId: categoryId, plate: intake.plate.trim().toLocaleUpperCase('ru-RU'),
        ...(intake.vehicle != null && { vehicle: intake.vehicle }),
        ...(intake.clientName != null && { clientName: intake.clientName }),
        ...(intake.phone != null && { phone: intake.phone }),
        ...(intake.clientNote != null && { clientNote: intake.clientNote }),
        items: washLineValues(items),
        ...(discount !== undefined && { washDiscountId: discount?.id ?? null }),
        bayId: bayId || null, notes: notes.trim(),
        ...(!existing && scheduledAt && { scheduledAt }),
        ...(existing?.updatedAt && { expectedUpdatedAt: existing.updatedAt }),
      })
      if (!saved?.id || saved.offlinePending) throw new Error('Сервер не подтвердил сохранение заказа.')
    } catch (reason) {
      setError(reason?.message || 'Не удалось сохранить заказ. Повторите попытку.')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  const picking = step === 0
  const finalStep = step === steps.length - 1
  const currentStep = steps[step]
  return <section className="wash-intake-steps" aria-label="Приёмка автомойки" aria-busy={busy}>
    <header className="wash-intake-steps-header">
      <div className="wash-intake-steps-controls">
        <button type="button" className="btn ghost wash-intake-steps-back" onClick={goBack} disabled={busy}>
          <Icon name="chevLeft" size={17} />{currentStep.back}
        </button>
        {onExit && <button type="button" className="btn ghost wash-intake-steps-back" onClick={onExit} disabled={busy}>
          Выйти из приёмки
        </button>}
      </div>
      <h1 ref={heading} tabIndex={-1}>{currentStep.title}</h1>
      <div className="wash-intake-steps-vehicle">
        <strong className="wash-workspace-plate">{intake.plate}</strong>
        {intake.vehicle && <span>{intake.vehicle}</span>}
        {category && <span className="crm-badge accent">{vehicleCategoryLabel(category)}</span>}
        {discount && discount.id === intake.client?.washDiscountId && <span>Скидка клиента · {discount.name} <WashDiscountPill percent={discount.percent} /></span>}
        {scheduledAt && <span>Запись · {shortDate(scheduledAt)}</span>}
      </div>
    </header>
    {locked && <p className="wash-selection-empty" role="status">Закрытый заказ доступен для просмотра.</p>}
    {!category && <p className="wash-intake-steps-error" role="alert">Выбранный класс недоступен. Вернитесь к приёмке и выберите другой класс.</p>}
    <div hidden={!picking}>
      <WashServiceSelection services={services} folders={folders} items={serviceItems} onChange={(next) => {
        setSelection([...next, ...stockItems])
        setError('')
      }} capacity={maxLines - stockItems.length} disabled={busy || locked || !category} collapseFolders />
      {(state.inventory || stockItems.length > 0) && <WashStockOrderItems inventory={state.inventory} items={stockItems}
        otherCount={serviceItems.length} disabled={busy || locked || !category}
        onChange={next => { setSelection([...serviceItems, ...next]); setError('') }} />}
    </div>
    <div hidden={step !== 1}>
      <WashServiceAssignments items={items} employees={employees} disabled={busy || locked}
        unassignedLabel="Назначить позже" onChange={next => { setSelection(next); setError('') }} />
    </div>
    <div hidden={step !== 2}>
      <WashServiceDiscounts items={items} discounts={discounts} orderDiscount={discount} disabled={busy || locked}
        onChange={(lines, selected) => { setSelection(lines); setDiscount(selected) }} />
    </div>
    {finalStep && <form id={assignmentForm} className="crm-panel wash-intake-assignment" onSubmit={submit}>
      <WashBayField state={state} value={bayId} disabled={busy || bayLocked || locked} required={Boolean(scheduledAt)}
        onChange={value => { setBayId(value); setError('') }} />
      <label className="wash-intake-step-field">Комментарий к заказу
        <textarea value={notes} rows={2} maxLength={4000} disabled={busy || locked}
          onChange={(event) => { setNotes(event.target.value); setError('') }} />
      </label>
    </form>}
    <footer className="wash-intake-steps-footer">
      {error && <p className="wash-intake-steps-error" role="alert">{error}</p>}
      {(staleItem || invalidStock) && <p className="wash-intake-steps-error" role="alert">{invalidServices}</p>}
      <div className="wash-intake-steps-summary" role="status" aria-atomic="true">
        <span>Итого</span><strong className="wash-number">{money(totals.total)}</strong><span>{formatWashDuration(minutes)}</span>
      </div>
      {!finalStep ? <button key="next" type="button" className="btn solid" disabled={busy || locked || !category || Boolean(invalidServices)} onClick={(event) => {
        event.preventDefault()
        goNext()
      }}>
        {currentStep.next} <Icon name="arrowRight" size={17} />
      </button> : <button key="save" type="submit" form={assignmentForm} className="btn solid" disabled={busy || locked || !category || Boolean(invalidServices)}>
        {busy ? 'Сохраняем…' : intake.arrivalOrderId ? 'Принять автомобиль' : existing ? 'Сохранить заказ' : status === 'scheduled' ? 'Записать клиента' : 'Создать заказ'}
      </button>}
    </footer>
  </section>
}

export default WashIntakeSteps
