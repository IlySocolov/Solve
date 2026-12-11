import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { ConfirmActionContext } from './confirmAction.js'
import './confirm-action.css'

export default function ConfirmActionProvider({ children }) {
  const [prompt, setPrompt] = useState(null)
  const pending = useRef(null)
  const dialog = useRef(null)
  const back = useRef(null)
  const titleId = useId()
  const descriptionId = useId()

  const confirm = useCallback((options) => {
    if (pending.current) return Promise.resolve(false)
    return new Promise((resolve) => {
      pending.current = resolve
      setPrompt(options)
    })
  }, [])

  function finish(confirmed) {
    const resolve = pending.current
    if (!resolve) return
    pending.current = null
    dialog.current.close()
    setPrompt(null)
    resolve(confirmed)
  }

  useLayoutEffect(() => {
    if (!prompt) return
    const element = dialog.current
    element.showModal()
    back.current.focus()
    return () => element.close()
  }, [prompt])

  useEffect(() => () => {
    pending.current?.(false)
    pending.current = null
  }, [])

  return <ConfirmActionContext.Provider value={confirm}>
    {children}
    {prompt && <dialog ref={dialog} className="crm-confirm-action" aria-labelledby={titleId}
      aria-describedby={prompt.message ? descriptionId : undefined}
      onCancel={(event) => { event.preventDefault(); finish(false) }}
      onClick={(event) => { if (event.target === event.currentTarget) finish(false) }}>
      <div className="crm-confirm-action-panel">
        <h2 id={titleId}>{prompt.title}</h2>
        {prompt.message && <p id={descriptionId}>{prompt.message}</p>}
        <div className="crm-confirm-action-buttons">
          <button type="button" ref={back} onClick={() => finish(false)}>Назад</button>
          <button type="button" data-confirm data-danger={prompt.danger || undefined} onClick={() => finish(true)}>
            {prompt.confirmLabel ?? 'Подтвердить'}
          </button>
        </div>
      </div>
    </dialog>}
  </ConfirmActionContext.Provider>
}
