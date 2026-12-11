import { useCallback, useMemo, useState } from 'react'
import Icon from '../components/Icon'
import Hero, { StackCard } from '../components/Hero'
import { Avatar, Checkbox, CompanyLogo, CountUp, MenuItem, Popover, StagePill, Trend } from '../components/ui'
import { ActivityBars, Donut, Gauge, MiniBars, RevenueBars, Sparkline, StageColumns, Ticks } from '../components/Charts'
import { ACTIVITY, ACTIVITY_SERIES, KPIS, MEETINGS, OPEN_STAGES, SOURCE_COLORS, SOURCES, STAGES, TODAY_STATS, WEEK } from '../data/seed'
import { RANGES, revenueRange } from '../lib/revenue'
import { downloadCsv } from '../lib/csv'
import { compact, daysFrom, dueLabel, int, moneyCents, parseClose, pct, sum, when } from '../lib/format'
import { useApp, useInView } from '../lib/store'

/* ---------------- Revenue overview ---------------- */
function OverviewCard({ lead }) {
  const { toast } = useApp()
  const [range, setRange] = useState('year')
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const data = revenueRange(range)
  const meta = RANGES.find((r) => r.id === range)

  const exportCsv = () => {
    downloadCsv(`revenue-${range}.csv`, [['Period', 'Revenue (USD)', 'Change %', 'Forecast'], ...data.buckets.map((b) => [b.label, b.v.toFixed(2), b.delta.toFixed(2), b.forecast ? 'yes' : 'no'])])
    toast('Export ready', `revenue-${range}.csv has been downloaded.`, { icon: 'download' })
  }

  return (
    <section className="card overview" style={{ '--d': '0ms' }}>
      <header className="ov-head">
        <div className="rv" style={{ '--i': 0 }}>
          <h2 className="card-title">Revenue Overview</h2>
          <p className="card-sub">{meta.hint} · closed won</p>
        </div>
        <div className="ov-tools rv" style={{ '--i': 1 }}>
          <div className="anchor">
            <button type="button" className={`select ${open ? 'on' : ''}`} onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
              {meta.label}
              <Icon name="chevDown" size={16} stroke={2} />
            </button>
            <Popover open={open} onClose={close} className="range-pop" label="Date range">
              {RANGES.map((r) => (
                <MenuItem
                  key={r.id}
                  on={r.id === range}
                  hint={r.hint}
                  onClick={() => {
                    setRange(r.id)
                    close()
                  }}
                >
                  {r.label}
                </MenuItem>
              ))}
            </Popover>
          </div>
          <button type="button" className="round-btn" onClick={exportCsv} aria-label="Export revenue as CSV" title="Export CSV">
            <Icon name="share" size={18} />
          </button>
        </div>
      </header>

      <div className="ov-total rv" style={{ '--i': 2 }}>
        <strong className="big-num">
          <CountUp value={data.total} format={moneyCents} dimFraction delay={lead} duration={1700} />
        </strong>
        <Trend value={data.trend} label={range === 'year' ? 'vs. last year' : 'vs. previous period'} />
      </div>

      <RevenueBars key={range} data={data} />
    </section>
  )
}

/* ---------------- KPI tiles with a graph in each ---------------- */
function Kpi({ title, icon, children, graph, d }) {
  return (
    <section className="card kpi" style={{ '--d': `${d}ms` }}>
      <header className="kpi-head rv" style={{ '--i': 0 }}>
        <h3>{title}</h3>
        <span className="kpi-ic">
          <Icon name={icon} size={19} />
        </span>
      </header>
      <div className="kpi-body">
        <div className="kpi-nums rv" style={{ '--i': 1 }}>
          {children}
        </div>
        <div className="kpi-graph rv" style={{ '--i': 2 }}>
          {graph}
        </div>
      </div>
    </section>
  )
}

