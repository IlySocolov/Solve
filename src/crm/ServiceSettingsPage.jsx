import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import DateField from '../components/DateField.jsx'
import Hero from '../components/Hero.jsx'
import Icon from '../components/Icon.jsx'
import CrmSelect from '../components/CrmSelect.jsx'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import ConfirmActionProvider from '../components/ConfirmActionProvider.jsx'
import { useConfirmAction } from '../components/confirmAction.js'
import BranchMotivationViews from './BranchMotivationViews.jsx'
import BranchWorkplaces from './BranchWorkplaces.jsx'
import EmployeeGroups, { MotivationRulesSummary } from './EmployeeGroups.jsx'
import EmployeePayouts, { StaffAccrualForm } from './EmployeePayouts.jsx'
import PayrollSettlement from './PayrollSettlement.jsx'
import RecordRow from './RecordRow.jsx'
import PhoneInput from './PhoneInput.jsx'
import { ServiceEmployeeAccess, ServiceEmployeeAppLink } from './ServiceEmployeeApp.jsx'
import ServiceTelephonySettings from './ServiceTelephonySettings.jsx'
import { StaffAccess, StaffAppShare } from './StaffAppControls.jsx'
import { BillingStatus, SubscriptionSettings } from './BillingAdminPage.jsx'
import { api, crmApiPath } from './data.js'
import { dateDisplay, dateKey, staffGroupSections } from './employeeStaff.js'
import { inspectionDeviceSetting, serviceIntegrationSettings } from './serviceNavigation.js'
import DetailingInspectionDeviceSettings from './DetailingInspectionDeviceSettings.jsx'
import ServiceDefaultWorksSettings from './ServiceDefaultWorksSettings.jsx'
import ServiceDocumentFooterSettings from './ServiceDocumentFooterSettings.jsx'
import ServiceInspectionChecklistSettings from './ServiceInspectionChecklistSettings.jsx'
import useSubscription from './useSubscription.js'
import { employeePositionChoices, isSeniorPayrollPosition } from '../../shared/employee-positions.mjs'
import { confirmedMotivationRules } from '../../shared/staff-motivation-confirmation.mjs'
import { defaultServiceHours } from '../../shared/service-booking.mjs'
import { documentProfileGaps, primaryServiceCompanyId } from '../../shared/service-document-profile.mjs'
import './service-settings.css'

const MAX_DOCUMENT_SIZE = 10 * 1024 * 1024
const DOCUMENT_TYPES = '.pdf,.jpg,.jpeg,.png,.docx'
const ServiceMessengerSettings = lazy(() => import('./ServiceMessengerSettings.jsx'))

const settings = [
  { page: 'settings-organization', title: 'Предприятие', icon: 'building' },
  { page: 'catalog', title: 'Каталог', icon: 'folder' },
  { page: 'settings-bays', title: 'Посты', icon: 'serviceBay' },
  { page: 'settings-warehouses', title: 'Склады', icon: 'warehouse' },
  { page: 'settings-employees', title: 'Сотрудники', icon: 'users', collection: 'employees' },
]
const billingSettings = [
  { page: 'settings-billing', title: 'Оплата сервиса', icon: 'chart' },
  { page: 'billing-admin', title: 'Управление оплатой сервиса', icon: 'lock' },
]
const localIntegrationSettings = serviceIntegrationSettings.map(([page, title, icon]) => ({ page, title, icon }))
const pluginRegistrySetting = { page: 'settings-plugins', title: 'Плагины', icon: 'plug' }

const fileTimestamp = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'short' })
const numberFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })
const weekdayLabels = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']

function describeFile({ size, createdAt }) {
  const magnitude = size >= 1024 * 1024 ? `${numberFormat.format(size / (1024 * 1024))} МБ` : `${numberFormat.format(Math.max(0.1, size / 1024))} КБ`
  return createdAt ? `${magnitude} · ${fileTimestamp.format(new Date(createdAt))}` : magnitude
}

function readDocument(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1])
    reader.onerror = () => reject(new Error('Не удалось прочитать выбранный файл.'))
    reader.readAsDataURL(file)
  })
}

