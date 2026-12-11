import { useCallback, useEffect, useRef, useState } from 'react'
import { requestCrm } from '../crm/data.js'
import ServiceNotifications from '../crm/ServiceNotifications.jsx'
import SupportChatButton from './SupportChatButton.jsx'

export default function TenantCommunications({ tenantSlug, userId, endpoint, companyPath, onSupportRevision, seenCase, showInbox = true }) {
  const [supportRevision, setSupportRevision] = useState('')
  const [supportNotices, setSupportNotices] = useState([])
  const [openRequest, setOpenRequest] = useState(null)
  const [seenFromDialog, setSeenFromDialog] = useState(null)
  const marked = useRef(new Set())
  const scope = `${tenantSlug}:${userId}:${endpoint}`
  const notifyRevision = useCallback((revision) => {
    setSupportRevision(revision)
    onSupportRevision?.(revision)
  }, [onSupportRevision])

  useEffect(() => {
    const seen = [seenFromDialog, seenCase].filter(Boolean)
    for (const notice of supportNotices) {
      const wasSeen = seen.some(({ caseId, messageId, status }) => notice.caseId === caseId && (
        notice.supportMessageId ? notice.supportMessageId === messageId : status === 'closed'
      ))
      const key = scope + ':' + notice.id
      if (!wasSeen || marked.current.has(key)) continue
      marked.current.add(key)
      void requestCrm(`${endpoint}/${encodeURIComponent(notice.id)}`, { method: 'PATCH', body: {} })
        .catch(() => marked.current.delete(key))
    }
  }, [endpoint, scope, seenCase, seenFromDialog, supportNotices])

  return <div className="tenant-communications">
    <ServiceNotifications key={scope} endpoint={endpoint} companyPath={companyPath} showInbox={showInbox}
      onSupportRevision={notifyRevision} onSupportNotices={setSupportNotices}
      onOpenSupport={(caseId) => setOpenRequest({ caseId })} />
    <SupportChatButton key={scope + ':support'} tenantSlug={tenantSlug} userId={userId} refreshKey={supportRevision} unread={supportNotices.length > 0}
      openRequest={openRequest} onRead={setSeenFromDialog} className="btn ghost" />
  </div>
}
