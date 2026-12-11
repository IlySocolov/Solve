import { useEffect, useRef, useState } from 'react'
import DateField from '../components/DateField.jsx'
import Hero from '../components/Hero.jsx'
import Icon from '../components/Icon.jsx'
import CrmSelect from '../components/CrmSelect.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import { api, money } from './data.js'
import useSubscription from './useSubscription.js'
import './billing.css'

const moscowDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow', dateStyle: 'short' })
const monthName = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', month: 'long' })
const periodName = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', month: 'long', year: 'numeric' })
const dateName = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', dateStyle: 'short' })
const months = Array.from({ length: 12 }, (_, month) => ({
  value: String(month + 1).padStart(2, '0'),
  label: monthName.format(new Date(Date.UTC(2024, month, 1))),
}))

function formatPeriod(month) {
  return periodName.format(new Date(`${month}-01T12:00:00Z`))
}

function formatDate(date) {
  return dateName.format(new Date(`${date}T12:00:00Z`))
}

function paidForCurrentMonth(data) {
  return data.payments.find(({ month }) => month === data.currentMonth)
}

export function BillingStatus({ subscription }) {
  const { data, error } = subscription
  if (error) return <span className="crm-subscription-card-status">Статус оплаты недоступен.</span>
  if (!data) return <CrmLoading mode="inline" label="Загрузка статуса оплаты" />
  const paid = paidForCurrentMonth(data)
  return <span className="crm-subscription-card-status">
    {formatPeriod(data.currentMonth)}
    <span className={`crm-badge ${paid ? 'green' : 'amber'}`}>{paid ? 'Оплачено' : 'Оплата не отмечена'}</span>
  </span>
}

function SubscriptionSummary({ data }) {
  const payment = paidForCurrentMonth(data)
  return (
    <dl className="crm-subscription-summary">
      <div><dt>Текущий период</dt><dd>{formatPeriod(data.currentMonth)}</dd></div>
      <div><dt>Статус</dt><dd><span className={`crm-badge ${payment ? 'green' : 'amber'}`}>{payment ? 'Оплачено' : 'Оплата не отмечена'}</span></dd></div>
      <div><dt>Тариф в месяц</dt><dd>{data.monthlyPrice === null ? 'Не указан' : money(data.monthlyPrice)}</dd></div>
      <div><dt>Создание личного кабинета</dt><dd>
        {data.accountCreatedOn ? formatDate(data.accountCreatedOn) : 'Дата не указана'}
        {data.accountCreatedOnEstimated && <small>Ориентир по первому платежу</small>}
      </dd></div>
      {payment && <div><dt>Дата оплаты</dt><dd>{formatDate(payment.paidOn)}{payment.amount !== null && <small>{money(payment.amount)}</small>}</dd></div>}
    </dl>
  )
}

function SubscriptionPending({ error, onRetry }) {
  return error ? <div className="crm-subscription-pending" role="alert">
    <p className="crm-form-error">{error}</p><button type="button" className="btn ghost" onClick={onRetry}>Повторить</button>
  </div> : <CrmLoading label="Загрузка данных об оплате" />
}

function monthOrdinal(month) {
  const [year, position] = month.split('-').map(Number)
  return year * 12 + position - 1
}

function monthAt(ordinal) {
  return `${String(Math.floor(ordinal / 12)).padStart(4, '0')}-${String(ordinal % 12 + 1).padStart(2, '0')}`
}

