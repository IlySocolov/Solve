import { useEffect, useId, useRef } from 'react'
import Icon from './Icon.jsx'
import { validationMessage } from './validationMessage.js'
import './validation-hint.css'

export default function ValidationHint({ scope = '.crm-app' }) {
  const id = useId()
  const hint = useRef(null)
  const message = useRef(null)

  useEffect(() => {
    const bubble = hint.current
    const host = bubble.closest(scope)
    if (!host || typeof bubble.showPopover !== 'function') return
    const viewport = window.visualViewport
    let anchor = null
    let previousInvalid = null
    let showingThisCheck = false

    function close() {
      if (anchor) {
        const descriptions = (anchor.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((value) => value && value !== id)
        if (descriptions.length) anchor.setAttribute('aria-describedby', descriptions.join(' '))
        else anchor.removeAttribute('aria-describedby')
        if (previousInvalid === null) anchor.removeAttribute('aria-invalid')
        else anchor.setAttribute('aria-invalid', previousInvalid)
        anchor.removeAttribute('data-crm-validation')
        anchor = null
      }
      if (bubble.matches(':popover-open')) bubble.hidePopover()
    }

    function place() {
      if (!anchor) return
      if (!anchor.isConnected) {
        close()
        return
      }
      const viewportLeft = viewport?.offsetLeft ?? 0
      const viewportTop = viewport?.offsetTop ?? 0
      const viewportWidth = viewport?.width ?? document.documentElement.clientWidth
      const viewportHeight = viewport?.height ?? window.innerHeight
      const viewportRight = viewportLeft + viewportWidth
      const viewportBottom = viewportTop + viewportHeight
      const rect = anchor.getBoundingClientRect()
      if (rect.bottom < viewportTop || rect.top > viewportBottom || rect.right < viewportLeft || rect.left > viewportRight) {
        close()
        return
      }
      const gap = 8
      bubble.style.setProperty('--crm-validation-max-width', `${Math.max(0, viewportWidth - gap * 2)}px`)
      const { offsetWidth: width, offsetHeight: height } = bubble
      const left = Math.max(viewportLeft + gap, Math.min(rect.left, viewportRight - width - gap))
      const spaceBelow = viewportBottom - rect.bottom
      const spaceAbove = rect.top - viewportTop
      const below = spaceBelow >= height + gap * 2 || spaceBelow >= spaceAbove
      const top = below ? rect.bottom + gap : rect.top - height - gap
      bubble.dataset.placement = below ? 'below' : 'above'
      Object.assign(bubble.style, {
        left: `${left}px`,
        top: `${Math.max(viewportTop + gap, Math.min(top, viewportBottom - height - gap))}px`,
        '--crm-validation-arrow': `${Math.max(12, Math.min(rect.left - left + 20, width - 14))}px`,
      })
    }

    function invalid(event) {
      const field = event.target
      if (!field.validationMessage) return
      event.preventDefault()
      if (showingThisCheck) return
      showingThisCheck = true
      queueMicrotask(() => { showingThisCheck = false })
      close()
      field.focus()
      anchor = field
      previousInvalid = field.getAttribute('aria-invalid')
      field.setAttribute('aria-invalid', 'true')
      field.setAttribute('data-crm-validation', '')
      const descriptions = field.getAttribute('aria-describedby')
      field.setAttribute('aria-describedby', descriptions ? `${descriptions} ${id}` : id)
      message.current.textContent = validationMessage(field)
      bubble.showPopover()
      place()
    }

    function dismissField(event) {
      if (event.target === anchor) close()
    }

    function dismissOutside(event) {
      if (anchor && !anchor.contains(event.target)) close()
    }

    function escape(event) {
      if (anchor && event.key === 'Escape') {
        event.preventDefault()
        close()
      }
    }

    const listeners = [
      ['input', dismissField], ['change', dismissField], ['blur', dismissField],
      ['pointerdown', dismissOutside], ['keydown', escape], ['scroll', place],
    ]
    host.addEventListener('invalid', invalid, true)
    for (const [name, listener] of listeners) document.addEventListener(name, listener, true)
    window.addEventListener('resize', place)
    viewport?.addEventListener('resize', place)
    viewport?.addEventListener('scroll', place)
    return () => {
      host.removeEventListener('invalid', invalid, true)
      for (const [name, listener] of listeners) document.removeEventListener(name, listener, true)
      window.removeEventListener('resize', place)
      viewport?.removeEventListener('resize', place)
      viewport?.removeEventListener('scroll', place)
      close()
    }
  }, [id, scope])

  return (
    <div id={id} ref={hint} popover="manual" className="crm-validation-hint" role="alert">
      <Icon name="info" size={17} />
      <span ref={message} />
    </div>
  )
}
