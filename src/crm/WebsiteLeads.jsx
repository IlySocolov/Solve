import { useCallback, useEffect, useId, useRef, useState } from 'react'
import CrmLoading from '../components/CrmLoading.jsx'
import CrmSelect from '../components/CrmSelect.jsx'
import Icon from '../components/Icon.jsx'
import { api, shortDate } from './data.js'
import './branch-plugin-settings.css'
import './website-leads.css'

const endpoint = '/website-leads'
const webhooksEndpoint = `${endpoint}/settings/webhooks`
const leadStatuses = { new: 'Новая', in_progress: 'В работе', closed: 'Закрыта' }
const providers = { tilda: 'Тильда', webhook: 'Универсальный вебхук' }
const webhookFields = [['name', 'Имя'], ['phone', 'Телефон'], ['email', 'Электронная почта'],
  ['message', 'Комментарий'], ['eventId', 'Идентификатор заявки']]
const webhookKeyHeader = 'X-Solve-Webhook-Key'
const queueRefreshInterval = 5_000

function CopyField({ label, value, button, onCopy }) {
  return <div className="crm-website-leads-copy">
    <label className="branch-plugin-field">{label}
      <input readOnly value={value} spellCheck={false} onFocus={event => event.currentTarget.select()} />
    </label>
    <button type="button" className="btn ghost" onClick={() => onCopy(value)}>{button}</button>
  </div>
}

function WebhookInstructions({ provider, open }) {
  return <details className="crm-website-leads-disclosure" open={open || undefined}>
    <summary>{provider === 'tilda' ? 'Подключение в Тильде' : 'Подключение сайта'}<Icon name="chevDown" size={17} /></summary>
    {provider === 'tilda' ? <>
      <ol>
        <li>В Тильде откройте «Настройки сайта → Формы → Webhook» и вставьте URL вебхука.</li>
        <li>В настройках ключа выберите передачу в заголовке (API Method), укажите <code>{webhookKeyHeader}</code> в API Name и вставьте ключ в API Key.</li>
        <li>В «Контенте» блока каждой нужной формы отметьте созданный Webhook и опубликуйте страницу заново.</li>
      </ol>
      <p><a href="https://help-ru.tilda.cc/forms/webhook" target="_blank" rel="noreferrer">Инструкция Тильды</a></p>
    </> : <p>Настройте отправку формы методом POST по HTTPS на URL вебхука. Передавайте поля в JSON или как данные формы, а ключ в заголовке <code>{webhookKeyHeader}</code>. Если платформа не умеет задавать заголовки, используйте серверный обработчик.</p>}
    <p>Проверьте подключение заявкой с телефоном или электронной почтой. Она появится в списке заявок этого филиала.</p>
  </details>
}

