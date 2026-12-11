import { useEffect, useId, useMemo, useRef, useState } from 'react'
import CrmSelect from '../components/CrmSelect.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import Icon from '../components/Icon.jsx'
import useDebouncedQuery from '../components/useDebouncedQuery.js'
import { washLineCents } from '../../shared/wash-checkout.mjs'
import { money } from './data.js'
import './order-stock-browser.css'

const unitsPerItem = 100
const kindLabels = { part: 'Запчасть', consumable: 'Расходный материал' }
const washKindLabels = { part: 'Товар', consumable: kindLabels.consumable }
const decimalQuantity = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
const stockNameOrder = new Intl.Collator('ru', { numeric: true })

function stockKey(warehouseId, productId) {
  return warehouseId + '/' + productId
}

function normalized(value) {
  return value.toLocaleLowerCase('ru-RU').replaceAll('ё', 'е')
}

function searchTerms(value) {
  return normalized(value).trim().split(/\s+/).filter(Boolean)
}

function matches(product, terms) {
  if (!terms.length) return true
  const text = normalized([product.name, product.sku].filter(Boolean).join(' '))
  return terms.every((term) => text.includes(term))
}

function availableUnits(balance) {
  return Math.max(0, Math.round((balance.available ?? balance.availableQuantity ?? balance.quantity ?? 0) * unitsPerItem))
}

function quantityUnits(value) {
  const scaled = Number(value) * unitsPerItem
  const units = Math.round(scaled)
  return Number.isSafeInteger(units) && units > 0 && Math.abs(scaled - units) < 0.000001 ? units : null
}

function stockQuantity(units, product) {
  return decimalQuantity.format(units / unitsPerItem) + ' ' + (product.unit || 'шт.')
}

function stockRows({ warehouses, products, balances }) {
  const warehousesById = new Map(warehouses.map((warehouse) => [warehouse.id, warehouse]))
  const productsById = new Map(products.map((product) => [product.id, product]))
  return balances.flatMap((balance) => {
    const warehouse = warehousesById.get(balance.warehouseId)
    const product = productsById.get(balance.productId)
    return warehouse && product ? [{
      key: stockKey(warehouse.id, product.id), warehouse, product, available: availableUnits(balance), costPrice: balance.costPrice,
    }] : []
  })
}

function visibleRows(rows, inventory, warehouseId, kind, presence, query) {
  const terms = searchTerms(query)
  const warehouse = inventory.warehouses.find(({ id }) => id === warehouseId)
  const inWarehouse = warehouse ? rows.filter((row) => row.warehouse.id === warehouse.id) : rows
  const all = presence === 'available' ? inWarehouse : [...inWarehouse]
  if (presence !== 'available') {
    const present = new Set(inWarehouse.map(({ product }) => product.id))
    for (const product of inventory.products) {
      if (!present.has(product.id)) {
        all.push({ key: stockKey(warehouseId || '', product.id), warehouse, product, available: 0, costPrice: null })
      }
    }
  }
  return all.filter(({ product, available }) => (
    (!kind || product.kind === kind) && (presence === 'all' || (presence === 'available' ? available > 0 : available === 0)) &&
    matches(product, terms)
  )).sort((first, second) => stockNameOrder.compare(first.product.name, second.product.name) ||
    stockNameOrder.compare(first.warehouse?.name ?? '', second.warehouse?.name ?? ''))
}

