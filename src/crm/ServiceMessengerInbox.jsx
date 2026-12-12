import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import CrmLoading from '../components/CrmLoading.jsx'
import Icon from '../components/Icon.jsx'
import { DashboardStatusBadge, DashboardStatusControl } from './DashboardStatusControl.jsx'
import { api, crmApiPath, crmBranchPath, moscowDate, requestCrm, shortDate } from './data.js'
import { isMessengerAccessDenied, messengerAccessMessage } from './useServiceMessenger.js'
import { washPhoneMatcher as matchPhoneQuery } from './orderPhone.js'
import { formatStoredPhone } from './phone-format.js'
import { searchText } from './serviceSearch.js'
import { messengerAccountName } from './messengerAccountNames.js'
import avitoLogo from './messenger-icons/avito.svg'
import telegramLogo from './messenger-icons/telegram.svg'
import whatsappLogo from './messenger-icons/whatsapp.png'
import maxLogo from './messenger-icons/max.png'
import './service-messenger-inbox.css'

const providers = {
  avito: { label: 'Avito', icon: avitoLogo },
  telegram: { label: 'Telegram', icon: telegramLogo },
  whatsapp: { label: 'WhatsApp Business', icon: whatsappLogo },
  max: { label: 'MAX', icon: maxLogo },
}
const fileLimit = 8 * 1024 * 1024
const tagLimit = 40
const maxTags = 12
const searchLimit = 120
const conversationPath = '/messengers/conversations/'
const avitoSubscriptionPreview = /^перейдите\s+на\s+подписку[\s\p{P}]+[\s\S]*?доступ\s+к\s+чатам/iu
const avitoPageRefreshInterval = 20_000
const avitoPageRefreshKey = 'avito-page-refresh'
const emptyMessages = []
const emptyChat = { text: '', file: null, request: null, pending: false, error: '', sent: emptyMessages }
const fileSizeFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })
const conversationClock = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit' })
const conversationDate = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit' })
const conversationFullDate = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'long', timeStyle: 'short' })
const confirmedSendFailures = new Set([
  'MAX_MESSAGE_INVALID', 'MAX_ATTACHMENT_INVALID', 'MAX_UPLOAD_FAILED', 'MAX_CONVERSATION_UNKNOWN',
  'MAX_SEND_REJECTED', 'MAX_SEND_UNAVAILABLE',
  'AVITO_SEND_INPUT', 'AVITO_CHAT_NOT_FOUND', 'AVITO_ACCESS_DENIED', 'AVITO_BAD_REQUEST', 'AVITO_RATE_LIMITED',
  'AVITO_SUBSCRIPTION_REQUIRED', 'AVITO_RECONNECT',
])

function messageRequestId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

function sendFailure(reason, prepared) {
  if (!prepared) return 'Не удалось прочитать файл. Выберите его заново.'
  if (typeof reason.code === 'string' && reason.code.startsWith('MAX_')) return reason.message
  if (typeof reason.code === 'string' && reason.code.startsWith('AVITO_')) return reason.message
  if (reason.status === 413) return 'Размер файла должен быть до 8 МБ.'
  if (reason.status === 400) return 'Проверьте текст сообщения и вложение.'
  if (reason.status === 404) return 'Этот чат недоступен для отправки.'
  return 'Не удалось подтвердить отправку. Проверьте переписку перед повтором.'
}

function UnreadCount({ count }) {
  return <span className="crm-messenger-conversation-count" role="img" aria-label={`Непрочитанных сообщений ${count}`}>{count}</span>
}

function ConversationTime({ value, today }) {
  if (typeof value !== 'string' || !value) return null
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return null
  return <time className="crm-messenger-conversation-time" dateTime={date.toISOString()} title={conversationFullDate.format(date)}>
    {moscowDate(date) !== today && `${conversationDate.format(date)} `}{conversationClock.format(date)}
  </time>
}

function InboxHeading({ connections, conversations, unread, activeChannel, onChannelChange }) {
  const connected = new Set(connections.map(({ provider }) => provider))
  const counts = new Map()
  for (const conversation of conversations) {
    counts.set(conversation.provider, (counts.get(conversation.provider) ?? 0) + (conversation.unread ?? 0))
  }
  const total = unread ?? [...counts.values()].reduce((sum, count) => sum + count, 0)
  return <header className="crm-service-page-heading crm-messenger-titlebar">
    <div className="crm-messenger-title">
      <h1>Messenger</h1>
      {connected.size > 0 && <ul className="crm-messenger-provider-indicators" aria-label="Подключённые мессенджеры">
        {Object.entries(providers).filter(([id]) => connected.has(id)).map(([id, { label, icon }]) => {
          const count = counts.get(id) ?? 0
          const title = count ? `${label} · непрочитанных сообщений ${count}` : `${label} подключён`
          const current = activeChannel === id
          return <li key={id} data-provider={id}>
            <button type="button" className="crm-messenger-channel" aria-label={title} aria-pressed={current}
              title={current ? 'Показать все переписки' : `Показать переписки ${label}`}
              onClick={() => onChannelChange(current ? null : id)}>
              <img src={icon} width="24" height="24" alt="" />
              {count > 0 && <span aria-hidden="true">{count}</span>}
            </button>
          </li>
        })}
      </ul>}
    </div>
    <span className="crm-messenger-unread-total" aria-live="polite">
      Непрочитано <strong>{total}</strong>
    </span>
  </header>
}

function accountLabel(account, connections) {
  const { provider } = account
  const label = providers[provider]?.label ?? provider
  const name = messengerAccountName(account, connections.filter(peer => peer.provider === provider), label)
  return name === label ? label : `${label} · ${name}`
}

function httpsLink(value) {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value) || /[\s\p{Cc}]/u.test(value)) return ''
  try {
    const url = new URL(value)
    return url.username || url.password ? '' : url.href
  } catch {
    return ''
  }
}

const dialerLink = (value) => typeof value === 'string' && /^tel:\+?\d{5,15}$/.test(value) ? value : ''
const normalizeQuery = value => value.normalize('NFKC').trim().slice(0, searchLimit)

