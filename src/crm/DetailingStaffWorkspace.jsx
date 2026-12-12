import { useEffect, useId, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import WashAppUpdate from '../components/WashAppUpdate.jsx'
import { requestCrm, STATUS } from './data.js'
import DetailingStaffSchedule from './DetailingStaffSchedule.jsx'
import { detailingStaffFinancePeriod, detailingStaffMoscowDay, shiftDetailingStaffFinancePeriod } from './detailing-staff-finance-period.js'
import {
  detailingStaffLanguages, detailingStaffText, formatDetailingStaffDate, formatDetailingStaffDateRange, formatDetailingStaffMoney, getDetailingStaffLanguage,
} from './detailing-staff-i18n.js'
import { formatStoredPhone } from './phone-format.js'
import useWashUpdateInterlock from './useWashUpdateInterlock.js'
import { WorkspaceVehiclePhoto } from './WashVehiclePhoto.jsx'
import './detailing-staff-workspace.css'

const ordersLink = '#staff/orders'
const profileLink = '#staff/profile'
const financeLink = '#staff/finances'
const scheduleLink = '#staff/schedule'
const financePeriods = [['day', 'periodDay'], ['week', 'periodWeek'], ['month', 'periodMonth']]
const readRoute = () => window.location.hash

function StaffBrand({ label }) {
  return <div className="staff-brand">
    <img className="staff-logo" src="/brand/solve-logo-dark.svg" width={100} height={28} alt="SOLVE" />
    <span className="staff-brand-label">{label}</span>
  </div>
}

function OrderStatus({ status, text }) {
  return <span className="staff-status" data-wash-order-tone={STATUS[status]?.[1]}>
    {text.statuses[status] ?? text.unknownStatus}
  </span>
}

function StaffVehiclePhoto({ order, endpoint, text, compact = false }) {
  const { photo } = order
  const fallback = <div className="detailing-staff-photo-empty">
    <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 13l1.5-4A2 2 0 0 1 7.4 8h9.2a2 2 0 0 1 1.9 1l1.5 4M4 13h16v5H4zM4 18v1.5m16-1.5v1.5M7 15.5h2m6 0h2" />
    </svg>
    <span>{text.noVehiclePhoto}</span>
  </div>
  const source = photo?.id && `${endpoint}/orders/${encodeURIComponent(order.id)}/photos/${encodeURIComponent(photo.id)}${photo.hasPreview ? '?preview=1' : ''}`
  return <div className="detailing-staff-photo" aria-hidden={compact || undefined}>
    {source ? <WorkspaceVehiclePhoto key={source} src={source} alt={compact ? '' : text.vehiclePhoto} fallback={fallback} /> : fallback}
  </div>
}

function StaffOrders({ orders, endpoint, text, language }) {
  if (!orders.length) return <p className="staff-panel staff-note">{text.noOrders}</p>
  return <ul className="staff-orders detailing-staff-orders" aria-label={text.orders}>
    {orders.map((order) => <li key={order.id}>
      <a className="staff-panel staff-order-card detailing-staff-order-card" href={`#staff/order/${encodeURIComponent(order.id)}`}>
        <div className="detailing-staff-order-top">
          <StaffVehiclePhoto order={order} endpoint={endpoint} text={text} compact />
          <div className="detailing-staff-order-name">
            <strong>{order.vehicle || text.unknownVehicle}</strong>
            <span className="detailing-staff-muted">{text.orderNumber} {order.number}</span>
          </div>
          <Icon name="chevRight" size={19} />
        </div>
        <div className="detailing-staff-order-bottom">
          <span className="detailing-staff-plate">{order.plate || text.noPlate}</span>
          <OrderStatus status={order.status} text={text} />
        </div>
        {order.promisedAt && <small className="detailing-staff-muted">{text.promisedAt} · {formatDetailingStaffDate(order.promisedAt, language)}</small>}
      </a>
    </li>)}
  </ul>
}

function StaffOrderEarnings({ earnings, text, language }) {
  if (!earnings) return null
  if (earnings.status === 'unconfigured') return <p className="staff-panel staff-note detailing-staff-order-unconfigured">
    {text.unconfiguredOrderEarnings}
  </p>
  const label = earnings.status === 'accrued' ? text.accruedOrderEarnings : text.plannedOrderEarnings
  return <section className="staff-panel detailing-staff-order-earnings" aria-label={label}>
    <h2>{label}</h2><strong>{formatDetailingStaffMoney(earnings.amountKopecks, language)}</strong>
  </section>
}

function StaffOrderDetail({ order, endpoint, text, language, numberFormat }) {
  const items = order.items ?? []
  const defects = order.defects ?? []
  const materials = order.materials ?? []
  const details = [
    [text.workplace, order.bay],
    [text.scheduledAt, order.scheduledAt && formatDetailingStaffDate(order.scheduledAt, language)],
    [text.promisedAt, order.promisedAt && formatDetailingStaffDate(order.promisedAt, language)],
  ].filter(([, value]) => value)

  return <div className="detailing-staff-detail">
    <div className="staff-panel detailing-staff-info">
      <StaffVehiclePhoto order={order} endpoint={endpoint} text={text} />
      <div className="detailing-staff-order-bottom">
        <span className="detailing-staff-plate">{order.plate || text.noPlate}</span>
        <OrderStatus status={order.status} text={text} />
      </div>
      {details.length > 0 && <dl className="detailing-staff-fields">
        {details.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>}
    </div>
    <section className="staff-panel detailing-staff-info" aria-label={text.workList}>
      <h2>{text.workList}</h2>
      {items.length > 0 ? <ul className="staff-service-list detailing-staff-work-list">
        {items.map((item) => <li key={item.id}>
          <strong>{item.name}</strong>
          <span className="detailing-staff-muted">
            {item.quantity > 1 && <span>{text.quantity} {numberFormat.format(item.quantity)}</span>}
            {item.minutes > 0 && <span>{numberFormat.format(item.minutes)} {text.minutes}</span>}
          </span>
        </li>)}
      </ul> : <p className="detailing-staff-muted detailing-staff-empty">{text.noWorks}</p>}
    </section>
    <section className="staff-panel detailing-staff-info" aria-label={text.materials}>
      <h2>{text.materials}</h2>
      {materials.length > 0 ? <ul className="staff-service-list detailing-staff-work-list">
        {materials.map((material) => <li key={material.id}>
          <strong>{material.name}</strong>
          <span className="detailing-staff-muted">{[numberFormat.format(material.quantity), material.unit].filter(Boolean).join(' ')}</span>
        </li>)}
      </ul> : <p className="detailing-staff-muted detailing-staff-empty">{text.noMaterials}</p>}
    </section>
    <section className="staff-panel detailing-staff-info" aria-label={text.inspectionNotes}>
      <h2>{text.inspectionNotes}</h2>
      {order.inspection && <p className="detailing-staff-inspection-note">{order.inspection}</p>}
      {defects.length > 0 ? <ul className="detailing-staff-defects">
        {defects.map((defect) => <li key={defect.id}>
          <div><strong>{text.defectTypes[defect.type] ?? defect.type}</strong>
            {defect.view && <span className="detailing-staff-muted">{text.defectSides[defect.view] ?? defect.view}</span>}
          </div>
          {defect.comment && <p className="detailing-staff-inspection-note">{defect.comment}</p>}
        </li>)}
      </ul> : !order.inspection && <p className="detailing-staff-muted detailing-staff-empty">{text.noInspectionNotes}</p>}
    </section>
    <StaffOrderEarnings earnings={order.earnings} text={text} language={language} />
  </div>
}

function StaffFinanceReport({ finance, text, language, pagination, onMore }) {
  const entries = finance.entries ?? []
  const totals = [
    ['accrued', finance.accruedKopecks], ['paid', finance.paidKopecks], ['overallBalance', finance.balanceKopecks],
  ]
  return <div className="detailing-staff-finance">
    <dl className="detailing-staff-totals">
      {totals.map(([key, amount]) => <div className="staff-panel" key={key} data-balance={key === 'overallBalance' || undefined}>
        <dt>{text[key]}</dt><dd>{formatDetailingStaffMoney(amount, language)}</dd>
      </div>)}
    </dl>
    <section className="staff-panel detailing-staff-info" aria-label={text.operations}>
      <h2>{text.operations}</h2>
      {entries.length > 0 ? <ul className="detailing-staff-operations">
        {entries.map((entry) => <li key={`${entry.kind}:${entry.id}`}>
          <div>
            <strong>{entry.kind === 'payout' ? text.payout : text.accrual}</strong>
            {entry.label && <span className="detailing-staff-operation-label">{entry.label}</span>}
            {entry.date && <time dateTime={entry.date}>{formatDetailingStaffDate(entry.date, language)}</time>}
          </div>
          <b data-kind={entry.kind}>{formatDetailingStaffMoney(entry.amountKopecks, language)}</b>
        </li>)}
      </ul> : <p className="detailing-staff-muted detailing-staff-empty">{text.noOperations}</p>}
      {pagination === 'error' && <p className="staff-access-error" role="alert">{text.financeError}</p>}
      {finance.hasMore && <button className="staff-text-button" type="button" onClick={onMore} disabled={pagination === 'loading'}>
        {pagination === 'loading' ? text.financeLoading : pagination === 'error' ? text.retry : text.moreOperations}
      </button>}
    </section>
  </div>
}

function StaffFinances({ endpoint, text, language, revision }) {
  const [period, setPeriod] = useState('month')
  const [anchor, setAnchor] = useState(detailingStaffMoscowDay)
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null)
  const [pagination, setPagination] = useState(null)
  const request = useRef(null)
  const loadingMore = useRef(false)
  const today = detailingStaffMoscowDay()
  const current = detailingStaffFinancePeriod(period, today)
  const { from, to } = detailingStaffFinancePeriod(period, anchor)
  const query = endpoint + '/finance?' + new URLSearchParams({ from, to })
  const key = JSON.stringify([query, attempt, revision])
  const displayed = result?.key === key ? result : null

  useEffect(() => {
    const controller = new AbortController()
    request.current = controller
    loadingMore.current = false
    requestCrm(query, { signal: controller.signal, cache: 'no-store' }).then((finance) => {
      if (!controller.signal.aborted) setResult({ key, finance })
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ key, error: true })
    })
    return () => controller.abort()
  }, [key, query])

  async function loadMore() {
    const finance = displayed?.finance
    const controller = request.current
    if (!finance?.hasMore || !controller || loadingMore.current) return
    loadingMore.current = true
    setPagination({ key, state: 'loading' })
    try {
      const next = await requestCrm(`${query}&page=${finance.page + 1}`, { signal: controller.signal, cache: 'no-store' })
      if (controller.signal.aborted) return
      setResult((previous) => {
        if (previous?.key !== key) return previous
        const existing = new Set(previous.finance.entries.map(({ id, kind }) => `${kind}:${id}`))
        return { key, finance: { ...next, entries: [...previous.finance.entries, ...next.entries.filter(({ id, kind }) => !existing.has(`${kind}:${id}`))] } }
      })
      setPagination(null)
    } catch {
      if (!controller.signal.aborted) setPagination({ key, state: 'error' })
    } finally {
      if (!controller.signal.aborted) loadingMore.current = false
    }
  }

  function movePeriod(offset) {
    const next = shiftDetailingStaffFinancePeriod(period, from, offset)
    setAnchor(next === current.from ? today : next)
  }

  return <div className="detailing-staff-finance">
    <div className="staff-panel detailing-staff-info detailing-staff-period" role="group" aria-label={text.selectedPeriod}>
      <div className="detailing-staff-period-choices">
        {financePeriods.map(([value, label]) => <button key={value} type="button" aria-pressed={period === value}
          onClick={() => setPeriod(value)}>{text[label]}</button>)}
      </div>
      <div className="detailing-staff-period-navigation">
        <button className="staff-icon-button" type="button" aria-label={text.previousPeriod} onClick={() => movePeriod(-1)}>
          <Icon name="chevLeft" size={19} />
        </button>
        <output aria-live="polite">{formatDetailingStaffDateRange(from, to, language, period)}</output>
        <button className="staff-icon-button" type="button" aria-label={text.nextPeriod} onClick={() => movePeriod(1)} disabled={from >= current.from}>
          <Icon name="chevRight" size={19} />
        </button>
      </div>
    </div>
    {displayed?.finance ? <StaffFinanceReport finance={displayed.finance} text={text} language={language}
      pagination={pagination?.key === key && pagination.state} onMore={loadMore} />
      : displayed?.error ? <div className="staff-panel detailing-staff-info">
        <p className="staff-access-error" role="alert">{text.financeError}</p>
        <button className="staff-text-button" type="button" onClick={() => setAttempt((value) => value + 1)}>{text.retry}</button>
      </div> : <p className="staff-panel staff-note" role="status">{text.financeLoading}</p>}
  </div>
}

