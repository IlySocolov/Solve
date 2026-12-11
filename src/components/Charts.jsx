import { useId, useRef, useState } from 'react'
import Icon from './Icon'
import { Chip } from './ui'
import { compact, kLabel, moneyCents } from '../lib/format'
import { niceStep } from '../lib/revenue'

const svgId = (id) => id.replace(/[^a-zA-Z0-9_-]/g, '')

/** Catmull-Rom → cubic Bézier, for soft lines through every point. */
const smooth = (pts, k = 0.18) => {
  if (pts.length < 2) return ''
  let d = `M ${pts[0][0]} ${pts[0][1]}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[i + 2] ?? p2
    d += ` C ${p1[0] + (p2[0] - p0[0]) * k} ${p1[1] + (p2[1] - p0[1]) * k} ${p2[0] - (p3[0] - p1[0]) * k} ${p2[1] - (p3[1] - p1[1]) * k} ${p2[0]} ${p2[1]}`
  }
  return d
}

/* ============================================================
   Revenue overview — the dense bar field from the reference.
   Hovering lights up a small cluster of bars and the black
   tooltip glides along; at rest it sits on today.
   ============================================================ */
export function RevenueBars({ data }) {
  const { buckets, labels, top, ticks, pinned } = data
  const [hover, setHover] = useState(null)
  const plot = useRef(null)
  const n = buckets.length
  const active = hover ?? pinned
  const b = buckets[active]
  const spread = n > 60 ? 3 : n > 40 ? 2 : 1
  const x = ((active + 0.5) / n) * 100
  const h = (b.v / top) * 100
  const [whole, cents] = moneyCents(b.v).split('.')

  const pick = (clientX) => {
    const r = plot.current.getBoundingClientRect()
    const i = Math.floor(((clientX - r.left) / r.width) * n)
    setHover(Math.max(0, Math.min(n - 1, i)))
  }

  const key = (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const step = e.key === 'ArrowLeft' ? -1 : 1
    setHover(Math.max(0, Math.min(n - 1, active + step)))
  }

  return (
    <div className="rev" style={{ '--n': n, '--stagger': `${Math.min(18, 760 / n)}ms` }}>
      <div className="rev-axis" aria-hidden="true">
        {ticks.map((t) => (
          <span key={t} style={{ bottom: `${(t / top) * 100}%` }}>
            {kLabel(t)}
          </span>
        ))}
      </div>
      <div
        className="rev-plot"
        ref={plot}
        tabIndex={0}
        role="img"
        aria-label={`Revenue chart. ${b.label}: ${moneyCents(b.v)}. Use arrow keys to move.`}
        onPointerMove={(e) => pick(e.clientX)}
        onPointerDown={(e) => pick(e.clientX)}
        onPointerLeave={(e) => e.pointerType === 'mouse' && setHover(null)}
        onKeyDown={key}
        onBlur={() => setHover(null)}
      >
        {ticks.map((t) => (
          <i key={t} className="rev-grid" style={{ bottom: `${(t / top) * 100}%` }} />
        ))}
        <div className={`rev-bars ${n > 60 ? 'dense' : n > 40 ? 'mid' : 'wide'}`}>
          {buckets.map((bk, i) => (
            <span
              key={i}
              className={`rev-bar ${Math.abs(i - active) <= spread ? 'hot' : ''} ${bk.forecast ? 'fc' : ''}`}
              style={{ '--h': bk.v / top, '--i': i }}
            />
          ))}
        </div>
        <i className="rev-dot" style={{ left: `${x}%`, bottom: `${h}%` }} />
        <div className={`rev-tip ${x < 16 ? 'l' : x > 84 ? 'r' : ''}`} style={{ left: `${x}%`, bottom: `calc(${h}% + 20px)` }}>
          <div className="rev-tip-row">
            <strong>
              {whole}
              <span className="cents">.{cents}</span>
            </strong>
            {b.forecast ? <span className="chip-delta fc">Forecast</span> : <Chip value={b.delta} />}
          </div>
          <small>for {b.label}</small>
        </div>
      </div>
      <div className="rev-labels" aria-hidden="true">
        {labels.map((l) => (
          <span key={l.at} style={{ left: `${((l.at + 0.5) / n) * 100}%` }}>
            {l.text}
          </span>
        ))}
      </div>
    </div>
  )
}

/* ---------------- Sparkline with a soft area and a live end dot ---------------- */
export function Sparkline({ values, color = 'var(--accent)', height = 58 }) {
  const id = svgId(useId())
  const W = 140
  const H = height
  const min = Math.min(...values)
  const max = Math.max(...values)
  const pts = values.map((v, i) => [(i / (values.length - 1)) * W, 6 + (1 - (v - min) / (max - min || 1)) * (H - 12)])
  const d = smooth(pts)
  const [lx, ly] = pts[pts.length - 1]
  return (
    <div className="spark" style={{ height: H }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity=".32" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path className="spark-area" d={`${d} L ${W} ${H} L 0 ${H} Z`} fill={`url(#${id})`} />
        <path
          className="spark-line"
          d={d}
          pathLength="1"
          fill="none"
          stroke={color}
          strokeWidth="2.4"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <i className="spark-dot" style={{ left: `${(lx / W) * 100}%`, top: `${(ly / H) * 100}%` }} />
    </div>
  )
}

