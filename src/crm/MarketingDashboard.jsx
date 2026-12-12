import { useId } from 'react'
import CrmLoading from '../components/CrmLoading.jsx'
import Icon from '../components/Icon.jsx'
import avitoLogo from './messenger-icons/avito.svg'
import maxLogo from './messenger-icons/max.png'
import telegramLogo from './messenger-icons/telegram.svg'
import whatsappLogo from './messenger-icons/whatsapp.png'
import { DashboardStatusControl } from './DashboardStatusControl.jsx'
import { dashboardStatuses } from './dashboardStatuses.js'
import { shortDate } from './data.js'
import './marketing-dashboard.css'

const channels = {
  website_leads: { label: 'Заявки с сайта', icon: 'globe' },
  telephony: { label: 'Телефония', icon: 'phone' },
  'messenger:whatsapp': { label: 'WhatsApp', logo: whatsappLogo },
  'messenger:telegram': { label: 'Telegram', logo: telegramLogo },
  'messenger:max': { label: 'MAX', logo: maxLogo },
  'messenger:avito': { label: 'Авито', logo: avitoLogo },
}
const sourceTabs = [
  ['all', 'Все'],
  ['website_leads', 'Сайт'],
  ['telephony', 'Телефония'],
  ['messenger', 'Мессенджеры'],
]
const sourceActions = {
  website_leads: 'Открыть заявки с сайта',
  telephony: 'Открыть журнал звонков',
  messenger: 'Открыть Messenger',
}
const statusFilters = [
  ['all', 'Все'],
  ['active', 'Активные'],
  ['new', 'Новые'],
  ['in_progress', 'В работе'],
  ['postponed', 'Отложенные'],
  ['realized', 'Реализованные'],
  ['closed', 'Закрытые'],
]
const activeStatuses = new Set(['new', 'in_progress', 'postponed'])
const fullDate = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', dateStyle: 'long', timeStyle: 'short',
})

function channelKey({ source, provider }) {
  return source === 'messenger' ? `${source}:${provider}` : source
}

function compareArrivals(left, right) {
  const leftTime = left.sourceCreatedAt || left.updatedAt || ''
  const rightTime = right.sourceCreatedAt || right.updatedAt || ''
  return rightTime.localeCompare(leftTime)
}

function DashboardDate({ item }) {
  const time = [item.sourceCreatedAt, item.updatedAt].find(value => value && Number.isFinite(Date.parse(value)))
  if (!time) return null
  return <time dateTime={time} title={fullDate.format(new Date(time))}>{shortDate(time)}</time>
}

function ChannelMark({ channel }) {
  return <span className="crm-marketing-dashboard-channel-mark" aria-hidden="true">
    {channel.logo ? <img src={channel.logo} alt="" width={16} height={16} /> : <Icon name={channel.icon} size={16} />}
  </span>
}

function DashboardCard({ item, channel, dashboard, onOpen }) {
  const title = item.title || 'Обращение'
  return <li className="crm-marketing-dashboard-card">
    <div className="crm-marketing-dashboard-card-top">
      <span className="crm-marketing-dashboard-card-source"><ChannelMark channel={channel} />{channel.label}</span>
      <DashboardDate item={item} />
    </div>
    <h3>{onOpen ? <button type="button" className="crm-marketing-dashboard-open" onClick={() => onOpen(item)}>
      <span>{title}</span><Icon name="chevRight" size={16} />
    </button> : title}</h3>
    {item.detail && <p>{item.detail}</p>}
    <div className="crm-marketing-dashboard-card-status"><DashboardStatusControl dashboard={dashboard} item={item} /></div>
  </li>
}

function DashboardColumn({ status, label, cards, dashboard, loading, onOpen }) {
  const heading = useId()
  return <section className="crm-marketing-dashboard-column" data-status={status} aria-labelledby={heading}>
    <header className="crm-marketing-dashboard-column-heading">
      <span className="crm-marketing-dashboard-status-dot" aria-hidden="true" />
      <h2 id={heading}>{label}</h2>
      <span className="crm-marketing-dashboard-count" role="img" aria-label={`Обращений: ${cards.length}`}>{cards.length}</span>
    </header>
    {cards.length > 0 ? <ul className="crm-marketing-dashboard-cards">
      {cards.map(({ item, channel }) => <DashboardCard key={`${item.source}:${item.itemId}`}
        dashboard={dashboard} item={item} channel={channel} onOpen={onOpen} />)}
    </ul> : !loading && <p className="crm-marketing-dashboard-column-empty">Пока нет обращений</p>}
  </section>
}

