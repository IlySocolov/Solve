import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import Icon from '../components/Icon.jsx'
import { minimumPasswordLength } from '../../shared/password-policy.mjs'
import { companyAssignableRoles, invitationNameLimit, isCompanyRoleBranchEligible, teamInvitationRoles } from '../../shared/team-invitation.mjs'
import { requestCrm } from '../crm/data.js'
import { deleteOfflineLocal, getOfflineLocal, putOfflineLocal, unavailable } from '../crm/offlineStorage.js'
import { branchEnterpriseLabels, countLabel, dateLabel, invoiceStates, moneyLabel, serviceTeamRoles, statusTones, tenantRoles, todayValue } from './adminApi.js'
import TenantCommunications from './TenantCommunications.jsx'
import TenantSelect from './TenantSelect.jsx'
import TeamPayroll from './TeamPayroll.jsx'
import ServiceNotifications from '../crm/ServiceNotifications.jsx'
import RecordRow from '../crm/RecordRow.jsx'
import { companyMemberAccessInput } from './companyAccess.js'
import './tenant.css'
import './tenant-controls.css'
import './team-member-workspace.css'

const App = lazy(() => import('../App.jsx'))
const BranchWorkplaces = lazy(() => import('../crm/BranchWorkplaces.jsx'))
const OwnerFinance = lazy(() => import('./OwnerFinance.jsx'))
const OwnerPayoutHistory = lazy(() => import('./OwnerPayoutHistory.jsx'))
const OwnerFinanceJournal = lazy(() => import('./OwnerFinanceJournal.jsx'))
const PhotoAssignments = lazy(() => import('../crm/PhotoAssignments.jsx'))
const WashStaffWorkspace = lazy(() => import('../crm/WashStaffWorkspace.jsx'))
const SupportChatPanel = lazy(() => import('./SupportChat.jsx').then(({ SupportChatPanel }) => ({ default: SupportChatPanel })))
const MotivationRulesEditor = lazy(() => import('../crm/MotivationRulesEditor.jsx'))
const TeamMemberSchedule = lazy(() => import('./TeamMemberSchedule.jsx'))

const branchRoute = /^\/t\/([a-z\d-]+)(?:\/b\/([a-f\d-]+))?\/?$/
const billingTargetRoute = /^#billing\/(invoice|document)\/([a-z\d-]{1,120})$/i
const financeTabs = [
  ['finance', 'Сводка'],
  ['finance/income', 'Доходы'],
  ['finance/expenses', 'Расходы'],
  ['finance/refunds', 'Возвраты'],
  ['finance/payouts', 'Журнал выплат'],
]
const accessLabel = {
  unconfigured: 'Тариф ещё не назначен', trial: 'Пробный период', active: 'Активна',
  grace: 'Льготный период', restricted: 'Только чтение', ended: 'Завершена',
}
const blank = { subscription: {}, invoices: [], payments: [], documents: [], notices: [] }
const caseStates = { open: 'Новое', in_progress: 'В работе', resolved: 'Решено', closed: 'Закрыто' }
const documentKinds = { act: 'Акт', upd: 'УПД', invoice: 'Счёт-фактура', other: 'Документ' }
const offlineTenantAccount = 'solve:offline-tenant-account'
const portalThemeKey = 'solve:company-portal-theme'
const photoOrdersView = '?view=photos'
const workplacesView = '?view=workplaces'
const teamMembersHash = '#team/members'
const teamMemberStatuses = { active: 'Активен', revoked: 'Доступ отозван' }

const teamMemberHash = (id) => `${teamMembersHash}/${encodeURIComponent(id)}`

function memberIdFromHash(section) {
  if (!section.startsWith(`${teamMembersHash}/`)) return null
  try {
    const id = decodeURIComponent(section.slice(teamMembersHash.length + 1))
    return /^[\w-]{1,100}$/.test(id) ? id : ''
  } catch { return '' }
}

function canOpenWashStaff(session, branch) {
  return branch.enterprise === 'wash' && session.role === 'staff' && Boolean(session.employeeLinks?.[branch.id])
}

function canOpenPhotoOrders(session, branchId) {
  return session.role === 'staff' && Boolean(session.employeeLinks?.[branchId]) &&
    session.branches.some(branch => branch.id === branchId && branch.enterprise !== 'wash')
}

function availableBranches(session) {
  return session.branches.filter(branch => branch.enterprise !== 'wash' || ['owner', 'manager', 'administrator'].includes(session.role) ||
    canOpenWashStaff(session, branch))
}

function clearOfflineTenantAccount() {
  try { localStorage.removeItem(offlineTenantAccount) } catch { /* storage can be disabled */ }
}

function request(path, options) {
  return requestCrm('/api' + path, options)
}

function useAccountMode() {
  const [accountMode, setAccountMode] = useState(null)
  useEffect(() => {
    const controller = new AbortController()
    request('/mode', { signal: controller.signal })
      .then((mode) => { if (!controller.signal.aborted) setAccountMode(mode) })
      .catch(() => {})
    return () => controller.abort()
  }, [])
  return accountMode
}

function Brand({ theme = 'dark' }) {
  return <div className="tc-brand"><img src={theme === 'light' ? '/brand/solve-logo.svg' : '/brand/solve-logo-dark.svg'} alt="SOLVE" width="126" height="34" /></div>
}

function PortalFrame({ children, actions }) {
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem(portalThemeKey) === 'light' ? 'light' : 'dark' }
    catch { return 'dark' }
  })
  function changeTheme(value) {
    setTheme(value)
    try { localStorage.setItem(portalThemeKey, value) } catch { /* storage can be disabled */ }
  }
  return <div className="tc-page tc-portal" data-theme={theme}>
    <header className="tc-portal-header">
      <div className="tc-portal-brand"><Brand theme={theme} />
        <div className="tc-theme-select" role="group" aria-label="Тема оформления">
          <button type="button" aria-pressed={theme === 'dark'} onClick={() => changeTheme('dark')}>Тёмная</button>
          <button type="button" aria-pressed={theme === 'light'} onClick={() => changeTheme('light')}>Светлая</button>
        </div>
      </div>
      <div className="tc-actions">{actions}</div>
    </header>
    {children}
  </div>
}

function Gateway({ title, subtitle, children }) {
  return <main className="tc-page tc-gateway">
    <div className="tc-auth-box">
      <Brand />
      <h1>{title}</h1>{subtitle && <p>{subtitle}</p>}{children}
    </div>
  </main>
}

function SubmitForm({ children, label, onSubmit, initialError = '', className }) {
  const [error, setError] = useState(initialError)
  const [busy, setBusy] = useState(false)
  async function submit(event) {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try { await onSubmit(Object.fromEntries(data), data, event.currentTarget) }
    catch (reason) { setError(reason.message) }
    finally { setBusy(false) }
  }
  return <form className={className ?? 'tc-form'} onSubmit={submit}>
    <fieldset disabled={busy}>{children}</fieldset>
    {error && <p className="tc-error" role="alert">{error}</p>}
    <button className="tc-button primary" disabled={busy} type="submit">{busy ? 'Выполняем…' : label}</button>
  </form>
}

function Login({ refresh }) {
  return <Gateway title="Вход" subtitle="Войдите по электронной почте и паролю рабочего аккаунта.">
    <SubmitForm label="Войти" onSubmit={async (body) => {
      clearOfflineTenantAccount()
      await request('/tenant/login', { method: 'POST', body })
      await refresh()
    }}>
      <label>Электронная почта<input autoComplete="username" type="email" name="email" autoFocus required /></label>
      <label>Пароль<input autoComplete="current-password" type="password" name="password" required /></label>
    </SubmitForm>
    <a className="tc-text-link" href="/reset">Забыли пароль?</a>
  </Gateway>
}

