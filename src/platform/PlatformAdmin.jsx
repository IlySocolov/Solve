import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import CrmLoading from '../components/CrmLoading.jsx'
import Icon from '../components/Icon.jsx'
import ValidationHint from '../components/ValidationHint.jsx'
import { Avatar, Brand, Button, CellTitle, CompanyCell, Details, Dialog, Empty, Filter, IconButton, LoadState, PageHeading, Panel, RowButton, Search, Square, Status, Table } from './AdminUI.jsx'
import { companyStates, countLabel, dateLabel, formValues, matchesFilter, moneyLabel, optionsFrom, platformRequest, platformRoles } from './adminApi.js'
import useAdminResources, { AdminUpdates, useAdminUpdates } from './useAdminResources.js'
import { CompaniesPage, TeamPage } from './PlatformCompanies.jsx'
import { BillingPage } from './PlatformBilling.jsx'
import PlatformPushSettings from './PlatformPushSettings.jsx'
import PlatformSberSettings from './PlatformSberSettings.jsx'
import AdminReleaseNotice from './AdminReleaseNotice.jsx'
import './platform.css'

const PlatformSupport = lazy(() => import('./PlatformSupport.jsx'))
const PlatformCallbacks = lazy(() => import('./PlatformCallbacks.jsx'))
const supportRoles = ['owner', 'support', 'viewer']

const navigation = [
  { title: 'Платформа', pages: [
    { id: 'overview', title: 'Обзор', icon: 'dashboard' },
    { id: 'companies', title: 'Компании', icon: 'building' },
  ] },
  { title: 'Тарифы и оплата', pages: [
    { id: 'plans', title: 'Тарифы', icon: 'layers', roles: ['owner', 'finance', 'viewer'] },
    { id: 'invoices', title: 'Счета и платежи', icon: 'dollar', roles: ['owner', 'finance', 'viewer'] },
    { id: 'notifications', title: 'Уведомления', icon: 'bell', roles: ['owner', 'finance'] },
  ] },
  { title: 'Управление', pages: [
    { id: 'support', title: 'Поддержка', icon: 'mail', roles: supportRoles },
    { id: 'callbacks', title: 'Обратные звонки', icon: 'phone', roles: ['owner', 'support'] },
    { id: 'team', title: 'Команда', icon: 'users', roles: ['owner'] },
    { id: 'audit', title: 'Журнал действий', icon: 'clock', roles: ['owner', 'viewer'] },
    { id: 'system', title: 'Настройки и система', icon: 'lock' },
  ] },
]

const navPages = navigation.flatMap((group) => group.pages)

