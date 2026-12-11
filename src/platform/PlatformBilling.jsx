import { useEffect, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { Button, CellTitle, Details, Dialog, Empty, Field, Filter, Form, Info, LoadState, PageHeading, Panel, RowButton, Search, SelectField, Status, Table, Tabs, TextField } from './AdminUI.jsx'
import { companyStates, dateLabel, deliveryStates, formValues, invoiceStates, matchesFilter, moneyLabel, optionsFrom, paymentStates, platformRequest, publicationStates, subscriptionLabels, todayValue } from './adminApi.js'
import useAdminResources from './useAdminResources.js'
import { AnnouncementDialog, PlatformAnnouncements } from './PlatformAnnouncements.jsx'
import { codeFromName } from './codeFromName.js'

const intervals = { 1: '1 месяц', 3: '3 месяца', 6: '6 месяцев', 12: '12 месяцев' }
const planCodeLimit = 40
const paymentLabels = { ...paymentStates, credit: 'Есть остаток' }
const notifications = { ...deliveryStates, sending: 'Отправляется', disabled: 'Отключено' }
const documents = { act: 'Акт', upd: 'УПД', invoice: 'Счёт-фактура', other: 'Другой документ' }
const sellerFields = [
  ['legalName', 'Название юрлица или ИП'], ['inn', 'ИНН'], ['kpp', 'КПП'], ['ogrn', 'ОГРН / ОГРНИП'],
  ['address', 'Юридический адрес'], ['bankName', 'Наименование банка'], ['bik', 'БИК'], ['account', 'Расчётный счёт'],
  ['correspondentAccount', 'Корреспондентский счёт'], ['email', 'Email поставщика'],
]
const pageMeta = {
  plans: ['Тарифы', 'Стоимость, периоды и история версий'],
  invoices: ['Счета и платежи', 'Безналичные поступления, сверка и документы'],
  notifications: ['Уведомления', 'Сообщения в сервисе и почтовые уведомления'],
}

function stringKey(record) { return record.id }

function kopecks(value) {
  const normalized = String(value).trim().replace(',', '.')
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) throw new Error('Введите сумму в рублях с точностью до двух знаков.')
  const [rubles, fraction = ''] = normalized.split('.')
  const amount = Number(rubles) * 100 + Number(fraction.padEnd(2, '0'))
  if (!Number.isSafeInteger(amount) || amount < 1) throw new Error('Сумма должна быть больше нуля.')
  return amount
}

function amountValue(value) {
  return value ? String(value / 100) : ''
}

function AmountField({ defaultValue, required = true, label = 'Сумма, ₽' }) {
  return <Field name="amount" label={label} defaultValue={amountValue(defaultValue)} inputMode="decimal" placeholder="0,00" required={required} />
}

function ReasonField({ label = 'Основание операции' }) {
  return <TextField name="reason" label={label} required maxLength={500} />
}

function CompanySelect({ companies, defaultValue }) {
  return <SelectField label="Компания" name="tenantId" options={companies.map(({ id, name }) => ({ value: id, label: name }))} defaultValue={defaultValue} placeholder="Выберите компанию" required full />
}

function InvoiceSelect({ invoices, defaultValue, required = true }) {
  return <SelectField label="Счёт" name="invoiceId" options={invoices.map((row) => ({
    value: row.id, label: `${row.reference} · ${row.tenantName || 'Компания'} · ${dateLabel(row.periodStart)} — ${dateLabel(row.periodEnd)} · ${moneyLabel(row.balanceKopecks)}${row.periodEnded ? ' · период завершён' : ''}`,
  }))} defaultValue={defaultValue} placeholder={required ? 'Выберите счёт' : 'Без привязки'} required={required} full />
}

function FilterBar({ query, setQuery, placeholder, filter, setFilter, labels }) {
  return <div className="pa-toolbar"><Search value={query} onChange={setQuery} placeholder={placeholder} />
    {labels && <Filter label="Все статусы" value={filter} onChange={setFilter} options={optionsFrom(labels)} />}</div>
}

function BillingTabs({ page, tab, setTab }) {
  return page === 'invoices' && <Tabs tabs={[[ 'invoices', 'Счета' ], [ 'payments', 'Поступления' ], [ 'refunds', 'Возвраты' ], [ 'documents', 'Документы' ]]} current={tab} onChange={setTab} />
}

