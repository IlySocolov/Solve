/* ============================================================
   Demo data for the Lumen CRM. Everything the UI shows starts
   here; App.jsx copies it into state so the pages can edit it.
   "Today" is fixed so the demo always reads the same.
   ============================================================ */
export const TODAY = new Date(2026, 10, 20)

/** A timestamp `daysAgo` days before TODAY at hh:mm. */
const at = (daysAgo, h, m) => new Date(2026, 10, 20 - daysAgo, h, m).getTime()

export const USER = {
  first: 'Daniel',
  name: 'Daniel Brooks',
  email: 'daniel.brooks@lumencrm.io',
  role: 'Head of Sales',
  initials: 'DB',
  hue: 18,
  quota: 0.82,
}

export const NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
  { id: 'leads', label: 'Leads', icon: 'userPlus' },
  { id: 'deals', label: 'Deals', icon: 'briefcase' },
  { id: 'contacts', label: 'Contacts', icon: 'users' },
  { id: 'reports', label: 'Reports', icon: 'chart' },
]

/* ---------------- people ---------------- */
export const TEAM = [
  { id: 'u1', name: 'Priya Shah', initials: 'PS', role: 'Senior Account Executive', hue: 262, revenue: 742300, deals: 57, quota: 720000 },
  { id: 'u2', name: 'Sarah Kim', initials: 'SK', role: 'Account Executive', hue: 168, revenue: 655800, deals: 52, quota: 700000 },
  { id: 'u3', name: 'Marcus Lee', initials: 'ML', role: 'Account Executive', hue: 24, revenue: 548200, deals: 41, quota: 650000 },
  { id: 'u4', name: 'Tom Walker', initials: 'TW', role: 'SDR Lead', hue: 206, revenue: 412600, deals: 36, quota: 560000 },
]

/* ---------------- pipeline ---------------- */
export const STAGES = [
  { id: 'Qualified', tone: 'blue', prob: 0.2 },
  { id: 'Proposal', tone: 'violet', prob: 0.45 },
  { id: 'Negotiation', tone: 'amber', prob: 0.7 },
  { id: 'Won', tone: 'green', prob: 1 },
  { id: 'Lost', tone: 'red', prob: 0 },
]
export const OPEN_STAGES = ['Qualified', 'Proposal', 'Negotiation']

export const COMPANIES = {
  Brightwave: 172,
  'Kinetic Labs': 12,
  'Halcyon Health': 150,
  'Orbital Freight': 220,
  'Pinecrest Bank': 140,
  'Vantage Retail': 330,
  Novaline: 265,
  'Cobalt Systems': 214,
  'Meridian Foods': 36,
  'Atlas Logistics': 196,
  'Quanta Studio': 290,
  'Silverleaf Hotels': 98,
  'Redwood Energy': 4,
  'Lumio Apps': 186,
  'Polar Analytics': 200,
  'Harbor & Co': 28,
}

