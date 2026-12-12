import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import WashAppUpdate from '../components/WashAppUpdate.jsx'
import { formatWashDuration } from '../../shared/wash-booking.mjs'
import { crmApiPath, money, requestCrm, shortDate, STATUS } from './data.js'
import WashVehiclePhoto from './WashVehiclePhoto.jsx'
import WashStaffEarnings from './WashStaffEarnings.jsx'
import BranchWorkplaces from './BranchWorkplaces.jsx'
import useWashStaffSnapshot from './useWashStaffSnapshot.js'
import useWashUpdateInterlock from './useWashUpdateInterlock.js'
import syncWorkspaceKeyboardViewport from './washKeyboardViewport.js'
import { readWashStaffPreference, saveWashStaffPreference } from './wash-staff-preferences.js'
import './wash-staff-workspace.css'

const OrderPhotos = lazy(() => import('./OrderPhotos.jsx'))
const washPages = [['orders', 'Мои заказы'], ['profile', 'Профиль'], ['earnings', 'Начисления']]
const washPagesWithBays = [...washPages, ['bays', 'Боксы']]
const servicePages = [['orders', 'Мои наряды'], ['profile', 'Профиль']]
const servicePagesWithPosts = [...servicePages, ['workplaces', 'Посты']]
const orderFilters = [['all', 'Все'], ['work', 'В работе'], ['completed', 'Завершённые']]
const isCompleted = ({ status }) => ['ready', 'delivered', 'closed'].includes(status)
const isWorking = ({ status }) => ['in_progress', 'waiting'].includes(status)
const clock = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit' })

export function WashStaffBrand() {
  return <div className="staff-brand">
    <img className="staff-logo" src="/brand/solve-logo-dark.svg" width={100} height={28} alt="SOLVE" />
    <span className="staff-brand-label">Сотрудник</span>
  </div>
}

function readLocation(pages) {
  const value = window.location.hash.slice(1).replace(/^staff\//, '')
  if (value.startsWith('earnings/order/') && pages.some(([page]) => page === 'earnings')) {
    return { page: 'earnings', orderId: value.slice('earnings/order/'.length) }
  }
  if (value.startsWith('order/')) return { page: 'orders', orderId: value.slice('order/'.length) }
  return { page: pages.some(([page]) => page === value) ? value : 'orders', orderId: '' }
}

function useStaffOrderLookup(endpoint, scope, orderId) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null)
  const key = orderId && scope ? JSON.stringify([scope, orderId, attempt]) : ''

  useEffect(() => {
    if (!key) return
    const request = new AbortController()
    requestCrm(endpoint + '?' + new URLSearchParams({ order: orderId }), {
      cache: 'no-store', signal: request.signal,
    }).then(({ order }) => {
      if (!request.signal.aborted) setResult({ key, order })
    }, (error) => {
      if (request.signal.aborted) return
      setResult({ key, unavailable: [401, 403, 404].includes(error.status), error: error.message })
    })
    return () => request.abort()
  }, [endpoint, key, orderId])

  return {
    ...(key && result?.key === key ? result : { pending: Boolean(key) }),
    retry: () => setAttempt((value) => value + 1),
  }
}

function countdown(delta) {
  const seconds = Math.ceil(Math.abs(delta) / 1000)
  const hours = Math.floor(seconds / 3600)
  const rest = [Math.floor(seconds / 60) % 60, seconds % 60].map(value => String(value).padStart(2, '0')).join(':')
  return hours ? hours + ':' + rest : rest
}

function countdownSlots(value) {
  return Array.from(value, (character, index) =>
    <span className="staff-timer-slot" key={index} data-separator={character === ':' || undefined}>{character}</span>)
}

function StaffCountdown({ value }) {
  return <span className="staff-timer-value" role="timer" aria-label={value}>
    <span className="staff-timer-hours" aria-hidden="true">{countdownSlots(value.slice(0, -5))}</span>
    <span className="staff-timer-minutes" aria-hidden="true">{countdownSlots(value.slice(-5))}</span>
  </span>
}