function Invitation() {
  const [token] = useState(() => window.location.hash.slice(1))
  const [setup, setSetup] = useState(null)
  const [details, setDetails] = useState(null)
  const mode = useAccountMode()
  const platformInvite = mode?.invitationRealm === 'platform'
  const totpEnabled = mode && mode.invitationRealm !== 'tenant' && mode.platformTotpEnabled !== false
  useEffect(() => {
    if (!token) return undefined
    const controller = new AbortController()
    request('/tenant/invitations/details', { method: 'POST', body: { token }, signal: controller.signal })
      .then(setDetails)
      .catch((reason) => { if (!controller.signal.aborted) setDetails({ error: reason.message }) })
    return () => controller.abort()
  }, [token])
  return <Gateway title="Приглашение в SOLVE" subtitle={platformInvite
    ? 'Укажите имя и задайте пароль. Если у вас уже есть аккаунт, введите его пароль.'
    : details?.requiresName
      ? 'Укажите ФИО и почту, на которую пришло приглашение. Задайте пароль или введите пароль своего аккаунта.'
      : 'Введите почту, которую указали в приглашении. Задайте пароль или введите пароль своего аккаунта.'}>
    {token && <>{!details ? <p role="status">Проверяем приглашение…</p>
      : details.error ? <p role="alert" className="tc-error">{details.error}</p>
      : <SubmitForm label={setup ? 'Подтвердить и войти' : 'Принять приглашение'} onSubmit={async (body) => {
      const result = await request('/tenant/invitations/accept', { method: 'POST', body: { ...body, token } })
      if (result.status === 'totp_enrollment') {
        setSetup(result)
        return
      }
      if (result.realm !== 'platform') clearOfflineTenantAccount()
      window.location.replace(result.path || (result.realm === 'platform' ? '/admin' : '/login'))
    }}>
      {platformInvite ? <label>Имя<input autoComplete="name" maxLength={invitationNameLimit} name="name" /></label> : <>
        {details.requiresName && <label>ФИО<input autoComplete="name" maxLength={invitationNameLimit} name="name" required /></label>}
        <label>Электронная почта<input type="email" autoComplete="username" maxLength={254} name="email" required /></label>
      </>}
      <label>Пароль<input autoComplete="new-password" type="password" name="password" minLength={minimumPasswordLength} required />
        <small>Минимальная длина пароля — {minimumPasswordLength} символов.</small>
      </label>
      {setup && <div className="tc-callout">Добавьте аккаунт в приложение-аутентификатор.
        <code>{setup.secret}</code><a href={setup.otpauthUri}>Открыть приложение</a>
      </div>}
      {(setup || totpEnabled) && <label>{setup ? 'Код из приложения' : 'Код из приложения, если настроен'}<input name="totp" inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" required={Boolean(setup)} /></label>}
    </SubmitForm>}</>}
    {!token && <p role="alert" className="tc-error">Приглашение отсутствует. Откройте ссылку, которую прислал администратор.</p>}
    <a className="tc-text-link" href="/login">К входу</a>
  </Gateway>
}

function PasswordReset() {
  const [fragment] = useState(() => window.location.hash.slice(1))
  const token = /^[A-Za-z0-9_-]{40,100}$/.test(fragment) ? fragment : ''
  const realm = ['platform', 'reset-platform'].includes(fragment) ? 'platform' : 'tenant'
  const [submitted, setSubmitted] = useState(false)
  const [returnPath, setReturnPath] = useState(realm === 'platform' ? '/admin' : '/login')
  const mode = useAccountMode()
  const totpEnabled = mode && mode.platformTotpEnabled !== false
  return <Gateway title={token ? 'Новый пароль' : 'Восстановление пароля'}>
    {submitted ? <div className="tc-callout" role="status">{token
      ? 'Пароль изменён. Войдите снова.'
      : 'Если для адреса настроено восстановление, письмо со ссылкой будет отправлено.'}</div>
      : <SubmitForm label={token ? 'Сохранить пароль' : 'Отправить ссылку'} onSubmit={async (body) => {
        const result = await request('/tenant/password/' + (token ? 'finish' : 'start'), { method: 'POST', body: { ...body, realm, token } })
        setReturnPath(result.path ?? returnPath)
        if (result.path) window.history.replaceState(null, '', '/reset')
        setSubmitted(true)
      }}>
        {token ? <><label>Новый пароль<input type="password" minLength={minimumPasswordLength} autoComplete="new-password" name="password" required /></label>
          {totpEnabled && <label>Код из приложения, если настроен<input name="totp" inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" /></label>}</>
          : <label>Электронная почта<input type="email" autoComplete="username" name="email" required /></label>}
      </SubmitForm>}
    <a className="tc-text-link" href={returnPath}>К входу</a>
  </Gateway>
}

function Table({ label, headers, children, compactRows = false }) {
  return <div className={`tc-table-scroll${compactRows ? ' tc-table-compact' : ''}`} tabIndex={0} role="region" aria-label={label}>
    <table role="table">
      <thead role="rowgroup"><tr role="row">{headers.map((heading) => <th key={heading} role="columnheader" scope="col">{heading}</th>)}</tr></thead>
      <tbody role="rowgroup">{children}</tbody>
    </table>
  </div>
}

function billingPdf(base, kind, id) {
  return `/api${base}/billing/${kind}s/${encodeURIComponent(id)}/pdf`
}

function BillingStatus({ status, invoice = false }) {
  const tone = invoice && ['issued', 'open'].includes(status) ? 'amber'
    : ({ restricted: 'amber', ended: 'red', expired: 'red' })[status] ?? statusTones[status] ?? 'neutral'
  const text = invoice ? invoiceStates[status] ?? status : accessLabel[status] ?? 'Ожидает настройки'
  return <strong className="tc-billing-status" data-tone={tone}>{text}</strong>
}

function BillingDetail({ base, kind, record }) {
  const heading = useRef(null)
  useEffect(() => {
    heading.current.focus({ preventScroll: true })
    heading.current.scrollIntoView({ block: 'nearest' })
  }, [])
  const invoice = kind === 'invoice'
  const label = invoice ? 'Счёт' : documentKinds[record?.kind] ?? 'Документ'
  const title = record ? `${label} № ${invoice ? record.reference : record.number}` : `${label} недоступен`
  const fields = record && (invoice ? [
    ['Период', `${dateLabel(record.periodStart)} – ${dateLabel(record.periodEnd)}`],
    ['Оплатить до', dateLabel(record.dueDate)],
    ['Сумма', moneyLabel(record.amountKopecks)],
    ['Остаток', moneyLabel(record.balanceKopecks)],
    ['Статус', <BillingStatus status={record.status} invoice />],
  ] : [
    ['Дата', dateLabel(record.documentDate)], ['Файл', record.fileName],
  ])
  return <section className="tc-panel tc-billing-detail" aria-labelledby="tc-billing-detail-title">
    <div className="tc-panel-header">
      <h2 id="tc-billing-detail-title" ref={heading} tabIndex={-1}>{title}</h2>
      <div className="tc-actions">
        {record && <a className="tc-button primary" href={billingPdf(base, kind, record.id)}><Icon name="file" size={16} />Скачать PDF</a>}
        <a className="tc-button" href="#billing">К подписке</a>
      </div>
    </div>
    {fields ? <dl>{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      : <p className="tc-muted">Проверьте доступные счета и документы в списке ниже.</p>}
  </section>
}

function Billing({ base, signalKey, billingRevision, target }) {
  const [billing, setBilling] = useState(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    request(base + '/billing', { signal: controller.signal }).then((data) => {
      setError('')
      setBilling({ ...blank, ...data })
    }).catch((reason) => { if (reason.name !== 'AbortError') setError(reason.message) })
    return () => controller.abort()
  }, [base, signalKey, billingRevision, retry])
  const failure = error && <div className="tc-callout"><p className="tc-error" role="alert">{error}</p>
    <button type="button" className="tc-button" onClick={() => { setError(''); setRetry((value) => value + 1) }}>Повторить</button></div>
  if (!billing) return failure || <CrmLoading label="Загрузка подписки" />
  const { subscription, invoices, payments, documents, notices } = billing
  const selectedRecord = target && (target.kind === 'invoice' ? invoices : documents).find(({ id }) => id === target.id)
  return <>
    {failure}
    {target && <BillingDetail key={`${target.kind}:${target.id}:${Boolean(selectedRecord)}`} base={base} kind={target.kind} record={selectedRecord} />}
    <section className="tc-summary"><div><span>Тариф</span><strong>{subscription.planName || 'Без тарифа'}</strong></div>
      <div><span>Статус подписки</span><BillingStatus status={subscription.status} /></div>
      <div><span>Оплаченный период до</span><strong>{dateLabel(subscription.paidThrough)}</strong></div>
      <div><span>Доступ до</span><strong>{dateLabel(subscription.graceUntil ?? subscription.accessUntil)}</strong></div></section>
    <section className="tc-panel"><h2>Счета</h2>
      {invoices.length ? <Table label="Счета" headers={['Счёт', 'Период', 'Оплатить до', 'Сумма', 'Остаток', 'Статус', 'Документ']}>
        {invoices.map((item) => <tr key={item.id}><th scope="row">{item.reference}</th>
          <td>{dateLabel(item.periodStart)} – {dateLabel(item.periodEnd)}</td><td>{dateLabel(item.dueDate)}</td>
          <td>{moneyLabel(item.amountKopecks)}</td><td>{moneyLabel(item.balanceKopecks)}</td>
          <td><BillingStatus status={item.status} invoice /></td>
          <td><a href={billingPdf(base, 'invoice', item.id)} className="tc-text-link">Счёт PDF</a></td></tr>)}
      </Table> : <p className="tc-muted">Счета появятся после выставления.</p>}
    </section>
    <section className="tc-panel"><h2>Оплаты</h2>
      {payments.length ? <Table label="Оплаты" headers={['Дата', 'Сумма', 'Нераспределено', 'Возвраты']}>
        {payments.map((item) => <tr key={item.id}><th scope="row">{dateLabel(item.occurredAt)}</th>
          <td>{moneyLabel(item.amountKopecks)}</td><td>{moneyLabel(item.availableKopecks)}</td><td>{moneyLabel(item.refundedKopecks)}</td></tr>)}
      </Table> : <p className="tc-muted">Подтверждённых поступлений пока нет.</p>}
    </section>
    <section className="tc-panel"><h2>Закрывающие документы</h2>
      {documents.length ? <Table label="Закрывающие документы" headers={['Название', 'Дата', 'Файл']}>
        {documents.map((item) => <tr key={item.id}><th scope="row">{documentKinds[item.kind] ?? 'Документ'} № {item.number}
          <small>{item.fileName}</small></th><td>{dateLabel(item.documentDate)}</td>
          <td><a className="tc-text-link" href={billingPdf(base, 'document', item.id)}>Скачать PDF</a></td></tr>)}
      </Table> : <p className="tc-muted">Загруженных документов пока нет.</p>}
    </section>
    {notices.length > 0 && <section className="tc-panel"><h2>Уведомления по подписке</h2>
      {notices.map((item) => <details className="tc-case" key={item.id}>
        <summary><strong>{item.subject}</strong> · {dateLabel(item.createdAt, true)}</summary><p>{item.message}</p>
      </details>)}
    </section>}
  </>
}

function StaffMotivationDialog({ editor, branchName, employeeName, enterprise, busy, error, onSave, onDetach, onClose }) {
  const dialog = useRef(null)
  const titleId = useId()
  const detach = editor.mode === 'detach'
  const title = detach ? 'Снять мотивацию' : editor.scheme ? 'Изменить мотивацию' : 'Создать мотивацию'

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => {
      if (element.open) element.close()
      const target = editor.opener.isConnected ? editor.opener : editor.fallback
      target?.focus({ preventScroll: true })
    }
  }, [editor.fallback, editor.opener])

  return createPortal(<dialog ref={dialog} className="tc-team-invitation tc-team-motivation-dialog" aria-labelledby={titleId}
    onSubmit={(event) => event.stopPropagation()} onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
    <header className="tc-panel-header">
      <h2 id={titleId}>{title}</h2>
      <button type="button" className="tc-button" onClick={onClose} disabled={busy}>Закрыть</button>
    </header>
    <p className="tc-muted">{employeeName} · {branchName}</p>
    {detach ? <>
      <p>Схема будет снята с этой карточки. Начисления и выплаты сохранятся в истории.</p>
      {error && <p className="tc-error" role="alert">{error}</p>}
      <div className="tc-actions">
        <button type="button" className="tc-button primary" disabled={busy} onClick={onDetach}>
          {busy ? 'Снимаем…' : 'Снять мотивацию'}
        </button>
      </div>
    </> : <>
      {editor.scheme?.usedByOthers > 0 && <p className="tc-callout">Этой схемой пользуются другие сотрудники. Изменения сохранятся в отдельной копии для этой карточки.</p>}
      <Suspense fallback={<CrmLoading label="Загрузка правил мотивации" />}>
        <MotivationRulesEditor enterprise={enterprise} scheme={editor.scheme} onSave={onSave} onCancel={onClose} />
      </Suspense>
    </>}
  </dialog>, editor.container)
}

