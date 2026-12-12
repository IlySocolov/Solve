import { useEffect, useMemo, useRef, useState } from 'react'
import Hero from '../components/Hero.jsx'
import Icon from '../components/Icon.jsx'
import ConfirmActionProvider from '../components/ConfirmActionProvider.jsx'
import CrmSelect from '../components/CrmSelect.jsx'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import { useConfirmAction } from '../components/confirmAction.js'
import useDebouncedQuery from '../components/useDebouncedQuery.js'
import InventoryCountDialog from './InventoryCountDialog.jsx'
import InventoryReceiptDialog from './InventoryReceiptDialog.jsx'
import RecordRow from './RecordRow.jsx'
import { money } from './data.js'
import './inventory.css'

const kindLabels = { part: 'Запчасть', consumable: 'Расходный материал' }
const washKindLabels = { part: 'Товар', consumable: kindLabels.consumable }
const defaultUnit = 'шт.'
const unitLabels = {
  'шт.': 'Штука (шт.)', 'компл.': 'Комплект (компл.)', 'упак.': 'Упаковка (упак.)',
  'л': 'Литр (л)', 'мл': 'Миллилитр (мл)', 'кг': 'Килограмм (кг)', 'г': 'Грамм (г)',
  'м': 'Метр (м)', 'м²': 'Квадратный метр (м²)',
}
const movementTypes = {
  receipt: { label: 'Приход', tone: 'green', icon: 'download' },
  issue: { label: 'Списание', tone: 'amber', icon: 'arrowUpRight' },
  transfer: { label: 'Перемещение', tone: 'blue', icon: 'arrowRight' },
  order_issue: { label: 'Выдача по наряду', tone: 'amber' },
  order_return: { label: 'Возврат по наряду', tone: 'green' },
  order_reserve: { label: 'Резерв по наряду', tone: 'blue' },
  order_release: { label: 'Снятие резерва', tone: 'neutral' },
}
const serviceMovementTypes = {
  ...movementTypes,
  supplier_return: { label: 'Возврат поставщику', tone: 'amber' },
  inventory_count: { label: 'Инвентаризация', tone: 'blue' },
}
const washMovementLabels = {
  order_issue: 'Выдача по заказу', order_return: 'Возврат по заказу',
  order_reserve: 'Резерв по заказу', order_release: 'Снятие резерва',
}
const procurementStatuses = {
  ordered: { label: 'Заказано', tone: 'blue' },
  received: { label: 'Получено', tone: 'amber' },
  issued: { label: 'Выдано в работу', tone: 'green' },
  cancelled: { label: 'Отменено', tone: 'neutral' },
}
const searchKinds = { stock: 'product', movements: 'movement', procurements: 'procurement' }
const emptyRows = []
const productNameOrder = new Intl.Collator('ru', { numeric: true })

const quantityFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
const dateFormat = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short',
})

function matches(query, ...values) {
  return !query || values.some((value) => String(value ?? '').toLocaleLowerCase('ru-RU').includes(query))
}

function stockOf(balances, warehouseId) {
  const totals = new Map()
  for (const { warehouseId: source, productId, quantity, reservedQuantity = 0, costPrice, costTotal } of balances) {
    if (warehouseId && source !== warehouseId) continue
    const units = Math.round(quantity * 100)
    if (units <= 0) continue
    const stock = totals.get(productId) ?? { units: 0, reserved: 0, cost: 0 }
    stock.units += units
    stock.reserved += Math.round(reservedQuantity * 100)
    stock.cost += Math.round(costTotal == null ? units * (costPrice ?? 0) : costTotal * 100)
    totals.set(productId, stock)
  }
  return totals
}

function Select({ children, ...props }) {
  return (
    <span className="crm-field crm-select">
      <CrmSelect {...props}>{children}</CrmSelect>
      <Icon name="chevDown" size={15} />
    </span>
  )
}

