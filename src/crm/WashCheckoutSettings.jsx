import { useEffect, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { paymentImagePath } from './wash-payment-details.js'
import './wash-checkout-settings.css'

const emptyDiscounts = []
const emptyPayment = { transferNumber: '', transferBank: '', qrImageUrl: '' }
const imageTypes = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }
const maxQrSize = 512 * 1024
const percentFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })

function fileContent(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1])
    reader.onerror = reader.onabort = () => reject(new Error('Не удалось прочитать файл QR-кода.'))
    reader.readAsDataURL(file)
  })
}

export function WashDiscountPill({ percent }) {
  return <span className="wash-discount-pill">{percentFormat.format(percent)}%</span>
}

function PaymentQr({ source }) {
  return <img className="wash-payment-qr" src={source} alt="QR-код для оплаты" decoding="async" />
}

export function WashPaymentInstructions({ payment = emptyPayment, method }) {
  if (method === 'transfer') {
    const number = payment?.transferNumber
    const bank = payment?.transferBank
    return <div className="wash-payment-instructions">
      {number ? <>
        <span>Номер для перевода</span>
        <strong>{number}</strong>
        {bank && <span>Банк · <b>{bank}</b></span>}
      </>
        : <p className="wash-checkout-muted">Номер для перевода не настроен.</p>}
    </div>
  }
  if (method === 'sbp') {
    const source = paymentImagePath(payment?.qrImageUrl)
    return <div className="wash-payment-instructions">
      {source ? <PaymentQr source={source} /> : <p className="wash-checkout-muted">QR-код для оплаты не настроен.</p>}
    </div>
  }
  return null
}

function DiscountForm({ discount, busy, onCancel, onSave }) {
  return <form className="wash-checkout-edit" aria-label={discount ? 'Изменить скидку' : 'Новая скидка'}
    aria-busy={busy} onSubmit={(event) => {
      event.preventDefault()
      const form = new FormData(event.currentTarget)
      const percent = Number(String(form.get('percent')).replace(',', '.'))
      onSave({ id: discount?.id, name: String(form.get('name')).trim(), percent })
    }}>
    <div className="wash-checkout-fields">
      <label>Название скидки<input name="name" defaultValue={discount?.name ?? ''} maxLength={80}
        required disabled={busy} autoFocus /></label>
      <label>Процент скидки<input name="percent" defaultValue={discount ? percentFormat.format(discount.percent) : ''}
        inputMode="decimal" pattern="[0-9]{1,3}([.,][0-9]{1,2})?" maxLength={6} required disabled={busy} /></label>
    </div>
    <div className="wash-checkout-actions">
      <button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>Отмена</button>
      <button type="submit" className="btn solid" disabled={busy}>Сохранить скидку</button>
    </div>
  </form>
}

function DiscountSettings({ discounts, version, onSave }) {
  const [editor, setEditor] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  function open(discount, remove = false) {
    setError('')
    setEditor({ discount, remove, version })
  }

  function close() {
    setError('')
    setEditor(null)
  }

  async function save(nextDiscounts) {
    if (busy) return
    setError('')
    setBusy(true)
    try {
      await onSave({ discounts: nextDiscounts, expectedVersion: editor.version })
      close()
    } catch (reason) {
      setError(reason?.message || 'Не удалось сохранить скидки.')
    } finally {
      setBusy(false)
    }
  }

  return <section className="crm-panel wash-checkout-panel" aria-label="Справочник скидок">
    {onSave && <div className="wash-checkout-actions">
      <button type="button" className="btn solid" onClick={() => open(null)} disabled={busy || Boolean(editor)}>
        <Icon name="plus" size={17} />Добавить скидку
      </button>
    </div>}
    {editor && onSave && (editor.remove ? <div className="wash-checkout-edit" role="group" aria-label="Удаление скидки" data-wash-update-blocked="true">
      <p>Удалить скидку «{editor.discount.name}»?</p>
      <div className="wash-checkout-actions">
        <button type="button" className="btn ghost" onClick={close} disabled={busy}>Отмена</button>
        <button type="button" className="btn solid" disabled={busy}
          onClick={() => save(discounts.filter(({ id }) => id !== editor.discount.id))}>Удалить скидку</button>
      </div>
    </div> : <DiscountForm key={editor.discount?.id ?? 'new'} discount={editor.discount} busy={busy} onCancel={close}
      onSave={(entry) => {
        if (!entry.name) { setError('Укажите название скидки.'); return }
        if (!(entry.percent > 0 && entry.percent <= 100)) { setError('Укажите процент скидки от 0,01 до 100.'); return }
        save(entry.id ? discounts.map((discount) => discount.id === entry.id ? entry : discount) : [...discounts, entry])
      }} />)}
    {error && <p className="wash-checkout-error" role="alert">{error}</p>}
    {discounts.length ? <ul className="wash-discounts">
      {discounts.map((discount) => <li key={discount.id} className="wash-discounts-row">
        <span className="wash-discount-title"><strong>{discount.name}</strong><WashDiscountPill percent={discount.percent} /></span>
        {onSave && <span className="wash-discount-controls">
          <button type="button" className="btn ghost" onClick={() => open(discount)}
            disabled={Boolean(editor)} aria-label={'Изменить скидку «' + discount.name + '»'}><Icon name="pencil" size={17} /></button>
          <button type="button" className="btn ghost" onClick={() => open(discount, true)}
            disabled={Boolean(editor)} aria-label={'Удалить скидку «' + discount.name + '»'}><Icon name="trash" size={17} /></button>
        </span>}
      </li>)}
    </ul> : <p className="crm-empty">Скидок пока нет.</p>}
  </section>
}