/* ---------------- Seven little bars, today in accent ---------------- */
export function MiniBars({ data }) {
  const [hover, setHover] = useState(null)
  const max = Math.max(...data.map((d) => d.v))
  return (
    <div className="minibars" onPointerLeave={() => setHover(null)} aria-hidden="true">
      {data.map((d, i) => (
        <div
          key={`${d.d}-${i}`}
          className={`mb-col ${i === data.length - 1 ? 'today' : ''} ${hover === i ? 'hot' : ''}`}
          style={{ '--i': i }}
          onPointerEnter={() => setHover(i)}
        >
          {hover === i ? <span className="mb-tip">{d.v}</span> : null}
          <span className="mb-bar" style={{ '--h': d.v / max }} />
          <em>{d.d[0]}</em>
        </div>
      ))}
    </div>
  )
}

/* ---------------- Half-ring gauge with ticks and a knob ---------------- */
export function Gauge({ value }) {
  const v = Math.max(0, Math.min(1, value))
  const a = Math.PI * (1 - v)
  const kx = 60 + 46 * Math.cos(a)
  const ky = 58 - 46 * Math.sin(a)
  const ticks = Array.from({ length: 11 }, (_, i) => {
    const t = Math.PI * (1 - i / 10)
    return [60 + 36 * Math.cos(t), 58 - 36 * Math.sin(t), 60 + 31 * Math.cos(t), 58 - 31 * Math.sin(t)]
  })
  return (
    <svg className="gauge" viewBox="0 0 120 66" width="100%" aria-hidden="true">
      <path className="gauge-track" d="M14 58a46 46 0 0 1 92 0" pathLength="1" />
      <path className="gauge-val" d="M14 58a46 46 0 0 1 92 0" pathLength="1" style={{ strokeDashoffset: 1 - v }} />
      {ticks.map(([x1, y1, x2, y2], i) => (
        <line key={i} className={`gauge-tick ${i / 10 <= v ? 'on' : ''}`} x1={x1} y1={y1} x2={x2} y2={y2} style={{ '--i': i }} />
      ))}
      <g className="gauge-knob">
        <circle cx={kx} cy={ky} r="5.5" />
      </g>
    </svg>
  )
}

/* ---------------- Progress as a row of ticks ---------------- */
export function Ticks({ value, count = 18 }) {
  const on = Math.round(Math.max(0, Math.min(1, value)) * count)
  return (
    <div className="ticks" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <i key={i} className={i < on ? 'on' : ''} style={{ '--i': i, '--t': i / count }} />
      ))}
    </div>
  )
}