export const DEALS = [
  { id: 'd1', title: 'Enterprise license renewal', company: 'Brightwave', value: 184000, stage: 'Negotiation', owner: 'u1', close: 'Dec 12', updated: at(0, 9, 42) },
  { id: 'd2', title: 'Fleet tracking rollout', company: 'Orbital Freight', value: 148000, stage: 'Won', owner: 'u2', close: 'Nov 20', updated: at(0, 8, 15) },
  { id: 'd3', title: 'Patient portal upgrade', company: 'Halcyon Health', value: 120000, stage: 'Proposal', owner: 'u3', close: 'Jan 08', updated: at(1, 16, 10) },
  { id: 'd4', title: 'Branch analytics suite', company: 'Pinecrest Bank', value: 96000, stage: 'Negotiation', owner: 'u1', close: 'Dec 04', updated: at(1, 11, 25) },
  { id: 'd5', title: 'POS integration', company: 'Vantage Retail', value: 52000, stage: 'Lost', owner: 'u4', close: 'Nov 14', updated: at(2, 14, 5) },
  { id: 'd6', title: 'Data warehouse migration', company: 'Cobalt Systems', value: 142000, stage: 'Proposal', owner: 'u2', close: 'Jan 21', updated: at(2, 10, 40) },
  { id: 'd7', title: 'Supply chain pilot', company: 'Meridian Foods', value: 68000, stage: 'Qualified', owner: 'u3', close: 'Feb 02', updated: at(3, 15, 30) },
  { id: 'd8', title: 'Guest experience platform', company: 'Silverleaf Hotels', value: 132000, stage: 'Negotiation', owner: 'u2', close: 'Dec 18', updated: at(3, 9, 5) },
  { id: 'd9', title: 'Design system retainer', company: 'Quanta Studio', value: 64000, stage: 'Won', owner: 'u4', close: 'Nov 10', updated: at(4, 12, 50) },
  { id: 'd10', title: 'Grid monitoring', company: 'Redwood Energy', value: 96000, stage: 'Qualified', owner: 'u1', close: 'Feb 16', updated: at(4, 9, 20) },
  { id: 'd11', title: 'Mobile SDK seats', company: 'Lumio Apps', value: 46000, stage: 'Proposal', owner: 'u4', close: 'Dec 22', updated: at(5, 17, 15) },
  { id: 'd12', title: 'Warehouse automation', company: 'Atlas Logistics', value: 88000, stage: 'Negotiation', owner: 'u3', close: 'Dec 09', updated: at(5, 13, 0) },
  { id: 'd13', title: 'Forecasting add-on', company: 'Polar Analytics', value: 42000, stage: 'Qualified', owner: 'u2', close: 'Jan 30', updated: at(6, 10, 10) },
  { id: 'd14', title: 'Lab data platform', company: 'Kinetic Labs', value: 92000, stage: 'Won', owner: 'u1', close: 'Nov 06', updated: at(7, 15, 45) },
  { id: 'd15', title: 'Storefront redesign', company: 'Harbor & Co', value: 74000, stage: 'Proposal', owner: 'u3', close: 'Jan 12', updated: at(7, 11, 30) },
  { id: 'd16', title: 'Customer 360 rollout', company: 'Novaline', value: 54000, stage: 'Qualified', owner: 'u4', close: 'Feb 24', updated: at(8, 9, 0) },
  { id: 'd17', title: 'Compliance toolkit', company: 'Pinecrest Bank', value: 58000, stage: 'Proposal', owner: 'u1', close: 'Jan 15', updated: at(9, 16, 20) },
  { id: 'd18', title: 'Route optimisation', company: 'Orbital Freight', value: 35000, stage: 'Qualified', owner: 'u3', close: 'Mar 03', updated: at(10, 10, 45) },
  { id: 'd19', title: 'Loyalty program', company: 'Vantage Retail', value: 38000, stage: 'Won', owner: 'u2', close: 'Oct 29', updated: at(12, 14, 0) },
  { id: 'd20', title: 'Brand analytics', company: 'Brightwave', value: 28000, stage: 'Qualified', owner: 'u1', close: 'Mar 10', updated: at(13, 9, 35) },
  { id: 'd21', title: 'Clinic scheduling', company: 'Halcyon Health', value: 30000, stage: 'Lost', owner: 'u3', close: 'Oct 21', updated: at(15, 11, 10) },
]

/* ---------------- leads ---------------- */
export const LEAD_SOURCES = ['Website', 'Referral', 'LinkedIn', 'Paid Ads', 'Events']
export const LEAD_STATUSES = ['New', 'Contacted', 'Qualified', 'Converted', 'Unqualified']