function PaymentSettings({ payment, version, onSave, sbpEnabled }) {
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileInput = useRef(null)
  const transferNumber = draft?.transferNumber ?? payment.transferNumber ?? ''
  const transferBank = draft?.transferBank ?? payment.transferBank ?? ''
  const storedSource = paymentImagePath(payment.qrImageUrl)
  const preview = draft?.qr?.url
  const source = preview || (draft?.removeQr ? '' : storedSource)
  const dirty = Boolean(draft && (sbpEnabled || transferNumber !== (payment.transferNumber ?? '') ||
    transferBank !== (payment.transferBank ?? '')))

  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview)
  }, [preview])

  function change(patch) {
    setError('')
    setDraft((current) => ({ ...(current ?? { version, transferNumber, transferBank }), ...patch }))
  }

  function chooseFile(event) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    const mime = file.type || imageTypes[file.name.split('.').at(-1)?.toLowerCase()]
    if (!Object.values(imageTypes).includes(mime) || !file.size || file.size > maxQrSize) {
      setError('Выберите изображение PNG, JPEG или WebP размером до 512 КБ.')
      return
    }
    change({ qr: { file, mime, url: URL.createObjectURL(file) }, removeQr: false })
  }

  function reset() {
    setError('')
    setDraft(null)
  }

  async function save(event) {
    event.preventDefault()
    if (!dirty || busy || !onSave) return
    setError('')
    setBusy(true)
    try {
      const qr = sbpEnabled ? draft.qr : null
      await onSave({ expectedVersion: draft.version, payment: {
        transferNumber: transferNumber.trim(),
        transferBank: transferBank.trim(),
        ...(qr ? { qrImage: { mime: qr.mime, content: await fileContent(qr.file) } }
          : sbpEnabled && draft.removeQr ? { removeQr: true } : {}),
      } })
      reset()
    } catch (reason) {
      setError(reason?.message || 'Не удалось сохранить способы оплаты.')
    } finally {
      setBusy(false)
    }
  }

  return <form className="wash-checkout-payment" aria-label="Настройки способов оплаты" aria-busy={busy}
    data-wash-update-blocked={dirty || busy} onSubmit={save}>
    <section className="crm-panel wash-checkout-panel">
      <h2>Наличные</h2>
      <p className="wash-checkout-muted">Доступны при закрытии заказа.</p>
    </section>
    <section className="crm-panel wash-checkout-panel">
      <h2>Перевод</h2>
      {onSave ? <div className="wash-checkout-fields">
        <label>Номер для перевода
          <input value={transferNumber} maxLength={80} inputMode="tel" autoComplete="off" disabled={busy}
            onChange={(event) => change({ transferNumber: event.target.value })} placeholder="+7 (___) ___-__-__" />
        </label>
        <label>Банк
          <input value={transferBank} maxLength={120} autoComplete="off" disabled={busy}
            onChange={(event) => change({ transferBank: event.target.value })} />
        </label>
      </div> : <WashPaymentInstructions method="transfer" payment={payment} />}
    </section>
    {sbpEnabled && <section className="crm-panel wash-checkout-panel">
      <h2>Оплата по QR-коду</h2>
      <div className="wash-checkout-qr-config">
        {source ? <PaymentQr source={source} /> : <p className="wash-checkout-muted">QR-код пока не загружен.</p>}
        {onSave && <div className="wash-checkout-qr-actions">
          <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
            aria-label="Файл QR-кода" hidden disabled={busy} onChange={chooseFile} />
          <button type="button" className="btn ghost" onClick={() => fileInput.current?.click()} disabled={busy}>
            <Icon name="paperclip" size={17} />{source ? 'Заменить QR-код' : 'Загрузить QR-код'}
          </button>
          {source && <button type="button" className="btn ghost" disabled={busy}
            onClick={() => change({ qr: null, removeQr: Boolean(storedSource) })}>Удалить QR-код</button>}
        </div>}
      </div>
    </section>}
    {error && <p className="wash-checkout-error" role="alert">{error}</p>}
    {onSave && <div className="wash-checkout-actions">
      {dirty && <button type="button" className="btn ghost" disabled={busy} onClick={reset}>Отмена</button>}
      <button type="submit" className="btn solid" disabled={!dirty || busy}>Сохранить способы оплаты</button>
    </div>}
  </form>
}

export function WashCheckoutSettings({ section, settings, onSave, onBack, readOnly = false, sbpEnabled = true }) {
  const heading = useRef(null)
  const discounts = section === 'discounts'
  const editableSave = readOnly ? undefined : onSave
  const version = settings?.version ?? 0
  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [section])

  return <div className="wash-checkout-settings">
    <header className="wash-checkout-heading">
      <h1 ref={heading} tabIndex={-1}>{discounts ? 'Скидки' : 'Способы оплаты'}</h1>
      {onBack && <button type="button" className="btn ghost" onClick={onBack}>
        <Icon name="chevLeft" size={17} />К настройкам
      </button>}
    </header>
    {discounts ? <DiscountSettings discounts={settings?.discounts ?? emptyDiscounts} version={version} onSave={editableSave} />
      : <PaymentSettings payment={settings?.payment ?? emptyPayment} version={version} onSave={editableSave} sbpEnabled={sbpEnabled} />}
  </div>
}
