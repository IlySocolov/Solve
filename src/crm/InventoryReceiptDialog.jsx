import { useEffect, useId, useRef, useState } from 'react'
import ConfirmActionProvider from '../components/ConfirmActionProvider.jsx'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import Icon from '../components/Icon.jsx'
import { useConfirmAction } from '../components/confirmAction.js'
import { money } from './data.js'
import './inventory-receipt-dialog.css'

const quantityFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
const dateFormat = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short' })
const units = (quantity) => Math.round((quantity || 0) * 100)
const quantityLabel = (quantity, unit) => `${quantityFormat.format(quantity)} ${unit}`
const centsLabel = (value) => money(value / 100)

function refundEstimate(receipt, returnedUnits, quantityUnits) {
  const cost = Number.isSafeInteger(receipt.purchasePriceKopecks) ? receipt.purchasePriceKopecks
    : receipt.costTotalKopecks ?? (receipt.costTotal == null ? null : Math.round(receipt.costTotal * 100))
  const base = Number.isSafeInteger(receipt.purchasePriceKopecks) ? 100 : units(receipt.quantity)
  if (!Number.isSafeInteger(cost) || cost < 0 || !base) return null
  // Use cumulative rounding so two partial returns add up to the original purchase cost.
  const divisor = BigInt(base)
  const roundedCost = (quantity) => (2n * BigInt(cost) * BigInt(quantity) + divisor) / (2n * divisor)
  return Number(roundedCost(returnedUnits + quantityUnits) - roundedCost(returnedUnits))
}

function Facts({ entries }) {
  return <dl className="crm-receipt-facts">{entries.map(([label, value]) => <div key={label}>
    <dt>{label}</dt><dd>{value}</dd>
  </div>)}</dl>
}

function ReturnActionForm({ receipt, productName, returned, limit, unit, onSubmit, onCancel, onBusy, onDone }) {
  const confirm = useConfirmAction()
  const attempt = useRef(null)
  const running = useRef(false)
  const [value, setValue] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const number = Number(value)
  const valid = Number.isFinite(number) && number >= 0.01 && number <= limit && Math.abs(units(number) - number * 100) <= 0.000001
  const estimate = valid ? refundEstimate(receipt, returned, units(number)) : null

  async function submit(event) {
    event.preventDefault()
    if (running.current) return
    if (!valid) {
      setError('Укажите количество с точностью до сотых, не превышающее доступный остаток.')
      return
    }
    running.current = true
    setError('')
    try {
      const amount = estimate == null ? 'возврат денег по цене прихода' : `возврат ${centsLabel(estimate)}`
      const message = `${productName} · ${quantityLabel(number, unit)}. Товар спишется со склада, ${amount} будет записан как полученный.`
      if (!await confirm({ title: 'Вернуть поставщику?', message, confirmLabel: 'Провести возврат' })) return
      setBusy(true)
      onBusy(true)
      const fields = { receiptId: receipt.id, quantity: number, note: note.trim() }
      const key = JSON.stringify(fields)
      if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() }
      await onSubmit({ ...fields, operationId: attempt.current.id })
      onDone()
    } catch (reason) {
      setError(reason.message || 'Не удалось сохранить операцию.')
    } finally {
      running.current = false
      setBusy(false)
      onBusy(false)
    }
  }

  return <form className="crm-inventory-form crm-receipt-action" aria-label="Возврат поставщику"
    onSubmit={submit} aria-busy={busy}>
    <fieldset disabled={busy}>
      <label>{`Количество (${unit})`}
        <input type="number" inputMode="decimal" min="0.01" max={limit} step="0.01" value={value}
          onChange={(event) => setValue(event.target.value)} required autoFocus />
      </label>
      <label className="crm-inventory-field-wide">Комментарий
        <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} rows={2} />
      </label>
    </fieldset>
    {valid && <p className="crm-receipt-estimate" aria-live="polite">К возврату по цене прихода{' '}
      <strong>{estimate == null ? 'сумма рассчитается при проведении' : centsLabel(estimate)}</strong>
    </p>}
    <CrmErrorNotice message={error} onDismiss={() => setError('')} />
    <div className="crm-inventory-form-actions">
      <button type="button" className="btn ghost" disabled={busy} onClick={onCancel}>Отмена</button>
      <button type="submit" className="btn solid" disabled={busy || limit <= 0}>{busy ? 'Сохраняем…' : 'Провести возврат'}</button>
    </div>
  </form>
}

