import { useEffect, useMemo, useRef } from 'react'
import Icon from '../components/Icon.jsx'
import { washFinanceValueStyle } from './wash-finance-display.js'
import { getWashFinanceReportContent } from './wash-finance-report-content.js'
import './finance-report.css'
import './wash-finance-report.css'

function reportColumnClass({ numeric, keepTogether }) {
  if (numeric) return 'wash-finance-report-amount'
  if (keepTogether) return 'wash-finance-report-token'
}

function ReportTable({ section }) {
  const { title, columns, rows, empty, total } = section
  return (
    <section className="wash-finance-report-section" aria-label={title}>
      <h3>{title}</h3>
      <div className="wash-finance-report-table crm-finance-report-operations" tabIndex={0} role="region" aria-label={'Таблица · ' + title}>
        <table>
          <thead><tr>{columns.map((column) =>
            <th key={column.label} scope="col" className={reportColumnClass(column)}>{column.label}</th>)}</tr></thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map(({ text, detail }, index) => (
                  <td key={index} className={reportColumnClass(columns[index])}>
                    {text}{detail && <small>{detail}</small>}
                  </td>
                ))}
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={columns.length}>{empty}</td></tr>}
          </tbody>
          {total && (
            <tfoot><tr><th colSpan={columns.length - 1} scope="row">{total.label}</th>
              <td className="wash-finance-report-amount">{total.amount}</td></tr></tfoot>
          )}
        </table>
      </div>
    </section>
  )
}

export default function WashFinanceReport({ model, onClose, onDownloadPdf, onDownloadExcel, pdfExporting, exporting, exportError }) {
  const dialog = useRef(null)
  const content = useMemo(() => getWashFinanceReportContent(model), [model])
  const busy = pdfExporting || exporting

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  return (
    <dialog ref={dialog} className="crm-finance-report wash-finance-report" aria-labelledby="wash-finance-report-title"
      onCancel={(event) => { event.preventDefault(); onClose() }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="crm-finance-report-tools wash-finance-report-tools">
        <button type="button" className="btn solid" disabled={busy} aria-busy={pdfExporting || undefined} onClick={onDownloadPdf}>
          <Icon name="download" size={17} />{pdfExporting ? 'Готовим PDF…' : 'Скачать PDF'}
        </button>
        <button type="button" className="btn ghost" disabled={busy} aria-busy={exporting || undefined} onClick={onDownloadExcel}>
          <Icon name="download" size={17} />{exporting ? 'Готовим Excel…' : 'Скачать Excel'}
        </button>
        <button type="button" className="btn ghost crm-icon-control" aria-label="Закрыть отчёт" onClick={onClose}>
          <Icon name="close" size={18} />
        </button>
      </div>
      {exportError && <p className="wash-finance-report-error crm-form-error" role="alert">{exportError}</p>}
      <article className="crm-finance-report-paper wash-finance-report-paper">
        <header>
          <img src="/brand/solve-logo.svg" alt="SOLVE" width="374" height="100" />
          <div><h2 id="wash-finance-report-title">Финансовый отчёт</h2><p>{content.period}</p></div>
        </header>
        <dl className="crm-finance-report-summary" style={washFinanceValueStyle(...content.metrics.map(({ value }) => value))}>
          {content.metrics.map(({ label, value }) =>
            <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        {content.sections.map((section) => <ReportTable key={section.title} section={section} />)}
      </article>
    </dialog>
  )
}
