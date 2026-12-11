import { useEffect, useLayoutEffect, useState } from 'react'
import Icon from '../components/Icon.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import { api, shortDate, STATUS } from './data.js'
import OrderPhotos from './OrderPhotos.jsx'
import ServiceNotifications from './ServiceNotifications.jsx'
import { readWorkspaceTheme, workspaceThemeColor } from './workspaceTheme.js'
import './photo-assignments.css'

export default function PhotoAssignments({ branch, companyPath, user, onLogout, readOnly, workspacePath, workplacesPath }) {
  const [data, setData] = useState(null)
  const [selected, setSelected] = useState('')
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [theme] = useState(readWorkspaceTheme)
  const order = data?.orders.find(({ id }) => id === selected)

  useLayoutEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]')
    if (!meta) return
    const previousColor = meta.content
    meta.content = workspaceThemeColor(theme)
    return () => { meta.content = previousColor }
  }, [theme])

  useEffect(() => {
    const controller = new AbortController()
    let latest = 0
    async function load() {
      const id = ++latest
      try {
        const next = await api('/photo-orders', { signal: controller.signal })
        if (id !== latest || controller.signal.aborted) return
        setData(next)
        setError('')
      } catch (reason) {
        if (id !== latest || controller.signal.aborted) return
        setData(null)
        setError(reason.message)
      }
    }
    load()
    window.addEventListener('focus', load)
    const interval = window.setInterval(load, 30_000)
    return () => { controller.abort(); window.clearInterval(interval); window.removeEventListener('focus', load) }
  }, [revision])

  return <div className="tc-page crm-app photo-assignments" data-enterprise="service" data-theme={theme}>
    <header className="photo-assignments-header">
      <img src={theme === 'light' ? '/brand/solve-logo.svg' : '/brand/solve-logo-dark.svg'} alt="SOLVE" width={124} height={33} />
      <div className="photo-assignments-actions">
        <ServiceNotifications endpoint={`/api${companyPath}/b/${branch.id}/notifications`} onOpenOrder={setSelected} />
        {workplacesPath && <a className="tc-button" href={workplacesPath}>Посты</a>}
        <a className="tc-button" href={workspacePath ?? companyPath}>{workspacePath ? 'К сервису филиала' : branch.name}</a>
        <button type="button" className="tc-button" onClick={onLogout} aria-label="Выйти из сервиса"><Icon name="logout" size={18} /></button>
      </div>
    </header>
    <main className="photo-assignments-main">
      <div className="photo-assignments-title">
        {user?.name && <p>{user.name}</p>}
        <h1>Мои наряды</h1>
      </div>
      {readOnly && <p className="photo-assignments-notice">Фотографии доступны для просмотра. Свяжитесь с владельцем для продления подписки.</p>}
      {error && <div className="photo-assignments-error">
        <p role="alert">{error}</p>
        <button type="button" className="tc-button" onClick={() => setRevision((value) => value + 1)}>Повторить</button>
      </div>}
      {!data && !error && <CrmLoading label="Загрузка назначенных нарядов" />}
      {data && !order && <>
        <p>Откройте назначенную машину, чтобы добавить фото.</p>
        <ul className="photo-assignments-list">
          {data.orders.map((item) => <li key={item.id}>
            <button type="button" className="photo-assignment" onClick={() => setSelected(item.id)}>
              <span className="photo-assignment-main"><strong>{item.vehicle || 'Автомобиль'}</strong>
                <span>{item.plate || 'Без госномера'} · № {item.number}</span></span>
              <span className="photo-assignment-status">{STATUS[item.status]?.[0] || item.status}
                {item.scheduledAt && <small>{shortDate(item.scheduledAt)}</small>}
              </span>
              <Icon name="chevRight" size={19} />
            </button>
          </li>)}
        </ul>
        {!data.orders.length && <p className="photo-assignments-notice">Активных назначенных нарядов пока нет.</p>}
      </>}
      {order && <section className="photo-assignment-panel">
        <button type="button" className="tc-button" onClick={() => setSelected('')}>К списку нарядов</button>
        <h2>{order.vehicle || 'Автомобиль'} · № {order.number}</h2>
        <p>{order.plate || 'Без госномера'}</p>
        <OrderPhotos key={order.id} orderId={order.id} bodyParts={data.bodyParts} readOnly={readOnly} defaultStage="repair" />
      </section>}
    </main>
  </div>
}