function StaffMotivationField({ base, member, branchName, record, loading, onSaved, onReload }) {
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [editor, setEditor] = useState(null)
  const { branchId, employeeId, employeeName, enterprise, motivationId, schemes } = record
  const selected = draft ?? motivationId ?? ''
  const assigned = schemes.find(({ id }) => id === motivationId)
  const canAssign = record.canAssign ?? record.canEdit !== false
  const canManage = record.canEdit === true

  function open(event, mode, scheme = null) {
    const opener = event.currentTarget
    const container = opener.closest('.tc-portal')
    if (!container) return
    const fallback = opener.closest('.tc-team-motivation')?.querySelector('.tc-select-trigger')
    opener.focus({ preventScroll: true })
    setError('')
    setMessage('')
    setEditor({ mode, scheme, opener, fallback, container })
  }

  async function save(method, fields) {
    if (busy || loading || !canAssign) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const saved = await request(base + '/staff-motivation', { method, body: {
        memberId: member.id, branchId, employeeId, expectedMotivationId: motivationId, ...fields,
      } })
      onSaved(saved)
      setDraft(null)
      setEditor(null)
      setMessage(method === 'POST' ? (saved.copied ? 'Для сотрудника сохранена отдельная схема мотивации.' : 'Мотивация сохранена и назначена.')
        : saved.motivationId ? 'Мотивация назначена.' : 'Мотивация снята.')
    } catch (reason) {
      if (reason.status === 409 || reason.status === 404) {
        setEditor(null)
        setDraft(null)
        setError(reason.message || 'Мотивация уже изменилась. Проверьте текущую схему.')
        onReload()
      } else if (method === 'POST') throw reason
      else setError(reason.message || 'Не удалось сохранить мотивацию.')
    } finally { setBusy(false) }
  }

  function saveScheme({ name, rules, compensation }) {
    const scheme = editor?.scheme
    return save('POST', { schemeId: scheme?.id ?? null, expectedSchemeRevision: scheme?.revision ?? null,
      name, rules: rules ?? [], ...(compensation !== undefined && { compensation }) })
  }

  return <div className="tc-team-motivation" aria-busy={loading || busy}>
    {canAssign ? <fieldset disabled={busy || loading}>
      <TenantSelect label={`Мотивация · ${branchName}`} value={selected} disabled={busy || loading} onChange={(value) => {
        setDraft(value)
        setMessage('')
        setError('')
      }}>
        {(!canManage || !motivationId) && <option value="">Без мотивации</option>}
        {motivationId && !schemes.some(({ id }) => id === motivationId) &&
          <option value={motivationId}>Схема недоступна</option>}
        {schemes.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
      </TenantSelect>
      {!schemes.length && !canManage && <small className="tc-muted">Схемы мотивации филиала пока не настроены.</small>}
      <div className="tc-actions">
        <button type="button" className="tc-button" disabled={(selected || null) === motivationId || (canManage && !selected)}
          onClick={() => save('PATCH', { motivationId: selected || null })}>Сохранить мотивацию</button>
        {canManage && <>
          <button type="button" className="tc-button" aria-haspopup="dialog" onClick={(event) => open(event, 'scheme')}>
            <Icon name="plus" size={16} />Создать мотивацию
          </button>
          {assigned && <button type="button" className="tc-button" aria-haspopup="dialog" aria-label={`Изменить мотивацию · ${branchName}`}
            onClick={(event) => open(event, 'scheme', assigned)}>Изменить</button>}
          {motivationId && <button type="button" className="tc-button" aria-haspopup="dialog" onClick={(event) => open(event, 'detach')}>Снять мотивацию</button>}
        </>}
      </div>
    </fieldset> : <p className="tc-muted">Мотивация · {branchName} · {assigned?.name ?? (motivationId ? 'Схема недоступна' : 'Без мотивации')}</p>}
    {message && <small role="status">{message}</small>}
    {error && !editor && <small className="tc-error" role="alert">{error}</small>}
    {editor && <StaffMotivationDialog editor={editor} branchName={branchName} employeeName={employeeName} enterprise={enterprise}
      busy={busy} error={error} onSave={saveScheme} onDetach={() => save('PATCH', { motivationId: null })}
      onClose={() => { if (!busy) setEditor(null) }} />}
  </div>
}

