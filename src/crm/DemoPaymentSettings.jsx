import { useEffect, useRef, useState } from 'react'
import CrmSelect from '../components/CrmSelect.jsx'
import Icon from '../components/Icon.jsx'
import { api, money } from './data.js'
import { demoBankLabels, demoCalculationLabels, demoConnectionLabels, demoOperationLabels, demoPaymentLabels, demoProviderLabels, demoReceiptLabels } from './demo-payment-labels.js'
import './demo-payments.css'

const providerAdapters = {
  kkt: { atol: 'АТОЛ ДККТ 10 / WebRequests, ФФД 1.2' },
  sbp: { sber: 'Сбер QR API', alfa: 'Альфа СБП' },
  card: { upos: 'Сбер UPOS' },
}
const defaultAdapters = { kkt: 'atol', sbp: 'sber', card: 'upos' }
const taxes = {
  osn: 'ОСН',
  'usn-income': 'УСН «Доходы»',
  'usn-expenses': 'УСН «Доходы минус расходы»',
  eshn: 'ЕСХН',
  patent: 'Патент',
  'ausn-income': 'АУСН «Доходы»',
  'ausn-expenses': 'АУСН «Доходы минус расходы»',
}
const vatRates = { none: 'Без НДС', vat0: '0%', vat5: '5%', vat7: '7%', vat10: '10%', vat20: '20%', vat22: '22%' }
const sampleSeller = { name: 'Тестовый продавец SOLVE', inn: '7700000009', taxSystem: 'usn-income', vat: 'none' }
const moscowTime = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short' })

function paymentTime(value) {
  return value && Number.isFinite(Date.parse(value)) ? moscowTime.format(new Date(value)) : '—'
}

function settingsDraft(snapshot) {
  return {
    seller: { name: '', inn: '', taxSystem: 'usn-income', vat: 'none', ...snapshot.seller },
    providers: Object.fromEntries(Object.entries(defaultAdapters).map(([provider, adapter]) => [provider, {
      adapter: snapshot.providers?.[provider]?.adapter || adapter,
      enabled: Boolean(snapshot.providers?.[provider]?.enabled),
      secretMask: snapshot.providers?.[provider]?.secretMask || '',
    }])),
  }
}

function ConnectionStep({ providers, onProvider, onNext, busy }) {
  return <section className="crm-panel demo-payment-panel" aria-label="Способы оплаты">
    <h2>Способы оплаты</h2>
    <p>Выберите оборудование и банк для тестового подключения.</p>
    {Object.entries(providers).map(([id, provider]) => (
      <div key={id} className="demo-payment-provider-config">
        <label className="demo-payment-provider-label">
          <input type="checkbox" checked={provider.enabled} disabled={busy}
            onChange={(event) => onProvider(id, { enabled: event.target.checked })} />
          {demoProviderLabels[id]}
        </label>
        {provider.enabled && <div className="demo-payment-fields">
          <label className="demo-payment-field">Провайдер · {demoProviderLabels[id]}
            <CrmSelect value={provider.adapter} disabled={busy} onChange={(event) => onProvider(id, { adapter: event.target.value })}>
              {Object.entries(providerAdapters[id]).map(([value, name]) => <option key={value} value={value}>{name} · эмулятор</option>)}
            </CrmSelect>
          </label>
          <label className="demo-payment-field">Тестовый код · {demoProviderLabels[id]}
            <input type="password" autoComplete="new-password" maxLength={240} disabled={busy}
              placeholder={provider.secretMask || 'Необязательно'} value={provider.credential ?? ''}
              onChange={(event) => onProvider(id, { credential: event.target.value })} />
          </label>
        </div>}
      </div>
    ))}
    <div className="demo-payment-actions"><button type="button" className="btn solid" disabled={busy} onClick={onNext}>Далее к реквизитам</button></div>
  </section>
}

