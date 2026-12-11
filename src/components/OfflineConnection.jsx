import { useEffect, useEffectEvent, useRef, useState } from 'react'
import useNoticeDismissal from './useNoticeDismissal.js'
import './crm-loading.css'

export default function OfflineConnection({ offline, inline = false }) {
  const banner = useRef(null)
  const [wasOffline, setWasOffline] = useState(offline)
  const [restored, setRestored] = useState(false)
  const { leaving, dismiss, reset } = useNoticeDismissal(() => setRestored(false))
  const startDismiss = useEffectEvent(() => dismiss(!inline))

  if (wasOffline !== offline) {
    setWasOffline(offline)
    setRestored(!offline)
    reset()
  }

  useEffect(() => {
    if (!restored) return
    const hide = window.setTimeout(() => startDismiss(), 3000)
    return () => clearTimeout(hide)
  }, [restored])

  const visible = offline || restored
  useEffect(() => {
    if (inline) return
    const element = banner.current
    if (visible) element?.showPopover?.()
    else element?.hidePopover?.()
  }, [inline, visible])

  return <div ref={banner} className="crm-connection-banner" popover={inline ? undefined : 'manual'}
    hidden={!inline && !visible} data-inline={inline || undefined} data-visible={visible || undefined}
    data-notice-exiting={leaving || undefined} aria-hidden={leaving || undefined} role="status" aria-live="polite">
    {(!inline || visible) && <>
      {offline ? <img src="/brand/solve-icon.svg" className="crm-loading-gear" width="22" height="22" alt="" />
        : <svg className="crm-connection-check" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="11" fill="currentColor" />
          <path d="m7.2 12 3.3 3.3 6.3-6.5" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>}
      <span>{offline ? 'Нет интернета…' : 'Соединение восстановлено'}</span>
    </>}
  </div>
}