export default function MarketingDashboard({ dashboard, sources, onOpen, onOpenSource,
  sourceFilter = 'all', onSourceFilterChange, statusFilter = 'all', onStatusFilterChange,
  providerFilter = null, onProviderFilterChange }) {
  const titleId = useId()
  const boardId = useId()
  const { items = [], loading, error } = dashboard
  const entries = Array.from(sources ?? items)
  const availableSources = new Set(entries.map(({ source }) => source))
  const visibleTabs = sourceTabs.filter(([source]) => source === 'all' || availableSources.has(source))
  const activeSource = availableSources.has(sourceFilter) ? sourceFilter : 'all'
  const visible = new Map(entries.map(source => [channelKey(source), source.label]))
  const providers = Object.keys(channels).filter(key => key.startsWith('messenger:') && visible.has(key))
  const requestedProvider = channelKey({ source: 'messenger', provider: providerFilter })
  const activeProvider = activeSource === 'messenger' && providers.includes(requestedProvider) ? requestedProvider : null
  const openLabel = sourceActions[activeSource]
  const statuses = dashboardStatuses.filter(([status]) => statusFilter === 'all' ||
    (statusFilter === 'active' ? activeStatuses.has(status) : status === statusFilter))
  const columnItems = new Map(statuses.map(([status]) => [status, []]))
  const showProviders = activeSource === 'messenger' && providers.length > 1

  function channel(key) {
    const data = channels[key]
    return { ...data, label: visible.get(key) || data.label }
  }

  for (const item of items) {
    const key = channelKey(item)
    if (!Object.hasOwn(channels, key) || !visible.has(key)) continue
    if (activeSource !== 'all' && item.source !== activeSource) continue
    if (activeProvider && activeProvider !== key) continue
    columnItems.get(item.status)?.push({ item, channel: channel(key) })
  }
  for (const column of columnItems.values()) column.sort((left, right) => compareArrivals(left.item, right.item))
  const waiting = loading && items.length === 0

  function changeTabWithKeys(event) {
    if (!onSourceFilterChange) return
    const index = visibleTabs.findIndex(([id]) => id === activeSource)
    const last = visibleTabs.length - 1
    let next
    if (event.key === 'ArrowLeft') next = index === 0 ? last : index - 1
    else if (event.key === 'ArrowRight') next = index === last ? 0 : index + 1
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = last
    else return
    event.preventDefault()
    event.currentTarget.querySelectorAll('[role="tab"]')[next]?.focus()
    onSourceFilterChange(visibleTabs[next][0])
  }

  return <section className="crm-marketing-dashboard" aria-labelledby={titleId}>
    <header className="crm-service-page-heading crm-marketing-dashboard-heading">
      <h1 id={titleId}>Дашборд</h1>
      <div className="crm-marketing-dashboard-filters" role="tablist" aria-label="Источники" onKeyDown={changeTabWithKeys}>
        {visibleTabs.map(([id, label]) => <button key={id} type="button" id={`${boardId}-${id}`} role="tab"
          aria-controls={boardId} aria-selected={activeSource === id} tabIndex={activeSource === id ? 0 : -1}
          onClick={() => onSourceFilterChange?.(id)}>{label}</button>)}
      </div>
    </header>
    <div className="crm-marketing-dashboard-results" id={boardId} role="tabpanel" aria-labelledby={`${boardId}-${activeSource}`}>
      <div className="crm-marketing-dashboard-toolbar">
        <div className="crm-marketing-dashboard-statuses" role="group" aria-label="Статусы">
          {statusFilters.map(([id, label]) => <button key={id} type="button" aria-pressed={statusFilter === id}
            onClick={() => onStatusFilterChange?.(id)}>{label}</button>)}
        </div>
        {openLabel && onOpenSource && <button className="btn ghost crm-marketing-dashboard-open-source" type="button"
          onClick={() => onOpenSource(activeSource)}>{openLabel}<Icon name="chevRight" size={16} /></button>}
      </div>
      {showProviders && <div className="crm-marketing-dashboard-providers" role="group" aria-label="Каналы мессенджеров">
        <button type="button" aria-pressed={!activeProvider} onClick={() => onProviderFilterChange?.(null)}>Все каналы</button>
        {providers.map(key => {
          const option = channel(key)
          return <button key={key} type="button" aria-pressed={activeProvider === key}
            onClick={() => onProviderFilterChange?.(key.slice('messenger:'.length))}><ChannelMark channel={option} />{option.label}</button>
        })}
      </div>}
      {error && <p className="crm-panel crm-marketing-dashboard-feedback" role="alert">
        {typeof error === 'string' ? error : 'Не удалось обновить дашборд.'}
      </p>}
      {waiting && <CrmLoading mode="inline" label="Загружаем обращения" showLabel />}
      <div className="crm-marketing-dashboard-board" data-columns={statuses.length} role="region" aria-label="Колонки по статусам"
        aria-busy={loading || undefined} tabIndex={statuses.length > 1 ? 0 : undefined}>
        {statuses.map(([status, label]) => <DashboardColumn key={status} status={status} label={label}
          cards={columnItems.get(status)} dashboard={dashboard} loading={waiting} onOpen={onOpen} />)}
      </div>
    </div>
  </section>
}