export const LEADS = [
  { id: 'l1', name: 'Olivia Martin', company: 'Kinetic Labs', email: 'olivia@kineticlabs.io', source: 'Website', status: 'New', score: 86, owner: 'u2', value: 24000, created: at(0, 8, 15) },
  { id: 'l2', name: 'Ethan Clarke', company: 'Novaline', email: 'ethan.clarke@novaline.com', source: 'LinkedIn', status: 'Contacted', score: 72, owner: 'u4', value: 38000, created: at(0, 7, 50) },
  { id: 'l3', name: 'Amara Okafor', company: 'Meridian Foods', email: 'amara@meridianfoods.co', source: 'Referral', status: 'Qualified', score: 91, owner: 'u3', value: 56000, created: at(1, 15, 20) },
  { id: 'l4', name: 'Lucas Romero', company: 'Atlas Logistics', email: 'l.romero@atlaslog.com', source: 'Events', status: 'New', score: 64, owner: 'u1', value: 18000, created: at(1, 10, 5) },
  { id: 'l5', name: 'Hannah Becker', company: 'Polar Analytics', email: 'hannah@polaranalytics.ai', source: 'Paid Ads', status: 'Contacted', score: 58, owner: 'u2', value: 12000, created: at(2, 16, 40) },
  { id: 'l6', name: 'Kenji Watanabe', company: 'Quanta Studio', email: 'kenji@quanta.studio', source: 'Website', status: 'Qualified', score: 83, owner: 'u4', value: 42000, created: at(2, 9, 10) },
  { id: 'l7', name: 'Sofia Rossi', company: 'Silverleaf Hotels', email: 'sofia.rossi@silverleaf.com', source: 'Referral', status: 'Converted', score: 95, owner: 'u2', value: 132000, created: at(3, 13, 25) },
  { id: 'l8', name: 'Noah Fischer', company: 'Redwood Energy', email: 'noah@redwood.energy', source: 'LinkedIn', status: 'New', score: 47, owner: 'u3', value: 22000, created: at(3, 11, 0) },
  { id: 'l9', name: 'Zara Ahmed', company: 'Lumio Apps', email: 'zara@lumio.app', source: 'Events', status: 'Contacted', score: 69, owner: 'u1', value: 30000, created: at(4, 14, 35) },
  { id: 'l10', name: 'Liam Turner', company: 'Harbor & Co', email: 'liam@harborco.com', source: 'Paid Ads', status: 'Unqualified', score: 22, owner: 'u4', value: 6000, created: at(5, 10, 15) },
  { id: 'l11', name: 'Mia Johansson', company: 'Cobalt Systems', email: 'mia.j@cobaltsys.io', source: 'Website', status: 'Qualified', score: 88, owner: 'u1', value: 64000, created: at(6, 9, 45) },
  { id: 'l12', name: 'Daniel Osei', company: 'Orbital Freight', email: 'd.osei@orbitalfreight.com', source: 'Referral', status: 'Converted', score: 93, owner: 'u2', value: 148000, created: at(8, 12, 0) },
  { id: 'l13', name: 'Grace Liu', company: 'Pinecrest Bank', email: 'grace.liu@pinecrest.bank', source: 'LinkedIn', status: 'Contacted', score: 76, owner: 'u3', value: 48000, created: at(9, 15, 5) },
  { id: 'l14', name: 'Oscar Méndez', company: 'Vantage Retail', email: 'oscar@vantageretail.com', source: 'Events', status: 'Unqualified', score: 31, owner: 'u4', value: 9000, created: at(11, 11, 40) },
]