function KpiGrid({ lead, leads }) {
  const extraLeads = leads.length - 14
  return (
    <div className="kpis">
      <Kpi title="New Leads" icon="userPlus" d={70} graph={<Sparkline values={KPIS.leads.spark} />}>
        <strong className="kpi-val">
          <CountUp value={KPIS.leads.value + extraLeads} delay={lead + 120} />
        </strong>
        <Trend value={KPIS.leads.delta} />
      </Kpi>
      <Kpi title="Deals Won" icon="trophy" d={130} graph={<MiniBars data={KPIS.won.week} />}>
        <strong className="kpi-val">
          <CountUp value={KPIS.won.value} delay={lead + 180} />
        </strong>
        <Trend value={KPIS.won.delta} />
      </Kpi>
      <Kpi
        title="Win Rate"
        icon="target"
        d={190}
        graph={
          <div className="gauge-wrap">
            <div className="gauge-legend">
              <div>
                <i />
                Won <b>{KPIS.won.value}</b>
              </div>
              <div>
                <i />
                Lost <b>{Math.round(KPIS.won.value / (KPIS.winRate.value / 100)) - KPIS.won.value}</b>
              </div>
            </div>
            <Gauge value={KPIS.winRate.value / 100} />
          </div>
        }
      >
        <strong className="kpi-val">
          <CountUp value={KPIS.winRate.value} format={pct} dimFraction delay={lead + 240} />
        </strong>
        <Trend value={KPIS.winRate.delta} />
      </Kpi>
      <Kpi
        title="Avg. Deal Size"
        icon="dollar"
        d={250}
        graph={
          <div className="kpi-target">
            <Ticks value={KPIS.avgDeal.value / KPIS.avgDeal.target} />
            <small>
              {Math.round((KPIS.avgDeal.value / KPIS.avgDeal.target) * 100)}% of {compact(KPIS.avgDeal.target)} goal
            </small>
          </div>
        }
      >
        <strong className="kpi-val">
          <CountUp value={KPIS.avgDeal.value} format={moneyCents} dimFraction delay={lead + 300} />
        </strong>
        <Trend value={KPIS.avgDeal.delta} />
      </Kpi>
    </div>
  )
}

