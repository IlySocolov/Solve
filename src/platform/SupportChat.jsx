import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import Icon from '../components/Icon.jsx'
import { dateLabel } from './adminApi.js'
import { encodeSupportAttachments, messageEndpoint, supportAttachmentEndpoint, supportAttachmentLimits, supportRequest,
  supportStates, useSupportResource } from './supportApi.js'
import './support-chat.css'

const tabs = [['active', 'Активный чат'], ['history', 'История']]
const topic = 'Чат с поддержкой'
const mib = 1024 * 1024

function attachmentKey(file) {
  return JSON.stringify([file.name, file.size, file.type, file.lastModified])
}

function receiveFiles(files, incoming, onChange, onError) {
  const { count, fileBytes, totalBytes } = supportAttachmentLimits
  const selected = [...files]
  const keys = new Set(files.map(attachmentKey))
  let size = selected.reduce((sum, file) => sum + file.size, 0)
  let error = ''
  for (const file of incoming) {
    const key = attachmentKey(file)
    if (keys.has(key)) continue
    if (!file.size) error ||= `Файл «${file.name}» пуст.`
    else if (file.size > fileBytes) error ||= `Файл «${file.name}» больше ${fileBytes / mib} МБ.`
    else if (selected.length >= count) error ||= `В одно сообщение можно прикрепить до ${count} файлов.`
    else if (size + file.size > totalBytes) error ||= `Общий размер файлов превышает ${totalBytes / mib} МБ.`
    else {
      selected.push(file)
      keys.add(key)
      size += file.size
    }
  }
  if (selected.length !== files.length) onChange(selected)
  onError?.(error)
}

export function SupportAttachmentPicker({ files, onChange, onError, disabled }) {
  const picker = useRef(null)
  return <div className="support-attachments-picker">
    <input ref={picker} type="file" multiple hidden disabled={disabled} onChange={(event) => {
      receiveFiles(files, event.currentTarget.files, onChange, onError)
      event.currentTarget.value = ''
    }} />
    <button type="button" className="support-attachments-pick" title="Прикрепить файл или скриншот"
      aria-label="Прикрепить файл или скриншот" disabled={disabled || files.length >= supportAttachmentLimits.count}
      onClick={() => picker.current.click()}><Icon name="paperclip" size={20} /></button>
    {files.length > 0 && <ul className="support-attachments-selected" aria-label="Выбранные файлы">
      {files.map((file, index) => <li key={attachmentKey(file)}>
        <Icon name="file" size={15} />
        <span title={file.name}>{file.name}</span>
        <button type="button" aria-label={`Убрать файл ${file.name}`} disabled={disabled} onClick={() => {
          onChange(files.filter((_, current) => current !== index))
          onError?.('')
        }}><Icon name="close" size={15} /></button>
      </li>)}
    </ul>}
  </div>
}

function SupportLoadError({ error, reload }) {
  return <div className="support-chat-load-error" role="alert">
    <p>{error}</p><button className="btn ghost" type="button" onClick={reload}>Повторить</button>
  </div>
}

export function SupportThread({ messages, endpoint, caseId, self = 'tenant' }) {
  const thread = useRef(null)
  const nearBottom = useRef(true)
  const newestId = messages.at(-1)?.id
  useLayoutEffect(() => {
    if (nearBottom.current && thread.current) thread.current.scrollTop = thread.current.scrollHeight
  }, [newestId])

  return <ol className="support-chat-thread" aria-label="Переписка" ref={thread} onScroll={(event) => {
    const list = event.currentTarget
    nearBottom.current = list.scrollHeight - list.scrollTop - list.clientHeight < 64
  }}>
    {messages.map((message) => <li key={message.id} data-support-message={message.id} data-self={message.author === self || undefined}>
      <div className="support-chat-message-meta">
        <strong>{message.authorName || (message.author === 'support' ? 'Поддержка SOLVE' : 'Компания')}</strong>
        <time dateTime={message.createdAt}>{dateLabel(message.createdAt, true)}</time>
      </div>
      {message.message && <p>{message.message}</p>}
      {endpoint && caseId && Boolean(message.attachments?.length) && <ul className="support-chat-attachments" aria-label="Вложения">
        {message.attachments.map((file) => <li key={file.id}>
          <a href={supportAttachmentEndpoint(endpoint, caseId, file.id)} download={file.name} title={file.name}>
            <Icon name="download" size={17} /><span>{file.name}</span>
          </a>
        </li>)}
      </ul>}
    </li>)}
  </ol>
}