function AccessFields({ base, branches, roster, member }) {
  const activeOwner = member.role === 'owner' && member.status === 'active'
  const availableRoles = activeOwner ? companyAssignableRoles : Object.keys(teamInvitationRoles)
  const keepCurrentRole = !availableRoles.includes(member.role)
  const [role, setRole] = useState(keepCurrentRole ? '' : member.role)
  const [branchIds, setBranchIds] = useState(member.branchIds ?? [])
  const [employeeLinks, setEmployeeLinks] = useState(member.employeeLinks ?? {})
  const [motivation, setMotivation] = useState(null)
  const [motivationError, setMotivationError] = useState('')
  const [motivationRevision, setMotivationRevision] = useState(0)
  const [loadedMotivationRevision, setLoadedMotivationRevision] = useState(-1)
  const accessRole = role || member.role
  const singleBranch = accessRole === 'administrator'
  const showEmployee = accessRole === member.role && (accessRole === 'staff' || serviceTeamRoles.includes(accessRole))
  const linkPayrollCard = Object.hasOwn(teamInvitationRoles, accessRole)
  const visibleBranches = branches.filter((branch) => branch.status === 'active' && isCompanyRoleBranchEligible(accessRole, branch) &&
    (!showEmployee || accessRole === 'staff' || branch.enterprise !== 'wash'))
  const hasSavedLinks = member.role === 'manager' && member.status === 'active' && Object.keys(member.employeeLinks ?? {}).length > 0
  const motivationLoading = hasSavedLinks && loadedMotivationRevision !== motivationRevision
  useEffect(() => {
    if (!hasSavedLinks) return
    const controller = new AbortController()
    request(`${base}/staff-motivation?memberId=${encodeURIComponent(member.id)}`, { signal: controller.signal })
      .then(({ branches }) => { if (!controller.signal.aborted) { setMotivation(branches); setMotivationError('') } })
      .catch((reason) => {
        if (!controller.signal.aborted) { setMotivation(null); setMotivationError(reason.message) }
      })
      .finally(() => { if (!controller.signal.aborted) setLoadedMotivationRevision(motivationRevision) })
    return () => controller.abort()
  }, [base, hasSavedLinks, member.id, motivationRevision])
  const reloadMotivation = () => {
    setMotivationError('')
    setMotivationRevision((revision) => revision + 1)
  }
  return <>
    <TenantSelect label="Роль" name="role" value={role} onChange={setRole}>
      {keepCurrentRole && <option value="">Оставить текущую роль</option>}
      {availableRoles.map((value) => <option key={value} value={value}>{tenantRoles[value]}</option>)}
    </TenantSelect>
    {keepCurrentRole && <p className="tc-muted">Текущая роль — {tenantRoles[member.role] ?? member.role}.</p>}
    {!['owner', 'accountant'].includes(accessRole) && <fieldset className="tc-branch-options">
      <legend>{singleBranch ? 'Доступ к филиалу' : 'Доступ к филиалам'}</legend>
      {singleBranch && branchIds.length > 1 && <small className="tc-muted">Для администратора выберите один филиал.</small>}
      {!visibleBranches.length && <p className="tc-muted">{accessRole === 'receptionist'
        ? 'Для приёмщика нужен действующий филиал автосервиса или детейлинга.' : 'Добавьте действующий филиал.'}</p>}
      {visibleBranches.map(({ id, name }) => {
        const chosen = branchIds.includes(id) && (!singleBranch || branchIds.length === 1)
        const employees = roster[id] ?? []
        const selected = employeeLinks[id] ?? ''
        const card = employees.some((employee) => employee.id === selected) ? selected : ''
        const savedCard = card && card === member.employeeLinks?.[id] && accessRole === member.role
        const record = savedCard && motivation?.find(({ branchId, employeeId }) => branchId === id && employeeId === card)
        return <div key={id} className="tc-branch-grant">
          <label className="tc-check">
            <input type={singleBranch ? 'radio' : 'checkbox'} name="branchIds" value={id} checked={chosen}
              onChange={(event) => setBranchIds(singleBranch ? [id]
                : event.target.checked ? [...branchIds, id] : branchIds.filter((selected) => selected !== id))} />
            {name}
          </label>
          {(showEmployee || linkPayrollCard) && chosen && <>
            <TenantSelect label={`Карточка сотрудника · ${name}`} name={`employee:${id}`} value={card}
              onChange={(value) => setEmployeeLinks((current) => ({ ...current, [id]: value }))}>
              <option value="">Выбрать сотрудника</option>
              {employees.map((item) => <option key={item.id} value={item.id}>{item.name}{item.position ? ` · ${item.position}` : ''}</option>)}
            </TenantSelect>
            {!employees.length && <p className="tc-muted">Добавьте сотрудника в настройках этого филиала.</p>}
            {card && !savedCard && <small className="tc-muted">Сохраните доступ, чтобы привязать эту карточку.</small>}
            {savedCard && motivationLoading && !record && <small className="tc-muted" role="status">Загрузка мотивации…</small>}
            {record && <StaffMotivationField key={record.employeeId} base={base} member={member} branchName={name} record={record} loading={motivationLoading}
              onReload={reloadMotivation} onSaved={(saved) => setMotivation((current) =>
                current?.map((branch) => branch.branchId === saved.branchId ? saved : branch) ?? current)} />}
          </>}
        </div>
      })}
      {motivationError && <p className="tc-error" role="alert">{motivationError}</p>}
      {motivationError && <button type="button" className="tc-button" onClick={reloadMotivation}>Повторить загрузку мотивации</button>}
    </fieldset>}
  </>
}

function TeamInvitationDialog({ base, branches, onClose, onCreated }) {
  const dialog = useRef(null)
  const closeButton = useRef(null)
  const [role, setRole] = useState('administrator')
  const [busy, setBusy] = useState(false)
  const [invitation, setInvitation] = useState(null)
  const [copyStatus, setCopyStatus] = useState('')
  const singleBranch = role === 'administrator'
  const eligible = branches.filter((branch) => branch.status === 'active' && isCompanyRoleBranchEligible(role, branch))
  const sent = invitation?.emailStatus === 'sent'
  const message = sent ? `Приглашение отправлено на ${invitation.email}.`
    : invitation?.emailStatus === 'failed' ? 'Почтовый сервер не принял письмо. Можно скопировать ссылку приглашения.'
    : 'Почта для приглашений ещё не подключена. Можно скопировать ссылку приглашения.'

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => { if (element.open) element.close() }
  }, [])
  useEffect(() => {
    if (invitation) closeButton.current?.focus()
  }, [invitation])

  function closeInvitation() {
    if (busy) return
    dialog.current.close()
    onClose()
  }

  async function createInvitation({ email, name, role }, fields) {
    const branchIds = fields.getAll('branchIds')
    if (role === 'administrator' && branchIds.length !== 1) throw new Error('Для администратора выберите один филиал.')
    if (!branchIds.length) throw new Error('Выберите хотя бы один филиал.')
    setBusy(true)
    try {
      const result = await request(base + '/invitations', { method: 'POST', body: { email, name, role, branchIds } })
      setInvitation({ ...result, email, link: new URL(result.link, window.location.origin).href })
      onCreated()
    } finally {
      setBusy(false)
    }
  }

  async function copyInvitation() {
    try {
      await navigator.clipboard.writeText(invitation.link)
      setCopyStatus('Ссылка скопирована.')
    } catch {
      setCopyStatus('Выделите ссылку в поле и скопируйте её.')
    }
  }

  return <dialog ref={dialog} className="tc-team-invitation" aria-labelledby="team-invite-title"
    onCancel={(event) => { event.preventDefault(); closeInvitation() }}>
    <header className="tc-panel-header">
      <h2 id="team-invite-title">{invitation ? 'Приглашение создано' : 'Пригласить сотрудника'}</h2>
      <button ref={closeButton} type="button" className="tc-button" disabled={busy} onClick={closeInvitation}>{invitation ? 'Готово' : 'Закрыть'}</button>
    </header>
    {invitation ? <>
      <p className="tc-team-invitation-status" role={sent ? 'status' : 'alert'}>{message}</p>
      <div className="tc-callout">
        <label>Одноразовая ссылка<input readOnly value={invitation.link} onClick={(event) => event.currentTarget.select()} /></label>
        <button type="button" className="tc-button" onClick={copyInvitation}>Скопировать</button>
        {copyStatus && <p role="status">{copyStatus}</p>}
      </div>
    </> : <SubmitForm label="Создать приглашение" onSubmit={createInvitation}>
      <label>Электронная почта<input name="email" type="email" maxLength={254} required autoFocus /></label>
      <label>ФИО<input name="name" autoComplete="off" maxLength={invitationNameLimit} />
        <small>Можно оставить пустым. Тогда сотрудник укажет ФИО при принятии приглашения.</small>
      </label>
      <TenantSelect label="Роль" name="role" value={role} onChange={setRole}>
        {Object.entries(teamInvitationRoles).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </TenantSelect>
      <fieldset className="tc-branch-options" key={role}>
        <legend>{singleBranch ? 'Доступ к филиалу' : 'Доступ к филиалам'}</legend>
        {eligible.map(({ id, name }) => <label className="tc-check" key={id}>
          <input type={singleBranch ? 'radio' : 'checkbox'} name="branchIds" value={id} />{name}
        </label>)}
        {!eligible.length && <p className="tc-muted">{role === 'receptionist'
          ? 'Для приёмщика нужен действующий филиал автосервиса или детейлинга.' : 'Добавьте действующий филиал.'}</p>}
      </fieldset>
    </SubmitForm>}
  </dialog>
}

