import { useState } from 'react'
import Icon from '../components/Icon.jsx'
import { Button, CellTitle, CompanyCell, Details, Dialog, Field, Filter, Form, Info, LoadState, PageHeading, Panel, RowButton, Search, SelectField, Status, Table, Tabs, TextField } from './AdminUI.jsx'
import ClientPasswordDialog from './ClientPasswordDialog.jsx'
import PlatformBranchPlugins from './PlatformBranchPlugins.jsx'
import { branchEnterpriseLabels, companyStates, dateLabel, formValues, invitationStates, matchesFilter, memberStates, optionsFrom, platformRequest, platformRoles, serviceTeamRoles, subscriptionLabels, tenantRoles } from './adminApi.js'
import useAdminResources from './useAdminResources.js'
import { companyAccessInput, companyMemberAccessInput } from './companyAccess.js'
import { companyAssignableRoles, isCompanyRoleBranchEligible } from '../../shared/team-invitation.mjs'
import { CompanySubscription } from './PlatformBilling.jsx'
import { codeFromName } from './codeFromName.js'

const colors = ['', 'is-blue', 'is-teal', 'is-orange']
const branchStates = { active: 'Действует', archived: 'В архиве' }
const subscriptionFilters = {
  past_due: 'Нужна оплата', active: subscriptionLabels.active, trial: subscriptionLabels.trial,
  grace: subscriptionLabels.grace, restricted: subscriptionLabels.restricted, ended: subscriptionLabels.ended,
  unconfigured: subscriptionLabels.unconfigured,
}
const companySlugLimit = 48

function asList(data, key) {
  return Array.isArray(data) ? data : data?.[key] || []
}

function companyUrl(company) {
  return company.path || `/t/${company.slug}`
}

async function copyText(text, notify) {
  try {
    await navigator.clipboard.writeText(text)
    notify('Ссылка скопирована')
  } catch {
    notify('Выделите ссылку и скопируйте её вручную')
  }
}

function CompanyLoginLink({ url, notify }) {
  return <div className="pa-invitation">
    <input className="pa-input" aria-label="Ссылка входа в сервис" readOnly value={url} onFocus={(event) => event.target.select()} />
    <Button icon="link" onClick={() => copyText(url, notify)}>Копировать</Button>
    <a className="pa-button" href={url} target="_blank" rel="noreferrer">Открыть <Icon name="arrowUpRight" size={15} /></a>
  </div>
}

