import { useContext, useEffect, useRef, useState } from 'react'
import { Button, CellTitle, Dialog, Field, Filter, Form, Info, LoadState, PageHeading, Panel, Search, SelectField, Status, Table } from './AdminUI.jsx'
import { dateLabel, formValues, matchesFilter, optionsFrom, platformRequest } from './adminApi.js'
import { SupportAttachmentPicker, SupportThread } from './SupportChat.jsx'
import { encodeSupportAttachments, messageEndpoint, supportRequest, useSupportResource } from './supportApi.js'
import useAdminResources, { AdminUpdates } from './useAdminResources.js'
import PlatformPushSettings from './PlatformPushSettings.jsx'

const states = { open: 'Открыто', in_progress: 'В работе', resolved: 'Решено', closed: 'Закрыто' }

function useMarkVisibleSupport(thread, messages, caseId, ensureSession) {
  const acknowledged = useRef(new Set())

  useEffect(() => {
    if (!messages?.length || typeof IntersectionObserver !== 'function') return undefined
    const tenantMessages = messages.filter(({ author, id }) => author === 'tenant' && !acknowledged.current.has(id))
    if (!tenantMessages.length) return undefined
    const ids = new Set(tenantMessages.map(({ id }) => id))
    const nodes = [...thread.current.querySelectorAll('[data-support-message]')].filter((node) => ids.has(node.dataset.supportMessage))
    const controller = new AbortController()
    const visible = new Set()
    let pending = false
    let retry

    async function acknowledge() {
      if (pending || document.hidden || !document.hasFocus() || controller.signal.aborted) return
      const index = tenantMessages.findLastIndex(({ id }) => visible.has(id) && !acknowledged.current.has(id))
      if (index < 0) return
      pending = true
      window.clearTimeout(retry)
      try {
        await platformRequest(`support/${encodeURIComponent(caseId)}/read`, 'PATCH', { messageId: tenantMessages.at(index).id }, controller.signal)
        if (controller.signal.aborted) return
        for (const { id } of tenantMessages.slice(0, index + 1)) acknowledged.current.add(id)
        pending = false
        void acknowledge()
      } catch (reason) {
        pending = false
        if (controller.signal.aborted) return
        if (reason.status === 401) ensureSession()
        else if (!reason.status || reason.status >= 500) retry = window.setTimeout(acknowledge, 5000)
      }
    }

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const id = entry.target.dataset.supportMessage
        if (entry.isIntersecting && entry.intersectionRect.height >= 1) visible.add(id)
        else visible.delete(id)
      }
      void acknowledge()
    }, { threshold: [0, 0.01] })
    for (const node of nodes) observer.observe(node)
    window.addEventListener('focus', acknowledge)
    document.addEventListener('visibilitychange', acknowledge)
    return () => {
      controller.abort()
      observer.disconnect()
      window.clearTimeout(retry)
      window.removeEventListener('focus', acknowledge)
      document.removeEventListener('visibilitychange', acknowledge)
    }
  }, [thread, messages, caseId, ensureSession])
}

