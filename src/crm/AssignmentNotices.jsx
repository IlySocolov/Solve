import { useEffect, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import { api, shortDate } from './data.js'
import './assignment-notices.css'

export default function AssignmentNotices({ onOpenOrder, readOnly = false }) {
  const [notices, setNotices] = useState([])
  const [opened, setOpened] = useState(false)
  const [error, setError] = useState('')
  const [reading, setReading] = useState('')
  const button = useRef(null)
  const version = useRef(0)
  const unread = notices.filter(({ readAt }) => !readAt).length

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      const current = ++version.current
      try {
        const next = await api('/assignment-notices', { signal: controller.signal })
        if (!controller.signal.aborted && current === version.current) setNotices(next)
      } catch (reason) {
        if (!controller.signal.aborted && [401, 403].includes(reason.status)) setNotices([])
      }
    }
    load()
    window.addEventListener('focus', load)
    const interval = window.setInterval(load, 30_000)
    return () => { controller.abort(); window.clearInterval(interval); window.removeEventListener('focus', load) }
  }, [])

  if (!notices.length) return null

  async function view(notice) {
    if (reading) return
    setError('')
    if (!notice.readAt && !readOnly) {
      setReading(notice.id)
      const current = ++version.current
      try {
        const next = await api(`/assignment-notices/${encodeURIComponent(notice.id)}`, { method: 'PATCH', body: {} })
        if (current === version.current) setNotices(next)
      } catch (reason) {
        setError(reason.message)
        return
      } finally {
        setReading('')
      }
    }
    setOpened(false)
    onOpenOrder(notice.orderId)
  }

  return <div className="crm-assignment-notices" onBlur={(event) => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpened(false)
  }} onKeyDown={(event) => {
    if (event.key !== 'Escape' || !opened) return
    event.stopPropagation()
    setOpened(false)
    button.current?.focus()
  }}>
    <button type="button" className="btn ghost crm-assignment-trigger" ref={button} aria-expanded={opened}
      aria-label={unread ? `Назначения, непрочитанных ${unread}` : 'Назначения'} title="Назначенные наряды"
      onClick={() => setOpened((value) => !value)}>
      <Icon name="bell" size={18} />
      {unread > 0 && <span aria-hidden="true">{unread}</span>}
    </button>
    {opened && <section className="crm-assignment-panel" aria-label="Новые назначения">
      <h3>Назначения</h3>
      {error && <p role="alert">{error}</p>}
      <ul>
        {notices.map((notice) => <li key={notice.id}>
          <button type="button" onClick={() => view(notice)} aria-disabled={Boolean(reading)}>
            <span><strong>Наряд № {notice.orderNumber}</strong>
              <small>{shortDate(notice.createdAt)}</small></span>
            {reading === notice.id ? <CrmLoading mode="inline" label="Отметка назначения прочитанным" />
              : !notice.readAt && <span className="crm-assignment-new">Новое</span>}
          </button>
        </li>)}
      </ul>
    </section>}
  </div>
}