function CaseList({ cases, selectedId, onSelect }) {
  return <ul className="support-chat-cases">
    {cases.map((entry) => <li key={entry.id}>
      <button type="button" className="btn ghost" onClick={() => onSelect(entry.id)} aria-pressed={entry.id === selectedId}>
        <span><strong>{entry.topic === topic && entry.message ? entry.message : entry.topic}</strong><small>{dateLabel(entry.updatedAt || entry.createdAt, true)} · {supportStates[entry.status]}</small></span>
        <Icon name="chevRight" size={17} />
      </button>
    </li>)}
  </ul>
}

export function SupportChatPanel({ endpoint, userId, onRead, refreshKey, initialCaseId }) {
  const tabId = useId()
  const [selectedTab, setTab] = useState('')
  const [activeId, setActiveId] = useState(initialCaseId)
  const [historyId, setHistoryId] = useState(initialCaseId)
  const [lastActiveId, setLastActiveId] = useState(null)
  const [draft, setDraft] = useState('')
  const [files, setFiles] = useState([])
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState('')
  const request = useRef(null)
  const readVersion = useRef(null)
  const cases = useSupportResource(endpoint, 10_000, refreshKey)
  const records = (cases.data?.cases ?? []).filter((entry) => !userId || entry.createdBy === userId)
  const active = records.filter(({ status }) => status !== 'closed')
  const archive = records.filter(({ status }) => status === 'closed')
  const tab = selectedTab || (initialCaseId && archive.some(({ id }) => id === initialCaseId) ? 'history' : 'active')
  const selected = tab === 'history' ? archive.find(({ id }) => id === historyId) : active.find(({ id }) => id === activeId) ?? active[0]
  const activeCaseId = tab === 'active' ? selected?.id : null
  if (activeCaseId && activeCaseId !== lastActiveId) setLastActiveId(activeCaseId)
  const closedWhileOpen = tab === 'active' && !selected && archive.some(({ id }) => id === lastActiveId)
  const threadId = selected?.id ?? (!cases.data && !cases.error ? initialCaseId : null)
  const threadUrl = threadId ? messageEndpoint(endpoint, threadId) : null
  const thread = useSupportResource(threadUrl, selected?.status !== 'closed' ? 5_000 : 0, refreshKey)
  const messages = thread.data?.messages
  const latestSupportMessage = messages?.findLast(({ author }) => author === 'support')
  const readKey = selected && messages ? `${selected.id}:${selected.status}:${latestSupportMessage?.id ?? ''}` : null

  useEffect(() => {
    if (!readKey || !onRead || readVersion.current === readKey) return
    readVersion.current = readKey
    onRead({ caseId: selected.id, status: selected.status, messageId: latestSupportMessage?.id, updatedAt: selected.updatedAt })
  }, [readKey, onRead, selected, latestSupportMessage])

  function changeTab(value) {
    setTab(value)
    setSendError('')
  }

  function keys(event) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const next = event.key === 'Home' ? 'active' : event.key === 'End' || tab === 'active' ? 'history' : 'active'
    changeTab(next)
    document.getElementById(`${tabId}-${next}`)?.focus()
  }

  function storeCase(entry) {
    cases.update((current) => ({ cases: [entry, ...(current?.cases ?? []).filter(({ id }) => id !== entry.id)] }))
  }

  function pasteScreenshot(event) {
    const images = Array.from(event.clipboardData.files).filter(({ type }) => type.startsWith('image/'))
    if (sending || images.length === 0) return
    if (!event.clipboardData.getData('text/plain')) event.preventDefault()
    receiveFiles(files, images, setFiles, setSendError)
  }

  async function send(event) {
    event.preventDefault()
    const message = draft.trim()
    if ((!message && !files.length) || tab !== 'active' || sending || request.current?.pending) return
    if (request.current?.message !== message || request.current?.files !== files) request.current = { message, files, id: crypto.randomUUID() }
    const operation = request.current
    operation.pending = true
    setSending(true)
    setSendError('')
    let destination = selected
    try {
      const attachments = await encodeSupportAttachments(files)
      const payload = { message, requestId: operation.id, ...(attachments.length ? { attachments } : {}) }
      let sendReply = Boolean(destination)
      if (!destination) {
        const created = await supportRequest(endpoint, { method: 'POST', body: { ...payload, topic, chat: true } })
        destination = created.case
        storeCase(destination)
        setActiveId(destination.id)
        sendReply = created.reused
      }
      if (sendReply) {
        const result = await supportRequest(messageEndpoint(endpoint, destination.id), { method: 'POST', body: payload })
        if (result.case) storeCase(result.case)
        if (destination.id === selected?.id) {
          if (messages) thread.update((current) => ({ messages: [...(current?.messages ?? []).filter(({ id }) => id !== result.message.id), result.message] }))
          thread.reload()
        }
      }
      request.current = null
      setDraft('')
      setFiles([])
    } catch (error) {
      if (error.status === 409) cases.reload()
      setSendError(error.message || 'Не удалось отправить сообщение.')
    } finally {
      operation.pending = false
      setSending(false)
    }
  }

  const listOnly = tab === 'history' && !selected
  return <div className="support-chat-panel">
    <div className="support-chat-tabs" role="tablist" aria-label="Чаты поддержки" onKeyDown={(event) => { if (!sending) keys(event) }}>
      {tabs.map(([value, label]) => <button key={value} id={`${tabId}-${value}`} type="button" role="tab"
        aria-controls={`${tabId}-panel`} aria-selected={value === tab} tabIndex={value === tab ? 0 : -1}
        disabled={sending} onClick={() => changeTab(value)}>{label}{value === 'history' && archive.length ? ` · ${archive.length}` : ''}</button>)}
    </div>
    <section className="support-chat-body" role="tabpanel" id={`${tabId}-panel`} aria-labelledby={`${tabId}-${tab}`}>
      {cases.error && <SupportLoadError error={cases.error} reload={cases.reload} />}
      {!cases.data && !cases.error && <CrmLoading label="Загрузка чатов поддержки" />}
      {cases.data && listOnly && (archive.length ? <CaseList cases={archive} onSelect={setHistoryId} />
        : <p className="support-chat-empty">Закрытых чатов пока нет.</p>)}
      {closedWhileOpen && <div className="support-chat-load-error support-chat-closed">
        <p role="status">Поддержка закрыла чат.</p>
        <button className="btn ghost" type="button" onClick={() => { setHistoryId(lastActiveId); changeTab('history') }}>Открыть переписку</button>
      </div>}
      {cases.data && tab === 'active' && !selected && !closedWhileOpen && <p className="support-chat-empty">Напишите нам, чтобы начать чат.</p>}
      {selected && <>
        <div className="support-chat-case-heading">
          {tab === 'history' && <button className="btn ghost" type="button" onClick={() => setHistoryId(null)}>К истории</button>}
          <strong>{selected.topic}</strong><small>{supportStates[selected.status]}</small>
        </div>
        {tab === 'active' && active.length > 1 && <CaseList cases={active} selectedId={selected.id} onSelect={(id) => {
          if (sending || id === selected.id) return
          request.current = null
          setActiveId(id)
        }} />}
        {thread.error && <SupportLoadError error={thread.error} reload={thread.reload} />}
        {!messages && !thread.error && <CrmLoading label="Загрузка переписки" />}
        {messages && <SupportThread key={selected.id} messages={messages} endpoint={endpoint} caseId={selected.id} />}
      </>}
    </section>
    {tab === 'active' && cases.data && <form className="support-chat-compose" onSubmit={send}>
      {sendError && <CrmErrorNotice message={sendError} onDismiss={() => setSendError('')} />}
      <label htmlFor={`${tabId}-message`}>Сообщение</label>
      <div className="support-chat-send-row">
        <SupportAttachmentPicker files={files} onChange={setFiles} onError={setSendError} disabled={sending} />
        <textarea id={`${tabId}-message`} value={draft} onChange={(event) => setDraft(event.target.value)} rows={2} maxLength={4000}
          placeholder="Напишите сообщение" disabled={sending} onPaste={pasteScreenshot} />
        <button type="submit" className="btn solid" disabled={sending || (!draft.trim() && !files.length)}>
          {sending ? 'Отправляем…' : 'Отправить'}
        </button>
      </div>
    </form>}
  </div>
}

