import { useEffect, useRef, useState } from 'react'
import CrmLoading from '../components/CrmLoading.jsx'
import Icon from '../components/Icon.jsx'
import ValidationHint from '../components/ValidationHint.jsx'
import { validationMessage } from '../components/validationMessage.js'
import { countLabel, initials, statusTones } from './adminApi.js'

export function Brand() {
  return <div className="pa-brand">
    <img className="pa-brand-logo" src="/brand/solve-logo-dark.svg" alt="SOLVE" width="374" height="100" />
    <small>Управление SaaS</small>
  </div>
}

export function Button({ children, icon, variant = '', className = '', type = 'button', ...props }) {
  return <button className={`pa-button ${variant} ${className}`} type={type} {...props}>
    {icon && <Icon name={icon} size={16} />}{children}
  </button>
}

export function IconButton({ icon, label, className = '', ...props }) {
  return <button type="button" className={`pa-icon-button ${className}`} aria-label={label} title={label} {...props}>
    <Icon name={icon} size={17} />
  </button>
}

export function Square({ icon, tone = '' }) {
  return <span className={`pa-square ${tone}`}><Icon name={icon} size={17} /></span>
}

export function Avatar({ name, tone = '' }) {
  return <span className={`pa-avatar ${tone}`} aria-hidden="true">{initials(name)}</span>
}

export function Status({ value, labels = {} }) {
  return <span className={`pa-badge ${statusTones[value] || ''}`}>{labels[value] || value || 'Не указан'}</span>
}

export function PageHeading({ title, description, children }) {
  return <header className="pa-page-heading">
    <div><h1>{title}</h1>{description && <p>{description}</p>}</div>
    {children && <div className="pa-page-actions">{children}</div>}
  </header>
}

export function Panel({ title, description, action, className = '', children }) {
  return <section className={`pa-card ${className}`}>
    {title && <header className="pa-card-heading"><div><h2>{title}</h2>{description && <p>{description}</p>}</div>{action}</header>}
    {children}
  </section>
}

export function Empty({ title = 'Нет данных', text, icon = 'info', action }) {
  return <div className="pa-empty"><Square icon={icon} /><strong>{title}</strong>{text && <p>{text}</p>}{action}</div>
}

export function LoadState({ error, onRetry }) {
  return <Panel>{error ? (
    <Empty title="Данные недоступны" text={error.message} action={<Button onClick={onRetry}>Повторить</Button>} />
  ) : <CrmLoading label="Загрузка данных" />}</Panel>
}

export function Search({ value, onChange, placeholder = 'Поиск' }) {
  return <label className="pa-search"><Icon name="search" size={15} /><input type="search" className="pa-input" aria-label={placeholder} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} /></label>
}

