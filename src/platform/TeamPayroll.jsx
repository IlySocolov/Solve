import { useEffect, useId, useRef, useState } from 'react'
import { requestCrm } from '../crm/data.js'
import { moneyLabel, tenantRoles } from './adminApi.js'
import TenantSelect from './TenantSelect.jsx'
import './team-payroll.css'

const payrollFields = [
  ['accruedKopecks', 'Начислено'],
  ['paidKopecks', 'Выплачено'],
  ['amountKopecks', 'К выплате'],
]

function PayrollAmounts({ amounts }) {
  return <dl className="tc-team-payroll-amounts">
    {payrollFields.filter(([key]) => key !== 'amountKopecks' || !amounts.manualWashPayrollDisabled).map(([key, label]) => <div key={key}>
      <dt>{label}</dt><dd>{moneyLabel(amounts[key])}</dd>
    </div>)}
  </dl>
}

function inputPayoutAmount(kopecks) {
  const fraction = kopecks % 100
  const rubles = (kopecks - fraction) / 100
  return `${rubles},${String(fraction).padStart(2, '0')}`
}

function readPayoutAmount(value) {
  const normalized = value.trim().replace(/[\u00a0\u202f]/g, ' ')
  if (!/^(?:(?:\d{1,3}(?: \d{3})+|\d+)(?:[,.]\d{0,2})?|[,.]\d{1,2})$/.test(normalized)) return null
  const [whole, fraction = ''] = normalized.replaceAll(' ', '').split(/[,.]/)
  const kopecks = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return Number.isSafeInteger(kopecks) ? kopecks : null
}

function PayoutDialog({ manager, branch, expectedKopecks, busy, unavailable, error, onSubmit, onClose }) {
  const dialog = useRef(null)
  const input = useRef(null)
  const titleId = useId()
  const amountErrorId = useId()
  const [value, setValue] = useState(() => inputPayoutAmount(expectedKopecks))
  const amountKopecks = readPayoutAmount(value)
  const invalid = amountKopecks === null || amountKopecks <= 0 || amountKopecks > expectedKopecks

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    input.current?.select()
    return () => element.close()
  }, [])

  function submit(event) {
    event.preventDefault()
    if (!invalid && !busy && !unavailable) onSubmit(amountKopecks)
  }

  return <dialog ref={dialog} className="tc-team-payroll-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
    <form onSubmit={submit} className="tc-team-payroll-form">
      <header>
        <h3 id={titleId}>Зафиксировать выплату?</h3>
        <p>{manager.name} · {branch.branchName}</p>
      </header>
      <p>Укажите сумму, которую уже выдали сотруднику.</p>
      <dl className="tc-team-payroll-dialog-balances" aria-live="polite">
        <div><dt>Текущий остаток</dt><dd>{moneyLabel(expectedKopecks)}</dd></div>
        <div><dt>Останется к выплате</dt><dd>{invalid ? '—' : moneyLabel(expectedKopecks - amountKopecks)}</dd></div>
      </dl>
      <label>Фактически выдано, ₽
        <input ref={input} type="text" inputMode="decimal" autoComplete="off" maxLength={24} required value={value}
          aria-invalid={invalid} aria-describedby={invalid ? amountErrorId : undefined} disabled={busy}
          onChange={(event) => setValue(event.target.value)} />
      </label>
      {invalid && <p className="tc-error" id={amountErrorId}>{expectedKopecks > 0
        ? `Введите сумму от 0,01 ₽ до ${moneyLabel(expectedKopecks)}.` : 'По этому филиалу всё выплачено.'}</p>}
      {error && <p className="tc-error" role="alert">{error}</p>}
      <footer>
        <button className="tc-button" type="button" onClick={onClose} disabled={busy}>Отмена</button>
        <button className="tc-button primary" type="submit" disabled={invalid || busy || unavailable}>
          {busy ? 'Фиксируем…' : 'Зафиксировать выплату'}
        </button>
      </footer>
    </form>
  </dialog>
}

