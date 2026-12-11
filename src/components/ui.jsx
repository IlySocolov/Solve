import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import Icon from './Icon'
import { COMPANIES, STAGES } from '../data/seed'
import { initialsOf, int } from '../lib/format'
import { prefersReducedMotion } from '../lib/store'
import useNoticeDismissal from './useNoticeDismissal.js'

/* ---------------- CountUp ----------------
   Writes straight into the DOM on every frame, so a counting number never
   re-renders React. It waits until it is on screen before it starts, and
   glides from the old value to the new one when `value` changes. */
export function CountUp({ value, format = int, duration = 1400, delay = 0, className, dimFraction = false }) {
  const ref = useRef(null)
  const shown = useRef(null)
  const fmt = useRef(format)

  useLayoutEffect(() => {
    fmt.current = format
  })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return undefined
    const whole = document.createTextNode('')
    const fraction = dimFraction ? document.createElement('span') : null
    if (fraction) {
      fraction.className = 'cents'
      el.replaceChildren(whole, fraction)
    } else {
      el.replaceChildren(whole)
    }
    const write = (v) => {
      const label = String(fmt.current(v))
      const separator = fraction ? label.lastIndexOf('.') : -1
      whole.data = separator < 0 ? label : label.slice(0, separator)
      if (fraction) fraction.textContent = separator < 0 ? '' : label.slice(separator)
    }
    const first = shown.current == null
    const from = shown.current ?? 0
    if (prefersReducedMotion() || from === value) {
      shown.current = value
      write(value)
      return undefined
    }

    const mountedAt = performance.now()
    let raf = 0
    let io = null
    const run = () => {
      // revealed late by scrolling: the card is landing now, so only a short beat
      const wait = first ? (performance.now() - mountedAt > 400 ? 320 : delay) : 0
      let start = 0
      const tick = (now) => {
        if (!start) start = now
        const t = Math.min(1, (now - start - wait) / duration)
        if (t >= 0) {
          const v = from + (value - from) * (1 - Math.pow(1 - t, 4))
          shown.current = v
          write(v)
        }
        if (t < 1) raf = requestAnimationFrame(tick)
      }
      raf = requestAnimationFrame(tick)
    }

    write(from)
    if (first && 'IntersectionObserver' in window) {
      io = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect()
          io = null
          run()
        }
      })
      io.observe(el)
    } else {
      run()
    }
    return () => {
      cancelAnimationFrame(raf)
      io?.disconnect()
    }
  }, [value, duration, delay, dimFraction])

  return <span ref={ref} className={className} />
}

/* ---------------- trend line — ↗ 2.46% from last month ---------------- */
export function Trend({ value, label = 'from last month', className = '', style }) {
  const up = value >= 0
  return (
    <span className={`trend ${up ? 'up' : 'down'} ${className}`} style={style}>
      <Icon name={up ? 'arrowUpRight' : 'arrowDownRight'} size={15} stroke={2.1} />
      <b>{Math.abs(value).toFixed(2)}%</b>
      {label ? <span>{label}</span> : null}
    </span>
  )
}

export function Chip({ value, className = '' }) {
  const up = value >= 0
  return (
    <span className={`chip-delta ${className}`}>
      <Icon name={up ? 'arrowUpRight' : 'arrowDownRight'} size={12} stroke={2.2} />
      {Math.abs(value).toFixed(2)}%
    </span>
  )
}

/* ---------------- people & companies ---------------- */
export function Avatar({ initials, hue = 200, size = 34, title, className = '' }) {
  return (
    <span
      className={`avatar ${className}`}
      style={{ '--h': hue, width: size, height: size, fontSize: Math.round(size * 0.36) }}
      title={title}
      aria-hidden={title ? undefined : true}
    >
      {initials}
    </span>
  )
}

const hashHue = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)

export function CompanyLogo({ name, size = 44 }) {
  return (
    <span
      className="co-logo"
      style={{ '--h': COMPANIES[name] ?? hashHue(name), width: size, height: size, fontSize: Math.round(size * 0.32) }}
      aria-hidden="true"
    >
      {initialsOf(name)}
    </span>
  )
}