function ContactActions({ name, provider, phone, profileUrl, callUrl }) {
  const label = providers[provider]?.label ?? 'мессенджере'
  const profile = httpsLink(profileUrl)
  const application = httpsLink(callUrl)
  const display = phone ? formatStoredPhone(phone) : ''
  const phoneLink = /^[+\d\s().-]+$/.test(display) ? dialerLink('tel:' + display.replace(/[^\d+]/g, '')) : ''
  const dialer = dialerLink(callUrl) || phoneLink
  const callNumber = dialer && (dialer === phoneLink ? display : formatStoredPhone(dialer.slice(4)))
  if (!profile && !application && !dialer && !display && provider !== 'avito') return null
  return <div className="crm-messenger-contact-actions">
    {profile && <a className="crm-messenger-contact-link" href={profile} target="_blank" rel="noopener noreferrer"
      aria-label={`Открыть профиль ${name} в ${label}`}><Icon name="user" size={15} />Профиль</a>}
    {application && <a className="crm-messenger-contact-link" href={application} target="_blank" rel="noopener noreferrer"
      aria-label={`Позвонить в ${label}`}><Icon name="phone" size={15} />Позвонить в {label}</a>}
    {dialer && <a className="crm-messenger-contact-link" href={dialer} aria-label={`Позвонить по номеру ${callNumber}`}>
      <Icon name="phone" size={15} />{callNumber}
    </a>}
    {!dialer && display && <span className="crm-messenger-contact-note">{display}</span>}
    {!application && !dialer && provider === 'avito' && <span className="crm-messenger-contact-note"
      title="Авито не передаёт номер или ссылку для звонка в этот чат">Звонок недоступен</span>}
  </div>
}

function ThreadTags({ tags = [], path, readOnly, onChange, onAccessDenied, refresh }) {
  const [editing, setEditing] = useState(false)
  const [input, setInput] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [endpoint] = useState(() => crmApiPath(path + '/tags'))
  const request = useRef(null)

  useEffect(() => () => request.current?.abort(), [])

  async function change(action, tag) {
    if (readOnly || request.current || !tag) return
    const controller = new AbortController()
    request.current = controller
    setPending(true)
    setError('')
    try {
      const { tags: saved } = await requestCrm(endpoint, { method: 'POST', signal: controller.signal, body: { action, tag } })
      if (controller.signal.aborted) return
      if (!Array.isArray(saved)) throw new Error('Не удалось получить обновлённые метки.')
      onChange(saved)
      if (action === 'add') {
        setInput('')
        setEditing(false)
      }
    } catch (reason) {
      if (controller.signal.aborted) return
      if (['BRANCH_PLUGIN_DISABLED', 'BRANCH_PLUGIN_NOT_READY'].includes(reason.code)) refresh()
      else if (isMessengerAccessDenied(reason)) return onAccessDenied(reason)
      setError(reason.message || 'Не удалось изменить метки.')
    } finally {
      request.current = null
      if (!controller.signal.aborted) setPending(false)
    }
  }

  return <div className="crm-messenger-chat-tags">
    {tags.length > 0 && <div className="crm-messenger-tag-list" role="group" aria-label="Метки клиента">
      {tags.map((tag) => <span className="crm-messenger-tag" key={tag} title={tag}>
        <span>{tag}</span>
        {!readOnly && <button type="button" className="crm-messenger-tag-remove" aria-label={`Удалить метку «${tag}»`}
          disabled={pending} onClick={() => void change('remove', tag)}><Icon name="close" size={13} /></button>}
      </span>)}
    </div>}
    {!readOnly && tags.length < maxTags && (editing ? <form className="crm-messenger-tag-form" onSubmit={(event) => {
      event.preventDefault()
      void change('add', input.trim())
    }}>
      <input aria-label="Новая метка" placeholder="Новая метка" maxLength={tagLimit} value={input} autoFocus
        readOnly={pending} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => {
          if (event.key === 'Escape' && !pending) { setEditing(false); setError('') }
        }} />
      <button type="submit" className="crm-messenger-tag-control" disabled={pending || !input.trim()}>Добавить</button>
      <button type="button" className="crm-messenger-tag-control" aria-label="Отменить добавление метки" disabled={pending}
        onClick={() => { setEditing(false); setError('') }}><Icon name="close" size={14} /></button>
    </form> : <button type="button" className="crm-messenger-tag-control" aria-label="Добавить метку" disabled={pending}
      onClick={() => { setEditing(true); setError('') }}>+ Метка</button>)}
    {error && <p className="crm-messenger-inbox-error" role="alert">{error}</p>}
  </div>
}

function readAttachment(file, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const reader = new FileReader()
    const abort = () => reader.abort()
    signal.addEventListener('abort', abort, { once: true })
    reader.onload = () => resolve({
      name: file.name,
      type: file.type || 'application/octet-stream',
      base64: String(reader.result).split(',', 2)[1],
    })
    reader.onerror = () => reject(new Error('Не удалось прочитать файл.'))
    reader.onabort = () => reject(signal.reason)
    reader.onloadend = () => signal.removeEventListener('abort', abort)
    reader.readAsDataURL(file)
  })
}

function FileDetails({ file }) {
  const size = file.size >= 1024 * 1024 ? fileSizeFormat.format(file.size / (1024 * 1024)) + ' МБ'
    : file.size > 0 ? fileSizeFormat.format(Math.max(0.1, file.size / 1024)) + ' КБ' : ''
  return <span className="crm-messenger-file-label">
    <Icon name="file" size={16} /><span>{file.name}</span>{size && <small>{size}</small>}
  </span>
}

function MessageAttachment({ file }) {
  const photo = file.kind === 'photo'
  const source = photo ? file.previewUrl : file.kind === 'video' ? file.streamUrl : null
  const [unavailable, setUnavailable] = useState(null)
  if (!source || unavailable === source) return <FileDetails file={file} />
  return photo
    ? <img className="crm-messenger-message-media" src={source} alt={file.name || 'Фото'} loading="lazy"
        referrerPolicy="no-referrer" onError={() => setUnavailable(source)} />
    : <video className="crm-messenger-message-media" src={source} poster={file.previewUrl} controls playsInline
        preload="metadata" aria-label={file.name || 'Видео'} onError={() => setUnavailable(source)} />
}

