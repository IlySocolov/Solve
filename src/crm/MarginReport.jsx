import Icon from '../components/Icon.jsx'
import { money } from './data.js'
import { serviceOrderMargins } from './orderProfit.js'
import './margin-report.css'

const groups = [
  ['work', 'Работы'],
  ['parts', 'Запчасти и материалы'],
  ['total', 'Итого'],
]

function cents(value) {
  return Math.round(value * 100)
}

function showMoney(value) {
  return money(value / 100)
}

function summarize(orders) {
  const totals = Object.fromEntries(groups.map(([group]) => [group, { revenue: 0, cost: 0, complete: true }]))
  const report = { totals, paid: 0, debt: 0, incomplete: 0, pieceworkCost: 0, contractorCost: 0 }
  for (const order of orders) {
    const margin = serviceOrderMargins(order)
    for (const [key] of groups) {
      const current = margin[key]
      totals[key].revenue += cents(current.revenue)
      totals[key].cost += cents(current.cost)
      totals[key].complete &&= current.complete
    }
    report.paid += cents(margin.paid)
    report.debt += cents(margin.debt)
    report.pieceworkCost += cents(margin.pieceworkCost)
    report.contractorCost += cents(margin.contractorCost)
    if (!margin.total.complete) report.incomplete += 1
  }
  return report
}

export default function MarginReport({ orders }) {
  const { totals, paid, debt, incomplete, pieceworkCost, contractorCost } = summarize(orders)

  return (
    <details className="crm-panel crm-margin-report">
      <summary><span>Маржа по закрытым нарядам</span><Icon name="chevDown" size={18} /></summary>
      {orders.length ? (
        <div className="crm-margin-report-content">
          <div className="crm-margin-report-scroll" role="region" aria-label="Маржа по работам и запчастям" tabIndex={0}>
            <table className="crm-margin-report-table" role="table">
              <thead role="rowgroup"><tr role="row">
                <th scope="col" role="columnheader">Показатель</th>
                {groups.map(([key, label]) => <th key={key} scope="col" role="columnheader">{label}</th>)}
              </tr></thead>
              <tbody role="rowgroup">
                <tr role="row"><th scope="row" role="rowheader">Выручка</th>{groups.map(([key, label]) =>
                  <td key={key} role="cell" data-group={label}>{showMoney(totals[key].revenue)}</td>)}</tr>
                <tr role="row"><th scope="row" role="rowheader">Себестоимость</th>{groups.map(([key, label]) =>
                  <td key={key} role="cell" data-group={label}>{showMoney(totals[key].cost)}</td>)}</tr>
                <tr role="row"><th scope="row" role="rowheader">Маржа</th>{groups.map(([key, label]) => {
                  const { revenue, cost, complete } = totals[key]
                  return <td key={key} role="cell" data-group={label} className={complete && revenue < cost ? 'crm-margin-report-loss' : undefined}>
                    {complete ? showMoney(revenue - cost) : '—'}
                  </td>
                })}</tr>
              </tbody>
            </table>
          </div>
          {incomplete > 0 && <p className="crm-margin-report-note">Нарядов с неполной себестоимостью — {incomplete}. В таблице указана сумма известных затрат.</p>}
          <dl className="crm-margin-report-amounts">
            <div><dt>Оплачено</dt><dd>{showMoney(paid)}</dd></div>
            <div><dt>Долг клиентов</dt><dd>{showMoney(debt)}</dd></div>
          </dl>
          {(pieceworkCost > 0 || contractorCost > 0) && (
            <dl className="crm-margin-report-amounts crm-margin-report-work-costs" aria-label="Состав себестоимости работ">
              <div><dt>Сдельная оплата в себестоимости</dt><dd>{showMoney(pieceworkCost)}</dd></div>
              <div><dt>Услуги подрядчиков в себестоимости</dt><dd>{showMoney(contractorCost)}</dd></div>
            </dl>
          )}
        </div>
      ) : <p className="crm-empty">За выбранный период закрытых нарядов нет.</p>}
    </details>
  )
}
