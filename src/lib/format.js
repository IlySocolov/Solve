import { TODAY } from '../data/seed'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export { MONTHS, DAYS }

const two = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })

export const int = (n) => whole.format(Math.round(n))
export const money = (n) => `$${whole.format(Math.round(n))}`
export const moneyCents = (n) => `$${two.format(n)}`
export const pct = (n, d = 1) => `${n.toFixed(d)}%`

/** 1.28M / 412K / 980 */
export const compact = (n) => {
  if (n >= 1e6) return `$${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2)}M`
  if (n >= 1e3) return `$${(n / 1e3).toFixed(n >= 1e5 ? 0 : 1).replace(/\.0$/, '')}K`
  return `$${Math.round(n)}`
}

export const kLabel = (n) => (n >= 1000 ? `${+(n / 1000).toFixed(1)}k` : `${n}`)

const time = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`

/** "Today, 09:42" / "Yesterday, 16:10" / "Nov 17, 11:05" relative to the demo's TODAY. */
export const when = (ts) => {
  const d = new Date(ts)
  const days = Math.round((new Date(TODAY).setHours(0, 0, 0, 0) - new Date(ts).setHours(0, 0, 0, 0)) / 864e5)
  if (days <= 0) return `Today, ${time(d)}`
  if (days === 1) return `Yesterday, ${time(d)}`
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${time(d)}`
}

/** "2h ago" style, relative to the demo clock. */
export const ago = (ts) => {
  const days = Math.round((new Date(TODAY).setHours(0, 0, 0, 0) - new Date(ts).setHours(0, 0, 0, 0)) / 864e5)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return `${days} days ago`
  return `${Math.round(days / 7)}w ago`
}

/* The demo clock: new records are stamped a minute apart after the seed data,
   so they always sort to the top and read as "Today, 10:01", "Today, 10:02"… */
let clock = new Date(TODAY).setHours(10, 0, 0, 0)
export const stamp = () => (clock += 60000)

let n = 0
export const uid = (p = 'x') => `${p}${Date.now().toString(36)}${(n++).toString(36)}`

export const initialsOf = (name) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('')

export const sum = (list, key = 'value') => list.reduce((t, x) => t + x[key], 0)

/** "Dec 12" → a Date in the next few months after TODAY (Jan–Mar roll into 2027). null for TBD. */
export const parseClose = (str) => {
  const m = MONTHS.indexOf(String(str).slice(0, 3))
  const d = parseInt(String(str).slice(4), 10)
  if (m < 0 || !d) return null
  let date = new Date(2026, m, d)
  if (date < new Date(2026, 9, 1)) date = new Date(2027, m, d)
  return date
}
export const daysFrom = (date) => Math.round((date - TODAY) / 864e5)
export const dueLabel = (n) => (n < 0 ? `${-n}d overdue` : n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : `in ${n} days`)
