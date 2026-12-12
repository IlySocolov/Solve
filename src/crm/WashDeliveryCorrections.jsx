import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import CrmLoading from '../components/CrmLoading.jsx'
import Icon from '../components/Icon.jsx'
import { api, METHOD, money } from './data.js'
import './wash-delivery-corrections.css'

const dateTime = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Moscow',
})
const quantityFormat = new Intl.NumberFormat('ru-RU')
const changeNames = { added: 'Добавлена', removed: 'Удалена', changed: 'Изменена' }

function hasWashDeliveryCorrections(order) {
  return Boolean(order?.postDeliveryEditedAt ||
    order?.payments?.some((payment) => payment && Object.hasOwn(payment, 'recordedMethod')))
}

export function WashDeliveryCorrectionsMark({ order, onOpen, disabled = false }) {
  if (!onOpen || !hasWashDeliveryCorrections(order)) return null
  const label = 'Изменён после выдачи'
  return <button type="button" className="wash-correction-marker" aria-label={label}
    aria-description={order.number == null ? undefined : `Открыть историю заказа № ${order.number}`}
    title={label} aria-haspopup="dialog" disabled={disabled} onClick={() => onOpen()}>
    <span aria-hidden="true">!</span>
  </button>
}

function Values({ before, after }) {
  if (before == null && after == null) return null
  return <dl className="wash-correction-values">
    {before != null && <div><dt>Было</dt><dd>{before}</dd></div>}
    {after != null && <div><dt>Стало</dt><dd>{after}</dd></div>}
  </dl>
}

function lineValue(line) {
  if (!line) return null
  return [line.name, Number.isFinite(line.quantity) ? `${quantityFormat.format(line.quantity)} шт.` : '',
    Number.isFinite(line.price) ? `${money(line.price)} за единицу` : ''].filter(Boolean).join(' · ') || null
}

function HistoryEntry({ entry }) {
  const { event, createdAt, details = {} } = entry
  const payment = event === 'payment.method_changed'
  const date = Date.parse(createdAt)
  return <li className="wash-correction-event">
    <h3>{payment ? 'Изменён способ оплаты' : 'Изменены услуги'}</h3>
    <p className="wash-correction-meta">
      <span>{details.actor?.name || 'Сотрудник не указан'}</span>
      {Number.isFinite(date) && <time dateTime={createdAt}>{dateTime.format(date)}</time>}
    </p>
    {payment ? <>
      {Number.isFinite(details.amount) && <p>Платёж на <span className="wash-number">{money(details.amount)}</span></p>}
      <Values before={METHOD[details.previousMethod]} after={METHOD[details.method]} />
    </> : <>
      {Number.isFinite(details.previousTotal) && Number.isFinite(details.total) && <section aria-label="Стоимость заказа">
        <p>Стоимость заказа</p>
        <Values before={<span className="wash-number">{money(details.previousTotal)}</span>}
          after={<span className="wash-number">{money(details.total)}</span>} />
      </section>}
      {details.changes?.length > 0 && <ul className="wash-correction-lines">
        {details.changes.map(({ id, kind, name, before, after }, index) => <li key={id ?? index}>
          <strong>{name}</strong>
          <span className="wash-correction-state">{changeNames[kind] ?? 'Изменена'}</span>
          <Values before={lineValue(before)} after={lineValue(after)} />
        </li>)}
      </ul>}
    </>}
  </li>
}

export default function WashDeliveryCorrections({ order, onClose }) {
  const dialog = useRef(null)
  const closeButton = useRef(null)
  const title = useId()
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null)
  const revision = order.postDeliveryEditedAt ?? ''
  const current = result && result.orderId === order.id && result.revision === revision && result.attempt === attempt ? result : null

  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    closeButton.current?.focus({ preventScroll: true })
    return () => { if (element.open) element.close() }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const orderId = order.id
    api(`/orders/${encodeURIComponent(orderId)}/corrections?enterprise=wash`, { signal: controller.signal }).then((entries) => {
      if (!Array.isArray(entries)) throw new Error('CRM не вернула историю изменений.')
      if (!controller.signal.aborted) setResult({ orderId, revision, attempt, entries })
    }).catch((error) => {
      if (!controller.signal.aborted) setResult({ orderId, revision, attempt, error: error.message || 'Не удалось загрузить историю изменений.' })
    })
    return () => controller.abort()
  }, [order.id, revision, attempt])

  return <dialog ref={dialog} className="wash-order-confirm wash-delivery-corrections" aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); onClose() }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="wash-order-confirm-body wash-delivery-corrections-body">
      <header className="wash-correction-header">
        <h2 id={title}>История изменений заказа{order.number == null ? '' : ` № ${order.number}`}</h2>
        <button ref={closeButton} type="button" className="btn ghost wash-correction-close" aria-label="Закрыть историю"
          onClick={onClose}><Icon name="close" size={18} /></button>
      </header>
      {!current ? <CrmLoading label="Загрузка истории изменений" showLabel />
        : current.error ? <div className="wash-correction-load-error">
          <p className="wash-order-error" role="alert">{current.error}</p>
          <button type="button" className="btn ghost" onClick={() => setAttempt((value) => value + 1)}>Повторить</button>
        </div>
          : current.entries.length ? <ol className="wash-correction-events">
            {current.entries.map((entry) => <HistoryEntry key={entry.id} entry={entry} />)}
          </ol>
            : <p className="wash-correction-meta">Изменений после выдачи пока нет.</p>}
    </section>
  </dialog>
}