function MessageDeliveryStatus({ status }) {
  if (status !== 'sent' && status !== 'read') return null
  const label = status === 'read' ? 'Прочитано' : 'Отправлено'
  return <span className="crm-messenger-delivery" data-status={status} role="img" title={label} aria-label={label}>
    <Icon name={status === 'read' ? 'checkDouble' : 'check'} size={15} />
  </span>
}

function Composer({ draft, onEdit, onSend, canAttach, maxLength, usesMax, sendAvailability }) {
  const input = useRef(null)
  const composing = useRef(false)
  const canSend = sendAvailability === 'ready' && !draft.pending && Boolean(draft.text.trim() || draft.file)

  function chooseFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (file.size > fileLimit) onEdit({ error: 'Размер файла должен быть до 8 МБ.' })
    else if (!file.size) onEdit({ error: 'Выберите файл с содержимым.' })
    else onEdit({ file })
  }

  return <form className="crm-messenger-composer" onSubmit={(event) => {
    event.preventDefault()
    if (canSend) void onSend()
  }}>
    {usesMax && <p className="crm-messenger-composer-status" role="status">
      {sendAvailability === 'reconnecting' && <>
        <img src="/brand/solve-icon.svg" alt="" width={12} height={12} className="crm-loading-gear" />
        <span>Восстанавливаем связь с MAX</span>
      </>}
      {sendAvailability === 'unavailable' && 'Проверьте подключение MAX в настройках'}
    </p>}
    {draft.error && <p className="crm-messenger-inbox-error" role="alert">{draft.error}</p>}
    {draft.file && <div className="crm-messenger-composer-file">
      <FileDetails file={draft.file} />
      <button type="button" className="btn ghost crm-messenger-icon-button" aria-label="Удалить вложение"
        title="Удалить вложение" disabled={draft.pending} onClick={() => onEdit({ file: null })}>
        <Icon name="close" size={16} />
      </button>
    </div>}
    <div className="crm-messenger-composer-controls" data-text-only={!canAttach || undefined}>
      {canAttach && <>
        <input ref={input} type="file" hidden onChange={chooseFile} />
        <button type="button" className="btn ghost crm-messenger-icon-button" aria-label="Прикрепить файл"
          title="Прикрепить файл" disabled={draft.pending} onClick={() => input.current?.click()}><Icon name="paperclip" size={19} /></button>
      </>}
      <textarea aria-label="Сообщение" placeholder="Напишите сообщение" rows={2} maxLength={maxLength} enterKeyHint="send"
        readOnly={draft.pending} value={draft.text} onChange={(event) => onEdit({ text: event.target.value })}
        onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.shiftKey || composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return
          event.preventDefault()
          if (canSend && !event.repeat) event.currentTarget.form?.requestSubmit()
        }} />
      <button type="submit" className="btn solid" disabled={!canSend}>
        {draft.pending ? 'Отправляем…' : 'Отправить'}
      </button>
    </div>
  </form>
}

function scrollToEnd(element) {
  if (element) element.scrollTop = element.scrollHeight
}