function WebhookCard({ webhook, secret, busy, onCopy, onSave, onToggle, onRotate, onHideSecret }) {
  const [confirmRotation, setConfirmRotation] = useState(false)
  const fields = webhook.fields ?? {}
  const formRevision = JSON.stringify([webhook.name, ...webhookFields.map(([key]) => fields[key])])
  const url = window.location.origin + webhook.path

  function save(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    onSave({
      name: form.get('siteName'),
      fields: Object.fromEntries(webhookFields.map(([key]) => [key, form.get(key)])),
    })
  }

  async function rotate() {
    if (await onRotate()) setConfirmRotation(false)
  }

  return <article className="crm-panel crm-website-leads-panel crm-website-leads-connection">
    <header>
      <div>
        <h3>{webhook.name}</h3>
        <p>{providers[webhook.provider]}</p>
      </div>
      <span className="branch-plugin-status" data-status={webhook.active ? 'ready' : 'disabled'}>
        {webhook.active ? 'Включён' : 'Отключён'}
      </span>
    </header>
    {webhook.lastReceivedAt
      ? <p>Последняя заявка · <time dateTime={webhook.lastReceivedAt}>{shortDate(webhook.lastReceivedAt)}</time></p>
      : <p>Заявок пока нет.</p>}
    <CopyField label="URL вебхука" value={url} button="Скопировать URL" onCopy={onCopy} />
    {secret && <div className="crm-website-leads-secret">
      <CopyField label="Ключ вебхука" value={secret} button="Скопировать ключ" onCopy={onCopy} />
      <p>Сохраните ключ сейчас. Он показывается при создании или замене.</p>
      <button type="button" className="btn ghost" onClick={onHideSecret}>Скрыть ключ</button>
    </div>}
    <WebhookInstructions provider={webhook.provider} open={Boolean(secret)} />
    <details className="crm-website-leads-disclosure">
      <summary>Название и поля формы<Icon name="chevDown" size={17} /></summary>
      <form className="crm-website-leads-field-form" key={formRevision} onSubmit={save}>
        <label className="branch-plugin-field">Название сайта
          <input name="siteName" defaultValue={webhook.name} maxLength={100} required disabled={busy} />
        </label>
        <p>Укажите имена полей вашей формы. Для вложенных полей JSON используйте путь с точкой, например <code>payload.phone</code>.</p>
        <div className="crm-website-leads-field-grid">
          {webhookFields.map(([key, label]) => <label className="branch-plugin-field" key={key}>{label}
            <input name={key} defaultValue={fields[key]} maxLength={100} spellCheck={false} disabled={busy} />
          </label>)}
        </div>
        <button type="submit" className="btn solid" disabled={busy}>Сохранить</button>
      </form>
    </details>
    <div className="crm-website-leads-actions">
      <button type="button" className="btn ghost" disabled={busy} onClick={onToggle}>
        {webhook.active ? 'Отключить' : 'Включить'}
      </button>
      {!confirmRotation && <button type="button" className="btn ghost" disabled={busy} onClick={() => setConfirmRotation(true)}>Заменить ключ</button>}
    </div>
    {confirmRotation && <div className="crm-website-leads-confirm">
      <p>После замены ключа обновите его в настройках отправителя.</p>
      <div className="crm-website-leads-actions">
        <button type="button" className="btn solid" disabled={busy} onClick={rotate}>Подтвердить замену</button>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => setConfirmRotation(false)}>Отмена</button>
      </div>
    </div>}
  </article>
}

