import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import Icon from './Icon'
import { Avatar, Logo, MenuItem, Popover } from './ui'
import { NAV } from '../data/seed'
import { prefersReducedMotion, shortcutLabel, useApp } from '../lib/store'

/** Logo · glass tab bar with the liquid teal bubble · notifications and profile. */
export default function TopBar() {
  const { view, go, user, notifications, markAllRead, readOne, openModal, openPalette } = useApp()
  const nav = useRef(null)
  const bubble = useRef(null)
  const last = useRef(view)
  const [bellOpen, setBellOpen] = useState(false)
  const [meOpen, setMeOpen] = useState(false)
  const closeBell = useCallback(() => setBellOpen(false), [])
  const closeMe = useCallback(() => setMeOpen(false), [])
  const unread = notifications.filter((n) => n.unread).length

  // the bubble slides to the active tab; a quick squash-and-stretch makes it feel liquid
  useLayoutEffect(() => {
    const el = bubble.current
    const place = () => {
      const btn = nav.current?.querySelector(`[data-tab="${view}"]`)
      if (!btn || !el) return
      el.style.width = `${btn.offsetWidth}px`
      el.style.height = `${btn.offsetHeight}px`
      el.style.transform = `translate(${btn.offsetLeft}px, ${btn.offsetTop}px)`
    }
    place()
    if (last.current !== view && el && !prefersReducedMotion() && el.animate) {
      el.animate([{ scale: '1 1' }, { scale: '1.16 0.84', offset: 0.32 }, { scale: '0.97 1.04', offset: 0.7 }, { scale: '1 1' }], {
        duration: 640,
        easing: 'cubic-bezier(.22,1,.36,1)',
      })
    }
    last.current = view
    // only start sliding once the first position is set, so it never flies in from the left
    const raf = requestAnimationFrame(() => el?.classList.add('ready'))
    const ro = new ResizeObserver(place)
    ro.observe(nav.current)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [view])

  return (
    <header className="topbar">
      <button type="button" className="brand" onClick={() => go('dashboard')} aria-label="Lumen CRM — go to dashboard">
        <Logo size={36} />
        <span>Lumen</span>
      </button>

      <nav className="nav" ref={nav} aria-label="Primary">
        <span className="nav-bubble" ref={bubble} aria-hidden="true" />
        {NAV.map((t, i) => (
          <button
            key={t.id}
            type="button"
            data-tab={t.id}
            className={`nav-tab ${view === t.id ? 'on' : ''}`}
            style={{ '--i': i }}
            onClick={() => go(t.id)}
            aria-current={view === t.id ? 'page' : undefined}
          >
            <Icon name={t.icon} size={19} />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>

      <div className="tools">
        <button type="button" className="tool-search" onClick={openPalette} aria-label={`Search (${shortcutLabel})`}>
          <Icon name="search" size={18} />
          <span>Search…</span>
          <kbd>{shortcutLabel}</kbd>
        </button>
        <div className="anchor">
          <button
            type="button"
            className={`tool bell ${bellOpen ? 'on' : ''}`}
            onClick={() => setBellOpen((o) => !o)}
            aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
            aria-expanded={bellOpen}
          >
            <Icon name="bell" size={20} />
            {unread ? <i className="bell-dot" /> : null}
          </button>
          <Popover open={bellOpen} onClose={closeBell} className="notif-pop" label="Notifications">
            <div className="pop-head">
              <b>Notifications</b>
              <button type="button" className="link" onClick={markAllRead} disabled={!unread}>
                Mark all read
              </button>
            </div>
            <ul className="notif-list">
              {notifications.map((n, i) => (
                <li key={n.id} style={{ '--i': i }}>
                  <button type="button" className={`notif ${n.unread ? 'unread' : ''}`} onClick={() => readOne(n.id)}>
                    <span className={`notif-ic ${n.tone}`}>
                      <Icon name={n.icon} size={17} />
                    </span>
                    <span className="notif-body">
                      <b>{n.title}</b>
                      <small>{n.body}</small>
                    </span>
                    <em>{n.time}</em>
                  </button>
                </li>
              ))}
            </ul>
          </Popover>
        </div>

        <div className="anchor">
          <button type="button" className={`me ${meOpen ? 'on' : ''}`} onClick={() => setMeOpen((o) => !o)} aria-label="Your profile" aria-expanded={meOpen}>
            <Avatar initials={user.initials} hue={user.hue} size={50} />
          </button>
          <Popover open={meOpen} onClose={closeMe} className="me-pop" label="Profile">
            <div className="me-card">
              <Avatar initials={user.initials} hue={user.hue} size={46} />
              <div>
                <b>{user.name}</b>
                <small>{user.email}</small>
              </div>
            </div>
            <div className="me-quota">
              <span>
                Q4 quota <b>{Math.round(user.quota * 100)}%</b>
              </span>
              <i style={{ '--p': user.quota }} />
            </div>
            <MenuItem
              icon="userPlus"
              onClick={() => {
                closeMe()
                openModal('lead')
              }}
            >
              New lead
            </MenuItem>
            <MenuItem
              icon="briefcase"
              onClick={() => {
                closeMe()
                openModal('deal')
              }}
            >
              Add deal
            </MenuItem>
            <MenuItem
              icon="chart"
              onClick={() => {
                closeMe()
                go('reports')
              }}
            >
              Team reports
            </MenuItem>
          </Popover>
        </div>
      </div>
    </header>
  )
}