function SupportCase({ record, canManage, ensureSession, notify, reload, onClose, refreshKey }) {
  const [diagnostics, setDiagnostics] = useState(null)
  const [reading, setReading] = useState(false)
  const [readError, setReadError] = useState('')
  const [replyDraft, setReplyDraft] = useState(null)
  const [replyFiles, setReplyFiles] = useState([])
  const [fileError, setFileError] = useState('')
  const [sending, setSending] = useState(false)
  const threadContainer = useRef(null)
  const supportEndpoint = '/api/platform/support'
  const threadEndpoint = messageEndpoint(supportEndpoint, record.id)
  const thread = useSupportResource(threadEndpoint, 0, refreshKey)
  useEffect(() => { if (thread.status === 401) ensureSession() }, [thread.status, ensureSession])
  useMarkVisibleSupport(threadContainer, thread.data?.messages, record.id, ensureSession)

  async function getDiagnostics() {
    setReading(true)
    setReadError('')
    try {
      const result = await platformRequest(`support/${record.id}/diagnostics`)
      setDiagnostics(result.diagnostics)
    } catch (error) {
      if (error.status === 401) ensureSession()
      setReadError(error.message)
    } finally {
      setReading(false)
    }
  }

  async function changeStatus(event) {
    try {
      await platformRequest(`support/${record.id}`, 'PATCH', formValues(event))
      reload()
      notify('Обращение обновлено')
      onClose()
    } catch (error) {
      if (error.status === 401) ensureSession()
      throw error
    }
  }

  async function reply(event) {
    const form = event.currentTarget
    const message = formValues(event).message.trim()
    if (!message && !replyFiles.length) throw new Error('Напишите ответ или прикрепите файл.')
    const requestId = replyDraft?.message === message && replyDraft.files === replyFiles ? replyDraft.requestId : crypto.randomUUID()
    setReplyDraft({ message, requestId, files: replyFiles })
    setSending(true)
    try {
      const attachments = await encodeSupportAttachments(replyFiles)
      const result = await supportRequest(threadEndpoint, { method: 'POST', body: { message, requestId, attachments } })
      if (thread.data?.messages) thread.update(({ messages }) => ({ messages: [...messages.filter(({ id }) => id !== result.message.id), result.message] }))
      thread.reload()
      setReplyDraft(null)
      setReplyFiles([])
      setFileError('')
      form.reset()
      notify('Ответ отправлен')
      reload()
    } catch (error) {
      if (error.status === 401) ensureSession()
      if (error.status === 409) reload()
      throw error
    } finally {
      setSending(false)
    }
  }

  return <Dialog title={record.topic} description={`${record.tenantName || 'Компания'} · ${dateLabel(record.createdAt, true)}`} onClose={onClose}>
    <div className="support-chat-admin-thread" ref={threadContainer}>
      {thread.error && <LoadState error={thread.error} onRetry={thread.reload} />}
      {!thread.data && !thread.error && <LoadState />}
      {thread.data && <SupportThread messages={thread.data.messages} endpoint={supportEndpoint} caseId={record.id} self="support" />}
    </div>
    {canManage && !record.local && <div className="pa-support-diagnostics">
      {record.grantActive ? <>
        <p>Доступ к диагностике до {dateLabel(record.grantUntil, true)}.</p>
        <Button icon="chart" disabled={reading} onClick={getDiagnostics}>{reading ? 'Загрузка…' : 'Показать диагностику'}</Button>
      </> : <Info>Диагностика доступна после разрешения владельца компании.</Info>}
      {readError && <p className="pa-error" role="alert">{readError}</p>}
      {record.grantActive && diagnostics && <dl className="pa-detail">
        <div><dt>Компания</dt><dd>{diagnostics.tenantName || '—'}</dd></div>
        <div><dt>Доступ компании</dt><dd>{diagnostics.organizationStatus === 'active' ? 'Активен' : 'Ограничен'}</dd></div>
        <div><dt>Тариф</dt><dd>{diagnostics.planName || '—'}</dd></div>
        <div><dt>Активные филиалы</dt><dd>{diagnostics.activeBranchCount} из {diagnostics.branchCount}</dd></div>
      </dl>}
    </div>}
    {canManage && record.status !== 'closed' && <Form submit={reply} submitLabel="Отправить ответ">
      <Field label="Сообщение компании" full>
        <textarea name="message" className="pa-input" maxLength={4000} disabled={sending} />
      </Field>
      <div className="pa-field full support-admin-attachments">
        <SupportAttachmentPicker files={replyFiles} onChange={setReplyFiles} onError={setFileError} disabled={sending} />
        {fileError && <p className="pa-error" role="alert">{fileError}</p>}
      </div>
    </Form>}
    {canManage && record.status !== 'closed' && <Form key={record.status} cancel={onClose} submit={changeStatus} submitLabel="Сохранить статус">
      <SelectField name="status" label="Статус обращения" options={optionsFrom(states)} defaultValue={record.status} full />
    </Form>}
  </Dialog>
}

export default function PlatformSupport({ detail, user, ensureSession, notify }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const liveRevision = useContext(AdminUpdates)
  const state = useAdminResources(['support'], ensureSession)
  const cases = state.data?.support?.cases || []
  const selected = cases.find(({ id }) => id === detail)
  const rows = cases.filter((record) => (!filter || filter === record.status) && matchesFilter(record, query, ['topic', 'tenantName', 'message']))
  return <>
    <PageHeading title="Поддержка" description="Обращения компаний и разрешения на диагностику" />
    <PlatformPushSettings key={user.id} userId={user.id} ensureSession={ensureSession} />
    {state.error || !state.data ? <LoadState error={state.error} onRetry={state.reload} /> : <Panel>
      <div className="pa-toolbar">
        <Search value={query} onChange={setQuery} placeholder="Тема обращения или компания" />
        <Filter label="Все статусы" value={filter} onChange={setFilter} options={optionsFrom(states)} />
      </div>
      <Table key={`${query}:${filter}`} rows={rows} rowKey={(record) => record.id} empty="Обращений по этому запросу нет" columns={[
        { key: 'topic', label: 'Обращение', render: (record) => <CellTitle title={record.topic} detail={record.tenantName} /> },
        { key: 'status', label: 'Статус', render: (record) => <Status value={record.status} labels={states} /> },
        { key: 'grant', label: 'Диагностика', render: (record) => record.grantActive ? <CellTitle title="Доступна" detail={dateLabel(record.grantUntil, true)} /> : 'Без разрешения' },
        { key: 'updatedAt', label: 'Обновлено', render: (record) => dateLabel(record.updatedAt || record.createdAt, true) },
        { key: 'actions', label: 'Действия', last: true, render: (record) => <Button variant="inline" icon="chevRight" data-pa-row-action
          aria-label={`Открыть обращение ${record.topic}`} onClick={() => { window.location.hash = `support/${record.id}` }}>Открыть</Button> },
      ]} />
    </Panel>}
    {selected && <SupportCase key={selected.id} record={selected} canManage={['owner', 'support'].includes(user.platformRole)} ensureSession={ensureSession}
      notify={notify} reload={state.reload} onClose={() => window.location.replace('#support')} refreshKey={liveRevision} />}
  </>
}