function EmployeeDocuments({ employeeId }) {
  const [documents, setDocuments] = useState(null)
  const [error, setError] = useState('')
  const [loadFailed, setLoadFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(null)
  const [revision, setRevision] = useState(0)
  const endpoint = `/employees/${encodeURIComponent(employeeId)}/documents`

  useEffect(() => {
    const controller = new AbortController()
    api(endpoint, { signal: controller.signal })
      .then(setDocuments)
      .catch((reason) => {
        if (reason.name === 'AbortError') return
        setLoadFailed(true)
        setError(reason.message)
      })
    return () => controller.abort()
  }, [endpoint, revision])

  async function upload(event) {
    const input = event.currentTarget
    const [file] = input.files
    input.value = ''
    if (!file) return
    if (!/\.(pdf|jpe?g|png|docx)$/i.test(file.name)) {
      setError('Выберите файл PDF, JPEG, PNG или DOCX.')
      return
    }
    if (!file.size || file.size > MAX_DOCUMENT_SIZE) {
      setError('Файл должен быть непустым и не больше 10 МБ.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const base64 = await readDocument(file)
      const document = await api(endpoint, { method: 'POST', body: { name: file.name, mime: file.type, base64 } })
      setDocuments((previous) => [document, ...previous])
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  async function remove(id) {
    setBusy(true)
    setError('')
    try {
      await api(`${endpoint}/${encodeURIComponent(id)}`, { method: 'DELETE' })
      setDocuments((previous) => previous.filter((item) => item.id !== id))
      setConfirmRemove(null)
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="crm-employee-documents crm-loading-region" aria-label="Документы сотрудника">
      <div className="crm-panel-heading">
        <h3>Документы</h3>
        <label className="btn ghost crm-employee-upload" aria-disabled={busy || documents === null}>
          <Icon name="plus" size={17} />Прикрепить файл
          <input aria-label="Прикрепить файл" type="file" accept={DOCUMENT_TYPES} onChange={upload} disabled={busy || documents === null} />
        </label>
      </div>
      <p className="crm-employee-documents-help">PDF, JPEG, PNG или DOCX · до 10 МБ на файл</p>
      {documents === null && !loadFailed && <CrmLoading label="Загрузка документов сотрудника" />}
      {documents?.length === 0 && <p className="crm-empty">Документов пока нет.</p>}
      {documents?.length > 0 && <ul className="crm-employee-document-list">
        {documents.map((item) => (
          <li key={item.id} className="crm-money-row">
            <span><strong>{item.name}</strong><small>{describeFile(item)}</small></span>
            <div className="crm-catalog-actions">
              <a className="btn ghost" href={crmApiPath(`${endpoint}/${encodeURIComponent(item.id)}`)} download={item.name}>
                <Icon name="download" size={16} />Скачать
              </a>
              {confirmRemove === item.id ? <>
                <button type="button" className="btn ghost crm-employee-remove" onClick={() => remove(item.id)} disabled={busy}>Удалить файл</button>
                <button type="button" className="btn ghost" onClick={() => setConfirmRemove(null)} disabled={busy}>Отмена</button>
              </> : <button type="button" className="btn ghost" onClick={() => setConfirmRemove(item.id)} disabled={busy}>Удалить</button>}
            </div>
          </li>
        ))}
      </ul>}
      <CrmErrorNotice message={error} onDismiss={() => setError('')} />
      {documents === null && loadFailed && <button type="button" className="btn ghost" onClick={() => {
        setError('')
        setLoadFailed(false)
        setRevision((current) => current + 1)
      }}>Повторить</button>}
      {busy && <CrmLoading mode="overlay" label="Обработка документа сотрудника" />}
    </section>
  )
}

function DirectoryEditor({ collection, initial, onSave, onClose, groups = [], phoneInput, canManageSeniorPayroll }) {
  const employee = collection === 'employees'
  const payrollRestricted = employee && initial?.payrollRestricted
  const positions = employeePositionChoices(initial?.position).filter((value) =>
    value === initial?.position || canManageSeniorPayroll !== false || !isSeniorPayrollPosition(value))
  const [name, setName] = useState(initial?.name ?? '')
  const [position, setPosition] = useState(initial?.position ?? '')
  const [phone, setPhone] = useState(initial?.phone ?? '')
  const [workdays, setWorkdays] = useState(initial?.workdays ?? [])
  const [departmentId, setDepartmentId] = useState(initial?.departmentId ?? '')
  const [brigadeId, setBrigadeId] = useState(initial?.brigadeId ?? '')
  const [motivationId, setMotivationId] = useState(initial?.motivationId ?? '')
  const motivation = groups.find(({ id, kind }) => id === motivationId && kind === 'motivation')
  const [dismissedAt, setDismissedAt] = useState(initial?.dismissedAt ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const today = dateKey.format(new Date())

  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const fields = { name: name.trim() }
      if (employee) {
        fields.phone = phone.trim()
        fields.departmentId = departmentId || null
        fields.brigadeId = brigadeId || null
        if (!initial?.workspaceManaged) fields.workdays = workdays
        if (!payrollRestricted) {
          fields.position = position.trim()
          fields.motivationId = motivationId || null
          fields.dismissedAt = dismissedAt || null
        }
      }
      const saved = await onSave(collection, fields, initial?.id)
      setName(saved.name)
      if (employee) {
        setPosition(saved.position ?? '')
        setPhone(saved.phone || '')
        setWorkdays(saved.workdays ?? [])
      }
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="crm-record-form crm-service-directory-editor crm-loading-region" onSubmit={submit}>
      <label>{employee ? 'ФИО сотрудника' : 'Название поста'}
        <input required maxLength={140} value={name} onChange={(event) => setName(event.target.value)} disabled={busy} />
      </label>
      {employee && <label>Должность
        <span className="crm-select">
          <CrmSelect value={payrollRestricted ? initial.position ?? '' : position} onChange={(event) => setPosition(event.target.value)} disabled={busy || payrollRestricted}>
            <option value="">Не указана</option>
            {positions.map((role) => <option key={role} value={role}>{role}</option>)}
          </CrmSelect>
          <Icon name="chevDown" size={15} />
        </span>
      </label>}
      {employee && <label>Телефон
        <PhoneInput ref={phoneInput} maxLength={48} value={phone} onChange={(event) => setPhone(event.target.value)} disabled={busy} />
      </label>}
      {employee && <label>Статус
        <CrmSelect value={(payrollRestricted ? initial.dismissedAt : dismissedAt) ? 'dismissed' : 'active'} disabled={busy || payrollRestricted}
          onChange={(event) => setDismissedAt(event.target.value === 'dismissed' ? today : '')}>
          <option value="active">Работает</option><option value="dismissed">Уволен</option>
        </CrmSelect>
      </label>}
      {employee && !payrollRestricted && dismissedAt && <div className="crm-staff-date-control">
        <span>Дата увольнения</span>
        <DateField type="date" aria-label="Дата увольнения" value={dismissedAt} onChange={setDismissedAt} max={today} required disabled={busy} />
      </div>}
      {employee && [
        ['Подразделение', 'department', departmentId, setDepartmentId],
        ['Бригада', 'brigade', brigadeId, setBrigadeId],
      ].map(([label, kind, id, change]) => <label key={kind}>{label}
        <CrmSelect value={id} onChange={(event) => change(event.target.value)} disabled={busy}>
          <option value="">Не назначено</option>
          {groups.filter((group) => group.kind === kind).map((group) =>
            <option key={group.id} value={group.id}>{group.name}</option>)}
        </CrmSelect>
      </label>)}
      {employee && !payrollRestricted && <label className="crm-staff-motivation-option">Мотивация
        <CrmSelect value={motivationId} onChange={(event) => setMotivationId(event.target.value)} disabled={busy}>
          <option value="">Не назначена</option>
          {groups.filter(({ kind }) => kind === 'motivation').map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </CrmSelect>
        <MotivationRulesSummary rules={motivation?.rules} />
      </label>}
      {payrollRestricted && <p className="crm-staff-form-help">{initial.workspaceManaged
        ? 'График и оплату управляющего ведут в рабочем пространстве, в «Команде».'
        : 'Оплату меняет владелец компании.'}</p>}
      {employee && <fieldset className="crm-employee-workdays" disabled={initial?.workspaceManaged}>
        <legend>Рабочие дни недели</legend>
        <div>
          {weekdayLabels.map((label, index) => {
            const day = index + 1
            return <label key={day}>
              <input type="checkbox" checked={workdays.includes(day)} disabled={busy}
                onChange={(event) => setWorkdays(event.target.checked ? [...workdays, day] : workdays.filter((value) => value !== day))} />
              <span>{label}</span>
            </label>
          })}
        </div>
        <p>Для повторяющихся смен используются часы работы предприятия.</p>
      </fieldset>}
      <div className="crm-form-actions">
        <button type="submit" className="btn solid" disabled={busy}>Сохранить</button>
        <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Отмена</button>
      </div>
      <CrmErrorNotice message={error} onDismiss={() => setError('')} />
      {busy && <CrmLoading mode="overlay" label={employee ? 'Сохранение сотрудника' : 'Сохранение поста'} />}
    </form>
  )
}

function employeeDirectoryPriority(employee, currentEmployee) {
  if (employee.dismissed) return 4
  if (employee.id === currentEmployee?.id) {
    if (currentEmployee.role === 'manager') return 0
    if (currentEmployee.role === 'administrator') return 2
  }
  const position = employee.position?.normalize('NFKC').trim().toLowerCase().replace(/[\s\-‐‑–—]+/g, ' ')
  if (position === 'управляющий' || position === 'управляющий администратор') return 1
  if (position === 'администратор') return 3
  return 4
}

function EmployeeDirectory({ records, groups, initialId, currentEmployee, onSave, onSaveAccrual, onSettlePayroll, payrollBalances, onShifts, detailing, staffAppBranchId, onStaffAccessSaved, canManageSeniorPayroll }) {
  const [selectedId, setSelectedId] = useState(initialId ?? null)
  const [version, setVersion] = useState(0)
  const [status, setStatus] = useState(() => records.find(({ id }) => id === initialId)?.dismissed ? 'dismissed' : 'active')
  const [query, setQuery] = useState('')
  const [department, setDepartment] = useState('')
  const [brigade, setBrigade] = useState('')
  const [accrualEmployeeId, setAccrualEmployeeId] = useState(null)
  const phoneInput = useRef(null)
  const departments = groups.filter(({ kind }) => kind === 'department')
  const brigades = groups.filter(({ kind }) => kind === 'brigade')
  const groupName = new Map(groups.map(({ id, name }) => [id, name]))
  const needle = query.trim().toLocaleLowerCase('ru')
  const visible = records.filter((item) =>
    (status === 'all' || Boolean(item.dismissed) === (status === 'dismissed')) &&
    (!department || item.departmentId === department) && (!brigade || item.brigadeId === brigade) &&
    (!needle || [item.name, item.position, item.phone].some((field) => field?.toLocaleLowerCase('ru').includes(needle))))
    .sort((first, second) => employeeDirectoryPriority(first, currentEmployee) - employeeDirectoryPriority(second, currentEmployee))
  const initial = selectedId === '' ? undefined : visible.find(({ id }) => id === selectedId) ?? visible[0]
  const payrollBalance = payrollBalances?.find(({ employeeId }) => employeeId === initial?.id)
  const canConfirmAccrual = onSaveAccrual && initial && !initial.payrollRestricted && confirmedMotivationRules(initial, groups).length > 0
  const EmployeeAppLink = detailing ? StaffAppShare : ServiceEmployeeAppLink
  const accessKey = JSON.stringify([staffAppBranchId, initial?.id, initial?.phone, initial?.dismissed, initial?.dismissedAt])

  async function save(kind, fields, id) {
    const record = await onSave(kind, fields, id)
    if (status !== 'all') setStatus(record.dismissed ? 'dismissed' : 'active')
    if (query && ![record.name, record.position, record.phone].some((field) => field?.toLocaleLowerCase('ru').includes(needle))) setQuery('')
    if (department && record.departmentId !== department) setDepartment('')
    if (brigade && record.brigadeId !== brigade) setBrigade('')
    setSelectedId(record.id)
    return record
  }

  return <>
    <Hero title="Карточки сотрудников" actions={<>
      <button type="button" className="btn ghost" onClick={onShifts}><Icon name="calendar" size={17} />График смен</button>
      {staffAppBranchId && <EmployeeAppLink key={staffAppBranchId} branchId={staffAppBranchId} />}
    </>} />
    <div className="crm-staff-split">
      <section className="crm-panel crm-staff-directory-list" aria-label="Список сотрудников">
        <div className="crm-panel-heading">
          <h2>Сотрудники</h2>
          <button type="button" className="btn solid" onClick={() => setSelectedId('')}>
            <Icon name="plus" size={17} /> Добавить
          </button>
        </div>
        <div className="crm-staff-filters">
          <input type="search" aria-label="Поиск сотрудника" placeholder="Имя, должность или телефон" value={query}
            onChange={(event) => setQuery(event.target.value)} />
          <CrmSelect value={status} aria-label="Статус сотрудников" onChange={(event) => setStatus(event.target.value)}>
            <option value="active">Работают</option><option value="dismissed">Уволенные</option><option value="all">Все сотрудники</option>
          </CrmSelect>
          {[
            ['Подразделение', departments, department, setDepartment],
            ['Бригада', brigades, brigade, setBrigade],
          ].map(([label, entries, value, change]) => entries.length > 0 && <CrmSelect key={label} aria-label={label} value={value}
            onChange={(event) => change(event.target.value)}>
            <option value="">{label === 'Бригада' ? 'Все бригады' : 'Все подразделения'}</option>
            {entries.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </CrmSelect>)}
        </div>
        <ul className="crm-staff-list">
          {visible.map((item) => <li key={item.id}>
            <button type="button" className="crm-staff-list-choice" aria-pressed={item.id === initial?.id} onClick={() => setSelectedId(item.id)}>
              <strong>{item.name}</strong>
              <small>{[item.position, groupName.get(item.departmentId), groupName.get(item.brigadeId), item.dismissed && 'Уволен'].filter(Boolean).join(' · ')}</small>
            </button>
          </li>)}
        </ul>
        {!visible.length && <p className="crm-empty">{records.length ? 'Сотрудников с такими условиями нет.' : 'Сотрудников пока нет.'}</p>}
      </section>
      <section className="crm-panel crm-staff-directory-detail">
        <div className="crm-panel-heading">
          <h2>{initial?.name ?? (selectedId === '' ? 'Новый сотрудник' : 'Карточка сотрудника')}</h2>
          {initial?.dismissedAt && <span className="crm-staff-status">Уволен {dateDisplay.format(new Date(initial.dismissedAt + 'T12:00:00Z'))}</span>}
        </div>
        {initial || selectedId === '' ? <>
          <DirectoryEditor key={(initial?.id ?? 'new') + ':' + version} collection="employees" initial={initial}
            groups={groups} onSave={save} phoneInput={phoneInput} canManageSeniorPayroll={canManageSeniorPayroll}
            onClose={() => { setSelectedId(initial?.id ?? null); setVersion((value) => value + 1) }} />
          <PayrollSettlement employee={initial} balance={payrollBalance} onSettle={onSettlePayroll} />
          {canConfirmAccrual && (accrualEmployeeId === initial.id
            ? <StaffAccrualForm key={initial.id} employees={[initial]} groups={groups}
              initialEmployee={initial.id} today={dateKey.format(new Date())}
              onSave={onSaveAccrual} onClose={() => setAccrualEmployeeId(null)} />
            : <div className="crm-form-actions"><button type="button" className="btn ghost"
              onClick={() => setAccrualEmployeeId(initial.id)}><Icon name="plus" size={17} />Подтвердить начисление</button></div>)}
          {initial && staffAppBranchId && (detailing
            ? <StaffAccess key={accessKey} employee={initial} onSaved={onStaffAccessSaved} />
            : <ConfirmActionProvider key={accessKey}>
              <ServiceEmployeeAccess employee={initial} onEditPhone={() => phoneInput.current?.focus()} onSaved={onStaffAccessSaved} />
            </ConfirmActionProvider>)}
          {initial && <EmployeeDocuments key={initial.id} employeeId={initial.id} />}
        </> : <p className="crm-empty">Выберите сотрудника из списка или добавьте нового.</p>}
      </section>
    </div>
  </>
}

function ServicePosts({ posts, onBack, backLabel, endpoint, onSaved }) {
  return (
    <>
      <Hero title="Посты" actions={<button type="button" className="btn ghost" onClick={onBack}>{backLabel}</button>} />
      {endpoint ? <BranchWorkplaces endpoint={endpoint} onSaved={onSaved} showHeading={false} />
        : <section className="crm-panel crm-service-directory">
        {posts.map(({ id, name }) => (
          <div className="crm-money-row" key={id}><strong>{name}</strong></div>
        ))}
        {!posts.length && <p className="crm-empty">Постов пока нет.</p>}
      </section>}
    </>
  )
}

const enterpriseFields = [
  { name: 'name', title: 'Название', maxLength: 250, required: true },
  { name: 'legalForm', title: 'Организационно-правовая форма', maxLength: 80, placeholder: 'ИП, ООО' },
  { name: 'inn', title: 'ИНН', maxLength: 12, inputMode: 'numeric' },
  { name: 'kpp', title: 'КПП', maxLength: 9, inputMode: 'numeric', pattern: '[0-9]{9}' },
  { name: 'ogrn', title: 'ОГРН / ОГРНИП', maxLength: 15, inputMode: 'numeric' },
  { name: 'phone', title: 'Телефон', maxLength: 50, type: 'tel' },
  { name: 'address', title: 'Адрес', maxLength: 350 },
]

const bankFields = [
  { name: 'bankName', title: 'Банк', maxLength: 160 },
  { name: 'bankBik', title: 'БИК', maxLength: 9, inputMode: 'numeric', pattern: '[0-9]{9}' },
  { name: 'settlementAccount', title: 'Расчётный счёт', maxLength: 20, inputMode: 'numeric', pattern: '[0-9]{20}' },
  { name: 'correspondentAccount', title: 'Корреспондентский счёт', maxLength: 20, inputMode: 'numeric', pattern: '[0-9]{20}' },
]

function DocumentReadiness({ profile }) {
  const base = documentProfileGaps(profile)
  const bank = documentProfileGaps(profile, 'invoice').filter(({ key }) => bankFields.some(({ name }) => name === key))
  const baseReady = base.length === 0
  const invoiceReady = baseReady && bank.length === 0
  return <dl className="crm-enterprise-readiness" aria-label="Готовность сохранённых реквизитов">
    <div data-ready={baseReady}>
      <dt><Icon name={baseReady ? 'check' : 'file'} size={16} />Документы</dt>
      <dd>{baseReady ? 'Реквизиты готовы' : `Заполните ${base.map(({ label }) => `«${label}»`).join(', ')}.`}</dd>
    </div>
    <div data-ready={invoiceReady}>
      <dt><Icon name={invoiceReady ? 'check' : 'file'} size={16} />Счёт</dt>
      <dd>{invoiceReady ? 'Реквизиты готовы' : bank.length
        ? `Заполните ${bank.map(({ label }) => `«${label}»`).join(', ')}.`
        : 'Банковские данные готовы. Заполните реквизиты предприятия.'}</dd>
    </div>
  </dl>
}

function EnterpriseProfile({ primaryProfile, companies = [], onSave, onDelete, onBack, documentSetup, onReturnToOrder }) {
  const confirm = useConfirmAction()
  const [selectedId, setSelectedId] = useState(documentSetup?.issuerCompanyId ?? primaryServiceCompanyId)
  const [edits, setEdits] = useState({})
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const form = useRef(null)
  const focusedSetup = useRef(null)
  const primary = selectedId === primaryServiceCompanyId
  const creating = selectedId === null
  const initial = primary ? primaryProfile : companies.find(({ id }) => id === selectedId)
  const savedFields = primary ? { ...defaultServiceHours, ...initial } : initial ?? {}
  const fields = { ...savedFields, ...edits }
  const changes = Object.fromEntries(Object.entries(edits).filter(([key, value]) => value !== (savedFields[key] ?? '')))
  const changesPending = Object.keys(changes).length > 0
  const documentType = documentSetup?.documentType
  const settingUpDocument = documentSetup && (documentSetup.issuerCompanyId ?? primaryServiceCompanyId) === selectedId
  const setupKey = settingUpDocument ? `${documentSetup.orderId}:${documentType ?? ''}:${selectedId}` : null
  const missing = new Set(settingUpDocument || !creating ? documentProfileGaps(fields, documentType).map(({ key }) => key) : [])

  useEffect(() => {
    if (focusedSetup.current === setupKey) return
    focusedSetup.current = setupKey
    if (setupKey === null) return
    const [first] = documentProfileGaps(initial, documentType)
    if (first) form.current?.elements.namedItem(first.key)?.focus()
  }, [setupKey, initial, documentType])

  function change(field, value) {
    setEdits((current) => {
      const next = { ...current }
      if (value === (savedFields[field] ?? '')) delete next[field]
      else next[field] = value
      return next
    })
    setMessage(null)
  }

  function returnToOrder() {
    if (changesPending) {
      setMessage({ error: true, text: 'Сохраните изменения в реквизитах перед возвратом к наряду.' })
      return
    }
    onReturnToOrder()
  }

  function selectCompany(id) {
    setSelectedId(id)
    setEdits({})
    setMessage(null)
  }

  async function submit(event) {
    event.preventDefault()
    if (!changesPending) return
    if (primary && fields.opensAt === fields.closesAt) {
      setMessage({ error: true, text: 'Время открытия и закрытия должно различаться.' })
      return
    }
    setBusy(true)
    setMessage(null)
    try {
      const saved = await onSave(changes, selectedId)
      if (creating) setSelectedId(saved.id)
      setEdits({})
      setMessage({ text: 'Реквизиты сохранены.' })
    } catch (reason) {
      setMessage({ error: true, text: reason.message })
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (busy || primary || creating || changesPending || !initial || !onDelete || !await confirm({
      title: 'Удалить компанию?', message: initial.name, confirmLabel: 'Удалить', danger: true,
    })) return
    setBusy(true)
    setMessage(null)
    try {
      await onDelete(initial.id)
      selectCompany(primaryServiceCompanyId)
    } catch (reason) {
      setMessage({ error: true, text: reason.message })
    } finally {
      setBusy(false)
    }
  }

  function profileField({ name, title, ...input }) {
    const Control = input.type === 'tel' ? PhoneInput : 'input'
    return <label key={name}>{title}
      <Control {...input} name={name} value={fields[name] ?? ''} onChange={(event) => change(name, event.target.value)}
        aria-invalid={missing.has(name) || undefined} disabled={busy} />
    </label>
  }

  return (
    <>
      <Hero title="Предприятие" actions={onReturnToOrder ? (
        <button type="button" className="btn ghost" onClick={returnToOrder} disabled={busy}>
          <Icon name="chevLeft" size={17} />
          Вернуться к наряду{documentSetup?.orderNumber != null ? ` № ${documentSetup.orderNumber}` : ''}
        </button>
      ) : <button type="button" className="btn ghost" onClick={onBack}>К настройкам</button>} />
      <section className="crm-panel crm-enterprise-profile">
        <div className="crm-panel-heading">
          <h2>Компании</h2>
          <button type="button" className="btn ghost" onClick={() => selectCompany(null)} disabled={busy || creating || changesPending}>
            <Icon name="plus" size={17} />Добавить компанию
          </button>
        </div>
        <div className="crm-enterprise-companies" role="group" aria-label="Компании предприятия">
          <button type="button" className="btn ghost" aria-pressed={primary} onClick={() => selectCompany(primaryServiceCompanyId)}
            disabled={busy || changesPending}>{primaryProfile?.name || 'Основная компания'}</button>
          {companies.map((company) => <button key={company.id} type="button" className="btn ghost" aria-pressed={selectedId === company.id}
            onClick={() => selectCompany(company.id)} disabled={busy || changesPending}>{company.name}</button>)}
        </div>
        {!creating && <DocumentReadiness profile={initial} />}
        <form className="crm-record-form crm-enterprise-editor crm-loading-region" ref={form} onSubmit={submit}>
          <fieldset className="crm-enterprise-fields">
            <legend>{creating ? 'Новая компания' : 'Реквизиты предприятия'}</legend>
            {enterpriseFields.map(profileField)}
          </fieldset>
          <fieldset className="crm-enterprise-fields">
            <legend>Банковские реквизиты</legend>
            {bankFields.map(profileField)}
          </fieldset>
          {primary && <fieldset className="crm-enterprise-fields">
            <legend>Время работы</legend>
            <div className="crm-settings-time-field"><span>Открытие</span><DateField type="time" aria-label="Время открытия"
              required value={fields.opensAt} onChange={(value) => change('opensAt', value)} disabled={busy} /></div>
            <div className="crm-settings-time-field"><span>Закрытие</span><DateField type="time" aria-label="Время закрытия"
              required value={fields.closesAt} onChange={(value) => change('closesAt', value)} disabled={busy} /></div>
            <p>Время московское. Эти часы подставляются при создании смены.</p>
          </fieldset>}
          <div className="crm-form-actions">
            <button type="submit" className="btn solid" disabled={busy || !changesPending}>Сохранить реквизиты</button>
            {onDelete && initial && !primary && !documentSetup && !changesPending &&
              <button type="button" className="btn ghost crm-employee-remove" disabled={busy} onClick={remove}>
                <Icon name="trash" size={16} />Удалить компанию
              </button>}
            {(creating || changesPending) && <button type="button" className="btn ghost" disabled={busy}
              onClick={() => selectCompany(creating ? primaryServiceCompanyId : selectedId)}>Отмена</button>}
          </div>
          {message && (message.error
            ? <CrmErrorNotice message={message.text} onDismiss={() => setMessage(null)} />
            : <p className="crm-settings-status" role="status">{message.text}</p>)}
          {busy && <CrmLoading mode="overlay" label="Сохранение реквизитов предприятия" />}
        </form>
      </section>
    </>
  )
}

function WarehouseSettings({ inventory, onSave, onDelete, onBack }) {
  const confirm = useConfirmAction()
  const [editor, setEditor] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const warehouses = inventory?.warehouses ?? []

  function edit(record = null) {
    setEditor({ id: record?.id, name: record?.name ?? '' })
    setError('')
  }

  async function save(fields, id, closeEditor = false) {
    setBusy(true)
    setError('')
    try {
      await onSave(fields, id)
      if (closeEditor) setEditor(null)
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  async function remove(warehouse) {
    if (busy || !onDelete || !await confirm({
      title: 'Удалить склад?', message: warehouse.name, confirmLabel: 'Удалить', danger: true,
    })) return
    setBusy(true)
    setError('')
    try {
      await onDelete(warehouse.id)
      setEditor((current) => current?.id === warehouse.id ? null : current)
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  return <>
    <Hero title="Склады" actions={<button type="button" className="btn ghost" onClick={onBack}>
      <Icon name="chevLeft" size={17} />К настройкам
    </button>} />
    <section className="crm-panel crm-warehouse-settings crm-loading-region" aria-label="Управление складами">
      <div className="crm-panel-heading">
        <h2>Список складов</h2>
        <button type="button" className="btn solid" disabled={busy} onClick={() => edit()}>
          <Icon name="plus" size={17} />Добавить склад
        </button>
      </div>
      {editor && <form className="crm-record-form crm-warehouse-settings-form" onSubmit={(event) => {
        event.preventDefault()
        void save({ name: editor.name.trim() }, editor.id, true)
      }}>
        <label>Название склада
          <input required maxLength={160} value={editor.name} disabled={busy} onChange={(event) => {
            setEditor({ ...editor, name: event.target.value })
            setError('')
          }} />
        </label>
        <div className="crm-warehouse-settings-form-actions">
          <button type="submit" className="btn solid" disabled={busy || !editor.name.trim()}>Сохранить</button>
          <button type="button" className="btn ghost" disabled={busy} onClick={() => { setEditor(null); setError('') }}>Отмена</button>
        </div>
      </form>}
      <CrmErrorNotice message={error} onDismiss={() => setError('')} />
      <ul className="crm-warehouse-settings-list">
        {warehouses.map((warehouse) => (
          <RecordRow as="li" key={warehouse.id} className="crm-money-row" onActivate={!busy ? () => edit(warehouse) : undefined}>
            <strong>{warehouse.name}</strong>
            <div className="crm-catalog-actions">
              {warehouse.id === inventory.defaultWarehouseId
                ? <span className="crm-badge accent">По умолчанию</span>
                : <button type="button" className="btn ghost" disabled={busy} aria-label={`Выбрать «${warehouse.name}» по умолчанию`}
                  onClick={() => void save({ makeDefault: true }, warehouse.id)}>Выбрать по умолчанию</button>}
              <button type="button" className="btn ghost" disabled={busy} aria-label={`Переименовать «${warehouse.name}»`}
                onClick={() => edit(warehouse)}>Переименовать</button>
              {onDelete && warehouse.id !== inventory.defaultWarehouseId &&
                <button type="button" className="btn ghost crm-employee-remove" disabled={busy} aria-label={`Удалить склад «${warehouse.name}»`}
                  onClick={() => remove(warehouse)}><Icon name="trash" size={16} />Удалить</button>}
            </div>
          </RecordRow>
        ))}
      </ul>
      {busy && <CrmLoading mode="overlay" label="Сохранение настроек склада" />}
      {!warehouses.length && <p className="crm-empty">Складов пока нет.</p>}
    </section>
  </>
}

function SettingsLink({ title, icon, onClick, children }) {
  return <button type="button" className="crm-panel crm-settings-row crm-settings-link" onClick={onClick}>
    <span className="crm-service-settings-label">
      <span className="crm-service-settings-icon"><Icon name={icon} size={18} /></span>
      <span>{title}</span>
    </span>
    <span className="crm-settings-row-end">{children}<Icon name="chevRight" size={17} /></span>
  </button>
}

export default function ServiceSettingsPage({ page, state, onSave, onSaveStaff, onSaveAccrual, onSettlePayroll, onDeleteStaffGroup, onSaveProfile, onDeleteIssuerCompany, onSaveWarehouse, onDeleteWarehouse,
  onNavigate, onOpenOrder,
  canManageBilling = false, canManageMessengers = false, canInspectTelephony = false, onTelephonyConnectionChange, onMessengerConnectionChange, messengerConnections,
  browserCalling, appearanceControl, tenantWorkspace = false, searchTarget, documentSetup, onReturnToOrder,
  pluginSettings = [], canListSetting = () => true, detailing = false, staffAppBranchId, onStaffAccessSaved, onWorkplacesSaved, currentEmployee,
  staffMotivationEndpoint, onStaffMotivationChanged }) {
  const subscription = useSubscription(!tenantWorkspace && (page === 'settings' || page === 'settings-billing'))
  const back = () => onNavigate('settings')
  const integration = serviceIntegrationSettings.find(([destination]) =>
    destination === page && (destination !== 'settings-messengers' || canManageMessengers))
  if (integration) {
    return <>
      <Hero title={integration[1]} actions={<button type="button" className="btn ghost" onClick={back}>
        <Icon name="chevLeft" size={17} />К настройкам
      </button>} />
      {page === 'settings-telephony' && canInspectTelephony && <ServiceTelephonySettings
        onTelephonyConnectionChange={onTelephonyConnectionChange} browserCalling={browserCalling} />}
      {page === 'settings-messengers' && <Suspense fallback={<CrmLoading label="Загрузка мессенджеров" />}>
        <ServiceMessengerSettings connections={messengerConnections} onConnectionChange={onMessengerConnectionChange} />
      </Suspense>}
    </>
  }
  if (page === 'settings-organization') {
    return <>
      <ConfirmActionProvider>
        <EnterpriseProfile primaryProfile={state.enterpriseProfile} companies={state.enterpriseCompanies} onSave={onSaveProfile}
          onDelete={onDeleteIssuerCompany} onBack={back} documentSetup={documentSetup} onReturnToOrder={onReturnToOrder} />
      </ConfirmActionProvider>
      {!detailing && !documentSetup && <>
        <ServiceDocumentFooterSettings texts={state.enterpriseProfile?.documentFooterTexts} onSave={onSaveProfile} />
        <ServiceInspectionChecklistSettings items={state.enterpriseProfile?.inspectionChecklistItems} onSave={onSaveProfile} />
        <ServiceDefaultWorksSettings services={state.services} groups={state.bodyParts}
          serviceIds={state.enterpriseProfile?.defaultWorkServiceIds} onSave={onSaveProfile} />
      </>}
    </>
  }
  if (page === inspectionDeviceSetting[0]) return <DetailingInspectionDeviceSettings canShowPassword={!detailing}
    onBack={() => onNavigate('settings-employees')} />
  if (page === 'settings-billing') {
    return <SubscriptionSettings subscription={subscription} onBack={back} />
  }
  if (page === 'settings-warehouses') {
    return <ConfirmActionProvider>
      <WarehouseSettings inventory={state.inventory} onSave={onSaveWarehouse} onDelete={onDeleteWarehouse} onBack={back} />
    </ConfirmActionProvider>
  }
  if (page === 'settings-employees') {
    return <EmployeeDirectory records={state.employees} groups={state.staffGroups ?? []} initialId={searchTarget?.id}
      currentEmployee={currentEmployee}
      onSave={onSave} onSaveAccrual={onSaveAccrual} onShifts={() => onNavigate('employee-shifts')}
      onSettlePayroll={onSettlePayroll} payrollBalances={state.employeePayrollBalances}
      canManageSeniorPayroll={state.canManageSeniorPayroll}
      detailing={detailing} staffAppBranchId={staffAppBranchId} onStaffAccessSaved={onStaffAccessSaved} />
  }
  if (staffGroupSections[page]) {
    const groups = <ConfirmActionProvider><EmployeeGroups section={staffGroupSections[page]} groups={state.staffGroups ?? []}
      employees={state.employees} onSave={onSaveStaff} onDelete={onDeleteStaffGroup} onSaveEmployee={onSave}
      onEmployees={() => onNavigate('settings-employees')} /></ConfirmActionProvider>
    return page === 'settings-employee-motivations' && staffMotivationEndpoint
      ? <BranchMotivationViews endpoint={staffMotivationEndpoint} enterprise="service" onChanged={onStaffMotivationChanged}>{groups}</BranchMotivationViews>
      : groups
  }
  if (page === 'settings-employee-payouts') {
    return <EmployeePayouts state={state} onSave={onSaveStaff} onSaveAccrual={onSaveAccrual} onSettlePayroll={onSettlePayroll} onOpenOrder={onOpenOrder} />
  }
  if (page === 'settings-bays') {
    const showSettings = canListSetting('settings')
    return <ServicePosts posts={state.bays} onBack={showSettings ? back : () => onNavigate('booking')}
      backLabel={showSettings ? 'К настройкам' : 'К записям'}
      endpoint={tenantWorkspace ? crmApiPath('/workplaces') : undefined} onSaved={onWorkplacesSaved} />
  }
  const visibleSettings = [...settings,
    ...(tenantWorkspace ? [] : localIntegrationSettings), ...billingSettings,
    ...pluginSettings, pluginRegistrySetting]
  return (
    <>
      <Hero title="Настройки предприятия" />
      <div className="crm-service-settings">
        {appearanceControl}
        <nav className="crm-settings-links" aria-label="Настройки автосервиса">
          {visibleSettings.filter(({ page: destination }) => destination === 'billing-admin' ? canManageBilling
            : canListSetting(destination) && (!tenantWorkspace || destination !== 'settings-billing') &&
              (canManageMessengers || destination !== 'settings-messengers'))
            .map(({ page: destination, title, icon }) => (
              <SettingsLink key={destination} title={title} icon={icon} onClick={() => onNavigate(destination)}>
                {destination === 'settings-billing' && <BillingStatus subscription={subscription} />}
              </SettingsLink>
            ))}
        </nav>
      </div>
    </>
  )
}
