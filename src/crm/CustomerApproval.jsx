import { useEffect, useState } from 'react'
import { serviceLineKopecks } from '../../shared/service-order-money.mjs'
import { money } from './data.js'
import './customer-approval.css'

const statuses = { approved: 'Согласовано', declined: 'Отклонено', unavailable: 'Позиция изменилась. Уточните смету у автосервиса.' }
const params = new URLSearchParams(location.hash.slice(1))
const link = { token: params.get('token'), branchPath: params.get('branch') ?? '' }

async function approvalRequest(action, fields = {}, signal) {
  const response = await fetch(`/api/customer-approval/${action}`, { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...link, ...fields }) })
  if (response.ok) return action === 'photo' ? response.blob() : response.json()
  const error = await response.json().catch(() => null)
  throw new Error(error?.error || 'Не удалось открыть согласование. Попробуйте ещё раз.')
}

function DefectPhoto({ itemId }) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    let objectUrl
    approvalRequest('photo', { itemId }, controller.signal).then((blob) => {
      if (controller.signal.aborted) return
      objectUrl = URL.createObjectURL(blob)
      setUrl(objectUrl)
    }).catch((error) => { if (error.name !== 'AbortError') setFailed(true) })
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [itemId])
  return url ? <img src={url} alt="Фото дефекта" /> : <p>{failed ? 'Фото недоступно.' : 'Загружаем фото…'}</p>
}

export default function CustomerApproval() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [openPhoto, setOpenPhoto] = useState('')
  const [decision, setDecision] = useState(null)
  useEffect(() => {
    const controller = new AbortController()
    approvalRequest('view', {}, controller.signal).then(setData)
      .catch((reason) => { if (reason.name !== 'AbortError') setError(reason.message) })
    return () => controller.abort()
  }, [])

  async function send() {
    if (!decision || busy) return
    setBusy(decision.itemId)
    setError('')
    try { setData(await approvalRequest('respond', decision)); setDecision(null) }
    catch (reason) { setError(reason.message) }
    finally { setBusy('') }
  }

  return <div className="app crm-app customer-approval-shell" data-enterprise="service" data-theme="dark">
    <main className="customer-approval">
    <img className="customer-approval-logo" src="/brand/solve-logo-dark.svg" alt="SOLVE" />
    <h1>Согласование работ</h1>
    {data && <p>Заказ-наряд № {data.orderNumber}</p>}
    {error && <p role="alert" className="customer-approval-error">{error}</p>}
    {!data && !error && <p role="status">Загружаем смету…</p>}
    {data?.items.map((item) => <article key={item.id} className="customer-approval-line">
      <header><h2>{item.name}</h2><strong>{money(serviceLineKopecks(item.price, item.quantity) / 100)}</strong></header>
      {item.quantity !== 1 && <p>{item.quantity} × {money(item.price)}</p>}
      {item.reason && <p>{item.reason}</p>}
      {item.hasPhoto && <button type="button" className="btn ghost" aria-expanded={openPhoto === item.id}
        onClick={() => setOpenPhoto(openPhoto === item.id ? '' : item.id)}>Фото дефекта</button>}
      {item.hasPhoto && openPhoto === item.id && <DefectPhoto itemId={item.id} />}
      {item.status === 'pending' ? <div className="customer-approval-actions">
        {decision?.itemId === item.id ? <><span>{decision.decision === 'approved' ? 'Подтвердить стоимость и работу?' : 'Подтвердить отказ от работы?'}</span>
          <button type="button" className="btn ghost" onClick={() => setDecision(null)} disabled={Boolean(busy)}>Назад</button>
          <button type="button" className="btn solid" onClick={send} disabled={Boolean(busy)}>Подтвердить решение</button></>
          : <><button type="button" className="btn ghost" disabled={Boolean(busy)} onClick={() => setDecision({ itemId: item.id, decision: 'declined' })}>Отклонить</button>
            <button type="button" className="btn solid" disabled={Boolean(busy)} onClick={() => setDecision({ itemId: item.id, decision: 'approved' })}>Согласовать</button></>}
      </div> : <p className="customer-approval-result" role="status">{statuses[item.status]}</p>}
    </article>)}
    </main>
  </div>
}
