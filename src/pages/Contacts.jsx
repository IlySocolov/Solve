import { useMemo, useState } from 'react'
import Icon from '../components/Icon'
import Hero, { StackCard } from '../components/Hero'
import { Avatar, Empty } from '../components/ui'
import { ago, initialsOf, int } from '../lib/format'
import { useApp } from '../lib/store'

export default function Contacts() {
  const { contacts, deals, openModal, intro } = useApp()
  const [lead] = useState(() => (intro ? 1150 : 320))
  const [q, setQ] = useState('')
  const [tag, setTag] = useState('All')

  const tags = useMemo(() => ['All', ...new Set(contacts.flatMap((c) => c.tags))], [contacts])
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return contacts.filter(
      (c) => (tag === 'All' || c.tags.includes(tag)) && (!needle || `${c.name} ${c.company} ${c.role} ${c.email}`.toLowerCase().includes(needle)),
    )
  }, [contacts, q, tag])

  const openDeals = (company) => deals.filter((d) => d.company === company && !['Won', 'Lost'].includes(d.stage)).length

  return (
    <>
      <Hero
        eyebrow="Every buyer, champion and decision maker in one place"
        title="Contacts & Accounts"
        actions={
          <button type="button" className="btn white xl rv" style={{ '--i': 3 }} onClick={() => openModal('lead')}>
            <Icon name="userPlus" size={19} />
            New Contact
          </button>
        }
        aside={<StackCard tag="All accounts" mark="CONTACTS" value={2480} format={int} delta={4.12} foot="186 accounts · 64 active this week" lead={lead - 250} />}
      />

      <section className="card contacts-bar" style={{ '--d': '0ms' }}>
        <div className="chips rv" style={{ '--i': 0 }} role="tablist" aria-label="Filter by tag">
          {tags.map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tag === t} className={`chip ${tag === t ? 'on' : ''}`} onClick={() => setTag(t)}>
              {t}
            </button>
          ))}
        </div>
        <label className="search rv" style={{ '--i': 1 }}>
          <Icon name="search" size={18} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people or companies…" aria-label="Search contacts" />
        </label>
      </section>

      <div className="contact-grid">
        {list.map((c, i) => {
          const n = openDeals(c.company)
          return (
            <article key={c.id} className="card contact" style={{ '--d': `${80 + Math.min(i, 8) * 45}ms` }}>
              <div className="ct-top rv" style={{ '--i': 0 }}>
                <Avatar initials={initialsOf(c.name)} hue={c.hue} size={52} />
                <div>
                  <b>{c.name}</b>
                  <small>
                    {c.role} · {c.company}
                  </small>
                </div>
              </div>
              <div className="ct-tags rv" style={{ '--i': 1 }}>
                {c.tags.map((t) => (
                  <span key={t} className="tag">
                    {t}
                  </span>
                ))}
              </div>
              <dl className="ct-meta rv" style={{ '--i': 2 }}>
                <div>
                  <dt>Open deals</dt>
                  <dd>{n}</dd>
                </div>
                <div>
                  <dt>Last contact</dt>
                  <dd>{ago(c.last)}</dd>
                </div>
              </dl>
              <div className="ct-actions rv" style={{ '--i': 3 }}>
                <a className="btn soft" href={`mailto:${c.email}`}>
                  <Icon name="mail" size={16} />
                  Email
                </a>
                <a className="btn soft" href={`tel:${c.phone.replace(/\s/g, '')}`}>
                  <Icon name="phone" size={16} />
                  Call
                </a>
              </div>
            </article>
          )
        })}
      </div>
      {!list.length ? (
        <div className="card">
          <Empty icon="users" title="No contacts found" body="Clear the filter or try another name." />
        </div>
      ) : null}
    </>
  )
}
