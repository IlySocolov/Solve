import { useId, useLayoutEffect, useRef } from 'react'

export default function WashNavigationDiscard({ onChoose }) {
  const dialog = useRef(null)
  const stay = useRef(null)
  const title = useId()

  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    stay.current?.focus({ preventScroll: true })
    return () => { if (element.open) element.close() }
  }, [])

  return <dialog ref={dialog} className="wash-order-confirm" aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); onChoose(false) }}>
    <div className="wash-order-confirm-body">
      <h2 id={title}>Выйти без сохранения?</h2>
      <p>Изменения в заказе будут потеряны.</p>
      <div className="wash-order-actions">
        <button ref={stay} type="button" className="btn ghost" onClick={() => onChoose(false)}>Остаться</button>
        <button type="button" className="btn solid" onClick={() => onChoose(true)}>Выйти без сохранения</button>
      </div>
    </div>
  </dialog>
}