function routeFromLocation() {
  const hash = window.location.hash.replace(/^#\/?/, '')
  const parts = (hash || window.location.pathname.replace(/^\/admin\/?/, '')).split('/').filter(Boolean)
  if (parts[0] === 'client-access') return { page: 'companies', detail: '' }
  if (parts[0] === 'subscriptions') {
    return parts[1] === 'past_due' ? { page: 'companies', detail: 'subscription-filter', tab: 'past_due' } : { page: 'companies', detail: '' }
  }
  return { page: navPages.some(({ id }) => id === parts[0]) ? parts[0] : 'overview', detail: parts[1] || '', tab: parts[2] || '' }
}

function useAdminRoute() {
  const [route, setRoute] = useState(routeFromLocation)
  useEffect(() => {
    window.addEventListener('hashchange', update)
    window.addEventListener('popstate', update)
    function update() { setRoute(routeFromLocation()) }
    return () => {
      window.removeEventListener('hashchange', update)
      window.removeEventListener('popstate', update)
    }
  }, [])
  return route
}

function routeUrl(page, detail) {
  return `/admin${page === 'overview' ? '' : `#${page}${detail ? `/${detail}` : ''}`}`
}

function allowed(item, role) {
  return !item.roles || item.roles.includes(role)
}

function Login({ onLogin }) {
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [requiresTotp, setRequiresTotp] = useState(false)

  async function signIn(event) {
    event.preventDefault()
    const values = formValues(event)
    setFailure('')
    setBusy(true)
    try {
      const { user } = await platformRequest('login', 'POST', {
        email: values.email,
        password: values.password,
        ...(values.totp ? { totp: values.totp } : {}),
      })
      onLogin(user)
    } catch (error) {
      setFailure(error.message)
      if (/totp|mfa|код|второй фактор/i.test(`${error.code || ''} ${error.message}`)) setRequiresTotp(true)
    } finally {
      setBusy(false)
    }
  }

  return <main className="platform-ui pa-login">
    {busy && <CrmLoading mode="screen" label="Вход в админ-панель" />}
    <section className="pa-login-body" aria-labelledby="pa-login-title">
      <Brand />
      <h1 id="pa-login-title">Вход в панель управления</h1>
      <p>Используйте учётную запись команды платформы.</p>
      <form onSubmit={signIn}>
        <label className="pa-field"><span>Рабочий email</span><input className="pa-input" type="email" name="email" placeholder="name@company.ru" autoComplete="username" required /></label>
        <div className="pa-field"><span><label htmlFor="pa-password">Пароль</label></span><span className="pa-login-password">
          <input id="pa-password" className="pa-input" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="Введите пароль" required />
          <Button className="pa-password-toggle" variant="inline" onClick={() => setShowPassword((visible) => !visible)}>{showPassword ? 'Скрыть' : 'Показать'}</Button>
        </span></div>
        {requiresTotp && <label className="pa-field"><span>Код из приложения</span><input className="pa-input" name="totp" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" placeholder="6 цифр" required data-validation-message="Введите 6 цифр из приложения." /></label>}
        {failure && <p className="pa-error" role="alert">{failure}</p>}
        <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Выполняется вход…' : 'Войти в панель'}</Button>
        <a className="pa-login-reset" href="/reset#platform">Восстановить пароль</a>
        <ValidationHint scope="form" />
      </form>
    </section>
  </main>
}

function Shell({ user, page, supportUnread, onLogout, children }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const menuToggle = useRef(null)
  const menuClose = useRef(null)
  const groups = navigation.map((group) => ({ ...group, pages: group.pages.filter((item) => allowed(item, user.platformRole)) })).filter((group) => group.pages.length)
  const current = navPages.find((item) => item.id === page)
  const unreadLabel = supportUnread > 0 ? `Непрочитанных сообщений в поддержке ${countLabel(supportUnread)}` : ''

  useEffect(() => {
    if (!menuOpen) return
    const toggle = menuToggle.current
    const drawerViewport = window.matchMedia('(max-width: 920px)')
    const closeOnDesktop = () => { if (!drawerViewport.matches) setMenuOpen(false) }
    const closeOnEscape = (event) => { if (event.key === 'Escape') setMenuOpen(false) }
    menuClose.current?.focus()
    drawerViewport.addEventListener('change', closeOnDesktop)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      drawerViewport.removeEventListener('change', closeOnDesktop)
      document.removeEventListener('keydown', closeOnEscape)
      if (drawerViewport.matches) toggle?.focus()
    }
  }, [menuOpen])

  return <div className="platform-ui pa-shell" data-page={page}>
    {menuOpen && <button className="pa-sidebar-overlay" type="button" tabIndex={-1} aria-hidden="true" onClick={() => setMenuOpen(false)} />}
    <aside id="pa-sidebar" className={`pa-sidebar ${menuOpen ? 'is-open' : ''}`}>
      <div className="pa-sidebar-head">
        <Brand />
        {menuOpen && <IconButton ref={menuClose} className="pa-sidebar-close" icon="close" label="Закрыть меню" onClick={() => setMenuOpen(false)} />}
      </div>
      <nav className="pa-nav" aria-label="Админ-панель">
        {groups.map((group) => <section key={group.title} className="pa-nav-group"><h2>{group.title}</h2>
          {group.pages.map((item) => {
            const showUnread = item.id === 'support' && Boolean(unreadLabel)
            return <a className="pa-nav-link" href={routeUrl(item.id)} key={item.id} aria-current={page === item.id ? 'page' : undefined}
              aria-label={showUnread ? `${item.title}. ${unreadLabel}` : undefined} onClick={() => setMenuOpen(false)}>
              <Icon name={item.icon} size={17} />{item.title}
              {showUnread && <span className="pa-nav-unread" aria-hidden="true">{supportUnread > 99 ? '99+' : supportUnread}</span>}
            </a>
          })}
        </section>)}
      </nav>
      <div className="pa-sidebar-foot">
        <Avatar name={user.name || user.email} />
        <div><strong title={user.email}>{user.name || user.email}</strong><small>{platformRoles[user.platformRole] || user.platformRole}</small></div>
        <IconButton icon="logout" label="Выйти" onClick={onLogout} />
      </div>
    </aside>
    <div className="pa-workspace" inert={menuOpen}>
      <header className="pa-topbar">
        <IconButton ref={menuToggle} className="pa-mobile-toggle" icon="sidebar"
          label={unreadLabel ? `Открыть меню. ${unreadLabel}` : 'Открыть меню'} data-support-unread={unreadLabel ? '' : undefined}
          aria-expanded={menuOpen} aria-controls="pa-sidebar" onClick={() => setMenuOpen(true)} />
        <div className="pa-breadcrumb"><span>Панель управления</span><Icon name="chevRight" size={13} /><b>{current?.title}</b></div>
        <div className="pa-top-actions">
          <span className="pa-date"><Icon name="calendar" size={15} />{dateLabel(new Date())}</span>
          {['owner', 'finance'].includes(user.platformRole) && <a href={routeUrl('notifications')} className="pa-icon-button" aria-label="Уведомления" title="Уведомления"><Icon name="bell" size={17} /></a>}
        </div>
      </header>
      <main className="pa-content"><AdminReleaseNotice />{children}</main>
    </div>
  </div>
}

const shortMonth = new Intl.DateTimeFormat('ru-RU', { month: 'short', timeZone: 'UTC' })
const chartFormat = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 })

