import { useMemo, useState } from 'react'
import Icon from '../components/Icon'
import Hero, { StackCard } from '../components/Hero'
import { Avatar, CountUp, Trend } from '../components/ui'
import { Donut, Funnel, LineChart } from '../components/Charts'
import { FUNNEL, KPIS, SOURCE_COLORS, SOURCES } from '../data/seed'
import { monthlyRevenue, revenueYtd } from '../lib/revenue'
import { downloadCsv } from '../lib/csv'
import { compact, int, moneyCents, pct, sum } from '../lib/format'
import { useApp } from '../lib/store'

export default function Reports() {
  const { team, toast, intro } = useApp()
  const [lead] = useState(() => (intro ? 1150 : 320))
  const [hot, setHot] = useState(null)
  const months = useMemo(() => monthlyRevenue(), [])
  const ytd = useMemo(() => revenueYtd(), [])
  const target = months.map((m, i) => Math.round(150000 + i * 9000))
  const ranked = [...team].sort((a, b) => b.revenue - a.revenue)
  const best = Math.max(...team.map((m) => m.revenue))
  const total = sum(SOURCES, 'v')

  const exportCsv = () => {
    downloadCsv('revenue-by-month.csv', [['Month', 'Revenue', 'Target'], ...months.map((m, i) => [m.m, m.v.toFixed(2), target[i]])])
    toast('Export ready', 'revenue-by-month.csv has been downloaded.', { icon: 'download' })
  }

  const tiles = [
    { label: 'Revenue YTD', icon: 'dollar', value: ytd, format: moneyCents, dimFraction: true, delta: 18.42 },
    { label: 'Deals won', icon: 'trophy', value: KPIS.won.value, format: int, delta: KPIS.won.delta },
    { label: 'Win rate', icon: 'target', value: KPIS.winRate.value, format: pct, dimFraction: true, delta: KPIS.winRate.delta },
    { label: 'Avg. sales cycle', icon: 'clock', value: 32, format: (n) => `${Math.round(n)} days`, delta: -6.25, good: true },
  ]

  return (
    <>
      <Hero
        eyebrow="Revenue, conversion and team results at a glance"
        title="Sales Reports"
        actions={
          <button type="button" className="btn white xl rv" style={{ '--i': 2 }} onClick={exportCsv}>
            <Icon name="download" size={19} />
            Export CSV
          </button>
        }
        aside={<StackCard tag="Jan – Nov 2026" mark="YTD" value={ytd} delta={18.42} deltaLabel="vs. last year" progress={ytd / 3200000} foot="Annual target $3.2M" lead={lead - 250} />}
      />

      <div className="report-tiles">
        {tiles.map((t, i) => (
          <section key={t.label} className="card tile" style={{ '--d': `${i * 60}ms` }}>
            <header className="kpi-head rv" style={{ '--i': 0 }}>
              <h3>{t.label}</h3>
              <span className="kpi-ic">
                <Icon name={t.icon} size={18} />
              </span>
            </header>
            <strong className="kpi-val rv" style={{ '--i': 1 }}>
              <CountUp value={t.value} format={t.format} dimFraction={t.dimFraction} delay={lead + i * 80} />
            </strong>
            <Trend className={`rv ${t.good ? 'invert' : ''}`} style={{ '--i': 2 }} value={t.delta} label="vs. last quarter" />
          </section>
        ))}
      </div>

      <div className="report-grid">
        <section className="card rep-revenue" style={{ '--d': '120ms' }}>
          <header className="card-head rv" style={{ '--i': 0 }}>
            <div>
              <h2 className="card-title">Revenue vs. Target</h2>
              <p className="card-sub">Monthly closed revenue, 2026</p>
            </div>
            <div className="legend">
              <span>
                <i style={{ background: 'var(--accent)' }} />
                Revenue
              </span>
              <span>
                <i className="dash" />
                Target
              </span>
            </div>
          </header>
          <LineChart
            labels={months.map((m) => m.m)}
            series={[
              { name: 'Revenue', color: '#14917f', values: months.map((m) => Math.round(m.v)), fill: true },
              { name: 'Target', color: '#3a332c', values: target, dashed: true },
            ]}
          />
        </section>

        <section className="card rep-funnel" style={{ '--d': '180ms' }}>
          <header className="card-head rv" style={{ '--i': 0 }}>
            <div>
              <h2 className="card-title">Conversion Funnel</h2>
              <p className="card-sub">Lead to closed won, this quarter</p>
            </div>
          </header>
          <Funnel steps={FUNNEL} />
        </section>

        <section className="card rep-team" style={{ '--d': '240ms' }}>
          <header className="card-head rv" style={{ '--i': 0 }}>
            <h2 className="card-title">Team Performance</h2>
            <span className="muted-label">Revenue · YTD</span>
          </header>
          <ul className="team-bars">
            {ranked.map((m, i) => (
              <li key={m.id} className="rv" style={{ '--i': 1 + i * 0.6 }}>
                <Avatar initials={m.initials} hue={m.hue} size={36} />
                <div>
                  <div className="tb-top">
                    <b>{m.name}</b>
                    <span>{compact(m.revenue)}</span>
                  </div>
                  <span className="tb-track">
                    <i style={{ '--p': m.revenue / best, '--i': i, '--h': m.hue }} />
                    <em style={{ left: `${(m.quota / best) * 100}%` }} title={`Quota ${compact(m.quota)}`} />
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="card rep-sources" style={{ '--d': '300ms' }}>
          <header className="card-head rv" style={{ '--i': 0 }}>
            <h2 className="card-title">Lead Sources</h2>
            <span className="muted-label">{int(total)} leads</span>
          </header>
          <div className="src-body">
            <Donut data={SOURCES} colors={SOURCE_COLORS} size={168} stroke={20} active={hot} onActive={setHot}>
              <strong>{hot != null ? `${((SOURCES[hot].v / total) * 100).toFixed(0)}%` : int(total)}</strong>
              <small>{hot != null ? SOURCES[hot].name : 'Total'}</small>
            </Donut>
            <ul className="src-legend" onPointerLeave={() => setHot(null)}>
              {SOURCES.map((s, i) => (
                <li key={s.name} className={`rv ${hot === i ? 'hot' : ''}`} style={{ '--i': 1 + i * 0.6 }} onPointerEnter={() => setHot(i)}>
                  <i style={{ background: SOURCE_COLORS[i] }} />
                  <span>{s.name}</span>
                  <b>{int(s.v)}</b>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>
    </>
  )
}
