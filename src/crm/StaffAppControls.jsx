import { useEffect, useId, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { WASH_STAFF_ORIGIN, washStaffBranchCode, washStaffPath } from '../../shared/wash-staff-route.mjs'
import { api } from './data.js'
import './wash-employees.css'

export function StaffAppShare({ branchId }) {
  const title = useId()
  const dialog = useRef(null)
  const field = useRef(null)
  const codeField = useRef(null)
  const fullCodeField = useRef(null)
  const [qr, setQr] = useState(null)
  const [copyStatus, setCopyStatus] = useState('')
  const [qrError, setQrError] = useState(false)
  const branchLink = new URL(washStaffPath(branchId), WASH_STAFF_ORIGIN).href
  const code = washStaffBranchCode(branchId)

  async function openShare() {
    dialog.current.showModal()
    if (qr) return
    setQrError(false)
    try {
      // uqr v0.1.2, MIT. Keep the encoder out of the default CRM bundle.
      const { encode } = await import('./vendor/uqr-0.1.2.mjs')
      const { size, data } = encode(branchLink, { ecc: 'M', border: 4 })
      const path = data.flatMap((row, y) => row.map((dark, x) => dark ? 'M' + x + ' ' + y + 'h1v1h-1z' : '')).join('')
      setQr({ size, path })
    } catch {
      setQrError(true)
    }
  }

  async function copy(value, input, label) {
    try {
      await navigator.clipboard.writeText(value)
      setCopyStatus(label === 'code' ? 'Код филиала скопирован' : 'Ссылка скопирована')
    } catch {
      input.focus()
      input.select()
      setCopyStatus(label === 'code' ? 'Код выделен для копирования' : 'Ссылка выделена для копирования')
    }
  }

  return <>
    <button type="button" className="btn ghost" aria-haspopup="dialog" onClick={openShare}>
      <Icon name="link" size={16} />Приложение сотрудника
    </button>
    <dialog ref={dialog} className="wash-employee-app-dialog" aria-labelledby={title} onClose={() => setCopyStatus('')}>
      <div className="wash-employee-app-dialog-body">
        <button type="button" className="btn ghost" onClick={() => dialog.current.close()}><Icon name="chevLeft" size={16} />Назад</button>
        <h2 id={title}>Приложение сотрудника</h2>
        <p>Ссылка и QR-код открывают вход в этот филиал.</p>
        <div className="wash-employee-app-code">
          {qr ? <svg viewBox={'0 0 ' + qr.size + ' ' + qr.size} role="img" aria-label="QR-код приложения сотрудника"
            shapeRendering="crispEdges">
            <rect width={qr.size} height={qr.size} fill="#fff" /><path d={qr.path} fill="#000" />
          </svg> : <p className="wash-employee-muted" role="status">{qrError ? 'QR-код не загрузился. Воспользуйтесь ссылкой.' : 'Готовим QR-код…'}</p>}
        </div>
        <label className="wash-employee-control">Ссылка на приложение<input ref={field} readOnly value={branchLink}
          onClick={(event) => event.currentTarget.select()} /></label>
        <div className="wash-employee-actions">
          <button type="button" className="btn solid" onClick={() => copy(branchLink, field.current, 'link')}>Скопировать ссылку</button>
          <a className="btn ghost" href={branchLink} target="_blank" rel="noreferrer">Открыть</a>
        </div>
        <label className="wash-employee-control">Код филиала<input ref={codeField} readOnly value={code}
          onClick={(event) => event.currentTarget.select()} /></label>
        <div className="wash-employee-actions">
          <button type="button" className="btn ghost" onClick={() => copy(code, codeField.current, 'code')}>Скопировать код</button>
          <a className="btn ghost" href={WASH_STAFF_ORIGIN} target="_blank" rel="noreferrer">Общий вход</a>
        </div>
        <details>
          <summary>Полный код филиала</summary>
          <label className="wash-employee-control">Полный код<input ref={fullCodeField} readOnly value={branchId}
            onClick={(event) => event.currentTarget.select()} /></label>
          <button type="button" className="btn ghost" onClick={() => copy(branchId, fullCodeField.current, 'code')}>Скопировать полный код</button>
        </details>
        <p className="wash-employee-muted" role="status">{copyStatus}</p>
      </div>
    </dialog>
  </>
}

function smsDeliveryState(result) {
  return {
    smsDeliveryPending: result.smsDeliveryPending === true,
    smsDeliveryStatus: result.smsDeliveryStatus,
  }
}

export function StaffAccess({ employee, onSaved }) {
  const endpoint = '/staff-access/' + encodeURIComponent(employee.id)
  const [access, setAccess] = useState(null)
  const [mode, setMode] = useState('')
  const [pendingMethod, setPendingMethod] = useState('')
  const busy = Boolean(pendingMethod)
  const [loadError, setLoadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [revision, setRevision] = useState(0)
  const saving = useRef(false)
  const hasPhone = Boolean(employee.phone?.trim())
  const active = !employee.dismissed && !employee.dismissedAt
  const canConfigure = hasPhone && active
  const { configured, smsAvailable, smsDeliveryPending, smsDeliveryStatus } = access ?? {}
  const deliveryLabel = smsDeliveryStatus === 'delivered' ? 'Доставлено'
    : smsDeliveryStatus === 'undelivered' ? 'Не доставлено' : ''

  useEffect(() => {
    const controller = new AbortController()
    api(endpoint, { signal: controller.signal, cache: 'no-store' }).then((result) => {
      if (!controller.signal.aborted) setAccess({
        configured: result.configured === true,
        smsAvailable: result.smsAvailable === true,
        ...smsDeliveryState(result),
      })
    }).catch((reason) => {
      if (!controller.signal.aborted) setLoadError(reason.message || 'Не удалось проверить доступ.')
    })
    return () => controller.abort()
  }, [endpoint, revision])

  useEffect(() => {
    if (!smsDeliveryPending || busy) return
    const controller = new AbortController()
    const interval = 30_000
    let timer = setTimeout(refreshDelivery, interval)

    async function refreshDelivery() {
      try {
        const result = await api(endpoint + '?delivery=1', { signal: controller.signal, cache: 'no-store' })
        if (controller.signal.aborted) return
        const delivery = smsDeliveryState(result)
        setAccess(previous => ({ ...previous, ...delivery }))
        if (!delivery.smsDeliveryPending) return
      } catch {
        // The next check can recover from a temporary connection error.
      }
      if (!controller.signal.aborted) timer = setTimeout(refreshDelivery, interval)
    }

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [busy, endpoint, smsDeliveryPending])

  function show(next) {
    setMode(next)
    setSaveError('')
  }

  async function change(method, body, successMessage) {
    if (saving.current) return
    saving.current = true
    setPendingMethod(method)
    setSaveError('')
    try {
      const result = await api(endpoint, { method, body })
      if (method === 'POST' && result.sent !== true) throw new Error('Не удалось подтвердить отправку SMS.')
      setAccess(previous => ({
        configured: result.configured === true,
        smsAvailable: result.smsAvailable ?? previous?.smsAvailable ?? false,
        ...smsDeliveryState(result),
      }))
      setMode('')
      if (successMessage) onSaved?.(successMessage)
    } catch (reason) {
      setSaveError(reason.message || (method === 'POST' ? 'Не удалось отправить SMS.' : 'Не удалось сохранить доступ.'))
    } finally {
      saving.current = false
      setPendingMethod('')
    }
  }

  function submitPin(event) {
    event.preventDefault()
    if (!canConfigure || saving.current) return
    const form = event.currentTarget
    const pin = new FormData(form).get('pin')
    if (typeof pin !== 'string' || !/^[0-9]{6}$/.test(pin)) {
      setSaveError('Пароль должен состоять из шести цифр.')
      return
    }
    form.reset()
    void change('PATCH', { pin }, 'Пароль сохранён')
  }

  function sendPassword() {
    if (!canConfigure || !smsAvailable || saving.current) return
    void change('POST', {})
  }

  const sendButton = <button type="button" className={mode === 'pin' ? 'btn ghost' : 'btn solid'}
    disabled={busy || !canConfigure || !smsAvailable} onClick={sendPassword}>
    {pendingMethod === 'POST' ? 'Отправляем…' : 'Отправить пароль'}
  </button>

  return <section className="wash-employee-access" aria-label="Вход сотрудника" aria-busy={busy}
    data-wash-update-blocked={Boolean(mode || busy)}>
    <header className="wash-employee-panel-heading">
      <h3>Вход в приложение</h3>
      {access && <span className={'crm-badge ' + (configured ? 'green' : 'neutral')}>
        {configured ? 'Пароль настроен' : 'Пароль не настроен'}
      </span>}
    </header>
    {loadError ? <>
      <p className="wash-employee-error" role="alert">{loadError}</p>
      <button type="button" className="btn ghost" onClick={() => {
        setLoadError('')
        setRevision(value => value + 1)
      }}>Повторить</button>
    </> : !access ? <p className="wash-employee-muted" role="status">Проверяем доступ…</p> : <>
      {!hasPhone && active && <p className="wash-employee-muted">Укажите телефон и сохраните карточку сотрудника.</p>}
      {canConfigure && !smsAvailable && <p className="wash-employee-muted" role="status">Отправка SMS для этого филиала не настроена</p>}
      {smsAvailable && canConfigure && <p className="wash-employee-muted">
        SMS уйдёт на сохранённый номер {employee.phone}. Чтобы отправить на другой номер, сначала сохраните его в карточке.
      </p>}
      {deliveryLabel && <p className="wash-employee-muted" role="status">{deliveryLabel}</p>}
      {mode === 'pin' ? <form className="wash-employee-form wash-employee-pin-form" onSubmit={submitPin}>
        <label className="wash-employee-control">Новый пароль
          <input type="password" name="pin" inputMode="numeric" pattern="[0-9]{6}" minLength={6} maxLength={6}
            autoComplete="new-password" placeholder="6 цифр" required disabled={busy} />
        </label>
        <div className="wash-employee-actions">
          <button type="submit" className="btn solid" disabled={busy || !canConfigure}>{pendingMethod === 'PATCH' ? 'Сохраняем…' : 'Сохранить пароль'}</button>
          {sendButton}
          <button type="button" className="btn ghost" onClick={() => show('')} disabled={busy}>Отмена</button>
        </div>
      </form> : mode === 'revoke' ? <>
        <p>Отключить вход сотрудника в приложение?</p>
        <div className="wash-employee-actions">
          <button type="button" className="btn solid" onClick={() => void change('PATCH', { pin: null }, 'Доступ отключён')} disabled={busy}>
            {busy ? 'Отключаем…' : 'Подтвердить отключение'}
          </button>
          <button type="button" className="btn ghost" onClick={() => show('')} disabled={busy}>Отмена</button>
        </div>
      </> : <div className="wash-employee-actions">
        {sendButton}
        {(configured || canConfigure) && <button type="button" className="btn ghost" disabled={busy || !canConfigure} onClick={() => show('pin')}>
          {configured ? 'Сбросить пароль' : 'Настроить пароль'}
        </button>}
        {configured && <button type="button" className="btn ghost" disabled={busy} onClick={() => show('revoke')}>Отключить доступ</button>}
      </div>}
      {saveError && <p className="wash-employee-error" role="alert">{saveError}</p>}
    </>}
  </section>
}