function shortPeriod(period) {
  const date = new Date(`${period}-01T12:00:00Z`)
  return Number.isNaN(date.valueOf()) ? period : shortMonth.format(date).replace('.', '')
}

function RevenueChart({ summary, monthly }) {
  const chartRows = Array.isArray(monthly) && monthly.length ? monthly.slice(-8).map((row) => ({
    label: row.label || shortPeriod(row.month || row.period),
    amount: Number(row.amountKopecks ?? row.receivedKopecks ?? 0),
  })) : [
    { label: 'Получено', amount: Number(summary.receivedKopecks) || 0 },
    { label: 'К оплате', amount: Number(summary.outstandingKopecks) || 0 },
  ]
  const gridLines = 4
  const maxValue = Math.max(...chartRows.map(({ amount }) => amount), 100)
  const unit = 10 ** Math.floor(Math.log10(maxValue / (gridLines - 1)))
  const step = Math.ceil(maxValue / (gridLines - 1) / unit) * unit
  const chartTotal = (gridLines - 1) * step
  return <Panel title="Поступления" description={monthly?.length ? 'Подтверждённые платежи по месяцам' : 'Подтверждённые платежи и остаток по счетам'}>
    <div className="pa-chart">
      <p className="pa-chart-value">{moneyLabel(summary.receivedKopecks)}</p>
      <div className="pa-chart-axis">
        <div className="pa-chart-y" aria-hidden="true">{Array.from({ length: gridLines }, (_, index) => <span key={index}>{chartFormat.format((chartTotal - index * step) / 100)} ₽</span>)}</div>
        <div className="pa-chart-bars">
          <div className="pa-chart-grid" aria-hidden="true">{Array.from({ length: gridLines }, (_, index) => <i key={index} />)}</div>
          {chartRows.map(({ label, amount }, index) => <div className="pa-chart-group" key={label} title={`${label} · ${moneyLabel(amount)}`}>
            <div className="pa-chart-track"><div className={`pa-chart-bar ${index === chartRows.length - 1 ? 'is-current' : ''}`} role="img" aria-label={`${label} · ${moneyLabel(amount)}`} style={{ '--bar-height': `${Math.max(0, amount) / chartTotal * 100}%` }} /></div>
            <span className="pa-chart-caption">{label}</span>
          </div>)}
        </div>
      </div>
    </div>
  </Panel>
}

function Metric({ label, value, detail, icon, tone }) {
  return <article className="pa-metric"><div className="pa-metric-head"><span>{label}</span><Square icon={icon} tone={tone} /></div>
    <strong>{value}</strong><p>{detail}</p></article>
}