function CompanyAccessFields({ member, branches, roster, allowOwner }) {
  const memberRole = member?.role
  const availableRoles = allowOwner ? companyAssignableRoles : companyAssignableRoles.filter((value) => value !== 'owner')
  const keepCurrentRole = Boolean(member && !availableRoles.includes(memberRole))
  const defaultRole = member ? (keepCurrentRole ? '' : memberRole) : availableRoles[0]
  const [selectedRole, setRole] = useState(defaultRole)
  const [status, setStatus] = useState(member?.status ?? 'active')
  const [branchIds, setBranchIds] = useState(member?.branchIds ?? [])
  const role = availableRoles.includes(selectedRole) ? selectedRole : defaultRole
  const accessRole = role || memberRole
  const singleBranch = accessRole === 'administrator'
  const directEmployee = accessRole === memberRole && (accessRole === 'staff' || serviceTeamRoles.includes(accessRole))
  const linkPayrollCard = Boolean(member && accessRole === 'manager')
  const activeBranches = branches.filter(branch => branch.status === 'active' && isCompanyRoleBranchEligible(accessRole, branch) &&
    (!directEmployee || accessRole === 'staff' || branch.enterprise !== 'wash'))
  return <>
    <Field label="Роль" hint={keepCurrentRole ? `Текущая роль — ${tenantRoles[memberRole] ?? memberRole}.` : undefined} full>
      <select className="pa-input" name="role" value={role} onChange={(event) => setRole(event.target.value)}>
        {keepCurrentRole && <option value="">Оставить текущую роль</option>}
        {availableRoles.map((value) => <option key={value} value={value}>{tenantRoles[value]}</option>)}
      </select>
    </Field>
    {member && <Field label="Статус доступа" full><select className="pa-input" name="status" value={status} onChange={(event) => setStatus(event.target.value)}>
      {Object.entries(memberStates).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></Field>}
    {!['owner', 'accountant'].includes(accessRole) && <fieldset className="pa-fieldset pa-company-access">
      <legend>Доступ к филиалам</legend>
      {singleBranch && <p className="pa-info">Выберите один филиал.</p>}
      {!activeBranches.length && <p className="pa-info">{accessRole === 'receptionist'
        ? 'Для приёмщика нужен действующий филиал автосервиса или детейлинга.' : 'Добавьте действующий филиал.'}</p>}
      {activeBranches.map(({ id, name, enterprise }) => {
        const selected = (!singleBranch || branchIds.length === 1) && branchIds.includes(id)
        const employees = roster[id] ?? []
        const washStaff = accessRole === 'staff' && enterprise === 'wash'
        return <div key={id} className="pa-company-branch-access">
          <label className="pa-check"><input type={singleBranch ? 'radio' : 'checkbox'} name="branchIds" value={id} checked={selected} required={singleBranch} onChange={(event) => {
            setBranchIds(singleBranch ? [id] : event.target.checked ? [...branchIds, id] : branchIds.filter((branchId) => branchId !== id))
          }} />{name}</label>
          {selected && (directEmployee || linkPayrollCard) && <Field label={`Карточка сотрудника · ${name}`}
            hint={linkPayrollCard ? 'Свяжите карточку управляющего. Оплату по ней сможет менять только владелец компании.'
              : washStaff ? 'Привяжите карточку для доступа к заказам и начислениям исполнителя.'
              : accessRole === 'staff' ? 'Привяжите карточку для доступа к фото в назначенных нарядах.' : undefined}>
            <select className="pa-input" name={`employee:${id}`} defaultValue={member?.employeeLinks?.[id] ?? ''}
              required={(washStaff || accessRole === 'photo_staff') && status !== 'revoked'}>
              <option value="">Выберите сотрудника</option>
              {employees.map((employee) => <option key={employee.id} value={employee.id}>
                {employee.name}{employee.position ? ` · ${employee.position}` : ''}
              </option>)}
            </select>
            {!employees.length && <small>В этом филиале пока нет действующих сотрудников.</small>}
          </Field>}
        </div>
      })}
    </fieldset>}
  </>
}

function RequisitesFields({ values, includeCompanySettings = false }) {
  return <>
    <Field name="legalName" label="Юридическое наименование или ФИО ИП" defaultValue={values?.legalName} maxLength={250} full />
    <Field name="inn" label="ИНН" inputMode="numeric" pattern="[0-9]{10}|[0-9]{12}" maxLength={12} defaultValue={values?.inn}
      data-validation-message="ИНН должен содержать 10 или 12 цифр." />
    <Field name="kpp" label="КПП" inputMode="numeric" pattern="[0-9]{9}" maxLength={9} defaultValue={values?.kpp}
      data-validation-message="КПП должен содержать 9 цифр." />
    <Field name="ogrn" label="ОГРН / ОГРНИП" inputMode="numeric" pattern="[0-9]{13}|[0-9]{15}" maxLength={15} defaultValue={values?.ogrn}
      data-validation-message="Для ОГРН введите 13 цифр, для ОГРНИП — 15." />
    {includeCompanySettings && <Field name="billingEmail" label="Email для счетов" type="email" defaultValue={values?.billingEmail} />}
    <Field name="legalAddress" label="Юридический адрес" maxLength={350} defaultValue={values?.legalAddress} full />
    {includeCompanySettings && <div className="pa-field full">
      <label className="pa-check">
        <input type="checkbox" name="shareRequisites" defaultChecked={values?.shareRequisites === true} />
        Передавать юридические реквизиты в сервис
      </label>
    </div>}
  </>
}

function BankRequisitesFields({ values }) {
  return <fieldset className="pa-fieldset">
    <legend>Банковские реквизиты</legend>
    <div className="pa-fields">
      <Field name="bankName" label="Наименование банка" defaultValue={values?.bankName} maxLength={160} />
      <Field name="bankBik" label="БИК" inputMode="numeric" pattern="[0-9]{9}" maxLength={9} defaultValue={values?.bankBik}
        data-validation-message="БИК должен содержать 9 цифр." />
      <Field name="bankAccount" label="Расчётный счёт" inputMode="numeric" pattern="[0-9]{20}" maxLength={20} defaultValue={values?.bankAccount}
        data-validation-message="Расчётный счёт должен содержать 20 цифр." />
      <Field name="bankCorrespondentAccount" label="Корреспондентский счёт" inputMode="numeric" pattern="[0-9]{20}" maxLength={20}
        defaultValue={values?.bankCorrespondentAccount} data-validation-message="Корреспондентский счёт должен содержать 20 цифр." />
    </div>
  </fieldset>
}

function companyRequisitesValues(event) {
  const values = formValues(event)
  return { ...values, shareRequisites: values.shareRequisites === 'on' }
}

function CompanyRequisitesForm({ company, close, save }) {
  return <Dialog title="Реквизиты компании" description={company.name} onClose={close}>
    <Form submit={(event) => save(companyRequisitesValues(event))} cancel={close}>
      <RequisitesFields values={company} includeCompanySettings />
      <BankRequisitesFields values={company} />
    </Form>
  </Dialog>
}

function CompanyForm({ company, onClose, submit }) {
  const [name, setName] = useState(company?.name ?? '')
  const [customSlug, setCustomSlug] = useState(company?.slug ?? null)
  const slug = customSlug ?? codeFromName(name, companySlugLimit)

  function saveCompany(event) {
    return submit(company ? formValues(event) : companyRequisitesValues(event))
  }

  return <Dialog title={company ? 'Настройки компании' : 'Новая компания'} description={company ? company.name : undefined} onClose={onClose}>
    <Form submit={saveCompany} showValidationErrors={!company} submitLabel={company ? 'Сохранить' : 'Создать компанию'} cancel={onClose}>
      <Field name="name" label="Название компании" value={name} onChange={(event) => setName(event.target.value)} required maxLength={120} />
      <Field name="slug" label="Адрес сервиса" value={slug} onChange={(event) => setCustomSlug(event.target.value)}
        hint={company ? 'Строчные латинские буквы, цифры и дефисы.' : 'Заполняется из названия. Можно изменить.'}
        data-validation-message="Используйте строчные латинские буквы и цифры. Между словами можно поставить дефис."
        autoCapitalize="none" spellCheck={false} required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" maxLength={companySlugLimit} />
      {!company && <>
        <Field name="branchName" label="Первый филиал" defaultValue="Основной филиал" required maxLength={120} />
        <SelectField name="firstBranchEnterprise" label="Тип первого филиала" defaultValue="service" options={optionsFrom(branchEnterpriseLabels)} required />
      </>}
      <Field name="ownerEmail" label="Email владельца" type="email" defaultValue={company?.ownerEmail} />
      <SelectField name="status" label="Доступ к компании" defaultValue={company?.status || 'active'} options={optionsFrom(companyStates)} />
      <Field name="contactName" label="Контактное лицо" defaultValue={company?.contactName} />
      <Field name="phone" label="Телефон для связи" type="tel" defaultValue={company?.phone} />
      {!company && <>
        <fieldset className="pa-fieldset">
          <legend>Реквизиты плательщика</legend>
          <div className="pa-fields"><RequisitesFields includeCompanySettings /></div>
        </fieldset>
        <BankRequisitesFields />
      </>}
      <Field name="timeZone" label="Часовой пояс" hint="Название в формате IANA." defaultValue={company?.timeZone || 'Europe/Moscow'} full />
      <TextField name="notes" label="Служебная заметка" defaultValue={company?.notes} maxLength={1000} />
    </Form>
  </Dialog>
}

function BranchForm({ branch, close, save }) {
  return <Dialog title={branch ? 'Настройки филиала' : 'Новый филиал'} onClose={close}>
    <Form submit={(event) => save(formValues(event))} submitLabel={branch ? 'Сохранить' : 'Добавить филиал'} cancel={close}>
      <Field name="name" label="Название филиала" defaultValue={branch?.name} required maxLength={120} full />
      <Field name="address" label="Адрес филиала" defaultValue={branch?.address} maxLength={180} full />
      {branch ? <>
        <Field label="Тип филиала" value={branchEnterpriseLabels[branch.enterprise] ?? branchEnterpriseLabels.service} readOnly />
        <SelectField name="status" label="Статус" defaultValue={branch.status} options={optionsFrom(branchStates)} />
      </> : <SelectField name="enterprise" label="Тип филиала" defaultValue="service" options={optionsFrom(branchEnterpriseLabels)} required full />}
    </Form>
  </Dialog>
}

function BranchRequisitesDialog({ branch, canEdit, close, save }) {
  const values = branch.requisites ?? {}
  const details = [
    ['Юридическое наименование или ФИО ИП', values.legalName], ['ИНН', values.inn], ['КПП', values.kpp],
    ['ОГРН / ОГРНИП', values.ogrn], ['Юридический адрес', values.legalAddress],
    ['Банк', values.bankName], ['БИК', values.bankBik], ['Расчётный счёт', values.bankAccount],
    ['Корреспондентский счёт', values.bankCorrespondentAccount],
  ].filter(([, value]) => value)

  return <Dialog title="Реквизиты филиала" description={branch.name} onClose={close}>
    {canEdit ? <Form submit={(event) => save({ requisites: formValues(event) })} cancel={close}>
      <RequisitesFields values={values} />
      <BankRequisitesFields values={values} />
    </Form> : details.length ? <Details data={details} /> : <p className="pa-info">Реквизиты филиала ещё не заполнены.</p>}
  </Dialog>
}

function InviteForm({ platform, company, branches = [], roster, allowOwner, close, save }) {
  return <Dialog title={platform ? 'Пригласить в команду' : 'Пригласить сотрудника'} description={company?.name} onClose={close}>
    <Form submit={(event) => {
      const values = new FormData(event.currentTarget)
      if (platform) return save({ email: values.get('email'), role: values.get('role') })
      const access = companyAccessInput(values)
      if (access.role !== 'owner' && !access.branchIds.length) throw new Error('Выберите хотя бы один филиал.')
      return save(access)
    }} submitLabel="Создать приглашение" cancel={close}>
      <Field name="email" type="email" label="Email получателя" placeholder={allowOwner ? company?.ownerEmail : undefined} required full />
      {platform ? <SelectField name="role" label="Роль" defaultValue="support" options={optionsFrom(platformRoles)} full />
        : <CompanyAccessFields branches={branches} roster={roster} allowOwner={allowOwner} />}
    </Form>
  </Dialog>
}

function InvitationLink({ invite, close, notify }) {
  const url = new URL(invite.link, window.location.origin).href
  return <Dialog title="Приглашение готово" description={invite.email} onClose={close}>
    <Info>{invite.emailStatus === 'sent' ? 'Письмо отправлено. Ссылка действует до ' : invite.emailStatus === 'failed' ? 'Письмо не отправлено. Передайте получателю ссылку до ' : 'Отправьте получателю одноразовую ссылку. Она действует до '}{dateLabel(invite.expiresAt, true)}.</Info>
    <div className="pa-invitation">
      <input className="pa-input" aria-label="Ссылка приглашения" readOnly value={url} onFocus={(event) => event.target.select()} />
      <Button icon="link" onClick={() => copyText(url, notify)}>Скопировать</Button>
    </div>
    <div className="pa-form-actions"><Button variant="primary" onClick={close}>Готово</Button></div>
  </Dialog>
}

function MemberForm({ member, company, branches, roster, currentUser, allowOwner, close, save }) {
  const platform = !company
  const roles = optionsFrom(platformRoles)
  if (platform && member.id !== currentUser.id) roles.push({ value: 'remove', label: 'Отозвать доступ к платформе' })
  return <Dialog title="Права сотрудника" description={member.email} onClose={close}>
    <Form submit={(event) => {
      const form = event.currentTarget
      const values = new FormData(form)
      const role = values.get('role')
      if (platform) return save({ role: role === 'remove' ? null : role })
      return save(companyMemberAccessInput(form, member, values))
    }} cancel={close}>
      {platform ? <SelectField label="Роль" name="role" defaultValue={member.platformRole} options={roles} full />
        : <CompanyAccessFields branches={branches} roster={roster} member={member} allowOwner={allowOwner} />}
    </Form>
  </Dialog>
}

function MemberNameForm({ member, close, save }) {
  return <Dialog title="Изменить имя пользователя" description={member.email} onClose={close}>
    <Form submit={(event) => {
      const name = formValues(event).name.trim()
      if (!name) throw new Error('Введите имя пользователя.')
      return save({ name })
    }} cancel={close}>
      <Field label="Имя в сервисе" name="name" defaultValue={member.name} maxLength={120} required full />
    </Form>
  </Dialog>
}

function InvitationList({ invites, canEdit, onRevoke, collapsible }) {
  const [selected, setSelected] = useState(null)
  const invitationRole = (row) => tenantRoles[row.role] || platformRoles[row.role] || row.role
  const table = <Table rows={invites} rowKey={(row) => row.id} columns={[
      { key: 'email', label: 'Получатель' },
      { key: 'role', label: 'Роль', render: invitationRole },
      { key: 'status', label: 'Статус', render: (row) => <Status value={row.status} labels={invitationStates} /> },
      { key: 'expiresAt', label: 'Действует до', render: (row) => dateLabel(row.expiresAt, true) },
      { key: 'action', label: 'Действия', last: true, render: (row) => <div className="pa-inline">
        <RowButton aria-label={`Открыть приглашение для ${row.email}`} onClick={() => setSelected(row)} />
        {canEdit && row.status === 'pending' && <Button variant="inline" onClick={() => onRevoke(row)}>Отозвать</Button>}
      </div> },
  ]} empty="Приглашений пока нет" />
  return <>
    {collapsible ? <details className="pa-card">
      <summary className="pa-card-heading pa-invitations-summary"><h2>Приглашения</h2><Icon name="chevRight" size={18} /></summary>
      {table}
    </details> : <Panel title="Приглашения">{table}</Panel>}
    {selected && <Dialog title="Приглашение" description={selected.email} onClose={() => setSelected(null)}>
      <Details data={[
        ['Получатель', selected.email], ['Роль', invitationRole(selected)], ['Статус', invitationStates[selected.status] || selected.status],
        ['Действует до', dateLabel(selected.expiresAt, true)],
      ]} />
    </Dialog>}
  </>
}

function RevokeDialog({ invite, close, confirm }) {
  return <Dialog title="Отозвать приглашение" description={invite.email} onClose={close}>
    <Info>После отзыва получатель не сможет воспользоваться ссылкой.</Info>
    <Form submit={confirm} submitLabel="Отозвать" cancel={close} />
  </Dialog>
}

function CompanyProfile({ company, tab, canManage, canInvite, canReadBilling, canWriteBilling, ensureSession, notify, refresh }) {
  const base = `companies/${company.id}`
  const paths = canManage ? [`${base}/branches`, `${base}/members`, `${base}/invitations`, ...(canInvite ? [`${base}/team-roster`] : [])] : []
  const state = useAdminResources(paths, ensureSession)
  const [dialog, setDialog] = useState(null)
  const [memberQuery, setMemberQuery] = useState('')
  const tabs = [
    ['profile', 'Карточка'],
    ...(canManage ? [['branches', 'Филиалы'], ['plugins', 'Плагины'], ['members', 'Доступ в сервис']] : []),
    ...(canReadBilling ? [['subscription', 'Подписка']] : []),
  ]
  const section = tabs.some(([key]) => key === tab) ? tab : 'profile'
  const branches = asList(state.data?.[`${base}/branches`], 'branches')
  const members = asList(state.data?.[`${base}/members`], 'members')
  const filteredMembers = members.filter((member) => matchesFilter(member, memberQuery, ['name', 'email']))
  const invites = asList(state.data?.[`${base}/invitations`], 'invitations')
  const activeOwners = members.filter(({ role, status }) => role === 'owner' && status === 'active')
  const soleOwnerId = activeOwners.length === 1 ? activeOwners[0].userId : null
  const ownerReserved = activeOwners.length > 0 || invites.some(({ role, status }) => role === 'owner' && status === 'pending')
  const editedMember = members.find(({ userId }) => userId === dialog?.record?.userId)
  const roster = state.data?.[`${base}/team-roster`] ?? {}

  function close() { setDialog(null) }

  async function update(path, method, body, message) {
    try {
      const result = await platformRequest(path, method, body)
      state.reload()
      refresh()
      if (message) notify(message)
      return result
    } catch (error) {
      if (error.status === 401) ensureSession()
      throw error
    }
  }

  const url = company.loginUrl || new URL(companyUrl(company), window.location.origin).href
  const pending = canManage && (state.error || !state.data)
  const profileDetails = [
    ['Владелец', company.ownerEmail], ['Контактное лицо', company.contactName], ['Телефон', company.phone],
    ['Часовой пояс', company.timeZone], ['Добавлена', dateLabel(company.createdAt)],
  ]
  const requisites = [
    ['Юридическое наименование или ФИО ИП', company.legalName], ['ИНН', company.inn], ['КПП', company.kpp],
    ['ОГРН / ОГРНИП', company.ogrn], ['Юридический адрес', company.legalAddress], ['Email для счетов', company.billingEmail],
    ['Передача реквизитов в сервис', company.shareRequisites ? 'Включена' : 'Выключена'],
    ...[
      ['Банк', company.bankName], ['БИК', company.bankBik], ['Расчётный счёт', company.bankAccount],
      ['Корреспондентский счёт', company.bankCorrespondentAccount],
    ].filter(([, value]) => value),
  ]

  return <>
    <PageHeading title={company.name} description={company.slug}>
      <a className="pa-button" href="/admin#companies"><Icon name="chevLeft" size={15} />К списку</a>
      {canManage && <Button icon="pencil" onClick={() => setDialog({ type: 'edit' })}>Редактировать</Button>}
      {canInvite && <Button icon="userPlus" variant="primary" disabled={Boolean(pending)} onClick={() => setDialog({ type: 'invite' })}>Пригласить</Button>}
    </PageHeading>
    {tabs.length > 1 && <Tabs current={section} tabs={tabs} onChange={(next) => {
      window.location.hash = `companies/${company.id}${next === 'profile' ? '' : '/' + next}`
    }} />}
    {section === 'profile' && <>
      <Panel title="Данные компании" action={<Status value={company.status} labels={companyStates} />}>
        <div className="pa-section-form">
          <Details data={profileDetails} />
          {company.notes && <p className="pa-info pa-company-note">{company.notes}</p>}
        </div>
      </Panel>
      <Panel title="Реквизиты" action={canManage && <Button icon="pencil" onClick={() => setDialog({ type: 'requisites' })}>Изменить реквизиты</Button>}>
        <div className="pa-section-form"><Details data={requisites} /></div>
      </Panel>
    </>}
    {(section === 'members' || (section === 'profile' && !canManage)) && <Panel title="Ссылка входа в сервис">
      <CompanyLoginLink url={url} notify={notify} />
    </Panel>}
    {section === 'subscription' && <CompanySubscription company={company} canWrite={canWriteBilling}
      ensureSession={ensureSession} notify={notify} />}
    {['branches', 'plugins', 'members'].includes(section) && pending && <LoadState error={state.error} onRetry={state.reload} />}
    {section === 'plugins' && !pending && <PlatformBranchPlugins company={company} branches={branches} canEdit={canInvite}
      ensureSession={ensureSession} notify={notify} />}
    {section === 'branches' && !pending && <Panel title="Филиалы" action={<Button icon="plus" onClick={() => setDialog({ type: 'branch' })}>Добавить филиал</Button>}>
      <Table rows={branches} rowKey={(row) => row.id} empty="Филиалов пока нет" columns={[
        { key: 'name', label: 'Название', render: (row) => <CellTitle title={row.name} detail={row.address} /> },
        { key: 'enterprise', label: 'Тип филиала', render: (row) => branchEnterpriseLabels[row.enterprise] ?? branchEnterpriseLabels.service },
        { key: 'status', label: 'Статус', render: (row) => <Status value={row.status} labels={branchStates} /> },
        { key: 'createdAt', label: 'Создан', render: (row) => dateLabel(row.createdAt) },
        { key: 'actions', label: 'Действия', last: true, render: (row) => <div className="pa-inline">
          <RowButton icon="pencil" aria-label={`Изменить филиал ${row.name}`}
            onClick={() => setDialog({ type: 'branch', record: row })}>Изменить</RowButton>
          <Button variant="inline" icon="file" aria-label={`Реквизиты филиала ${row.name}`}
            onClick={() => setDialog({ type: 'branch-requisites', record: row })}>Реквизиты</Button>
        </div> },
      ]} />
    </Panel>}
    {section === 'members' && !pending && <>
      <Panel title="Сотрудники" action={canInvite && <Button icon="userPlus" onClick={() => setDialog({ type: 'invite' })}>Пригласить</Button>}>
        {members.length > 0 && <div className="pa-toolbar">
          <Search value={memberQuery} onChange={setMemberQuery} placeholder="Имя или email сотрудника" />
        </div>}
        <Table key={memberQuery} rows={filteredMembers} rowKey={(row) => row.userId}
          empty={members.length ? 'Сотрудники не найдены' : 'Сотрудников пока нет'} columns={[
          { key: 'name', label: 'Сотрудник / логин', render: (row) => <CellTitle title={row.name || row.email} detail={row.name ? row.email : ''} /> },
          { key: 'role', label: 'Роль', render: (row) => tenantRoles[row.role] || row.role },
          { key: 'status', label: 'Статус', render: (row) => <Status value={row.status} labels={memberStates} /> },
          { key: 'actions', label: 'Действия', last: true, render: (row) => canInvite
            ? <div className="pa-inline">
              {row.userId === soleOwnerId ? <RowButton icon="pencil" aria-label={`Изменить имя пользователя ${row.name || row.email}`}
                onClick={() => setDialog({ type: 'member-name', record: row })}>Имя</RowButton> : <>
                <RowButton icon="pencil" aria-label={`Права сотрудника ${row.name || row.email}`}
                  onClick={() => setDialog({ type: 'member', record: row })}>Права</RowButton>
                <Button variant="inline" aria-label={`Изменить имя пользователя ${row.name || row.email}`}
                  onClick={() => setDialog({ type: 'member-name', record: row })}>Имя</Button>
              </>}
              {row.canResetPassword && <Button variant="inline" icon="lock" onClick={() => setDialog({ type: 'password', record: row })}>
                Сбросить пароль
              </Button>}
            </div>
            : <RowButton aria-label={`Открыть сотрудника ${row.name || row.email}`}
              onClick={() => setDialog({ type: 'member-details', record: row })} /> },
        ]} />
      </Panel>
      <InvitationList invites={invites} canEdit={canInvite} collapsible onRevoke={(invite) => setDialog({ type: 'revoke', record: invite })} />
    </>}
    {dialog?.type === 'edit' && <CompanyForm company={company} onClose={close} submit={async (values) => {
      await update(base, 'PATCH', values, 'Компания обновлена')
      close()
    }} />}
    {canManage && dialog?.type === 'requisites' && <CompanyRequisitesForm company={company} close={close} save={async (values) => {
      await update(base, 'PATCH', values, 'Реквизиты сохранены')
      close()
    }} />}
    {dialog?.type === 'branch' && <BranchForm branch={dialog.record} close={close} save={async (values) => {
      await update(dialog.record ? `${base}/branches/${dialog.record.id}` : `${base}/branches`, dialog.record ? 'PATCH' : 'POST', values, 'Филиал сохранён')
      close()
    }} />}
    {dialog?.type === 'branch-requisites' && <BranchRequisitesDialog branch={dialog.record} canEdit={canInvite} close={close} save={async (values) => {
      await update(`${base}/branches/${dialog.record.id}`, 'PATCH', values, 'Реквизиты филиала сохранены')
      close()
    }} />}
    {dialog?.type === 'invite' && <InviteForm company={company} branches={branches} roster={roster} allowOwner={!ownerReserved} close={close} save={async (values) => {
      const result = await update(`${base}/invitations`, 'POST', values)
      setDialog({ type: 'link', record: result.invitation || result })
    }} />}
    {dialog?.type === 'link' && <InvitationLink invite={dialog.record} close={close} notify={notify} />}
    {canInvite && dialog?.type === 'member' && editedMember && editedMember.userId !== soleOwnerId &&
      <MemberForm company={company} member={editedMember} branches={branches} roster={roster}
        allowOwner={!ownerReserved || (editedMember.role === 'owner' && editedMember.status === 'active')} close={close} save={async (values) => {
          await update(`${base}/members/${editedMember.userId}`, 'PATCH', values, 'Права обновлены')
          close()
        }} />}
    {canInvite && dialog?.type === 'member-name' && editedMember && <MemberNameForm member={editedMember} close={close} save={async (values) => {
      await update(`${base}/members/${editedMember.userId}`, 'PATCH', values, 'Имя обновлено')
      close()
    }} />}
    {canInvite && dialog?.type === 'password' && <ClientPasswordDialog member={dialog.record} companyId={company.id}
      loginUrl={url} ensureSession={ensureSession} notify={notify} close={close} />}
    {dialog?.type === 'member-details' && <Dialog title={dialog.record.name || dialog.record.email} onClose={close}>
      <Details data={[
        ['Email', dialog.record.email], ['Роль', tenantRoles[dialog.record.role] || dialog.record.role],
        ['Статус', memberStates[dialog.record.status] || dialog.record.status],
        ['Филиалы', branches.filter(({ id }) => dialog.record.branchIds?.includes(id)).map(({ name }) => name).join(', ')],
      ]} />
    </Dialog>}
    {dialog?.type === 'revoke' && <RevokeDialog invite={dialog.record} close={close} confirm={async () => {
      await update(`${base}/invitations/${dialog.record.id}`, 'DELETE', undefined, 'Приглашение отозвано')
      close()
    }} />}
  </>
}

export function CompaniesPage({ detail, tab, user, ensureSession, notify }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const state = useAdminResources(['companies'], ensureSession)
  const canManage = ['owner', 'support'].includes(user.platformRole)
  const canInvite = user.platformRole === 'owner'
  const canWriteBilling = ['owner', 'finance'].includes(user.platformRole)
  const canReadBilling = canWriteBilling || user.platformRole === 'viewer'
  const companies = asList(state.data?.companies, 'companies')
  const selected = companies.find(({ id }) => id === detail)
  const creating = detail === 'new' && canManage
  const subscriptionState = useAdminResources(canReadBilling && !selected && (!detail || state.data) ? ['subscriptions'] : [], ensureSession)
  const subscriptions = new Map((subscriptionState.data?.subscriptions?.subscriptions || []).map((item) => [item.tenantId, item]))
  const subscriptionFilter = canReadBilling && detail === 'subscription-filter' && Object.hasOwn(subscriptionFilters, tab) ? tab : ''

  async function create(values) {
    try {
      const result = await platformRequest('companies', 'POST', values)
      const created = result.company || result
      state.reload()
      window.location.hash = `companies/${created.id}`
      notify('Компания создана')
    } catch (error) {
      if (error.status === 401) ensureSession()
      throw error
    }
  }

  if (selected) return <CompanyProfile key={selected.id} company={selected} tab={tab} canManage={canManage} canInvite={canInvite}
    canReadBilling={canReadBilling} canWriteBilling={canWriteBilling} ensureSession={ensureSession} notify={notify} refresh={state.reload} />

  const filtered = companies.filter((company) => {
    const subscription = subscriptions.get(company.id)
    const status = subscription?.status || 'unconfigured'
    const matchesCompanyStatus = filter ? filter === company.status : company.status !== 'archived'
    const matchesSubscription = !subscriptionFilter || status === subscriptionFilter ||
      (subscriptionFilter === 'past_due' && ['grace', 'restricted'].includes(status))
    return matchesCompanyStatus && matchesSubscription &&
      matchesFilter({ ...company, planName: subscription?.planName }, query, ['name', 'slug', 'legalName', 'ownerEmail', 'inn', 'planName'])
  })
  return <>
    <PageHeading title="Компании" description="Рабочие пространства автомоек и автосервисов">
      {canManage && <a className="pa-button primary" href="/admin#companies/new"><Icon name="plus" size={16} />Добавить компанию</a>}
    </PageHeading>
    {state.error || !state.data ? <LoadState error={state.error} onRetry={state.reload} /> : <Panel>
      <div className="pa-toolbar">
        <Search value={query} onChange={setQuery} placeholder={canReadBilling ? 'Название, email, ИНН или тариф' : 'Название, email или ИНН'} />
        <Filter label="Все, кроме архива" options={optionsFrom(companyStates)} value={filter} onChange={setFilter} />
        {canReadBilling && <Filter label="Все подписки" options={optionsFrom(subscriptionFilters)} value={subscriptionFilter} onChange={(next) => {
          window.location.hash = next ? `companies/subscription-filter/${next}` : 'companies'
        }} />}
      </div>
      {subscriptionFilter && !subscriptionState.data ? <LoadState error={subscriptionState.error} onRetry={subscriptionState.reload} />
        : <Table key={`${query}:${filter}:${subscriptionFilter}`} rows={filtered} rowKey={(row) => row.id}
          empty={companies.length ? 'Компании по этому запросу не найдены' : 'Компаний пока нет'} columns={[
        { key: 'name', label: 'Компания', render: (row) => <CompanyCell company={row} tone={colors[companies.indexOf(row) % colors.length]} /> },
        { key: 'slug', label: 'Адрес сервиса', render: (row) => companyUrl(row) },
        { key: 'status', label: 'Статус', render: (row) => <Status value={row.status} labels={companyStates} /> },
        { key: 'ownerEmail', label: 'Владелец', render: (row) => row.ownerEmail || '—' },
        ...(canReadBilling ? [{ key: 'subscription', label: 'Подписка', render: (row) => {
          const current = subscriptions.get(row.id)
          return <a className="pa-button inline" href={`/admin#companies/${row.id}/subscription`} aria-label={`Подписка компании ${row.name}`}>
            {current?.planName || (!subscriptionState.data ? 'Открыть' : subscriptionLabels.unconfigured)}
            {current && <Status value={current.status} labels={subscriptionLabels} />}
          </a>
        } }] : []),
        { key: 'createdAt', label: 'Добавлена', render: (row) => dateLabel(row.createdAt) },
        { key: 'actions', label: 'Карточка', last: true, render: (row) => <a className="pa-button inline" data-pa-row-action href={`/admin#companies/${row.id}`} aria-label={`Открыть ${row.name}`}><Icon name="chevRight" size={17} /></a> },
      ]} />}
    </Panel>}
    {creating && <CompanyForm onClose={() => { window.location.hash = 'companies' }} submit={create} />}
  </>
}

export function TeamPage({ user, ensureSession, notify }) {
  const [dialog, setDialog] = useState(null)
  const state = useAdminResources(['team', 'team/invitations'], ensureSession)
  const members = asList(state.data?.team, 'team')
  const invites = asList(state.data?.['team/invitations'], 'invitations')
  const close = () => setDialog(null)

  async function save(path, method, values, message) {
    try {
      const result = await platformRequest(path, method, values)
      state.reload()
      if (message) notify(message)
      return result
    } catch (error) {
      if (error.status === 401) ensureSession()
      throw error
    }
  }

  return <>
    <PageHeading title="Команда платформы" description="Сотрудники панели, роли и приглашения"><Button variant="primary" icon="userPlus" onClick={() => setDialog({ type: 'invite' })}>Пригласить</Button></PageHeading>
    {state.error || !state.data ? <LoadState error={state.error} onRetry={state.reload} /> : <>
      <Panel title="Сотрудники платформы">
        <Table rows={members} rowKey={(row) => row.id} columns={[
          { key: 'name', label: 'Сотрудник', render: (row) => <CellTitle title={row.name || row.email} detail={row.name ? row.email : ''} /> },
          { key: 'platformRole', label: 'Роль', render: (row) => platformRoles[row.platformRole] || 'Доступ отозван' },
          { key: 'mfaEnabled', label: 'Двухфакторный вход', render: (row) => <Status value={row.mfaEnabled ? 'active' : 'pending'} labels={{ active: 'Включён', pending: 'Не настроен' }} /> },
          { key: 'createdAt', label: 'Добавлен', render: (row) => dateLabel(row.createdAt) },
          { key: 'actions', label: 'Действия', last: true, render: (row) => row.id !== user.id
            ? <RowButton icon="pencil" aria-label={`Права сотрудника ${row.name || row.email}`}
              onClick={() => setDialog({ type: 'member', record: row })}>Права</RowButton>
            : <RowButton aria-label={`Открыть сотрудника ${row.name || row.email}`}
              onClick={() => setDialog({ type: 'member-details', record: row })} /> },
        ]} />
      </Panel>
      <InvitationList invites={invites} canEdit onRevoke={(record) => setDialog({ type: 'revoke', record })} />
    </>}
    {dialog?.type === 'invite' && <InviteForm platform close={close} save={async (values) => {
      const result = await save('team/invitations', 'POST', values)
      setDialog({ type: 'link', record: result.invitation || result })
    }} />}
    {dialog?.type === 'link' && <InvitationLink invite={dialog.record} close={close} notify={notify} />}
    {dialog?.type === 'member' && <MemberForm currentUser={user} member={dialog.record} close={close} save={async (values) => {
      await save(`team/${dialog.record.id}`, 'PATCH', values, 'Роль обновлена')
      close()
    }} />}
    {dialog?.type === 'member-details' && <Dialog title={dialog.record.name || dialog.record.email} onClose={close}>
      <Details data={[
        ['Email', dialog.record.email], ['Роль', platformRoles[dialog.record.platformRole]],
        ['Двухфакторный вход', dialog.record.mfaEnabled ? 'Включён' : 'Не настроен'], ['Добавлен', dateLabel(dialog.record.createdAt)],
      ]} />
    </Dialog>}
    {dialog?.type === 'revoke' && <RevokeDialog invite={dialog.record} close={close} confirm={async () => {
      await save(`team/invitations/${dialog.record.id}`, 'DELETE', undefined, 'Приглашение отозвано')
      close()
    }} />}
  </>
}