/* ---------------- Donut ---------------- */
export function Donut({ data, colors, size = 180, stroke = 22, active, onActive, children }) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const total = data.reduce((s, d) => s + d.v, 0)
  const gap = 5
  const segs = data.map((d, i) => ({
    ...d,
    i,
    len: (d.v / total) * c,
    before: (data.slice(0, i).reduce((s, x) => s + x.v, 0) / total) * c,
  }))
  return (
    <div className="donut" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" className="donut-track" strokeWidth={stroke} />
        {segs.map((s) => (
          <circle
            key={s.name}
            className={`donut-seg ${active != null && active !== s.i ? 'dim' : ''} ${active === s.i ? 'hot' : ''}`}
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={colors[s.i % colors.length]}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${Math.max(0, s.len - gap)} ${c}`}
            strokeDashoffset={-s.before}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            style={{ '--i': s.i, '--c': c }}
            onPointerEnter={() => onActive?.(s.i)}
            onPointerLeave={() => onActive?.(null)}
          />
        ))}
      </svg>
      <div className="donut-center">{children}</div>
    </div>
  )
}

/* ============================================================
   Pipeline columns — the "Investment Performance" chart from
   the reference: frosted columns with a marker at each stage's
   value; the active one fills and wears a black pill.
   ============================================================ */
export function StageColumns({ stages, active, onActive }) {
  const max = Math.max(...stages.map((s) => s.value), 1) * 1.18
  const total = stages.reduce((t, s) => t + s.value, 0) || 1
  return (
    <div className="stages" onPointerLeave={() => onActive(null)}>
      {stages.map((s, i) => {
        const share = (s.value / total) * 100
        return (
          <button
            key={s.name}
            type="button"
            className={`stage ${active === i ? 'hot' : ''} ${s.tone}`}
            style={{ '--h': s.value / max, '--i': i }}
            onPointerEnter={() => onActive(i)}
            onFocus={() => onActive(i)}
            aria-label={`${s.name}: ${compact(s.value)} across ${s.count} deals, ${share.toFixed(1)}% of pipeline`}
          >
            <span className="stage-col">
              <span className="stage-fill" />
              <span className="stage-mark">
                <span className="stage-pill">
                  <Icon name="arrowUpRight" size={12} stroke={2.2} />
                  {share.toFixed(1)}%
                </span>
              </span>
            </span>
            <span className="stage-name">
              <span className="full">{s.name}</span>
              <span className="short" aria-hidden="true">
                {s.name.slice(0, 4)}
              </span>
            </span>
            <span className="stage-meta">
              {compact(s.value)} · {s.count}
            </span>
          </button>
        )
      })}
    </div>
  )
}

/* ---------------- Two-series line chart (reports) ---------------- */
export function LineChart({ labels, series, height = 250, format = compact }) {
  const [hover, setHover] = useState(null)
  const W = 1000
  const H = height
  const peak = Math.max(...series.flatMap((s) => s.values))
  const step = niceStep(peak / 4)
  const top = Math.ceil((peak * 1.04) / step) * step
  const ticks = []
  for (let t = 0; t <= top + 1; t += step) ticks.push(t)
  const n = labels.length
  const x = (i) => (i / (n - 1)) * W
  const y = (v) => 8 + (1 - v / top) * (H - 8)
  const lines = series.map((s) => {
    const d = smooth(s.values.map((v, i) => [x(i), y(v)]))
    return { ...s, d, area: `${d} L ${W} ${H} L 0 ${H} Z` }
  })
  const gid = svgId(useId())

  const move = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    setHover(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / r.width) * (n - 1)))))
  }

  return (
    <div className="lc">
      <div className="lc-axis" aria-hidden="true">
        {ticks.map((t) => (
          <span key={t} style={{ top: `${(y(t) / H) * 100}%` }}>
            {t ? format(t) : '0'}
          </span>
        ))}
      </div>
      <div className="lc-plot" style={{ height: H }} onPointerMove={move} onPointerLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <i key={t} className="lc-grid" style={{ top: `${(y(t) / H) * 100}%` }} />
        ))}
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" width="100%" height={H} aria-hidden="true">
          <defs>
            {lines.map((l, i) => (
              <linearGradient key={l.name} id={`${gid}-${i}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={l.color} stopOpacity=".26" />
                <stop offset="1" stopColor={l.color} stopOpacity="0" />
              </linearGradient>
            ))}
          </defs>
          {lines.map((l, i) => (l.fill ? <path key={`a${i}`} className="lc-area" d={l.area} fill={`url(#${gid}-${i})`} /> : null))}
          {lines.map((l, i) => (
            <path
              key={l.name}
              className={`lc-line ${l.dashed ? 'dashed' : ''}`}
              d={l.d}
              pathLength="1"
              fill="none"
              stroke={l.color}
              strokeWidth="2.6"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              style={{ '--i': i }}
            />
          ))}
        </svg>
        {hover != null ? (
          <>
            <i className="lc-cursor" style={{ left: `${(hover / (n - 1)) * 100}%` }} />
            {lines.map((l) => (
              <i key={l.name} className="lc-dot" style={{ left: `${(hover / (n - 1)) * 100}%`, top: `${(y(l.values[hover]) / H) * 100}%`, '--c': l.color }} />
            ))}
            <div
              className={`chart-tip ${hover > n * 0.62 ? 'left' : ''}`}
              style={{ left: `${(hover / (n - 1)) * 100}%`, top: `${(Math.min(...lines.map((l) => y(l.values[hover]))) / H) * 100}%` }}
            >
              <b>{labels[hover]} 2026</b>
              {lines.map((l) => (
                <span key={l.name}>
                  <i style={{ background: l.color }} />
                  {l.name}
                  <strong>{format(l.values[hover])}</strong>
                </span>
              ))}
            </div>
          </>
        ) : null}
      </div>
      <div className="lc-labels" aria-hidden="true">
        {labels.map((lb, i) => (
          <span key={lb} className={hover === i ? 'hot' : ''}>
            {lb}
          </span>
        ))}
      </div>
    </div>
  )
}

