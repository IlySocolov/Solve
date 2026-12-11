import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { documentProfileGaps } from '../../shared/service-document-profile.mjs'
import { serviceLineKopecks } from '../../shared/service-order-money.mjs'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import Icon from '../components/Icon.jsx'
import { api, money } from './data.js'
import { OrderDocument } from './OrderDialog.jsx'
import ServiceDocumentParties from './ServiceDocumentParties.jsx'
import ServiceInspectionDocument from './ServiceInspectionDocument.jsx'
import { prepareServiceDocumentPrint } from './service-document-print.js'
import './service-documents.css'
import './service-intake-print.css'

const detailingDocumentTypes = [
  { id: 'order', label: 'Заказ-наряд', title: 'Заказ-наряд' },
  { id: 'request', label: 'Заявка', title: 'Заявка на обслуживание' },
  { id: 'handover', label: 'Акт приёма-передачи', title: 'Акт приёма-передачи автомобиля' },
  { id: 'act', label: 'Акт выдачи', title: 'Акт выдачи автомобиля' },
  { id: 'invoice', label: 'Счёт', title: 'Счёт на оплату' },
  { id: 'upd', label: 'УПД', title: 'Универсальный передаточный документ' },
]
const serviceDocumentTypes = detailingDocumentTypes.map((type) => {
  if (type.id === 'handover') return { ...type, label: 'Акт приёма', title: 'Акт приёма автомобиля' }
  return type
})
const dateTime = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Moscow',
})
const receptionTime = new Intl.DateTimeFormat('ru-RU', {
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Moscow',
})
const quantityNumber = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
const invoiceNotice = 'Банковские реквизиты заполнены не полностью. Для оплаты переводом нужны название банка, БИК и расчётный счёт получателя.'
const updNotice = (party) => `Для УПД зафиксируйте завершение работ, заполните название и ИНН ${party}, укажите заказчика и согласованные позиции.`
const releaseConfirmation = 'Автомобиль получил. С выполненными работами и их результатом согласен, претензий на момент выдачи не имею.'
const blankDate = '___________________'

function showDate(value, formatter = dateTime) {
  const stamp = Date.parse(value)
  return Number.isFinite(stamp) ? formatter.format(stamp) : ''
}

function partyName(profile, fallback = 'Автосервис') {
  const { name, legalForm } = profile ?? {}
  return legalForm && !name?.toLocaleLowerCase('ru-RU').startsWith(legalForm.toLocaleLowerCase('ru-RU') + ' ')
    ? [legalForm, name].filter(Boolean).join(' ')
    : name || fallback
}

function completionTime(order) {
  return ['ready', 'delivered', 'closed'].includes(order.status) && (order.completedAt || order.deliveredAt) || null
}

function canIssueUpd(order, profile, rows) {
  return Boolean(showDate(completionTime(order)) && profile?.name?.trim() && profile?.inn?.trim()
    && (order.clientOrganization?.name?.trim() || order.clientName?.trim()) && rows.length)
}

function SheetFields({ values }) {
  return (
    <dl className="crm-service-sheet-fields">
      {values.filter(([, value]) => value !== '' && value != null).map(([label, value]) => (
        <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
      ))}
    </dl>
  )
}

