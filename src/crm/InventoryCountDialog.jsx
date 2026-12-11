import { useEffect, useId, useMemo, useRef, useState } from 'react'
import CrmSelect from '../components/CrmSelect.jsx'
import Icon from '../components/Icon.jsx'
import './inventory-count-dialog.css'

const quantityFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
const byName = new Intl.Collator('ru', { numeric: true })
const emptyDraft = {}
const maximumLines = 1000

function parseDecimal(value, max) {
  const text = value?.trim() ?? ''
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(text)) return null
  const number = Number(text.replace(',', '.'))
  return number <= max ? number : null
}

function countRow(product, balance, draft) {
  const current = balance?.quantity ?? 0
  const reserved = balance?.reservedQuantity ?? 0
  const quantity = parseDecimal(draft?.quantity, 1_000_000)
  const delta = quantity == null ? null : Math.round((quantity - current) * 100) / 100
  const costInput = draft?.unitCost ?? (product.costPrice == null ? '' : String(product.costPrice))
  const needsCost = current === 0 && quantity > 0
  const unitCost = needsCost ? parseDecimal(costInput, 100_000_000) : null
  let issue = ''
  if (!draft) return { current, reserved, delta, costInput, needsCost, issue }
  if (quantity == null) issue = 'Укажите количество от 0 до 1 000 000 с точностью до сотых.'
  else if (draft.expectedQuantity !== current) issue = 'Остаток изменился. Проверьте и введите фактическое количество заново.'
  else if (quantity < reserved) issue = 'Фактическое количество меньше резерва.'
  else if (needsCost && unitCost == null) issue = 'Укажите закупочную себестоимость за единицу.'
  const line = !issue ? {
    productId: product.id, expectedQuantity: draft.expectedQuantity, quantity,
    ...(needsCost && unitCost != null ? { unitCost } : {}),
  } : null
  return { current, reserved, delta, costInput, needsCost, issue, line }
}

function CountProductRow({ product, draft, row, onChange }) {
  const { current, reserved, delta, costInput, needsCost, issue } = row
  const issueId = useId()
  const unit = product.unit || 'шт.'
  const amount = (quantity) => `${quantityFormat.format(quantity)} ${unit}`
  const difference = delta == null ? '—' : `${delta > 0 ? '+' : delta < 0 ? '−' : ''}${amount(Math.abs(delta))}`
  return <li className="crm-count-product">
    <div className="crm-count-product-name"><strong>{product.name}</strong>{product.sku && <small>{product.sku}</small>}</div>
    <dl className="crm-count-amounts">
      <div><dt>По учёту</dt><dd>{amount(current)}</dd></div>
      <div><dt>Резерв</dt><dd>{amount(reserved)}</dd></div>
      <div><dt>Разница</dt><dd>{difference}</dd></div>
    </dl>
    <label>Фактически, {unit}
      <input inputMode="decimal" aria-label={`Фактически · ${product.name}`} value={draft?.quantity ?? ''}
        aria-describedby={issue ? issueId : undefined} onChange={(event) => onChange('quantity', event.target.value)} />
    </label>
    {needsCost && <label className="crm-count-unit-cost">Закупочная себестоимость за единицу, ₽
      <input inputMode="decimal" aria-label={`Закупочная себестоимость · ${product.name}`} value={costInput}
        aria-describedby={issue ? issueId : undefined} onChange={(event) => onChange('unitCost', event.target.value)} />
    </label>}
    {issue && <small className="crm-count-line-error" id={issueId}>{issue}</small>}
  </li>
}

