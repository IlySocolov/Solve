import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import CrmLoading from '../components/CrmLoading.jsx'
import Icon from '../components/Icon.jsx'
import ServiceNoticePopups from './ServiceNoticePopups.jsx'
import { crmApiPath, requestCrm, shortDate } from './data.js'
import './service-notifications.css'

const noticeIcons = { announcement: 'bell', assignment: 'briefcase', billing: 'file', support: 'headset', call: 'phone', website_leads: 'file' }

function billingTarget(notice, companyPath) {
  if (notice.kind !== 'billing' || !/^\/t\/[a-z\d-]+\/?$/.test(companyPath ?? '')) return undefined
  const document = /^[\w-]{1,120}$/.test(notice.documentId ?? '') ? notice.documentId : null
  const invoice = /^[\w-]{1,120}$/.test(notice.invoiceId ?? '') ? notice.invoiceId : null
  const target = document ? `/document/${encodeURIComponent(document)}` : invoice ? `/invoice/${encodeURIComponent(invoice)}` : ''
  return `${companyPath}#billing${target}`
}

function NoticeRow({ notice, href, opensResource, onView, disabled, compact }) {
  const attributes = {
    className: 'crm-notification-row',
    'data-unread': !notice.readAt,
    'data-kind': notice.kind,
    'data-decision': notice.decision,
    'data-compact': compact || undefined,
    onClick: onView,
  }
  const contents = <>
    <span className="crm-notification-icon"><Icon size={17} name={notice.kind === 'approval'
      ? (notice.decision === 'approved' ? 'check' : 'close') : noticeIcons[notice.kind] || 'info'} /></span>
    <span className="crm-notification-copy">
      <strong>{notice.title}</strong>
      {notice.message && <span>{notice.message}</span>}
      {!compact && <time dateTime={notice.createdAt}>{shortDate(notice.createdAt)}</time>}
    </span>
    {!compact && !notice.readAt && <i className="crm-notification-dot" aria-label="Непрочитано" />}
    {!compact && (href || opensResource) && <Icon name="arrowUpRight" size={15} />}
  </>
  return href ? <a {...attributes} href={href} target="_blank" rel="noopener noreferrer">{contents}</a>
    : <button {...attributes} type="button" disabled={disabled}>{contents}</button>
}

