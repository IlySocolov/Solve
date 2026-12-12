import { useRef, useState } from 'react'
import CrmSelect from '../components/CrmSelect.jsx'
import Icon from '../components/Icon.jsx'
import { detailingPercentageRules, effectiveDetailingMotivation } from '../../shared/detailing-intake.mjs'
import { serviceLineKopecks } from '../../shared/service-order-money.mjs'
import { api, money, plateKey } from './data.js'
import { detailingPerformer, eligibleDetailingEmployees } from './detailingAssignment.js'
import { intakeId } from './detailingIntakeId.js'
import DetailingExtraWork from './DetailingExtraWork.jsx'
import { WorkApproval } from './OrderDialog.jsx'
import OrderCatalogPicker from './OrderCatalogPicker.jsx'
import OrderClientLookup from './OrderClientLookup.jsx'
import OrderIdentifierLookup from './OrderIdentifierLookup.jsx'
import { PlateInput } from './OrderInputFields.jsx'
import OrderStockBrowser from './OrderStockBrowser.jsx'
import VehicleModelInput from './VehicleModelInput.jsx'

export function DetailingClient({ form, clients, onChange, onSelect, onSelectOwner, readOnly, plateRequired, touchSelect, offline }) {
  function chooseClient(client) {
    if (client.contactOnly) onSelectOwner(client)
    else onSelect(client)
  }

  function lookupPlate() {
    const plate = plateKey(form.plate)
    if (readOnly || !plate || form.vehicle || form.clientName) return
    const client = clients.find((entry) => plateKey(entry.plate) === plate)
    if (client) onSelect(client)
  }

  function clearEmptyPhonePrefix() {
    if (form.phone === '+7') onChange('phone', '')
  }

  return <div className="crm-order-grid detail-form-grid">
    <OrderIdentifierLookup inputId="detail-plate" field="plate" value={form.plate} clients={clients} disabled={readOnly} required={plateRequired}
      onBlur={lookupPlate} onChange={(value) => onChange('plate', value)} onSelect={onSelect} touchSelect={touchSelect} offline={offline} />
    <label className="crm-order-field"><span>Марка и модель <b>*</b></span>
      <VehicleModelInput name="detail-vehicle" value={form.vehicle} disabled={readOnly} required touchSelect={touchSelect}
        onChange={(value) => onChange('vehicle', value)} />
    </label>
    <OrderClientLookup inputId="detail-client" value={form.clientName} clients={clients} searchAll label="Имя клиента *" required disabled={readOnly}
      touchSelect={touchSelect}
      onChange={(value) => onChange('clientName', value)} onSelect={chooseClient} />
    <OrderIdentifierLookup inputId="detail-phone" field="phone" label="Телефон *" required value={form.phone}
      clients={clients} currentPlate={form.plate} disabled={readOnly} onBlur={clearEmptyPhonePrefix}
      onChange={(value) => onChange('phone', value)} onSelect={chooseClient} onSelectOwner={onSelectOwner}
      touchSelect={touchSelect} offline={offline} />
    <label className="crm-order-field"><span>VIN</span>
      <PlateInput value={form.vin} maxLength={17} placeholder="При наличии" readOnly={readOnly} onChange={(value) => onChange('vin', value)} />
    </label>
    <label className="crm-order-field"><span>Пробег, км</span>
      <input type="text" inputMode="numeric" pattern="[0-9]*" value={form.mileage} maxLength={9} placeholder="При наличии"
        readOnly={readOnly} onChange={(event) => onChange('mileage', event.target.value.replace(/\D/g, ''))} />
    </label>
  </div>
}

function placeCost(item) {
  return serviceLineKopecks(item.price, item.quantity) / 100
}

const quantityFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })

function LineItems({ items, onUpdate, onRemove, renderDetails, readOnly, canEditPrice }) {
  if (!items.length) return null
  return <ul className="detail-lines">
    {items.map((item, index) => <li key={item.id}>
      <span className="detail-line-name"><strong>{item.name}</strong>
        {item.kind === 'service' && <small>{item.duration > 0 ? `${item.duration} мин на услугу` : 'Длительность не задана'}</small>}
      </span>
      <label className="crm-order-field detail-line-quantity-field">
        <span>Кол-во</span>
        <span className="detail-line-quantity">
          <input type="number" inputMode="decimal" min="0.01" max="10000" step="0.01" value={item.quantity}
            aria-label={`Количество — ${item.name}`} readOnly={readOnly}
            aria-describedby={item.stockUnit ? `detail-quantity-unit-${item.id}` : undefined}
            onChange={(event) => onUpdate(item.id, 'quantity', event.target.value)} />
          {item.stockUnit && <span id={`detail-quantity-unit-${item.id}`} className="detail-line-unit">{item.stockUnit}</span>}
        </span>
      </label>
      <label className="crm-order-field detail-line-price">
        <span>Цена, ₽</span>
        <input type="number" inputMode="decimal" min="0" step="0.01" value={item.price} aria-label={`Цена — ${item.name}`}
          readOnly={readOnly || !canEditPrice} onChange={(event) => onUpdate(item.id, 'price', event.target.value)} />
      </label>
      <strong className="detail-line-amount">{money(placeCost(item))}</strong>
      {!readOnly && <button className="icon-btn sm detail-line-remove" type="button" aria-label={`Убрать ${item.name}`} onClick={() => onRemove(item.id)}>
        <Icon name="trash" size={17} />
      </button>}
      {renderDetails(item, index)}
    </li>)}
  </ul>
}