function Filters({ inventory, query, warehouse, kind, presence, labels, onQuery, onWarehouse, onKind, onPresence, searchRef }) {
  return (
    <div className="crm-order-stock-filters">
      <label className="crm-field crm-search">
        <Icon name="search" size={17} />
        <input ref={searchRef} type="search" aria-label="Поиск по складу" placeholder="Название или артикул" autoComplete="off"
          value={query} onChange={(event) => onQuery(event.target.value)} />
      </label>
      <label>Склад
        <span className="crm-field crm-select">
          <CrmSelect value={warehouse} onChange={(event) => onWarehouse(event.target.value)}>
            <option value="">Все склады</option>
            {inventory.warehouses.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </CrmSelect>
          <Icon name="chevDown" size={15} />
        </span>
      </label>
      <label>Тип позиции
        <span className="crm-field crm-select">
          <CrmSelect value={kind} onChange={(event) => onKind(event.target.value)}>
            <option value="">Все типы</option>
            {Object.entries(labels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </CrmSelect>
          <Icon name="chevDown" size={15} />
        </span>
      </label>
      <label>Наличие
        <span className="crm-field crm-select">
          <CrmSelect value={presence} onChange={(event) => onPresence(event.target.value)}>
            <option value="available">В наличии</option>
            <option value="all">Все позиции</option>
            <option value="unavailable">Нет в наличии</option>
          </CrmSelect>
          <Icon name="chevDown" size={15} />
        </span>
      </label>
    </div>
  )
}

function ProductsTable({ rows, emptyMessage, basket, onAdd, canManageCosts, labels }) {
  if (!rows.length) return <p className="crm-empty" role="status">{emptyMessage}</p>
  return (
    <div className="crm-order-stock-table-scroll" role="region" aria-label="Позиции на складе" tabIndex={0}>
      <table className="crm-order-stock-table" role="table">
        <colgroup>
          <col />
          <col className="crm-order-stock-col-quantity" />
          <col className="crm-order-stock-col-warehouse" />
          {canManageCosts && <col className="crm-order-stock-col-cost" />}
          <col className="crm-order-stock-col-price" />
          <col className="crm-order-stock-col-add" />
        </colgroup>
        <thead role="rowgroup"><tr role="row">
          <th scope="col">Позиция</th>
          <th scope="col" className="crm-order-stock-number">Доступно</th>
          <th scope="col">Склад</th>
          {canManageCosts && <th scope="col" className="crm-order-stock-number">Себестоимость за ед.</th>}
          <th scope="col" className="crm-order-stock-number">Цена продажи</th>
          <th scope="col"><span className="sr-only">Добавить</span></th>
        </tr></thead>
        <tbody role="rowgroup">{rows.map((row) => {
          const { key, product, warehouse, available, costPrice } = row
          const selectedUnits = quantityUnits(basket.get(key)?.quantity) ?? 0
          return (
            <tr key={key} role="row">
              <th scope="row">
                <strong>{product.name}</strong>
                <small>{[product.sku, labels[product.kind]].filter(Boolean).join(' · ')}</small>
              </th>
              <td className="crm-order-stock-available crm-order-stock-number" data-label="Доступно">
                <span>{available ? stockQuantity(available, product) : <span className="crm-badge neutral">Нет в наличии</span>}</span>
                <small className="crm-order-stock-picked" aria-hidden={!selectedUnits}>
                  {selectedUnits > 0 ? `Выбрано ${stockQuantity(selectedUnits, product)}` : ''}
                </small>
              </td>
              <td className="crm-order-stock-warehouse" data-label="Склад">{warehouse?.name || '—'}</td>
              {canManageCosts && <td className="crm-order-stock-cost crm-order-stock-number" data-label="Себестоимость">{costPrice == null ? '—' : money(costPrice)}</td>}
              <td className="crm-order-stock-price crm-order-stock-number" data-label="Цена продажи">{money(product.price)}</td>
              <td className="crm-order-stock-action">
                <button type="button" className="crm-order-stock-add" aria-label={`Добавить ${product.name}${warehouse ? ' · ' + warehouse.name : ''}`}
                  title="Добавить позицию" disabled={available <= selectedUnits} onClick={() => onAdd(row)}>
                  <Icon name="plus" size={18} />
                </button>
              </td>
            </tr>
          )
        })}</tbody>
      </table>
    </div>
  )
}

function Selection({ entries, onQuantity, onRemove, titleId }) {
  return (
    <section className="crm-order-stock-selection" aria-labelledby={titleId}>
      <h3 id={titleId} aria-live="polite">Выбрано <span>{entries.length}</span></h3>
      {entries.length ? (
        <ul className="crm-order-stock-selection-list" aria-label="Выбранные складские позиции">
          {entries.map(({ row, quantity, invalid }) => {
            const { key, product, warehouse, available } = row
            return (
              <li key={key}>
                <span className="crm-order-stock-item-name"><strong>{product.name}</strong><small>{warehouse.name}</small></span>
                <label className="crm-order-stock-item-quantity">
                  <span className="sr-only">Количество {product.name} · {warehouse.name}</span>
                  <input type="number" inputMode="decimal" min="0.01" max={available / unitsPerItem} step="0.01"
                    value={quantity} aria-invalid={invalid} onChange={(event) => onQuantity(key, event.target.value)} />
                  <span aria-hidden="true">{product.unit || 'шт.'}</span>
                </label>
                <button type="button" className="crm-order-stock-dismiss" aria-label={`Убрать ${product.name} · ${warehouse.name}`}
                  title="Убрать позицию" onClick={() => onRemove(key)}><Icon name="close" size={17} /></button>
                {invalid && <small className="crm-order-stock-quantity-error" role="status">
                  {available > 0 ? `Укажите от 0,01 до ${stockQuantity(available, product)}` : 'Позиция больше не доступна на этом складе.'}
                </small>}
              </li>
            )
          })}
        </ul>
      ) : <p className="crm-empty">Добавьте позиции из списка.</p>}
    </section>
  )
}

export default function OrderStockBrowser({ inventory, initialQuery = '', onClose, onConfirm, canManageCosts = true, enterprise = 'service',
  compact = false, sale }) {
  const dialog = useRef(null)
  const title = useRef(null)
  const search = useRef(null)
  const id = useId()
  const rows = useMemo(() => stockRows(inventory), [inventory])
  const [query, setQuery] = useState(initialQuery)
  const [warehouse, setWarehouse] = useState(() => {
    const preferred = inventory.defaultWarehouseId
    const terms = searchTerms(initialQuery)
    return rows.some((row) => row.warehouse.id === preferred && row.available > 0 && matches(row.product, terms)) ? preferred : ''
  })
  const [kind, setKind] = useState('')
  const [presence, setPresence] = useState('available')
  const [basket, setBasket] = useState(() => new Map())
  const [searchQuery, pending, applyQuery] = useDebouncedQuery(query.trim())
  const shownRows = useMemo(() => visibleRows(rows, inventory, warehouse, kind, presence, searchQuery),
    [rows, inventory, warehouse, kind, presence, searchQuery])
  const rowByKey = useMemo(() => new Map(rows.map((row) => [row.key, row])), [rows])
  const entries = [...basket.values()].map(({ row: previous, quantity }) => {
    const row = rowByKey.get(previous.key) ?? { ...previous, available: 0 }
    const units = quantityUnits(quantity)
    return { row, quantity, units, invalid: !units || units > row.available }
  })
  let saleTotal = 0
  let saleError = ''
  if (sale && entries.length) {
    saleTotal = entries.reduce((sum, { row, units }) =>
      sum + washLineCents({ price: row.product.price, quantity: (units ?? 0) / unitsPerItem }), 0)
    if (entries.length > 100) saleError = 'В продаже может быть до 100 позиций.'
    else if (entries.some(({ row }) => !Number.isFinite(row.product.price) || row.product.price <= 0)) {
      saleError = 'Для каждого выбранного товара укажите цену продажи на складе.'
    } else if (saleTotal === 0 && entries.every(({ invalid }) => !invalid)) {
      saleError = 'Увеличьте количество товара, чтобы сумма продажи была больше нуля.'
    }
  }
  const busy = sale?.busy === true
  const cannotConfirm = busy || !entries.length || Boolean(saleError) || entries.some(({ invalid }) => invalid)
  const wash = enterprise === 'wash'
  const labels = wash ? washKindLabels : kindLabels

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    if (compact) title.current.focus({ preventScroll: true })
    else if (!wash) search.current.focus()
    return () => element.close()
  }, [compact, wash])

  function add(row) {
    setBasket((previous) => {
      const current = quantityUnits(previous.get(row.key)?.quantity) ?? 0
      if (row.available <= current) return previous
      const units = Math.min(row.available, current + unitsPerItem)
      return new Map(previous).set(row.key, { row, quantity: String(units / unitsPerItem) })
    })
  }

  function changeQuantity(key, quantity) {
    setBasket((previous) => new Map(previous).set(key, { ...previous.get(key), quantity }))
  }

  function remove(key) {
    setBasket((previous) => {
      const next = new Map(previous)
      next.delete(key)
      return next
    })
  }

  function close() {
    if (!busy) onClose()
  }

  function confirm() {
    if (cannotConfirm) return
    onConfirm(entries.map(({ row: { product, warehouse, costPrice }, units }) => ({
      kind: product.kind, name: product.name, price: product.price, ...(canManageCosts ? { costPrice: costPrice ?? null } : {}),
      stockProductId: product.id, stockWarehouseId: warehouse.id, unit: product.unit || 'шт.', quantity: units / unitsPerItem,
    })))
  }

  function handleKey(event) {
    event.stopPropagation()
    if (event.nativeEvent.isComposing || event.defaultPrevented) return
    if (event.key === 'Escape' && !event.target.closest('select')) {
      event.preventDefault()
      close()
    } else if (event.key === 'Enter' && event.target.matches('input')) {
      event.preventDefault()
      if (pending && event.target === search.current) applyQuery()
    }
  }

  return (
    <dialog ref={dialog} className="crm-order-stock-browser" data-stock-enterprise={enterprise}
      data-stock-layout={compact ? 'compact' : undefined} aria-labelledby={id + '-title'}
      aria-busy={sale ? busy : undefined} data-wash-update-blocked={sale ? true : undefined}
      onKeyDown={handleKey} onClick={(event) => event.stopPropagation()}
      onCancel={(event) => { event.preventDefault(); event.stopPropagation(); close() }}>
      <header className="crm-order-stock-header">
        <h2 ref={title} tabIndex={compact ? -1 : undefined} id={id + '-title'}>
          {sale ? 'Продажа со склада' : wash ? 'Товары со склада' : 'Со склада'}
        </h2>
        <button type="button" className="crm-order-stock-dismiss" aria-label="Закрыть склад" disabled={busy} onClick={close}>
          <Icon name="close" size={20} />
        </button>
      </header>
      <div className="crm-order-stock-workspace" inert={busy || undefined}>
        <section className="crm-order-stock-catalog" aria-label="Склад">
          <Filters inventory={inventory} query={query} warehouse={warehouse} kind={kind} presence={presence} searchRef={search} labels={labels}
            onQuery={setQuery} onWarehouse={setWarehouse} onKind={setKind} onPresence={setPresence} />
          {pending ? <CrmLoading label="Поиск позиций на складе" /> :
            <ProductsTable rows={shownRows} basket={basket} onAdd={add} canManageCosts={canManageCosts} labels={labels}
              emptyMessage={inventory.products.length ? 'Подходящих позиций не найдено.' : 'На складе пока нет позиций.'} />}
        </section>
        {(!compact || entries.length > 0) && <Selection entries={entries}
          onQuantity={changeQuantity} onRemove={remove} titleId={id + '-selected'} />}
      </div>
      <footer className="crm-order-stock-footer">
        {sale && <div className="crm-order-stock-sale-summary">
          {(sale.error || saleError) && <p role="alert">{sale.error || saleError}</p>}
          <strong>Итого {money(saleTotal / 100)}</strong>
        </div>}
        <button type="button" className="btn ghost" disabled={busy} onClick={close}>Отмена</button>
        <button type="button" className="btn solid" disabled={cannotConfirm} onClick={confirm}>
          {sale ? (busy ? 'Оформляем…' : 'К оплате') : wash ? 'Добавить в заказ' : 'Добавить в наряд'}
        </button>
      </footer>
    </dialog>
  )
}