function LeadSettings({ onOpenQueue }) {
  const [settings, setSettings] = useState(null)
  const [revision, setRevision] = useState(0)
  const [working, setWorking] = useState('')
  const [feedback, setFeedback] = useState({})
  const [secrets, setSecrets] = useState({})
  const active = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    api(`${endpoint}/settings`, { signal: controller.signal, cache: 'no-store' }).then(setSettings)
      .catch(error => { if (!controller.signal.aborted) setFeedback({ error: error.message }) })
    return () => controller.abort()
  }, [revision])

  async function perform(action, request) {
    if (active.current) return
    active.current = true
    setWorking(action)
    setFeedback({})
    try {
      await request()
      return true
    } catch (error) {
      setFeedback({ error: error.message })
      return false
    } finally {
      active.current = false
      setWorking('')
    }
  }

  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value)
      setFeedback({ status: 'Скопировано.' })
    } catch {
      setFeedback({ error: 'Выделите значение в поле и скопируйте вручную.' })
    }
  }

  function rememberWebhook({ webhook, secret }) {
    setSettings(current => {
      const sources = current.webhooks ?? []
      const webhooks = sources.some(({ id }) => id === webhook.id)
        ? sources.map(source => source.id === webhook.id ? webhook : source)
        : [...sources, webhook]
      return { ...current, webhooks }
    })
    if (secret) setSecrets(current => ({ ...current, [webhook.id]: secret }))
  }

  function addWebhook(event) {
    event.preventDefault()
    const form = event.currentTarget
    const { name, provider } = Object.fromEntries(new FormData(form))
    void perform('add-webhook', async () => {
      rememberWebhook(await api(webhooksEndpoint, { method: 'POST', body: { name, provider } }))
      form.reset()
      setFeedback({ status: 'Адрес вебхука создан.' })
    })
  }

  function updateWebhook(webhook, body, status) {
    return perform(webhook.id, async () => {
      rememberWebhook(await api(`${webhooksEndpoint}/${encodeURIComponent(webhook.id)}`, { method: 'PATCH', body }))
      setFeedback({ status })
    })
  }

  function rotateWebhook(webhook) {
    return perform(webhook.id, async () => {
      rememberWebhook(await api(`${webhooksEndpoint}/${encodeURIComponent(webhook.id)}/rotate-key`, { method: 'POST', body: {} }))
      setFeedback({ status: 'Ключ заменён.' })
    })
  }

  function hideSecret(id) {
    setSecrets(current => {
      const next = { ...current }
      delete next[id]
      return next
    })
  }

  return <section className="crm-website-leads" aria-label="Настройки заявок с сайта">
    <header className="crm-service-page-heading crm-website-leads-heading">
      <h1>Заявки с сайта</h1>
      {onOpenQueue && <button type="button" className="btn ghost" onClick={onOpenQueue}>Открыть заявки</button>}
    </header>
    {feedback.error && <p className="crm-website-leads-feedback" role="alert">{feedback.error}</p>}
    {feedback.status && <p className="crm-website-leads-feedback" role="status">{feedback.status}</p>}
    {!settings && (feedback.error
      ? <button type="button" className="btn ghost" onClick={() => { setFeedback({}); setRevision(value => value + 1) }}>Повторить загрузку</button>
      : <CrmLoading mode="inline" label="Загрузка настроек сайта" />)}
    {settings && <>
      <form className="crm-panel crm-website-leads-panel" onSubmit={addWebhook}>
        <h2>Подключить сайт</h2>
        <div className="crm-website-leads-create-fields">
          <label className="branch-plugin-field">Платформа
            <CrmSelect name="provider" defaultValue="tilda" disabled={Boolean(working)}>
              {Object.entries(providers).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </CrmSelect>
          </label>
          <label className="branch-plugin-field">Название сайта
            <input name="name" maxLength={100} required disabled={Boolean(working)} />
          </label>
          <button type="submit" className="btn solid" disabled={Boolean(working)}>{working === 'add-webhook' ? 'Подключаем…' : 'Подключить'}</button>
        </div>
      </form>
      {Boolean(settings.webhooks?.length) && <section className="crm-website-leads" aria-label="Подключённые сайты">
        <header className="crm-website-leads-heading">
          <h2>Подключённые сайты</h2>
          <button type="button" className="btn ghost" disabled={Boolean(working)} onClick={() => perform('refresh', async () => {
            setSettings(await api(`${endpoint}/settings`, { cache: 'no-store' }))
          })}><Icon name="refresh" size={17} />Обновить</button>
        </header>
        {settings.webhooks.map(webhook => <WebhookCard key={webhook.id} webhook={webhook} secret={secrets[webhook.id]}
          busy={Boolean(working)} onCopy={copy} onHideSecret={() => hideSecret(webhook.id)}
          onSave={body => updateWebhook(webhook, body, 'Настройки подключения сохранены.')}
          onToggle={() => updateWebhook(webhook, { active: !webhook.active }, 'Статус подключения обновлён.')}
          onRotate={() => rotateWebhook(webhook)} />)}
      </section>}
    </>}
  </section>
}