function PlanCards({ plans, canWrite, onEdit }) {
  if (!plans.length) return <Panel><Empty icon="layers" title="Тарифов пока нет" action={canWrite && <Button icon="plus" variant="primary" onClick={() => onEdit(null)}>Создать тариф</Button>} /></Panel>
  const groups = Map.groupBy(plans, ({ code }) => code)
  return <div className="pa-plan-grid">
    {[...groups].map(([code, list]) => {
      const versions = [...list].sort((a, b) => b.version - a.version)
      const plan = versions[0]
      return <Panel key={code} title={plan.name} description={`${code} · версия ${plan.version}`} action={<Status value={plan.active ? 'active' : 'inactive'} labels={publicationStates} />}>
        <div className="pa-plan-content">
          <p className="pa-chart-value">{moneyLabel(plan.amountKopecks)}</p>
          <small>За {intervals[plan.intervalMonths] || `${plan.intervalMonths} мес.`}{plan.vatLabel && ` · ${plan.vatLabel}`}</small>
          <ul>
            <li><Icon name="building" size={15} />{plan.includedLocations ? `Филиалов до ${plan.includedLocations}` : 'Филиалы без лимита'}</li>
            <li><Icon name="users" size={15} />{plan.includedUsers ? `Сотрудников до ${plan.includedUsers}` : 'Сотрудники без лимита'}</li>
            <li><Icon name="clock" size={15} />Льготный период · {plan.graceDays} дн.</li>
          </ul>
          {plan.description && <small>{plan.description}</small>}
          {versions.length > 1 && <details className="pa-plan-history"><summary>История версий · {versions.length}</summary>
            {versions.map((version) => <p key={version.id}>Версия {version.version} · {moneyLabel(version.amountKopecks)} · {dateLabel(version.createdAt)}</p>)}</details>}
          {canWrite && <Button icon="pencil" onClick={() => onEdit(plan)}>Новая версия</Button>}
        </div>
      </Panel>
    })}
  </div>
}

function downloadable(path, rowActionLabel) {
  return <a className="pa-button inline" href={path} target="_blank" rel="noreferrer"
    data-pa-row-action={rowActionLabel ? '' : undefined} aria-label={rowActionLabel}><Icon name="download" size={15} />PDF</a>
}

function toBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () => resolve(String(reader.result).split(',')[1]), { once: true })
    reader.addEventListener('error', () => reject(new Error('Не удалось прочитать файл.')), { once: true })
    reader.readAsDataURL(file)
  })
}