function StaffOrderTimer({ startedAt, minutes }) {
  const start = Date.parse(startedAt)
  const total = Number(minutes) * 60_000
  const planned = Number.isFinite(start) && Number.isFinite(minutes) && minutes >= 0
  const running = planned && total > 0
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    if (!running) return
    const tick = () => setNow(Date.now())
    tick()
    const timer = window.setInterval(tick, 1000)
    document.addEventListener('visibilitychange', tick)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick) }
  }, [running])

  if (!planned) return null
  const end = start + total
  const remaining = end - now
  const progress = running ? Math.max(0, Math.min(1, (now - start) / total)) : 0
  return <div className="staff-order-timer" role="group" aria-label="Время выполнения" data-overdue={running && remaining < 0 || undefined}>
    <dl className="staff-order-timer-times">
      <div><dt>Начало</dt><dd><time dateTime={new Date(start).toISOString()}>{clock.format(start)}</time></dd></div>
      <div className="staff-timer-result"><dt>{running ? (remaining < 0 ? 'Сверх плана' : 'Осталось') : 'Длительность'}</dt>
        <dd>{running ? <StaffCountdown value={countdown(remaining)} /> : formatWashDuration(0)}</dd></div>
      <div><dt>Конец</dt><dd><time dateTime={new Date(end).toISOString()}>{clock.format(end)}</time></dd></div>
    </dl>
    {running && <div className="staff-order-timer-track" role="progressbar" aria-label="Выполнение по плану"
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
      <span style={{ '--staff-timer-progress': progress }} />
    </div>}
  </div>
}

function StaffPlate({ value }) {
  const match = typeof value === 'string' && value.match(/^([А-ЯA-Z]\s?\d{3}\s?[А-ЯA-Z]{2})\s*(\d{2,3})$/iu)
  return value ? <span className="staff-plate" aria-label={'Госномер ' + value}
    style={{ '--staff-plate-width': Math.max(1, Array.from(value).length) * .85 }}>
    <span>{match ? match[1] : value}</span>{match && <span className="staff-region">{match[2]}</span>}
  </span> : <span className="staff-bay">Без госномера</span>
}

function OrderVehicle({ order }) {
  const [label, tone] = isCompleted(order) ? ['Завершён', 'green'] : STATUS[order.status] ?? ['Ожидает', 'neutral']
  return <div className="staff-order-plate-row">
    <StaffPlate value={order.plate} />
    <span className="staff-status" data-wash-order-tone={tone}>{label}</span>
  </div>
}

function Services({ order }) {
  return <ul className="staff-service-list">
    {order.items.map((item, index) => <li key={item.id ?? index}>
      <span className="staff-service-name">{item.name}
        {item.quantity > 1 && <span className="staff-quantity">×{item.quantity}</span>}
        {item.bodyPart && <small className="staff-service-part">{item.bodyPart}</small>}
      </span>
      {Number.isFinite(item.minutes) && item.minutes >= 0 &&
        <span className="staff-service-time">{formatWashDuration(item.minutes * item.quantity)}</span>}
    </li>)}
  </ul>
}

function OrderCard({ order, photoEndpoint, service }) {
  const earnings = Number.isFinite(order.earningsAmount) ? money(order.earningsAmount) : ''
  const title = (service ? 'Открыть наряд ' : 'Открыть заказ ') + (order.plate || order.number || '')
  return <li><a href={'#staff/order/' + encodeURIComponent(order.id)} className="staff-panel staff-order-card"
    aria-label={earnings ? title + ' · ' + earnings : title}>
    {!service && order.status === 'in_progress' && <StaffOrderTimer startedAt={order.startedAt} minutes={order.minutes} />}
    <div className="staff-order-preview">
      <WashVehiclePhoto order={order} endpoint={photoEndpoint} className="staff-order-photo" alt="Фото автомобиля" />
      <div className="staff-order-preview-caption"><OrderVehicle order={order} /></div>
    </div>
    {service && <span className="staff-service-vehicle">{[order.vehicle, '№ ' + order.number].filter(Boolean).join(' · ')}</span>}
    {(order.bay || earnings) && <div className="staff-order-card-footer">
      {order.bay && <span className="staff-bay staff-order-bay">{order.bay}</span>}
      {earnings && <span className="staff-order-pay">
        {order.earningsExpected && <span className="sr-only">Ожидаемый заработок</span>}
        <strong>{earnings}</strong>
      </span>}
    </div>}
  </a></li>
}

