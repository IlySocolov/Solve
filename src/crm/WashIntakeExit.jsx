import { useId, useLayoutEffect, useRef } from 'react'
import Icon from '../components/Icon.jsx'

export default function WashIntakeExit({ pending, error, onBack, onSave, onDiscard }) {
  const title = useId()
  const dialog = useRef(null)
  const back = useRef(null)
  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    back.current?.focus({ preventScroll: true })
    return () => { if (element.open) element.close() }
  }, [])

  return <dialog ref={dialog} className="wash-order-confirm" aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); if (!pending) onBack() }}>
    <section className="wash-order-confirm-body">
      <button ref={back} type="button" className="btn ghost wash-order-back" disabled={pending} onClick={onBack}>
        <Icon name="chevLeft" size={16} />{onSave ? 'Продолжить приёмку' : 'Закрыть'}
      </button>
      <h2 id={title}>Выйти из приёмки?</h2>
      {onSave && <p>Черновик можно открыть снова на этом устройстве.</p>}
      {error && <p className="wash-order-error" role="alert">{error}</p>}
      <footer className="wash-order-actions">
        <button type="button" className="btn ghost" disabled={pending} onClick={onDiscard}>Сбросить черновик</button>
        {onSave && <button type="button" className="btn solid" disabled={pending} onClick={onSave}>
          {pending ? 'Сохраняем…' : 'Сохранить черновик'}
        </button>}
      </footer>
    </section>
  </dialog>
}
