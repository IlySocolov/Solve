import { useEffect, useId, useRef, useState } from 'react'
import { cameraSourceProviders } from '../../shared/camera-source-providers.mjs'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmSelect from '../components/CrmSelect.jsx'
import Icon from '../components/Icon.jsx'
import { api, crmBranchPath } from './data.js'
import './branch-camera-plugin.css'

const endpoint = '/branch-plugins/camera_monitoring'
const time = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short' })
const sourceLimit = 64
const eventLabels = { entry: 'Въезд получен', plate: 'Госномер прочитан', exit: 'Выезд получен', 'video-lost': 'Видео потеряно', 'video-restored': 'Видео восстановлено' }
const occupancyLabels = { occupied: 'Занят по камере', free: 'Свободен по камере', unknown: 'Занятость неизвестна' }
const discrepancies = {
  vehicle_without_order: 'По камере есть машина, в CRM нет заказа в работе.',
  order_without_vehicle: 'В CRM заказ в работе, камера показывает свободный пост.',
  plate_mismatch: 'Госномер по камере отличается от заказа.',
}
const formatTime = (value) => value && Number.isFinite(Date.parse(value)) ? time.format(new Date(value)) : ''

function cameraLink(value, schemes) {
  const address = (value ?? '').trim()
  const prefix = /^(?:https?|rtsps?):\/\//i.exec(address)
  if (!prefix || /[\s\p{Cc}\p{Cf}\\]/u.test(address) || address.slice(prefix[0].length).split(/[/?#]/u, 1)[0].includes('@')) return ''
  try {
    const url = new URL(address)
    return url.hostname && !url.username && !url.password && (!schemes || schemes.includes(url.protocol)) ? url.href : ''
  } catch {
    return ''
  }
}

function editableSources(sources = []) {
  return sources.map((source) => {
    const methods = cameraSourceProviders[source.provider]?.methods
    const legacyLinks = { liveUrl: source.liveUrl ?? '', archiveUrl: source.archiveUrl ?? '' }
    if (methods && Object.hasOwn(methods, source.method)) {
      return { ...source, details: source.details ?? (source.method === 'links' ? legacyLinks : {}) }
    }
    return {
      ...source, provider: 'url', method: 'links', details: legacyLinks,
    }
  })
}

function cameraDraft(config) {
  return { ...config, sources: editableSources(config.sources) }
}

function preferredMethod(provider) {
  const methods = Object.keys(cameraSourceProviders[provider].methods)
  return methods.find((key) => key !== 'links') ?? methods[0]
}

function CameraDocumentationLinks({ docs }) {
  return docs?.length > 0 && <ul className="branch-camera-docs">
    {docs.map(({ label, url }) => <li key={url}>
      <a href={url} target="_blank" rel="noopener noreferrer">{label}</a>
    </li>)}
  </ul>
}

function CameraMethodHelp({ method }) {
  const panelId = useId()
  const trigger = useRef(null)
  const [open, setOpen] = useState(false)

  return <div className="branch-camera-help"
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}
    onKeyDown={(event) => {
      if (event.key !== 'Escape' || !open) return
      event.preventDefault()
      event.stopPropagation()
      trigger.current.focus()
      setOpen(false)
    }}>
    <button ref={trigger} className="btn ghost branch-camera-help-trigger" type="button" aria-expanded={open}
      aria-controls={panelId} onClick={() => setOpen((current) => !current)}>
      <Icon name="info" size={17} />Где взять данные?
    </button>
    <div id={panelId} className="branch-camera-help-panel" hidden={!open}>
      <p>{method.help}</p>
      <CameraDocumentationLinks docs={method.docs} />
    </div>
  </div>
}

function CameraMethodField({ field, value, onChange }) {
  const { type, label, required, maxLength, placeholder, options, min, max } = field
  if (type === 'checkbox') return <label className="branch-camera-field-check">
    <input type="checkbox" checked={Boolean(value)} onChange={(event) => onChange(event.target.checked)} />
    <span>{label}</span>
  </label>

  return <label>{label}
    {type === 'select' ? <CrmSelect required={required} value={value ?? ''} onChange={(event) => onChange(event.target.value)}>
      <option value="">{placeholder ?? (required ? 'Выберите' : 'По умолчанию')}</option>
      {options.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
    </CrmSelect> : <input type={type} required={required} maxLength={maxLength} min={min} max={max} placeholder={placeholder}
      value={value ?? ''} autoComplete="off" spellCheck={false} onChange={(event) => onChange(event.target.value)} />}
  </label>
}

function CameraSource({ source, saved, busy, enabled, onUpdate, onRemove }) {
  const [copyStatus, setCopyStatus] = useState('')
  const provider = cameraSourceProviders[source.provider]
  const method = provider.methods[source.method]
  const matchesSaved = saved?.provider === source.provider && saved.method === source.method &&
    method.fields.every(({ key, type, defaultValue }) => type === 'checkbox'
      ? Boolean(saved.details[key]) === Boolean(source.details[key])
      : String(saved.details[key] ?? defaultValue ?? '').trim() === String(source.details[key] ?? defaultValue ?? '').trim())
  const liveLink = matchesSaved ? cameraLink(saved.liveUrl) : ''
  const archiveLink = matchesSaved ? cameraLink(saved.archiveUrl) : ''

  function changeConnection(providerKey, methodKey) {
    const nextMethod = cameraSourceProviders[providerKey].methods[methodKey]
    const fallback = saved?.provider === providerKey && saved.method === methodKey ? saved.details : {}
    const details = Object.fromEntries(nextMethod.fields.flatMap(({ key }) => {
      const current = source.details[key] ?? fallback[key]
      return current === undefined ? [] : [[key, current]]
    }))
    setCopyStatus('')
    onUpdate({ provider: providerKey, method: methodKey, details })
  }

  async function copyLink(link) {
    try {
      await navigator.clipboard.writeText(link)
      setCopyStatus('Ссылка скопирована.')
    } catch {
      setCopyStatus('Не удалось скопировать ссылку.')
    }
  }

  return <fieldset className="branch-camera-link branch-camera-source" disabled={busy}>
    <legend>{source.name.trim() || 'Новая камера'}</legend>
    <div className="branch-camera-fields">
      <label>Название
        <input required value={source.name} maxLength={120} onChange={(event) => onUpdate({ name: event.target.value })} />
      </label>
      <label>Производитель или сервис
        <CrmSelect value={source.provider} onChange={(event) => {
          const providerKey = event.target.value
          changeConnection(providerKey, preferredMethod(providerKey))
        }}>
          {Object.entries(cameraSourceProviders).map(([key, { label }]) => <option value={key} key={key}>{label}</option>)}
        </CrmSelect>
      </label>
      <label>Способ подключения
        <CrmSelect value={source.method} onChange={(event) => changeConnection(source.provider, event.target.value)}>
          {Object.entries(provider.methods).map(([key, { label }]) => <option value={key} key={key}>{label}</option>)}
        </CrmSelect>
      </label>
    </div>
    <CameraMethodHelp key={`${source.provider}:${source.method}`} method={method} />
    <div className="branch-camera-fields">
      {method.fields.map((field) => <CameraMethodField key={field.key} field={field} value={source.details[field.key] ?? field.defaultValue}
        onChange={(value) => { setCopyStatus(''); onUpdate({ details: { ...source.details, [field.key]: value } }) }} />)}
    </div>
    <div className="branch-camera-source-actions">
      {enabled && liveLink && <a className="btn ghost" href={liveLink} target="_blank" rel="noopener noreferrer">Открыть прямой эфир</a>}
      {/^rtsps?:/u.test(liveLink) && <button type="button" className="btn ghost" onClick={() => copyLink(liveLink)}>Скопировать ссылку на эфир</button>}
      {enabled && archiveLink && <a className="btn ghost" href={archiveLink} target="_blank" rel="noopener noreferrer">Открыть архив</a>}
      {/^rtsps?:/u.test(archiveLink) && <button type="button" className="btn ghost" onClick={() => copyLink(archiveLink)}>Скопировать ссылку на архив</button>}
      <button type="button" className="btn ghost branch-camera-remove-source" onClick={onRemove}>Удалить камеру</button>
    </div>
    {copyStatus && <p className="branch-camera-hint" role="status">{copyStatus}</p>}
  </fieldset>
}

function withoutGateRecognition(mappings) {
  return mappings.map((mapping) => mapping.plateSource === 'gate-anpr' ? { ...mapping, plateSource: 'none' } : mapping)
}

function CameraSettingsForm({ snapshot, draft, bays, busy, enabled, onUpdate, onSave }) {
  const { channels = [] } = snapshot
  const sources = draft.sources ?? []
  const savedSources = new Map(editableSources(snapshot.config.sources).map((source) => [source.id, source]))
  const formerMappings = new Set([snapshot.config.gateChannelId, ...snapshot.config.mappings.map(({ channelId }) => channelId)])
  const choices = [
    ...channels.filter(({ id }) => !savedSources.has(id) && formerMappings.has(id))
      .map(({ id, role }) => ({ id, role, name: `Прежняя привязка (${id})` })),
    ...sources.map(({ id, name }) => ({ id, name: name.trim() || 'Камера без названия' })),
  ]

  function addSource() {
    onUpdate({ sources: [...sources, { id: crypto.randomUUID(), name: '', provider: 'url', method: 'links', details: {} }] })
  }

  function updateSource(id, change) {
    onUpdate({ sources: sources.map((source) => source.id === id ? { ...source, ...change } : source) })
  }

  function removeSource(id) {
    const gateRemoved = draft.gateChannelId === id
    const mappings = draft.mappings.filter(({ channelId }) => channelId !== id)
    onUpdate({
      sources: sources.filter((source) => source.id !== id),
      gateChannelId: gateRemoved ? '' : draft.gateChannelId,
      mappings: gateRemoved ? withoutGateRecognition(mappings) : mappings,
    })
  }

  function changeGate(gateChannelId) {
    onUpdate({ gateChannelId, mappings: gateChannelId ? draft.mappings : withoutGateRecognition(draft.mappings) })
  }

  function changeMapping(bayId, change) {
    const previous = draft.mappings.find((item) => item.bayId === bayId) ?? { bayId, channelId: '', plateSource: 'none' }
    const mapping = { ...previous, ...change }
    const mappings = draft.mappings.filter((item) => item.bayId !== bayId)
    if (mapping.channelId) mappings.push(mapping)
    onUpdate({ mappings })
  }

  return <form className="crm-panel branch-camera-panel" onSubmit={(event) => { event.preventDefault(); onSave() }}>
    <header className="branch-camera-heading"><h2>Источники видео</h2></header>
    <p>Эфир и архив открываются у источника. Для просмотра RTSP может понадобиться видеоплеер. Записи хранятся у провайдера или на оборудовании филиала.</p>
    {!sources.length && <p className="branch-camera-hint">Камеры ещё не добавлены.</p>}
    {sources.map((source) => <CameraSource key={source.id} source={source} saved={savedSources.get(source.id)} busy={busy} enabled={enabled}
      onUpdate={(change) => updateSource(source.id, change)} onRemove={() => removeSource(source.id)} />)}
    <button type="button" className="btn ghost branch-camera-add-source" disabled={busy || sources.length >= sourceLimit}
      onClick={addSource}>Добавить камеру</button>
    <details className="branch-camera-mappings branch-camera-link">
      <summary>Привязки к постам и воротам</summary>
      <div className="branch-camera-mapping-body">
        <p className="branch-camera-hint">Для автоматического учёта въезда, выезда и госномеров нужен источник событий камеры или регистратора.</p>
        <div className="branch-camera-fields">
          <label>Камера у ворот
            <CrmSelect value={draft.gateChannelId} onChange={(event) => changeGate(event.target.value)} disabled={busy}>
              <option value="">Без отдельной камеры</option>
              {choices.filter(({ id, role }) => role !== 'bay' && !draft.mappings.some(({ channelId }) => channelId === id))
                .map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </CrmSelect>
          </label>
        </div>
        {!bays.length && <p className="branch-camera-hint">Посты ещё не созданы.</p>}
        {bays.map((bay) => {
          const { channelId, plateSource } = draft.mappings.find((item) => item.bayId === bay.id) ?? { channelId: '', plateSource: 'none' }
          return <fieldset key={bay.id} className="branch-camera-fields branch-camera-link" disabled={busy}>
            <legend>{bay.name}</legend>
            <label>Камера
              <CrmSelect aria-label={`Камера · ${bay.name}`} value={channelId}
                onChange={(event) => changeMapping(bay.id, { channelId: event.target.value })}>
                <option value="">Без камеры</option>
                {choices.filter(({ id, role }) => role !== 'gate' && id !== draft.gateChannelId &&
                  !draft.mappings.some((item) => item.bayId !== bay.id && item.channelId === id))
                  .map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </CrmSelect>
            </label>
            <label>Источник госномера
              <CrmSelect aria-label={`Источник госномера · ${bay.name}`} value={plateSource}
                onChange={(event) => changeMapping(bay.id, { plateSource: event.target.value })} disabled={!channelId}>
                <option value="none">Без распознавания</option>
                <option value="bay-anpr">Камера поста</option>
                <option value="gate-anpr" disabled={!draft.gateChannelId}>Камера у ворот</option>
              </CrmSelect>
            </label>
          </fieldset>
        })}
      </div>
    </details>
    <div className="branch-camera-actions">
      <button type="submit" className="btn solid" disabled={busy}>Сохранить настройки камер</button>
    </div>
  </form>
}

export function BranchCameraSettings({ plugin, bays = [], onChanged }) {
  const scope = crmBranchPath()
  const [state, setState] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const sending = useRef(false)
  const active = plugin?.allowed === true
  const enabled = plugin?.enabled === true
  const current = state?.scope === scope ? state : null

  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    api(endpoint, { signal: controller.signal }).then((snapshot) => {
      if (!controller.signal.aborted) setState({ scope, snapshot, draft: cameraDraft(snapshot.config) })
    }).catch((failure) => { if (!controller.signal.aborted) setState({ scope, loadError: failure.message }) })
    return () => controller.abort()
  }, [active, scope, enabled, reload])

  async function saveConfiguration(config) {
    if (sending.current) return false
    sending.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const snapshot = await api(endpoint, { method: 'PATCH', body: { config } })
      if (scope !== crmBranchPath()) return false
      setState({ scope, snapshot, draft: cameraDraft(snapshot.config) })
      setNotice('Настройки камер сохранены.')
      await onChanged?.()
      return true
    } catch (failure) {
      if (scope === crmBranchPath()) setError(failure.message)
      return false
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  function save() {
    const { revision, gateChannelId, mappings } = current.draft
    const sources = []
    for (const { id, name, provider, method, details } of current.draft.sources) {
      const sourceName = name.trim()
      const values = {}
      let error = sourceName ? '' : 'Укажите название камеры.'
      for (const { key, label, type, required, defaultValue, schemes } of cameraSourceProviders[provider].methods[method].fields) {
        const fieldValue = details[key] ?? defaultValue
        const value = typeof fieldValue === 'string' ? fieldValue.trim() : fieldValue
        if (type === 'checkbox') values[key] = Boolean(value)
        else if (value !== '' && value != null) values[key] = type === 'number' ? Number(value) : value
        if (sourceName && (required && values[key] === undefined || type === 'url' && value && !cameraLink(value, schemes))) {
          error = `Проверьте поле «${label}» у камеры «${sourceName}».`
          break
        }
      }
      if (error) {
        setNotice('')
        setError(error)
        return false
      }
      sources.push({ id, name: sourceName, provider, method, details: values })
    }
    const ids = new Set(bays.map(({ id }) => id))
    const activeMappings = mappings.filter(({ bayId, channelId }) => ids.has(bayId) && channelId)
    const config = { revision, sources, gateChannelId, mappings: gateChannelId ? activeMappings : withoutGateRecognition(activeMappings) }
    return saveConfiguration(config)
  }

  if (!active) return null
  const snapshot = current?.snapshot
  const recentEvents = snapshot?.recentEvents?.filter((event) => !event.emulator) ?? []
  return <div className="branch-camera-settings">
    {error && <CrmErrorNotice message={error} onDismiss={() => setError('')} />}
    {notice && <p className="branch-camera-notice" role="status">{notice}</p>}
    {!current && <p role="status">Загружаем настройки камер…</p>}
    {current?.loadError && <section className="crm-panel branch-camera-panel">
      <p role="alert">{current.loadError}</p><div className="branch-camera-actions">
        <button type="button" className="btn ghost" onClick={() => { setState(null); setReload((count) => count + 1) }}>Повторить загрузку</button>
      </div>
    </section>}
    {snapshot && <>
      <CameraSettingsForm snapshot={snapshot} draft={current.draft} bays={bays} busy={busy} enabled={enabled} onSave={save}
        onUpdate={(change) => setState((previous) => ({ ...previous, draft: { ...previous.draft, ...change } }))} />
      {!!recentEvents.length && <section className="crm-panel branch-camera-panel" aria-label="Журнал событий камер">
        <header className="branch-camera-heading"><h2>Последние события</h2></header>
        <ul className="branch-camera-events">
          {recentEvents.map((event) => <li key={event.eventId}>
            <span>{eventLabels[event.type]} · {bays.find(({ id }) => id === event.bayId)?.name ?? 'Архивный пост'}{event.plate && ` · ${event.plate}`}</span>
            <time dateTime={event.at}>{formatTime(event.at)}</time>
          </li>)}
        </ul>
      </section>}
    </>}
  </div>
}

export function BranchCameraShiftFacts({ plugin, onOpenOrder }) {
  const scope = crmBranchPath()
  const [state, setState] = useState(null)
  const enabled = plugin?.available === true && plugin?.enabled === true

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    let loading = false
    async function refresh() {
      if (loading || document.hidden) return
      loading = true
      try {
        const snapshot = await api(endpoint + '?view=shift', { signal: controller.signal })
        if (!controller.signal.aborted) setState({ scope, snapshot })
      } catch (failure) {
        if (!controller.signal.aborted) setState({ scope, error: failure.message })
      } finally { loading = false }
    }
    refresh()
    const timer = window.setInterval(refresh, 8000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [scope, enabled])

  if (!enabled) return null
  const current = state?.scope === scope ? state : null
  const snapshot = current?.snapshot
  const hasLiveEvents = snapshot && !snapshot.emulator && snapshot.connection.status === 'ready'
  return <section className="crm-panel branch-camera-panel branch-camera-shift" aria-label="Камеры на смене">
    <header className="branch-camera-heading"><h2>Камеры на постах</h2></header>
    {!current && <p role="status">Загружаем сведения о камерах…</p>}
    {current?.error && <p role="status">Данные камер недоступны. Занятость по камерам неизвестна.</p>}
    {snapshot && !snapshot.facts.length && <p>Камеры к постам пока не привязаны.</p>}
    {!!snapshot?.facts.length && !hasLiveEvents && <p>Данные о занятости появятся после подключения событий от камер.</p>}
    {!!snapshot?.facts.length && <ul className="branch-camera-shift-grid">
      {snapshot.facts.map((fact) => {
        const occupancy = hasLiveEvents ? fact.occupancy : 'unknown'
        return <li key={fact.bayId}>
          <header className="branch-camera-heading"><strong>{fact.bayName}</strong>
            <span className="branch-camera-occupancy" data-state={occupancy}>{occupancyLabels[occupancy]}</span>
          </header>
          {hasLiveEvents && <dl className="branch-camera-facts">
            <div><dt>{fact.occupancy === 'occupied' ? 'Госномер' : 'Последний считанный номер'}</dt><dd>{fact.plate || '—'}</dd></div>
            {fact.movementAt && <div><dt>Последний проезд</dt><dd><time dateTime={fact.movementAt}>{formatTime(fact.movementAt)}</time></dd></div>}
            {fact.plateAt && <div><dt>Номер прочитан</dt><dd><time dateTime={fact.plateAt}>{formatTime(fact.plateAt)}</time></dd></div>}
            {fact.signal === 'offline' && <div><dt>Видео</dt><dd>Сигнал потерян</dd></div>}
          </dl>}
          {hasLiveEvents && discrepancies[fact.comparison] && <p className="branch-camera-discrepancy">{discrepancies[fact.comparison]}</p>}
          {!!fact.orders.length && <div className="branch-camera-actions">{fact.orders.map((order) => onOpenOrder
            ? <button type="button" className="btn ghost" key={order.id} onClick={() => onOpenOrder(order.id)}>Заказ № {order.number}</button>
            : <span key={order.id}>Заказ № {order.number}</span>)}</div>}
        </li>
      })}
    </ul>}
  </section>
}