function LeadActions({ lead, onUpdate, pending }) {
  const [closing, setClosing] = useState(false)

  async function close(event) {
    event.preventDefault()
    const closeReason = new FormData(event.currentTarget).get('closeReason')
    if (await onUpdate(lead, 'closed', closeReason)) setClosing(false)
  }

  return closing ? <form onSubmit={close} className="crm-website-leads-close">
    <label className="branch-plugin-field">Причина закрытия
      <input name="closeReason" maxLength={300} disabled={pending} required />
    </label>
    <div className="crm-website-leads-actions">
      <button type="submit" className="btn solid" disabled={pending}>Закрыть заявку</button>
      <button type="button" className="btn ghost" disabled={pending} onClick={() => setClosing(false)}>Отмена</button>
    </div>
  </form> : <div className="crm-website-leads-actions">
    {lead.status !== 'in_progress' && <button type="button" className="btn ghost" disabled={pending}
      onClick={() => onUpdate(lead, 'in_progress')}>{lead.status === 'closed' ? 'Вернуть в работу' : 'Взять в работу'}</button>}
    {lead.status !== 'closed' && <button type="button" className="btn ghost" disabled={pending} onClick={() => setClosing(true)}>Закрыть заявку</button>}
  </div>
}

function LeadCard({ lead, current, onOpen, onUpdate, pending, canWrite }) {
  const title = lead.name || lead.phone || lead.email || 'Заявка с сайта'

  return <article className="crm-panel crm-website-leads-card" aria-current={current || undefined}>
    <header>
      <h2><button className="crm-website-leads-card-open" type="button" aria-haspopup="dialog" aria-label={`Открыть заявку «${title}»`}
        onClick={() => onOpen(lead.id)}>{title}<Icon name="chevRight" size={17} /></button></h2>
      <span className="crm-website-leads-stage" data-status={lead.status}>{leadStatuses[lead.status]}</span>
    </header>
    <p>{lead.test ? 'Тестовая заявка · ' : ''}{lead.sourceName} · <time dateTime={lead.createdAt}>{shortDate(lead.createdAt)}</time></p>
    {lead.phone && lead.phone !== title && <p>{lead.phone}</p>}
    {lead.email && lead.email !== title && <p>{lead.email}</p>}
    {lead.message && <p className="crm-website-leads-message">{lead.message}</p>}
    {lead.closeReason && <p className="crm-website-leads-message">Причина закрытия · {lead.closeReason}</p>}
    {canWrite && <LeadActions lead={lead} onUpdate={onUpdate} pending={pending} />}
  </article>
}

function LeadDialog({ id, lead, onReceive, onViewed, onClose, onUpdate, pending, canWrite, actionError }) {
  const dialog = useRef(null)
  const titleId = useId()
  const [detail, setDetail] = useState(null)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => { if (element.open) element.close() }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    api(`${endpoint}/${encodeURIComponent(id)}`, { signal: controller.signal, cache: 'no-store' }).then(response => {
      if (controller.signal.aborted) return
      const { fields, ...summary } = response.lead ?? response
      if (summary.id !== id) throw new Error('Не удалось загрузить заявку.')
      setDetail({ summary, fields: Array.isArray(fields) ? fields : [] })
      onReceive(summary)
      onViewed?.(id)
    }).catch(reason => { if (!controller.signal.aborted) setError(reason.message) })
    return () => controller.abort()
  }, [id, onReceive, onViewed, revision])

  const visibleLead = lead && (!detail || lead.version >= detail.summary.version) ? lead : detail?.summary
  const fields = detail?.fields ?? []

  function dismiss() {
    dialog.current.close()
    onClose()
  }

  return <dialog ref={dialog} className="crm-client-dialog crm-website-leads-dialog" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); dismiss() }}
    onClick={event => { if (event.target === event.currentTarget) dismiss() }}>
    <div className="crm-panel crm-client-dialog-content crm-website-leads-detail">
      <header className="crm-panel-heading">
        <h2 id={titleId}>Заявка с сайта</h2>
        <button type="button" className="btn ghost crm-icon-control" aria-label="Закрыть окно заявки" onClick={dismiss} autoFocus>
          <Icon name="close" size={18} />
        </button>
      </header>
      {visibleLead && <>
        <div className="crm-website-leads-detail-summary">
          <p>{visibleLead.test ? 'Тестовая заявка · ' : ''}{visibleLead.sourceName} · <time dateTime={visibleLead.createdAt}>{shortDate(visibleLead.createdAt)}</time></p>
          <span className="crm-website-leads-stage" data-status={visibleLead.status}>{leadStatuses[visibleLead.status]}</span>
        </div>
        <dl className="crm-website-leads-detail-fields">
          {[
            ['Имя', visibleLead.name], ['Телефон', visibleLead.phone], ['Электронная почта', visibleLead.email],
            ['Комментарий', visibleLead.message], ['Причина закрытия', visibleLead.closeReason],
          ].filter(([, value]) => value).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
        </dl>
      </>}
      {!detail && (error ? <div className="crm-website-leads-retry">
        <p className="crm-website-leads-feedback" role="alert">{error}</p>
        <button type="button" className="btn ghost" onClick={() => { setError(''); setRevision(value => value + 1) }}>Повторить загрузку</button>
      </div> : <CrmLoading mode="inline" label="Загрузка заявки" />)}
      {fields.length > 0 && <section className="crm-website-leads-detail-form">
        <h3>Данные формы</h3>
        <dl className="crm-website-leads-detail-fields">
          {fields.map(({ name, value }, index) => <div key={`${name}:${index}`}><dt>{name}</dt><dd>{value === '' ? '—' : value}</dd></div>)}
        </dl>
      </section>}
      {actionError && <p className="crm-website-leads-feedback" role="alert">{actionError}</p>}
      {canWrite && visibleLead && <LeadActions lead={visibleLead} onUpdate={onUpdate} pending={pending} />}
    </div>
  </dialog>
}