function InventoryEditor({ editor, warehouses, products, balances, suppliers, unitLocked, wash, onSaveWarehouse, onSaveProduct, onMove, onDelete, onClose }) {
  const confirm = useConfirmAction()
  const dialog = useRef(null)
  const receiptPrices = useRef(new Map())
  const { mode, record } = editor
  const warehouseEditor = mode === 'warehouse'
  const productEditor = mode === 'product'
  const movementEditor = !warehouseEditor && !productEditor
  const receipt = mode === 'receipt'
  const washReceipt = receipt && wash
  const transfer = mode === 'transfer'
  const productLabels = wash ? washKindLabels : kindLabels
  const title = warehouseEditor ? (record ? 'Редактировать склад' : 'Новый склад')
    : productEditor ? (wash ? (record ? 'Редактировать товар' : 'Новый товар') : (record ? 'Редактировать позицию' : 'Новая позиция'))
      : movementTypes[mode].label
  const loadingLabel = warehouseEditor ? 'Сохранение склада'
    : productEditor ? 'Сохранение складской позиции' : 'Проведение складской операции'
  const initialUnit = record?.unit || defaultUnit
  const standardUnit = Object.hasOwn(unitLabels, initialUnit)
  const [fields, setFields] = useState({
    name: record?.name ?? '', sku: record?.sku ?? '', kind: record?.kind ?? 'part', price: record?.price ?? 0,
    unit: standardUnit ? initialUnit : 'custom', customUnit: standardUnit ? '' : initialUnit,
    warehouseId: editor.warehouseId ?? '', toWarehouseId: '', productId: '',
    quantity: '', costPrice: record?.costPrice ?? '', salePrice: '', supplier: '', supplierId: '', note: '',
  })
  const [pendingAction, setPendingAction] = useState('')
  const [error, setError] = useState('')
  const [operationId, setOperationId] = useState(null)
  const busy = Boolean(pendingAction)
  const deleting = pendingAction === 'delete'
  const sourceStocks = movementEditor ? stockOf(balances, fields.warehouseId) : new Map()
  const availableProducts = movementEditor
    ? products.filter(({ id }) => receipt || sourceStocks.get(id)?.units > sourceStocks.get(id)?.reserved || (operationId && id === fields.productId))
    : []
  const selectedStock = sourceStocks.get(fields.productId)
  const available = selectedStock ? (selectedStock.units - selectedStock.reserved) / 100 : 0
  const selectedProduct = availableProducts.find(({ id }) => id === fields.productId)
  const selectedUnit = selectedProduct ? selectedProduct.unit || defaultUnit : ''

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  function change(event) {
    const { name, value } = event.target
    if (String(fields[name]) === value) return
    setOperationId(null)
    setError('')
    if (receipt && name === 'productId') {
      const product = products.find(({ id }) => id === value)
      const remembered = receiptPrices.current.get(value)
      const costPrice = remembered?.costPrice ?? product?.costPrice ?? ''
      const salePrice = remembered?.salePrice ?? product?.price ?? ''
      setFields((previous) => ({ ...previous, productId: value, costPrice, salePrice }))
    } else if (!receipt && name === 'warehouseId') {
      setFields((previous) => ({
        ...previous, warehouseId: value, productId: '', quantity: '',
        toWarehouseId: previous.toWarehouseId === value ? '' : previous.toWarehouseId,
      }))
    } else {
      if (receipt && ['costPrice', 'salePrice'].includes(name)) {
        receiptPrices.current.set(fields.productId, { ...receiptPrices.current.get(fields.productId), [name]: value })
      }
      setFields((previous) => ({ ...previous, [name]: value }))
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    const name = fields.name.trim()
    if (!movementEditor && !name) {
      setError('Укажите название.')
      return
    }
    const unit = fields.unit === 'custom' ? fields.customUnit.trim() : fields.unit
    if (productEditor && !unit) {
      setError('Укажите единицу измерения.')
      return
    }

    const quantity = Number(fields.quantity)
    if (movementEditor && (!fields.productId || !(quantity > 0) || (!receipt && !operationId && quantity > available))) {
      setError('Выберите позицию и проверьте количество с учётом остатка на складе.')
      return
    }
    if (transfer && (!fields.toWarehouseId || fields.warehouseId === fields.toWarehouseId)) {
      setError('Выберите другой склад назначения.')
      return
    }
    setPendingAction('save')
    setError('')
    try {
      if (warehouseEditor) await onSaveWarehouse({ name }, record?.id)
      else if (productEditor) await onSaveProduct({
        name, sku: fields.sku.trim(), kind: fields.kind, price: Number(fields.price), unit,
        costPrice: fields.costPrice === '' ? null : Number(fields.costPrice),
      }, record?.id)
      else {
        const id = operationId ?? crypto.randomUUID()
        setOperationId(id)
        await onMove({
          operationId: id, type: mode, warehouseId: fields.warehouseId, productId: fields.productId, quantity,
          ...(transfer ? { toWarehouseId: fields.toWarehouseId } : {}),
          ...(receipt ? { costPrice: Number(fields.costPrice), supplier: fields.supplier.trim(), supplierId: fields.supplierId } : {}),
          ...(washReceipt ? { salePrice: Number(fields.salePrice) } : {}),
          note: fields.note.trim(),
        })
      }
      onClose()
    } catch (reason) {
      setError(reason.message || 'Не удалось сохранить. Попробуйте ещё раз.')
    } finally {
      setPendingAction('')
    }
  }

  async function remove() {
    if (busy || !onDelete) return
    const title = warehouseEditor ? 'Удалить склад?' : wash ? 'Удалить товар?' : 'Удалить складскую позицию?'
    if (!await confirm({ title, message: record.name, confirmLabel: 'Удалить', danger: true })) return
    setError('')
    setPendingAction('delete')
    try {
      await onDelete(record.id)
      onClose()
    } catch (reason) {
      setError(reason.message || 'Не удалось удалить запись. Попробуйте ещё раз.')
    } finally {
      setPendingAction('')
    }
  }

  return (
    <dialog className="crm-client-dialog crm-inventory-dialog" ref={dialog} aria-labelledby="inventory-editor-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
      <div className="crm-panel crm-client-dialog-content">
        <div className="crm-panel-heading">
          <h2 id="inventory-editor-title">{title}</h2>
          <button type="button" className="btn ghost crm-icon-control" aria-label="Закрыть" onClick={onClose} disabled={busy}><Icon name="close" size={18} /></button>
        </div>
        <form className="crm-inventory-form crm-loading-region" onSubmit={submit}>
          <fieldset disabled={busy}>
            {!movementEditor && (
              <label className="crm-inventory-field-wide">Название
                <input name="name" onChange={change} value={fields.name} maxLength={160} required autoFocus />
              </label>
            )}
            {productEditor && <>
              <label className="crm-inventory-field-wide">Артикул
                <input name="sku" onChange={change} value={fields.sku} maxLength={80} autoComplete="off" />
              </label>
              <label>Тип
                <Select name="kind" onChange={change} value={fields.kind} disabled={unitLocked}>
                  {Object.entries(productLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                </Select>
              </label>
              <label>Единица измерения
                <Select name="unit" onChange={change} value={fields.unit} disabled={unitLocked}>
                  {Object.entries(unitLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  <option value="custom">Своя единица</option>
                </Select>
                {unitLocked && <small>Тип и единица закреплены после первого движения.</small>}
              </label>
              {fields.unit === 'custom' && (
                <label className="crm-inventory-field-wide">Обозначение единицы
                  <input name="customUnit" onChange={change} value={fields.customUnit} maxLength={24} required disabled={unitLocked} />
                </label>
              )}
              <label>Закупочная цена за единицу
                <input type="number" inputMode="decimal" min="0" step="0.01" max="100000000"
                  name="costPrice" onChange={change} value={fields.costPrice} placeholder="Не указана" />
                <small>Подставляется при оформлении прихода.</small>
              </label>
              <label>Цена продажи
                <input type="number" inputMode="decimal" min="0" step="0.01" max="100000000" name="price" onChange={change} value={fields.price} required />
              </label>
            </>}
            {movementEditor && <>
              <label className={transfer ? undefined : 'crm-inventory-field-wide'}>{transfer ? 'Склад-отправитель' : 'Склад'}
                <Select name="warehouseId" value={fields.warehouseId} onChange={change} required>
                  {warehouses.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                </Select>
              </label>
              {transfer && (
                <label>Склад назначения
                  <Select name="toWarehouseId" value={fields.toWarehouseId} onChange={change} required>
                    <option value="">Выберите склад</option>
                    {warehouses.filter(({ id }) => id !== fields.warehouseId).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                  </Select>
                </label>
              )}
              <label className="crm-inventory-field-wide">{wash ? 'Товар' : 'Позиция'}
                <Select name="productId" value={fields.productId} onChange={change} required disabled={!availableProducts.length}>
                  <option value="">{availableProducts.length ? (wash ? 'Выберите товар' : 'Выберите позицию') : 'Нет позиций на складе'}</option>
                  {availableProducts.map(({ id, name, sku }) => <option key={id} value={id}>{sku ? `${name} · ${sku}` : name}</option>)}
                </Select>
              </label>
              <label className={receipt ? undefined : 'crm-inventory-field-wide'}>{selectedUnit ? `Количество (${selectedUnit})` : 'Количество'}
                <input type="number" inputMode="decimal" min="0.01" step="0.01"
                  max={receipt || operationId ? 1_000_000 : Math.min(1_000_000, available)} name="quantity" onChange={change} value={fields.quantity} required />
                {!receipt && selectedUnit && <small>На складе {quantityFormat.format(available)} {selectedUnit}</small>}
              </label>
              {receipt && <>
                <label>{selectedUnit ? `Закупочная цена за ${selectedUnit}` : 'Закупочная цена за единицу'}
                  <input type="number" inputMode="decimal" min="0" step="0.01" max="100000000"
                    name="costPrice" onChange={change} value={fields.costPrice} disabled={!fields.productId} required />
                </label>
                {washReceipt && <label>{selectedUnit ? `Цена продажи за ${selectedUnit}` : 'Цена продажи за единицу'}
                  <input type="number" inputMode="decimal" min="0" step="0.01" max="100000000"
                    name="salePrice" onChange={change} value={fields.salePrice} disabled={!fields.productId} required />
                </label>}
                {suppliers.length > 0 && <label className="crm-inventory-field-wide">Поставщик из справочника
                  <Select name="supplierId" onChange={change} value={fields.supplierId}>
                    <option value="">Ввести вручную</option>
                    {suppliers.map(({ id, name, inn }) => <option value={id} key={id}>{name}{inn ? ` · ${inn}` : ''}</option>)}
                  </Select>
                </label>}
                {!fields.supplierId && <label className="crm-inventory-field-wide">Поставщик
                  <input name="supplier" onChange={change} value={fields.supplier} maxLength={160} />
                </label>}
              </>}
              <label className="crm-inventory-field-wide">Комментарий
                <textarea name="note" onChange={change} value={fields.note} maxLength={2000} rows={3} />
              </label>
            </>}
          </fieldset>
          <CrmErrorNotice message={error} onDismiss={() => setError('')} />
          <div className="crm-inventory-form-actions">
            {onDelete && <button type="button" className="btn ghost" onClick={remove} disabled={busy} aria-haspopup="dialog">
              <Icon name="trash" size={17} />{deleting ? 'Удаляем…' : 'Удалить'}
            </button>}
            <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>Отмена</button>
            <button type="submit" className="btn solid" disabled={busy || (movementEditor && !availableProducts.length)}>
              {pendingAction === 'save' ? 'Сохраняем…' : movementEditor ? 'Провести' : 'Сохранить'}
            </button>
          </div>
          {busy && <CrmLoading mode="overlay" label={deleting ? 'Удаление' : loadingLabel} />}
        </form>
      </div>
    </dialog>
  )
}

function StockTable({ products, stocks, canManageCosts, wash, onEdit }) {
  const productLabels = wash ? washKindLabels : kindLabels
  return (
    <div className="crm-inventory-table-scroll" role="region" aria-label="Остатки по позициям" tabIndex={0}>
      <table className="crm-inventory-table crm-inventory-stock-table" role="table">
        <thead role="rowgroup"><tr role="row">
          <th scope="col" role="columnheader">{wash ? 'Товар' : 'Позиция'}</th><th scope="col" role="columnheader">Артикул</th><th scope="col" role="columnheader">Тип</th>
          <th scope="col" role="columnheader" className="crm-inventory-number">Остаток</th>
          <th scope="col" role="columnheader" className="crm-inventory-number">В резерве</th>
          <th scope="col" role="columnheader" className="crm-inventory-number">Доступно</th>
          {canManageCosts && <th scope="col" role="columnheader" className="crm-inventory-number">Себестоимость за ед.</th>}
          <th scope="col" role="columnheader" className="crm-inventory-number">Цена продажи</th>
          {onEdit && <th scope="col" role="columnheader"><span className="sr-only">Действия</span></th>}
        </tr></thead>
        <tbody role="rowgroup">{products.map((product) => {
          const stock = stocks.get(product.id)
          return (
            <RecordRow key={product.id} role="row" onActivate={onEdit ? () => onEdit(product) : undefined}>
              <th scope="row" role="rowheader">{product.name}</th>
              <td role="cell" data-label="Артикул">{product.sku || '—'}</td><td role="cell" data-label="Тип">{productLabels[product.kind]}</td>
              <td role="cell" data-label="Остаток" className="crm-inventory-number"><strong>{quantityFormat.format((stock?.units ?? 0) / 100)}</strong>{' '}
                <span className="crm-inventory-quantity-unit">{product.unit || defaultUnit}</span></td>
              <td role="cell" data-label="В резерве" className="crm-inventory-number">{quantityFormat.format((stock?.reserved ?? 0) / 100)}</td>
              <td role="cell" data-label="Доступно" className="crm-inventory-number"><strong>{quantityFormat.format(stock ? (stock.units - stock.reserved) / 100 : 0)}</strong></td>
              {canManageCosts && <td role="cell" data-label="Себестоимость за ед." className="crm-inventory-number">{stock ? money(stock.cost / stock.units) : '—'}</td>}
              <td role="cell" data-label="Цена продажи" className="crm-inventory-number">{money(product.price)}</td>
              {onEdit && <td role="cell" className="crm-inventory-table-actions"><button type="button" className="btn ghost crm-inventory-icon" title={wash ? 'Редактировать товар' : 'Редактировать позицию'}
                aria-label={`Редактировать ${wash ? 'товар' : 'позицию'} «${product.name}»`} onClick={() => onEdit(product)}><Icon name="pencil" size={16} /></button></td>}
            </RecordRow>
          )
        })}</tbody>
      </table>
    </div>
  )
}

function MovementTable({ movements, warehouses, products, selectedWarehouse, canManageCosts, wash, onOpenOrder, onOpenReceipt }) {
  const types = wash ? movementTypes : serviceMovementTypes
  return (
    <div className="crm-inventory-table-scroll" role="region" aria-label="Журнал складских движений" tabIndex={0}>
      <table className="crm-inventory-table crm-inventory-movement-table" role="table">
        <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Дата</th><th scope="col" role="columnheader">Операция</th>
          <th scope="col" role="columnheader">{wash ? 'Товар' : 'Позиция'}</th><th scope="col" role="columnheader">Склад</th>
          <th scope="col" role="columnheader" className="crm-inventory-number">Количество</th>
          {canManageCosts && <th scope="col" role="columnheader" className="crm-inventory-number">Себестоимость за ед.</th>}
          {wash && <th scope="col" role="columnheader" className="crm-inventory-number">Продажа за ед.</th>}
          <th scope="col" role="columnheader">Примечание</th></tr></thead>
        <tbody role="rowgroup">{movements.map((movement) => {
          const { type, warehouseId, toWarehouseId, productId, quantity, unit, costPrice, costTotal, salePrice,
            supplier, note, orderId, orderNumber, createdAt } = movement
          const { label, tone } = types[type] ?? { label: type, tone: 'neutral' }
          const orderLabel = (wash ? 'Заказ № ' : 'Наряд № ') + orderNumber
          const product = products.get(productId)
          const source = warehouses.get(warehouseId)?.name ?? '—'
          const target = warehouses.get(toWarehouseId)?.name
          const plus = ['receipt', 'order_return'].includes(type) || (type === 'transfer' && toWarehouseId === selectedWarehouse)
            || (type === 'inventory_count' && movement.quantityDelta > 0)
          const minus = ['issue', 'order_issue', 'supplier_return'].includes(type) || (type === 'transfer' && warehouseId === selectedWarehouse)
            || (type === 'inventory_count' && movement.quantityDelta < 0)
          const openOrder = orderNumber && orderId && onOpenOrder ? () => onOpenOrder(orderId) : undefined
          const receipt = type === 'receipt' ? movement.id : movement.receiptId
          const openReceipt = onOpenReceipt && receipt ? (event) => {
            const target = event.currentTarget
            const button = target.matches('button') ? target : target.querySelector('.crm-inventory-receipt-link')
            button?.focus({ preventScroll: true })
            onOpenReceipt(receipt)
          } : undefined
          const productName = product?.name ?? '—'
          return (
            <RecordRow key={movement.id} role="row" onActivate={openReceipt ?? openOrder}>
              <td role="cell" data-label="Дата" className="crm-inventory-date"><time dateTime={createdAt}>{dateFormat.format(new Date(createdAt))}</time></td>
              <td role="cell" data-label="Операция"><span className={`crm-badge ${tone}`}>{wash ? washMovementLabels[type] ?? label : label}</span></td>
              <th scope="row" role="rowheader">{openReceipt
                ? <button type="button" className="crm-inventory-receipt-link" onClick={openReceipt} aria-haspopup="dialog"
                  aria-label={`${type === 'receipt' ? 'Открыть приход' : 'Открыть возврат поставщику'} · ${productName}`}>{productName}</button>
                : productName}{product?.sku && <small>{product.sku}</small>}</th>
              <td role="cell" data-label="Склад">{source}{target && <span className="crm-inventory-transfer"><Icon name="arrowRight" size={14} />{target}</span>}</td>
              <td role="cell" data-label="Количество" className="crm-inventory-number">{plus ? '+' : minus ? '−' : ''}{quantityFormat.format(quantity)}{' '}
                <span className="crm-inventory-quantity-unit">{unit || product?.unit || defaultUnit}</span></td>
              {canManageCosts && <td role="cell" data-label="Себестоимость за ед." className="crm-inventory-number">
                {costPrice == null ? '—' : money(costPrice)}{costTotal != null && <small>Всего {money(costTotal)}</small>}
              </td>}
              {wash && <td role="cell" data-label="Продажа за ед." className="crm-inventory-number">{salePrice == null ? '—' : money(salePrice)}</td>}
              <td role="cell" data-label="Примечание" className="crm-inventory-movement-note">
                {orderNumber && (openOrder
                  ? <button type="button" className="crm-inventory-order-link" onClick={openOrder}>{orderLabel}</button>
                  : <strong>{orderLabel}</strong>)}
                {supplier && <span>{supplier}</span>}
                {note && <span>{note}</span>}
                {!orderNumber && !supplier && !note && '—'}
              </td>
            </RecordRow>
          )
        })}</tbody>
      </table>
    </div>
  )
}

function ProcurementTable({ entries, canManageCosts, onOpenOrder }) {
  return (
    <div className="crm-inventory-table-scroll" role="region" aria-label="Журнал закупок по нарядам" tabIndex={0}>
      <table className="crm-inventory-table crm-inventory-movement-table" role="table">
        <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Изменение</th><th scope="col" role="columnheader">Наряд</th>
          <th scope="col" role="columnheader">Позиция</th><th scope="col" role="columnheader">Поставщик</th>
          <th scope="col" role="columnheader">Ожидается</th><th scope="col" role="columnheader">Статус</th>
          <th scope="col" role="columnheader" className="crm-inventory-number">Количество</th>
          {canManageCosts && <th scope="col" role="columnheader" className="crm-inventory-number">Закупка за ед.</th>}
          <th scope="col" role="columnheader" className="crm-inventory-number">Продажа за ед.</th>
          {canManageCosts && <th scope="col" role="columnheader" className="crm-inventory-number">Маржа до скидки</th>}
        </tr></thead>
        <tbody role="rowgroup">{entries.map((entry) => {
          const { id, createdAt, actorName, name, orderId, orderNumber, expectedDate, status, event,
            supplier, quantity, costPrice, salePrice } = entry
          const { label, tone } = procurementStatuses[status] ?? { label: status, tone: 'neutral' }
          const openOrder = orderId && onOpenOrder ? () => onOpenOrder(orderId) : undefined
          return <RecordRow key={id} role="row" onActivate={openOrder}>
            <td role="cell" data-label="Изменение" className="crm-inventory-date"><time dateTime={createdAt}>{dateFormat.format(new Date(createdAt))}</time>
              {actorName && <small>{actorName}</small>}{event === 'updated' && <small>Изменены данные</small>}
            </td>
            <td role="cell" data-label="Наряд">{openOrder
              ? <button type="button" className="crm-inventory-order-link" onClick={openOrder}>№ {orderNumber}</button>
              : <strong>№ {orderNumber}</strong>}</td>
            <th scope="row" role="rowheader">{name}</th><td role="cell" data-label="Поставщик">{supplier || '—'}</td>
            <td role="cell" data-label="Ожидается">{expectedDate ? <time dateTime={expectedDate}>{expectedDate.split('-').reverse().join('.')}</time> : '—'}</td>
            <td role="cell" data-label="Статус"><span className={`crm-badge ${tone}`}>{label}</span></td>
            <td role="cell" data-label="Количество" className="crm-inventory-number">{quantityFormat.format(quantity)}</td>
            {canManageCosts && <td role="cell" data-label="Закупка за ед." className="crm-inventory-number">{costPrice == null ? '—' : money(costPrice)}</td>}
            <td role="cell" data-label="Продажа за ед." className="crm-inventory-number">{money(salePrice)}</td>
            {canManageCosts && <td role="cell" data-label="Маржа до скидки" className="crm-inventory-number">
              {costPrice == null || status === 'cancelled' ? '—'
                : money((Math.round(salePrice * quantity * 100) - Math.round(costPrice * quantity * 100)) / 100)}
            </td>}
          </RecordRow>
        })}</tbody>
      </table>
    </div>
  )
}

export default function InventoryPage({ inventory, organizations = [], enterprise = 'service', detailing = false,
  onSaveWarehouse, onSaveProduct, onDeleteWarehouse, onDeleteProduct, onMove, onOpenOrder, onSupplierReturn, onInventoryCount,
  canManage = true, canManageCosts = true, section: tab = 'stock', onSectionChange, searchTarget }) {
  const wash = enterprise === 'wash'
  const inlineAddProduct = wash || detailing
  const [warehouseId, setWarehouseId] = useState(() => searchTarget?.kind === 'warehouse' ? searchTarget.id : '')
  const [query, setQuery] = useState('')
  const [selection, setSelection] = useState(() => searchTarget?.kind === searchKinds[tab] ? searchTarget : null)
  const [movementType, setMovementType] = useState('')
  const [procurementStatus, setProcurementStatus] = useState('')
  const [editor, setEditor] = useState(null)
  const [receiptId, setReceiptId] = useState(null)
  const [inventoryCount, setInventoryCount] = useState(false)
  const { warehouses = emptyRows, products = emptyRows, balances = emptyRows, movements = emptyRows,
    procurements = emptyRows, supplierReturns = emptyRows, defaultWarehouseId } = inventory ?? {}
  const byWarehouse = useMemo(() => new Map(warehouses.map((warehouse) => [warehouse.id, warehouse])), [warehouses])
  const byProduct = useMemo(() => new Map(products.map((product) => [product.id, product])), [products])
  const canOpenReceipt = !wash && canManageCosts
  const selectedReceipt = receiptId && canOpenReceipt
    ? movements.find(({ id, type }) => id === receiptId && type === 'receipt') : null
  const warehouse = byWarehouse.get(warehouseId)
  const activeWarehouse = warehouse?.id ?? ''
  const stocks = useMemo(() => stockOf(balances, activeWarehouse), [balances, activeWarehouse])
  const exact = selection?.kind === searchKinds[tab] ? selection : null
  const movement = exact?.kind === 'movement' ? movements.find(({ id }) => id === exact.id) : undefined
  const procurement = exact?.kind === 'procurement' ? procurements.find(({ id }) => id === exact.id) : undefined
  const product = exact?.kind === 'product' ? byProduct.get(exact.id) : byProduct.get(movement?.productId)
  const searchValue = exact
    ? (product?.name || procurement?.name || (movement?.orderNumber != null ? String(movement.orderNumber) : '') || exact.query || '')
    : query
  const [searchQuery, pending, applyQuery] = useDebouncedQuery(query.trim())
  const visible = useMemo(() => {
    const filter = searchQuery.toLocaleLowerCase('ru-RU')
    if (tab === 'stock') {
      return products.filter(({ id, name, sku }) => exact ? id === exact.id : matches(filter, name, sku))
        .sort((first, second) => productNameOrder.compare(first.name, second.name))
    }
    if (tab === 'movements') {
      return movements.filter(({ id, type, warehouseId, toWarehouseId, productId, supplier, note, orderNumber }) => (
        (!movementType || type === movementType) && (!activeWarehouse || warehouseId === activeWarehouse || toWarehouseId === activeWarehouse) &&
        (exact ? id === exact.id : matches(filter, byProduct.get(productId)?.name, byProduct.get(productId)?.sku, supplier, note, orderNumber))
      )).sort((first, second) => Date.parse(second.createdAt) - Date.parse(first.createdAt))
    }
    return procurements.filter(({ id, status, name, supplier, orderNumber }) => (
      (!procurementStatus || status === procurementStatus) &&
      (exact ? id === exact.id : matches(filter, name, supplier, orderNumber))
    ))
  }, [searchQuery, tab, products, movements, procurements, movementType, procurementStatus, activeWarehouse, byProduct, exact])
  const hasFreeStock = useMemo(() => Array.from(stocks.values()).some(({ units, reserved }) => units > reserved), [stocks])
  const deleteRecord = canManage && editor?.record && (editor.mode === 'warehouse' ? onDeleteWarehouse : onDeleteProduct)

  function changeQuery(value) {
    setSelection(null)
    setQuery(value)
  }

  function openMovement(mode) {
    let preferred = byWarehouse.get(defaultWarehouseId)?.id
    if (!activeWarehouse && mode !== 'receipt' && !balances.some((row) => row.warehouseId === preferred && (row.availableQuantity ?? row.quantity) > 0)) {
      preferred = balances.find((row) => (row.availableQuantity ?? row.quantity) > 0)?.warehouseId
    }
    setEditor({ mode, warehouseId: activeWarehouse || preferred || warehouses[0]?.id })
  }

  async function removeRecord(id) {
    await deleteRecord(id)
    if (editor.mode === 'warehouse' && warehouseId === id) setWarehouseId('')
    if (selection?.kind === 'product' && selection.id === id) changeQuery('')
  }

  const addProduct = canManage && <button type="button" className="btn solid" onClick={() => setEditor({ mode: 'product' })}>
    <Icon name="plus" size={17} />{wash ? 'Добавить товар' : 'Добавить позицию'}
  </button>

  return (
    <div className="crm-inventory" data-inventory-enterprise={enterprise}>
      <Hero title="Склад" actions={!inlineAddProduct && addProduct} />
      <section className="crm-panel crm-inventory-panel" aria-label={tab === 'stock' ? 'Складские остатки' : tab === 'movements' ? 'Складские движения' : 'Закупки по нарядам'}>
        <div className="crm-inventory-toolbar">
          <div className="crm-segments crm-inventory-tabs" role="group" aria-label="Раздел склада">
            <button type="button" aria-pressed={tab === 'stock'} onClick={() => onSectionChange('stock')}>Остатки</button>
            <button type="button" aria-pressed={tab === 'movements'} onClick={() => onSectionChange('movements')}>Движения</button>
            {!wash && <button type="button" aria-pressed={tab === 'procurements'} onClick={() => onSectionChange('procurements')}>Закупки</button>}
          </div>
          {canManage && (tab !== 'procurements' || detailing) && <div className="crm-inventory-operations" role="group" aria-label="Складские операции">
            {inlineAddProduct && addProduct}
            {tab !== 'procurements' && ['receipt', 'issue', 'transfer'].map((type) => {
              const { label, icon } = movementTypes[type]
              const disabled = !warehouses.length || !products.length || (type !== 'receipt' && !hasFreeStock) || (type === 'transfer' && warehouses.length < 2)
              return <button type="button" className={type === 'receipt' ? 'btn solid' : 'btn ghost'} key={type}
                onClick={() => openMovement(type)} disabled={disabled}><Icon name={icon} size={17} />{label}</button>
            })}
            {!wash && onInventoryCount && tab !== 'procurements' && <button type="button" className="btn ghost"
              onClick={(event) => {
                event.currentTarget.focus({ preventScroll: true })
                setInventoryCount(true)
              }} disabled={!warehouses.length || !products.length}><Icon name="checkDouble" size={17} />Инвентаризация</button>}
          </div>}
        </div>
        <div className="crm-inventory-filters">
          {tab !== 'procurements' && <div className="crm-inventory-warehouse-filter">
            <Select aria-label="Склад" value={activeWarehouse} onChange={(event) => setWarehouseId(event.target.value)}>
              <option value="">Все склады</option>
              {warehouses.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </Select>
            {warehouse && canManage && onSaveWarehouse && <button type="button" className="btn ghost crm-inventory-icon" aria-label="Редактировать склад" title="Редактировать склад"
              onClick={() => setEditor({ mode: 'warehouse', record: warehouse })}><Icon name="pencil" size={17} /></button>}
          </div>}
          {tab === 'movements' && (
            <Select aria-label="Операция" value={movementType} onChange={(event) => setMovementType(event.target.value)}>
              <option value="">Все операции</option>
              {Object.entries(wash ? movementTypes : serviceMovementTypes).map(([id, { label }]) =>
                <option value={id} key={id}>{wash ? washMovementLabels[id] ?? label : label}</option>)}
            </Select>
          )}
          {tab === 'procurements' && (
            <Select aria-label="Статус закупки" value={procurementStatus} onChange={(event) => setProcurementStatus(event.target.value)}>
              <option value="">Все статусы</option>
              {Object.entries(procurementStatuses).map(([id, { label }]) => <option value={id} key={id}>{label}</option>)}
            </Select>
          )}
          <label className="crm-field crm-search">
            <Icon name="search" size={17} />
            <input type="search" aria-label="Поиск по складу" aria-busy={pending}
              placeholder={tab === 'stock' ? 'Название или артикул' : (wash ? 'Товар, поставщик или № заказа' : 'Позиция, поставщик или № наряда')}
              value={searchValue} onChange={(event) => changeQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing || !pending) return
                event.preventDefault()
                applyQuery()
              }} />
          </label>
          {exact && <button type="button" className="btn ghost" onClick={() => changeQuery('')}>Сбросить поиск</button>}
        </div>
        {pending ? <CrmLoading label="Поиск по складу" /> : tab === 'stock'
          ? (visible.length
            ? <StockTable products={visible} stocks={stocks} canManageCosts={canManageCosts} wash={wash}
              onEdit={canManage ? (record) => setEditor({ mode: 'product', record }) : undefined} />
            : <p className="crm-empty">{products.length ? 'По запросу ничего не найдено.' : 'Складских позиций пока нет.'}</p>)
          : tab === 'movements' ? (visible.length
            ? <MovementTable movements={visible} warehouses={byWarehouse} products={byProduct}
              selectedWarehouse={activeWarehouse} canManageCosts={canManageCosts} wash={wash} onOpenOrder={onOpenOrder}
              onOpenReceipt={canOpenReceipt ? setReceiptId : undefined} />
            : <p className="crm-empty">{movements.length ? 'Движения по выбранным условиям не найдены.' : 'Складских движений пока нет.'}</p>)
            : (visible.length
              ? <ProcurementTable entries={visible} canManageCosts={canManageCosts} onOpenOrder={onOpenOrder} />
              : <p className="crm-empty">{procurements.length ? 'Закупки по выбранным условиям не найдены.' : 'Закупки добавляются из запчастей и расходников в наряде.'}</p>)}
      </section>
      {editor && <ConfirmActionProvider><InventoryEditor editor={editor} warehouses={warehouses} products={products} balances={balances} wash={wash}
        suppliers={organizations.filter(({ kinds }) => kinds.includes('supplier'))}
        unitLocked={editor.mode === 'product' && Boolean(editor.record && movements.some(({ productId }) => productId === editor.record.id))}
        onSaveWarehouse={onSaveWarehouse} onSaveProduct={onSaveProduct} onMove={onMove}
        onDelete={deleteRecord ? removeRecord : undefined} onClose={() => setEditor(null)} /></ConfirmActionProvider>}
      {selectedReceipt && <InventoryReceiptDialog key={selectedReceipt.id} receipt={selectedReceipt}
        product={byProduct.get(selectedReceipt.productId)} warehouse={byWarehouse.get(selectedReceipt.warehouseId)}
        balance={balances.find((row) => row.productId === selectedReceipt.productId && row.warehouseId === selectedReceipt.warehouseId)}
        returns={supplierReturns.filter((record) => record.receiptId === selectedReceipt.id)
          .sort((first, second) => Date.parse(second.createdAt) - Date.parse(first.createdAt))}
        onReturn={canManage ? onSupplierReturn : undefined} onClose={() => setReceiptId(null)} />}
      {inventoryCount && onInventoryCount && <InventoryCountDialog warehouses={warehouses}
        defaultWarehouseId={activeWarehouse || (byWarehouse.has(defaultWarehouseId) ? defaultWarehouseId : warehouses[0]?.id)}
        products={products} balances={balances} onSubmit={onInventoryCount} onClose={() => setInventoryCount(false)} />}
    </div>
  )
}
