import { useEffect, useMemo, useRef, useState } from 'react'
import Icon from './Icon'
import { CompanyLogo } from './ui'
import { NAV } from '../data/seed'
import { compact } from '../lib/format'
import { useApp } from '../lib/store'

/** ⌘K — jump to any page, deal, lead or contact, or run a quick action. */
function Palette({ onClose }) {
  const { deals, leads, contacts, go, openModal, markAllRead } = useApp()
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const input = useRef(null)
  const list = useRef(null)

  useEffect(() => {
    input.current?.focus()
  }, [])

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const hit = (...parts) => !needle || parts.join(' ').toLowerCase().includes(needle)
    const run = (fn) => () => {
      onClose()
      fn()
    }
    const pages = NAV.filter((n) => hit(n.label, 'page')).map((n) => ({
      id: `p-${n.id}`,
      icon: n.icon,
      title: n.label,
      sub: 'Go to page',
      hint: 'Page',
      run: run(() => go(n.id)),
    }))
    const actions = [
      { id: 'a-lead', icon: 'userPlus', title: 'Create a new lead', sub: 'Add a prospect to your inbox', run: run(() => openModal('lead')) },
      { id: 'a-deal', icon: 'briefcase', title: 'Add a deal', sub: 'Track a new opportunity', run: run(() => openModal('deal')) },
      { id: 'a-read', icon: 'bell', title: 'Mark notifications as read', sub: 'Clear the unread dot', run: run(markAllRead) },
    ].filter((a) => hit(a.title, a.sub, 'action'))
    const dealHits = deals
      .filter((d) => hit(d.title, d.company, d.stage))
      .slice(0, needle ? 5 : 3)
      .map((d) => ({ id: d.id, company: d.company, title: d.title, sub: `${d.company} · ${d.stage}`, hint: compact(d.value), run: run(() => go('deals')) }))
    const leadHits = needle
      ? leads
          .filter((l) => hit(l.name, l.company, l.email, l.status))
          .slice(0, 4)
          .map((l) => ({ id: l.id, icon: 'userPlus', title: l.name, sub: `${l.company} · ${l.status}`, hint: `Score ${l.score}`, run: run(() => go('leads')) }))
      : []
    const contactHits = needle
      ? contacts
          .filter((c) => hit(c.name, c.company, c.role))
          .slice(0, 4)
          .map((c) => ({ id: c.id, icon: 'users', title: c.name, sub: `${c.role} · ${c.company}`, hint: 'Contact', run: run(() => go('contacts')) }))
      : []
    const out = [
      { name: 'Pages', items: pages },
      { name: 'Quick actions', items: actions },
      { name: needle ? 'Deals' : 'Recent deals', items: dealHits },
      { name: 'Leads', items: leadHits },
      { name: 'Contacts', items: contactHits },
    ].filter((g) => g.items.length)
    let k = 0
    for (const g of out) for (const it of g.items) it.idx = k++
    return out
  }, [q, deals, leads, contacts, go, openModal, markAllRead, onClose])

  const flat = groups.flatMap((g) => g.items)
  const current = Math.min(active, Math.max(0, flat.length - 1))

  useEffect(() => {
    list.current?.querySelector('.pal-item.on')?.scrollIntoView({ block: 'nearest' })
  }, [current])

  const key = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((current + 1) % Math.max(1, flat.length))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((current - 1 + flat.length) % Math.max(1, flat.length))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      flat[current]?.run()
    } else if (e.key === 'Escape') {
      onClose()
    }
  }

  return (
    <div className="pal-veil" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search and commands">
        <label className="pal-input">
          <Icon name="search" size={20} />
          <input
            ref={input}
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setActive(0)
            }}
            onKeyDown={key}
            placeholder="Search deals, leads, contacts or type a command…"
            aria-label="Search"
            role="combobox"
            aria-expanded="true"
            aria-controls="pal-list"
          />
          <kbd>esc</kbd>
        </label>
        <div className="pal-list" id="pal-list" ref={list} role="listbox">
          {groups.map((g) => (
            <section key={g.name}>
              <h4>{g.name}</h4>
              {g.items.map((it) => {
                const i = it.idx
                return (
                  <button
                    key={it.id}
                    type="button"
                    role="option"
                    aria-selected={i === current}
                    className={`pal-item ${i === current ? 'on' : ''}`}
                    style={{ '--i': i }}
                    onPointerMove={() => i !== current && setActive(i)}
                    onClick={it.run}
                  >
                    {it.company ? (
                      <CompanyLogo name={it.company} size={32} />
                    ) : (
                      <span className="pal-ic">
                        <Icon name={it.icon} size={17} />
                      </span>
                    )}
                    <span className="pal-text">
                      <b>{it.title}</b>
                      <small>{it.sub}</small>
                    </span>
                    {it.hint ? <em>{it.hint}</em> : null}
                    <Icon name="arrowRight" size={15} className="pal-go" />
                  </button>
                )
              })}
            </section>
          ))}
          {!flat.length ? (
            <div className="pal-empty">
              <Icon name="search" size={22} />
              <b>No results for “{q}”</b>
              <small>Try a company, a person or a page name.</small>
            </div>
          ) : null}
        </div>
        <footer className="pal-foot">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> to move
          </span>
          <span>
            <kbd>↵</kbd> to open
          </span>
          <span className="pal-brand">Lumen search</span>
        </footer>
      </div>
    </div>
  )
}

export default function CommandPalette({ open, onClose }) {
  return open ? <Palette onClose={onClose} /> : null
}
