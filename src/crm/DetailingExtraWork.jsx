import { useEffect, useId, useRef } from 'react'
import Icon from '../components/Icon.jsx'
import './detailing-pickers.css'

export default function DetailingExtraWork({ initialName, onClose, onConfirm }) {
  const dialog = useRef(null)
  const titleId = useId()

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  function submit(event) {
    event.preventDefault()
    const form = event.currentTarget
    const { name, price, duration } = Object.fromEntries(new FormData(form))
    if (!name.trim()) {
      const input = form.elements.namedItem('name')
      input.setCustomValidity('Введите название работы.')
      input.reportValidity()
      return
    }
    onConfirm({ name: name.trim(), price: Number(price), duration: Number(duration) })
  }

  return <dialog ref={dialog} className="detail-extra-work" aria-labelledby={titleId}
    onCancel={(event) => {
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }}>
    <form onSubmit={submit}>
      <header className="detail-picker-bar">
        <h2 id={titleId}>Дополнительная работа</h2>
        <button type="button" className="icon-btn" aria-label="Закрыть форму" onClick={onClose}>
          <Icon name="close" size={20} />
        </button>
      </header>
      <div className="detail-extra-work-fields">
        <label className="crm-order-field"><span>Название работы</span>
          <input name="name" defaultValue={initialName.slice(0, 160)} maxLength={160} required
            onChange={(event) => event.target.setCustomValidity('')} />
        </label>
        <label className="crm-order-field"><span>Цена, ₽</span>
          <input type="number" name="price" inputMode="decimal" min="0" max="100000000" step="0.01" required />
        </label>
        <label className="crm-order-field"><span>Длительность, мин</span>
          <input type="number" name="duration" inputMode="numeric" min="1" max="10080" step="1" required />
        </label>
      </div>
      <footer className="detail-picker-bar detail-picker-actions">
        <button type="button" className="btn ghost" onClick={onClose}>Отмена</button>
        <button type="submit" className="btn solid">Добавить в наряд</button>
      </footer>
    </form>
  </dialog>
}