export default function ServiceNotifications({ endpoint, companyPath, ready = true, onOpenOrder, onOpenLead, onSupportRevision,
  onOpenSupport, onSupportNotices, onApprovalNotices, showInbox = true,
  localNotices = [], onReadLocalNotice, onOpenLocalNotice, backgroundUpdates = false, showWebsiteLeads = true, websiteLeadsOnly = false,
  onWebsiteUnread, websiteLeadReadId }) {
  const [expanded, setExpanded] = useState(false)
  const [feed, setFeed] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [markError, setMarkError] = useState('')
  const [marking, setMarking] = useState(false)
  const [onlyUnread, setOnlyUnread] = useState(false)
  const [popups, setPopups] = useState([])
  const container = useRef(null)
  const trigger = useRef(null)
  const panel = useRef(null)
  const currentRead = useRef(null)
  const currentWrite = useRef(null)
  const liveRevision = useRef(0)
  const seenNotices = useRef(null)
  const panelId = useId()
  const showSupportNotices = Boolean(onOpenSupport)
  const canShowNotice = useCallback(({ kind }) => websiteLeadsOnly ? kind === 'website_leads' :
    (showSupportNotices || kind !== 'support') && (showWebsiteLeads || kind !== 'website_leads'),
  [websiteLeadsOnly, showSupportNotices, showWebsiteLeads])
  if (!showWebsiteLeads && popups.some(({ kind }) => kind === 'website_leads')) {
    setPopups(popups.filter(({ kind }) => kind !== 'website_leads'))
  }

  const showFeed = useCallback((result) => {
    const notices = (result.notices ?? []).filter(canShowNotice)
    onSupportRevision?.(result.supportRevision ?? '')
    onSupportNotices?.(notices.filter(({ kind, readAt }) => kind === 'support' && !readAt))
    onApprovalNotices?.(notices.filter(({ kind }) => kind === 'approval'))
    onWebsiteUnread?.(notices.filter(({ kind, readAt }) => kind === 'website_leads' && !readAt).length)
    const seen = seenNotices.current
    const unreadPopups = notices.filter(({ kind, readAt }) => !readAt && (showInbox || kind === 'website_leads'))
    const unseen = seen ? unreadPopups.filter(({ id }) => !seen.has(id)) : []
    const unreadIds = new Set(unreadPopups.map(({ id }) => id))
    seenNotices.current ??= new Set()
    for (const { id } of notices) seenNotices.current.add(id)
    setPopups((current) => {
      const active = current.filter(({ id }) => unreadIds.has(id))
      if (!unseen.length && active.length === current.length) return current
      const next = [...unseen, ...active]
      const sitePopup = next.find(({ kind }) => kind === 'website_leads')
      return next.filter(notice => notice.kind !== 'website_leads' || notice === sitePopup)
    })
    setFeed({ notices })
    setLoadError('')
  }, [canShowNotice, onApprovalNotices, onSupportNotices, onSupportRevision, onWebsiteUnread, showInbox])

  const inboxPath = useCallback((suffix = '') => {
    const base = endpoint ?? crmApiPath('/notifications')
    return `${base}${suffix}${websiteLeadsOnly ? '?kind=website_leads' : ''}`
  }, [endpoint, websiteLeadsOnly])

  const refresh = useCallback(async () => {
    if (currentRead.current || currentWrite.current) return
    const controller = new AbortController()
    currentRead.current = controller
    try {
      const result = await requestCrm(inboxPath(), { signal: controller.signal })
      if (controller.signal.aborted) return
      showFeed(result)
    } catch {
      if (!controller.signal.aborted) setLoadError('Серверные уведомления временно недоступны.')
    } finally {
      if (currentRead.current === controller) currentRead.current = null
    }
  }, [inboxPath, showFeed])

  useEffect(() => {
    if (!ready) return undefined
    const source = typeof EventSource === 'function' ? new EventSource(inboxPath('/stream')) : null
    const initialLoad = window.setTimeout(refresh, source ? 1600 : 0)
    const refreshIfDisconnected = () => {
      if ((backgroundUpdates || document.visibilityState === 'visible') && source?.readyState !== 1) refresh()
    }
    source?.addEventListener('notices', ({ data }) => {
      let result
      try { result = JSON.parse(data) } catch { return }
      if (!Array.isArray(result?.notices)) return
      window.clearTimeout(initialLoad)
      liveRevision.current += 1
      currentRead.current?.abort()
      currentRead.current = null
      showFeed(result)
    })
    source?.addEventListener('error', () => { window.clearTimeout(initialLoad); refreshIfDisconnected() })
    const timer = window.setInterval(refreshIfDisconnected, 20_000)
    window.addEventListener('focus', refreshIfDisconnected)
    window.addEventListener('online', refreshIfDisconnected)
    document.addEventListener('visibilitychange', refreshIfDisconnected)
    return () => {
      source?.close()
      currentRead.current?.abort()
      currentWrite.current?.abort()
      currentRead.current = null
      currentWrite.current = null
      window.clearTimeout(initialLoad)
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshIfDisconnected)
      window.removeEventListener('online', refreshIfDisconnected)
      document.removeEventListener('visibilitychange', refreshIfDisconnected)
    }
  }, [backgroundUpdates, inboxPath, ready, refresh, showFeed])

  useLayoutEffect(() => {
    if (!expanded) return undefined
    const viewport = window.visualViewport
    const popover = panel.current
    function place() {
      const anchor = trigger.current.getBoundingClientRect()
      const left = viewport?.offsetLeft ?? 0
      const top = viewport?.offsetTop ?? 0
      const width = viewport?.width ?? document.documentElement.clientWidth
      const height = viewport?.height ?? document.documentElement.clientHeight
      const panelWidth = Math.max(0, Math.min(410, width - 20))
      const x = Math.max(left + 10, Math.min(left + width - panelWidth - 10, anchor.right - panelWidth))
      const y = Math.max(top + 10, Math.min(anchor.bottom + 7, top + height - 180))
      popover.style.setProperty('--notice-left', `${x}px`)
      popover.style.setProperty('--notice-top', `${y}px`)
      popover.style.setProperty('--notice-width', `${panelWidth}px`)
      popover.style.setProperty('--notice-height', `${Math.max(0, top + height - y - 10)}px`)
    }
    place()
    popover.showPopover?.()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, { passive: true })
    viewport?.addEventListener('resize', place)
    viewport?.addEventListener('scroll', place)
    return () => {
      popover.hidePopover?.()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place)
      viewport?.removeEventListener('resize', place)
      viewport?.removeEventListener('scroll', place)
    }
  }, [expanded])

  useEffect(() => {
    if (!expanded) return undefined
    panel.current?.focus()
    const closeOutside = (event) => { if (!container.current?.contains(event.target)) setExpanded(false) }
    const closeOnEscape = (event) => {
      if (event.key !== 'Escape') return
      setExpanded(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [expanded])

  const remote = (feed?.notices ?? []).filter(canShowNotice)
  const visiblePopups = popups.filter(notice => canShowNotice(notice) && (showInbox || notice.kind === 'website_leads'))
  const local = localNotices.filter(({ type }) => type === 'call').map(({ id, type, title, body, createdAt, readAt }) =>
    ({ id, kind: type, title, message: body, createdAt, readAt }))
  const localUnread = local.filter(({ readAt }) => !readAt)
  const remoteUnread = remote.filter(({ readAt }) => !readAt).length
  const unread = remoteUnread + localUnread.length
  const rows = [...remote.map((notice) => ({ notice, isLocal: false })),
    ...local.map((notice) => ({ notice, isLocal: true }))]
    .filter(({ notice }) => !onlyUnread || !notice.readAt)
    .sort((first, second) => second.notice.createdAt.localeCompare(first.notice.createdAt))

  async function mark(notice) {
    if (currentWrite.current || notice?.readAt || (!notice && !remoteUnread)) return
    setMarkError('')
    const controller = new AbortController()
    const startingRevision = liveRevision.current
    currentWrite.current = controller
    currentRead.current?.abort()
    currentRead.current = null
    setMarking(true)
    try {
      const suffix = notice ? `/${encodeURIComponent(notice.id)}` : ''
      const result = await requestCrm(inboxPath(suffix), { method: 'PATCH', body: {}, signal: controller.signal })
      if (!controller.signal.aborted && liveRevision.current === startingRevision) showFeed(result)
    } catch (error) {
      if (!controller.signal.aborted) setMarkError(error.message)
    } finally {
      if (currentWrite.current === controller) {
        currentWrite.current = null
        setMarking(false)
        if (liveRevision.current !== startingRevision) refresh()
      }
    }
  }

  const markOpenedWebsiteLead = useEffectEvent(() => {
    const notice = remote.find(({ kind, leadId, readAt }) => kind === 'website_leads' && leadId === websiteLeadReadId && !readAt)
    if (notice) void mark(notice)
  })

  useEffect(() => {
    if (!websiteLeadReadId || !feed) return undefined
    const timer = window.setTimeout(() => markOpenedWebsiteLead(), 0)
    return () => window.clearTimeout(timer)
  }, [feed, websiteLeadReadId])

  function dismissPopup(id) {
    setPopups((current) => current.filter((entry) => entry.id !== id))
  }

  function view(notice, href) {
    dismissPopup(notice.id)
    if (notice.kind === 'website_leads' && notice.leadId && onOpenLead) {
      setExpanded(false)
      onOpenLead(notice.leadId)
      return
    }
    if (!notice.readAt) mark(notice)
    if (href) {
      setExpanded(false)
      return
    }
    if (notice.kind === 'support' && notice.caseId && onOpenSupport) {
      setExpanded(false)
      onOpenSupport(notice.caseId)
      return
    }
    if (!notice.orderId || !onOpenOrder) return
    setExpanded(false)
    onOpenOrder(notice.orderId)
  }

  function renderNotice(notice, compact = false) {
    const href = billingTarget(notice, companyPath)
    const opensResource = Boolean((notice.orderId && onOpenOrder) || (notice.caseId && onOpenSupport) || (notice.leadId && onOpenLead))
    return <NoticeRow notice={notice} href={href} opensResource={opensResource} compact={compact}
      disabled={notice.kind !== 'website_leads' && marking && !notice.readAt}
      onView={() => view(notice, href)} />
  }

  function renderLocalNotice(notice) {
    return <NoticeRow notice={notice} opensResource={Boolean(onOpenLocalNotice)} onView={() => {
      if (!notice.readAt) onReadLocalNotice?.(notice.id)
      if (onOpenLocalNotice) {
        setExpanded(false)
        onOpenLocalNotice(notice.id)
      }
    }} />
  }

  function markAll() {
    for (const { id } of localUnread) onReadLocalNotice?.(id)
    mark()
  }

  const noticePopups = visiblePopups.length > 0 && <ServiceNoticePopups notices={visiblePopups} onDismiss={dismissPopup}
    renderNotice={notice => renderNotice(notice, notice.kind === 'website_leads')} />
  if (!showInbox) return noticePopups || null

  return <div ref={container} className="crm-notification-center">
    <button ref={trigger} type="button" className="btn ghost crm-service-search crm-notification-trigger"
      title="Уведомления" aria-label={unread ? `Уведомления, непрочитанных ${unread}` : 'Уведомления'}
      aria-expanded={expanded} aria-controls={expanded ? panelId : undefined} onClick={() => {
        if (!expanded) refresh()
        setExpanded(!expanded)
      }}>
      <Icon name="bell" size={18} />
      {unread > 0 && <span className="crm-notification-count" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
    </button>
    {noticePopups}
    {expanded && <section ref={panel} id={panelId} className="crm-notification-panel" popover="manual" aria-label="Уведомления" tabIndex={-1}>
      <header className="crm-notification-heading">
        <h2>Уведомления</h2>
        <button type="button" className="btn ghost crm-notification-close" aria-label="Закрыть историю уведомлений" onClick={() => {
          setExpanded(false)
          trigger.current?.focus()
        }}><Icon name="close" size={16} /></button>
      </header>
      <div className="crm-notification-toolbar">
        <div className="crm-segments" aria-label="Фильтр уведомлений">
          <button type="button" aria-pressed={!onlyUnread} onClick={() => setOnlyUnread(false)}>Все</button>
          <button type="button" aria-pressed={onlyUnread} onClick={() => setOnlyUnread(true)}>Непрочитанные</button>
        </div>
        {unread > 0 && <button className="btn ghost" type="button"
          disabled={marking && !(localUnread.length && onReadLocalNotice)} onClick={markAll}>
          <Icon name="check" size={14} />Прочитать все
        </button>}
      </div>
      {markError && <p className="crm-notification-error" role="alert">{markError}</p>}
      {loadError && <p className="crm-notification-error" role="status">{loadError}</p>}
      {!feed && !loadError && !local.length && <CrmLoading mode="block" label="Загрузка уведомлений" />}
      {rows.length > 0 ? <ul className="crm-notification-list">
        {rows.map(({ notice, isLocal }) => <li key={`${isLocal ? 'local' : 'remote'}:${notice.id}`}>
          {isLocal ? renderLocalNotice(notice) : renderNotice(notice)}
        </li>)}
      </ul> : (feed || local.length > 0) && <p className="crm-notification-empty">{onlyUnread ? 'Нет непрочитанных уведомлений' : 'Уведомлений пока нет'}</p>}
    </section>}
  </div>
}