function Overview({ data, user }) {
  const companies = data.companies || []
  const summary = data.summary || {}
  const role = user.platformRole
  const financeVisible = ['owner', 'finance', 'viewer'].includes(role)
  const attention = [
    ['Просроченные подписки', 'Проверить доступ и сроки', 'clock', 'amber', summary.pastDueSubscriptions, 'companies', 'subscription-filter/past_due'],
    ['Платежи без счёта', 'Сопоставить поступления', 'link', 'violet', summary.unmatchedPayments, 'invoices', 'payments-unmatched'],
    ['Открытые счета', 'Проверить остаток к оплате', 'dollar', 'blue', summary.openInvoices, 'invoices', 'outstanding'],
    ['Уведомления', 'В очереди или с ошибкой', 'bell', 'green', summary.pendingNotifications, 'notifications', ''],
  ].filter((item) => allowed(navPages.find(({ id }) => id === item[5]), role))
  const recent = [...companies].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 5)

  return <>
    <PageHeading title="Обзор платформы" description="Компании, подписки и поступления по сервису">
      {['owner', 'support'].includes(role) && <a className="pa-button primary" href={routeUrl('companies', 'new')}><Icon name="plus" size={16} />Добавить компанию</a>}
    </PageHeading>
    <div className="pa-metrics" aria-label="Основные показатели">
      <Metric label="Компании" value={countLabel(companies.length)} detail={`${countLabel(companies.filter(({ status }) => status === 'active').length)} активных`} icon="building" tone="violet" />
      {financeVisible && <>
        <Metric label="Активные подписки" value={countLabel(summary.activeSubscriptions)} detail={`${countLabel(summary.pastDueSubscriptions)} просрочено`} icon="layers" tone="blue" />
        <Metric label="Получено всего" value={moneyLabel(summary.receivedKopecks)} detail="Поступления за вычетом возвратов" icon="trend" tone="green" />
        <Metric label="К оплате по счетам" value={moneyLabel(summary.outstandingKopecks)} detail={`${countLabel(summary.openInvoices)} открытых счетов`} icon="dollar" tone="amber" />
      </>}
    </div>
    {financeVisible && <div className="pa-dashboard-grid">
      <RevenueChart summary={summary} monthly={data.monthly || summary.monthly} />
      <Panel title="Требуют внимания">
        <div className="pa-attention">{attention.map(([label, description, icon, tone, count, page, detail]) =>
          <a className="pa-attention-line" href={routeUrl(page, detail)} key={label}><Square icon={icon} tone={tone} />
            <span><strong>{label}</strong><small>{description}</small></span><span className="pa-attention-count">{countLabel(count)}</span><Icon name="chevRight" size={15} />
          </a>)}</div>
      </Panel>
    </div>}
    <Panel title="Недавние компании" description="Последние добавленные рабочие пространства" action={<a className="pa-button inline" href={routeUrl('companies')}>Все компании <Icon name="arrowRight" size={14} /></a>}>
      {recent.length ? <Table rowKey={(row) => row.id} rows={recent} columns={[
        { key: 'name', label: 'Компания', render: (company) => <CompanyCell company={company} tone={['', 'is-blue', 'is-teal', 'is-orange'][companies.indexOf(company) % 4]} /> },
        { key: 'status', label: 'Статус', render: (company) => <Status value={company.status} labels={companyStates} /> },
        { key: 'ownerEmail', label: 'Владелец' },
        { key: 'createdAt', label: 'Добавлена', render: (company) => dateLabel(company.createdAt) },
        { key: 'open', label: 'Карточка', last: true, render: (company) => <a className="pa-button inline" data-pa-row-action href={routeUrl('companies', company.id)} aria-label={`Открыть ${company.name}`}><Icon name="arrowRight" size={16} /></a> },
      ]} /> : <Empty icon="building" title="Компании ещё не добавлены" action={['owner', 'support'].includes(role) ? <a className="pa-button primary" href={routeUrl('companies', 'new')}>Добавить компанию</a> : undefined} />}
    </Panel>
  </>
}

const actionLabels = {
  'company.created': 'Компания создана', 'company.updated': 'Компания обновлена',
  'branch.created': 'Филиал создан', 'branch.updated': 'Филиал обновлён',
  'branch.plugin_availability_changed': 'Доступ к плагину изменён', 'branch.plugin_enabled_changed': 'Плагин включён или выключен',
  'membership.updated': 'Права сотрудника изменены', 'invite.created': 'Приглашение выпущено',
  'invite.accepted': 'Приглашение принято', 'invite.revoked': 'Приглашение отозвано',
  'platform.login': 'Вход в панель', 'platform.logout': 'Выход из панели',
  'subscription.created': 'Подписка создана', 'subscription.plan_changed': 'Тариф подписки изменён',
  'invoice.issued': 'Счёт выставлен', 'invoice.voided': 'Счёт аннулирован',
  'payment.recorded': 'Оплата записана', 'payment.allocated': 'Оплата сверена', 'payment.refunded': 'Возврат записан',
  'plan.version_created': 'Версия тарифа создана', 'seller.updated': 'Реквизиты поставщика обновлены',
  'platform.owner_created': 'Создан владелец платформы',
  'account.client_password_reset': 'Пароль клиента сброшен',
}