function OrderDetail({ order, heading, photoEndpoint, service, bodyParts, readOnly, offline }) {
  const completed = isCompleted(order)
  const title = service ? 'Наряд' : 'Заказ'
  return <section aria-labelledby="staff-heading">
    <h1 id="staff-heading" ref={heading} tabIndex={-1}>{title}{order.number != null && <> <span className="staff-order-number">№ {order.number}</span></>}</h1>
    <div className="staff-panel staff-order-summary">
      {!service && order.status === 'in_progress' && <StaffOrderTimer startedAt={order.startedAt} minutes={order.minutes} />}
      <WashVehiclePhoto order={order} endpoint={photoEndpoint} className="staff-order-photo" alt="Фото автомобиля" />
      <OrderVehicle order={order} />
      <dl className="staff-order-facts">
        {service && order.vehicle && <div><dt>Автомобиль</dt><dd>{order.vehicle}</dd></div>}
        {order.bay && <div><dt>{service ? 'Пост' : 'Бокс'}</dt><dd><span className="staff-bay staff-order-bay">{order.bay}</span></dd></div>}
        {order.status !== 'in_progress' && order.scheduledAt && <div><dt>Запись</dt><dd><time dateTime={order.scheduledAt}>{shortDate(order.scheduledAt)}</time></dd></div>}
        {service && order.promisedAt && <div><dt>Обещали подготовить к</dt><dd><time dateTime={order.promisedAt}>{shortDate(order.promisedAt)}</time></dd></div>}
        {completed && order.completedAt && <div><dt>Завершён</dt><dd><time dateTime={order.completedAt}>{shortDate(order.completedAt)}</time></dd></div>}
        {Number.isFinite(order.earningsAmount) && <div className="staff-order-earnings-fact">
          <dt className="sr-only">{order.earningsExpected ? 'Ожидаемый заработок' : 'Заработок'}</dt>
          <dd className="staff-order-earnings">{money(order.earningsAmount)}</dd>
        </div>}
      </dl>
    </div>
    {order.items.length > 0 && <section className="staff-panel staff-detail-services">
      <h2>{service ? 'Назначенные работы' : completed ? 'Выполненные услуги' : 'Услуги к выполнению'}</h2><Services order={order} />
    </section>}
    {service && <div className="staff-panel staff-service-photos">
      <Suspense fallback={<p role="status">Загружаем фотографии…</p>}>
        <OrderPhotos key={order.id} photoEndpoint={photoEndpoint + '/orders/' + encodeURIComponent(order.id) + '/photos'}
          bodyParts={bodyParts} readOnly={readOnly} offline={offline} defaultStage="repair" />
      </Suspense>
    </div>}
  </section>
}

function StaffProfile({ employee, branch, onLogout, logoutBusy, logoutError }) {
  return <div className="staff-panel staff-profile">
    <dl>
      <div><dt>Имя</dt><dd>{employee.name}</dd></div>
      {employee.position && <div><dt>Должность</dt><dd>{employee.position}</dd></div>}
      <div><dt>Подразделение</dt><dd>{branch.name}</dd></div>
    </dl>
    <div className="staff-profile-actions">
      <button type="button" className="staff-text-button staff-profile-logout" onClick={onLogout} disabled={logoutBusy}>
        {logoutBusy ? 'Выходим…' : 'Выйти'}
      </button>
    </div>
    {logoutError && <p className="staff-access-error" role="alert">{logoutError}</p>}
  </div>
}

export default function WashStaffWorkspace(props) {
  const staff = useWashStaffSnapshot()
  useEffect(() => {
    const theme = document.querySelector('meta[name="theme-color"]')
    if (!theme) return
    const previousTheme = theme.content
    theme.content = '#211f1e'
    return () => { theme.content = previousTheme }
  }, [])
  return <WashStaffDashboard {...props} {...staff}
    workplacesEndpoint={props.branch.enterprise === 'wash' ? crmApiPath('/workplaces') : undefined} />
}