function MessengerThread({ conversation, accountName, selection, draft, refresh, onHistory, onAvitoPreview, onTags, onBack, onEdit, onSend, onAccessDenied, readOnly, dashboard }) {
  const { id, name, provider, phone, profileUrl, callUrl, tags, updatedAt, unread, deliveryUpdatedAt,
    lastMessageDeliveryStatus, mediaRevision, notificationUnread = 0 } = conversation
  const path = conversationPath + encodeURIComponent(id)
  const maxCanCompose = provider === 'max' && ['reconnecting', 'unavailable'].includes(conversation.sendAvailability)
  const [thread, setThread] = useState(null)
  const [retry, setRetry] = useState(0)
  const [readError, setReadError] = useState('')
  const [nearBottom, setNearBottom] = useState(true)
  const history = useRef(null)
  const historyRequest = useRef(null)
  const [historyPage, setHistoryPage] = useState(null)
  const stickToEnd = useRef(true)
  const latestSent = draft.sent.at(-1)?.id
  const seenSent = useRef(latestSent)
  const received = thread?.messages ?? emptyMessages
  const messages = useMemo(() => {
    if (!draft.sent.length && !historyPage?.messages?.length) return received
    const merged = new Map([...(historyPage?.messages ?? []), ...draft.sent, ...received].map(message => [message.id, message]))
    return [...merged.values()].sort((left, right) => left.createdAt.localeCompare(right.createdAt))
  }, [draft.sent, historyPage?.messages, received])
  const historyOffset = historyPage ? historyPage.nextOffset : thread?.nextOffset

  useEffect(() => () => historyRequest.current?.abort(), [])

  useEffect(() => {
    const controller = new AbortController()
    api(path, { signal: controller.signal, cache: 'no-store' }).then(({ messages, readThrough, nextOffset, ...contact }) => {
      if (controller.signal.aborted) return
      setThread({ messages, through: readThrough ?? messages.at(-1)?.id, updatedAt, unread, notificationUnread, nextOffset,
        profileUrl: contact.profileUrl, callUrl: contact.callUrl, phone: contact.phone })
      onHistory(id, messages)
      if (conversation.provider === 'avito') {
        const latest = messages.at(-1)
        onAvitoPreview(id, latest?.text || latest?.attachment?.name || '')
      }
    }).catch(reason => {
      if (controller.signal.aborted) return
      if (isMessengerAccessDenied(reason)) {
        setThread(null)
        onAccessDenied(reason)
      } else {
        const subscriptionRequired = reason.code === 'AVITO_SUBSCRIPTION_REQUIRED'
        const blocksSend = subscriptionRequired || ['AVITO_ACCESS_DENIED',
          'AVITO_RECONNECT', 'AVITO_TOKEN_REJECTED', 'AVITO_CHAT_NOT_FOUND'].includes(reason.code)
        if (conversation.provider === 'avito' && blocksSend) {
          onAvitoPreview(id, subscriptionRequired ? null : '')
          historyRequest.current?.abort()
          setHistoryPage(null)
        }
        setThread(previous => ({
          messages: blocksSend ? emptyMessages : previous?.messages ?? emptyMessages,
          error: subscriptionRequired ? 'Авито ограничил доступ к истории этого чата. Проверьте подписку с Messenger API.'
            : blocksSend ? reason.message : 'Не удалось обновить переписку.',
          blocksSend,
        }))
      }
    })
    return () => controller.abort()
  }, [conversation.provider, deliveryUpdatedAt, id, lastMessageDeliveryStatus, mediaRevision, notificationUnread, onAccessDenied,
    onAvitoPreview, onHistory, path, retry, selection, unread, updatedAt])

  const pollAvitoHistory = provider === 'avito' && Boolean(thread && !thread.blocksSend)
  useEffect(() => {
    if (!pollAvitoHistory) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') setRetry(value => value + 1)
    }, 15_000)
    return () => window.clearInterval(timer)
  }, [pollAvitoHistory])

  const through = thread?.updatedAt === updatedAt && thread?.unread === unread && thread?.notificationUnread === notificationUnread
    ? thread?.through : null
  useEffect(() => {
    if (readOnly || !through || !(unread > 0 || notificationUnread > 0) || !nearBottom) return
    const controller = new AbortController()
    api(path + '/read', { signal: controller.signal, method: 'POST', body: { through } }).then(() => {
      if (controller.signal.aborted) return
      setReadError('')
      refresh()
    }).catch(reason => {
      if (controller.signal.aborted) return
      if (reason.code === 'BRANCH_PLUGIN_DISABLED' || reason.code === 'BRANCH_PLUGIN_NOT_READY') return refresh()
      if (isMessengerAccessDenied(reason)) {
        setThread(null)
        onAccessDenied(reason)
      } else setReadError('Не удалось отметить сообщения прочитанными.')
    })
    return () => controller.abort()
  }, [nearBottom, notificationUnread, onAccessDenied, path, readOnly, refresh, retry, through, unread])

  useLayoutEffect(() => {
    stickToEnd.current = true
    scrollToEnd(history.current)
  }, [selection])

  useLayoutEffect(() => {
    const justSent = latestSent && seenSent.current !== latestSent
    seenSent.current = latestSent
    if (justSent) stickToEnd.current = true
    if (stickToEnd.current) scrollToEnd(history.current)
  }, [latestSent, messages])

  useEffect(() => {
    const element = history.current
    if (typeof ResizeObserver === 'undefined' || !element) return
    const resize = new ResizeObserver(() => { if (stickToEnd.current) scrollToEnd(element) })
    resize.observe(element)
    return () => resize.disconnect()
  }, [])

  async function loadEarlier() {
    if (!Number.isInteger(historyOffset) || historyRequest.current) return
    const controller = new AbortController()
    historyRequest.current = controller
    setHistoryPage(previous => ({ ...previous, nextOffset: historyOffset, loading: true, error: '' }))
    try {
      const { messages: earlier, nextOffset } = await api(path + '?offset=' + historyOffset, { signal: controller.signal, cache: 'no-store' })
      if (!controller.signal.aborted) {
        stickToEnd.current = false
        setHistoryPage(previous => ({ messages: [...(previous?.messages ?? []), ...earlier], nextOffset }))
      }
    } catch (reason) {
      if (controller.signal.aborted) return
      if (isMessengerAccessDenied(reason)) onAccessDenied(reason)
      else setHistoryPage(previous => ({ ...previous, loading: false, error: 'Не удалось загрузить ранние сообщения.' }))
    } finally {
      historyRequest.current = null
    }
  }

  const error = thread?.error || readError
  return <section className="crm-messenger-thread" aria-label={name || 'Сообщения'}>
    <header className="crm-messenger-chat-heading">
      <button type="button" className="btn ghost crm-messenger-icon-button crm-messenger-chat-back"
        aria-label="К списку переписок" onClick={onBack}><Icon name="chevLeft" size={20} /></button>
      <div className="crm-messenger-chat-contact">
        <div className="crm-messenger-chat-title">
          <h2>{name}</h2>
          <ThreadTags path={path} tags={tags} readOnly={readOnly} refresh={refresh}
            onChange={(saved) => onTags(id, saved)} onAccessDenied={onAccessDenied} />
          {dashboard && Object.hasOwn(providers, provider) && <DashboardStatusControl dashboard={dashboard} item={{
            source: 'messenger', itemId: id, provider, title: name?.trim() || 'Переписка',
            detail: [accountName, formatStoredPhone(phone ?? thread?.phone)].filter(Boolean).join(' · '),
            sourceCreatedAt: conversation.lastMessageAt ?? updatedAt,
          }} />}
        </div>
        {accountName && <span className="crm-messenger-account-label" title={accountName}>{accountName}</span>}
        <ContactActions name={name} provider={provider} phone={phone ?? thread?.phone}
          profileUrl={profileUrl ?? thread?.profileUrl} callUrl={callUrl ?? thread?.callUrl} />
      </div>
    </header>
    {error && <div className="crm-messenger-chat-error">
      <p className="crm-messenger-inbox-error" role="status">{error}</p>
      <button type="button" className="btn ghost" onClick={() => {
        setReadError('')
        setRetry(value => value + 1)
      }}>Повторить</button>
    </div>}
    <div ref={history} className="crm-messenger-message-history" aria-label="История сообщений" tabIndex={0}
      onScroll={(event) => {
        const element = event.currentTarget
        const atEnd = element.scrollHeight - element.scrollTop - element.clientHeight <= 72
        stickToEnd.current = atEnd
        setNearBottom(atEnd)
      }}>
      {!thread && <CrmLoading mode="inline" label="Загрузка переписки" />}
      {Number.isInteger(historyOffset) && <button type="button" className="btn ghost crm-messenger-load-more"
        disabled={historyPage?.loading} onClick={() => void loadEarlier()}>
        {historyPage?.loading ? 'Загружаем…' : 'Загрузить ранние сообщения'}
      </button>}
      {historyPage?.error && <p className="crm-messenger-inbox-error" role="status">{historyPage.error}</p>}
      {!thread?.blocksSend && messages.length > 0 && <ul className="crm-messenger-messages">
        {messages.map((message) => <li key={message.id} data-direction={message.direction}>
          {message.text && <p>{message.text}</p>}
          {message.attachment?.name && <MessageAttachment file={message.attachment} />}
          <div className="crm-messenger-message-meta">
            <time dateTime={message.createdAt}>{shortDate(message.createdAt)}</time>
            {message.direction === 'outgoing' && <MessageDeliveryStatus status={message.deliveryStatus ?? 'sent'} />}
          </div>
        </li>)}
      </ul>}
    </div>
    {!readOnly && (conversation.canSend === true || maxCanCompose) && !thread?.blocksSend && (thread || provider !== 'avito') &&
      <Composer draft={draft} onEdit={onEdit} onSend={onSend}
      canAttach={conversation.canAttach !== false} maxLength={conversation.textLimit ?? 4000}
      usesMax={provider === 'max'} sendAvailability={maxCanCompose ? conversation.sendAvailability : 'ready'} />}
  </section>
}