function TeamMemberProfile({ base, member, branches, roster, canEditAccess, onSaved, onChanged }) {
  const heading = useRef(null)
  const headingId = useId()
  const [accessRevision, setAccessRevision] = useState(0)
  const [accessSaved, setAccessSaved] = useState(false)
  const assignedBranches = branches.filter(({ id }) => member.branchIds?.includes(id))
  const managesPayroll = member.role === 'manager' && member.status === 'active'

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' })
    heading.current.focus({ preventScroll: true })
  }, [])

  async function saveAccess(_body, fields, form) {
    const body = companyMemberAccessInput(form, member, fields)
    if ((body.role ?? member.role) === 'administrator' && fields.getAll('branchIds').length !== 1) {
      throw new Error('Для администратора выберите один филиал.')
    }
    const saved = await request(base + '/members/' + encodeURIComponent(member.id), { method: 'PATCH', body })
    onSaved(saved)
    setAccessRevision((current) => current + 1)
    setAccessSaved(true)
  }

  return <article className="tc-team-member" aria-labelledby={headingId}>
    <header className="tc-team-member-heading">
      <a href={teamMembersHash} className="tc-button"><Icon name="chevLeft" size={16} />К участникам</a>
      <div className="tc-team-member-title">
        <div>
          <h2 id={headingId} ref={heading} tabIndex={-1}>{member.name || member.email}</h2>
          <p className="tc-muted">{tenantRoles[member.role] ?? member.role}</p>
        </div>
        <span className="tc-billing-status" data-tone={member.status === 'active' ? 'green' : 'neutral'}>
          {teamMemberStatuses[member.status] ?? member.status}
        </span>
      </div>
    </header>
    <section className="tc-panel tc-team-member-details" aria-label="Данные участника">
      <dl>
        <div><dt>Электронная почта</dt><dd>{member.email}</dd></div>
        <div><dt>Филиалы и карточки</dt><dd>
          {assignedBranches.length ? <ul>{assignedBranches.map((branch) => {
            const employeeId = member.employeeLinks?.[branch.id]
            const employee = roster[branch.id]?.find(({ id }) => id === employeeId)
            return <li key={branch.id}><strong>{branch.name}</strong>
              <span>{branch.status === 'archived' ? 'В архиве' : (employee?.name ?? (employeeId ? 'Карточка недоступна' : 'Карточка не привязана'))}</span>
            </li>
          })}</ul> : member.role === 'owner' ? 'Все филиалы компании' : 'Филиалы не назначены'}
        </dd></div>
      </dl>
    </section>
    {canEditAccess && <section className="tc-panel tc-team-member-access" aria-label="Доступ участника">
      <h2>Доступ</h2>
      {accessSaved && <p role="status">Доступ сохранён.</p>}
      <SubmitForm key={accessRevision} label="Сохранить доступ" onSubmit={saveAccess}>
        <AccessFields base={base} branches={branches} roster={roster} member={member} />
        <TenantSelect label="Статус" name="status" defaultValue={member.status}>
          {Object.entries(teamMemberStatuses).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </TenantSelect>
      </SubmitForm>
    </section>}
    {managesPayroll && <Suspense fallback={<CrmLoading label="Загрузка графика и начислений" />}>
      <TeamMemberSchedule base={base} member={member} branches={branches} roster={roster} onChanged={onChanged} />
    </Suspense>}
  </article>
}

function Team({ base, branches, teamRevision, userId, showPayroll, memberId, onOpenPayouts, inviteOpen, onCloseInvite }) {
  const [data, setData] = useState(null)
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    Promise.all(['members', 'invitations', 'team-roster'].map((key) => request(base + '/' + key, { signal: controller.signal })))
      .then(([members, invites, roster]) => { setData({ members, invites, roster }); setError('') })
      .catch((reason) => { if (reason.name !== 'AbortError') setError(reason.message) })
    return () => controller.abort()
  }, [base, revision, teamRevision])
  const reload = () => setRevision((current) => current + 1)
  const editableMembers = new Map(data?.members.filter((member) => member.id !== userId).map((member) => [member.id, member]))
  const member = memberId == null ? null : data?.members.find(({ id }) => id === memberId)
  function memberSaved(saved) {
    setData((current) => current && ({ ...current, members: current.members.map((item) => item.id === saved.id ? { ...item, ...saved } : item) }))
    reload()
  }
  async function act(path, options) {
    setError('')
    try { await request(base + path, options); reload() }
    catch (reason) { setError(reason.message) }
  }
  const inviteDialog = inviteOpen && <TeamInvitationDialog base={base} branches={branches} onClose={onCloseInvite} onCreated={reload} />
  if (showPayroll) return <>
    <TeamPayroll key={base} base={base} teamRevision={teamRevision} memberRevision={revision}
      editableMembers={editableMembers} onLink={(id) => { window.location.hash = teamMemberHash(id) }} onOpenHistory={onOpenPayouts} />
    {inviteDialog}
  </>
  if (!data) return <>
    {inviteDialog}
    {error ? <p className="tc-error" role="alert">{error}</p> : <CrmLoading label="Загрузка участников" />}
    {error && memberId != null && <a className="tc-button" href={teamMembersHash}>К участникам</a>}
  </>
  if (memberId != null) return <>
    {error && <p className="tc-error" role="alert">{error}</p>}
    {inviteDialog}
    {member ? <TeamMemberProfile key={member.id} base={base} member={member} branches={branches} roster={data.roster}
      canEditAccess={member.id !== userId} onSaved={memberSaved} onChanged={reload} />
      : <section className="tc-panel tc-team-member-details">
        <h2>Участник не найден</h2>
        <a className="tc-button" href={teamMembersHash}><Icon name="chevLeft" size={16} />К участникам</a>
      </section>}
  </>
  return <>
    {error && <p className="tc-error" role="alert">{error}</p>}
    {inviteDialog}
    <section className="tc-panel"><h2>Доступ сотрудников</h2>
      <Table label="Доступ сотрудников" headers={['Пользователь', 'Роль', 'Статус', 'Действия']} compactRows>
        {data.members.map((item) => {
          const href = teamMemberHash(item.id)
          return <RecordRow key={item.id} className="tc-team-member-row" role="row" onActivate={() => { window.location.hash = href }}>
            <th role="rowheader" scope="row"><a className="tc-team-member-link" href={href}>{item.name || item.email}</a>
              {item.name && <small>{item.email}</small>}</th>
            <td role="cell">{tenantRoles[item.role] ?? item.role}</td><td role="cell">{teamMemberStatuses[item.status] ?? item.status}</td>
            <td role="cell">{item.id !== userId && <a className="tc-button" href={href}>Изменить</a>}</td>
          </RecordRow>
        })}
      </Table>
    </section>
    <section className="tc-panel"><h2>Ожидающие приглашения</h2>
      {data.invites.filter((item) => item.status === 'pending').map((item) => <div className="tc-record" key={item.id}>
        <span><strong>{item.name || item.email}</strong>
          <small>{item.name && `${item.email} · `}{tenantRoles[item.role]} · до {dateLabel(item.expiresAt)}</small>
        </span>
        <button className="tc-button" type="button" onClick={() => act('/invitations/' + item.id, { method: 'DELETE' })}>Отозвать</button>
      </div>)}
      {data.invites.every((item) => item.status !== 'pending') && <p className="tc-muted">Ожидающих приглашений нет.</p>}
    </section>
  </>
}

function ManagedTeamMember({ base, member, branches, onClose }) {
  const [records, setRecords] = useState(null)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const reload = () => setRevision((value) => value + 1)
  const memberLinks = Object.fromEntries(member.branches.filter(({ employeeId }) => employeeId)
    .map(({ branchId, employeeId }) => [branchId, employeeId]))
  const employee = { id: member.memberId, name: member.name, role: member.role,
    branchIds: Object.keys(memberLinks), employeeLinks: memberLinks }
  useEffect(() => {
    const controller = new AbortController()
    request(`${base}/staff-motivation?memberId=${encodeURIComponent(member.memberId)}`, { signal: controller.signal })
      .then(({ branches }) => { setRecords(branches); setError('') })
      .catch((reason) => { if (!controller.signal.aborted) setError(reason.message) })
    return () => controller.abort()
  }, [base, member.memberId, revision])
  return <article className="tc-team-member">
    <header className="tc-team-member-heading">
      <button className="tc-button" type="button" onClick={onClose}><Icon name="chevLeft" size={16} />К команде</button>
      <div className="tc-team-member-title"><div><h2>{member.name}</h2><p className="tc-muted">{tenantRoles[member.role]}</p></div></div>
    </header>
    <section className="tc-panel tc-team-member-details" aria-label="Мотивация">
      <h2>Мотивация</h2>
      {error && <p className="tc-error" role="alert">{error}</p>}
      {!records && !error && <CrmLoading label="Загрузка мотивации" />}
      {records?.length === 0 && <p className="tc-muted">Доступных карточек для расчёта зарплаты пока нет.</p>}
      {records?.map((record) => <StaffMotivationField key={record.branchId} base={base} member={employee}
        branchName={branches.find(({ id }) => id === record.branchId)?.name ?? record.branchId} record={record}
        onReload={reload} onSaved={(saved) => setRecords((current) => current.map((item) => item.branchId === saved.branchId ? saved : item))} />)}
    </section>
    <Suspense fallback={<CrmLoading label="Загрузка графика и начислений" />}>
      <TeamMemberSchedule base={base} member={employee} branches={branches} />
    </Suspense>
  </article>
}