function RecordPayout({ manager, branch, readRevision, unavailable, onRecord }) {
  const attempt = useRef(null)
  const active = useRef(false)
  const [showForm, setShowForm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [blocked, setBlocked] = useState(null)
  const expectedKopecks = branch.amountKopecks

  async function record(amountKopecks) {
    if (unavailable || active.current || blocked === readRevision || amountKopecks <= 0 || amountKopecks > expectedKopecks) return
    active.current = true
    setError('')
    setBusy(true)
    try {
      if (attempt.current?.expectedKopecks !== expectedKopecks || attempt.current?.amountKopecks !== amountKopecks) {
        attempt.current = { expectedKopecks, amountKopecks, requestId: crypto.randomUUID() }
      }
      await onRecord(manager, branch, attempt.current)
      attempt.current = null
      setBlocked(readRevision)
      setShowForm(false)
    } catch (reason) {
      if (reason.status === 409) {
        attempt.current = null
        setBlocked(readRevision)
      }
      setError(reason.message || 'Не удалось зафиксировать выплату.')
    } finally {
      active.current = false
      setBusy(false)
    }
  }

  return <div className="tc-team-payroll-action">
    {expectedKopecks > 0 && <button className="tc-button primary" type="button" disabled={busy || unavailable || blocked === readRevision}
      aria-label={`Зафиксировать выплату · ${manager.name} · ${branch.branchName}`}
      onClick={() => { setError(''); setShowForm(true) }}>Зафиксировать выплату</button>}
    {showForm && <PayoutDialog manager={manager} branch={branch} expectedKopecks={expectedKopecks} busy={busy}
      unavailable={unavailable || blocked === readRevision} error={error} onSubmit={record} onClose={() => setShowForm(false)} />}
  </div>
}

function ManagerPayroll({ manager, canRecord, canLink, onLink, onOpenHistory, onManageMember, readRevision, unavailable, onRecord }) {
  const linkedBranches = manager.branches.filter(({ employeeId }) => employeeId)
  const payableBranches = linkedBranches.filter(branch => !branch.manualWashPayrollDisabled)
  const amountKopecks = payableBranches.reduce((sum, branch) => sum + branch.amountKopecks, 0)
  return <li className="tc-team-payroll-manager">
    <header>
      <div className="tc-team-payroll-identity">
        <h3>{manager.name}</h3>
        {manager.role && <small className="tc-muted">{manager.role === 'executor' ? 'Исполнитель' : tenantRoles[manager.role]}</small>}
        {(manager.email || manager.phone) && <small className="tc-muted">{[manager.email, manager.phone].filter(Boolean).join(' · ')}</small>}
        {onManageMember && manager.memberId && linkedBranches.length > 0 && <button className="tc-button" type="button"
          aria-label={`График и мотивация · ${manager.name}`} onClick={() => onManageMember(manager)}>График и мотивация</button>}
        {onOpenHistory && linkedBranches.length > 0 && <button className="tc-button tc-team-payroll-history" type="button"
          aria-label={`Начисления и выплаты · ${manager.name}`} onClick={() => onOpenHistory(manager.employeeKey ?? `member:${manager.memberId}`)}>
          Начисления и выплаты
        </button>}
      </div>
      {manager.branches.length > 1 && payableBranches.length > 0 && <dl className="tc-team-payroll-total">
        <dt>Всего к выплате</dt><dd>{moneyLabel(amountKopecks)}</dd>
      </dl>}
    </header>
    {manager.branches.length === 0 && <p className="tc-muted">Управляющему пока не назначены филиалы.</p>}
    {manager.branches.length > 0 && <ul className="tc-team-payroll-branches">
      {manager.branches.map((branch) => <li key={`${branch.branchId}:${branch.employeeId ?? ''}`} className="tc-team-payroll-branch">
        <strong>{branch.branchName}</strong>
        {branch.employeeId ? <>
          <PayrollAmounts amounts={branch} />
          {canRecord && !branch.manualWashPayrollDisabled &&
            <RecordPayout manager={manager} branch={branch} readRevision={readRevision} unavailable={unavailable} onRecord={onRecord} />}
        </> : <div className="tc-team-payroll-unlinked">
          <p className="tc-muted">Карточка сотрудника не привязана.</p>
          {canLink && <button type="button" className="tc-button" onClick={() => onLink(manager.memberId)}>Связать карточку</button>}
        </div>}
      </li>)}
    </ul>}
  </li>
}

export default function TeamPayroll({ base, teamRevision, memberRevision, editableMembers, onLink, onOpenHistory,
  branches = [], managesTeam = false, onManageMember, payoutRevision }) {
  const endpoint = '/api' + base + '/staff-payroll'
  const [branchFilter, setBranchFilter] = useState('')
  const selectedBranch = branches.some(({ id, status }) => id === branchFilter && status === 'active') ? branchFilter : ''
  const reportEndpoint = selectedBranch ? endpoint + '?' + new URLSearchParams({ branch: selectedBranch }) : endpoint
  const title = managesTeam ? 'Зарплата команды' : 'Зарплата управляющих'
  const [report, setReport] = useState(null)
  const [readRevision, setReadRevision] = useState(0)
  const [reloadRevision, setReloadRevision] = useState(0)
  const [loadError, setLoadError] = useState('')
  const [result, setResult] = useState('')
  const refresh = () => setReloadRevision((value) => value + 1)

  useEffect(() => {
    const controller = new AbortController()
    requestCrm(reportEndpoint, { signal: controller.signal, cache: 'no-store' }).then((data) => {
      if (controller.signal.aborted) return
      if (!Array.isArray(data.managers)) throw new Error('Не удалось загрузить зарплаты.')
      setReport(data)
      setReadRevision((value) => value + 1)
      setLoadError('')
    }).catch((reason) => {
      if (!controller.signal.aborted) setLoadError(reason.message || 'Не удалось загрузить зарплаты.')
    })
    return () => controller.abort()
  }, [reportEndpoint, teamRevision, memberRevision, reloadRevision, payoutRevision])

  useEffect(() => {
    function refreshVisible() {
      if (document.visibilityState === 'visible') setReloadRevision((value) => value + 1)
    }
    const timer = window.setInterval(refreshVisible, 60_000)
    window.addEventListener('focus', refreshVisible)
    document.addEventListener('visibilitychange', refreshVisible)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshVisible)
      document.removeEventListener('visibilitychange', refreshVisible)
    }
  }, [])

  async function recordPayout(manager, row, attempt) {
    const { branchId, employeeId } = row
    const { expectedKopecks, amountKopecks, requestId } = attempt
    setResult('')
    try {
      await requestCrm(endpoint, { method: 'POST', body: {
        ...(managesTeam ? { employeeKey: manager.employeeKey } : { memberId: manager.memberId }),
        branchId, employeeId, expectedKopecks, amountKopecks, requestId,
      } })
      const key = manager.employeeKey ?? manager.memberId
      setReport((current) => current && ({ ...current, managers: current.managers.map((item) => (item.employeeKey ?? item.memberId) !== key ? item : {
        ...item, branches: item.branches.map((branch) => branch.branchId === branchId && branch.employeeId === employeeId &&
          branch.amountKopecks === expectedKopecks && branch.paidKopecks === row.paidKopecks
          ? { ...branch, paidKopecks: branch.paidKopecks + amountKopecks, amountKopecks: branch.amountKopecks - amountKopecks } : branch),
      }) }))
      setResult(`Выплата зафиксирована · ${manager.name} · ${row.branchName} · ${moneyLabel(amountKopecks)}.`)
    } finally {
      refresh()
    }
  }

  return <section className="tc-panel tc-team-payroll" aria-label={title}>
    <h2>{title}</h2>
    {managesTeam && branches.length > 1 && <div className="tc-team-payroll-filter">
      <TenantSelect label="Филиал" name="teamPayrollBranch" value={selectedBranch} onChange={(value) => {
        setReport(null)
        setLoadError('')
        setBranchFilter(value)
      }}>
        <option value="">Все филиалы</option>
        {branches.filter(({ status }) => status === 'active').map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </TenantSelect>
    </div>}
    {result && <p className="tc-team-payroll-result" role="status">{result}</p>}
    {loadError && <div className="tc-team-payroll-load-error">
      <p className="tc-error" role="alert">{loadError}</p>
      <button className="tc-button" type="button" onClick={refresh}>Повторить загрузку зарплат</button>
    </div>}
    {!report && !loadError && <p className="tc-muted" role="status">Загружаем зарплаты…</p>}
    {report?.managers.length === 0 && <p className="tc-muted">{managesTeam ? 'В доступных филиалах пока нет сотрудников.' : 'Действующих управляющих пока нет.'}</p>}
    {report?.managers.length > 0 &&
      <ul className="tc-team-payroll-managers">
        {report.managers.map((manager) => <ManagerPayroll key={manager.employeeKey ?? manager.memberId} manager={manager}
          canRecord={report.canRecord} canLink={Boolean(editableMembers?.has(manager.memberId))}
          onLink={onLink} onOpenHistory={onOpenHistory} onManageMember={onManageMember} readRevision={readRevision}
          unavailable={Boolean(loadError)} onRecord={recordPayout} />)}
      </ul>}
  </section>
}
