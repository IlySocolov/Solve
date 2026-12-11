import { useEffect, useId, useRef, useState } from 'react'
import CrmLoading from '../components/CrmLoading.jsx'
import Icon from '../components/Icon.jsx'
import { requestCrm, SERVICE_METHOD } from '../crm/data.js'
import { dateLabel, moneyLabel } from './adminApi.js'
import './owner-finance-record-dialog.css'

const titles = { income: 'Оплата', refunds: 'Возврат', expenses: 'Расход', order: 'Заказ', payout: 'Выплата сотруднику',
  accrual: 'Начисление сотруднику' }
const lineKinds = { service: 'Услуга или работа', part: 'Запчасть', consumable: 'Расходный материал', product: 'Товар' }
const payoutKinds = { piecework: 'Сдельная выплата', salary: 'Оклад', advance: 'Аванс', other: 'Другое' }
const expenseSources = { manual: 'Внесён вручную', inventory_receipt: 'Закупка', inventory_supplier_return: 'Возврат поставщику' }
const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 })
const fromMap = (map, key) => Object.hasOwn(map, key) ? map[key] : undefined
const formatMoney = (value) => Number.isFinite(value) ? moneyLabel(value) : undefined
const orderTitle = (value) => value != null && value !== '' ? `Заказ № ${value}` : 'Заказ'

function timestamp(value, withTime = false) {
  return value && Number.isFinite(Date.parse(value))
    ? <time dateTime={value}>{dateLabel(value, withTime)}</time>
    : undefined
}

function quantityLabel(quantity, unit) {
  return Number.isFinite(quantity) ? [number.format(quantity), unit].filter(Boolean).join(' ') : undefined
}

