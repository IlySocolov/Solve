import { money } from './data.js'
import './terminal-checkout.css'

const bankMessages = {
  queued: 'Сумма передаётся на терминал.',
  awaiting_card: 'Приложите карту к терминалу.',
  unknown: 'Подтверждение банка пока недоступно. Проверьте статус этой операции.',
  approved: 'Банк подтвердил оплату.',
  declined: 'Терминал завершил операцию без оплаты.',
}
const receiptMessages = {
  not_started: 'Чек ожидает отправки в кассу.',
  pending: 'Касса формирует чек.',
  unknown: 'Касса пока не подтвердила выпуск чека.',
  failed: 'Касса сообщила об ошибке выпуска чека.',
}
const time = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Moscow' })

function officialReceiptUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null
  } catch { return null }
}

export function TerminalCheckoutNotice({ checkout, active = false }) {
  if (!checkout) return null
  const operation = checkout.pending ?? (active || checkout.operations[0]?.bankStatus === 'declined' ? checkout.operations[0] : null)
  let message = operation ? bankMessages[operation.bankStatus] : ''
  if (checkout.sending) message = 'Запускаем оплату на терминале.'
  else if (checkout.uncertain) message = 'Запрос мог быть принят. SOLVE проверяет его статус.'
  else if (checkout.pendingSync) message = 'Банк подтвердил оплату. Обновляем заказ.'
  else if (!checkout.pending && active && checkout.enabled && (!checkout.ready || !checkout.online)) message = 'Терминал или касса недоступны.'
  else if (active && checkout.enabled && checkout.online && !checkout.loaded && !checkout.error) message = 'Проверяем операции заказа.'
  const showActions = checkout.awaitingReply || checkout.error
  if (!message && !checkout.error) return null

  return <div className="terminal-checkout-notice">
    {message && <p className="crm-order-note" role="status">{message}
      {operation && Number.isSafeInteger(operation.amountKopecks) && <strong> {money(operation.amountKopecks / 100)}</strong>}
    </p>}
    {(active || checkout.pending) && operation?.bankStatus === 'approved' && operation.receiptStatus !== 'issued' && <p className="crm-order-note" role="status">
      {receiptMessages[operation.receiptStatus]}
    </p>}
    {checkout.error && <p className="crm-order-note" role="alert">{checkout.error}</p>}
    {showActions && <div className="terminal-checkout-actions">
      <button type="button" className="btn ghost" disabled={!checkout.online || checkout.sending} onClick={checkout.check}>Проверить статус</button>
      {checkout.uncertain && checkout.loaded && !checkout.sending && <button type="button" className="btn ghost" disabled={!checkout.online}
        onClick={() => void checkout.retry()}>Повторить отправку запроса</button>}
    </div>}
  </div>
}

export function TerminalReceipt({ operation }) {
  if (operation?.bankStatus !== 'approved') return null
  const receipt = operation.receipt
  if (operation.receiptStatus !== 'issued' || receipt?.printed !== true) {
    return <span className="terminal-receipt-note">{receiptMessages[operation.receiptStatus] ?? 'Касса пока не передала чек.'}</span>
  }
  const url = officialReceiptUrl(receipt.url)
  const issuedAt = Number.isFinite(Date.parse(receipt.issuedAt)) ? time.format(new Date(receipt.issuedAt)) : null
  return <div className="terminal-receipt">
    <span>Кассовый чек готов</span>
    {url && <a className="btn ghost" href={url} target="_blank" rel="noopener noreferrer">Открыть чек</a>}
    <details>
      <summary>Реквизиты чека</summary>
      <dl>
        {issuedAt && <div><dt>Время расчёта</dt><dd>{issuedAt}</dd></div>}
        {Number.isSafeInteger(receipt.amountKopecks) && <div><dt>Сумма</dt><dd>{money(receipt.amountKopecks / 100)}</dd></div>}
        <div><dt>ФН</dt><dd>{receipt.fn}</dd></div>
        <div><dt>ФД</dt><dd>{receipt.fd}</dd></div>
        <div><dt>ФП</dt><dd>{receipt.fp}</dd></div>
      </dl>
    </details>
  </div>
}
