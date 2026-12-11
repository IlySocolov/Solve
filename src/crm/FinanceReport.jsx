import { useEffect, useRef } from 'react'
import Icon from '../components/Icon.jsx'
import { SERVICE_METHOD, money } from './data.js'
import './finance-report.css'

const operationTime = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short',
})

function reportDay(date) {
  const [year, month, day] = date.split('-')
  return [day, month, year].join('.')
}

function periodLabel({ from, to }) {
  if (from === to) return from ? reportDay(from) : 'Всё время'
  if (!from) return 'По ' + reportDay(to)
  if (!to) return 'С ' + reportDay(from)
  return reportDay(from) + ' — ' + reportDay(to)
}

export default function FinanceReport({ range, payments, refunds = [], expenses, summary, onClose, onCsv }) {
  const dialog = useRef(null)
  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  const entries = [
    ...payments.map(({ id, order, createdAt, method, amount }) => ({
      id, kind: 'Оплата', detail: 'Наряд № ' + order.number, method: SERVICE_METHOD[method], createdAt, amount,
    })),
    ...refunds.map(({ id, order, createdAt, method, amount, reason }) => ({
      id: `refund-${id}`, kind: 'Возврат', detail: `Наряд № ${order.number} · ${reason}`, method: SERVICE_METHOD[method], createdAt, amount: -amount,
    })),
    ...expenses.map(({ id, name, createdAt, amount }) => ({
      id, kind: 'Расход', detail: name, createdAt, amount: -amount,
    })),
  ].sort((first, second) => second.createdAt.localeCompare(first.createdAt))

  async function printReport() {
    const logo = dialog.current.querySelector('img')
    await Promise.allSettled([document.fonts.ready, logo?.decode()])
    window.print()
  }

  return (
    <dialog ref={dialog} className="crm-finance-report" aria-labelledby="crm-finance-report-title"
      onCancel={(event) => { event.preventDefault(); onClose() }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="crm-finance-report-tools">
        <button type="button" className="btn solid" onClick={printReport}><Icon name="download" size={17} />Печать / PDF</button>
        <button type="button" className="btn ghost" onClick={onCsv}>Выгрузить CSV</button>
        <button type="button" className="btn ghost crm-icon-control" aria-label="Закрыть отчёт" onClick={onClose}><Icon name="close" size={18} /></button>
      </div>
      <article className="crm-finance-report-paper">
        <header>
          <img src="/brand/solve-logo.svg" alt="SOLVE" width="374" height="100" />
          <div><h2 id="crm-finance-report-title">Финансовый отчёт</h2><p>{periodLabel(range)}</p></div>
        </header>
        <dl className="crm-finance-report-summary">
          {summary.map(([label, amount]) => (
            <div key={label}><dt>{label}</dt><dd>{money(amount)}</dd></div>
          ))}
        </dl>
        <h3>Операции за период</h3>
        <div className="crm-finance-report-operations">
          <table>
            <thead><tr><th>Дата и время</th><th>Операция</th><th>Назначение</th><th>Оплата</th><th>Сумма</th></tr></thead>
            <tbody>
              {entries.map(({ id, kind, createdAt, detail, method, amount }) => (
                <tr key={id}><td>{operationTime.format(new Date(createdAt)).replace(', ', ' · ')}</td>
                  <td>{kind}</td><td>{detail}</td><td>{method}</td><td>{money(amount)}</td></tr>
              ))}
              {!entries.length && <tr><td colSpan={5}>За выбранный период операций нет.</td></tr>}
            </tbody>
          </table>
        </div>
      </article>
    </dialog>
  )
}