function ManagedTeam({ base, branches, teamRevision, payoutRevision, onOpenPayouts }) {
  const [member, setMember] = useState(null)
  return member ? <ManagedTeamMember base={base} member={member} branches={branches} onClose={() => setMember(null)} />
    : <TeamPayroll base={base} branches={branches} teamRevision={teamRevision} payoutRevision={payoutRevision}
      onOpenHistory={onOpenPayouts} onManageMember={setMember} managesTeam />
}

function BranchList({ session, base }) {
  const canOpen = session.access.canRead && session.tenant.status === 'active'
  const branches = availableBranches(session)
  return (
    <section className="tc-panel">
      <div className="tc-panel-header"><h2>Филиалы</h2></div>
      {branches.length ? branches.map((branch) => <div className="tc-record tc-branch-row" key={branch.id}>
        <span className="tc-record-name"><span className="tc-branch-icon"><Icon name="building" size={19} /></span>
          <span><strong>{branch.name}</strong>
            <small>{branchEnterpriseLabels[branch.enterprise] ?? branchEnterpriseLabels.service} · {branch.status === 'archived' ? 'В архиве' : branch.address || 'Адрес не указан'}</small>
          </span></span>
        <span className="tc-branch-actions">
          {session.role === 'owner' && canOpen && branch.status === 'active' && <a className="tc-button" href={'/api' + base + '/b/' + branch.id + '/export'}>Выгрузить базу</a>}
          {canOpen && branch.status === 'active' && canOpenPhotoOrders(session, branch.id) &&
            <a className="tc-button" href={session.tenant.path + '/b/' + branch.id + photoOrdersView}>Мои наряды</a>}
          {canOpen && branch.status === 'active' && <a className="tc-button primary" href={session.tenant.path + '/b/' + branch.id}>
            {canOpenWashStaff(session, branch) ? 'Мои заказы' : session.role === 'photo_staff' ? 'Мои наряды'
              : session.access.canWrite
                ? (branch.enterprise === 'wash' ? 'Открыть автомойку' : branch.enterprise === 'detailing' ? 'Открыть детейлинг' : 'Открыть сервис') : 'Открыть журнал'}
          </a>}
        </span>
      </div>) : <p className="tc-muted">Доступных филиалов пока нет.</p>}
    </section>
  )
}

function SupportDiagnostics({ base, refreshKey }) {
  const [cases, setCases] = useState(null)
  const [version, setVersion] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    request(base + '/support', { signal: controller.signal }).then((result) => {
      setCases(result.cases)
      setError('')
    }).catch((reason) => { if (reason.name !== 'AbortError') setError(reason.message) })
    return () => controller.abort()
  }, [base, version, refreshKey])
  const reload = () => setVersion((value) => value + 1)
  return <section className="tc-panel"><h2>Обращения компании и диагностика</h2>
      {error && <p className="tc-error" role="alert">{error}</p>}
      {!cases && !error && <p role="status">Загружаем обращения…</p>}
      {cases?.length === 0 && <p className="tc-muted">Обращений пока нет.</p>}
      {cases?.map((item) => <details className="tc-case" key={item.id}>
        <summary><strong>{item.topic}</strong> · {caseStates[item.status]} · {dateLabel(item.createdAt)}</summary>
        <p>{item.message}</p>
        {item.note && <p className="tc-callout">{item.note}</p>}
        {['open', 'in_progress'].includes(item.status) && <SubmitForm
          label={item.grantActive ? 'Отозвать разрешение' : 'Разрешить диагностику'}
          onSubmit={async (body) => {
            await request(base + '/support/' + item.id + '/grant', item.grantActive
              ? { method: 'DELETE' }
              : { method: 'POST', body: { minutes: Number(body.minutes) } })
            reload()
          }}>
          {item.grantActive ? <p>Разрешение действует до {dateLabel(item.grantUntil, true)}.</p>
            : <TenantSelect label="Доступ к статусу подписки и числу филиалов" name="minutes" defaultValue="30">
              <option value="15">15 минут</option><option value="30">30 минут</option>
              <option value="60">1 час</option><option value="120">2 часа</option>
            </TenantSelect>}
        </SubmitForm>}
      </details>)}
    </section>
}

function Support({ base, owner, userId, refreshKey, onRead }) {
  return <>
    <section className="tc-panel support-chat-portal">
      <h2>Поддержка SOLVE</h2>
      <Suspense fallback={<CrmLoading label="Загрузка поддержки" />}>
        <SupportChatPanel endpoint={'/api' + base + '/support'} userId={userId} refreshKey={refreshKey} onRead={onRead} />
      </Suspense>
    </section>
    {owner && <SupportDiagnostics base={base} refreshKey={refreshKey} />}
  </>
}