export default function ServiceMessengerInbox({ conversations, connections = [], channelOffsets, accountOffsets, unread, error, refresh,
  onAccessDenied, readOnly = false, openConversation, showConnectionPrompt, onOpenSettings, updating = false, dashboard,
  showDemoConversations = false }) {
  const [selection, setSelection] = useState(null)
  const [channel, setChannel] = useState(null)
  const [accountFilter, setAccountFilter] = useState('')
  const [query, setQuery] = useState('')
  const [chats, setChats] = useState(() => new Map())
  const [channelPages, setChannelPages] = useState(() => new Map())
  const [avitoPreviews, setAvitoPreviews] = useState(() => new Map())
  const [tagSearch, setTagSearch] = useState(null)
  const [tagEdits, setTagEdits] = useState(() => new Map())
  const [scope] = useState(crmBranchPath)
  const [accessError, setAccessError] = useState('')
  const activeRequests = useRef(new Map())
  const lastRefreshedAvitoPage = useRef(null)
  const openedNotice = useRef(null)
  const revoked = useRef(false)
  const search = useRef(null)
  const list = useRef(null)
  const today = moscowDate()
  const dashboardItems = dashboard?.items
  const dashboardStatuses = useMemo(() => new Map(dashboardItems
    ?.filter(({ source }) => source === 'messenger').map(({ itemId, status }) => [itemId, status])), [dashboardItems])
  const liveConnections = showDemoConversations ? connections : connections.filter(({ demo }) => demo !== true)
  const liveConversations = showDemoConversations ? conversations : conversations.filter(({ demo }) => demo !== true)
  const liveUnread = liveConversations.length === conversations.length && liveConnections.length === connections.length ? unread : undefined
  const activeChannel = liveConnections.some(({ provider }) => provider === channel) ? channel : null
  const accountsById = new Map(liveConnections.map(account => [account.id, account]))
  const accountCounts = new Map()
  for (const { provider } of liveConnections) accountCounts.set(provider, (accountCounts.get(provider) ?? 0) + 1)
  const visibleAccounts = liveConnections.filter(({ provider }) => !activeChannel || provider === activeChannel)
  const activeAccount = visibleAccounts.some(({ id }) => id === accountFilter) ? accountFilter : ''
  const hasOlderAvitoPages = visibleAccounts.some(({ id, provider, inboxError }) =>
    provider === 'avito' && !inboxError && (!activeAccount || activeAccount === id) && channelPages.get(id)?.loadedPages?.length)
  const showAccountFilter = visibleAccounts.some(({ provider }) => accountCounts.get(provider) > 1)
  function getPageOffset(account) {
    const saved = channelPages.get(account.id)
    if (saved) return saved.nextOffset
    return accountOffsets?.[account.id] ?? (accountCounts.get(account.provider) === 1 ? channelOffsets?.[account.provider] : null)
  }
  const pagingAccount = visibleAccounts.filter(account => !account.inboxError && (!activeAccount || account.id === activeAccount) &&
    Number.isInteger(getPageOffset(account))).sort((left, right) => getPageOffset(left) - getPageOffset(right))[0]
  const activePage = channelPages.get(pagingAccount?.id)
  const nextChannelOffset = pagingAccount ? getPageOffset(pagingAccount) : null
  function conversationAccount(chat) {
    const account = accountsById.get(chat?.connectionId)
    return account && accountCounts.get(account.provider) > 1 ? accountLabel(account, liveConnections) : ''
  }
  const olderChats = liveConnections.flatMap(({ id, inboxError }) => inboxError ? [] : channelPages.get(id)?.conversations ?? [])
  const inboxErrors = liveConnections.filter(({ inboxError }) => inboxError)
  const availableProviders = new Set(liveConnections.filter(({ inboxError }) => !inboxError).map(({ provider }) => provider))
  const searchChannels = liveConnections.filter(({ inboxError }) => !inboxError).map(({ id }) => id).sort().join('|')
  const providerKey = [...availableProviders].sort().join('|')
  const normalizedQuery = normalizeQuery(query)
  const searchResult = tagSearch?.query === normalizedQuery && tagSearch.channels === searchChannels ? tagSearch : null
  const taggedMatches = (searchResult?.conversations ?? []).filter(({ provider, demo }) => demo !== true && availableProviders.has(provider))
  const matchingIds = new Set(taggedMatches.map(({ id }) => id))
  const liveById = new Map(liveConversations.map(chat => [chat.id, chat]))
  const editFor = id => {
    const edit = tagEdits.get(id)
    const current = liveById.get(id)
    return edit && (!current || edit.previous === current) ? edit : null
  }
  const withTags = chat => {
    const edit = editFor(chat.id)
    return edit ? { ...chat, tags: edit.tags } : chat
  }
  const displayedChats = (olderChats.length || taggedMatches.length
    ? [...new Map([...taggedMatches, ...olderChats, ...liveConversations].map(chat => [chat.id, chat])).values()]
      .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
    : liveConversations).map(withTags)
  const hasInbox = displayedChats.length > 0 || availableProviders.size > 0
  const needsConnection = showConnectionPrompt && !error && !updating && !liveConnections.length && !displayedChats.length
  const channelConversations = displayedChats.filter(({ provider, connectionId }) =>
    (!activeChannel || activeChannel === provider) && (!activeAccount || activeAccount === connectionId))
  const nameQuery = searchText(normalizedQuery)
  const matchesPhone = matchPhoneQuery(normalizedQuery)
  const visibleConversations = normalizedQuery ? channelConversations.filter(({ id, name, phone, tags }) =>
    (nameQuery && (searchText(name).includes(nameQuery) || tags?.some(tag => searchText(tag).includes(nameQuery)))) ||
    matchesPhone(phone) || (matchingIds.has(id) && !editFor(id))) : channelConversations
  const selected = channelConversations.find(({ id }) => id === selection?.id) ??
    (selection?.searchHit && selection.channels === searchChannels && availableProviders.has(selection.searchHit.provider)
      ? withTags(selection.searchHit) : undefined)
  const draft = chats.get(selected?.id) ?? emptyChat
  const noticeId = openConversation?.id
  const noticeNonce = openConversation?.nonce
  const noticeChat = liveById.get(noticeId) ?? olderChats.find(({ id }) => id === noticeId)

  useEffect(() => {
    const requests = activeRequests.current
    return () => requests.forEach(controller => controller.abort())
  }, [])

  const denyAccess = useCallback((reason) => {
    if (revoked.current) return
    revoked.current = true
    activeRequests.current.forEach(controller => controller.abort())
    activeRequests.current.clear()
    setChats(new Map())
    setChannelPages(new Map())
    setAvitoPreviews(new Map())
    setTagSearch(null)
    setTagEdits(new Map())
    setSelection(null)
    setChannel(null)
    setAccountFilter('')
    setQuery('')
    setAccessError(messengerAccessMessage(reason))
    onAccessDenied?.(reason)
  }, [onAccessDenied])

  const refreshVisibleAvitoPage = useEffectEvent(async () => {
    const requests = activeRequests.current
    const sidebar = list.current
    if (!sidebar || readOnly || revoked.current || requests.has(avitoPageRefreshKey) || document.visibilityState !== 'visible') return
    const bounds = sidebar.getBoundingClientRect()
    const top = Math.max(bounds.top, 0)
    const bottom = Math.min(bounds.bottom, window.innerHeight)
    if (bottom <= top) return
    const visibleRows = new Set()
    for (const row of sidebar.querySelectorAll('[data-avito-sent]')) {
      const position = row.getBoundingClientRect()
      if (position.top < bottom && position.bottom > top) visibleRows.add(row.dataset.avitoSent)
    }
    if (!visibleRows.size) return
    const candidates = visibleAccounts.flatMap(({ id, provider, inboxError }) => {
      if (provider !== 'avito' || inboxError || (activeAccount && activeAccount !== id) || requests.has('channel:' + id)) return []
      return (channelPages.get(id)?.loadedPages ?? []).filter(({ ids }) => ids.some(chatId => visibleRows.has(chatId)))
        .map(({ offset }) => ({ id, offset, key: id + ':' + offset }))
    })
    if (!candidates.length) return
    const previousIndex = candidates.findIndex(({ key }) => key === lastRefreshedAvitoPage.current)
    const { id, offset, key } = candidates[(previousIndex + 1) % candidates.length]
    lastRefreshedAvitoPage.current = key
    const controller = new AbortController()
    requests.set(avitoPageRefreshKey, controller)
    try {
      const params = new URLSearchParams({ channel: 'avito', connection: id, offset: String(offset) })
      const page = await requestCrm(`/api${scope}/messengers?${params}`, { signal: controller.signal, cache: 'no-store' })
      if (controller.signal.aborted || revoked.current) return
      if (!page.connections.some(connection => connection.id === id && !connection.demo && !connection.inboxError)) return
      const fresh = new Map(page.conversations.filter(chat => chat.connectionId === id && !chat.demo).map(chat => [chat.id, chat]))
      if (!fresh.size) return
      setChannelPages(previous => {
        const saved = previous.get(id)
        if (!saved) return previous
        const conversations = saved.conversations.map(chat => fresh.get(chat.id) ?? chat)
        return new Map(previous).set(id, { ...saved, conversations })
      })
    } catch (reason) {
      if (!controller.signal.aborted && isMessengerAccessDenied(reason) &&
          !['BRANCH_PLUGIN_DISABLED', 'BRANCH_PLUGIN_NOT_READY'].includes(reason.code)) denyAccess(reason)
    } finally {
      if (requests.get(avitoPageRefreshKey) === controller) requests.delete(avitoPageRefreshKey)
    }
  })

  useEffect(() => {
    if (readOnly || accessError || !hasOlderAvitoPages) return
    const requests = activeRequests.current
    const timer = window.setInterval(() => { void refreshVisibleAvitoPage() }, avitoPageRefreshInterval)
    return () => {
      window.clearInterval(timer)
      requests.get(avitoPageRefreshKey)?.abort()
    }
  }, [accessError, hasOlderAvitoPages, readOnly])

  useEffect(() => {
    if (!normalizedQuery || !searchChannels || revoked.current) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const { conversations: matches } = await requestCrm(`/api${scope}/messengers/tagged?query=` + encodeURIComponent(normalizedQuery),
          { signal: controller.signal, cache: 'no-store' })
        if (!controller.signal.aborted && !revoked.current) setTagSearch({ query: normalizedQuery, channels: searchChannels, conversations: matches })
      } catch (reason) {
        if (controller.signal.aborted || revoked.current) return
        if (isMessengerAccessDenied(reason) && !['BRANCH_PLUGIN_DISABLED', 'BRANCH_PLUGIN_NOT_READY'].includes(reason.code)) return denyAccess(reason)
        setTagSearch({ query: normalizedQuery, channels: searchChannels, error: true })
      }
    }, 250)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [normalizedQuery, searchChannels, tagEdits, scope, denyAccess])

  useEffect(() => {
    if (!noticeId || noticeNonce == null || !searchChannels || revoked.current || openedNotice.current === noticeNonce) return
    const activeProviders = providerKey.split('|')
    const controller = new AbortController()
    function select(chat, cached) {
      if (controller.signal.aborted || revoked.current || chat?.id !== noticeId ||
        (chat.demo === true && !showDemoConversations) || !activeProviders.includes(chat.provider)) return
      openedNotice.current = noticeNonce
      setChannel(null)
      setAccountFilter('')
      setQuery('')
      setTagSearch(null)
      setSelection({ id: noticeId, ...(cached && { searchHit: chat, channels: searchChannels }) })
    }
    if (noticeChat) select(noticeChat, false)
    else {
      requestCrm(`/api${scope}${conversationPath}${encodeURIComponent(noticeId)}/contact`, { signal: controller.signal, cache: 'no-store' })
        .then(result => select(result.conversation ?? result, true))
        .catch(reason => {
          if (!controller.signal.aborted && isMessengerAccessDenied(reason) &&
            !['BRANCH_PLUGIN_DISABLED', 'BRANCH_PLUGIN_NOT_READY'].includes(reason.code)) denyAccess(reason)
        })
    }
    return () => controller.abort()
  }, [noticeId, noticeNonce, noticeChat, providerKey, searchChannels, scope, denyAccess, showDemoConversations])

  function updateTags(id, tags) {
    if (revoked.current || !Array.isArray(tags)) return
    setTagEdits(previous => new Map(previous).set(id, { tags, previous: liveById.get(id) }))
    refresh()
  }

  const updateChat = useCallback((id, change) => {
    if (revoked.current) return
    setChats(previous => {
      const current = previous.get(id) ?? emptyChat
      const next = change(current)
      return next === current ? previous : new Map(previous).set(id, next)
    })
  }, [])

  const onHistory = useCallback((id, messages) => {
    updateChat(id, current => {
      if (!current.sent.length) return current
      const received = new Set(messages.map(({ id }) => id))
      const sent = current.sent.filter(({ id }) => !received.has(id))
      return sent.length === current.sent.length ? current : { ...current, sent }
    })
  }, [updateChat])

  const onAvitoPreview = useCallback((id, preview) => {
    if (revoked.current) return
    setAvitoPreviews(previous => previous.get(id) === preview ? previous : new Map(previous).set(id, preview))
  }, [])

  function conversationPreview(conversation) {
    if (conversation.provider !== 'avito') return conversation.preview
    const confirmedPreview = avitoPreviews.get(conversation.id)
    if (confirmedPreview === null) return 'История ограничена Авито'
    const preview = conversation.preview?.trim() ?? ''
    return preview && !avitoSubscriptionPreview.test(preview) ? preview : confirmedPreview
  }

  function changeDraft(fields) {
    if (!selected || activeRequests.current.has(selected.id)) return
    updateChat(selected.id, current => ({ ...current, error: '', ...fields }))
  }

  function changeQuery(value) {
    setQuery(value)
    if (normalizeQuery(value) !== normalizedQuery) setTagSearch(null)
    if (list.current) list.current.scrollTop = 0
  }

  function selectConversation(conversation) {
    const { id } = conversation
    const loaded = liveById.has(id) || olderChats.some(chat => chat.id === id)
    setSelection({ id, ...(!loaded && { searchHit: conversation, channels: searchChannels }) })
  }

  async function loadEarlierChats() {
    if (!Number.isInteger(nextChannelOffset) || !pagingAccount || revoked.current) return
    const { id, provider } = pagingAccount
    const requestKey = 'channel:' + id
    if (activeRequests.current.has(requestKey)) return
    const controller = new AbortController()
    activeRequests.current.set(requestKey, controller)
    const updatePage = change => setChannelPages(previous => new Map(previous).set(id, change(previous.get(id))))
    updatePage(previous => ({ ...previous, nextOffset: nextChannelOffset, loading: true, error: '' }))
    try {
      const params = new URLSearchParams({ channel: provider, connection: id, offset: String(nextChannelOffset) })
      const page = await api('/messengers?' + params,
        { signal: controller.signal, cache: 'no-store' })
      if (controller.signal.aborted || revoked.current) return
      const current = page.connections.find(connection => connection.id === id && connection.demo !== true)
      if (!current || current.inboxError) throw new Error('Канал Messenger недоступен.')
      const conversations = page.conversations.filter(({ connectionId, demo }) =>
        demo !== true && (connectionId === id || (!connectionId && accountCounts.get(provider) === 1)))
      updatePage(previous => ({
        conversations: [...(previous?.conversations ?? []), ...conversations],
        ...(provider === 'avito' && {
          loadedPages: [...(previous?.loadedPages ?? []), { offset: nextChannelOffset, ids: conversations.map(chat => chat.id) }],
        }),
        nextOffset: page.accountOffsets?.[id] ?? page.channelOffsets?.[provider] ?? null,
      }))
    } catch (reason) {
      if (controller.signal.aborted || revoked.current) return
      if (isMessengerAccessDenied(reason)) denyAccess(reason)
      else updatePage(previous => ({ ...previous, loading: false, error: 'Не удалось загрузить ранние переписки.' }))
    } finally {
      activeRequests.current.delete(requestKey)
    }
  }

  async function send() {
    if (readOnly || revoked.current || selected?.canSend !== true || activeRequests.current.has(selected.id)) return
    const { id } = selected
    const { file, request } = draft
    const text = draft.text.trim()
    if (!text && !file) return
    const requestId = request?.text === text && request.file === file ? request.id : messageRequestId()
    const controller = new AbortController()
    activeRequests.current.set(id, controller)
    updateChat(id, current => ({ ...current, pending: true, request: { id: requestId, text, file }, error: '' }))
    let prepared = !file
    try {
      const attachment = file ? await readAttachment(file, controller.signal) : undefined
      prepared = true
      if (controller.signal.aborted) return
      const { message } = await api(conversationPath + encodeURIComponent(id) + '/messages', {
        method: 'POST', signal: controller.signal,
        body: { requestId, text, ...(attachment && { attachment }) },
      })
      if (!message?.id) throw new Error('Сообщение не получено.')
      if (controller.signal.aborted) return
      updateChat(id, current => ({
        ...emptyChat, sent: [...current.sent.filter(({ id }) => id !== message.id), message],
      }))
      refresh()
    } catch (reason) {
      if (!controller.signal.aborted) {
        if (isMessengerAccessDenied(reason) && reason.code !== 'BRANCH_PLUGIN_DISABLED') {
          denyAccess(reason)
          return
        }
        updateChat(id, current => ({
          ...current, pending: false, error: sendFailure(reason, prepared),
          request: confirmedSendFailures.has(reason.code) ? null : current.request,
        }))
        if (prepared) refresh()
      }
    } finally {
      activeRequests.current.delete(id)
    }
  }

  if (accessError) return <div className="crm-messenger-page">
    <header className="crm-service-page-heading crm-messenger-titlebar"><h1>Messenger</h1></header>
    <div className="crm-panel crm-messenger-empty"><p className="crm-messenger-inbox-error" role="status">{accessError}</p></div>
  </div>

  return <div className="crm-messenger-page">
    <InboxHeading connections={liveConnections} conversations={liveConversations} unread={liveUnread} activeChannel={activeChannel}
      onChannelChange={(provider) => { setChannel(provider); setAccountFilter(''); setSelection(null) }} />
    {error && <p className="crm-messenger-inbox-error" role="status">{error}</p>}
    {updating && <div className="crm-messenger-refresh-status">
      <CrmLoading mode="inline" label="Обновление" showLabel />
    </div>}
    {readOnly && !needsConnection && (!updating || hasInbox) &&
      <p className="crm-messenger-inbox-error" role="status">Отправка сообщений и изменение меток недоступны. Историю можно просматривать.</p>}
    {inboxErrors.map(({ id, inboxError }) =>
      <p key={id} className="crm-messenger-inbox-error" role="status">{inboxError}</p>)}
    {hasInbox ? <div className="crm-panel crm-messenger-inbox" data-thread-open={Boolean(selected) || undefined}>
      <div className="crm-messenger-sidebar">
        {showAccountFilter && <label className="crm-messenger-account-filter">
          <span>Аккаунт</span>
          <select value={activeAccount} onChange={(event) => { setAccountFilter(event.target.value); setSelection(null) }}>
            <option value="">Все аккаунты</option>
            {visibleAccounts.map(account => <option key={account.id} value={account.id}>{accountLabel(account, liveConnections)}</option>)}
          </select>
        </label>}
        <div className="crm-messenger-search" role="search" aria-label="Messenger">
          <button type="button" className="crm-messenger-search-button" aria-label="Перейти к поиску по чатам"
            onClick={() => search.current?.focus()}>
            <Icon name="search" size={17} />
          </button>
          <div className="crm-messenger-search-field">
            <input ref={search} type="search" aria-label="Поиск по чатам" placeholder="Имя, телефон или метка" maxLength={searchLimit}
              value={query} onChange={(event) => changeQuery(event.target.value)} />
            {query && <button type="button" className="crm-messenger-search-clear" aria-label="Очистить поиск"
              title="Очистить поиск" onClick={() => { changeQuery(''); search.current?.focus() }}>
              <Icon name="close" size={15} />
            </button>}
          </div>
        </div>
        <nav ref={list} key={activeAccount || activeChannel || 'all'} className="crm-messenger-conversations" aria-label="Переписки">
          {visibleConversations.map((conversation) => {
            const preview = conversationPreview(conversation)
            const provider = providers[conversation.provider]
            const accountName = conversationAccount(conversation)
            const tags = conversation.tags?.length > 0 && <span className="crm-messenger-conversation-tags" title={conversation.tags.join(', ')}>
              {conversation.tags.slice(0, 3).map(tag => <span className="crm-messenger-tag" key={tag}><span>{tag}</span></span>)}
              {conversation.tags.length > 3 && <span className="crm-messenger-tag">+{conversation.tags.length - 3}</span>}
            </span>
            return <button key={conversation.id} type="button" className="crm-messenger-conversation"
              data-avito-sent={conversation.provider === 'avito' && conversation.lastMessageDeliveryStatus === 'sent' ? conversation.id : undefined}
              data-unread={conversation.unread > 0 || undefined} aria-current={conversation.id === selected?.id ? 'true' : undefined}
              onClick={() => selectConversation(conversation)}>
              <span className="crm-messenger-conversation-name">
                {provider && <img src={provider.icon} width="17" height="17" alt={provider.label} title={provider.label} />}
                <strong title={conversation.name}>{conversation.name}</strong>
                {dashboard && tags}
                <DashboardStatusBadge status={dashboardStatuses.get(conversation.id)} className="crm-messenger-conversation-status" />
                <ConversationTime value={conversation.lastMessageAt} today={today} />
              </span>
              {conversation.phone && <span className="crm-messenger-conversation-phone">{formatStoredPhone(conversation.phone)}</span>}
              {accountName && <span className="crm-messenger-account-label" title={accountName}>{accountName}</span>}
              {(preview || conversation.lastMessageDeliveryStatus) && <span className="crm-messenger-conversation-preview">
                <MessageDeliveryStatus status={conversation.lastMessageDeliveryStatus} />
                <span>{preview}</span>
              </span>}
              {!dashboard && tags}
              {conversation.unread > 0 && <UnreadCount count={conversation.unread} />}
            </button>
          })}
          {!updating && visibleConversations.length === 0 && <p className="crm-messenger-search-empty" role="status">
            {normalizedQuery ? searchResult?.error ? 'Не удалось поискать по всем меткам.'
              : searchChannels && !searchResult ? 'Ищем чаты…' : 'Чаты не найдены.' : 'Сообщений пока нет.'}
          </p>}
          {Number.isInteger(nextChannelOffset) && <button type="button" className="btn ghost crm-messenger-load-more"
            disabled={activePage?.loading} onClick={() => void loadEarlierChats()}>
            {activePage?.loading ? 'Загружаем…' : 'Загрузить ранние переписки'}
          </button>}
          {activePage?.error && <p className="crm-messenger-inbox-error" role="status">{activePage.error}</p>}
        </nav>
      </div>
      {selected ? <MessengerThread key={selected.id} conversation={selected} accountName={conversationAccount(selected)} selection={selection} draft={draft}
        refresh={refresh} onHistory={onHistory} onAvitoPreview={onAvitoPreview} onTags={updateTags}
        onBack={() => setSelection(null)} onEdit={changeDraft} onSend={send}
        onAccessDenied={denyAccess} readOnly={readOnly} dashboard={dashboard} />
        : <div className="crm-messenger-empty"><p>Выберите переписку.</p></div>}
    </div> : !updating && !inboxErrors.length &&
      <div className="crm-panel crm-messenger-empty">
        {needsConnection ? <div className="crm-messenger-empty-content">
          <p>Подключите мессенджер, чтобы здесь появились переписки.</p>
          {onOpenSettings ? <button className="btn solid" type="button" onClick={onOpenSettings}>Перейти в настройки</button>
            : <p>Подключение настраивает владелец или управляющий филиала.</p>}
        </div> : <p>Сообщений пока нет.</p>}
      </div>}
  </div>
}