const STAGE_TONE = Object.fromEntries(STAGES.map((s) => [s.id, s.tone]))
export function StagePill({ stage }) {
  return (
    <span className={`pill ${STAGE_TONE[stage] ?? ''}`}>
      <i />
      {stage}
    </span>
  )
}

const STATUS_TONE = { New: 'blue', Contacted: 'violet', Qualified: 'green', Converted: 'accent', Unqualified: 'muted' }
export function StatusPill({ status }) {
  return (
    <span className={`pill ${STATUS_TONE[status] ?? ''}`}>
      <i />
      {status}
    </span>
  )
}

/* ---------------- brand mark ---------------- */
export function Logo({ size = 34 }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <path className="logo-peak" d="M6.5 32.5 20 8l13.5 24.5" pathLength="1" />
      <circle className="logo-dot" cx="20" cy="26.5" r="4" />
    </svg>
  )
}

/* ---------------- controls ---------------- */
export function Checkbox({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      className={`check ${checked ? 'on' : ''}`}
      onClick={(e) => {
        e.stopPropagation()
        onChange(!checked)
      }}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="m3.6 8.3 2.8 2.8 6-6.2" />
      </svg>
    </button>
  )
}

/** Segmented control with a thumb that slides to the chosen option. */
export function Segmented({ items, value, onChange, label }) {
  const wrap = useRef(null)
  const thumb = useRef(null)

  useLayoutEffect(() => {
    const place = () => {
      const btn = wrap.current?.querySelector(`[data-key="${CSS.escape(String(value))}"]`)
      if (!btn || !thumb.current) return
      thumb.current.style.width = `${btn.offsetWidth}px`
      thumb.current.style.transform = `translateX(${btn.offsetLeft}px)`
    }
    place()
    const ro = new ResizeObserver(place)
    ro.observe(wrap.current)
    return () => ro.disconnect()
  }, [value, items])

  return (
    <div className="seg" ref={wrap} role="tablist" aria-label={label}>
      <span className="seg-thumb" ref={thumb} aria-hidden="true" />
      {items.map((it) => (
        <button
          key={it.key}
          type="button"
          role="tab"
          aria-selected={value === it.key}
          data-key={it.key}
          className={value === it.key ? 'on' : ''}
          onClick={() => onChange(it.key)}
        >
          {it.label}
          {it.count != null ? <em>{it.count}</em> : null}
        </button>
      ))}
    </div>
  )
}

export function Popover({ open, onClose, className = '', children, label }) {
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const down = (e) => {
      if (ref.current && !ref.current.parentElement.contains(e.target)) onClose()
    }
    const key = (e) => e.key === 'Escape' && onClose()
    document.addEventListener('pointerdown', down)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('keydown', key)
    }
  }, [open, onClose])
  if (!open) return null
  return (
    <div ref={ref} className={`pop ${className}`} role="menu" aria-label={label}>
      {children}
    </div>
  )
}

export function MenuItem({ icon, children, onClick, on = false, hint }) {
  return (
    <button type="button" role="menuitem" className={`menu-item ${on ? 'on' : ''}`} onClick={onClick}>
      {icon ? <Icon name={icon} size={17} /> : null}
      <span>{children}</span>
      {hint ? <small>{hint}</small> : null}
      {on ? <Icon name="check" size={16} stroke={2.2} /> : null}
    </button>
  )
}

export function Modal({ open, onClose, title, sub, width = 480, children, footer }) {
  const box = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const key = (e) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', key)
    const t = window.setTimeout(() => box.current?.querySelector('input, select, textarea')?.focus(), 60)
    return () => {
      document.removeEventListener('keydown', key)
      window.clearTimeout(t)
    }
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="modal-veil" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" ref={box} style={{ width }} role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-head">
          <div>
            <h3>{title}</h3>
            {sub ? <p>{sub}</p> : null}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" size={18} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer ? <footer className="modal-foot">{footer}</footer> : null}
      </div>
    </div>
  )
}