export function SupportDialog({ id, trigger, endpoint, userId, onRead, onClose, refreshKey, initialCaseId }) {
  const dialogRef = useRef(null)
  const closeRef = useRef(null)
  const startedOnBackdrop = useRef(false)

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    const viewport = window.visualViewport
    function place() {
      const anchor = trigger.current.getBoundingClientRect()
      const left = viewport?.offsetLeft ?? 0
      const top = viewport?.offsetTop ?? 0
      const width = viewport?.width ?? document.documentElement.clientWidth
      const height = viewport?.height ?? document.documentElement.clientHeight
      const edge = left + width
      const panelWidth = Math.min(478, width - 20)
      const x = Math.max(left + 10, Math.min(edge - panelWidth - 10, anchor.right - panelWidth))
      const y = Math.max(top + 10, Math.min(anchor.bottom + 8, top + height - 260))
      dialog.style.setProperty('--support-left', `${x}px`)
      dialog.style.setProperty('--support-top', `${y}px`)
      dialog.style.setProperty('--support-width', `${panelWidth}px`)
      dialog.style.setProperty('--support-height', `${Math.max(0, top + height - y - 10)}px`)
    }
    place()
    dialog.showModal()
    closeRef.current.focus({ preventScroll: true })
    window.addEventListener('resize', place)
    viewport?.addEventListener('resize', place)
    viewport?.addEventListener('scroll', place)
    return () => {
      window.removeEventListener('resize', place)
      viewport?.removeEventListener('resize', place)
      viewport?.removeEventListener('scroll', place)
      if (dialog.open) dialog.close()
    }
  }, [trigger])

  function close() {
    dialogRef.current.close()
    trigger.current?.focus({ preventScroll: true })
    onClose()
  }

  return <dialog id={id} ref={dialogRef} className="support-chat-dialog" aria-labelledby={`${id}-title`}
    onCancel={(event) => { event.preventDefault(); close() }}
    onPointerDown={(event) => { startedOnBackdrop.current = event.target === event.currentTarget }}
    onClick={(event) => { if (startedOnBackdrop.current && event.target === event.currentTarget) close(); startedOnBackdrop.current = false }}>
    <header className="support-chat-header">
      <Icon name="headset" size={22} /><h2 id={`${id}-title`}>Поддержка SOLVE</h2>
      <button type="button" className="support-chat-close" ref={closeRef} aria-label="Закрыть чат" onClick={close}><Icon name="close" size={19} /></button>
    </header>
    <SupportChatPanel endpoint={endpoint} userId={userId} onRead={onRead} refreshKey={refreshKey} initialCaseId={initialCaseId} />
  </dialog>
}