/* ---------------- Recent deals (the reference's transactions list) ---------------- */
function RecentDeals() {
  const { deals, go, owner } = useApp()
  const rows = useMemo(() => [...deals].sort((a, b) => b.updated - a.updated).slice(0, 5), [deals])
  return (
    <section className="card recent" style={{ '--d': '0ms' }}>
      <header className="card-head rv" style={{ '--i': 0 }}>
        <h2 className="card-title">Recent Deals</h2>
        <button type="button" className="link" onClick={() => go('deals')}>
          View All
        </button>
      </header>
      <ul className="deal-list">
        {rows.map((d, r) => {
          const o = owner(d.owner)
          return (
            <li key={d.id} className="deal-row" style={{ '--r': r }}>
              <CompanyLogo name={d.company} />
              <div className="deal-main">
                <b>{d.title}</b>
                <small>
                  {d.company} · {when(d.updated)}
                </small>
              </div>
              <StagePill stage={d.stage} />
              <span className="deal-owner">
                <Avatar initials={o.initials} hue={o.hue} size={26} />
                <span>{o.name.split(' ')[0]}</span>
              </span>
              <strong className={`deal-amt ${d.stage === 'Won' ? 'won' : d.stage === 'Lost' ? 'lost' : ''}`}>
                {d.stage === 'Won' ? '+' : ''}${d.value.toLocaleString('en-US')}
              </strong>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/* ---------------- Pipeline performance ---------------- */
function PipelineCard({ lead }) {
  const { deals, go } = useApp()
  const [hot, setHot] = useState(null)
  const stages = useMemo(
    () =>
      STAGES.map((s) => {
        const list = deals.filter((d) => d.stage === s.id)
        return { name: s.id, tone: s.tone, value: sum(list), count: list.length }
      }),
    [deals],
  )
  const weighted = useMemo(() => deals.reduce((t, d) => t + (OPEN_STAGES.includes(d.stage) ? d.value * STAGES.find((s) => s.id === d.stage).prob : 0), 0), [deals])
  const resting = stages.reduce((best, s, i) => (OPEN_STAGES.includes(s.name) && s.value > stages[best].value ? i : best), 0)

  return (
    <section className="card pipeline" style={{ '--d': '70ms' }}>
      <header className="card-head rv" style={{ '--i': 0 }}>
        <h2 className="card-title">Pipeline Performance</h2>
        <button type="button" className="link" onClick={() => go('deals')}>
          View All
        </button>
      </header>
      <div className="pl-total rv" style={{ '--i': 1 }}>
        <strong className="big-num">
          <CountUp value={weighted} format={moneyCents} dimFraction delay={lead} duration={1600} />
        </strong>
        <span className="muted-label">Weighted forecast</span>
      </div>
      <StageColumns stages={stages} active={hot ?? resting} onActive={setHot} />
    </section>
  )
}

/* ---------------- Lead sources ---------------- */
function SourcesCard() {
  const [hot, setHot] = useState(null)
  const total = sum(SOURCES, 'v')
  const shown = hot != null ? SOURCES[hot] : null
  return (
    <section className="card sources" style={{ '--d': '0ms' }}>
      <header className="card-head rv" style={{ '--i': 0 }}>
        <h2 className="card-title">Lead Sources</h2>
        <span className="muted-label">This quarter</span>
      </header>
      <div className="src-body">
        <Donut data={SOURCES} colors={SOURCE_COLORS} size={156} stroke={18} active={hot} onActive={setHot}>
          <strong>{shown ? int(shown.v) : <CountUp value={total} delay={300} />}</strong>
          <small>{shown ? shown.name : 'Total leads'}</small>
        </Donut>
        <ul className="src-legend" onPointerLeave={() => setHot(null)}>
          {SOURCES.map((s, i) => (
            <li key={s.name} className={`rv ${hot === i ? 'hot' : ''}`} style={{ '--i': 1 + i * 0.6 }} onPointerEnter={() => setHot(i)}>
              <i style={{ background: SOURCE_COLORS[i] }} />
              <span>{s.name}</span>
              <b>{((s.v / total) * 100).toFixed(1)}%</b>
            </li>
          ))}
        </ul>
      </div>
      <dl className="src-foot rv" style={{ '--i': 5 }}>
        <div>
          <dt>Top source</dt>
          <dd>Website · 436</dd>
        </div>
        <div>
          <dt>Best conversion</dt>
          <dd>Referral · 31%</dd>
        </div>
        <div>
          <dt>Cost per lead</dt>
          <dd>$42.80</dd>
        </div>
      </dl>
    </section>
  )
}

/* ---------------- Top performers ---------------- */
function PerformersCard() {
  const { team, go } = useApp()
  const ranked = [...team].sort((a, b) => b.revenue - a.revenue)
  return (
    <section className="card performers" style={{ '--d': '70ms' }}>
      <header className="card-head rv" style={{ '--i': 0 }}>
        <h2 className="card-title">Top Performers</h2>
        <button type="button" className="link" onClick={() => go('reports')}>
          Reports
        </button>
      </header>
      <ol className="perf-list">
        {ranked.map((m, i) => {
          const p = m.revenue / m.quota
          return (
            <li key={m.id} className="perf rv" style={{ '--i': 1 + i * 0.7 }}>
              <span className={`rank r${i + 1}`}>{i + 1}</span>
              <Avatar initials={m.initials} hue={m.hue} size={38} />
              <div className="perf-main">
                <div className="perf-top">
                  <b>{m.name}</b>
                  <strong>{compact(m.revenue)}</strong>
                </div>
                <div className="perf-bar" role="progressbar" aria-valuenow={Math.round(p * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`${m.name} quota`}>
                  <i style={{ '--p': Math.min(1, p), '--i': i }} className={p >= 1 ? 'over' : ''} />
                </div>
                <small>
                  {m.deals} deals · {Math.round(p * 100)}% of quota
                </small>
              </div>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/* ---------------- Today's tasks ---------------- */
const TASK_ICON = { call: 'phone', meeting: 'users', email: 'mail', demo: 'video' }
function TasksCard() {
  const { tasks, toggleTask } = useApp()
  const left = tasks.filter((t) => !t.done).length
  const done = tasks.length - left
  return (
    <section className="card tasks" style={{ '--d': '140ms' }}>
      <header className="card-head rv" style={{ '--i': 0 }}>
        <h2 className="card-title">Today’s Tasks</h2>
        <span className="task-count">
          <i style={{ '--p': done / tasks.length }} />
          {done}/{tasks.length}
        </span>
      </header>
      <ul className="task-list">
        {tasks.map((t, i) => (
          <li key={t.id} className={`task rv ${t.done ? 'done' : ''}`} style={{ '--i': 1 + i * 0.6 }}>
            <Checkbox checked={t.done} onChange={() => toggleTask(t.id)} label={`Mark “${t.title}” ${t.done ? 'not done' : 'done'}`} />
            <span className={`task-ic ${t.type}`}>
              <Icon name={TASK_ICON[t.type]} size={16} />
            </span>
            <div className="task-main">
              <b>{t.title}</b>
              <small>{t.with}</small>
            </div>
            <span className={`task-due ${t.priority}`}>{t.due}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/* ---------------- today strip in the hero ---------------- */
const fmt12 = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number)
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
const NOW = '10:00'

function TodayStrip() {
  const { tasks } = useApp()
  const today = MEETINGS.filter((m) => m.day === 20)
  const next = today.find((m) => m.end > NOW)
  const open = tasks.filter((t) => !t.done).length
  const callP = TODAY_STATS.calls / TODAY_STATS.callGoal
  return (
    <div className="glance rv" style={{ '--i': 5 }} aria-label="Today at a glance">
      <div className="glance-item">
        <span className="gl-ic">
          <Icon name="phone" size={17} />
        </span>
        <div>
          <b>
            {TODAY_STATS.calls}
            <small>/{TODAY_STATS.callGoal} calls</small>
          </b>
          <em>{Math.round(callP * 100)}% of daily goal</em>
        </div>
        <i className="gl-ring" style={{ '--p': callP }} aria-hidden="true" />
      </div>
      <div className="glance-item">
        <span className="gl-ic">
          <Icon name="calendar" size={17} />
        </span>
        <div>
          <b>
            {today.length} <small>meetings</small>
          </b>
          <em className="hi">{next ? `Next at ${fmt12(next.start)}` : 'All done today'}</em>
        </div>
      </div>
      <div className="glance-item">
        <span className="gl-ic">
          <Icon name="flame" size={17} />
        </span>
        <div>
          <b>
            {open} <small>open tasks</small>
          </b>
          <em className="warn">{TODAY_STATS.overdue} overdue</em>
        </div>
      </div>
    </div>
  )
}

/* ---------------- sales activity ---------------- */
function ActivityCard() {
  const [hidden, setHidden] = useState([])
  const toggle = (k) => setHidden((h) => (h.includes(k) ? h.filter((x) => x !== k) : h.length >= ACTIVITY_SERIES.length - 1 ? h : [...h, k]))
  return (
    <section className="card activity" style={{ '--d': '0ms' }}>
      <header className="card-head rv" style={{ '--i': 0 }}>
        <div>
          <h2 className="card-title">Sales Activity</h2>
          <p className="card-sub">Team touches · last 14 days</p>
        </div>
        <span className="muted-label">Nov 7 – Nov 20</span>
      </header>
      <div className="act-legend rv" style={{ '--i': 1 }}>
        {ACTIVITY_SERIES.map((s) => (
          <button
            key={s.key}
            type="button"
            className={`act-key ${hidden.includes(s.key) ? 'off' : ''}`}
            onClick={() => toggle(s.key)}
            aria-pressed={!hidden.includes(s.key)}
            title={hidden.includes(s.key) ? `Show ${s.label}` : `Hide ${s.label}`}
          >
            <span>
              <i style={{ background: s.color }} />
              {s.label}
            </span>
            <strong>
              <CountUp value={sum(ACTIVITY, s.key)} delay={400} />
            </strong>
            <Trend value={s.delta} label="" />
          </button>
        ))}
      </div>
      <ActivityBars days={ACTIVITY} series={ACTIVITY_SERIES} hidden={hidden} />
    </section>
  )
}

/* ---------------- this week's schedule ---------------- */
const KIND = {
  video: { icon: 'video', label: 'Video' },
  room: { icon: 'building', label: 'In person' },
  phone: { icon: 'phone', label: 'Phone' },
}
function ScheduleCard() {
  const { toast } = useApp()
  const [day, setDay] = useState(20)
  const list = MEETINGS.filter((m) => m.day === day)
  const nextId = day === 20 ? list.find((m) => m.end > NOW)?.id : null
  return (
    <section className="card schedule" style={{ '--d': '70ms' }}>
      <header className="card-head rv" style={{ '--i': 0 }}>
        <div>
          <h2 className="card-title">Schedule</h2>
          <p className="card-sub">Week of Nov 16, 2026</p>
        </div>
        <span className="muted-label">{MEETINGS.length} meetings</span>
      </header>
      <div className="week rv" style={{ '--i': 1 }} role="tablist" aria-label="Pick a day">
        {WEEK.map((w) => {
          const n = MEETINGS.filter((m) => m.day === w.d).length
          return (
            <button
              key={w.d}
              type="button"
              role="tab"
              aria-selected={day === w.d}
              className={`wk-day ${day === w.d ? 'on' : ''} ${w.d === 20 ? 'today' : ''} ${w.d < 20 ? 'past' : ''}`}
              onClick={() => setDay(w.d)}
            >
              <small>{w.w}</small>
              <b>{w.d}</b>
              <span className="wk-dots" aria-label={`${n} meetings`}>
                {Array.from({ length: Math.min(n, 4) }, (_, i) => (
                  <i key={i} />
                ))}
              </span>
            </button>
          )
        })}
      </div>
      <ul className="meet-list" key={day}>
        {list.map((m, i) => {
          const past = day < 20 || (day === 20 && m.end <= NOW)
          const next = m.id === nextId
          return (
            <li key={m.id} className={`meet ${past ? 'past' : ''} ${next ? 'next' : ''}`} style={{ '--i': i }}>
              <div className="meet-time">
                <b>{fmt12(m.start)}</b>
                <small>{fmt12(m.end)}</small>
              </div>
              <span className={`meet-bar ${m.kind}`} />
              <div className="meet-main">
                <b>{m.title}</b>
                <small>
                  <Icon name={KIND[m.kind].icon} size={13} />
                  {m.with} · {m.company}
                </small>
              </div>
              {next && m.kind === 'video' ? (
                <button type="button" className="btn tiny solid" onClick={() => toast('Joining call', `${m.title} with ${m.with}`, { icon: 'video' })}>
                  Join
                </button>
              ) : next ? (
                <span className="meet-tag">Next</span>
              ) : past ? (
                <span className="meet-done" aria-label="Done">
                  <Icon name="check" size={13} stroke={2.4} />
                </span>
              ) : (
                <span className="meet-kind">{KIND[m.kind].label}</span>
              )}
            </li>
          )
        })}
        {!list.length ? (
          <li className="meet-empty">
            <Icon name="sparkle" size={18} />
            No meetings — a good day for prospecting.
          </li>
        ) : null}
      </ul>
    </section>
  )
}

/* ---------------- deals closing soon ---------------- */
function ClosingCard() {
  const { deals, owner, go } = useApp()
  const rows = useMemo(
    () =>
      deals
        .filter((d) => OPEN_STAGES.includes(d.stage))
        .map((d) => {
          const date = parseClose(d.close)
          return { ...d, date, days: date ? daysFrom(date) : 9999 }
        })
        .sort((a, b) => a.days - b.days)
        .slice(0, 6),
    [deals],
  )
  return (
    <section className="card closing" style={{ '--d': '0ms' }}>
      <header className="card-head rv" style={{ '--i': 0 }}>
        <div>
          <h2 className="card-title">Closing Soon</h2>
          <p className="card-sub">Open deals by expected close date</p>
        </div>
        <button type="button" className="link" onClick={() => go('deals')}>
          View pipeline
        </button>
      </header>
      <div className="cl-wrap">
        <div className="cl-table" role="table" aria-label="Deals closing soon">
          <div className="cl-row cl-th rv" role="row" style={{ '--i': 1 }}>
            <span role="columnheader">Deal</span>
            <span role="columnheader">Stage</span>
            <span role="columnheader">Close date</span>
            <span role="columnheader">Probability</span>
            <span role="columnheader" className="r">
              Value
            </span>
          </div>
          {rows.map((d, r) => {
            const o = owner(d.owner)
            const prob = STAGES.find((s) => s.id === d.stage).prob
            return (
              <div key={d.id} className="cl-row" role="row" style={{ '--r': r }}>
                <span role="cell" className="cl-deal">
                  <CompanyLogo name={d.company} size={36} />
                  <span>
                    <b>{d.title}</b>
                    <small>
                      {d.company} · <Avatar initials={o.initials} hue={o.hue} size={16} /> {o.name.split(' ')[0]}
                    </small>
                  </span>
                </span>
                <span role="cell">
                  <StagePill stage={d.stage} />
                </span>
                <span role="cell" className={`cl-due ${d.days <= 21 ? 'soon' : ''} ${d.days < 0 ? 'late' : ''}`}>
                  <b>{d.close}</b>
                  <small>{d.date ? dueLabel(d.days) : 'No date yet'}</small>
                </span>
                <span role="cell" className="cl-prob">
                  <i style={{ '--p': prob, '--r': r }} />
                  <b>{Math.round(prob * 100)}%</b>
                </span>
                <span role="cell" className="r cl-val">
                  ${d.value.toLocaleString('en-US')}
                </span>
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}

/* ---------------- live activity feed ---------------- */
function FeedCard() {
  const { feed } = useApp()
  return (
    <section className="card feed" style={{ '--d': '70ms' }}>
      <header className="card-head rv" style={{ '--i': 0 }}>
        <h2 className="card-title">Activity Feed</h2>
        <span className="live-tag">
          <i />
          Live
        </span>
      </header>
      <ol className="feed-list">
        {feed.slice(0, 6).map((f, i) => (
          <li key={f.id} className={`feed-item ${f.time === 'Just now' ? 'fresh' : ''}`} style={{ '--i': i }}>
            <span className={`feed-ic ${f.tone}`}>
              <Icon name={f.icon} size={15} />
            </span>
            <div>
              <p>
                <b>{f.who}</b> {f.verb} <b>{f.what}</b>
              </p>
              <small>
                {f.meta} · {f.time}
              </small>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

/* ---------------- lower rows hold their entrance until scrolled to ---------------- */
function Row({ className, children }) {
  const [ref, seen] = useInView()
  return (
    <div ref={ref} className={`row ${className} reveal ${seen ? 'in' : ''}`}>
      {children}
    </div>
  )
}

export default function Dashboard() {
  const { user, deals, leads, openModal, intro } = useApp()
  const [lead] = useState(() => (intro ? 1150 : 320))
  const open = deals.filter((d) => OPEN_STAGES.includes(d.stage))
  const won = deals.filter((d) => d.stage === 'Won').length
  const lost = deals.filter((d) => d.stage === 'Lost').length

  return (
    <>
      <Hero
        eyebrow="Friday, November 20 · Here’s what’s happening across your pipeline today"
        title={`Welcome Back, ${user.first}!`}
        actions={
          <>
            <button type="button" className="btn white xl rv" style={{ '--i': 3 }} onClick={() => openModal('lead')}>
              <Icon name="userPlus" size={19} />
              New Lead
            </button>
            <button type="button" className="btn white xl rv" style={{ '--i': 4 }} onClick={() => openModal('deal')}>
              <Icon name="briefcase" size={19} />
              Add Deal
            </button>
            <TodayStrip />
          </>
        }
        aside={
          <StackCard
            tag="Q4 · 2026"
            mark="PIPELINE"
            value={sum(open)}
            delta={12.46}
            foot={`${open.length} open deals · ${Math.round((won / Math.max(1, won + lost)) * 100)}% closed won`}
            lead={lead - 250}
          />
        }
      />

      <div className="dash">
        <div className="row row-a">
          <OverviewCard lead={lead} />
          <KpiGrid lead={lead} leads={leads} />
        </div>
        <Row className="row-b">
          <RecentDeals />
          <PipelineCard lead={lead} />
        </Row>
        <Row className="row-d">
          <ActivityCard />
          <ScheduleCard />
        </Row>
        <Row className="row-c">
          <SourcesCard />
          <PerformersCard />
          <TasksCard />
        </Row>
        <Row className="row-e">
          <ClosingCard />
          <FeedCard />
        </Row>
      </div>
    </>
  )
}