function Portal({ session, logout }) {
  const isOwner = session.role === 'owner'
  const isManager = session.role === 'manager'
  const canSeeFinance = isOwner || isManager
  const canSeePersonalPayroll = isManager || ['administrator', 'receptionist'].includes(session.role)
  const canBill = isOwner || session.role === 'accountant'
  const showBranches = session.role !== 'accountant'
  const base = '/t/' + session.tenant.slug
  const [fragment, setFragment] = useState(() => window.location.hash)
  const [version, setVersion] = useState(0)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [financeFilters, setFinanceFilters] = useState(() => {
    const to = todayValue()
    return { from: to.slice(0, 7) + '-01', to, branchId: '' }
  })
  const inviteTrigger = useRef(null)
  const targetMatch = canBill && billingTargetRoute.exec(fragment)
  const billingTarget = targetMatch && { kind: targetMatch[1].toLowerCase(), id: targetMatch[2] }
  const [section, search] = fragment.split('?')
  const financeRoute = canSeeFinance ? financeTabs.find(([route]) => section === '#' + route)?.[0] : undefined
  const personalPayroll = canSeePersonalPayroll && section === '#my-payroll'
  const payoutHistory = financeRoute === 'finance/payouts'
  const journal = financeRoute !== 'finance' && !payoutHistory ? financeRoute?.split('/')[1] : undefined
  const watchPayroll = session.tenant.status === 'active' && session.access.canRead &&
    (financeRoute === 'finance' || journal === 'expenses' || payoutHistory || (isManager && section === '#team'))
  const initialEmployee = payoutHistory ? new URLSearchParams(search).get('employee') ?? '' : ''
  const teamMemberId = memberIdFromHash(section)
  const teamMembers = section === teamMembersHash || teamMemberId !== null
  let view = showBranches ? 'branches' : 'billing'
  if (fragment === '#support') view = 'support'
  if (canBill && (fragment === '#billing' || fragment.startsWith('#billing/'))) view = 'billing'
  if (financeRoute) view = 'finance'
  if (personalPayroll) view = 'my-payroll'
  if ((isOwner || isManager) && (section === '#team' || (isOwner && teamMembers))) view = 'team'
  const [supportRevision, setSupportRevision] = useState('')
  const [seenSupport, setSeenSupport] = useState(null)
  const [payoutRevision, setPayoutRevision] = useState('')
  useEffect(() => {
    const sync = () => setFragment(window.location.hash)
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])
  useEffect(() => {
    if (!watchPayroll || typeof EventSource !== 'function') return undefined
    const stream = new EventSource(`/api${base}/finance/payroll/stream`)
    const update = (event) => {
      try {
        const { revision } = JSON.parse(event.data)
        if (typeof revision === 'string' && /^[\w-]{43}$/.test(revision)) setPayoutRevision(revision)
      } catch { /* Requests continue polling when a stream response cannot be read. */ }
    }
    stream.addEventListener('payroll', update)
    return () => { stream.removeEventListener('payroll', update); stream.close() }
  }, [base, watchPayroll])
  function navigate(next) {
    setInviteOpen(false)
    const hash = '#' + next
    setFragment(hash)
    window.history.replaceState(null, '', session.tenant.path + hash)
    if (next === 'billing') setVersion((value) => value + 1)
  }
  function openPayouts(employee) {
    navigate(employee ? 'finance/payouts?' + new URLSearchParams({ employee }) : 'finance/payouts')
  }
  function closeInvite() {
    setInviteOpen(false)
    inviteTrigger.current?.focus()
  }
  return <PortalFrame actions={<><span className="tc-user">{session.user?.name}</span>
        <TenantCommunications tenantSlug={session.tenant.slug} companyPath={session.tenant.path}
          userId={session.user.id} endpoint={'/api' + base + '/notifications'}
          onSupportRevision={setSupportRevision} seenCase={seenSupport} showInbox={false} />
        {session.choices?.length > 1 && <a className="tc-button" href="/login">Сменить компанию</a>}
        <button className="tc-button" type="button" onClick={logout}>Выйти</button>
    </>}>
    <main className="tc-portal-main">
      <div className="tc-company-top"><div><p className="tc-muted">Рабочее пространство</p><h1>{session.tenant.name}</h1></div>
        <span className="tc-status">{session.tenant.status === 'suspended' ? 'Доступ приостановлен' : accessLabel[session.access.status]}</span>
      </div>
      <nav className="tc-tabs" aria-label="Разделы компании">
        {showBranches && <button type="button" aria-current={view === 'branches' ? 'page' : undefined} onClick={() => navigate('branches')}>Филиалы</button>}
        {canSeeFinance && <button type="button" aria-current={view === 'finance' ? 'page' : undefined} onClick={() => navigate('finance')}>Финансы</button>}
        {canBill && <button type="button" aria-current={view === 'billing' ? 'page' : undefined} onClick={() => navigate('billing')}>Подписка и оплата</button>}
        {(isOwner || isManager) && <button type="button" aria-current={view === 'team' ? 'page' : undefined} onClick={() => navigate('team')}>Команда</button>}
        {canSeePersonalPayroll && <button type="button" aria-current={view === 'my-payroll' ? 'page' : undefined} onClick={() => navigate('my-payroll')}>Моя зарплата</button>}
        <button type="button" aria-current={view === 'support' ? 'page' : undefined} onClick={() => navigate('support')}>Поддержка</button>
      </nav>
      {view === 'branches' && <BranchList session={session} base={base} />}
      {view === 'finance' && <>
        <nav className="tc-subnav" aria-label="Разделы финансов">
          {financeTabs.map(([route, label]) => <button key={route} type="button"
            aria-current={financeRoute === route ? 'page' : undefined}
            onClick={() => { if (financeRoute !== route) navigate(route) }}>{label}</button>)}
        </nav>
        <Suspense fallback={<CrmLoading label="Загрузка финансов" />}>
          {financeRoute === 'finance' && <OwnerFinance key={`${base}:${session.user.id}`} base={base} branches={session.branches}
            filters={financeFilters} onFiltersChange={setFinanceFilters} showPayroll={isOwner} payoutRevision={payoutRevision} />}
          {journal && <OwnerFinanceJournal key={`${base}:${journal}`} kind={journal} base={base} branches={session.branches} filters={financeFilters}
            onFiltersChange={setFinanceFilters} payoutRevision={journal === 'expenses' ? payoutRevision : undefined} teamPayrollOnly={isManager} />}
          {payoutHistory && <OwnerPayoutHistory key={`${base}:${initialEmployee}`} base={base} initialEmployee={initialEmployee}
            payoutRevision={payoutRevision} />}
        </Suspense>
      </>}
      {view === 'my-payroll' && <Suspense fallback={<CrmLoading label="Загрузка зарплаты" />}>
        <OwnerPayoutHistory key={session.user.id} base={base} personal />
      </Suspense>}
      {view === 'team' && isManager && <ManagedTeam key={`${session.user.id}:${session.teamRevision}`} base={base} branches={session.branches}
        teamRevision={session.teamRevision} payoutRevision={payoutRevision} onOpenPayouts={openPayouts} />}
      {view === 'billing' && canBill && <Billing base={base} signalKey={version} billingRevision={session.billingRevision} target={billingTarget} />}
      {view === 'team' && isOwner && <>
        <nav className="tc-subnav" aria-label="Разделы команды">
          <button type="button" aria-current={!teamMembers ? 'page' : undefined}
            onClick={() => navigate('team')}>Зарплата</button>
          <button type="button" aria-current={teamMembers ? 'page' : undefined}
            onClick={() => navigate('team/members')}>Участники</button>
          <button ref={inviteTrigger} type="button" className="tc-button primary tc-subnav-action"
            onClick={() => setInviteOpen(true)}>Пригласить сотрудника</button>
        </nav>
        <Team key={base} base={base} branches={session.branches} teamRevision={session.teamRevision} userId={session.user.id}
          showPayroll={!teamMembers} memberId={teamMemberId} onOpenPayouts={openPayouts}
          inviteOpen={inviteOpen} onCloseInvite={closeInvite} />
      </>}
      {view === 'support' && <Support base={base} owner={isOwner} userId={session.user.id} refreshKey={supportRevision} onRead={setSeenSupport} />}
    </main>
  </PortalFrame>
}

function ReadOnlyBranch({ session, branch, logout }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const base = session.tenant.path + '/b/' + branch.id
  const enterprise = branch.enterprise === 'wash' ? 'wash' : 'service'
  useEffect(() => {
    const controller = new AbortController()
    request(base + '/state?enterprise=' + enterprise, { signal: controller.signal })
      .then((next) => { setData(next); setError('') })
      .catch((reason) => { if (reason.name !== 'AbortError') setError(reason.message) })
    return () => controller.abort()
  }, [base, enterprise, reload])
  const orders = data?.orders
  return <PortalFrame actions={<>
    {session.role !== 'receptionist' && (enterprise === 'wash' ? <TenantCommunications tenantSlug={session.tenant.slug} companyPath={session.tenant.path}
      userId={session.user.id} endpoint={'/api' + session.tenant.path + '/notifications'} />
      : <div className="tenant-communications"><ServiceNotifications companyPath={session.tenant.path} endpoint={'/api' + base + '/notifications'} /></div>)}
    {session.role !== 'receptionist' && <a className="tc-button" href={base + workplacesView}>{enterprise === 'wash' ? 'Боксы' : 'Посты'}</a>}
    <a className="tc-button" href={session.tenant.path}>К филиалам</a><button className="tc-button" type="button" onClick={logout}>Выйти</button>
  </>}><main className="tc-portal-main">
    <div className="tc-company-top"><div><p className="tc-muted">{session.tenant.name}</p><h1>{branch.name}</h1></div><span className="tc-status">Только чтение</span></div>
    <div className="tc-callout">Чтобы вернуться к работе с заказами, продлите подписку.
      {session.role === 'owner' && <a className="tc-button primary" href={session.tenant.path + '#billing'}>Счета и оплата</a>}</div>
    <section className="tc-panel"><div className="tc-panel-header"><h2>Журнал заказов</h2></div>
      {error && <p className="tc-error" role="alert">{error}</p>}
      {error && <button type="button" className="tc-button" onClick={() => {
        setError('')
        setReload((value) => value + 1)
      }}>Повторить</button>}
      {!orders && !error && <CrmLoading label="Загрузка заказов" />}
      {orders?.length ? <Table label="Журнал заказов" headers={['Заказ', 'Дата', 'Автомобиль', 'Клиент', 'Сумма']}>
        {orders.map((item) => <tr key={item.id}><th scope="row">{item.number}</th><td>{dateLabel(item.createdAt)}</td>
          <td>{item.vehicle}<small>{item.plate}</small></td><td>{item.clientName}</td><td>{moneyLabel(Math.round((item.total ?? 0) * 100))}</td></tr>)}
      </Table> : orders && <p className="tc-muted">Заказов пока нет.</p>}
      <p className="tc-muted">{orders ? countLabel(orders.length) + ' записей' : ''}</p>
    </section>
  </main></PortalFrame>
}

function Workspace({ session, branch, logout, error, dismissError, cachedSession, photoOrders, workplaces, connectionOffline }) {
  const branchPath = session.tenant.path + '/b/' + branch.id
  if (workplaces) return <PortalFrame actions={<a className="tc-button" href={branchPath + (photoOrders ? photoOrdersView : '')}>Назад</a>}>
    <main className="tc-portal-main">
      <div className="tc-company-top"><div><p className="tc-muted">{session.tenant.name}</p><h1>{branch.name}</h1></div></div>
      <section className="tc-panel">
        <Suspense fallback={<CrmLoading label="Загрузка рабочих мест" />}>
          <BranchWorkplaces key={branch.id} endpoint={'/api' + branchPath + '/workplaces'} compact />
        </Suspense>
      </section>
    </main>
  </PortalFrame>
  if (canOpenWashStaff(session, branch)) return <Suspense fallback={<CrmLoading mode="screen" label="Загрузка заказов" />}>
    <WashStaffWorkspace key={[session.user.id, branch.id, session.employeeLinks[branch.id]].join(':')}
      branch={branch} companyPath={session.tenant.path} onLogout={logout} />
  </Suspense>
  if (photoOrders) return <Suspense fallback={<CrmLoading mode="screen" label="Загрузка нарядов" />}>
    <PhotoAssignments key={branch.id} branch={branch} companyPath={session.tenant.path}
      user={session.user} onLogout={logout} readOnly={!session.access.canWrite}
      workplacesPath={branchPath + workplacesView} workspacePath={session.role === 'staff' ? branchPath : undefined} />
  </Suspense>
  if (!session.access.canWrite) return <ReadOnlyBranch session={session} branch={branch} logout={logout} />
  return <Suspense fallback={<CrmLoading mode="screen" label="Загрузка сервиса" />}>
    <App key={`${session.user.id}:${session.role}:${branch.id}`} sessionError={error} onDismissSessionError={dismissError}
      tenant={{ user: { ...session.user, position: tenantRoles[session.role] }, role: session.role, branch,
        companyName: session.tenant.name, companyPath: session.tenant.path, companyRevision: session.companyRevision,
        directoryEmployeeId: branch.enterprise === 'wash' ? undefined : session.employeeLinks?.[branch.id],
        photoOrdersPath: canOpenPhotoOrders(session, branch.id) ? session.tenant.path + '/b/' + branch.id + photoOrdersView : undefined,
        onLogout: logout, cachedSession, connectionOffline }} />
    {branch.enterprise !== 'wash' && <div className="tc-workspace-dock">
      <a href={session.tenant.path} title={session.tenant.name}><Icon name="building" size={17} /><span>{branch.name}</span></a>
      {session.role === 'owner' && <a href={session.tenant.path + '#billing'}>Подписка</a>}
      <button type="button" aria-label="Выйти из сервиса" onClick={logout}><Icon name="logout" size={17} /></button>
    </div>}
  </Suspense>
}

