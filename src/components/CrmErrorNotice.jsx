import { useEffect, useEffectEvent, useRef } from 'react'
import Icon from './Icon.jsx'
import useNoticeDismissal from './useNoticeDismissal.js'
import './crm-error-notice.css'

function ErrorNotice({ message, onDismiss }) {
  const notice = useRef(null)
  const { leaving, dismiss } = useNoticeDismissal(onDismiss)

  function close() {
    dismiss(Boolean(notice.current?.closest(".crm-app[data-enterprise='service']")))
  }

  const startDismiss = useEffectEvent(close)

  useEffect(() => {
    const element = notice.current
    if (element?.showPopover) {
      element.showPopover()
      document.querySelectorAll('.crm-error-notice:popover-open').forEach((previous) => {
        if (previous !== element) previous.hidePopover()
      })
    }
    const timer = window.setTimeout(() => startDismiss(), 3000)
    return () => window.clearTimeout(timer)
  }, [])

  return (
    <div ref={notice} popover="manual" className="crm-error-notice" data-notice-exiting={leaving || undefined}
      inert={leaving || undefined} aria-hidden={leaving || undefined} onToggle={(event) => {
      if (event.newState === 'closed' && !event.currentTarget.matches(':popover-open')) onDismiss()
    }}>
      <div className="crm-error-notice-content">
        <div role="alert">
          <Icon name="warning" size={20} />
          <p>{message}</p>
        </div>
        <button type="button" aria-label="Закрыть уведомление" onClick={close}>Закрыть</button>
      </div>
    </div>
  )
}

export default function CrmErrorNotice({ message, onDismiss }) {
  return message ? <ErrorNotice key={message} message={message} onDismiss={onDismiss} /> : null
}