export default function InventoryCountDialog({ warehouses, defaultWarehouseId, products, balances, onSubmit, onClose }) {
  const dialog = useRef(null)
  const opener = useRef(null)
  const attempt = useRef(null)
  const running = useRef(false)
  const titleId = useId()
  const [warehouseId, setWarehouseId] = useState(defaultWarehouseId)
  const [drafts, setDrafts] = useState({})
  const [query, setQuery] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const draft = drafts[warehouseId] ?? emptyDraft
  const orderedProducts = useMemo(() => [...products].sort((a, b) => byName.compare(a.name, b.name)), [products])
  const stock = useMemo(() => new Map(balances.filter((row) => row.warehouseId === warehouseId)
    .map((row) => [row.productId, row])), [balances, warehouseId])
  const rows = orderedProducts.map((product) => ({ product, row: countRow(product, stock.get(product.id), draft[product.id]) }))
  const search = query.trim().toLocaleLowerCase('ru-RU')
  const visible = rows.filter(({ product }) => !search || [product.name, product.sku]
    .some((value) => value?.toLocaleLowerCase('ru-RU').includes(search)))
  const lines = rows.flatMap(({ row }) => row.line ? [row.line] : [])
  const changedCount = rows.filter(({ row }) => row.line && row.delta).length
  const invalid = rows.find(({ row }) => row.issue)

  useEffect(() => {
    const element = dialog.current
    opener.current = document.activeElement
    element.showModal()
    return () => { if (element.open) element.close() }
  }, [])

  function dismiss() {
    dialog.current.close()
    opener.current?.focus({ preventScroll: true })
    onClose()
  }

  function changeLine(id, field, value) {
    setError('')
    setSuccess('')
    setDrafts((previous) => {
      const current = previous[warehouseId] ?? emptyDraft
      const next = { ...current }
      if (field === 'quantity' && !value.trim()) delete next[id]
      else next[id] = { ...current[id], [field]: value,
        ...(field === 'quantity' ? { expectedQuantity: stock.get(id)?.quantity ?? 0 } : {}) }
      return { ...previous, [warehouseId]: next }
    })
  }

  async function submit(event) {
    event.preventDefault()
    if (running.current) return
    if (invalid) {
      setError(`${invalid.product.name}. ${invalid.row.issue}`)
      return
    }
    if (!lines.length || lines.length > maximumLines) {
      setError(lines.length ? 'За одну инвентаризацию можно проверить до 1 000 позиций.' : 'Укажите фактическое количество хотя бы для одной позиции.')
      return
    }
    running.current = true
    setBusy(true)
    setError('')
    setSuccess('')
    try {
      const fields = { warehouseId, note: note.trim(), lines }
      const key = JSON.stringify(fields)
      if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() }
      await onSubmit({ ...fields, operationId: attempt.current.id })
      attempt.current = null
      if (Object.entries(drafts).some(([id, entries]) => id !== warehouseId && Object.keys(entries).length)) {
        setDrafts((previous) => ({ ...previous, [warehouseId]: emptyDraft }))
        setNote('')
        setSuccess('Инвентаризация проведена. Изменения записаны в «Движениях».')
      } else dismiss()
    } catch (reason) {
      setError(reason.message || 'Не удалось провести инвентаризацию.')
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return <dialog ref={dialog} className="crm-client-dialog crm-inventory-count-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); if (!busy) dismiss() }}>
    <div className="crm-panel crm-client-dialog-content">
      <div className="crm-panel-heading">
        <h2 id={titleId}>Инвентаризация</h2>
        <button type="button" className="btn ghost crm-icon-control" aria-label="Закрыть" disabled={busy} onClick={dismiss}>
          <Icon name="close" size={18} />
        </button>
      </div>
      <form className="crm-inventory-form" aria-busy={busy} onSubmit={submit}>
        <p className="crm-count-help">Укажите фактические остатки. Пустые поля сохранят остаток, ноль спишет его. Ранее оплаченный товар не создаст расхода, его себестоимость учтётся при продаже.</p>
        <fieldset disabled={busy}>
          <label>Склад
            <span className="crm-field crm-select"><CrmSelect value={warehouseId} onChange={(event) => {
              setWarehouseId(event.target.value)
              setError('')
              setSuccess('')
            }}>
              {warehouses.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
            </CrmSelect><Icon name="chevDown" size={15} /></span>
          </label>
          <label>Поиск позиции
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Название или артикул" />
          </label>
          {visible.length ? <ul className="crm-count-products crm-inventory-field-wide" aria-label="Позиции для инвентаризации">
            {visible.map(({ product, row }) => <CountProductRow key={product.id} product={product} row={row} draft={draft[product.id]}
              onChange={(field, value) => changeLine(product.id, field, value)} />)}
          </ul> : <p className="crm-empty crm-inventory-field-wide">Позиции по запросу не найдены.</p>}
          <label className="crm-inventory-field-wide">Комментарий
            <textarea rows={2} maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} />
          </label>
        </fieldset>
        <div className="crm-inventory-form-actions crm-count-actions">
          {error && <p className="crm-count-action-error" role="alert">{error}</p>}
          {success && <p className="crm-count-help crm-count-success" role="status">{success}</p>}
          <span aria-live="polite">Позиций с изменениями {changedCount}</span>
          <button type="button" className="btn ghost" disabled={busy} onClick={dismiss}>Закрыть</button>
          <button type="submit" className="btn solid" disabled={busy || !Object.keys(draft).length}>
            {busy ? 'Сохраняем…' : 'Провести инвентаризацию'}
          </button>
        </div>
      </form>
    </div>
  </dialog>
}