export function Filter({ label, value, onChange, options }) {
  return <select aria-label={label} className="pa-input" value={value} onChange={(event) => onChange(event.target.value)}>
    <option value="">{label}</option>
    {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select>
}

const rowControls = 'a, button, input, select, textarea, label, details, [contenteditable], [tabindex], [role="button"], [role="link"]'

function activateTableRow(event) {
  if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const control = event.target.closest?.(rowControls)
  if (control && event.currentTarget.contains(control)) return
  const selection = window.getSelection()
  if (selection && !selection.isCollapsed &&
    (event.currentTarget.contains(selection.anchorNode) || event.currentTarget.contains(selection.focusNode))) return
  const action = event.currentTarget.querySelector('[data-pa-row-action]')
  if (!action) return
  action.focus({ preventScroll: true })
  action.click()
}

export function RowButton({ children = 'Открыть', ...props }) {
  return <Button variant="inline" data-pa-row-action {...props}>{children}</Button>
}

export function Table({ columns, rows, rowKey, empty = 'Записей пока нет', pageSize = 12 }) {
  const [page, setPage] = useState(1)
  if (!rows.length) return <Empty title={empty} />
  const pages = Math.max(1, Math.ceil(rows.length / pageSize))
  const current = Math.min(page, pages)
  const start = (current - 1) * pageSize
  const displayColumns = columns.map((column) => ({
    ...column,
    cellClassName: [column.last && 'pa-cell-last', column.numeric && 'pa-cell-numeric'].filter(Boolean).join(' ') || undefined,
  }))
  return <>
    <div className="pa-table-scroll" role="region" tabIndex={0} aria-label="Таблица">
      <table className="pa-table" role="table">
        <thead role="rowgroup"><tr role="row">{displayColumns.map(({ label, key, cellClassName }) => <th className={cellClassName} key={key} role="columnheader" scope="col">{label}</th>)}</tr></thead>
        <tbody role="rowgroup">{rows.slice(start, start + pageSize).map((row) => <tr key={rowKey(row)} role="row" onClick={activateTableRow}>
          {displayColumns.map(({ key, label, render, cellClassName }) => <td className={cellClassName} key={key} role="cell">
            <span className="pa-cell-label" aria-hidden="true">{label}</span>
            <div className="pa-cell-value">{render ? render(row) : row[key] ?? '—'}</div>
          </td>)}
        </tr>)}</tbody>
      </table>
    </div>
    {pages > 1 && <div className="pa-table-pager"><span>{countLabel(start + 1)}–{countLabel(Math.min(start + pageSize, rows.length))} из {countLabel(rows.length)}</span>
      <div className="pa-inline"><IconButton icon="chevLeft" label="Предыдущая страница" disabled={current === 1} onClick={() => setPage(current - 1)} />
        <IconButton icon="chevRight" label="Следующая страница" disabled={current === pages} onClick={() => setPage(current + 1)} /></div></div>}
  </>
}

export function CellTitle({ title, detail }) {
  return <><strong>{title || '—'}</strong>{detail && <small>{detail}</small>}</>
}

export function CompanyCell({ company, tone }) {
  return <div className="pa-company"><Avatar name={company.name} tone={tone} /><div><strong>{company.name}</strong><small>{company.legalName || company.slug}</small></div></div>
}

export function Dialog({ title, description, onClose, children }) {
  const dialogRef = useRef(null)
  useEffect(() => {
    const dialog = dialogRef.current
    const opener = document.activeElement
    dialog.showModal()
    return () => {
      dialog.close()
      if (opener !== document.body && opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])
  return <dialog className="pa-dialog" ref={dialogRef} aria-labelledby="pa-dialog-title" onCancel={(event) => { event.preventDefault(); onClose() }}>
    <header className="pa-dialog-heading"><div><h2 id="pa-dialog-title">{title}</h2>{description && <p>{description}</p>}</div>
      <IconButton icon="close" label="Закрыть" onClick={onClose} /></header>
    <div className="pa-dialog-body">{children}</div>
  </dialog>
}

export function Details({ data }) {
  return <dl className="pa-detail">{data.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || '—'}</dd></div>)}</dl>
}

export function Field({ label, hint, full = false, children, ...props }) {
  return <label className={`pa-field ${full ? 'full' : ''}`}>
    <span>{label}</span>
    {children || <input className="pa-input" {...props} />}
    {hint && <small>{hint}</small>}
  </label>
}

export function SelectField({ label, name, options, defaultValue, required, placeholder, full }) {
  return <Field label={label} full={full}><select className="pa-input" name={name} defaultValue={defaultValue ?? ''} required={required}>
    {placeholder && <option value="">{placeholder}</option>}
    {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select></Field>
}

export function TextField({ label, name, defaultValue, required = false, hint, maxLength }) {
  return <Field label={label} full hint={hint}><textarea className="pa-input" name={name} defaultValue={defaultValue} required={required} maxLength={maxLength} /></Field>
}

export function Form({ submit, submitLabel = 'Сохранить', cancel, extra, showValidationErrors = false, children }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const invalidField = useRef(null)
  function clearValidationError(event) {
    if (event.target !== invalidField.current || !event.target.validity.valid) return
    invalidField.current = null
    setError('')
  }
  async function submitForm(event) {
    event.preventDefault()
    if (pending.current) return
    if (showValidationErrors) {
      const field = Array.from(event.currentTarget.elements).find((element) => element.willValidate && !element.validity.valid)
      if (field) {
        invalidField.current = field
        const label = field.labels?.[0]?.querySelector('span')?.textContent?.trim()
        const message = validationMessage(field)
        setError(label ? `${label} — ${message}` : message)
        field.scrollIntoView({ block: 'center', inline: 'nearest' })
        field.focus({ preventScroll: true })
        field.reportValidity()
        return
      }
      invalidField.current = null
    }
    pending.current = true
    setError('')
    setBusy(true)
    try {
      await submit(event)
    } catch (reason) {
      setError(reason.message || 'Не удалось сохранить.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return <form onSubmit={submitForm} noValidate={showValidationErrors} onChange={showValidationErrors ? clearValidationError : undefined}>
    <div className="pa-fields">{children}</div>
    <footer className="pa-form-actions">
      {error && <p role="alert" className="pa-error">{error}</p>}
      {extra}
      {cancel && <Button disabled={busy} onClick={cancel}>Отмена</Button>}
      <Button variant="primary" disabled={busy} type="submit">{busy ? 'Выполняется…' : submitLabel}</Button>
    </footer>
    <ValidationHint scope="form" />
  </form>
}

export function Tabs({ tabs, current, onChange }) {
  return <div className="pa-tabs" role="group" aria-label="Разделы">
    {tabs.map(([value, label]) => <button type="button" className="pa-tab" key={value} aria-pressed={current === value} onClick={() => onChange(value)}>{label}</button>)}
  </div>
}

export function Info({ children }) {
  return <p className="pa-info"><Icon name="info" size={15} />{children}</p>
}