function BillingDialog({ dialog, company, close, mutate, data, notify }) {
  const { record, type } = dialog
  const { companies, plans, invoices } = data
  const [tenantId, setTenantId] = useState(record?.tenantId || '')
  const [planName, setPlanName] = useState(record?.name ?? '')
  const [customPlanCode, setCustomPlanCode] = useState(null)
  const [operationId] = useState(() => window.crypto.randomUUID())
  const openInvoices = invoices.filter((invoice) => invoice.balanceKopecks > 0)
  const name = company?.name || record?.tenantName || companies.find(({ id }) => id === record?.tenantId)?.name || ''
  const validPlans = plans.filter((plan) => plan.assignable ?? (plan.active && !plans.some((other) => other.code === plan.code && other.version > plan.version)))

  async function run(path, values, success) {
    const result = await mutate(path, 'POST', values)
    if (success) notify(typeof success === 'function' ? success(result) : success)
    close()
  }

  if (type === 'payment-view') return <Dialog title="Поступление" description={record.externalId} onClose={close}>
    <Details data={[
      ['Компания', name], ['ИНН плательщика', record.payerInn], ['Дата', dateLabel(record.occurredAt, true)],
      ['Статус', paymentLabels[record.status] || record.status], ['Сумма', moneyLabel(record.amountKopecks)],
      ['Зачислено', moneyLabel(record.allocatedKopecks)], ['Возвращено', moneyLabel(record.refundedKopecks)],
      ['Остаток', moneyLabel(record.availableKopecks)], ['Назначение платежа', record.description],
    ]} />
  </Dialog>

  if (type === 'refund-view') return <Dialog title="Возврат" description={record.externalId} onClose={close}>
    <Details data={[
      ['Операция', record.externalId], ['Дата', dateLabel(record.occurredAt, true)],
      ['Сумма', moneyLabel(record.amountKopecks)], ['Причина', record.reason],
    ]} />
  </Dialog>

  if (type === 'notification-view') return <Dialog title={record.subject} onClose={close}>
    <Details data={[
      ['Получатель', record.recipient], ['Статус', notifications[record.status] || record.status],
      ['Попытки', String(record.attempts)], ['Создано', dateLabel(record.createdAt, true)],
      ['Отправлено', dateLabel(record.sentAt, true)], ['Последняя ошибка', record.lastError],
    ]} />
  </Dialog>

  if (type === 'plan') return <Dialog title={record ? 'Новая версия тарифа' : 'Новый тариф'} description={record ? record.name : undefined} onClose={close}>
    {record && <Info>Подписки на предыдущих версиях сохраняют свои условия.</Info>}
    <Form cancel={close} showValidationErrors={!record} submitLabel={record ? 'Опубликовать версию' : 'Создать тариф'} submit={(event) => {
      const values = formValues(event)
      if (!record && plans.some(({ code }) => code === values.code)) {
        throw new Error('Этот код уже используется. Укажите другой код для нового тарифа.')
      }
      return run('plans', {
        code: record?.code || values.code, name: values.name, amountKopecks: kopecks(values.amount), intervalMonths: Number(values.intervalMonths),
        graceDays: Number(values.graceDays), active: values.active === 'on', includedLocations: values.includedLocations ? Number(values.includedLocations) : null,
        includedUsers: values.includedUsers ? Number(values.includedUsers) : null, description: values.description, vatLabel: values.vatLabel,
      }, 'Версия тарифа сохранена')
    }}>
      <Field label="Название" name="name" value={planName} onChange={(event) => setPlanName(event.target.value)} maxLength={120} required />
      <Field label="Код тарифа" name="code" value={record?.code ?? customPlanCode ?? codeFromName(planName, planCodeLimit)}
        onChange={(event) => setCustomPlanCode(event.target.value)} maxLength={planCodeLimit} pattern="[a-z0-9][a-z0-9_\-]*"
        autoCapitalize="none" spellCheck={false} disabled={Boolean(record)} required
        hint={record ? undefined : 'Заполняется из названия. Можно изменить.'}
        data-validation-message="Используйте строчные латинские буквы и цифры. Допустимы дефис и подчёркивание." />
      <AmountField defaultValue={record?.amountKopecks} />
      <SelectField label="Период" name="intervalMonths" options={optionsFrom(intervals)} defaultValue={record?.intervalMonths || 1} />
      <Field label="Льготный период, дней" name="graceDays" type="number" min={0} max={90} defaultValue={record?.graceDays ?? 7} required />
      <Field label="НДС в счёте" name="vatLabel" defaultValue={record?.vatLabel} maxLength={80} placeholder="Например, Без НДС" required />
      <Field label="Лимит филиалов" name="includedLocations" type="number" min={1} max={10000} defaultValue={record?.includedLocations} placeholder="Без лимита" />
      <Field label="Лимит сотрудников" name="includedUsers" type="number" min={1} max={100000} defaultValue={record?.includedUsers} placeholder="Без лимита" />
      <TextField label="Описание" name="description" defaultValue={record?.description} maxLength={1000} />
      <label className="pa-check"><input type="checkbox" name="active" defaultChecked={record?.active ?? true} />Доступен для назначения</label>
    </Form>
  </Dialog>

  if (type === 'subscription') return <Dialog title={record ? 'Сменить тариф' : 'Назначить тариф'} description={name} onClose={close}>
    {!validPlans.length ? <Info>Сначала опубликуйте доступную версию в разделе «Тарифы».</Info>
      : <Form cancel={close} submitLabel={record ? 'Сменить тариф' : 'Назначить тариф'} submit={(event) => {
        const { planId, trialDays } = formValues(event)
        return run('subscriptions', { tenantId: company.id, planId, ...(!record && { trialDays: Number(trialDays) }) },
          record ? 'Тариф изменён' : 'Тариф назначен')
      }}>
      <SelectField label="Тариф" name="planId" required full placeholder="Выберите тариф" defaultValue={record?.planId}
        options={validPlans.map((plan) => ({ value: plan.id,
          label: `${plan.name} · v${plan.version} · ${moneyLabel(plan.amountKopecks)} за ${intervals[plan.intervalMonths] || `${plan.intervalMonths} мес.`}` }))} />
      {!record && <Field label="Пробный период, дней" name="trialDays" type="number" min={0} max={90} defaultValue={0} full />}
    </Form>}
  </Dialog>

  if (['extend', 'cancel', 'resume'].includes(type)) {
    const verbs = { extend: 'Временно продлить доступ', cancel: 'Отменить подписку', resume: 'Снять отмену' }
    const currentEnd = [todayValue(), record.accessUntil].filter(Boolean).sort().at(-1)
    const afterCurrentEnd = new Date(Date.parse(currentEnd) + 86_400_000).toISOString().slice(0, 10)
    return <Dialog title={verbs[type]} description={name} onClose={close}>
      <Form cancel={close} submitLabel={verbs[type]} submit={(event) => {
        const { reason, until, immediate } = formValues(event)
        return run(`subscriptions/${record.tenantId}/${type}`, { reason, ...(type === 'extend' ? { until } : {}), ...(type === 'cancel' ? { immediate: immediate === 'on' } : {}) }, 'Подписка обновлена')
      }}>
        {type === 'extend' && <Field name="until" label="Доступ до" type="date" min={afterCurrentEnd} required full />}
        {type === 'cancel' && <label className="pa-check"><input name="immediate" type="checkbox" />Завершить доступ сразу</label>}
        <ReasonField />
      </Form>
    </Dialog>
  }

  if (type === 'invoice') return <Dialog title="Выставить счёт" description={name || undefined} onClose={close}>
    {company && <Details data={[
      ['Плательщик', company.legalName || company.name],
      ['ИНН / КПП', [company.inn, company.kpp].filter(Boolean).join(' / ')],
      ['Юридический адрес', company.legalAddress],
    ]} />}
    {company && <p><a className="pa-button inline" href={`/admin#companies/${company.id}`} onClick={close}>Открыть реквизиты компании</a></p>}
    <Info>Сервис подберёт период по подписке компании. Если счёт за этот период уже есть, сервис покажет его номер.</Info>
    <Form cancel={close} submitLabel="Выставить счёт" submit={(event) =>
      run('invoices', company ? { tenantId: company.id } : formValues(event),
        ({ invoice }) => `Счёт ${invoice.reference} · до ${dateLabel(invoice.periodEnd)}`)}>
      {!company && <CompanySelect companies={companies.filter(({ status }) => status === 'active')} defaultValue={record?.tenantId} />}
    </Form>
  </Dialog>

  if (type === 'invoice-view') return <Dialog title={`Счёт ${record.reference}`} description={name} onClose={close}>
    <Details data={[
      ['Статус', record.overdue ? 'Просрочен' : invoiceStates[record.status] || record.status], ['Выставлен', dateLabel(record.issuedAt)],
      ['Период', `${dateLabel(record.periodStart)} — ${dateLabel(record.periodEnd)}`], ['Срок оплаты', dateLabel(record.dueDate)],
      ['Сумма счёта', moneyLabel(record.amountKopecks)], ['Получено', moneyLabel(record.paidKopecks)],
      ['Остаток к оплате', moneyLabel(record.balanceKopecks)], ['НДС', record.vatLabel],
      ['Поставщик', record.seller?.legalName], ['Плательщик', record.buyer?.legalName || record.tenantName],
      ['Назначение платежа', record.paymentPurpose],
    ]} />
    <div className="pa-form-actions">{downloadable(`/api/platform/invoices/${record.id}/pdf?company=${record.tenantId}`)}<Button onClick={close}>Закрыть</Button></div>
  </Dialog>

  if (type === 'void') return <Dialog title="Аннулировать счёт" description={record.reference} onClose={close}>
    <Form cancel={close} submitLabel="Аннулировать" submit={(event) => run(`invoices/${record.id}/void`, formValues(event), 'Счёт аннулирован')}><ReasonField /></Form>
  </Dialog>

  if (type === 'payment') return <Dialog title="Записать поступление" onClose={close}>
    <Info>Укажите поступление из банковской выписки. Оплата за завершившийся период погашает его задолженность. Для продления выставьте счёт на новый период.</Info>
    <Form cancel={close} submitLabel="Записать оплату" submit={(event) => {
      const { amount, ...values } = formValues(event)
      return run('payments', { ...values, amountKopecks: kopecks(amount) }, ({ invoice }) => {
        if (invoice.balanceKopecks > 0) return `Поступление записано. Остаток ${moneyLabel(invoice.balanceKopecks)}`
        return invoice.periodEnded ? 'Поступление записано за завершившийся период' : 'Поступление записано. Счёт оплачен'
      })
    }}>
      <InvoiceSelect invoices={openInvoices} defaultValue={record?.id} />
      <Field name="externalId" label="ID операции в выписке" required maxLength={160} />
      <Field name="occurredAt" label="Дата поступления" type="date" defaultValue={todayValue()} max={todayValue()} required />
      <AmountField defaultValue={record?.balanceKopecks} />
      <Field name="payerInn" label="ИНН плательщика" inputMode="numeric" pattern="[0-9]{10}|[0-9]{12}" maxLength={12} />
      <TextField name="description" label="Назначение платежа" maxLength={500} />
      <ReasonField />
    </Form>
  </Dialog>

  if (type === 'import') return <Dialog title="Импорт банковской выписки" onClose={close}>
    <Info>CSV с заголовками externalId;occurredAt;amount;currency;payerInn;description. Сумма в рублях, валюта RUB. Повторные операции пропускаются.</Info>
    <Form cancel={close} submitLabel="Импортировать" submit={async (event) => {
      const values = new FormData(event.currentTarget)
      const file = values.get('file')
      const csv = file?.size ? await file.text() : String(values.get('csv') || '')
      if (!csv.trim()) throw new Error('Выберите файл или вставьте содержимое CSV.')
      await run('payments/import', { csv }, (result) => `Импортировано ${result.imported ?? 0} · сверено ${result.matched ?? 0} · без счёта ${result.unmatched ?? 0} · дублей ${result.duplicates ?? 0}`)
    }}>
      <Field name="file" type="file" label="Файл выписки" accept=".csv,text/csv" full />
      <TextField name="csv" label="Или вставьте CSV" maxLength={240000} />
    </Form>
  </Dialog>

  if (type === 'allocate') return <Dialog title="Зачислить оплату на счёт" description={record.externalId} onClose={close}>
    <Info>Доступно к зачислению {moneyLabel(record.availableKopecks)}.</Info>
    <Form cancel={close} submitLabel="Зачислить" submit={(event) => {
      const { amount, ...values } = formValues(event)
      return run(`payments/${record.id}/allocate`, { ...values, operationId, ...(amount ? { amountKopecks: kopecks(amount) } : {}) }, 'Платёж сопоставлен со счётом')
    }}>
      <InvoiceSelect invoices={openInvoices.filter(({ tenantId: invoiceTenant }) => !record.tenantId || invoiceTenant === record.tenantId)} />
      <AmountField required={false} label="Сумма, ₽ · пустое поле зачисляет доступный остаток" /><ReasonField />
    </Form>
  </Dialog>

  if (type === 'refund') return <Dialog title="Зафиксировать возврат" description={record.externalId} onClose={close}>
    <Info>Используйте ID операции возврата из выписки. Эта запись сама по себе не отправляет деньги.</Info>
    <Form cancel={close} submitLabel="Записать возврат" submit={(event) => {
      const { amount, invoiceId, ...values } = formValues(event)
      return run(`payments/${record.id}/refund`, { ...values, amountKopecks: kopecks(amount), ...(invoiceId ? { invoiceId } : {}) }, 'Возврат записан')
    }}>
      <Field name="externalId" label="ID операции возврата" required maxLength={160} />
      <Field name="occurredAt" label="Дата возврата" type="date" defaultValue={todayValue()} required />
      <AmountField /><InvoiceSelect invoices={invoices.filter((invoice) => record.allocations?.some(({ invoiceId }) => invoiceId === invoice.id))} required={false} />
      <ReasonField />
    </Form>
  </Dialog>

  if (type === 'document') return <Dialog title="Загрузить документ" onClose={close}>
    <Form cancel={close} submitLabel="Опубликовать" submit={async (event) => {
      const { file, invoiceId, ...values } = formValues(event)
      if (!file?.size || file.size > 600 * 1024) throw new Error('Выберите PDF-файл размером до 600 КБ.')
      await run('documents', { ...values, tenantId, ...(invoiceId ? { invoiceId } : {}), fileName: file.name, contentBase64: await toBase64(file) }, 'Документ доступен компании')
    }}>
      <Field label="Компания" full><select className="pa-input" name="tenantId" value={tenantId} onChange={(event) => setTenantId(event.target.value)} required>
        <option value="">Выберите компанию</option>
        {companies.filter(({ status }) => status !== 'archived').map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
      </select></Field>
      <InvoiceSelect key={tenantId} invoices={invoices.filter(({ tenantId: invoiceTenant }) => invoiceTenant === tenantId)} required={false} />
      <SelectField name="kind" label="Вид документа" options={optionsFrom(documents)} defaultValue="act" required />
      <Field name="number" label="Номер" maxLength={80} required />
      <Field name="documentDate" label="Дата документа" type="date" defaultValue={todayValue()} required />
      <Field name="file" label="Файл PDF" type="file" accept=".pdf,application/pdf" hint="До 600 КБ." required full />
    </Form>
  </Dialog>

  if (type === 'revoke-document') return <Dialog title="Отозвать документ" description={record.number} onClose={close}>
    <Form cancel={close} submitLabel="Отозвать" submit={(event) => run(`documents/${record.id}/revoke`, formValues(event), 'Документ отозван')}><ReasonField /></Form>
  </Dialog>

  return <Dialog title="Повторить отправку" description={record.subject} onClose={close}>
    <Details data={[[ 'Получатель', record.recipient ], [ 'Последняя ошибка', record.lastError ]]} />
    <Form cancel={close} submitLabel="Поставить в очередь" submit={() => run(`notifications/${record.id}/retry`, {}, 'Письмо поставлено в очередь')} />
  </Dialog>
}

function Seller({ data, user, mutate }) {
  return <Panel title="Реквизиты поставщика" description="Используются для новых счетов на оплату сервиса">
    <div className="pa-section-form">{user.platformRole === 'owner' ?
      <Form submitLabel="Сохранить реквизиты" submit={(event) => mutate('settings', 'PUT', { seller: formValues(event) }, 'Реквизиты сохранены')}>
        {sellerFields.map(([key, label]) => <Field key={key} label={label} name={key} type={key === 'email' ? 'email' : 'text'} defaultValue={data.seller?.[key]} />)}
      </Form>
      : <Details data={sellerFields.map(([key, label]) => [label, data.seller?.[key]])} />}
    </div>
  </Panel>
}

export function CompanySubscription({ company, canWrite, ensureSession, notify }) {
  const path = `subscriptions/${company.id}`
  const state = useAdminResources(canWrite ? [path, 'plans'] : [path], ensureSession)
  const [dialog, setDialog] = useState(null)
  if (!state.data || state.error) return <LoadState error={state.error} onRetry={state.reload} />

  const subscription = state.data[path].subscription
  const plans = state.data.plans?.plans || []
  const status = subscription?.status || 'unconfigured'
  const maySetPlan = canWrite && (subscription || company.status === 'active')
  const open = (type) => setDialog({ type, record: subscription })

  async function mutate(path, method, values) {
    try {
      const result = await platformRequest(path, method, values)
      state.reload()
      return result
    } catch (error) {
      if (error.status === 401) ensureSession()
      throw error
    }
  }

  return <>
    <Panel title="Тариф и подписка" action={<Status value={status} labels={subscriptionLabels} />}>
      <div className="pa-section-form pa-subscription-content">
        {subscription ? <Details data={[
          ['Тариф', subscription.planName], ['Пробный период до', dateLabel(subscription.trialUntil)],
          ['Оплачено до', dateLabel(subscription.paidThrough)], ['Доступ до', dateLabel(subscription.accessUntil)],
          ...(subscription.graceUntil > subscription.accessUntil ? [['Льготный период до', dateLabel(subscription.graceUntil)]] : []),
          ...(subscription.cancelAt ? [['Дата отмены', dateLabel(subscription.cancelAt)]] : []),
          ['Лимит филиалов', subscription.branchLimit ?? 'Без лимита'],
          ['Лимит сотрудников', subscription.seatLimit ?? 'Без лимита'],
        ]} /> : <p className="pa-info">Тариф компании ещё не назначен.</p>}
        {maySetPlan && <div className="pa-inline">
          <Button variant="primary" icon="layers" onClick={() => open('subscription')}>{subscription ? 'Сменить тариф' : 'Назначить тариф'}</Button>
          {subscription && <>
            {!subscription.cancelAt && <Button onClick={() => open('extend')}>Продлить</Button>}
            {!subscription.cancelAt && company.status === 'active' && <Button onClick={() => open('invoice')}>Выставить счёт</Button>}
            <Button onClick={() => open(subscription.cancelAt ? 'resume' : 'cancel')}>{subscription.cancelAt ? 'Возобновить' : 'Отменить подписку'}</Button>
          </>}
        </div>}
      </div>
    </Panel>
    {dialog && <BillingDialog key={dialog.type} dialog={dialog} company={company} close={() => setDialog(null)}
      mutate={mutate} notify={notify} data={{ companies: [], invoices: [], plans }} />}
  </>
}

export function BillingPage({ page, detail, user, ensureSession, notify }) {
  const tab = detail === 'payments-unmatched' ? 'payments' : ['payments', 'refunds', 'documents'].includes(detail) ? detail : 'invoices'
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState({ outstanding: 'outstanding', 'payments-unmatched': 'unmatched' }[detail] || '')
  const [dialog, setDialog] = useState(null)
  const section = page === 'invoices' ? tab : page
  const paths = page === 'invoices' ? ['invoices', 'payments', 'documents', 'companies'] : page === 'notifications' ? ['announcements', 'notifications', 'settings', 'companies'] : [page]
  const state = useAdminResources(paths, ensureSession)
  const reloadNotifications = state.reload
  useEffect(() => {
    if (section !== 'notifications') return undefined
    const source = typeof EventSource === 'function' ? new EventSource('/api/platform/announcements/stream') : null
    source?.addEventListener('announcements', reloadNotifications)
    const refreshVisible = () => { if (document.visibilityState === 'visible') reloadNotifications() }
    const timer = window.setInterval(refreshVisible, 15_000)
    window.addEventListener('focus', refreshVisible)
    return () => { source?.close(); window.clearInterval(timer); window.removeEventListener('focus', refreshVisible) }
  }, [section, reloadNotifications])
  const canWrite = ['owner', 'finance'].includes(user.platformRole)
  const data = state.data || {}
  const plans = data.plans?.plans || []
  const invoices = data.invoices?.invoices || []
  const companies = Array.isArray(data.companies) ? data.companies : data.companies?.companies || []
  const open = (type, record = null) => setDialog({ type, record })
  const close = () => setDialog(null)
  const switchTab = (next) => { window.location.hash = next === 'invoices' ? 'invoices' : `invoices/${next}` }
  const companyName = (tenantId) => companies.find(({ id }) => id === tenantId)?.name || '—'

  async function mutate(path, method, values, notice) {
    try {
      const result = await platformRequest(path, method, values)
      state.reload()
      if (notice) notify(notice)
      return result
    } catch (error) {
      if (error.status === 401) ensureSession()
      throw error
    }
  }

  const [title, description] = pageMeta[page] || []
  const filterProps = { query, setQuery, filter, setFilter }
  const headings = {
    plans: ['plan', 'Добавить тариф'], invoices: ['invoice', 'Выставить счёт'],
    payments: ['payment', 'Записать оплату'], documents: ['document', 'Загрузить документ'],
  }
  const primaryAction = headings[section]

  if (page === 'settings') return state.error || !state.data ? <LoadState error={state.error} onRetry={state.reload} /> : <Seller user={user} data={data.settings} mutate={mutate} />

  return <>
    <PageHeading title={title} description={description}>
      {section === 'payments' && canWrite && <Button icon="download" disabled={!state.data || Boolean(state.error)} onClick={() => open('import')}>Импорт выписки</Button>}
      {primaryAction && canWrite && <Button variant="primary" icon="plus" disabled={!state.data || Boolean(state.error)} onClick={() => open(primaryAction[0])}>{primaryAction[1]}</Button>}
    </PageHeading>
    <BillingTabs page={page} tab={tab} setTab={switchTab} />
    {state.error || !state.data ? <LoadState error={state.error} onRetry={state.reload} /> : <>
      {section === 'plans' && <PlanCards plans={plans} canWrite={canWrite} onEdit={(plan) => open('plan', plan)} />}
      {section === 'invoices' && <Panel>
        <FilterBar {...filterProps} placeholder="Номер счёта или компания" labels={{ outstanding: 'Есть остаток к оплате', open: invoiceStates.open, paid: invoiceStates.paid, partial: invoiceStates.partial, overdue: invoiceStates.overdue, void: invoiceStates.void }} />
        <Table key={`${query}:${filter}`} rowKey={stringKey} rows={invoices.filter((row) => (!filter || row.status === filter || (filter === 'overdue' && row.overdue) || (filter === 'outstanding' && row.balanceKopecks > 0)) && matchesFilter(row, query, ['reference', 'tenantName']))} empty="Счетов по этому запросу нет" columns={[
          { key: 'reference', label: 'Счёт', render: (row) => <RowButton aria-label={`Открыть счёт ${row.reference}`} onClick={() => open('invoice-view', row)}>{row.reference}</RowButton> },
          { key: 'tenantName', label: 'Компания' },
          { key: 'status', label: 'Статус', render: (row) => <Status value={row.overdue ? 'overdue' : row.status} labels={invoiceStates} /> },
          { key: 'amountKopecks', label: 'Сумма', numeric: true, render: (row) => <CellTitle title={moneyLabel(row.amountKopecks)} detail={row.balanceKopecks ? `Остаток ${moneyLabel(row.balanceKopecks)}` : ''} /> },
          { key: 'period', label: 'Период', render: (row) => <CellTitle title={`${dateLabel(row.periodStart)} — ${dateLabel(row.periodEnd)}`}
            detail={row.periodEnded ? 'Период завершён' : ''} /> },
          { key: 'dueDate', label: 'Срок оплаты', render: (row) => dateLabel(row.dueDate) },
          { key: 'actions', label: 'Действия', last: true, render: (row) => <div className="pa-inline">
            {downloadable(`/api/platform/invoices/${row.id}/pdf?company=${row.tenantId}`)}
            {canWrite && row.balanceKopecks > 0 && <Button variant="inline" onClick={() => open('payment', row)}>Оплата</Button>}
            {canWrite && row.status === 'open' && <Button variant="inline" onClick={() => open('void', row)}>Аннулировать</Button>}
          </div> },
        ]} />
      </Panel>}
      {section === 'payments' && <Panel>
        <FilterBar {...filterProps} placeholder="Операция, назначение или ИНН" labels={{ unmatched: paymentLabels.unmatched, allocated: paymentLabels.allocated, credit: paymentLabels.credit, refunded: paymentLabels.refunded }} />
        <Table key={`${query}:${filter}`} rowKey={stringKey} rows={(data.payments?.payments || []).filter((row) => (!filter || row.status === filter) && matchesFilter(row, query, ['externalId', 'payerInn', 'description']))} empty="Поступлений по этому запросу нет" columns={[
          { key: 'externalId', label: 'Операция', render: (row) => <>
            <RowButton aria-label={`Открыть поступление ${row.externalId}`} onClick={() => open('payment-view', row)}>{row.externalId}</RowButton>
            <small>{dateLabel(row.occurredAt)}</small>
          </> },
          { key: 'tenantId', label: 'Компания', render: (row) => <CellTitle title={companyName(row.tenantId)} detail={row.payerInn ? `ИНН ${row.payerInn}` : ''} /> },
          { key: 'status', label: 'Статус', render: (row) => <Status value={row.status} labels={paymentLabels} /> },
          { key: 'amountKopecks', label: 'Сумма', numeric: true, render: (row) => <CellTitle title={moneyLabel(row.amountKopecks)} detail={row.availableKopecks ? `Доступно ${moneyLabel(row.availableKopecks)}` : ''} /> },
          ...(canWrite ? [{ key: 'actions', label: 'Действия', last: true, render: (row) => <div className="pa-inline">
            {row.availableKopecks > 0 && <Button variant="inline" onClick={() => open('allocate', row)}>Сверить</Button>}
            {row.refundedKopecks < row.amountKopecks && <Button variant="inline" onClick={() => open('refund', row)}>Возврат</Button>}
          </div> }] : []),
        ]} />
      </Panel>}
      {section === 'refunds' && <Panel>
        <FilterBar {...filterProps} placeholder="Номер операции или причина" />
        <Table key={query} rowKey={stringKey} rows={(data.payments?.refunds || []).filter((row) => matchesFilter(row, query, ['externalId', 'reason']))} empty="Возвратов по этому запросу нет" columns={[
          { key: 'externalId', label: 'Операция', render: (row) => <RowButton aria-label={`Открыть возврат ${row.externalId}`}
            onClick={() => open('refund-view', row)}>{row.externalId}</RowButton> },
          { key: 'occurredAt', label: 'Дата', render: (row) => dateLabel(row.occurredAt) },
          { key: 'amountKopecks', label: 'Сумма', numeric: true, render: (row) => moneyLabel(row.amountKopecks) },
          { key: 'reason', label: 'Причина' },
        ]} />
      </Panel>}
      {section === 'documents' && <Panel>
        <FilterBar {...filterProps} placeholder="Номер документа или компания" />
        <Table key={query} rowKey={stringKey} rows={(data.documents?.documents || []).filter((row) => matchesFilter(row, query, ['number', 'tenantName', 'fileName']))} empty="Документов по этому запросу нет" columns={[
          { key: 'number', label: 'Документ', render: (row) => <CellTitle title={`${documents[row.kind] || row.kind} № ${row.number}`} detail={row.fileName} /> },
          { key: 'tenantName', label: 'Компания' },
          { key: 'documentDate', label: 'Дата', render: (row) => dateLabel(row.documentDate) },
          { key: 'status', label: 'Статус', render: (row) => <Status value={row.revokedAt ? 'revoked' : 'active'} labels={{ active: 'Опубликован', revoked: 'Отозван' }} /> },
          { key: 'actions', label: 'Действия', last: true, render: (row) => <div className="pa-inline">
            {downloadable(`/api/platform/documents/${row.id}/pdf?company=${row.tenantId}`, `Открыть документ ${row.number} в PDF`)}
            {canWrite && !row.revokedAt && <Button variant="inline" onClick={() => open('revoke-document', row)}>Отозвать</Button>}
          </div> },
        ]} />
      </Panel>}
      {section === 'notifications' && canWrite && <PlatformAnnouncements announcements={data.announcements?.announcements ?? []}
        companies={companies} onNew={() => open('announcement')} />}
      {section === 'notifications' && <Panel title="История доставки писем" action={<Status value={data.settings?.deliveryConfigured ? 'active' : 'pending'} labels={{ ...companyStates, active: 'Почта подключена', pending: 'Почта не подключена' }} />}>
        <FilterBar {...filterProps} placeholder="Тема или email получателя" labels={{ queued: notifications.queued, failed: notifications.failed, sent: notifications.sent, skipped: notifications.skipped }} />
        <Table key={`${query}:${filter}`} rowKey={stringKey} rows={(data.notifications?.notifications || []).filter((row) => (!filter || row.status === filter) && matchesFilter(row, query, ['subject', 'recipient']))} empty="Уведомлений по этому запросу нет" columns={[
          { key: 'subject', label: 'Письмо', render: (row) => <>
            <RowButton aria-label={`Открыть письмо ${row.subject}`} onClick={() => open('notification-view', row)}>{row.subject}</RowButton>
            <small>{row.recipient}</small>
          </> },
          { key: 'createdAt', label: 'Создано', render: (row) => dateLabel(row.createdAt, true) },
          { key: 'status', label: 'Статус', render: (row) => <Status value={row.status} labels={notifications} /> },
          { key: 'attempts', label: 'Попытки', render: (row) => <CellTitle title={String(row.attempts)} detail={row.lastError} /> },
          { key: 'actions', label: 'Действия', last: true, render: (row) => ['failed', 'queued'].includes(row.status) && <Button variant="inline" onClick={() => open('retry', row)}>Повторить</Button> },
        ]} />
      </Panel>}
    </>}
    {dialog?.type === 'announcement' ? <AnnouncementDialog companies={companies} close={close} mutate={mutate} />
      : dialog && <BillingDialog key={dialog.type} dialog={dialog} close={close} mutate={mutate} notify={notify} data={{ companies, invoices, plans }} />}
  </>
}
