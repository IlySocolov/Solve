import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import Icon from '../components/Icon.jsx'
import useNoticeDismissal from '../components/useNoticeDismissal.js'
import './service-notice-popups.css'

const visibleFor = 8_000

function activeDialog() {
  return document.activeElement?.closest('dialog:modal') ?? Array.from(document.querySelectorAll('dialog:modal')).at(-1) ?? null
}

function subscribeToDialogs(update) {
  const includesDialog = (nodes) => Array.from(nodes).some((node) =>
    node instanceof Element && (node.matches('dialog[open]') || node.querySelector('dialog[open]')))
  const observer = new MutationObserver((changes) => {
    if (changes.some(({ type, target, addedNodes, removedNodes }) => type === 'attributes'
      ? target.matches('dialog') : includesDialog(addedNodes) || includesDialog(removedNodes))) update()
  })
  observer.observe(document.body, { attributes: true, attributeFilter: ['open'], childList: true, subtree: true })
  return () => observer.disconnect()
}

function Popup({ notice, renderNotice, onDismiss }) {
  const popup = useRef(null)
  const remaining = useRef(visibleFor)
  const [hovering, setHovering] = useState(false)
  const [focused, setFocused] = useState(false)
  const { leaving, dismiss } = useNoticeDismissal(() => onDismiss(notice.id))

  function close() {
    dismiss(Boolean(popup.current?.closest(".crm-app[data-enterprise='service'], .photo-assignments")))
  }

  const startDismiss = useEffectEvent(close)

  useEffect(() => {
    if (hovering || focused || leaving) return undefined
    const started = performance.now()
    const timer = window.setTimeout(() => startDismiss(), remaining.current)
    return () => {
      window.clearTimeout(timer)
      remaining.current = Math.max(0, remaining.current - (performance.now() - started))
    }
  }, [hovering, focused, leaving])

  return <article ref={popup} className="crm-notice-popup" data-notice-exiting={leaving || undefined}
    inert={leaving || undefined} aria-hidden={leaving || undefined}
    onMouseEnter={() => setHovering(true)} onMouseLeave={() => setHovering(false)}
    onFocus={() => setFocused(true)} onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
    }}>
    <div className="crm-notice-popup-content">{renderNotice(notice)}</div>
    <button className="crm-notice-popup-close" type="button" aria-label="Закрыть уведомление" onClick={close}>
      <Icon name="close" size={15} />
    </button>
  </article>
}

function PopupStack({ notices, renderNotice, onDismiss }) {
  const stack = useRef(null)
  const websiteOnly = notices.length === 1 && notices[0].kind === 'website_leads'
  useLayoutEffect(() => {
    const element = stack.current
    element.showPopover?.()
    return () => {
      if (element.hidePopover && element.matches(':popover-open')) element.hidePopover()
    }
  }, [])

  return <div ref={stack} popover="manual" className="crm-notice-popup-stack" data-website-only={websiteOnly || undefined}
    aria-live="polite" aria-relevant="additions"
    onClick={(event) => event.stopPropagation()} onKeyDown={(event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        const close = event.target.closest('.crm-notice-popup')?.querySelector('.crm-notice-popup-close')
          ?? event.currentTarget.querySelector('.crm-notice-popup-close')
        close?.click()
      }
    }}>
    {notices.map((notice) => <Popup key={notice.id} notice={notice} renderNotice={renderNotice} onDismiss={onDismiss} />)}
  </div>
}

function ActivePopups(props) {
  const host = useSyncExternalStore(subscribeToDialogs, activeDialog, () => null)
  const stack = <PopupStack {...props} />
  return host ? createPortal(stack, host) : stack
}

export default function ServiceNoticePopups({ notices, onDismiss, renderNotice }) {
  return notices.length > 0 ? <ActivePopups notices={notices} onDismiss={onDismiss} renderNotice={renderNotice} /> : null
}
