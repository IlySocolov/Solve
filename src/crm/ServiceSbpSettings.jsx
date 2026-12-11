import { useRef, useState } from 'react'
import { api, crmApiPath } from './data.js'
import './wash-checkout-settings.css'

const imageTypes = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }
const maxQrSize = 512 * 1024

function readImage(file) {
  const mime = imageTypes[file.name.split('.').at(-1)?.toLowerCase()]
  if (!mime || !file.size || file.size > maxQrSize) {
    throw new Error('Выберите PNG, JPEG или WebP до 512 КБ.')
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve({ mime, content: String(reader.result).split(',', 2)[1] })
    reader.onerror = reader.onabort = () => reject(new Error('Не удалось прочитать файл QR-кода.'))
    reader.readAsDataURL(file)
  })
}

export function ServiceStaticSbpQr({ version, checkout = false }) {
  const [unavailable, setUnavailable] = useState(false)
  if (unavailable) return <p role="status">QR-код недоступен. Обновите страницу для получения актуального кода.</p>
  return <div className="wash-payment-instructions">
    <img className="wash-payment-qr" src={crmApiPath('/branch-plugins/sbp/qr?v=' + version)}
      alt="QR-код СБП для оплаты" decoding="async" referrerPolicy="no-referrer" onError={() => setUnavailable(true)} />
    {checkout && <p>Покажите QR-код клиенту. Проверьте сумму и поступление в банке перед записью оплаты.</p>}
  </div>
}

export default function ServiceSbpSettings({ plugin, onChanged }) {
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const working = useRef(false)
  const fileInput = useRef(null)
  const { staticQr, staticQrVersion } = plugin

  async function save(removeQr) {
    if (working.current) return
    working.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const config = { expectedVersion: staticQrVersion, ...(removeQr ? { removeQr: true } : { qrImage: await readImage(file) }) }
      const incoming = await api('/branch-plugins/sbp', { method: 'PATCH', body: { config } })
      await onChanged?.(incoming)
      setFile(null)
      if (fileInput.current) fileInput.current.value = ''
      setNotice(removeQr ? 'QR-код удалён.' : 'QR-код сохранён.')
    } catch (reason) {
      setError(reason.message || 'Не удалось сохранить QR-код.')
    } finally {
      working.current = false
      setBusy(false)
    }
  }

  if (!Number.isSafeInteger(staticQrVersion)) return null

  return <form className="branch-plugin-form" aria-label="Настройка постоянного QR-кода СБП" aria-busy={busy}
    onSubmit={(event) => {
      event.preventDefault()
      if (file) void save(false)
    }}>
    <p>Загрузите постоянный торговый QR-код СБП филиала, выданный банком или платёжным провайдером.</p>
    {staticQr && <ServiceStaticSbpQr key={staticQrVersion} version={staticQrVersion} />}
    <label className="branch-plugin-field">
      Файл QR-кода СБП
      <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" disabled={busy}
        onChange={(event) => { setFile(event.target.files[0] ?? null); setError(''); setNotice('') }} />
    </label>
    <div className="branch-plugin-actions">
      <button type="submit" className="btn solid" disabled={busy || !file}>Сохранить QR-код</button>
      {staticQr && <button type="button" className="btn ghost" disabled={busy} onClick={() => void save(true)}>Удалить QR-код</button>}
    </div>
    {notice && <p role="status">{notice}</p>}
    {error && <p className="branch-plugin-error" role="alert">{error}</p>}
  </form>
}