function CompanyEntry() {
  const [, slug, branchId] = branchRoute.exec(window.location.pathname) ?? []
  const [session, setSession] = useState(null)
  const [cachedSession, setCachedSession] = useState(false)
  const [failure, setFailure] = useState(null)
  const error = failure?.message || ''
  const dismissError = () => setFailure(null)
  const routeParams = new URLSearchParams()
  if (slug) routeParams.set('slug', slug)
  if (branchId) routeParams.set('branch', branchId)
  const query = routeParams.toString()
  const suffix = query ? '?' + query : ''
  const endpoint = '/tenant/session' + suffix
  const streamEndpoint = '/api/tenant/session/stream' + suffix
  const pending = useRef(null)
  const stream = useRef(null)
  const signedIn = session != null && session.status !== 'signed_out'
  const offlineKey = branchId ? ['tenant-access', slug, branchId] : null

  const applySession = useCallback((data) => {
    try {
      if (data.status === 'signed_out') localStorage.removeItem(offlineTenantAccount)
      else if (data.user?.id) localStorage.setItem(offlineTenantAccount, data.user.id)
    } catch { /* local storage can be disabled */ }
    if (branchId) {
      const key = ['tenant-access', slug, branchId]
      const branch = data.branches?.find((branch) => branch.id === branchId && branch.status === 'active')
      const offlineAllowed = data.status === 'active' && data.user?.id && data.tenant?.status === 'active' &&
        data.access?.canWrite && branch && !['photo_staff', 'accountant'].includes(data.role) &&
        (branch.enterprise !== 'wash' || ['owner', 'manager', 'administrator'].includes(data.role))
      const store = offlineAllowed ? putOfflineLocal(key, {
        status: data.status, user: data.user, role: data.role, tenant: data.tenant, access: data.access, branches: [branch],
        companyRevision: data.companyRevision,
      }) : deleteOfflineLocal(key)
      void store.catch(() => {})
    }
    if (data.status === 'redirect') {
      window.location.replace(data.path)
      return
    }
    setFailure(null)
    setCachedSession(false)
    setSession((previous) => JSON.stringify(previous) === JSON.stringify(data) ? previous : data)
  }, [branchId, slug, setFailure, setCachedSession, setSession])

  const refresh = useCallback(async () => {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    let timedOut = false
    const timeout = branchId && window.setTimeout(() => { timedOut = true; controller.abort() }, 6500)
    try {
      const data = await request(endpoint, { signal: controller.signal })
      if (!controller.signal.aborted) applySession(data)
    } catch (reason) {
      if (pending.current !== controller || controller.signal.aborted && !timedOut) return
      const connection = timedOut || unavailable(reason)
      const local = branchId && connection
        ? await getOfflineLocal(['tenant-access', slug, branchId]).catch(() => null) : null
      if (pending.current !== controller) return
      let sameAccount = false
      try { sameAccount = local?.user?.id === localStorage.getItem(offlineTenantAccount) } catch { /* no offline sign-in */ }
      if (local && sameAccount) {
        setCachedSession(true)
        setSession((previous) => previous?.status === 'active' ? previous : local)
        setFailure(null)
      } else if (reason.name !== 'AbortError' || timedOut) {
        setFailure({ message: timedOut ? 'Сервер SOLVE не ответил.' : reason.message, connection })
      }
    } finally {
      clearTimeout(timeout)
      if (pending.current === controller) pending.current = null
    }
  }, [endpoint, applySession, branchId, slug, setCachedSession, setSession, setFailure])

  useEffect(() => {
    const check = () => { if (document.visibilityState === 'visible' && stream.current?.readyState !== 1 && !pending.current) refresh() }
    const first = window.setTimeout(refresh, 0)
    const interval = window.setInterval(check, 20_000)
    window.addEventListener('focus', check)
    window.addEventListener('online', check)
    return () => {
      pending.current?.abort()
      window.clearTimeout(first)
      window.clearInterval(interval)
      window.removeEventListener('focus', check)
      window.removeEventListener('online', check)
    }
  }, [refresh])

  useEffect(() => {
    if (!signedIn || typeof EventSource !== 'function') return undefined
    const source = new EventSource(streamEndpoint)
    stream.current = source
    source.addEventListener('session', (event) => {
      let data
      try { data = JSON.parse(event.data) } catch { return }
      if (!data?.status) return
      if (data.status === 'signed_out') {
        refresh()
        return
      }
      pending.current?.abort()
      applySession(data)
    })
    source.addEventListener('error', () => { if (document.visibilityState === 'visible' && !pending.current) refresh() })
    return () => { source.close(); stream.current = null }
  }, [applySession, refresh, signedIn, streamEndpoint])
  async function logout() {
    try {
      await request('/tenant/logout', { method: 'POST', body: {} })
      clearOfflineTenantAccount()
      if (offlineKey) await deleteOfflineLocal(offlineKey).catch(() => {})
      window.location.assign('/login')
    } catch (reason) { setFailure({ message: reason.message }) }
  }
  if (error && !session) return (
    <Gateway title="Доступ к сервису">
      <p className="tc-error" role="alert">{error}</p>
      <button className="tc-button" type="button" onClick={() => { dismissError(); refresh() }}>Повторить</button>
    </Gateway>
  )
  if (!session || session.status === 'redirect') return branchId
    ? <CrmLoading mode="screen" label="Проверяем доступ к рабочему пространству" />
    : <Gateway title="Проверяем доступ"><p role="status">Загружаем рабочее пространство…</p></Gateway>
  if (session.status === 'signed_out') return <Login refresh={refresh} />
  if (session.status === 'choose' || session.status === 'no_access') return <Gateway title={session.status === 'choose' ? 'Выберите компанию' : 'Нет доступа'}
    subtitle={session.status === 'no_access' ? 'Попросите владельца компании отправить вам приглашение.' : undefined}>
    <div className="tc-choice-list">{session.choices?.map((company) => <a key={company.id} href={company.path}>
      <Icon name="building" size={19} /><span><strong>{company.name}</strong><small>{tenantRoles[company.role]}</small></span></a>)}</div>
    <button className="tc-button" type="button" onClick={logout}>Выйти</button>
  </Gateway>
  if (branchId && session.tenant.status === 'active' && session.access.canRead && session.role !== 'accountant') {
    const branch = availableBranches(session).find(({ id, status }) => id === branchId && status === 'active')
    const view = new URLSearchParams(window.location.search).get('view')
    const photoOrders = session.role === 'photo_staff' || (
      canOpenPhotoOrders(session, branchId) && view === 'photos'
    )
    if (branch) {
      const connectionOffline = Boolean((cachedSession || failure?.connection) && branch.enterprise === 'wash' &&
        session.access.canWrite && !photoOrders)
      return <>
        <Workspace session={session} branch={branch} logout={logout} error={connectionOffline ? '' : error} dismissError={dismissError}
          cachedSession={cachedSession} photoOrders={photoOrders} workplaces={view === 'workplaces' && session.role !== 'receptionist'} connectionOffline={connectionOffline} />
        {(!session.access.canWrite || photoOrders) && !canOpenWashStaff(session, branch) &&
          <CrmErrorNotice message={error} onDismiss={dismissError} />}
      </>
    }
  }
  return <>
    <Portal key={`${session.tenant.id}:${session.user.id}:${session.role}`} session={session} logout={logout} />
    <CrmErrorNotice message={error} onDismiss={dismissError} />
  </>
}

export default function TenantPortal() {
  const pathname = window.location.pathname.replace(/\/$/, '')
  if (pathname === '/invite') return <Invitation />
  if (pathname === '/reset' || (pathname === '/login' && ['#reset', '#reset-platform'].includes(window.location.hash))) {
    return <PasswordReset />
  }
  return <CompanyEntry />
}
