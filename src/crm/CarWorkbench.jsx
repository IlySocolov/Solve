import { useEffect, useRef, useState } from 'react'
import Hero from '../components/Hero.jsx'
import Icon from '../components/Icon.jsx'
import { money } from './data.js'
import { mountCarScene } from './carScene.js'
import './car-workbench.css'

function CarPreview({ selected, onSelect }) {
  const canvas = useRef(null)
  const scene = useRef(null)
  const [unavailable, setUnavailable] = useState(false)

  useEffect(() => {
    let model
    let mounted = true
    try {
      model = mountCarScene(canvas.current, onSelect)
      scene.current = model
    } catch {
      queueMicrotask(() => {
        if (mounted) setUnavailable(true)
      })
    }
    return () => {
      mounted = false
      model?.dispose()
      scene.current = null
    }
  }, [onSelect])

  useEffect(() => {
    scene.current?.select(selected)
  }, [selected])

  return (
    <div className="crm-car-preview">
      <canvas ref={canvas} className="crm-car-canvas" aria-label="Поворотная модель автомобиля" />
      {unavailable ? (
        <p className="crm-car-preview-fallback">3D недоступно. Детали можно выбрать из списка ниже.</p>
      ) : (
        <div className="crm-car-controls">
          <button type="button" className="btn ghost crm-icon-control" aria-label="Повернуть автомобиль влево" onClick={() => scene.current?.turn(-Math.PI / 4)}>
            <Icon name="chevLeft" size={19} />
          </button>
          <span>Стороны указаны по ходу движения</span>
          <button type="button" className="btn ghost crm-icon-control" aria-label="Повернуть автомобиль вправо" onClick={() => scene.current?.turn(Math.PI / 4)}>
            <Icon name="chevRight" size={19} />
          </button>
        </div>
      )}
    </div>
  )
}

export default function CarWorkbench({ state, onNewOrder, onCatalog }) {
  const [partId, setPartId] = useState('')
  const [selection, setSelection] = useState([])
  const parts = state.bodyParts ?? []
  const part = parts.find(({ id }) => id === partId)
  const operations = part ? state.services.filter((item) => item.bodyPartId === part.id) : []
  const selected = state.services.filter(({ id }) => selection.includes(id))
  const partNames = new Map(parts.map(({ id, name }) => [id, name]))

  function toggle(id) {
    setSelection((items) => items.includes(id) ? items.filter((value) => value !== id) : [...items, id])
  }

  function createOrder() {
    if (!selected.length) return
    onNewOrder({
      items: selected.map((item) => ({
        id: crypto.randomUUID(),
        name: `${partNames.get(item.bodyPartId)} · ${item.name}`,
        price: item.price,
        bodyPartId: item.bodyPartId,
        quantity: 1,
        kind: 'service',
      })),
    })
  }

  return (
    <div className="crm-car-workbench">
      <Hero title="Кузовные работы" />
      <section className="crm-panel crm-car-stage" aria-label="Кузов автомобиля">
        <CarPreview selected={partId} onSelect={setPartId} />
        {part && (
          <aside className="crm-car-operations" key={part.id} aria-label={`Работы · ${part.name}`}>
            <div className="crm-car-panel-head">
              <h2>{part.name}</h2>
              <button className="icon-btn" type="button" aria-label="Закрыть список работ" onClick={() => setPartId('')}>
                <Icon name="close" size={19} />
              </button>
            </div>
            <div className="crm-car-option-list">
              {operations.map((work) => (
                <label key={work.id} className="crm-car-option">
                  <input type="checkbox" checked={selection.includes(work.id)} onChange={() => toggle(work.id)} />
                  <span>{work.name}</span>
                  <strong>{money(work.price)}</strong>
                </label>
              ))}
              {!operations.length && (
                <>
                  <p>Для этой детали ещё нет работ в прайсе.</p>
                  <button type="button" className="btn ghost" onClick={onCatalog}>Открыть каталог</button>
                </>
              )}
            </div>
          </aside>
        )}
      </section>
      <div className="crm-car-parts" aria-label="Детали кузова">
        {parts.map((item) => (
          <button key={item.id} type="button" className="btn ghost" aria-pressed={item.id === partId} onClick={() => setPartId(item.id)}>
            {item.name}
          </button>
        ))}
      </div>
      {selected.length > 0 && (
        <section className="crm-panel crm-car-selection" aria-label="Выбранные работы">
          <ul>
            {selected.map((item) => (
              <li key={item.id}>
                <span>{partNames.get(item.bodyPartId)} · {item.name}</span>
                <button type="button" className="icon-btn sm" aria-label={`Убрать ${partNames.get(item.bodyPartId)} · ${item.name}`}
                  onClick={() => toggle(item.id)}><Icon name="close" size={16} /></button>
              </li>
            ))}
          </ul>
          <div>
            <span className="crm-car-estimate">Ориентир {money(selected.reduce((sum, item) => sum + item.price, 0))}</span>
            <button type="button" className="btn solid" onClick={createOrder}>Создать наряд</button>
          </div>
        </section>
      )}
    </div>
  )
}