/* ---------------- contacts ---------------- */
export const CONTACTS = [
  { id: 'c1', name: 'Rachel Adams', role: 'VP Operations', company: 'Brightwave', email: 'rachel.adams@brightwave.com', phone: '+1 415 555 0142', tags: ['Decision maker', 'Enterprise'], last: at(0, 9, 10), hue: 340 },
  { id: 'c2', name: 'Victor Hale', role: 'CTO', company: 'Orbital Freight', email: 'victor@orbitalfreight.com', phone: '+1 312 555 0187', tags: ['Champion'], last: at(0, 8, 0), hue: 200 },
  { id: 'c3', name: 'Elena Petrova', role: 'Head of Digital', company: 'Halcyon Health', email: 'elena.p@halcyon.health', phone: '+44 20 7946 0321', tags: ['Enterprise'], last: at(1, 15, 30), hue: 280 },
  { id: 'c4', name: 'James Whitfield', role: 'CFO', company: 'Pinecrest Bank', email: 'j.whitfield@pinecrest.bank', phone: '+1 646 555 0110', tags: ['Decision maker', 'Finance'], last: at(1, 11, 0), hue: 30 },
  { id: 'c5', name: 'Aiko Tanaka', role: 'Product Lead', company: 'Lumio Apps', email: 'aiko@lumio.app', phone: '+81 3 5555 0199', tags: ['Champion', 'SMB'], last: at(2, 10, 20), hue: 160 },
  { id: 'c6', name: 'Marco Bianchi', role: 'Procurement', company: 'Vantage Retail', email: 'marco.b@vantageretail.com', phone: '+39 02 5555 0147', tags: ['Finance'], last: at(3, 16, 45), hue: 12 },
  { id: 'c7', name: 'Nadia Karim', role: 'COO', company: 'Silverleaf Hotels', email: 'nadia@silverleaf.com', phone: '+971 4 555 0164', tags: ['Decision maker'], last: at(3, 9, 15), hue: 220 },
  { id: 'c8', name: 'Ben Carter', role: 'IT Director', company: 'Cobalt Systems', email: 'ben.carter@cobaltsys.io', phone: '+1 206 555 0133', tags: ['Technical', 'Enterprise'], last: at(4, 14, 0), hue: 190 },
  { id: 'c9', name: 'Chloé Dubois', role: 'Marketing Director', company: 'Meridian Foods', email: 'chloe@meridianfoods.co', phone: '+33 1 5555 0176', tags: ['Champion'], last: at(5, 12, 30), hue: 300 },
  { id: 'c10', name: 'Samuel Price', role: 'Head of Logistics', company: 'Atlas Logistics', email: 'sam.price@atlaslog.com', phone: '+1 469 555 0158', tags: ['Technical'], last: at(6, 10, 50), hue: 45 },
  { id: 'c11', name: 'Isla Morgan', role: 'Founder', company: 'Quanta Studio', email: 'isla@quanta.studio', phone: '+44 161 555 0124', tags: ['Decision maker', 'SMB'], last: at(8, 17, 5), hue: 260 },
  { id: 'c12', name: 'Arjun Mehta', role: 'Data Lead', company: 'Polar Analytics', email: 'arjun@polaranalytics.ai', phone: '+91 22 5555 0191', tags: ['Technical'], last: at(10, 9, 40), hue: 140 },
]

/* ---------------- dashboard tiles ---------------- */
export const KPIS = {
  leads: { value: 1284, delta: 12.5, spark: [38, 44, 41, 52, 47, 58, 55, 64, 61, 72, 70, 84] },
  won: {
    value: 186,
    delta: 8.24,
    week: [
      { d: 'Sat', v: 3 },
      { d: 'Sun', v: 2 },
      { d: 'Mon', v: 7 },
      { d: 'Tue', v: 9 },
      { d: 'Wed', v: 6 },
      { d: 'Thu', v: 11 },
      { d: 'Fri', v: 8 },
    ],
  },
  winRate: { value: 64.2, delta: -1.62 },
  avgDeal: { value: 48420.36, delta: 3.18, target: 55000 },
}

export const SOURCES = [
  { name: 'Website', v: 436, icon: 'globe' },
  { name: 'Referral', v: 282, icon: 'users' },
  { name: 'LinkedIn', v: 231, icon: 'link' },
  { name: 'Paid Ads', v: 193, icon: 'megaphone' },
  { name: 'Events', v: 142, icon: 'calendar' },
]
export const SOURCE_COLORS = ['#14917f', '#3fc4ae', '#e58a4e', '#7a55d6', '#c9b9a4']

