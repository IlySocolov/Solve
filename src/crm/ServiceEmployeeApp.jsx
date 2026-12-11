import { useEffect, useId, useRef, useState } from 'react'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import Icon from '../components/Icon.jsx'
import { useConfirmAction } from '../components/confirmAction.js'
import { WASH_STAFF_ORIGIN, washStaffBranchCode, washStaffPath } from '../../shared/wash-staff-route.mjs'
import { api } from './data.js'
import './wash-employees.css'

export function ServiceEmployeeAppLink({ branchId }) {
  const title = useId()
  const dialog = useRef(null)
  const linkField = useRef(null)
  const codeField = useRef(null)
  const [qr, setQr] = useState(null)
  const [qrFailed, setQrFailed] = useState(false)
  const [copyStatus, setCopyStatus] = useState('')
  const link = new URL(washStaffPath(branchId), WASH_STAFF_ORIGIN).href
  const home = new URL('/', WASH_STAFF_ORIGIN).href
  const code = washStaffBranchCode(branchId)

  async function open() {
    dialog.current.showModal()
    if (qr) return
    setQrFailed(false)
    try {
      const { encode } = await import('./vendor/uqr-0.1.2.mjs')
      const { size, data } = encode(link, { ecc: 'M', border: 4 })
      const path = data.flatMap((row, y) => row.map((dark, x) => dark ? `M${x} ${y}h1v1h-1z` : '')).join('')
      setQr({ size, path })
    } catch {
      setQrFailed(true)
    }
  }

  async function copy(input, message) {
    try {
      await navigator.clipboard.writeText(input.value)
      setCopyStatus(message)
    } catch {
      input.focus()
      input.select()
      setCopyStatus('Текст выделен для копирования.')
    }
  }

  return <>
    <button type="button" className="btn ghost" aria-haspopup="dialog" onClick={open}>
      <Icon name="link" size={16} />Приложение сотрудника
    </button>
    <dialog ref={dialog} className="wash-employee-app-dialog crm-staff-app-dialog" aria-labelledby={title} onClose={() => setCopyStatus('')}>
      <div className="wash-employee-app-dialog-body">
        <button type="button" className="btn ghost" onClick={() => dialog.current.close()}>
          <Icon name="chevLeft" size={16} />Назад
        </button>
        <h2 id={title}>Приложение сотрудника</h2>
        <div className="wash-employee-app-code">
          {qr ? <svg viewBox={`0 0 ${qr.size} ${qr.size}`} role="img" aria-label="QR-код входа в филиал" shapeRendering="crispEdges">
            <rect width={qr.size} height={qr.size} fill="#fff" /><path d={qr.path} fill="#000" />
          </svg> : <p className="wash-employee-muted" role="status">{qrFailed ? 'QR-код не загрузился. Воспользуйтесь ссылкой.' : 'Готовим QR-код…'}</p>}
        </div>
        <label className="wash-employee-control">Ссылка на вход в филиал
          <input ref={linkField} readOnly value={link} onClick={(event) => event.currentTarget.select()} />
        </label>
        <div className="wash-employee-actions">
          <button type="button" className="btn solid" onClick={() => copy(linkField.current, 'Ссылка скопирована')}>Скопировать ссылку</button>
          <a className="btn ghost" href={link} target="_blank" rel="noreferrer">Открыть</a>
        </div>
        <label className="wash-employee-control">Код филиала для ручного входа
          <input ref={codeField} readOnly value={code} onClick={(event) => event.currentTarget.select()} />
        </label>
        <div className="wash-employee-actions">
          <button type="button" className="btn ghost" onClick={() => copy(codeField.current, 'Код филиала скопирован')}>Скопировать код</button>
          <a className="btn ghost" href={home} target="_blank" rel="noreferrer">Вход по коду</a>
        </div>
        <p className="wash-employee-muted" role="status">{copyStatus}</p>
      </div>
    </dialog>
  </>
}