function ReceiptDialogContent({ receipt, product, warehouse, balance, returns, onReturn, onClose }) {
  const dialog = useRef(null)
  const opener = useRef(null)
  const titleId = useId()
  const [returning, setReturning] = useState(false)
  const [busy, setBusy] = useState(false)
  const [returnedNow, setReturnedNow] = useState(false)
  const unit = receipt.unit || product?.unit || 'шт.'
  const productName = product?.name || 'Позиция прихода'
  const received = units(receipt.quantity)
  const returned = returns.reduce((sum, record) => sum + units(record.quantity), 0)
  const free = Math.max(0, units(balance?.availableQuantity ?? (balance?.quantity ?? 0) - (balance?.reservedQuantity ?? 0)))
  const limit = Math.max(0, Math.min(100_000_000, received - returned, free)) / 100

  useEffect(() => {
    const element = dialog.current
    opener.current = document.activeElement
    element.showModal()
    return () => { if (element.open) element.close() }
  }, [])

  function showForm() {
    setReturnedNow(false)
    setReturning(true)
  }

  function finish() {
    setReturning(false)
    setReturnedNow(true)
  }

  function dismiss() {
    dialog.current.close()
    opener.current?.focus({ preventScroll: true })
    onClose()
  }

  return <dialog ref={dialog} className="crm-client-dialog crm-inventory-dialog crm-inventory-receipt-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); if (!busy) dismiss() }}>
    <div className="crm-panel crm-client-dialog-content">
      <div className="crm-panel-heading">
        <h2 id={titleId}>Приход</h2>
        <button type="button" className="btn ghost crm-icon-control" aria-label="Закрыть" disabled={busy} onClick={dismiss}>
          <Icon name="close" size={18} />
        </button>
      </div>
      <section className="crm-receipt-section" aria-label="Данные прихода">
        <h3>{productName}</h3>
        <Facts entries={[
          ['Дата прихода', dateFormat.format(new Date(receipt.createdAt))], ['Склад', warehouse?.name || '—'], ['Поставщик', receipt.supplier || 'Не указан'],
          ['Пришло', quantityLabel(receipt.quantity, unit)],
          [receipt.purchasePriceKopecks === null ? 'Средняя цена прихода за единицу' : 'Цена прихода за единицу',
            Number.isSafeInteger(receipt.purchasePriceKopecks) ? centsLabel(receipt.purchasePriceKopecks)
              : receipt.costPrice == null ? '—' : money(receipt.costPrice)],
          ['Свободно на складе', quantityLabel(free / 100, unit)], ['Можно вернуть сейчас', quantityLabel(limit, unit)],
        ]} />
        {receipt.note && <p className="crm-receipt-note">{receipt.note}</p>}
        {onReturn && <p className="crm-receipt-help">Проводите возврат после получения денег от поставщика. Solve спишет товар и зафиксирует всю сумму по цене прихода.</p>}
        {onReturn && !returning && <button type="button" className="btn solid" onClick={showForm}
          disabled={busy || limit <= 0}>Вернуть поставщику</button>}
        {onReturn && returning && <ReturnActionForm receipt={receipt} productName={productName}
          returned={returned} limit={limit} unit={unit} onSubmit={onReturn}
          onCancel={() => setReturning(false)} onBusy={setBusy} onDone={finish} />}
      </section>
      {returnedNow && <p className="crm-receipt-result" role="status">Возврат проведён. Остаток на складе обновлён, деньги учтены.</p>}
      <section className="crm-receipt-section" aria-label="Возвраты поставщику">
        <h3>Возвраты поставщику</h3>
        {returns.length ? <ul className="crm-receipt-returns">
          {returns.map((record) => <li key={record.id}>
            <header><strong>{quantityLabel(record.quantity, record.unit || unit)}</strong>
              <time dateTime={record.createdAt}>{dateFormat.format(new Date(record.createdAt))}</time></header>
            <Facts entries={[
              ['Средняя себестоимость списания за единицу', money(record.stockCostKopecks / 100 / record.quantity)],
              ['Списано со склада на сумму', centsLabel(record.stockCostKopecks)], ['Получено от поставщика', centsLabel(record.refundKopecks)],
            ]} />
            {record.note && <p className="crm-receipt-note">{record.note}</p>}
          </li>)}
        </ul> : <p className="crm-empty">По этому приходу возвратов пока нет.</p>}
      </section>
    </div>
  </dialog>
}

export default function InventoryReceiptDialog(props) {
  return <ConfirmActionProvider><ReceiptDialogContent {...props} /></ConfirmActionProvider>
}