export const FUNNEL = [
  { name: 'Leads', v: 1284 },
  { name: 'Contacted', v: 842 },
  { name: 'Qualified', v: 431 },
  { name: 'Proposal', v: 262 },
  { name: 'Negotiation', v: 214 },
  { name: 'Won', v: 186 },
]

/* ---------------- tasks & notifications ---------------- */
export const TASKS = [
  { id: 't1', type: 'call', title: 'Discovery call', with: 'Rachel Adams · Brightwave', due: '10:30 AM', priority: 'high', done: false },
  { id: 't2', type: 'meeting', title: 'Contract review', with: 'James Whitfield · Pinecrest', due: '12:00 PM', priority: 'high', done: false },
  { id: 't3', type: 'email', title: 'Send revised proposal', with: 'Elena Petrova · Halcyon', due: '2:15 PM', priority: 'med', done: true },
  { id: 't4', type: 'demo', title: 'Product demo', with: 'Ben Carter · Cobalt Systems', due: '3:30 PM', priority: 'med', done: false },
  { id: 't5', type: 'call', title: 'Renewal check-in', with: 'Nadia Karim · Silverleaf', due: '5:00 PM', priority: 'low', done: false },
]

export const NOTIFICATIONS = [
  { id: 'n1', icon: 'trophy', tone: 'green', title: 'Deal won — Orbital Freight', body: 'Sarah closed Fleet tracking rollout for $148,000.', time: '1h ago', unread: true },
  { id: 'n2', icon: 'userPlus', tone: 'accent', title: 'New hot lead', body: 'Olivia Martin from Kinetic Labs scored 86.', time: '2h ago', unread: true },
  { id: 'n3', icon: 'clock', tone: 'amber', title: 'Contract review at 12:00', body: 'Pinecrest Bank · Branch analytics suite', time: '3h ago', unread: true },
  { id: 'n4', icon: 'mail', tone: 'blue', title: 'Proposal opened', body: 'Halcyon Health viewed your proposal 4 times.', time: 'Yesterday', unread: false },
]

/* ---------------- sales activity (last 14 days, Nov 7 – Nov 20) ---------------- */
export const ACTIVITY = [
  { d: 7, w: 'Sat', calls: 4, emails: 7, meetings: 0 },
  { d: 8, w: 'Sun', calls: 2, emails: 5, meetings: 0 },
  { d: 9, w: 'Mon', calls: 26, emails: 34, meetings: 6 },
  { d: 10, w: 'Tue', calls: 31, emails: 38, meetings: 8 },
  { d: 11, w: 'Wed', calls: 24, emails: 29, meetings: 9 },
  { d: 12, w: 'Thu', calls: 28, emails: 41, meetings: 7 },
  { d: 13, w: 'Fri', calls: 22, emails: 30, meetings: 5 },
  { d: 14, w: 'Sat', calls: 5, emails: 8, meetings: 1 },
  { d: 15, w: 'Sun', calls: 3, emails: 6, meetings: 0 },
  { d: 16, w: 'Mon', calls: 29, emails: 36, meetings: 7 },
  { d: 17, w: 'Tue', calls: 34, emails: 42, meetings: 10 },
  { d: 18, w: 'Wed', calls: 27, emails: 39, meetings: 8 },
  { d: 19, w: 'Thu', calls: 32, emails: 44, meetings: 11 },
  { d: 20, w: 'Fri', calls: 18, emails: 26, meetings: 4 },
]
export const ACTIVITY_SERIES = [
  { key: 'calls', label: 'Calls', color: '#14917f', delta: 9.4 },
  { key: 'emails', label: 'Emails', color: '#e2a46c', delta: 14.2 },
  { key: 'meetings', label: 'Meetings', color: '#7a55d6', delta: -3.8 },
]

