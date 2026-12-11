import { useMemo, useState } from 'react'
import Icon from '../components/Icon'
import Hero, { StackCard } from '../components/Hero'
import { Avatar, Empty, Segmented, StatusPill } from '../components/ui'
import { KPIS, LEAD_STATUSES } from '../data/seed'
import { downloadCsv } from '../lib/csv'
import { ago, initialsOf, int } from '../lib/format'
import { useApp } from '../lib/store'

const COLS = [
  { key: 'name', label: 'Lead' },
  { key: 'company', label: 'Company' },
  { key: 'source', label: 'Source' },
  { key: 'status', label: 'Status' },
  { key: 'score', label: 'Score' },
  { key: 'owner', label: 'Owner' },
  { key: 'value', label: 'Value' },
  { key: 'created', label: 'Added' },
]

const hueOf = (s) => [...s].reduce((h, c) => (h * 17 + c.charCodeAt(0)) % 360, 3)

export default function Leads() {
  const { leads, owner, openModal, convertLead, toast, intro } = useApp()
  const [lead] = useState(() => (intro ? 1150 : 320))
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('All')
  const [sort, setSort] = useState({ key: 'created', dir: -1 })

  const counts = useMemo(() => Object.fromEntries(LEAD_STATUSES.map((s) => [s, leads.filter((l) => l.status === s).length])), [leads])
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const list = leads.filter(
      (l) => (status === 'All' || l.status === status) && (!needle || `${l.name} ${l.company} ${l.email} ${l.source}`.toLowerCase().includes(needle)),
    )
    const val = (l) => (sort.key === 'owner' ? owner(l.owner).name : l[sort.key])
    return [...list].sort((a, b) => {
      const x = val(a)
      const y = val(b)
      return (typeof x === 'string' ? x.localeCompare(y) : x - y) * sort.dir
    })
  }, [leads, q, status, sort, owner])

  const sortBy = (key) => setSort((s) => (s.key === key ? { key, dir: -s.dir } : { key, dir: key === 'name' || key === 'company' ? 1 : -1 }))

  const exportCsv = () => {
    downloadCsv('leads.csv', [
      ['Name', 'Company', 'Email', 'Source', 'Status', 'Score', 'Owner', 'Value'],
      ...rows.map((l) => [l.name, l.company, l.email, l.source, l.status, l.score, owner(l.owner).name, l.value]),
    ])
    toast('Export ready', `${rows.length} leads saved to leads.csv.`, { icon: 'download' })
  }

  const qualified = counts.Qualified ?? 0

  return (
    <>
      <Hero
        eyebrow="Capture, score, and qualify every new opportunity"
        title="Lead Inbox"
        actions={
          <>
            <button type="button" className="btn white xl rv" style={{ '--i': 2 }} onClick={() => openModal('lead')}>
              <Icon name="userPlus" size={19} />
              New Lead
            </button>
            <button type="button" className="btn white xl rv" style={{ '--i': 3 }} onClick={exportCsv}>
              <Icon name="download" size={19} />
              Export CSV
            </button>
          </>
        }
        aside={
          <StackCard
            tag="This quarter"
            mark="LEADS"
            value={KPIS.leads.value + leads.length - 14}
            format={int}
            delta={KPIS.leads.delta}
            foot={`${qualified} qualified · ${counts.New ?? 0} waiting for first touch`}
            lead={lead - 250}
          />
        }
      />

      <section className="card table-card" style={{ '--d': '0ms' }}>
        <div className="toolbar rv" style={{ '--i': 0 }}>
          <Segmented
            label="Filter by status"
            value={status}
            onChange={setStatus}
            items={[{ key: 'All', label: 'All', count: leads.length }, ...LEAD_STATUSES.map((s) => ({ key: s, label: s, count: counts[s] }))]}
          />
          <label className="search">
            <Icon name="search" size={18} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search leads, companies, emails…" aria-label="Search leads" />
            {q ? (
              <button type="button" onClick={() => setQ('')} aria-label="Clear search">
                <Icon name="close" size={14} />
              </button>
            ) : null}
          </label>
        </div>

        <div className="table-wrap">
          <div className="table leads-table" role="table" aria-label="Leads">
            <div className="tr th rv" role="row" style={{ '--i': 1 }}>
              {COLS.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  role="columnheader"
                  className={`th-cell ${sort.key === c.key ? 'sorted' : ''}`}
                  onClick={() => sortBy(c.key)}
                  aria-sort={sort.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
                >
                  {c.label}
                  <Icon name={sort.key === c.key ? 'chevDown' : 'sort'} size={13} stroke={2} className={sort.key === c.key && sort.dir === 1 ? 'flip' : ''} />
                </button>
              ))}
              <span role="columnheader" className="th-cell end">
                <span className="sr-only">Actions</span>
              </span>
            </div>

            {rows.map((l, r) => {
              const o = owner(l.owner)
              return (
                <div key={l.id} className="tr row" role="row" style={{ '--r': Math.min(r, 12) }}>
                  <span role="cell" className="cell-lead">
                    <Avatar initials={initialsOf(l.name)} hue={hueOf(l.name)} size={36} />
                    <span>
                      <b>{l.name}</b>
                      <small>{l.email}</small>
                    </span>
                  </span>
                  <span role="cell">{l.company}</span>
                  <span role="cell" className="muted">
                    {l.source}
                  </span>
                  <span role="cell">
                    <StatusPill status={l.status} />
                  </span>
                  <span role="cell" className="cell-score">
                    <i className={l.score >= 75 ? 'hi' : l.score >= 50 ? 'mid' : 'lo'} style={{ '--p': l.score / 100 }} />
                    <b>{l.score}</b>
                  </span>
                  <span role="cell" className="cell-owner">
                    <Avatar initials={o.initials} hue={o.hue} size={26} />
                    {o.name.split(' ')[0]}
                  </span>
                  <span role="cell" className="num">
                    {l.value ? `$${l.value.toLocaleString('en-US')}` : '—'}
                  </span>
                  <span role="cell" className="muted">
                    {ago(l.created)}
                  </span>
                  <span role="cell" className="end">
                    {l.status === 'Qualified' ? (
                      <button type="button" className="btn tiny solid" onClick={() => convertLead(l.id)}>
                        Convert
                      </button>
                    ) : (
                      <a className="icon-btn sm" href={`mailto:${l.email}`} aria-label={`Email ${l.name}`}>
                        <Icon name="mail" size={16} />
                      </a>
                    )}
                  </span>
                </div>
              )
            })}
          </div>
          {!rows.length ? <Empty title="No leads match" body="Try a different status or search term." /> : null}
        </div>
      </section>
    </>
  )
}