function mergeLeads(saved, incoming) {
  const leads = new Map(saved.map(lead => [lead.id, lead]))
  for (const lead of incoming) {
    const previous = leads.get(lead.id)
    if (!previous || lead.version >= previous.version) leads.set(lead.id, lead)
  }
  return [...leads.values()].sort((first, second) =>
    second.createdAt.localeCompare(first.createdAt) || (first.id < second.id ? 1 : -1))
}

function nextLeadPage(page) {
  return page.hasMore ? page.leads.at(-1)?.id : null
}

function LeadQueue({ enabled, canManage, canWrite, openRequest, onLeadViewed, onLeadDismissed, onOpenSettings }) {
  const [result, setResult] = useState(null)
  const [revision, setRevision] = useState(0)
  const [filter, setFilter] = useState('all')
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const [selection, setSelection] = useState(null)
  const active = useRef(false)
  const leadId = openRequest?.id
  const openedId = selection?.request === openRequest ? selection?.id : leadId

  const rememberLead = useCallback(lead => setResult(current => ({
    ...current, leads: mergeLeads(current?.leads ?? [], [lead]),
  })), [])

  useEffect(() => {
    const controller = new AbortController()
    const options = { signal: controller.signal, cache: 'no-store' }
    let loading = false
    async function load(quiet = false) {
      if (loading || (quiet && (active.current || document.visibilityState !== 'visible'))) return
      loading = true
      try {
        const page = await api(endpoint, options)
        const before = nextLeadPage(page)
        if (controller.signal.aborted || (quiet && active.current)) return
        setResult(current => {
          const previous = current?.leads ?? []
          const previousIds = new Set(previous.map(({ id }) => id))
          const overlaps = page.leads.some(({ id }) => previousIds.has(id))
          return {
            leads: mergeLeads(previous, page.leads),
            // If newer results no longer overlap the saved list, load any gap before continuing to older pages.
            before: overlaps && current.before !== undefined ? current.before : before,
          }
        })
        if (!quiet) setError('')
      } catch (reason) {
        if (!controller.signal.aborted && !quiet) setError(reason.message)
      } finally {
        loading = false
      }
    }
    void load()
    const refreshVisible = () => { void load(true) }
    const timer = enabled ? window.setInterval(refreshVisible, queueRefreshInterval) : null
    if (enabled) document.addEventListener('visibilitychange', refreshVisible)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refreshVisible)
    }
  }, [enabled, revision])

  async function perform(request) {
    if (active.current) return false
    active.current = true
    setWorking(true)
    setError('')
    try {
      await request()
      return true
    } catch (reason) {
      setError(reason.message)
      return false
    } finally {
      active.current = false
      setWorking(false)
    }
  }

  function update(lead, status, closeReason) {
    return perform(async () => {
      const saved = await api(`${endpoint}/${encodeURIComponent(lead.id)}`, {
        method: 'PATCH', body: { status, closeReason, expectedVersion: lead.version },
      })
      rememberLead(saved)
    })
  }

  function loadMore() {
    const before = result?.before
    if (!before) return
    void perform(async () => {
      const page = await api(`${endpoint}?before=${encodeURIComponent(before)}`, { cache: 'no-store' })
      setResult(current => ({ before: nextLeadPage(page), leads: mergeLeads(current.leads, page.leads) }))
    })
  }

  function refresh() {
    setError('')
    setRevision(value => value + 1)
  }

  function openLead(id) {
    setError('')
    setSelection({ request: openRequest, id })
  }

  const visible = (result?.leads ?? []).filter(lead => filter === 'all' || lead.status === filter || lead.id === leadId)

  return <section className="crm-website-leads" aria-label="Очередь заявок с сайта">
    <header className="crm-service-page-heading crm-website-leads-heading">
      <h1>Заявки с сайта</h1>
      <div className="crm-website-leads-actions">
        {canManage && onOpenSettings && <button type="button" className="btn ghost" onClick={onOpenSettings}>Настроить подключение</button>}
        <button type="button" className="btn ghost" disabled={working} onClick={refresh}><Icon name="refresh" size={17} />Обновить</button>
      </div>
    </header>
    {!enabled && <p className="crm-website-leads-feedback" role="status">Приём новых заявок приостановлен. Принятые заявки можно обработать.</p>}
    {error && <p className="crm-website-leads-feedback" role="alert">{error}</p>}
    {!result && !error && <CrmLoading mode="inline" label="Загрузка заявок" />}
    {result && <>
      <div className="crm-segments crm-website-leads-filters" aria-label="Фильтр по статусу">
        {Object.entries({ all: 'Все', new: 'Новые', in_progress: 'В работе', closed: 'Закрытые' }).map(([id, label]) =>
          <button type="button" key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
      </div>
      {visible.length ? visible.map(lead => <LeadCard key={lead.id} lead={lead} current={lead.id === leadId}
        onOpen={openLead} onUpdate={update} pending={working} canWrite={canWrite} />)
        : <p className="crm-panel crm-website-leads-panel">{filter === 'all' ? 'Заявок пока нет.' : 'Нет заявок с выбранным статусом.'}</p>}
      {result.before && <button type="button" className="btn ghost crm-website-leads-load" disabled={working} onClick={loadMore}>Загрузить ещё</button>}
    </>}
    {openedId && <LeadDialog key={openedId} id={openedId} lead={result?.leads.find(({ id }) => id === openedId)} onReceive={rememberLead}
      onViewed={onLeadViewed} onClose={() => { openLead(null); onLeadDismissed?.(openedId) }}
      onUpdate={update} pending={working} canWrite={canWrite} actionError={error} />}
  </section>
}

export default function WebsiteLeads({ settings = false, canManage = false, canWrite = true, enabled = false,
  openRequest, onLeadViewed, onLeadDismissed, onOpenSettings, onOpenQueue }) {
  return settings ? <LeadSettings onOpenQueue={onOpenQueue} />
    : <LeadQueue enabled={enabled} canManage={canManage} canWrite={canWrite} openRequest={openRequest}
      onLeadViewed={onLeadViewed} onLeadDismissed={onLeadDismissed} onOpenSettings={onOpenSettings} />
}