/* ---------------- this week's meetings (Mon Nov 16 – Sun Nov 22) ---------------- */
export const WEEK = [
  { d: 16, w: 'Mon' },
  { d: 17, w: 'Tue' },
  { d: 18, w: 'Wed' },
  { d: 19, w: 'Thu' },
  { d: 20, w: 'Fri' },
  { d: 21, w: 'Sat' },
  { d: 22, w: 'Sun' },
]
export const MEETINGS = [
  { id: 'm1', day: 16, start: '09:30', end: '10:00', title: 'Pipeline stand-up', with: 'Sales team', company: 'Internal', kind: 'room' },
  { id: 'm2', day: 16, start: '14:00', end: '14:45', title: 'Pricing workshop', with: 'Victor Hale', company: 'Orbital Freight', kind: 'video' },
  { id: 'm3', day: 17, start: '11:00', end: '11:30', title: 'Intro call', with: 'Aiko Tanaka', company: 'Lumio Apps', kind: 'phone' },
  { id: 'm4', day: 17, start: '13:30', end: '14:30', title: 'Security review', with: 'Ben Carter', company: 'Cobalt Systems', kind: 'video' },
  { id: 'm5', day: 17, start: '16:00', end: '16:30', title: 'Forecast sync', with: 'Priya Shah', company: 'Internal', kind: 'room' },
  { id: 'm6', day: 18, start: '10:00', end: '11:00', title: 'On-site visit', with: 'Samuel Price', company: 'Atlas Logistics', kind: 'room' },
  { id: 'm7', day: 19, start: '09:00', end: '09:30', title: 'Legal redlines', with: 'James Whitfield', company: 'Pinecrest Bank', kind: 'video' },
  { id: 'm8', day: 19, start: '15:00', end: '15:45', title: 'QBR prep', with: 'Nadia Karim', company: 'Silverleaf Hotels', kind: 'video' },
  { id: 'm9', day: 20, start: '10:30', end: '11:00', title: 'Discovery call', with: 'Rachel Adams', company: 'Brightwave', kind: 'video' },
  { id: 'm10', day: 20, start: '12:00', end: '12:45', title: 'Contract review', with: 'James Whitfield', company: 'Pinecrest Bank', kind: 'room' },
  { id: 'm11', day: 20, start: '15:30', end: '16:15', title: 'Product demo', with: 'Ben Carter', company: 'Cobalt Systems', kind: 'video' },
  { id: 'm12', day: 20, start: '17:00', end: '17:20', title: 'Renewal check-in', with: 'Nadia Karim', company: 'Silverleaf Hotels', kind: 'phone' },
]

/* ---------------- today strip in the hero ---------------- */
export const TODAY_STATS = { calls: 18, callGoal: 25, followUps: 7, overdue: 2 }

/* ---------------- activity feed ---------------- */
export const FEED = [
  { id: 'f1', icon: 'trophy', tone: 'green', who: 'Sarah Kim', verb: 'closed', what: 'Fleet tracking rollout', meta: 'Orbital Freight · $148,000', time: '1h ago' },
  { id: 'f2', icon: 'arrowRight', tone: 'amber', who: 'Priya Shah', verb: 'moved', what: 'Enterprise license renewal', meta: 'Proposal → Negotiation', time: '2h ago' },
  { id: 'f3', icon: 'phone', tone: 'accent', who: 'Marcus Lee', verb: 'logged a call with', what: 'Elena Petrova', meta: 'Halcyon Health · 24 min', time: '3h ago' },
  { id: 'f4', icon: 'userPlus', tone: 'blue', who: 'Website form', verb: 'captured', what: 'Olivia Martin', meta: 'Kinetic Labs · score 86', time: '4h ago' },
  { id: 'f5', icon: 'mail', tone: 'violet', who: 'Tom Walker', verb: 'sent a proposal to', what: 'Lumio Apps', meta: 'Mobile SDK seats · $46,000', time: 'Yesterday' },
  { id: 'f6', icon: 'calendar', tone: 'accent', who: 'Priya Shah', verb: 'booked a demo with', what: 'Cobalt Systems', meta: 'Fri, Nov 20 · 3:30 PM', time: 'Yesterday' },
]