export function ServiceEmployeeAccess({ employee, onEditPhone, onSaved }) {
  const confirm = useConfirmAction()
  const endpoint = '/staff-access/' + encodeURIComponent(employee.id)
  const [access, setAccess] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [editingPin, setEditingPin] = useState(false)
  const [busyAction, setBusyAction] = useState(null)
  const accessRequest = useRef(null)
  const saving = useRef(false)
  const busy = busyAction !== null
  const active = !employee.dismissed && !employee.dismissedAt
  const phone = employee.phone?.trim()
  const { configured, smsAvailable, smsDeliveryStatus, smsDeliveryPending } = access ?? {}
  const canEditPin = Boolean(phone && active)
  const canSendSms = canEditPin && smsAvailable
  const deliveryLabel = busyAction === 'POST' || smsDeliveryPending ? null : smsDeliveryStatus === 'delivered' ? 'Доставлено'
    : smsDeliveryStatus === 'undelivered' ? 'Не доставлено' : null

  useEffect(() => {
    const controller = new AbortController()
    accessRequest.current = controller
    api(endpoint, { signal: controller.signal, cache: 'no-store' }).then((result) => {
      if (controller.signal.aborted || saving.current) return
      setAccess(result)
      setLoadError('')
    }).catch((reason) => {
      if (!controller.signal.aborted && !saving.current) setLoadError(reason.message || 'Не удалось проверить доступ.')
    })
    return () => {
      controller.abort()
      accessRequest.current = null
    }
  }, [endpoint, revision])

  useEffect(() => {
    if (busy || !smsDeliveryPending) return undefined
    const controller = new AbortController()
    async function readDelivery() {
      try {
        const delivery = await api(endpoint + '?delivery=1', { signal: controller.signal, cache: 'no-store' })
        if (controller.signal.aborted || saving.current) return
        setAccess((current) => ({ ...current, smsDeliveryPending: delivery.smsDeliveryPending,
          smsDeliveryStatus: delivery.smsDeliveryStatus }))
        if (delivery.smsDeliveryPending !== true) return
      } catch {
        // Keep the result pending until the next status check can reach the server.
      }
      if (!controller.signal.aborted && !saving.current) timer = window.setTimeout(readDelivery, 30_000)
    }
    let timer = window.setTimeout(readDelivery, 30_000)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [endpoint, busy, smsDeliveryPending])

  async function change(method, body, successMessage) {
    if (saving.current) return
    saving.current = true
    accessRequest.current?.abort()
    setBusyAction(method)
    setLoadError('')
    setError('')
    try {
      const result = await api(endpoint, { method, body })
      if (method === 'POST' && result.sent !== true) throw new Error('Не удалось подтвердить отправку SMS.')
      setAccess((current) => ({ smsAvailable: current?.smsAvailable, ...result }))
      if (method === 'PATCH') {
        setEditingPin(false)
        onSaved?.(successMessage)
      }
    } catch (reason) {
      setError(reason.message || 'Не удалось изменить доступ сотрудника.')
    } finally {
      saving.current = false
      setBusyAction(null)
    }
  }

  async function sendPassword() {
    if (!canSendSms || saving.current) return
    if (await confirm({
      title: 'Отправить пароль?',
      message: configured
        ? `Solve отправит новый пароль на номер ${phone}. Прежний пароль перестанет действовать.`
        : `SMS с паролем уйдёт на сохранённый номер ${phone}.`,
      confirmLabel: 'Отправить пароль',
    })) await change('POST', {})
  }

  async function savePin(event) {
    event.preventDefault()
    if (!canEditPin || saving.current) return
    const pin = new FormData(event.currentTarget).get('pin')
    if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) {
      setError('Пароль должен состоять из шести цифр.')
      return
    }
    const confirmation = configured
      ? {
          title: 'Сбросить пароль?',
          message: 'Открытые сеансы сотрудника завершатся. Для входа потребуется новый пароль.',
          confirmLabel: 'Сохранить новый пароль',
        }
      : { title: 'Выдать доступ сотруднику?', confirmLabel: 'Установить пароль' }
    if (await confirm(confirmation)) await change('PATCH', { pin }, configured ? 'Пароль обновлён' : 'Пароль установлен')
  }

  async function revoke() {
    if (!configured || saving.current) return
    if (await confirm({
      title: 'Отключить доступ сотруднику?',
      message: 'Открытые сеансы сотрудника завершатся. Вход можно будет выдать заново.',
      confirmLabel: 'Отключить доступ',
      danger: true,
    })) await change('PATCH', { pin: null }, 'Доступ отключён')
  }

  const smsAction = canSendSms && <button type="button" className="btn ghost" onClick={sendPassword} disabled={busy}>
    {busyAction === 'POST' ? 'Отправляем…' : configured ? 'Отправить новый пароль' : 'Отправить пароль'}
  </button>

  return <section className="wash-employee-access crm-staff-access" aria-label="Вход сотрудника" aria-busy={busy}>
    <header className="wash-employee-panel-heading">
      <h3>Вход в приложение</h3>
      {access && <div className="wash-employee-actions">
        <span className={'crm-badge ' + (configured ? 'green' : 'neutral')}>
          {configured ? 'Пароль настроен' : 'Пароль не настроен'}
        </span>
        {deliveryLabel && <span className={'crm-badge ' + (smsDeliveryStatus === 'delivered' ? 'green' : 'red')}
          role="status">{deliveryLabel}</span>}
      </div>}
    </header>
    {loadError && <>
      <p className="wash-employee-error" role="alert">{loadError}</p>
      <button type="button" className="btn ghost" disabled={busy} onClick={() => {
        setLoadError('')
        setRevision((value) => value + 1)
      }}>Повторить</button>
    </>}
    {!access ? !loadError && <p className="wash-employee-muted" role="status">Проверяем доступ…</p> : <>
      {!active && <p className="wash-employee-muted">Выдать доступ можно работающему сотруднику.</p>}
      {active && !phone && <div className="wash-employee-actions">
        <p className="wash-employee-muted">Укажите телефон и сохраните карточку сотрудника.</p>
        <button type="button" className="btn ghost" onClick={onEditPhone}>Заполнить телефон</button>
      </div>}
      {editingPin ? <form className="wash-employee-form wash-employee-pin-form" onSubmit={savePin}>
        <label className="wash-employee-control">Новый пароль
          <input type="password" name="pin" inputMode="numeric" pattern="[0-9]{6}" minLength={6} maxLength={6}
            autoComplete="new-password" placeholder="6 цифр" required disabled={busy} />
        </label>
        <div className="wash-employee-actions">
          <button type="submit" className="btn solid" disabled={busy}>Сохранить пароль</button>
          {smsAction}
          <button type="button" className="btn ghost" onClick={() => setEditingPin(false)} disabled={busy}>Отмена</button>
        </div>
      </form> : <div className="wash-employee-actions">
        {configured ? <>
          <button type="button" className="btn ghost" onClick={() => setEditingPin(true)} disabled={busy || !canEditPin}>Сбросить пароль</button>
          <button type="button" className="btn ghost" onClick={revoke} disabled={busy}>Отключить доступ</button>
        </> : active && <button type="button" className="btn ghost" onClick={() => setEditingPin(true)} disabled={busy || !canEditPin}>
          Установить пароль
        </button>}
        {smsAction}
      </div>}
    </>}
    <CrmErrorNotice message={error} onDismiss={() => setError('')} />
  </section>
}
