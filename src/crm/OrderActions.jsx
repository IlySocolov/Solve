import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import Icon from '../components/Icon'

const itemMenuStyle = { position: 'fixed', inset: 'auto', margin: 0, boxSizing: 'border-box', overflowY: 'auto' }

function placeItemMenu(panel, button) {
  const anchor = button.getBoundingClientRect()
  const scroll = button.closest('.crm-order-compact-lines')?.getBoundingClientRect()
  const viewport = window.visualViewport
  const top = viewport?.offsetTop ?? 0
  const left = viewport?.offsetLeft ?? 0
  const bottom = top + (viewport?.height ?? window.innerHeight)
  const right = left + (viewport?.width ?? document.documentElement.clientWidth)
  if (!anchor.width || anchor.bottom <= Math.max(top, scroll?.top ?? top) || anchor.top >= Math.min(bottom, scroll?.bottom ?? bottom)) {
    panel.hidePopover()
    return
  }

  const gap = 6
  const gutter = 8
  panel.style.maxWidth = `${Math.max(0, right - left - gutter * 2)}px`
  const width = panel.offsetWidth
  const fullHeight = panel.scrollHeight + panel.offsetHeight - panel.clientHeight
  const below = bottom - anchor.bottom - gap - gutter
  const above = anchor.top - top - gap - gutter
  const opensBelow = below >= fullHeight || below >= above
  const maxHeight = Math.max(0, opensBelow ? below : above)
  panel.style.maxHeight = `${maxHeight}px`
  panel.style.left = `${Math.max(left + gutter, Math.min(anchor.right - width, right - width - gutter))}px`
  panel.style.top = `${opensBelow ? anchor.bottom + gap : anchor.top - gap - Math.min(fullHeight, maxHeight)}px`
}

export default function OrderActions({ actions, label, disabled, placement = 'header' }) {
  const id = useId()
  const trigger = useRef(null)
  const menu = useRef(null)
  const initialItem = useRef(0)
  const [open, setOpen] = useState(false)
  const itemMenu = placement === 'item'

  useEffect(() => {
    if (open) menu.current?.querySelectorAll('button').item(initialItem.current)?.focus()
  }, [open])

  useLayoutEffect(() => {
    if (!itemMenu || !open) return
    const panel = menu.current
    const button = trigger.current
    const viewport = window.visualViewport
    panel.showPopover({ source: button })
    placeItemMenu(panel, button)
    let frame
    function schedulePlacement() {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => {
        if (panel.matches(':popover-open')) placeItemMenu(panel, button)
      })
    }
    window.addEventListener('resize', schedulePlacement)
    window.addEventListener('scroll', schedulePlacement, true)
    viewport?.addEventListener('resize', schedulePlacement)
    viewport?.addEventListener('scroll', schedulePlacement)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', schedulePlacement)
      window.removeEventListener('scroll', schedulePlacement, true)
      viewport?.removeEventListener('resize', schedulePlacement)
      viewport?.removeEventListener('scroll', schedulePlacement)
    }
  }, [itemMenu, open])

  function hide() {
    if (itemMenu && menu.current?.matches(':popover-open')) menu.current.hidePopover()
    setOpen(false)
  }

  function close() {
    hide()
    trigger.current.focus({ preventScroll: true })
  }

  function move(event) {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      close()
      return
    }
    if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      initialItem.current = event.key === 'ArrowDown' ? 0 : actions.length - 1
      setOpen(true)
      return
    }
    if (!open || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const buttons = [...menu.current.querySelectorAll('button')]
    const current = buttons.indexOf(document.activeElement)
    const next = {
      ArrowDown: (current + 1) % buttons.length,
      ArrowUp: (current + buttons.length - 1) % buttons.length,
      Home: 0,
      End: buttons.length - 1,
    }[event.key]
    event.preventDefault()
    buttons[next]?.focus()
  }

  function choose(action) {
    if (action.disabled) return
    close()
    action.onSelect()
  }

  return (
    <div className={`crm-order-actions-menu crm-order-actions-menu-${placement}`} onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) hide()
    }} onKeyDown={move}>
      <button type="button" ref={trigger} className="crm-order-icon" aria-label={label} title={label}
        aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} disabled={disabled}
        popoverTarget={itemMenu ? id : undefined} onClick={(event) => {
          if (itemMenu) event.preventDefault()
          initialItem.current = 0
          if (open) hide()
          else setOpen(true)
        }}>
        <Icon name="more" size={19} />
      </button>
      {open && <div ref={menu} id={id} className="crm-order-actions-options" role="menu" aria-label={label}
        popover={itemMenu ? 'auto' : undefined} style={itemMenu ? itemMenuStyle : undefined}
        onToggle={itemMenu ? (event) => { if (!event.currentTarget.matches(':popover-open')) setOpen(false) } : undefined}>
        {actions.map((action) => (
          <button key={action.label} type="button" role="menuitem" tabIndex={-1} aria-disabled={action.disabled || undefined}
            title={action.hint} aria-description={action.hint} className={action.danger ? 'crm-order-danger' : undefined}
            onClick={() => choose(action)}>
            {action.icon && <Icon name={action.icon} size={16} />}{action.label}
          </button>
        ))}
      </div>}
    </div>
  )
}