/* ---------------- Conversion funnel (reports) ---------------- */
export function Funnel({ steps }) {
  const top = steps[0].v
  return (
    <ol className="funnel">
      {steps.map((s, i) => {
        const prev = steps[i - 1]
        return (
          <li key={s.name} style={{ '--w': s.v / top, '--i': i }}>
            <span className="fn-name">{s.name}</span>
            <span className="fn-track">
              <span className="fn-bar">
                <b>{s.v.toLocaleString('en-US')}</b>
              </span>
            </span>
            <span className="fn-rate">{prev ? `${((s.v / prev.v) * 100).toFixed(0)}%` : '100%'}</span>
          </li>
        )
      })}
    </ol>
  )
}

/* ============================================================
   Sales activity — stacked bars per day. Hidden series fold
   away smoothly (their segment shrinks to nothing) and the
   column heights re-settle.
   ============================================================ */
export function ActivityBars({ days, series, hidden = [] }) {
  const [hover, setHover] = useState(null)
  const shown = series.filter((s) => !hidden.includes(s.key))
  const totals = days.map((d) => shown.reduce((t, s) => t + d[s.key], 0))
  const max = Math.max(...totals, 1)
  const step = niceStep(max / 3.4)
  const top = Math.ceil(max / step) * step
  const ticks = []
  for (let t = step; t <= top + 0.5; t += step) ticks.push(t)

  return (
    <div className="act">
      <div className="act-axis" aria-hidden="true">
        {ticks.map((t) => (
          <span key={t} style={{ bottom: `${(t / top) * 100}%` }}>
            {t}
          </span>
        ))}
      </div>
      <div className="act-plot" onPointerLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <i key={t} className="act-grid" style={{ bottom: `${(t / top) * 100}%` }} />
        ))}
        {days.map((d, i) => (
          <div
            key={d.d}
            className={`act-col ${hover === i ? 'hot' : ''} ${hover != null && hover !== i ? 'dim' : ''} ${i === days.length - 1 ? 'today' : ''}`}
            style={{ '--i': i }}
            onPointerEnter={() => setHover(i)}
            onPointerDown={() => setHover(i)}
          >
            <div className="act-stack" style={{ height: `${(totals[i] / top) * 100}%` }}>
              {series.map((s) => (
                <span key={s.key} style={{ flexGrow: hidden.includes(s.key) ? 0 : d[s.key], background: s.color }} />
              ))}
            </div>
            {hover === i ? (
              <div className={`act-tip ${i > days.length * 0.6 ? 'left' : ''}`} style={{ bottom: `calc(${(totals[i] / top) * 100}% + 12px)` }}>
                <b>
                  {d.w}, Nov {d.d}
                </b>
                {shown.map((s) => (
                  <span key={s.key}>
                    <i style={{ background: s.color }} />
                    {s.label}
                    <strong>{d[s.key]}</strong>
                  </span>
                ))}
              </div>
            ) : null}
            <em>
              <small>{d.w[0]}</small>
              {d.d}
            </em>
          </div>
        ))}
      </div>
    </div>
  )
}