function Audit({ ensureSession }) {
  const state = useAdminResources(['audit'], ensureSession)
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('')
  const [selected, setSelected] = useState(null)
  const data = state.data?.audit
  const rows = Array.isArray(data) ? data : data?.events || []
  const labels = Object.fromEntries(rows.map(({ action }) => [action, actionLabels[action] || action]))
  return <>
    <PageHeading title="Журнал действий" description="Изменения доступа, подписок, оплат и настроек" />
    {state.error || !data ? <LoadState error={state.error} onRetry={state.reload} /> : <Panel>
      <div className="pa-toolbar"><Search value={query} onChange={setQuery} placeholder="Поиск по действию или исполнителю" /><Filter label="Все действия" value={kind} onChange={setKind} options={optionsFrom(labels)} /></div>
      <Table key={`${query}:${kind}`} rowKey={(row) => row.id} rows={rows.filter((row) => (!kind || row.action === kind) && matchesFilter({ ...row, label: labels[row.action] }, query, ['actorEmail', 'tenantId', 'action', 'label']))} columns={[
        { key: 'createdAt', label: 'Дата и время', render: (row) => dateLabel(row.createdAt, true) },
        { key: 'action', label: 'Действие', render: (row) => <CellTitle title={labels[row.action]} detail={labels[row.action] === row.action ? '' : row.action} /> },
        { key: 'actorEmail', label: 'Исполнитель', render: (row) => row.actorEmail || 'Система' },
        { key: 'tenantId', label: 'Компания', render: (row) => row.tenantName || row.tenantId || '—' },
        { key: 'details', label: 'Детали', last: true, render: (row) => <RowButton aria-label={`Открыть действие ${labels[row.action]}`}
          onClick={() => setSelected(row)}>Показать</RowButton> },
      ]} />
    </Panel>}
    {selected && <Dialog title={labels[selected.action] || selected.action} onClose={() => setSelected(null)}>
      <Details data={[
        ['Дата и время', dateLabel(selected.createdAt, true)], ['Исполнитель', selected.actorEmail || 'Система'],
        ['Компания', selected.tenantName || selected.tenantId], ['Действие', selected.action],
      ]} />
      {selected.details && <pre className="pa-code">{typeof selected.details === 'string' ? selected.details : JSON.stringify(selected.details, null, 2)}</pre>}
    </Dialog>}
  </>
}

function System({ user, ensureSession, notify }) {
  const state = useAdminResources(['system'], ensureSession)
  const data = state.data?.system
  const ready = Boolean(data && !state.error)
  const [backupBusy, setBackupBusy] = useState(false)
  const [backupError, setBackupError] = useState('')

  async function backup() {
    setBackupBusy(true)
    setBackupError('')
    try {
      const report = await platformRequest('system/backup', 'POST', {})
      notify(`Резервная копия создана · ${report.databases ?? data.companyDatabases} баз`)
      state.reload()
    } catch (error) {
      if (error.status === 401) ensureSession()
      setBackupError(error.message)
    } finally {
      setBackupBusy(false)
    }
  }

  return <>
    <PageHeading title="Настройки и система" description="Хранилище, доставка писем и резервные копии" />
    <div className="pa-system-layout">
      {ready ? <div className="pa-metrics" role="group" aria-label="Состояние системы">
        <Metric label="Состояние" value={data.status === 'ok' ? 'Работает' : data.status || '—'} detail={data.mode === 'saas' ? 'Режим SaaS' : 'Локальный режим'} icon="check" tone="green" />
        <Metric label="Базы филиалов" value={countLabel(data.companyDatabases)} detail={data.storage} icon="layers" tone="violet" />
        <Metric label="Почтовая служба" value={data.mail?.configured ? 'Подключена' : 'Не подключена'} detail={data.mail?.configured ? 'Служебные письма' : 'Письма сохраняются в очереди'} icon="mail" tone="blue" />
        <Metric label="Резервная копия" value={data.latestBackup ? dateLabel(data.latestBackup) : '—'} detail={data.backupConfigured ? 'Резервирование настроено' : 'Резервирование не настроено'} icon="download" tone="amber" />
      </div> : <LoadState error={state.error} onRetry={state.reload} />}
      {supportRoles.includes(user.platformRole) && <PlatformPushSettings key={user.id} userId={user.id} ensureSession={ensureSession} />}
      {ready && <Panel title="Резервное копирование" description="Снимок данных платформы и филиалов" action={user.platformRole === 'owner' && <Button icon="download" onClick={backup} disabled={backupBusy || data.backupRunning || !data.backupConfigured}>{backupBusy || data.backupRunning ? 'Копирование…' : 'Создать копию'}</Button>}>
        <div className="pa-help"><p>Последняя завершённая копия · {dateLabel(data.latestBackup, true)}</p>{backupError && <p className="pa-error" role="alert">{backupError}</p>}</div>
      </Panel>}
      {['owner', 'finance'].includes(user.platformRole) && <BillingPage page="settings" user={user} ensureSession={ensureSession} notify={notify} />}
      {user.platformRole === 'owner' && <PlatformSberSettings ensureSession={ensureSession} notify={notify} />}
    </div>
  </>
}