function SubscriptionHistory({ data }) {
  const [visibleCount, setVisibleCount] = useState(12)
  const indexed = new Map(data.payments.map((payment) => [payment.month, payment]))
  const monthKeys = [...indexed.keys()]
  const start = [data.currentMonth, data.accountCreatedOn?.slice(0, 7), ...monthKeys].filter(Boolean).sort()[0]
  const first = monthOrdinal(start)
  const latest = monthOrdinal(data.currentMonth)
  const future = monthKeys.filter((month) => month > data.currentMonth).sort().reverse()
  const total = future.length + latest - first + 1
  const listed = future.slice(0, visibleCount)
  for (let index = latest; index >= first && listed.length < visibleCount; index -= 1) listed.push(monthAt(index))

  return (
    <section className="crm-panel crm-subscription" aria-labelledby="crm-subscription-history-title">
      <div className="crm-panel-heading"><h2 id="crm-subscription-history-title">История оплаты по месяцам</h2></div>
      <div className="crm-subscription-table-scroll" role="region" aria-labelledby="crm-subscription-history-title" tabIndex={0}>
        <table className="crm-subscription-table">
          <thead><tr><th scope="col">Месяц</th><th scope="col">Статус</th><th scope="col">Дата оплаты</th><th scope="col">Сумма</th></tr></thead>
          <tbody>{listed.map((month) => {
            const payment = indexed.get(month)
            return <tr key={month}>
              <th scope="row">{formatPeriod(month)}</th>
              <td><span className={`crm-badge ${payment ? 'green' : 'amber'}`}>{payment ? 'Оплачено' : 'Оплата не отмечена'}</span></td>
              <td>{payment ? formatDate(payment.paidOn) : '—'}</td>
              <td>{payment?.amount == null ? '—' : money(payment.amount)}</td>
            </tr>
          })}</tbody>
        </table>
      </div>
      {total > visibleCount && <button type="button" className="btn ghost crm-subscription-more" onClick={() => setVisibleCount(visibleCount + 12)}>Показать более ранние месяцы</button>}
    </section>
  )
}

export function SubscriptionSettings({ subscription, onBack }) {
  const { data, error, retry } = subscription
  return (
    <>
      <Hero title="Оплата сервиса" actions={<button type="button" className="btn ghost" onClick={onBack}>К настройкам</button>} />
      <div className="crm-subscription-client">
        <section className="crm-panel crm-subscription">
          <div className="crm-panel-heading"><h2>Ежемесячная оплата</h2></div>
          {data && !error ? <SubscriptionSummary data={data} /> : <SubscriptionPending error={error} onRetry={retry} />}
        </section>
        {data && !error && <SubscriptionHistory data={data} />}
      </div>
    </>
  )
}