function groupsWithServices(groups, services) {
  const byId = new Map(groups.map((group) => [group.id, group]))
  const used = new Set()
  for (const { bodyPartId } of services) {
    let group = byId.get(bodyPartId)
    while (group && !used.has(group.id)) {
      used.add(group.id)
      group = byId.get(group.parentId)
    }
  }
  return groups.filter(({ id }) => used.has(id))
}

export function DetailingWork({ state, form, order, compact, onChange, onIssueMaterial, canUseStock = true, dirty, busy, offline, readOnly, canViewFinancials }) {
  const [picker, setPicker] = useState(null)
  const [query, setQuery] = useState('')
  const [approvalPhotos, setApprovalPhotos] = useState(null)
  const [loadingApprovalPhotos, setLoadingApprovalPhotos] = useState(false)
  const photoRequest = useRef(false)
  const opener = useRef(null)
  const lines = form.items
  const services = lines.filter(({ kind }) => kind === 'service')
  const materials = lines.filter(({ kind }) => kind !== 'service')
  const catalog = state.services.filter(({ kind }) => !kind || kind === 'service')
  const categories = state.bodyParts ?? []
  const categoryNames = new Map(categories.map(({ id, name }) => [id, name]))
  const selectedServices = new Set(services.map(({ serviceId }) => serviceId))
  const serviceRows = catalog.map((service) => ({
    ...service, disabled: selectedServices.has(service.id),
  }))
  const inventory = state.inventory ?? { warehouses: [], products: [], balances: [] }
  const stockNames = new Map(inventory.products.map(({ id, sku }) => [id, sku]))
  const normalize = (value) => value.toLocaleLowerCase('ru').replaceAll('ё', 'е')
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean)
  const matches = (item) => {
    const text = normalize([item.name, categoryNames.get(item.bodyPartId), stockNames.get(item.stockProductId)].filter(Boolean).join(' '))
    return terms.every((term) => text.includes(term))
  }
  const visibleServices = services.filter(matches)
  const visibleMaterials = materials.filter(matches)
  const savedItems = new Map((order?.items ?? []).map((item) => [item.id, item]))
  const orderInWork = ['in_progress', 'waiting', 'ready'].includes(order?.status)
  const stockSelection = picker === 'stock' && {
    ...inventory,
    balances: inventory.balances.filter((balance) => !materials.some((item) =>
      item.stockProductId === balance.productId && item.stockWarehouseId === balance.warehouseId)),
  }

  function open(event, mode) {
    opener.current = event.currentTarget
    if (compact && document.activeElement?.matches('input[type="search"]')) document.activeElement.blur()
    setPicker(mode)
  }

  function close() {
    setPicker(null)
    requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }))
  }

  function append(items) {
    if (items.length) {
      onChange('items', [...lines, ...items])
      setQuery('')
    }
    close()
  }

  const serviceApproval = order?.status === 'in_progress' ? 'pending' : 'approved'
  function addServices(entries) {
    append(entries.map((entry) => ({
      id: intakeId(), kind: 'service', name: entry.name, price: entry.price ?? 0, quantity: 1,
      approval: serviceApproval,
      serviceId: entry.id, bodyPartId: entry.bodyPartId, duration: entry.duration, costPrice: entry.costPrice,
    })))
  }

  function addMaterials(entries) {
    append(entries.map(({ unit, ...entry }) => ({
      ...entry, id: intakeId(), approval: 'approved', stockUnit: unit,
    })))
  }

  function addExtraWork(fields) {
    append([{ ...fields, id: intakeId(), kind: 'service', quantity: 1, costPrice: 0, approval: serviceApproval }])
  }

  function updateLine(id, fields) {
    onChange('items', lines.map((item) => item.id === id ? { ...item, ...fields } : item))
  }

  async function loadApprovalPhotos() {
    if (!order || approvalPhotos?.version === order.updatedAt || photoRequest.current || offline) return
    photoRequest.current = true
    setLoadingApprovalPhotos(true)
    try {
      const photos = await api(`/orders/${encodeURIComponent(order.id)}/photos`)
      setApprovalPhotos({ version: order.updatedAt, photos })
    } catch {
      setApprovalPhotos({ version: order.updatedAt, photos: [] })
    } finally {
      photoRequest.current = false
      setLoadingApprovalPhotos(false)
    }
  }

  function renderDetails(item, index) {
    const saved = savedItems.get(item.id)
    const billable = !item.approval || item.approval === 'approved'
    if (item.kind === 'service' && (orderInWork || !billable || item.approvalReason)) {
      return <div className="detail-line-details">
        <WorkApproval item={item} savedItem={saved} index={index} orderId={order?.id} photos={approvalPhotos?.photos ?? []}
          loadingPhotos={loadingApprovalPhotos} locked={readOnly || busy} onOpen={loadApprovalPhotos}
          onChange={(fields) => updateLine(item.id, fields)} />
      </div>
    }
    const reserved = saved?.stockReservedQuantity ?? 0
    const issued = saved?.stockIssuedQuantity ?? 0
    if (!reserved && !issued) return null
    return <div className="detail-line-details detail-line-stock">
      {reserved > 0 && <span>В резерве {quantityFormat.format(reserved)} {saved.stockUnit}</span>}
      {issued > 0 && <span>Выдано {quantityFormat.format(issued)} {saved.stockUnit}</span>}
      {!readOnly && onIssueMaterial && orderInWork && billable && reserved > 0 && <button type="button" className="btn ghost"
        disabled={dirty || busy} onClick={() => onIssueMaterial(item.id)}>Выдать со склада</button>}
    </div>
  }

  const itemProps = {
    readOnly, canEditPrice: canViewFinancials, renderDetails,
    onUpdate: (id, field, value) => updateLine(id, { [field]: value }),
    onRemove: (id) => onChange('items', lines.filter((item) => item.id !== id)),
  }

  return <div className="detail-work-groups">
    <div className="detail-work-toolbar">
      <label className="crm-field crm-search">
        <Icon name="search" size={17} />
        <input type="search" aria-label="Поиск услуг и материалов" placeholder="Поиск услуг и материалов"
          value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {!readOnly && <div className="detail-work-tools">
        <button type="button" className="btn solid detail-picker-trigger" aria-haspopup="dialog"
          onClick={(event) => open(event, 'services')}>Услуги</button>
        {canUseStock && <button type="button" className="btn solid detail-picker-trigger" aria-haspopup="dialog"
          onClick={(event) => open(event, 'stock')}>Материалы</button>}
        <button type="button" className="btn solid detail-picker-trigger detail-extra-work-trigger" aria-haspopup="dialog"
          aria-label="Дополнительная работа" title="Дополнительная работа" onClick={(event) => open(event, 'extra')}>
          <Icon name="plus" size={18} />
        </button>
      </div>}
    </div>
    <section className="crm-order-section">
      <h3><Icon name="sparkle" size={20} />Услуги <span>{services.length}</span></h3>
      <LineItems items={visibleServices} {...itemProps} />
      {readOnly && !services.length && <p className="crm-order-note">Услуги не добавлены.</p>}
    </section>
    <section className="crm-order-section">
      <h3><Icon name="layers" size={20} />Материалы со склада <span>{materials.length}</span></h3>
      <LineItems items={visibleMaterials} {...itemProps} />
      {readOnly && !materials.length && <p className="crm-order-note">Материалы не добавлены.</p>}
    </section>
    {terms.length > 0 && !visibleServices.length && !visibleMaterials.length &&
      <p className="crm-order-note" role="status">В наряде нет подходящих услуг или материалов.</p>}
    {picker === 'services' && <OrderCatalogPicker groups={compact ? groupsWithServices(categories, serviceRows) : categories}
      services={serviceRows} compact={compact} initialCatalogQuery={query.trim()}
      onCloseCatalog={close} onAddMany={addServices} />}
    {stockSelection && <OrderStockBrowser inventory={stockSelection} canManageCosts={canViewFinancials}
      compact={compact} initialQuery={compact ? '' : query.trim()} onClose={close} onConfirm={addMaterials} />}
    {picker === 'extra' && <DetailingExtraWork initialName={query.trim()} onClose={close} onConfirm={addExtraWork} />}
  </div>
}