function Facts({ fields, className = '' }) {
  const known = fields.filter(([, value]) => value != null && value !== '')
  if (!known.length) return null
  return <dl className={`tc-finance-record-facts ${className}`}>
    {known.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
  </dl>
}

function OperationSummary({ kind, entry }) {
  return <Facts className="tc-finance-record-selected" fields={[
    [kind === 'refunds' ? 'Сумма возврата' : 'Сумма оплаты', formatMoney(entry.amountKopecks)],
    [kind === 'refunds' ? 'Дата возврата' : 'Дата оплаты', timestamp(entry.occurredAt, true)],
    ['Способ оплаты', fromMap(SERVICE_METHOD, entry.method)],
    ...(kind === 'refunds' ? [['Причина возврата', entry.reason]] : []),
  ]} />
}

function OrderLines({ lines }) {
  return <section className="tc-finance-record-group">
    <h3>Позиции заказа</h3>
    {lines.length ? <ul>
      {lines.map(({ id, name, kind, quantity, unit, unitPriceKopecks }, index) => <li key={id ?? index}>
        <div><strong>{name || 'Позиция заказа'}</strong>
          {fromMap(lineKinds, kind) && <small>{lineKinds[kind]}</small>}
        </div>
        <Facts fields={[['Количество', quantityLabel(quantity, unit)], ['Цена за единицу', formatMoney(unitPriceKopecks)]]} />
      </li>)}
    </ul> : <p className="tc-muted">Сохранённых позиций нет.</p>}
  </section>
}

function OrderDetails({ order, kind, orderNumber }) {
  return <>
    {(kind !== 'order' || orderNumber == null) && <h3>{orderTitle(order.number ?? orderNumber)}</h3>}
    <OrderLines lines={order.lines ?? []} />
  </>
}

function ExpenseSummary({ expense, branchName }) {
  const supplierReturn = expense.source === 'inventory_supplier_return'
  return <Facts className="tc-finance-record-selected" fields={[
    [supplierReturn ? 'Уменьшение расходов' : 'Сумма расхода', formatMoney(expense.amountKopecks)],
    [supplierReturn ? 'Дата возврата' : 'Дата расхода', timestamp(expense.occurredAt, true)],
    ['Назначение', expense.name], ['Филиал', branchName],
    ['Источник', fromMap(expenseSources, expense.source)],
  ]} />
}

function ExpenseDetails({ data: { expense, branch }, entry, branchName }) {
  const purchase = expense.purchase ?? expense.originalPurchase
  return <>
    <ExpenseSummary expense={{ ...expense, name: expense.name || entry.name,
      occurredAt: expense.occurredAt || entry.occurredAt }} branchName={branch.name || branchName} />
    {purchase && <section className="tc-finance-record-group">
      <h3>{expense.originalPurchase ? 'Исходный приход' : 'Закупка'}</h3>
      <Facts fields={[
        ['Товар', purchase.productName], ['Склад', purchase.warehouseName],
        ['Количество', quantityLabel(purchase.quantity, purchase.unit)], ['Цена за единицу', formatMoney(purchase.unitPriceKopecks)],
        ['Поставщик', purchase.supplier], ['Комментарий', purchase.note],
      ]} />
    </section>}
  </>
}

function PayoutDetails({ entry, branchName, onOpenAccruals }) {
  return <>
    <Facts className="tc-finance-record-selected" fields={[
      ['Сумма выплаты', formatMoney(entry.amountKopecks)], ['Дата выплаты', timestamp(entry.paidOn)],
      ['Получатель', entry.employeeName], ['Должность', entry.position], ['Филиал', branchName],
      ['Вид выплаты', fromMap(payoutKinds, entry.kind)], ['Кто записал', entry.recordedBy], ['Комментарий', entry.note],
    ]} />
    {onOpenAccruals && entry.employeeKey && <footer>
      <button className="tc-button" type="button" onClick={() => onOpenAccruals(entry)}>Начисления сотрудника</button>
    </footer>}
  </>
}

function AccrualDetails({ entry, employeeName, onOpenOrder }) {
  const rate = Number.isFinite(entry.rateValue) && (entry.rateType === 'percent'
    ? `${number.format(entry.rateValue)}%`
    : entry.rateType === 'fixed' ? formatMoney(Math.round(entry.rateValue * 100)) : undefined)
  const lines = entry.workLines?.length ? entry.workLines : (entry.workNames ?? []).map((name) => ({ name }))
  return <>
    <Facts className="tc-finance-record-selected" fields={[
      ['Начислено', formatMoney(entry.amountKopecks)], ['Ставка', rate || undefined],
      ['База расчёта', formatMoney(entry.baseKopecks)], ['Количество', quantityLabel(entry.quantity)],
    ]} />
    <Facts fields={[
      ['Сотрудник', employeeName], ['Основание', entry.reason], ['Дата начисления', timestamp(entry.occurredAt, true)],
      ['Комментарий', entry.note],
    ]} />
    {lines.length > 0 && <section className="tc-finance-record-group">
      <h3>Услуги и работы</h3>
      <ul>{lines.map((line, index) => <li key={`${line.id ?? line.name}:${index}`}>
        <strong>{line.name}</strong>
        <Facts fields={[[ 'Сумма позиции', formatMoney(line.amountKopecks) ]]} />
      </li>)}</ul>
    </section>}
    {entry.orderId && onOpenOrder && <footer>
      <button className="tc-button" type="button" onClick={() => onOpenOrder(entry)}>
        {entry.orderNumber == null ? 'Открыть заказ' : `Открыть заказ № ${entry.orderNumber}`}
      </button>
    </footer>}
  </>
}

function RemoteDetails({ endpoint, resource, id, branchId, kind, entry, branchName, fallback }) {
  const [revision, setRevision] = useState(0)
  const [snapshot, setSnapshot] = useState(null)
  const current = snapshot?.revision === revision ? snapshot : null
  useEffect(() => {
    const request = new AbortController()
    requestCrm(endpoint, { signal: request.signal, cache: 'no-store' }).then((data) => {
      if (request.signal.aborted) return
      if (data?.branch?.id !== branchId || data?.[resource]?.id !== id) {
        throw new Error('Сервер не вернул детали выбранной записи.')
      }
      setSnapshot({ revision, data })
    }).catch((error) => {
      if (!request.signal.aborted) setSnapshot({ revision, error: error.message || 'Не удалось загрузить детали записи.' })
    })
    return () => request.abort()
  }, [branchId, endpoint, id, resource, revision])

  if (!current) return <>{fallback}<CrmLoading label="Загружаем детали записи…" showLabel /></>
  if (current.error) return <>{fallback}<div className="tc-finance-record-error">
    <p className="tc-error" role="alert">{current.error}</p>
    <button className="tc-button" type="button" onClick={() => setRevision((value) => value + 1)}>Повторить загрузку</button>
  </div></>
  return resource === 'expense' ? <ExpenseDetails data={current.data} entry={entry} branchName={branchName} />
    : <OrderDetails order={current.data.order} kind={kind} orderNumber={entry.orderNumber} />
}

export default function OwnerFinanceRecordDialog({ base, record, onClose, onOpenAccruals, onOpenOrder }) {
  const dialog = useRef(null)
  const closeButton = useRef(null)
  const titleId = useId()
  const open = Boolean(record)

  useEffect(() => {
    if (!open) return undefined
    const element = dialog.current
    const trigger = document.activeElement
    element.showModal()
    closeButton.current?.focus({ preventScroll: true })
    return () => {
      if (element.open) element.close()
      if ((document.activeElement === document.body || element.contains(document.activeElement)) &&
          trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus({ preventScroll: true })
      }
    }
  }, [open])

  if (!record) return null
  const { kind, entry, branchName, employeeName } = record
  const resource = kind === 'expenses' ? 'expense' : 'order'
  const id = resource === 'expense' ? entry.expenseId ?? (/^[\w-]{1,100}$/.test(entry.id ?? '') ? entry.id : undefined) : entry.orderId
  const { branchId } = entry
  const endpoint = kind !== 'payout' && kind !== 'accrual' && branchId && id
    ? `/api${base}/finance/${resource}-detail?${new URLSearchParams({ branch: branchId, [resource]: id })}`
    : ''
  const fallback = resource === 'expense' ? <ExpenseSummary expense={entry} branchName={branchName} />
    : kind !== 'order' ? <h3>{orderTitle(entry.orderNumber)}</h3> : null

  function close() {
    dialog.current?.close()
    onClose()
  }

  return <dialog ref={dialog} className="tc-finance-record-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); close() }}>
    <header>
      <h2 id={titleId}>{kind === 'order' ? orderTitle(entry.orderNumber) : titles[kind]}</h2>
      <button ref={closeButton} type="button" className="tc-button" aria-label="Закрыть" onClick={close}>
        <Icon name="close" size={18} />
      </button>
    </header>
    <div className="tc-finance-record-content">
      {(kind === 'income' || kind === 'refunds') && <OperationSummary kind={kind} entry={entry} />}
      {kind === 'payout' ? <PayoutDetails entry={entry} branchName={branchName} onOpenAccruals={onOpenAccruals} />
        : kind === 'accrual' ? <AccrualDetails entry={entry} employeeName={employeeName} onOpenOrder={onOpenOrder && ((accrual) => {
          closeButton.current?.focus({ preventScroll: true })
          onOpenOrder(accrual)
        })} />
          : endpoint ? <RemoteDetails key={endpoint} endpoint={endpoint} resource={resource} id={id} branchId={branchId}
            kind={kind} entry={entry} branchName={branchName} fallback={fallback} />
            : <>{fallback}<p className="tc-muted">Детали этой записи недоступны.</p></>}
    </div>
  </dialog>
}