function AccountCreationEditor({ data, onSave }) {
  const [value, setValue] = useState(data.accountCreatedOnEstimated ? '' : data.accountCreatedOn ?? '')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)

  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    setMessage(null)
    try {
      const date = await onSave(value)
      setValue(date)
      setMessage({ text: 'Дата создания сохранена.' })
    } catch (reason) {
      setMessage({ error: true, text: reason.message })
    } finally {
      setBusy(false)
    }
  }

  return <form className="crm-record-form crm-subscription-tariff crm-loading-region" onSubmit={submit}>
    <div className="crm-settings-time-field"><span>Дата создания личного кабинета</span>
      <DateField value={value} onChange={(date) => { setValue(date); setMessage(null) }}
        aria-label="Дата создания личного кабинета" max={moscowDate.format(new Date())} disabled={busy} required />
    </div>
    <div className="crm-form-actions"><button type="submit" className="btn solid" disabled={busy || !value}>Сохранить дату</button></div>
    {message && <p className={message.error ? 'crm-form-error' : 'crm-settings-status'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    {busy && <CrmLoading mode="overlay" label="Сохранение даты создания кабинета" />}
  </form>
}

function TariffEditor({ price, onSave }) {
  const [amount, setAmount] = useState(price ?? '')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)

  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    setMessage(null)
    try {
      const next = await onSave(amount === '' ? null : Number(amount))
      setAmount(next ?? '')
      setMessage({ text: 'Тариф сохранён.' })
    } catch (reason) {
      setMessage({ error: true, text: reason.message })
    } finally {
      setBusy(false)
    }
  }

  return <form className="crm-record-form crm-subscription-tariff crm-loading-region" onSubmit={submit}>
    <label>Тариф в месяц, ₽
      <input type="number" min="0" max="100000000" step="0.01" value={amount} onChange={(event) => { setAmount(event.target.value); setMessage(null) }} disabled={busy} />
    </label>
    <div className="crm-form-actions"><button type="submit" className="btn solid" disabled={busy}>Сохранить тариф</button></div>
    {message && <p className={message.error ? 'crm-form-error' : 'crm-settings-status'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    {busy && <CrmLoading mode="overlay" label="Сохранение тарифа" />}
  </form>
}

function PaymentEditor({ initial, billing, onSave, onClose }) {
  const [startYear, startMonth] = (initial?.month ?? billing.currentMonth).split('-')
  const [year, setYear] = useState(startYear)
  const [month, setMonth] = useState(startMonth)
  const [paidOn, setPaidOn] = useState(() => initial?.paidOn ?? moscowDate.format(new Date()))
  const [amount, setAmount] = useState(initial ? initial.amount ?? '' : billing.monthlyPrice ?? '')
  const [note, setNote] = useState(initial?.note ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const title = useRef(null)

  useEffect(() => { title.current.focus() }, [])

  async function submit(event) {
    event.preventDefault()
    const period = `${year}-${month}`
    if (!initial && billing.payments.some((payment) => payment.month === period)) {
      setError('За этот месяц уже есть отметка об оплате. Её можно изменить в списке платежей.')
      return
    }
    if (!paidOn) {
      setError('Выберите дату оплаты.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await onSave(period, { paidOn, amount: amount === '' ? null : Number(amount), note: note.trim() })
      onClose()
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  return <form className="crm-record-form crm-subscription-payment crm-loading-region" onSubmit={submit}>
    <h3 ref={title} tabIndex={-1}>{initial ? `Оплата за ${formatPeriod(initial.month)}` : 'Отметить оплату'}</h3>
    {!initial && <>
      <label>Месяц оплаты
        <span className="crm-select">
          <CrmSelect required value={month} onChange={(event) => setMonth(event.target.value)} disabled={busy}>
            {months.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </CrmSelect>
          <Icon name="chevDown" size={15} />
        </span>
      </label>
      <label>Год оплаты<input type="number" min="1000" max="9999" required value={year} onChange={(event) => setYear(event.target.value)} disabled={busy} /></label>
    </>}
    <div className="crm-settings-time-field"><span>Дата платежа</span><DateField value={paidOn} onChange={setPaidOn} aria-label="Дата платежа" required disabled={busy} /></div>
    <label>Сумма платежа, ₽<input type="number" min="0" max="100000000" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} disabled={busy} /></label>
    <label className="crm-subscription-note">Комментарий<input maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} disabled={busy} /></label>
    <div className="crm-form-actions">
      <button type="submit" className="btn solid" disabled={busy}>Сохранить оплату</button>
      <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>Отмена</button>
    </div>
    {error && <p className="crm-form-error" role="alert">{error}</p>}
    {busy && <CrmLoading mode="overlay" label="Сохранение оплаты" />}
  </form>
}

export default function BillingAdminPage({ onBack }) {
  const { data, setData, error, retry } = useSubscription()
  const [editor, setEditor] = useState(null)
  const [confirmRemove, setConfirmRemove] = useState(null)
  const [removing, setRemoving] = useState(false)
  const [message, setMessage] = useState(null)

  async function saveTariff(monthlyPrice) {
    const saved = await api('/subscription', { method: 'PATCH', body: { monthlyPrice } })
    setData((previous) => ({ ...previous, monthlyPrice: saved.monthlyPrice, currentMonth: saved.currentMonth }))
    return saved.monthlyPrice
  }

  async function saveCreation(accountCreatedOn) {
    const saved = await api('/subscription', { method: 'PATCH', body: { accountCreatedOn } })
    setData((previous) => ({ ...previous, accountCreatedOn: saved.accountCreatedOn, accountCreatedOnEstimated: saved.accountCreatedOnEstimated }))
    return saved.accountCreatedOn
  }

  async function savePayment(month, fields) {
    const saved = await api(`/subscription/payments/${encodeURIComponent(month)}`, { method: 'PUT', body: fields })
    setData((previous) => ({
      ...previous, payments: [saved, ...previous.payments.filter((payment) => payment.month !== saved.month)],
    }))
    retry()
    setMessage({ text: 'Отметка об оплате сохранена.' })
  }

  async function remove(month) {
    setRemoving(true)
    setMessage(null)
    try {
      await api(`/subscription/payments/${encodeURIComponent(month)}`, { method: 'DELETE' })
      setData((previous) => ({ ...previous, payments: previous.payments.filter((payment) => payment.month !== month) }))
      retry()
      setConfirmRemove(null)
      setMessage({ text: 'Отметка об оплате удалена.' })
    } catch (reason) {
      setMessage({ error: true, text: reason.message })
    } finally {
      setRemoving(false)
    }
  }

  function openEditor(payment) {
    setConfirmRemove(null)
    setMessage(null)
    setEditor({ payment })
  }

  return (
    <>
      <Hero title="Управление оплатой сервиса" actions={<button type="button" className="btn ghost" onClick={onBack}>К оплате сервиса</button>} />
      {data && !error ? <div className="crm-subscription-admin">
        <section className="crm-panel crm-subscription">
          <div className="crm-panel-heading"><h2>Подписка</h2></div>
          <SubscriptionSummary data={data} />
          <AccountCreationEditor data={data} onSave={saveCreation} />
          <TariffEditor price={data.monthlyPrice} onSave={saveTariff} />
        </section>
        <section className="crm-panel crm-subscription crm-loading-region">
          <div className="crm-panel-heading">
            <h2>Платежи</h2>
            {!editor && <button type="button" className="btn solid" onClick={() => openEditor(null)} disabled={removing}>
              <Icon name="plus" size={17} />Отметить оплату
            </button>}
          </div>
          {editor && <PaymentEditor key={editor.payment?.month ?? 'new'} initial={editor.payment} billing={data} onSave={savePayment} onClose={() => setEditor(null)} />}
          {!data.payments.length ? <p className="crm-empty">Платежей пока нет.</p> : <ul className="crm-subscription-payments">
            {data.payments.toSorted((first, second) => second.month.localeCompare(first.month)).map((payment) => <li key={payment.month} className="crm-money-row">
              <div className="crm-subscription-payment-info">
                <strong>{formatPeriod(payment.month)}</strong>
                <small>Оплачено {formatDate(payment.paidOn)}{payment.amount !== null && ` · ${money(payment.amount)}`}</small>
                {payment.note && <p>{payment.note}</p>}
              </div>
              <div className="crm-catalog-actions">
                {confirmRemove !== payment.month ? <>
                  <button type="button" className="btn ghost" onClick={() => openEditor(payment)} disabled={Boolean(editor) || removing}>Изменить</button>
                  <button type="button" className="btn ghost" onClick={() => { setMessage(null); setConfirmRemove(payment.month) }} disabled={Boolean(editor) || removing}>Удалить</button>
                </> : <>
                  <button type="button" className="btn ghost crm-subscription-remove" onClick={() => remove(payment.month)} disabled={removing}>Удалить отметку</button>
                  <button type="button" className="btn ghost" onClick={() => setConfirmRemove(null)} disabled={removing}>Отмена</button>
                </>}
              </div>
            </li>)}
          </ul>}
          {message && <p className={message.error ? 'crm-form-error' : 'crm-settings-status'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
          {removing && <CrmLoading mode="overlay" label="Удаление отметки об оплате" />}
        </section>
      </div> : <section className="crm-panel"><SubscriptionPending error={error} onRetry={retry} /></section>}
    </>
  )
}
