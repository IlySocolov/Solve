import { lazy, Suspense, useId, useRef, useState } from 'react'
import CrmLoading from '../components/CrmLoading.jsx'
import Icon from '../components/Icon.jsx'
import './support-chat-button.css'

const SupportDialog = lazy(() => import('./SupportChat.jsx').then(({ SupportDialog }) => ({ default: SupportDialog })))

export default function SupportChatButton({ tenantSlug, userId, unread = false, onRead, className = '', refreshKey, openRequest }) {
  const id = useId()
  const trigger = useRef(null)
  const [open, setOpen] = useState(false)
  const [dismissedRequest, setDismissedRequest] = useState(null)
  const slug = tenantSlug ?? (typeof window === 'undefined' ? undefined : /^\/t\/([a-z\d-]+)(?:\/|$)/.exec(window.location.pathname)?.[1])
  const endpoint = slug ? `/api/t/${encodeURIComponent(slug)}/support` : '/api/service/support'
  const requested = openRequest && openRequest !== dismissedRequest ? openRequest : null
  const visible = open || Boolean(requested)
  return <div className="support-chat-launch">
    <button type="button" className={`support-chat-trigger ${className}`.trim()} ref={trigger}
      aria-label={unread ? 'Поддержка SOLVE, есть новые сообщения' : 'Поддержка SOLVE'} title="Поддержка SOLVE"
      aria-haspopup="dialog" aria-expanded={visible} aria-controls={visible ? id : undefined} onClick={() => setOpen(true)}>
      <Icon name="headset" size={20} />{unread && <span className="support-chat-unread" aria-hidden="true" />}
    </button>
    {visible && <Suspense fallback={<span className="support-chat-loading"><CrmLoading mode="inline" label="Загрузка чата" /></span>}>
      <SupportDialog key={requested?.caseId ?? 'active'} id={id} trigger={trigger} endpoint={endpoint} userId={slug ? userId : undefined}
        onRead={onRead} onClose={() => { setOpen(false); setDismissedRequest(requested) }} refreshKey={refreshKey} initialCaseId={requested?.caseId} />
    </Suspense>}
  </div>
}