function SellerStep({ seller, onSeller, onBack, onSave, busy }) {
  return <form className="crm-panel demo-payment-panel" aria-label="Реквизиты продавца" onSubmit={(event) => {
    event.preventDefault()
    onSave()
  }}>
    <h2>Реквизиты продавца</h2>
    <div className="demo-payment-fields">
      <label className="demo-payment-field">Наименование
        <input required maxLength={160} value={seller.name} disabled={busy}
          onChange={(event) => onSeller({ name: event.target.value })} />
      </label>
      <label className="demo-payment-field">ИНН
        <input required inputMode="numeric" pattern="[0-9]{10}|[0-9]{12}" maxLength={12} value={seller.inn}
          disabled={busy} onChange={(event) => onSeller({ inn: event.target.value.replace(/\D/g, '') })} />
      </label>
      <label className="demo-payment-field">Система налогообложения
        <CrmSelect value={seller.taxSystem} disabled={busy} onChange={(event) => onSeller({ taxSystem: event.target.value })}>
          {Object.entries(taxes).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </CrmSelect>
      </label>
      <label className="demo-payment-field">Ставка НДС
        <CrmSelect value={seller.vat} disabled={busy} onChange={(event) => onSeller({ vat: event.target.value })}>
          {Object.entries(vatRates).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </CrmSelect>
      </label>
    </div>
    <div className="demo-payment-actions">
      <button type="button" className="btn ghost" onClick={onBack} disabled={busy}>К способам оплаты</button>
      <button type="button" className="btn ghost" onClick={() => onSeller(sampleSeller)} disabled={busy}>Подставить тестовые реквизиты</button>
      <button type="submit" className="btn solid" disabled={busy}>Сохранить настройки</button>
    </div>
  </form>
}

function ConnectionChecks({ providers = {}, busy, onCheck, onBack, onContinue }) {
  return <section className="crm-panel demo-payment-panel" aria-label="Проверка связи">
    <h2>Проверка связи</h2>
    {Object.entries(defaultAdapters).map(([id, adapter]) => {
      const provider = providers[id]
      return <div key={id} className="demo-payment-provider">
        <div className="demo-payment-provider-details">
          <strong>{demoProviderLabels[id]} · {providerAdapters[id][provider?.adapter || adapter]}</strong>
          <p>{demoConnectionLabels[provider?.status || 'disabled']}</p>
          {provider?.lastCheckedAt && <p>Последняя проверка · {paymentTime(provider.lastCheckedAt)}</p>}
          {provider?.checkError && <p role="status">{provider.checkError}</p>}
        </div>
        {provider?.enabled && <div className="demo-payment-actions">
          <button type="button" className="btn ghost" disabled={busy} aria-label={'Проверить связь · ' + demoProviderLabels[id]}
            onClick={() => onCheck({ provider: id })}>Проверить связь</button>
          <button type="button" className="btn ghost" disabled={busy} aria-label={'Проверить потерю связи · ' + demoProviderLabels[id]}
            onClick={() => onCheck({ provider: id, offline: true })}>Потеря связи</button>
        </div>}
      </div>
    })}
    <div className="demo-payment-actions">
      <button type="button" className="btn ghost" disabled={busy} onClick={onBack}>Изменить подключение</button>
      <button type="button" className="btn solid" disabled={busy} onClick={onContinue}>К смене и сверке</button>
    </div>
  </section>
}

function Reconciliation({ snapshot, busy, onShift, onRefresh, onOperation, onFiscalCheck, recoveryOnly }) {
  const { shift, reconciliation = {}, operations = [], receipts = [] } = snapshot
  const byOperation = new Map(receipts.map(receipt => [receipt.operationId, receipt]))
  const expectedFiscal = Number(reconciliation.expectedFiscalKopecks ?? reconciliation.ledgerKopecks ?? 0)
  const difference = expectedFiscal - Number(reconciliation.fiscalKopecks || 0)
  return <>
    <section className="crm-panel demo-payment-panel" aria-label={recoveryOnly ? 'Архивная кассовая смена' : 'Демонстрационная кассовая смена'}>
      <h2>Кассовая смена</h2>
      <p>{shift?.open ? 'Открыта · ' + paymentTime(shift.openedAt) : shift?.closedAt ? 'Закрыта · ' + paymentTime(shift.closedAt) : 'Смена закрыта'}</p>
      <div className="demo-payment-actions">
        {(!recoveryOnly || shift?.open) && <button type="button" className="btn solid" disabled={busy}
          onClick={() => onShift({ action: shift?.open ? 'close' : 'open' })}>{shift?.open ? 'Закрыть смену' : 'Открыть смену'}</button>}
        {onFiscalCheck && <button type="button" className="btn ghost" disabled={busy} onClick={onFiscalCheck}>
          {recoveryOnly ? 'Подготовить повторный выпуск чека' : 'Проверить связь с кассой'}
        </button>}
      </div>
      {onFiscalCheck && !recoveryOnly && <p role="status">{snapshot.providers?.kkt?.checkError || demoConnectionLabels[snapshot.providers?.kkt?.status]}</p>}
    </section>
    <section className="crm-panel demo-payment-panel" aria-label={recoveryOnly ? 'Сверка архивных расчётов' : 'Сверка демонстрационных расчётов'}>
      <header className="demo-payment-heading">
        <h2>Сверка</h2>
        <button type="button" className="btn ghost" disabled={busy} onClick={onRefresh}>Обновить сверку</button>
      </header>
      <dl className="demo-payment-facts">
        <div><dt>Платежи SOLVE за вычетом возвратов</dt><dd>{money(Number(reconciliation.ledgerKopecks || 0) / 100)}</dd></div>
        <div><dt>{recoveryOnly ? 'Сумма по журналу расчётов' : 'Операции банка за вычетом возвратов'}</dt><dd>{money(Number(reconciliation.bankKopecks || 0) / 100)}</dd></div>
        <div><dt>Наличные за вычетом возвратов</dt><dd>{money(Number(reconciliation.cashKopecks || 0) / 100)}</dd></div>
        <div><dt>Сумма расчётов с фискализацией</dt><dd>{money(expectedFiscal / 100)}</dd></div>
        <div><dt>{recoveryOnly ? 'Нефискальные чеки за вычетом возвратов' : 'Тестовые чеки за вычетом возвратов'}</dt><dd>{money(Number(reconciliation.fiscalKopecks || 0) / 100)}</dd></div>
        <div><dt>Расхождение фискализации</dt><dd>{money(difference / 100)}</dd></div>
        <div><dt>Операции с расхождением в SOLVE</dt><dd>{reconciliation.ledgerMismatches ?? 0}</dd></div>
        <div><dt>Ожидают подтверждения</dt><dd>{reconciliation.pendingOperations ?? 0}</dd></div>
        <div><dt>Ожидают выпуска чека</dt><dd>{reconciliation.pendingReceipts ?? 0}</dd></div>
      </dl>
      {operations.length === 0 ? <p className="crm-empty">{recoveryOnly ? 'Архивных операций нет.' : 'Тестовых операций пока нет.'}</p> : <div className="demo-payment-table" tabIndex={0} role="region" aria-label="Операции и чеки">
        <table>
          <thead><tr><th>Заказ</th><th>Операция</th><th>Сумма</th><th>{recoveryOnly ? 'Статус расчёта' : 'Банк'}</th><th>Чек</th><th>Действие</th></tr></thead>
          <tbody>{operations.map(operation => {
            const receipt = byOperation.get(operation.id)
            return <tr key={operation.id}>
              <td>№ {operation.orderNumber ?? '—'}<small>{paymentTime(operation.createdAt)}</small></td>
              <td>{demoCalculationLabels[operation.kind]}
                <small>{[demoPaymentLabels[operation.method], demoOperationLabels[operation.status]].filter(Boolean).join(' · ')}</small></td>
              <td>{money(operation.amount)}
                {operation.kind === 'settlement' && receipt && <small>Зачтено предоплатой · {money(receipt.prepaidKopecks / 100)}</small>}</td>
              <td>{operation.method ? demoBankLabels[operation.bankStatus] : '—'}{operation.bankId && <small>{operation.bankId}</small>}</td>
              <td>{receipt ? demoReceiptLabels[receipt.status] : operation.receiptRequired === false ? 'Чек вне SOLVE' : '—'}
                {receipt?.providerId && <small>{receipt.providerId}</small>}</td>
              <td>{recoveryOnly && operation.status === 'pending' && operation.bankStatus === 'waiting' &&
                <button type="button" className="btn ghost" disabled={busy} onClick={() => onOperation(operation.id, 'confirm')}>Завершить архивную операцию</button>}
                {(operation.status === 'pending' || operation.ledgerError) && <button type="button" className="btn ghost" disabled={busy}
                onClick={() => onOperation(operation.id, 'check')}>Проверить статус</button>}
                {receipt?.status === 'pending' && <button type="button" className="btn ghost" disabled={busy}
                  onClick={() => onOperation(operation.id, 'retryReceipt')}>Повторить выпуск чека</button>}</td>
            </tr>
          })}</tbody>
        </table>
      </div>}
    </section>
  </>
}

export default function DemoPaymentSettings({ enterprise, onBack, reportOnly = false, recoverFiscal = false, recoveryOnly = false }) {
  const [snapshot, setSnapshot] = useState(null)
  const [draft, setDraft] = useState(null)
  const [step, setStep] = useState('channels')
  const [view, setView] = useState(reportOnly ? 'report' : 'settings')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const working = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    api('/demo-payments', { signal: controller.signal }).then((incoming) => {
      if (!controller.signal.aborted) {
        setSnapshot(incoming)
        setDraft(settingsDraft(incoming))
        if (Object.values(incoming.providers ?? {}).some(provider => provider.enabled)) setStep('checks')
      }
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message)
    })
    return () => controller.abort()
  }, [enterprise])

  async function run(action, success, replaceDraft = false) {
    if (working.current) return false
    working.current = true
    setBusy(true)
    setNotice('')
    setError('')
    try {
      await action?.()
      const updated = await api('/demo-payments')
      setSnapshot(updated)
      setDraft(current => replaceDraft || !current ? settingsDraft(updated) : current)
      if (success) setNotice(success)
      return true
    } catch (failure) {
      setError(failure.message || 'Не удалось выполнить действие. Проверьте подключение и повторите.')
      return false
    } finally {
      working.current = false
      setBusy(false)
    }
  }

  function setProvider(id, fields) {
    setDraft(current => ({ ...current, providers: {
      ...current.providers, [id]: { ...current.providers[id], ...fields },
    } }))
  }

  async function save() {
    const { seller, providers } = draft
    const saved = await run(() => api('/demo-payments', {
      method: 'PATCH',
      body: { seller, providers: Object.fromEntries(Object.entries(providers).map(([id, provider]) => [id, {
        enabled: provider.enabled, adapter: provider.adapter,
        ...(provider.credential !== undefined && { credential: provider.credential }),
      }])) },
    }), 'Настройки сохранены.', true)
    if (saved) setStep('checks')
  }

  return <div className="demo-payment-settings" aria-busy={busy}>
    {!reportOnly && <>
      <header className="demo-payment-heading">
        <button type="button" className="btn ghost" onClick={onBack}><Icon name="chevLeft" size={17} />К настройкам</button>
        <span className="demo-payment-mode">Демо</span>
      </header>
      <h1>Касса и способы оплаты</h1>
      <p className="crm-order-note">Тестовые операции, чеки и проверки связи выполняются в эмуляторах.</p>
      {snapshot && <div className="demo-payment-actions" role="group" aria-label="Раздел кассы и оплаты">
        <button type="button" className="btn ghost" aria-pressed={view === 'settings'} disabled={busy} onClick={() => setView('settings')}>Мастер подключения</button>
        <button type="button" className="btn ghost" aria-pressed={view === 'report'} disabled={busy}
          onClick={() => { setView('report'); run() }}>Смена и сверка</button>
      </div>}
    </>}
    {error && <p className="demo-payment-error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!snapshot && !error && <p role="status">{recoveryOnly ? 'Загружаем архив расчётов…' : 'Загружаем настройки оплаты…'}</p>}
    {!snapshot && error && <button type="button" className="btn ghost" disabled={busy} onClick={() => run()}>Повторить</button>}
    {view === 'settings' && draft && <>
      {step === 'channels' && <ConnectionStep providers={draft.providers} onProvider={setProvider} busy={busy} onNext={() => setStep('seller')} />}
      {step === 'seller' && <SellerStep seller={draft.seller} busy={busy} onBack={() => setStep('channels')} onSave={save}
        onSeller={(fields) => setDraft(current => ({ ...current, seller: { ...current.seller, ...fields } }))} />}
      {step === 'checks' && <ConnectionChecks providers={snapshot.providers} busy={busy} onBack={() => setStep('channels')}
        onCheck={(body) => run(() => api('/demo-payments/check', { method: 'POST', body }))}
        onContinue={() => setView('report')} />}
    </>}
    {view === 'report' && snapshot && <Reconciliation snapshot={snapshot} busy={busy} recoveryOnly={recoveryOnly} onRefresh={() => run()}
      onShift={(body) => run(() => api('/demo-payments/shift', { method: 'POST', body }))}
      onFiscalCheck={recoverFiscal && snapshot.capabilities?.fiscalRecovery ? () => run(() => api('/demo-payments/check', {
        method: 'POST', body: { provider: 'kkt' },
      }), recoveryOnly ? 'Можно повторить выпуск архивного чека.' : undefined) : undefined}
      onOperation={(id, action) => run(() => api('/demo-payments/operations/' + encodeURIComponent(id), {
        method: 'POST', body: { action },
      }))} />}
  </div>
}
