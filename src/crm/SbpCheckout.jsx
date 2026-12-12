import { useState } from 'react'
import { money } from './data.js'
import { renderSVG } from './vendor/uqr-0.1.2.mjs'
import './branch-plugin-settings.css'

const dateTime = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short' })
const statuses = {
  creating: 'Банк формирует ссылку для оплаты.',
  pending: 'Ожидаем подтверждения оплаты от банка.',
  paid: 'Оплата по СБП зачислена в заказ.',
  expired: 'Срок действия ссылки истёк.',
  failed: 'Платёж не состоялся.',
  review: 'Банк ещё уточняет результат. Проверьте статус перед повторной оплатой.',
}

function safePaymentLink(value, provider = 'tbank') {
  try {
    const url = new URL(value)
    if (url.username || url.password || url.hash || url.href.length > 2_048) return null
    if (provider === 'yookassa' && url.origin === 'https://yoomoney.ru' && /^\/checkout\/payments\/sbp\/?$/.test(url.pathname)) return url.href
    if (provider === 'vtb' && ['https://qr.nspk.ru', 'https://nspk.ru', 'https://cbrpay.ru'].includes(url.origin) &&
      /^\/[A-Z0-9]{32}$/.test(url.pathname)) return url.href
    if (['tbank', 'alfa', 'tochka', 'sber'].includes(provider) &&
      url.origin === 'https://qr.nspk.ru' && /^\/[A-Za-z\d_-]{12,128}$/.test(url.pathname)) return url.href
  } catch { /* No usable link for this operation. */ }
  return null
}

function PaymentLink({ url }) {
  const [copyStatus, setCopyStatus] = useState('')
  const [showQr, setShowQr] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopyStatus('Ссылка скопирована.')
    } catch { setCopyStatus('Скопируйте ссылку из поля вручную.') }
  }
  return <>
    <label className="branch-plugin-field">
      Ссылка для клиента
      <input type="text" readOnly value={url} onFocus={(event) => event.target.select()} />
    </label>
    <div className="branch-plugin-actions">
      <button type="button" className="btn ghost" onClick={() => void copy()}>Копировать ссылку</button>
      <button type="button" className="btn ghost" aria-expanded={showQr}
        onClick={() => setShowQr((value) => !value)}>{showQr ? 'Скрыть QR' : 'Показать QR'}</button>
      <a className="btn ghost" href={url} target="_blank" rel="noreferrer">Открыть ссылку</a>
    </div>
    {copyStatus && <p className="crm-order-note" role="status">{copyStatus}</p>}
    {showQr && <div className="wash-payment-instructions">
      <img className="wash-payment-qr" src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderSVG(url))}
        alt="QR-код оплаты заказа через СБП" />
    </div>}
  </>
}

export function SbpCheckoutNotice({ checkout }) {
  const operation = checkout?.operation
  if (!operation && !checkout?.busy && !checkout?.error) return null
  const url = operation?.status === 'pending' ? safePaymentLink(operation.url, operation.provider) : null
  const expiresAt = url && Number.isFinite(Date.parse(operation.expiresAt)) ? dateTime.format(new Date(operation.expiresAt)) : null
  return <section className="terminal-checkout-notice branch-plugin-form" aria-label="Оплата по СБП">
    {(operation || checkout.busy) && <p className="crm-order-note" role="status">
      {checkout.busy ? 'Создаём ссылку на оплату.' : statuses[operation.status]}
      {operation && <strong> {money(operation.amountKopecks / 100)}</strong>}
    </p>}
    {expiresAt && <p className="crm-order-note">Ссылка действует до {expiresAt} по Москве.</p>}
    {url && <PaymentLink key={url} url={url} />}
    {checkout.error && <p className="crm-order-note" role="alert">{checkout.error}</p>}
    {(checkout.reserved || checkout.error) && <div className="branch-plugin-actions">
      <button type="button" className="btn ghost" disabled={!checkout.online || checkout.busy} onClick={checkout.check}>Обновить статус</button>
    </div>}
  </section>
}