export function DetailingTeam({ state, form, order, onChange, readOnly, canViewFinancials }) {
  const staff = new Map(state.employees.map((employee) => [employee.id, employee]))
  const team = form.detailPerformers
  const available = eligibleDetailingEmployees(state).filter(({ id }) => !team.some(({ employeeId }) => employeeId === id))

  function add(employeeId) {
    if (!available.some(({ id }) => id === employeeId)) return
    onChange('detailPerformers', [...team, detailingPerformer(state, employeeId, canViewFinancials)])
  }

  function changeRate(employeeId, rule, value) {
    onChange('detailPerformers', team.map((member) => {
      if (member.employeeId !== employeeId) return member
      const rateOverrides = { ...member.rateOverrides }
      if (value === null || (value !== '' && Number(value) === rule.amount)) delete rateOverrides[rule.id]
      else rateOverrides[rule.id] = value
      return { ...member, rateOverrides }
    }))
  }

  return <section className="crm-order-section detail-team" aria-label="Исполнители">
    <h3>Исполнители</h3>
    {team.length > 0 && <ul className="detail-team-list">
      {team.map(({ employeeId, percent, payMode, rateOverrides }) => <li key={employeeId}>
        <span className="detail-team-icon"><Icon name="user" size={19} /></span>
        <strong>{staff.get(employeeId)?.name ?? 'Сотрудник'}</strong>
        {canViewFinancials && (payMode === 'motivation' ? <div className="detail-team-pay">
          <MotivationDetails employee={staff.get(employeeId)} groups={state.staffGroups} snapshots={order?.motivationSnapshots}
            values={rateOverrides} team={order?.detailPayBasis === 'team_services' || !order?.motivationSnapshots?.length}
            readOnly={readOnly || !canViewFinancials}
            onChange={(rule, value) => changeRate(employeeId, rule, value)} />
        </div> : <label className="crm-order-field"><span>Доля с работ, %</span>
          <input type="number" min="0" max="100" step="0.01" inputMode="decimal" value={percent}
            aria-label={`Доля с работ, % — ${staff.get(employeeId)?.name ?? 'Сотрудник'}`} readOnly={readOnly || !canViewFinancials}
            onChange={(event) => onChange('detailPerformers', team.map((person) =>
              person.employeeId === employeeId ? { ...person, percent: event.target.value } : person))} /></label>)}
        {!readOnly && (canViewFinancials || !Number(percent)) && <button type="button" className="icon-btn sm" aria-label={`Убрать ${staff.get(employeeId)?.name ?? 'сотрудника'}`}
          onClick={() => onChange('detailPerformers', team.filter((person) => person.employeeId !== employeeId))}>
          <Icon name="trash" size={17} /></button>}
      </li>)}
    </ul>}
    {!readOnly && available.length > 0 && <div className="detail-team-picker">
      <label className="crm-order-field"><span>Исполнитель</span>
        <CrmSelect value="" onChange={(event) => add(event.target.value)}>
          <option value="">Выберите сотрудника</option>
          {available.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </CrmSelect>
      </label>
    </div>}
    {available.length === 0 && !team.length && <p className="crm-order-note">В карточках сотрудников пока нет действующих мастеров филиала.</p>}
  </section>
}

const payoutTriggers = { ready: 'При готовности', delivered: 'При выдаче', paid: 'При оплате' }

function MotivationDetails({ employee, groups, snapshots, values, team, readOnly, onChange }) {
  const rates = detailingPercentageRules(employee, groups, snapshots, { team })
  const fixed = effectiveDetailingMotivation(employee, groups).filter(({ type }) => type !== 'percent')
  if (!rates.length && !fixed.length) return <span className="crm-badge neutral">По мотивации</span>
  return <>
    {rates.map((rule) => {
      const label = rates.length > 1 && payoutTriggers[rule.trigger] ? `Доля с работ, % · ${payoutTriggers[rule.trigger].toLowerCase()}` : 'Доля с работ, %'
      const value = values?.[rule.id] ?? rule.amount
      return <label className="crm-order-field" key={rule.id}>
        <span>{label}</span>
        <input type="number" min="0" max="100" step="0.01" inputMode="decimal" value={value}
          aria-label={`${label} — ${employee?.name ?? 'Сотрудник'}`} readOnly={readOnly}
          onChange={(event) => onChange(rule, event.target.value)}
          onBlur={(event) => { if (event.target.value === '') onChange(rule, null) }} />
      </label>
    })}
    {fixed.map(({ id, amount, basis }) => <span className="crm-badge neutral" key={id}>
      {basis === 'month' ? 'Фиксированный оклад' : `${money(amount)} за работы`}
    </span>)}
  </>
}