function ToastItem({ item, onDismiss, onOpen, fade }) {
  const { leaving, dismiss } = useNoticeDismissal(() => onDismiss(item.id))
  const startDismiss = useEffectEvent(() => dismiss(true))
  const [focused, setFocused] = useState(false)
  const [unavailablePhoto, setUnavailablePhoto] = useState(null)
  const conversation = Boolean(onOpen && item.conversationId)
  const logo = conversation && item.logo
  const attachment = conversation && item.attachment
  const photo = attachment?.kind === 'photo' && attachment.previewUrl !== unavailablePhoto ? attachment.previewUrl : null
  const message = conversation && typeof item.preview === 'string' ? item.preview.trim() : ''
  const preview = attachment?.kind === 'video' ? 'Видео'
    : photo && message === attachment.name ? '' : message || (!photo && attachment?.kind === 'photo' ? 'Фото' : '')
  const icon = <span className="toast-icon" data-provider-logo={Boolean(logo) || undefined}>
    {logo ? <img src={logo} alt="" width="30" height="30" /> : <Icon name={item.icon ?? 'check'} size={16} stroke={2.2} />}
  </span>

  useEffect(() => {
    if (!fade || focused) return
    const timer = window.setTimeout(() => startDismiss(), 4300)
    return () => window.clearTimeout(timer)
  }, [fade, focused, item.title, item.body, preview, photo])

  return <div className={`toast ${item.tone ?? ''}${conversation ? ' toast-conversation' : ''}`} data-notice-exiting={leaving || undefined}
    inert={leaving || undefined} aria-hidden={leaving || undefined}
    onFocus={conversation ? () => setFocused(true) : undefined}
    onBlur={conversation ? (event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
    } : undefined}>
    {conversation ? <button type="button" className="toast-action" title="Открыть переписку" onClick={() => onOpen(item)}>
      {icon}
      <span className="toast-message">
        <strong>{item.title}</strong>
        {item.body && <span className="toast-sender">{item.body}</span>}
        {preview && <span className="toast-preview">{preview}</span>}
        {photo && <img className="toast-photo" src={photo} alt="Фото" referrerPolicy="no-referrer"
          onError={() => setUnavailablePhoto(photo)} />}
      </span>
    </button> : <>
      {icon}
      <div>
        {onOpen ? <button type="button" className="toast-action" onClick={() => onOpen(item)}>
          <strong>{item.title}</strong>
          {item.body && <span>{item.body}</span>}
        </button> : <>
          <strong>{item.title}</strong>
          {item.body ? <p>{item.body}</p> : null}
        </>}
      </div>
    </>}
    <button type="button" className={conversation ? 'toast-dismiss' : undefined} onClick={() => dismiss(fade)} aria-label="Закрыть уведомление">
      <Icon name="close" size={14} />
    </button>
  </div>
}

export function Toasts({ items, onDismiss, onOpen, className = '', topLayer = false, fade = false }) {
  const panel = useRef(null)
  useEffect(() => {
    const element = panel.current
    if (topLayer && items.length && !element.matches(':popover-open')) element.showPopover?.()
  }, [topLayer, items.length])
  return (
    <div ref={panel} className={className ? 'toasts ' + className : 'toasts'} aria-live="polite" aria-relevant="additions" popover={topLayer ? 'manual' : undefined}
      onToggle={topLayer ? (event) => {
        if (event.newState === 'closed') items.forEach(({ id }) => onDismiss(id))
      } : undefined}>
      {items.map((item) => <ToastItem key={item.id} item={item} onDismiss={onDismiss} onOpen={onOpen} fade={item.fade ?? fade} />)}
    </div>
  )
}

export function Empty({ icon = 'search', title, body }) {
  return (
    <div className="empty">
      <span>
        <Icon name={icon} size={22} />
      </span>
      <strong>{title}</strong>
      {body ? <p>{body}</p> : null}
    </div>
  )
}
