import { useState } from 'react'
import Icon from '../components/Icon.jsx'
import { money } from './data.js'
import WashStockPicker from './WashStockPicker.jsx'
import { mergeWashStockItems, washStockQuantity } from './wash-service-selection.js'

export default function WashStockOrderItems({ inventory, items, otherCount, onChange, disabled }) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')

  function choose(products) {
    const combined = mergeWashStockItems(items, products)
    if (combined.length + otherCount > 100) {
      setError('В заказе может быть до 100 позиций.')
      return
    }
    if (combined.some(item => washStockQuantity(item.quantity) === null)) {
      setError('Проверьте количество товара в заказе.')
      return
    }
    setOpen(false)
    onChange(combined)
  }

  return <section className="crm-panel wash-stock-order" aria-label="Товары в заказе">
    <header className="wash-stock-order-heading">
      <h2>Товары в заказе</h2>
      {inventory && <button type="button" className="btn ghost" aria-haspopup="dialog" disabled={disabled}
        onClick={() => { setError(''); setOpen(true) }}><Icon name="cart" size={18} />Товары со склада</button>}
    </header>
    {items.length > 0 && <ul className="wash-stock-order-list">
      {items.map(item => {
        const quantity = washStockQuantity(item.quantity)
        const unit = item.stockUnit ?? item.unit ?? 'шт.'
        return <li key={item.id ?? item.stockWarehouseId + '/' + item.stockProductId}>
          <div><strong>{item.name}</strong><small><span className="wash-number">{money(item.price)}</span> за {unit}</small></div>
          <label>Количество
            <input aria-label={'Количество · ' + item.name} type="number" inputMode="decimal" min="0.01" max="10000" step="0.01"
              value={item.quantity} disabled={disabled} onChange={(event) => {
                const next = event.target.value
                onChange(items.map(entry => entry === item ? { ...entry, quantity: next } : entry))
              }} />
          </label>
          <strong className="wash-number">{quantity == null ? '' : money(item.price * quantity)}</strong>
          <button type="button" className="btn ghost" aria-label={'Убрать товар · ' + item.name} disabled={disabled}
            onClick={() => onChange(items.filter(entry => entry !== item))}><Icon name="trash" size={17} /></button>
        </li>
      })}
    </ul>}
    {error && <p className="wash-intake-steps-error" role="alert">{error}</p>}
    {open && <WashStockPicker inventory={inventory} onClose={() => setOpen(false)} onConfirm={choose} />}
  </section>
}