function StaffProfile({ employee, branch, initials, language, text, onLanguageChange, onLogout, logoutBusy, branchLink }) {
  const phone = formatStoredPhone(employee.phone)
  return <div className="detailing-staff-detail">
    <div className="staff-panel detailing-staff-info">
      <div className="detailing-staff-profile-title">
        <span className="staff-avatar" aria-hidden="true">{initials}</span>
        <div><h2>{employee.name}</h2><span className="detailing-staff-muted">{employee.position || text.executor}</span></div>
      </div>
      {(phone || branch?.name) && <dl className="detailing-staff-fields">
        {phone && <div><dt>{text.phone}</dt><dd dir="ltr">{phone}</dd></div>}
        {branch?.name && <div><dt>{text.branch}</dt><dd>{branch.name}</dd></div>}
      </dl>}
    </div>
    <div className="staff-panel detailing-staff-info">
      <label className="detailing-staff-language">
        <span><Icon name="globe" size={19} />{text.language}</span>
        <select value={language} onChange={(event) => onLanguageChange(event.target.value)}>
          {detailingStaffLanguages.map(({ id, name }) => <option key={id} lang={id} value={id}>{name}</option>)}
        </select>
      </label>
    </div>
    {branchLink}
    <button className="staff-text-button detailing-staff-logout" type="button" onClick={onLogout} disabled={logoutBusy}>
      <Icon name="logout" size={19} />{text.logout}
    </button>
  </div>
}