export default function PlatformAdmin() {
  const [user, setUser] = useState(undefined)
  const [authError, setAuthError] = useState(null)
  const [authVersion, setAuthVersion] = useState(0)
  const [toast, setToast] = useState('')
  const route = useAdminRoute()
  const ensureSession = useCallback(() => setUser(null), [])
  const supportUserId = supportRoles.includes(user?.platformRole) ? user.id : null
  const { revision, supportUnread } = useAdminUpdates(Boolean(user), setUser, supportUserId)

  useEffect(() => {
    const controller = new AbortController()
    platformRequest('session', 'GET', undefined, controller.signal)
      .then(({ user: signedIn }) => { if (!controller.signal.aborted) setUser(signedIn || null) })
      .catch((error) => {
        if (controller.signal.aborted) return
        if (error.status === 401) setUser(null)
        else setAuthError(error)
      })
    return () => controller.abort()
  }, [authVersion])

  useEffect(() => {
    if (!toast) return undefined
    const timer = window.setTimeout(() => setToast(''), 6000)
    return () => window.clearTimeout(timer)
  }, [toast])

  async function signOut() {
    try {
      await platformRequest('logout', 'POST', {})
      setUser(null)
      setToast('')
    } catch (error) {
      if (error.status === 401) setUser(null)
      else setToast(error.message)
    }
  }

  if (user === undefined && !authError) return <CrmLoading mode="screen" label="Проверяем доступ к админ-панели" />
  if (user === undefined) return <div className="platform-ui pa-content">
    <LoadState error={authError} onRetry={() => { setAuthError(null); setAuthVersion((version) => version + 1) }} />
  </div>
  if (!user) return <Login onLogin={setUser} />

  const selected = navPages.find((item) => item.id === route.page)
  const page = allowed(selected, user.platformRole) ? route.page : 'overview'
  const props = { user, ensureSession, notify: setToast }
  return <AdminUpdates.Provider value={revision}><Shell user={user} page={page} supportUnread={supportUnread} onLogout={signOut}>
    {page === 'overview' && <OverviewData {...props} />}
    {page === 'companies' && <CompaniesPage detail={route.detail} tab={route.tab} {...props} />}
    {page === 'team' && <TeamPage {...props} />}
    {page === 'support' && <Suspense fallback={<LoadState />}><PlatformSupport detail={route.detail} {...props} /></Suspense>}
    {page === 'callbacks' && <Suspense fallback={<LoadState />}><PlatformCallbacks {...props} /></Suspense>}
    {page === 'audit' && <Audit {...props} />}
    {page === 'system' && <System {...props} />}
    {['plans', 'invoices', 'notifications'].includes(page) && <BillingPage key={`${page}/${route.detail}`} page={page} detail={route.detail} {...props} />}
    {toast && <div className="pa-toast" role="status"><Icon name="info" size={16} />{toast}<IconButton icon="close" label="Закрыть сообщение" onClick={() => setToast('')} /></div>}
  </Shell></AdminUpdates.Provider>
}

function OverviewData({ user, ensureSession }) {
  const state = useAdminResources(['overview'], ensureSession)
  if (state.error || !state.data?.overview) return <><PageHeading title="Обзор платформы" /><LoadState error={state.error} onRetry={state.reload} /></>
  return <Overview data={state.data.overview} user={user} />
}
