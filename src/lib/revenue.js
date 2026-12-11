import { TODAY } from '../data/seed'
import { DAYS, MONTHS } from './format'

/* ============================================================
   Closed revenue for 2026, one value per day. Generated once
   from a seeded random so every load draws the same chart:
   a seasonal swell, steady growth, quiet weekends and the odd
   big-deal spike. Days after TODAY are the forecast.
   ============================================================ */
function mulberry32(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const rnd = mulberry32(20261120)
const DAILY = []
for (let i = 0; i < 365; i++) {
  const date = new Date(2026, 0, 1 + i)
  const t = i / 365
  const season = 1 + 0.16 * Math.sin(t * Math.PI * 2 - 1.9) + 0.5 * t
  const dow = date.getDay()
  const weekday = dow === 0 || dow === 6 ? 0.42 : 1
  const spike = rnd() < 0.05 ? 1.6 + rnd() * 0.6 : 1
  const v = 6200 * season * weekday * (0.72 + rnd() * 0.56) * spike
  DAILY.push({ date, v: Math.round(v * 100) / 100, forecast: date > TODAY })
}
const TODAY_IDX = DAILY.findIndex((d) => d.date.getTime() === TODAY.getTime())

const add = (list) => list.reduce((t, d) => t + d.v, 0)
const fmtDay = (d) => `${MONTHS[d.getMonth()]} ${d.getDate()}`

/** Steps of 1 / 2 / 2.5 / 5 × 10ⁿ so the axis reads 10k, 20k… */
export function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  const f = raw / p
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p
}

export const RANGES = [
  { id: 'month', label: 'Month', hint: 'Last 30 days' },
  { id: 'quarter', label: 'Quarter', hint: 'Last 90 days' },
  { id: 'year', label: 'Year', hint: 'Jan – Dec 2026' },
]

const cache = {}

/** Buckets, axis and labels for one range of the overview chart. */
export function revenueRange(range) {
  if (cache[range]) return cache[range]
  const buckets = []
  const labels = []

  if (range === 'year') {
    for (let i = 0; i < DAILY.length; i += 3) {
      const slice = DAILY.slice(i, i + 3)
      const a = slice[0].date
      const b = slice[slice.length - 1].date
      const label =
        a.getMonth() === b.getMonth()
          ? `${fmtDay(a)} – ${b.getDate()}, 2026`
          : `${fmtDay(a)} – ${fmtDay(b)}, 2026`
      buckets.push({ v: add(slice), label, forecast: slice[0].forecast })
    }
    MONTHS.forEach((m, k) => {
      const doy = Math.round((new Date(2026, k, 15) - new Date(2026, 0, 1)) / 864e5)
      labels.push({ at: Math.floor(doy / 3), text: m })
    })
  } else {
    const n = range === 'quarter' ? 90 : 30
    for (let i = TODAY_IDX - n + 1; i <= TODAY_IDX; i++) {
      const d = DAILY[i]
      buckets.push({ v: d.v, label: `${DAYS[d.date.getDay()]}, ${fmtDay(d.date)}, 2026`, forecast: false, date: d.date })
    }
    buckets.forEach((b, i) => {
      if (range === 'quarter') {
        const day = b.date.getDate()
        if (day === 1) labels.push({ at: i, text: MONTHS[b.date.getMonth()] })
        else if (day === 15) labels.push({ at: i, text: fmtDay(b.date) })
      } else if ((n - 1 - i) % 5 === 0) {
        labels.push({ at: i, text: fmtDay(b.date) })
      }
    })
  }

  buckets.forEach((b, i) => {
    const prev = buckets[i - 1]
    b.delta = prev ? ((b.v - prev.v) / prev.v) * 100 : 0
  })

  const actual = buckets.filter((b) => !b.forecast)
  const total = add(actual)

  // the same length of time just before this range, for the headline trend
  let trend = 18.42
  if (range !== 'year') {
    const n = buckets.length
    const before = add(DAILY.slice(TODAY_IDX - 2 * n + 1, TODAY_IDX - n + 1))
    trend = ((total - before) / before) * 100
  }

  const max = Math.max(...buckets.map((b) => b.v))
  const step = niceStep(max / 4.6)
  const top = Math.ceil(max / step) * step
  const ticks = []
  for (let t = step; t <= top + 1; t += step) ticks.push(t)

  const result = { buckets, labels, total, trend, top, ticks, pinned: actual.length - 1 }
  cache[range] = result
  return result
}

/** Closed revenue per month (forecast months included) for the reports chart. */
export function monthlyRevenue() {
  return MONTHS.map((m, k) => {
    const days = DAILY.filter((d) => d.date.getMonth() === k)
    return { m, v: add(days), forecast: days[0].forecast }
  })
}

export const revenueYtd = () => add(DAILY.filter((d) => !d.forecast))
export const dailyRevenue = DAILY