export default function DetailingStaffWorkspace({ session, endpoint, language, onLanguageChange, onLogout, logoutBusy, branchLink, hasError }) {
  const [route, setRoute] = useState(readRoute)
  const [scheduleWeek, setScheduleWeek] = useState(() => detailingStaffFinancePeriod('week', detailingStaffMoscowDay()).from)
  const [menuOpen, setMenuOpen] = useState(false)
  const shell = useRef(null)
  const drawer = useRef(null)
  const menu = useRef(null)
  const main = useRef(null)
  const heading = useRef(null)
  const previousRoute = useRef(route)
  const menuRoute = useRef(route)
  const drawerId = useId()
  const headingId = useId()
  const update = useWashUpdateInterlock(shell, true, logoutBusy)
  const text = detailingStaffText(language)
  const numberFormat = new Intl.NumberFormat(getDetailingStaffLanguage(language).locale)
  const { employee, branch, orders } = session
  const initials = employee.name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? '').join('').toLocaleUpperCase()
  const selectedOrder = /^#staff\/order\/([^/]+)$/.exec(route)?.[1]
  const order = selectedOrder && orders.find(({ id }) => encodeURIComponent(id) === selectedOrder)
  const page = route === scheduleLink ? 'schedule' : route === profileLink ? 'profile' : route === financeLink ? 'finances' : 'orders'
  const title = order ? order.vehicle || text.unknownVehicle : selectedOrder ? text.orderDetails : text[page]

  useEffect(() => {
    const change = () => setRoute(readRoute())
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])

  useEffect(() => {
    if (previousRoute.current !== route) {
      if (drawer.current?.open) drawer.current.close()
      main.current.scrollTop = 0
      heading.current.focus({ preventScroll: true })
    }
    previousRoute.current = route
  }, [route])

  function showMenu() {
    if (drawer.current.open) return
    menuRoute.current = route
    drawer.current.showModal()
    setMenuOpen(true)
  }

  function dismissFromBackdrop(event) {
    if (event.target !== event.currentTarget) return
    const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) drawer.current.close()
  }

  let content
  if (order) content = <StaffOrderDetail order={order} endpoint={endpoint} language={language} numberFormat={numberFormat} text={text} />
  else if (selectedOrder) content = <p className="staff-panel staff-note">{text.orderUnavailable}</p>
  else if (page === 'finances') content = <StaffFinances endpoint={endpoint} text={text} language={language}
    revision={JSON.stringify(session.finance ?? null)} />
  else if (page === 'profile') content = <StaffProfile employee={employee} branch={branch} initials={initials} text={text}
    language={language} onLanguageChange={onLanguageChange} onLogout={onLogout} logoutBusy={logoutBusy} branchLink={branchLink} />
  else if (page === 'schedule') content = <DetailingStaffSchedule endpoint={endpoint} revision={session.scheduleRevision}
    from={scheduleWeek} onWeekChange={setScheduleWeek} language={language} text={text} />
  else content = <StaffOrders orders={orders} endpoint={endpoint} text={text} language={language} />

  return <div className="wash-staff-shell detailing-staff-workspace" ref={shell} lang={language} data-staff-state="authorized">
    <header className="staff-topbar">
      <div className="staff-topbar-inner">
        {selectedOrder ? <a href={ordersLink} className="staff-icon-button" aria-label={text.backToOrders}>
          <Icon name="chevLeft" size={20} />
        </a> : <button ref={menu} className="staff-icon-button" type="button" aria-label={text.openMenu}
          aria-haspopup="dialog" aria-expanded={menuOpen} aria-controls={drawerId} onClick={showMenu}>
          <span className="staff-icon staff-icon-menu" aria-hidden="true" />
        </button>}
        <StaffBrand label={text.employee} />
      </div>
      <WashAppUpdate blocked={update.blocked} canReload={update.canReload} />
    </header>
    <main className="staff-main" ref={main}>
      <section aria-labelledby={headingId}>
        <header className="detailing-staff-heading">
          {order && <p>{text.orderNumber} {order.number}</p>}
          <h1 id={headingId} ref={heading} tabIndex={-1}>{title}</h1>
        </header>
        {hasError && <p className="staff-access-error" role="alert">{text.sessionError}</p>}
        {content}
      </section>
    </main>
    <dialog id={drawerId} className="staff-drawer" ref={drawer} aria-label={text.menu} onClick={dismissFromBackdrop}
      onClose={() => {
        setMenuOpen(false)
        if (menuRoute.current === readRoute()) menu.current?.focus({ preventScroll: true })
      }}>
      <div className="staff-drawer-top">
        <StaffBrand label={text.employee} />
        <form method="dialog"><button type="submit" className="staff-icon-button" aria-label={text.closeMenu}>
          <Icon name="close" size={19} />
        </button></form>
      </div>
      <a className="staff-drawer-profile" href={profileLink} aria-label={text.profile}
        aria-current={page === 'profile' ? 'page' : undefined} onClick={() => drawer.current.close()}>
        <span className="staff-avatar" aria-hidden="true">{initials}</span>
        <span><strong>{employee.name}</strong><small>{employee.position || text.executor}</small></span>
        <Icon className="staff-profile-chevron" name="chevRight" size={19} />
      </a>
      <nav className="staff-navigation detailing-staff-navigation" aria-label={text.menu}>
        <a href={ordersLink} aria-current={page === 'orders' ? 'page' : undefined} onClick={() => drawer.current.close()}>
          <Icon name="briefcase" size={20} />{text.orders}
        </a>
        <a href={scheduleLink} aria-current={page === 'schedule' ? 'page' : undefined} onClick={() => drawer.current.close()}>
          <Icon name="calendar" size={20} />{text.schedule}
        </a>
        <a href={financeLink} aria-current={page === 'finances' ? 'page' : undefined} onClick={() => drawer.current.close()}>
          <Icon name="chart" size={20} />{text.finances}
        </a>
      </nav>
    </dialog>
  </div>
}
