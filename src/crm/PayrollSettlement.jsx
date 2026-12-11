import { useRef, useState } from 'react'
import ConfirmActionProvider from '../components/ConfirmActionProvider.jsx'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import { useConfirmAction } from '../components/confirmAction.js'
import { money } from './data.js'
import './payroll-settlement.css'

function SettlementAction({ employee, balance, onSettle }) {
  const confirm = useConfirmAction()
  const attempt = useRef(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [savedBalance, setSavedBalance] = useState(null)
  const amount = money(balance.amountKopecks / 100)
  const pendingAutoPayout = balance.pendingAutoPayoutKopecks ?? 0
  const balanceKey = `${balance.accruedKopecks}/${balance.paidKopecks}/${balance.amountKopecks}`
  const justSaved = savedBalance === balanceKey
  if (savedBalance && !justSaved) setSavedBalance(null)

  async function settle() {
    setError('')
    if (!await confirm({
      title: 'Зафиксировать выплату?',
      message: `${employee.name} · ${amount}. Выплата будет записана в журнал Solve. Деньги переведите отдельно.`,
      confirmLabel: 'Зафиксировать выплату',
    })) return
    setBusy(true)
    if (attempt.current?.balanceKey !== balanceKey) {
      attempt.current = { balanceKey, requestId: crypto.randomUUID() }
    }
    try {
      await onSettle({ employeeId: employee.id, expectedKopecks: balance.amountKopecks, requestId: attempt.current.requestId })
      attempt.current = null
      setSavedBalance(balanceKey)
    } catch (reason) {
      setError(reason.message || 'Не удалось зафиксировать выплату.')
    } finally {
      setBusy(false)
    }
  }

  return <section className="crm-payroll-settlement" aria-label={`Остаток к выплате · ${employee.name}`} aria-busy={busy}>
    <dl>
      <div><dt>К выплате · за всё время</dt><dd>{justSaved ? money(0) : amount}</dd></div>
    </dl>
    {pendingAutoPayout > 0 && <dl>
      <div><dt>Автоматически при закрытии заказов</dt><dd>{money(pendingAutoPayout / 100)}</dd></div>
    </dl>}
    {balance.amountKopecks > 0 && !justSaved && <button type="button" className="btn solid" onClick={settle} disabled={busy}>
      {busy ? 'Фиксируем…' : 'Зафиксировать выплату'}
    </button>}
    <CrmErrorNotice message={error} onDismiss={() => setError('')} />
  </section>
}

export default function PayrollSettlement({ employee, balance, onSettle }) {
  if (!onSettle || !employee || employee.payrollRestricted || !Number.isSafeInteger(balance?.amountKopecks)) return null
  return <ConfirmActionProvider key={employee.id}>
    <SettlementAction employee={employee} balance={balance} onSettle={onSettle} />
  </ConfirmActionProvider>
}