export function WashStaffDashboard({ branch, companyPath, onLogout, snapshot, connection, retry,
  logoutBusy, logoutError, photoEndpoint = crmApiPath('/staff'), requestEndpoint = photoEndpoint,
  workplacesEndpoint, onSessionLost }) {
  const service = branch.enterprise === 'service'
  const pages = service ? (workplacesEndpoint ? servicePagesWithPosts : servicePages) : (workplacesEndpoint ? washPagesWithBays : washPages)
  const shell = useRef(null)
  const drawer = useRef(null)
  const heading = useRef(null)
  const main = useRef(null)
  const previous = useRef(null)
  const archiveRequest = useRef(null)
  const [location, setLocation] = useState(() => readLocation(pages))
  const [orderSelection, setOrderSelection] = useState(null)
  const [archive, setArchive] = useState(null)
  const [archiveStatus, setArchiveStatus] = useState(null)
  const [earningsOpened, setEarningsOpened] = useState(() => location.page === 'earnings')
  const update = useWashUpdateInterlock(shell, true, Boolean(logoutBusy))
  const { page, orderId } = location
  const workplacesOpen = Boolean(workplacesEndpoint && (page === 'bays' || page === 'workplaces'))
  const employee = snapshot?.employee
  const scope = employee ? JSON.stringify([branch.id, employee.id]) : ''
  const savedFilter = useMemo(() => readWashStaffPreference(scope, 'orders'), [scope])
  const filter = orderSelection?.scope === scope ? orderSelection.value : savedFilter
  const filters = service ? orderFilters.slice(0, 2) : orderFilters
  const orderFilter = filters.some(([key]) => key === filter) ? filter : 'all'
  const archivePage = archive?.scope === scope ? archive : null
  const archiveLoading = archiveStatus?.scope === scope && archiveStatus.loading
  const archiveError = archiveStatus?.scope === scope && archiveStatus.error
  const next = archivePage ? archivePage.completedBefore : snapshot?.completedBefore
  const liveOrders = snapshot?.orders ?? []
  const liveIds = new Set(liveOrders.map(({ id }) => id))
  const fetchedOrders = (archivePage?.orders ?? []).filter(({ id }) => !liveIds.has(id))
  const filteredOrders = [...liveOrders, ...fetchedOrders].filter(order => orderFilter === 'all' ||
    (orderFilter === 'work' ? isWorking(order) : isCompleted(order)))
  const liveOrder = orderId && liveOrders.find(order => encodeURIComponent(order.id) === orderId)
  const cachedOrder = orderId && fetchedOrders.find(order => encodeURIComponent(order.id) === orderId)
  const lookup = useStaffOrderLookup(requestEndpoint, scope, service || liveOrder ? '' : orderId)
  const activeOrder = liveOrder || lookup.order || (!lookup.unavailable && cachedOrder)
  const initials = (employee?.name ?? '').trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('')

  useEffect(() => () => {
    archiveRequest.current?.abort()
    archiveRequest.current = null
  }, [scope])

  useEffect(() => {
    if (workplacesOpen && window.visualViewport) {
      return syncWorkspaceKeyboardViewport(shell.current, main.current, window.visualViewport)
    }
  }, [workplacesOpen])

  function chooseFilter(value) {
    setOrderSelection({ scope, value })
    saveWashStaffPreference(scope, 'orders', value)
  }

  async function loadMore() {
    if (archiveRequest.current || !next) return
    const request = new AbortController()
    archiveRequest.current = request
    setArchiveStatus({ scope, loading: true })
    try {
      const { orders, completedBefore } = await requestCrm(requestEndpoint + '?' + new URLSearchParams({ completedBefore: next }), {
        cache: 'no-store', signal: request.signal,
      })
      if (request.signal.aborted) return
      setArchive({ scope, orders: [...(archivePage?.orders ?? []), ...orders], completedBefore })
      setArchiveStatus(null)
    } catch (error) {
      if (!request.signal.aborted) setArchiveStatus({ scope, error: error.message })
    } finally {
      if (archiveRequest.current === request) archiveRequest.current = null
    }
  }

  useEffect(() => {
    const change = () => {
      const next = readLocation(pages)
      setLocation(next)
      if (next.page === 'earnings') setEarningsOpened(true)
    }
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [pages])

  useEffect(() => {
    if (previous.current && previous.current !== location) {
      if (main.current) main.current.scrollTop = 0
      heading.current?.focus({ preventScroll: true })
    }
    previous.current = location
  }, [location])

  const title = orderId ? (service ? 'Наряд' : 'Заказ') : pages.find(([key]) => key === page)?.[1] ?? pages[0][1]

  return <div className="wash-staff-shell" ref={shell}>
    <header className="staff-topbar">
      <div className="staff-topbar-inner">
        {orderId ? <a href={page === 'earnings' ? '#staff/earnings' : '#staff/orders'} className="staff-icon-button"
          aria-label={page === 'earnings' ? 'Назад к начислениям' : 'Назад к заказам'}><Icon name="chevLeft" size={18} /></a>
          : <button type="button" className="staff-icon-button" aria-label="Открыть меню" aria-haspopup="dialog"
            onClick={() => drawer.current?.showModal()}><span className="staff-icon staff-icon-menu" aria-hidden="true" /></button>}
        <WashStaffBrand />
      </div>
      <WashAppUpdate blocked={update.blocked} canReload={update.canReload} />
    </header>
    <main className={workplacesOpen ? 'staff-main staff-bays-main' : 'staff-main'} ref={main}>
      {connection === 'offline' && <div className="staff-panel staff-note" role="status">Нет связи с CRM</div>}
      {activeOrder ? <OrderDetail order={activeOrder} heading={heading} photoEndpoint={photoEndpoint}
        service={service} bodyParts={snapshot?.bodyParts} readOnly={branch.readOnly} offline={connection === 'offline'} /> : <section aria-labelledby="staff-heading">
        <h1 id="staff-heading" ref={heading} tabIndex={-1}>{title}</h1>
        {connection === 'denied' ? <p className="staff-panel staff-note" role="status">Доступ к кабинету исполнителя закрыт.</p>
          : !snapshot && (connection === 'offline'
            ? <div className="staff-panel staff-note"><p>Не удалось загрузить данные.</p>
              <button type="button" className="staff-text-button staff-note-button" onClick={retry}>Повторить</button></div>
            : <p className="staff-panel staff-note" role="status">Загружаем данные…</p>)}
        {snapshot && (orderId
          ? <div className="staff-panel staff-note" role="status">
            {lookup.pending ? 'Загружаем заказ…' : lookup.unavailable || !lookup.error
              ? (service ? 'Наряд недоступен в вашем списке.' : 'Заказ недоступен в вашем списке.') : <>
                <p>{lookup.error}</p>
                <button type="button" className="staff-text-button staff-note-button" onClick={lookup.retry}>Повторить</button>
              </>}
          </div>
          : page === 'orders' ? <>
            <div className="staff-order-filters" role="group" aria-label="Фильтр заказов">
              {filters.map(([key, label]) => <button key={key} type="button" aria-pressed={key === orderFilter}
                onClick={() => chooseFilter(key)}>{label}</button>)}
            </div>
            {filteredOrders.length ? <ul className="staff-orders">
              {filteredOrders.map(order => <OrderCard key={order.id} order={order} photoEndpoint={photoEndpoint} service={service} />)}
            </ul> : <p className="staff-panel staff-note">{service
              ? (orderFilter === 'work' ? 'Нет нарядов в работе.' : 'Нет назначенных нарядов.')
              : orderFilter === 'work' ? 'Нет заказов в работе.'
                : orderFilter === 'completed' ? 'Нет завершённых заказов.' : 'Нет назначенных заказов.'}</p>}
            {orderFilter !== 'work' && next != null && <div className="staff-order-more">
              {archiveError && <p className="staff-access-error" role="alert">{archiveError}</p>}
              <button type="button" className="staff-text-button" disabled={archiveLoading} onClick={loadMore}>
                {archiveLoading ? 'Загружаем…' : 'Показать ещё'}
              </button>
            </div>}
          </> : workplacesOpen ? <BranchWorkplaces endpoint={workplacesEndpoint}
            onSessionLost={onSessionLost} compact showHeading={false} /> : page === 'profile' && <StaffProfile employee={employee} branch={branch}
            onLogout={onLogout} logoutBusy={logoutBusy} logoutError={logoutError} />)}
      </section>}
      {!service && snapshot && earningsOpened && <div hidden={page !== 'earnings' || Boolean(orderId)}>
        <WashStaffEarnings key={scope} accruals={snapshot.accruals} scope={scope} />
      </div>}
    </main>
    <dialog className="staff-drawer" ref={drawer} aria-label="Боковое меню" onClick={event => {
      if (event.target !== event.currentTarget) return
      const bounds = event.currentTarget.getBoundingClientRect()
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) drawer.current.close()
    }}>
      <div className="staff-drawer-top">
        <WashStaffBrand />
        <form method="dialog"><button className="staff-icon-button" type="submit" aria-label="Закрыть меню">
          <Icon name="close" size={18} />
        </button></form>
      </div>
      {employee && <a className="staff-drawer-profile" href="#staff/profile" aria-current={page === 'profile' ? 'page' : undefined}
        aria-label={'Открыть профиль · ' + employee.name} onClick={() => drawer.current.close()}>
        <span className="staff-avatar" aria-hidden="true">{initials}</span>
        <span><strong>{employee.name}</strong>{employee.position && <small>{employee.position}</small>}</span>
        <Icon className="staff-profile-chevron" name="chevRight" size={17} />
      </a>}
      <nav className="staff-navigation" aria-label="Разделы сотрудника">
        {pages.filter(([key]) => key !== 'profile').map(([key, label]) => <a key={key} href={'#staff/' + key}
          aria-current={page === key && !orderId ? 'page' : undefined} onClick={() => drawer.current.close()}>{label}</a>)}
        {companyPath && <a href={companyPath}>Филиалы</a>}
      </nav>
    </dialog>
  </div>
}