function SheetPositions({ rows, primary }) {
  if (!rows.length) return <p className="crm-service-sheet-empty">Работы и материалы не указаны.</p>
  return (
    <div className="crm-service-sheet-table">
      <table>
        <thead><tr><th scope="col">Работа или материал</th><th scope="col">Кол-во</th><th scope="col">Цена за ед.</th><th scope="col">{primary ? 'Стоимость' : 'Сумма'}</th></tr></thead>
        <tbody>{rows.map(({ id, name, quantity, price, stockProductId, stockUnit }) => (
          <tr key={id}>
            <th scope="row">{name}</th>
            <td>{quantityNumber.format(quantity)}{stockProductId && ` ${stockUnit || 'шт.'}`}</td>
            <td>{money(price)}</td><td>{money(serviceLineKopecks(price, quantity) / 100)}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  )
}

function Signatures({ title, first, second, expanded, clientSide, confirmation }) {
  return (
    <section className="crm-service-sheet-signoff">
      {title && <h3>{title}</h3>}
      {confirmation && <p className="crm-service-sheet-signoff-note">{confirmation}</p>}
      <div className="crm-service-sheet-signatures">
        {Object.entries({ first, second }).map(([side, label]) => <div key={side}>
          <span>{label}</span>
          {expanded && <small>{side === clientSide ? 'ФИО, подпись' : 'Должность, ФИО, подпись'}</small>}
        </div>)}
      </div>
    </section>
  )
}

function ServiceSheet({ type, order, profile, parts, invoice: currentInvoice, issuedAt, issue, printing = false, detailing = false }) {
  if (type.id === 'order') {
    return <OrderDocument order={order} parts={parts} printable={printing} documentPreview enterpriseProfile={profile} detailing={detailing} />
  }
  const request = type.id === 'request'
  const release = type.id === 'act'
  const invoice = type.id === 'invoice'
  const handover = type.id === 'handover'
  const intake = handover && !detailing
  const upd = type.id === 'upd'
  const hasBankDetails = profile?.bankName && profile?.bankBik && profile?.settlementAccount
  const completed = completionTime(order)
  const rows = (order.items ?? []).filter(({ approval }) => approval === 'approved')
  const buyer = invoice && currentInvoice ? currentInvoice.buyer : order.clientOrganization
  const hasIntakeInspection = Boolean(order.inspection?.trim() || order.detailDefects?.length || order.inspectionChecklist?.length)
  const balance = order.paid == null ? null : Math.max(0, Math.round((Number(order.total ?? 0) - Number(order.paid)) * 100) / 100)
  const provider = detailing ? 'исполнителя' : 'автосервиса'
  const footer = !detailing && profile?.documentFooterTexts?.[type.id]?.trim()
  const detailingDates = detailing && (request || release)

  function orderDate(value) {
    return showDate(value) || (detailingDates ? blankDate : '')
  }

  return (
    <article className="crm-service-sheet">
      <header className="crm-service-sheet-title">
        <img className="crm-service-sheet-logo" src="/brand/solve-logo.svg" alt="SOLVE" width="374" height="100" />
        <div>
          <h2>{type.title}</h2>
          <p>По заказ-наряду № {order.number}</p>
          {upd && <p>Статус 2 · Первичный учётный документ</p>}
        </div>
      </header>
      {invoice && !hasBankDetails && <p className="crm-service-documents-note">{invoiceNotice}</p>}
      {issue ? <p className="crm-service-documents-note" role="status">{release && 'Проект акта. '}{issue}</p> : <>
        {release && !completed && <p className="crm-service-documents-note">Проект акта. Завершение работ в наряде ещё не зафиксировано.</p>}
        {upd && !canIssueUpd(order, profile, rows) && <p className="crm-service-documents-note">{updNotice(provider)}</p>}
      </>}
      <ServiceDocumentParties profile={profile} order={order} buyer={buyer} includeBank={invoice}
        providerLabel={detailing ? 'Исполнитель' : undefined} />
      <SheetFields values={[
        ...(!intake && !release && !request ? [[upd ? 'Дата составления' : 'Дата документа', showDate(issuedAt)]] : []),
        ...(!upd && !intake ? [['Наряд оформлен', orderDate(order.createdAt)]] : []),
        ...(request ? [
          ['Запись на', orderDate(order.scheduledAt)], ['Дата приёма', orderDate(order.receivedAt)],
          ['Готовность к', orderDate(order.promisedAt)], ['Причина обращения', order.notes],
          ...(detailing ? [['Осмотр', order.inspection]] : []),
          ['Комплектация и переданные вещи', order.intakeEquipment],
        ] : []),
        ...(handover ? [
          [intake ? 'Время приёма' : 'Приём автомобиля', showDate(order.receivedAt, intake ? receptionTime : dateTime)],
          ...(detailing ? [['Выдача автомобиля', showDate(order.deliveredAt)]] : []),
          ['Состояние при приёме', order.inspection], ['Комплектация и переданные вещи', order.intakeEquipment],
        ] : []),
        ...(release ? [['Выдача автомобиля', showDate(order.deliveredAt) || blankDate]] : []),
        ...(release && detailing ? [['Завершение работ', orderDate(order.completedAt)]]
          : (upd || release) && completed ? [['Завершение работ', showDate(completed)]] : []),
      ]} />
      {handover && <ServiceInspectionDocument order={order} showPhotoCount={detailing} />}
      {!handover && !release && (
        <section className="crm-service-sheet-positions">
          <h3>{request ? 'Заявленные работы и материалы' : 'Работы и материалы'}</h3>
          <SheetPositions rows={rows} primary={upd} />
          {(rows.length > 0 || invoice) && <SheetFields values={[
            ['Скидка', order.discount > 0 ? money(order.discount) : ''],
            [request ? 'Предварительная стоимость' : 'Итого', order.total == null ? '' : money(order.total)],
            ...(invoice && order.paid != null ? [['Оплачено', money(order.paid)], ['К оплате', money(balance)]] : []),
          ]} />}
        </section>
      )}
      {release && (detailing || hasIntakeInspection) && <section className="crm-service-sheet-intake-evidence">
        <h3>Осмотр при приёме автомобиля</h3>
        {hasIntakeInspection ? <>
          {order.inspection?.trim() && <p>{order.inspection}</p>}
          <ServiceInspectionDocument order={order} />
        </> : <p>Сведения об осмотре не зафиксированы.</p>}
      </section>}
      {handover ? (
        <>
          <Signatures title="Приём автомобиля" first="Передал заказчик" second={`Принял представитель ${provider}`}
            expanded clientSide={detailing ? undefined : 'first'} />
          {detailing && <Signatures title="Выдача автомобиля" first={`Передал представитель ${provider}`} second="Принял заказчик" expanded />}
        </>
      ) : release ? (
        <Signatures title="Подписи сторон" first={`Передал представитель ${provider}`} second="Принял заказчик"
          expanded clientSide="second" confirmation={releaseConfirmation} />
      ) : !invoice && (!request || detailing) && <Signatures first={request ? 'Приёмщик' : 'Исполнитель'} second="Заказчик"
        expanded={upd} clientSide={detailing ? undefined : 'second'} />}
      {footer && <p className="crm-service-document-custom-text">{footer}</p>}
    </article>
  )
}

function DocumentVersions({ documentTypes, versions, loading, error, onRetry, onView, onPrint, activeId, printing, saving }) {
  return (
    <details className="crm-service-document-versions">
      <summary>Сохранённые версии{versions.length > 0 && ` · ${versions.length}`}</summary>
      {loading && <CrmLoading label="Загрузка сохранённых версий документов" />}
      {error && <div className="crm-service-document-version-error">
        <p role="alert">{error}</p>
        <button type="button" className="btn ghost" onClick={onRetry}>Повторить</button>
      </div>}
      {!loading && !error && !versions.length && <p className="crm-service-sheet-empty">Сохранённых версий пока нет.</p>}
      {!!versions.length && <ul>
        {versions.map((version) => {
          const type = documentTypes.find(({ id }) => id === version.type)
          if (!type) return null
          return (
            <li key={version.id}>
              <div>
                <strong>{type.label}</strong>
                <small>{[showDate(version.createdAt), version.actor?.name].filter(Boolean).join(' · ')}</small>
              </div>
              <div className="crm-service-document-version-actions">
                <button type="button" className="btn ghost" aria-pressed={activeId === version.id} onClick={() => onView(version)} disabled={saving}>Открыть</button>
                <button type="button" className="btn ghost" onClick={() => onPrint(version)} disabled={printing || saving}
                  aria-label={`Печать или PDF · сохранённый документ ${type.label} ${showDate(version.createdAt)}`}>
                  <Icon name="print" size={17} /><span>Печать / PDF</span>
                </button>
              </div>
            </li>
          )
        })}
      </ul>}
    </details>
  )
}

function DocumentIssuer({ profile, gaps, onConfigure, setupBlocked }) {
  if (!profile) return (
    <section className="crm-service-document-issuer crm-service-document-issuer-missing" aria-label="Реквизиты для документов">
      <Icon className="crm-service-document-issuer-icon" name="building" size={22} />
      <h3>Выберите компанию-исполнителя на вкладке «Наряд»</h3>
    </section>
  )
  if (gaps.length) {
    return (
      <section className="crm-service-document-issuer crm-service-document-issuer-missing" aria-label="Реквизиты для документов">
        <Icon className="crm-service-document-issuer-icon" name="building" size={22} />
        <div>
          <h3>Заполните реквизиты для формирования документа</h3>
          <p>{gaps.map(({ label }) => label).join(' · ')}</p>
          {!onConfigure ? <p>Попросите администратора заполнить реквизиты предприятия.</p>
            : setupBlocked && <p>Сначала сохраните изменения в наряде, затем откройте настройки реквизитов.</p>}
        </div>
        {onConfigure && !setupBlocked && <button type="button" className="btn solid" onClick={onConfigure}>Заполнить реквизиты</button>}
      </section>
    )
  }

  return (
    <section className="crm-service-document-issuer" aria-label="Реквизиты для документов">
      <Icon className="crm-service-document-issuer-icon" name="building" size={22} />
      <div>
        <h3>Исполнитель</h3>
        <p><strong>{partyName(profile)}</strong> · ИНН {profile.inn} · {profile.address}</p>
      </div>
    </section>
  )
}

export function OrderDocuments({ order, readOnly = false, initialType, onConfigureProfile, onSuccess, onBusyChange,
  profileSetupBlocked = false, buyerChangePending = false, detailing = false }) {
  const documentTypes = detailing ? detailingDocumentTypes : serviceDocumentTypes
  const [selection, setSelection] = useState(() => documentTypes.some(({ id }) => id === initialType) ? { type: initialType } : null)
  const [versionState, setVersionState] = useState(null)
  const [reload, setReload] = useState(0)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState(null)
  const [previewOutOfDate, setPreviewOutOfDate] = useState('')
  const [printSheet, setPrintSheet] = useState(null)
  const printArea = useRef(null)
  const previewArea = useRef(null)
  const lock = useRef(false)
  const endpoint = `/orders/${encodeURIComponent(order.id)}/documents`
  const type = documentTypes.find(({ id }) => id === selection?.type)
  const history = versionState?.endpoint === endpoint ? versionState : null
  const loadingVersions = history?.attempt !== reload
  const versions = history?.items ?? []
  const activeVersion = versions.find(({ id }) => selection?.version === id)
  const preview = history?.preview
  const profile = preview?.profile
  const profileGaps = documentProfileGaps(profile, type?.id)
  const showPreview = type && (activeVersion || (preview && !profileGaps.length))
  const canUsePreview = preview && !loadingVersions && !history.error && !previewOutOfDate
  const previewError = previewOutOfDate || (!loadingVersions && history?.error)
  const invoiceIssue = buyerChangePending
    ? 'Сохраните организацию заказчика в наряде, чтобы сформировать счёт.' : preview?.invoice?.issue
  function documentIssueText(id, message) {
    return detailing && id === 'act' ? message?.replace('акта выполненных работ', 'акта выдачи') : message
  }
  const liveIssue = (id) => id === 'invoice' ? invoiceIssue : documentIssueText(id, preview?.issues[id])
  const issue = type && !activeVersion ? liveIssue(type.id) : undefined
  function printIssue({ id }) {
    if (!preview) return 'Предпросмотр ещё не загружен'
    if (!profile) return 'Для печати выберите компанию-исполнителя в наряде'
    if (documentProfileGaps(profile, id).length) return 'Для печати заполните реквизиты предприятия'
    return liveIssue(id) || previewError || ''
  }

  useEffect(() => {
    const controller = new AbortController()
    api(`${endpoint}?preview=1`, { signal: controller.signal }).then(({ items, preview: currentPreview }) => {
      if (controller.signal.aborted) return
      if (!currentPreview?.revision || !Array.isArray(items)) throw new Error('Сервер не вернул данные предпросмотра.')
      setVersionState((current) => {
        const previous = current?.endpoint === endpoint ? current.items : []
        const combined = [...new Map([...previous, ...items].map((entry) => [entry.id, entry])).values()]
        return { endpoint, items: combined, preview: currentPreview, attempt: reload }
      })
      setPreviewOutOfDate('')
    }).catch((reason) => {
      if (controller.signal.aborted) return
      setVersionState((current) => {
        const previous = current?.endpoint === endpoint ? current : { items: [] }
        return { ...previous, endpoint, attempt: reload, error: reason.message }
      })
    })
    return () => controller.abort()
  }, [endpoint, order.updatedAt, reload])

  useEffect(() => {
    if (!printSheet) return
    return prepareServiceDocumentPrint(printArea.current, {
      title: printSheet.sheet.label + ' № ' + printSheet.order.number,
      allowPagination: detailing,
      onFinish: () => setPrintSheet(null),
    })
  }, [detailing, printSheet])

  function select(entry) {
    setFeedback(null)
    setSelection(selection?.type === entry.id && !activeVersion ? null : { type: entry.id })
  }

  function viewVersion(version) {
    setFeedback(null)
    setSelection({ type: version.type, version: version.id })
    requestAnimationFrame(() => previewArea.current?.scrollIntoView({ block: 'start' }))
  }

  function printVersion(version) {
    const sheet = documentTypes.find(({ id }) => id === version.type)
    if (!sheet) return
    setPrintSheet({ ...version, sheet, issuedAt: version.createdAt })
  }

  function printCurrent(sheet) {
    if (printSheet || saving || !canUsePreview || printIssue(sheet)) return
    setPrintSheet({ ...preview, sheet, issuedAt: new Date().toISOString() })
  }

  async function issueVersion() {
    if (readOnly || !type || activeVersion || !canUsePreview || profileGaps.length || lock.current || issue) return
    lock.current = true
    setSaving(true)
    onBusyChange?.(true)
    setFeedback(null)
    try {
      const previewRevision = type.id === 'invoice' ? preview.invoice?.revision ?? preview.revision : preview.revision
      const version = await api(endpoint, { method: 'POST', body: {
        type: type.id, expectedUpdatedAt: preview.order.updatedAt, previewRevision,
      } })
      setVersionState((current) => ({
        ...(current?.endpoint === endpoint && current), endpoint,
        items: [version, ...(current?.endpoint === endpoint ? current.items.filter(({ id }) => id !== version.id) : [])],
      }))
      setSelection({ type: version.type, version: version.id })
      onSuccess?.('Версия документа сохранена.')
    } catch (reason) {
      if (reason.code === 'SERVICE_DOCUMENT_PREVIEW_CHANGED') setPreviewOutOfDate(reason.message)
      else setFeedback({ message: documentIssueText(type.id, reason.message) || 'Не удалось сохранить версию.' })
    } finally {
      lock.current = false
      setSaving(false)
      onBusyChange?.(false)
    }
  }

  return (
    <section className="crm-service-documents" aria-label="Документы наряда" data-detailing={detailing || undefined}>
      {!activeVersion && loadingVersions && <CrmLoading mode="inline" label="Загружаем предпросмотр документов" showLabel={detailing} />}
      {!activeVersion && preview && <DocumentIssuer profile={profile} gaps={profileGaps} setupBlocked={profileSetupBlocked || saving}
        onConfigure={onConfigureProfile && (() => onConfigureProfile(type?.id ?? 'order', preview.order.issuerCompanyId))} />}
      {!activeVersion && previewError && <div className="crm-service-document-preview-actions">
        <p role="alert">{previewError}</p>
        <button type="button" className="btn ghost" disabled={loadingVersions} onClick={() => setReload((value) => value + 1)}>
          Обновить предпросмотр
        </button>
      </div>}
      <ul className="crm-service-document-types">
        {documentTypes.map((entry) => {
          const entryIssue = printIssue(entry)
          return (
            <li key={entry.id}>
              <button type="button" className="crm-service-document-select" aria-pressed={type?.id === entry.id}
                disabled={saving} onClick={() => select(entry)}>
                <Icon name="file" size={18} />{entry.label}
              </button>
              <button type="button" className="btn ghost crm-service-document-print-button"
                aria-label={`Печать или PDF · ${entry.label}`} title={entryIssue || 'Печать / PDF'}
                disabled={Boolean(printSheet) || saving || !canUsePreview || Boolean(entryIssue)} onClick={() => printCurrent(entry)}>
                <Icon name="print" size={18} /><span>Печать / PDF</span>
              </button>
            </li>
          )
        })}
      </ul>
      {type?.id === 'invoice' && !activeVersion && invoiceIssue &&
        <p className="crm-service-documents-note" role="status">{invoiceIssue}</p>}
      {showPreview && <section className="crm-panel crm-service-documents-preview" aria-label="Предпросмотр документа" ref={previewArea}>
        {(activeVersion || !readOnly) && <div className="crm-service-document-preview-actions">
          {activeVersion ? (
            <>
              <p>{['Сохранённая версия', showDate(activeVersion.createdAt), activeVersion.actor?.name].filter(Boolean).join(' · ')}</p>
              <button type="button" className="btn ghost" onClick={() => printVersion(activeVersion)} disabled={Boolean(printSheet)}>
                <Icon name="print" size={17} />Печать / PDF
              </button>
            </>
          ) : <>
            <button type="button" className="btn solid" onClick={issueVersion} disabled={saving || !canUsePreview || Boolean(issue)}>
              Сохранить версию
            </button>
            {saving && <CrmLoading mode="inline" label="Сохраняем версию документа" />}
          </>}
        </div>}
        {feedback && <CrmErrorNotice message={feedback.message} onDismiss={() => setFeedback(null)} />}
        <ServiceSheet {...(activeVersion ?? preview)} type={type} issuedAt={activeVersion?.createdAt} issue={type.id === 'invoice' ? undefined : issue} detailing={detailing} />
      </section>}
      <DocumentVersions documentTypes={documentTypes} versions={versions} loading={loadingVersions} error={loadingVersions ? null : history?.error}
        onRetry={() => setReload((value) => value + 1)} activeId={activeVersion?.id} printing={Boolean(printSheet)} saving={saving}
        onView={viewVersion} onPrint={printVersion} />
      {printSheet && createPortal(
        <div className="crm-service-document-print" data-one-sheet ref={printArea}>
          <div className="crm-service-intake-page">
            <div className="crm-service-intake-content">
              <ServiceSheet {...printSheet} type={printSheet.sheet} detailing={detailing} printing />
            </div>
          </div>
        </div>,
        document.body,
      )}
    </section>
  )
}
