import { useId, useSyncExternalStore } from 'react'
import ConfirmActionProvider from '../components/ConfirmActionProvider.jsx'
import { useConfirmAction } from '../components/confirmAction.js'
import Icon from '../components/Icon.jsx'
import DetailingInspectionPanel from '../components/detailing/DetailingInspectionPanel.jsx'
import DetailingIntakePhotos from './DetailingIntakePhotos.jsx'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import ServiceInspectionChecklist from './ServiceInspectionChecklist.jsx'
import { updateInspectionChecklist } from '../../shared/service-inspection-checklist.mjs'
import { compactDetailingViewport, touchDetailingViewport } from './detailingViewport.js'
import './service-order-inspection.css'

const noVisibleDefects = 'Видимых дефектов нет.'
const viewportMatches = () => window.matchMedia(compactDetailingViewport).matches

function subscribeViewport(callback) {
  const query = window.matchMedia(compactDetailingViewport)
  query.addEventListener('change', callback)
  return () => query.removeEventListener('change', callback)
}

function InspectionContent({ orderId, orderVersion, draftId, inspection, defects, onDefectsChange, onInspectionChange, onEnsureDraft,
  onPhotoDeleted, onPhotoBusyChange, photoRevision, offline, busy, readOnly, canHandoff, handoff, onTransfer, onSave, dirty, error, onDismissError,
  checklistItems = [], checklist = [], onChecklistChange, photoDraft }) {
  const compact = useSyncExternalStore(subscribeViewport, viewportMatches, () => false)
  const allowCamera = compact && window.matchMedia(touchDetailingViewport).matches
  const confirm = useConfirmAction()
  const title = useId()
  const isAssigned = Boolean(orderId && handoff?.orderId === orderId)
  const isComplete = Boolean(orderId && handoff?.lastCompleted?.orderId === orderId && !isAssigned)
  const inspectionLocked = readOnly || isAssigned
  const notes = inspection.split('\n')
  const markedClear = notes.includes(noVisibleDefects)
  const checklistPhotoSubjects = checklist.filter(({ status }) => status === 'issue').map(({ label }) => label)

  function changeDefects(next) {
    onDefectsChange(next, next.length && markedClear ? notes.filter((line) => line !== noVisibleDefects).join('\n') : inspection)
  }

  function toggleClear() {
    onInspectionChange(markedClear ? notes.filter((line) => line !== noVisibleDefects).join('\n')
      : [inspection.trim(), noVisibleDefects].filter(Boolean).join('\n'))
  }

  async function save() {
    if (await confirm({ title: 'Сохранить осмотр?', confirmLabel: 'Сохранить' })) await onSave()
  }

  const markNoDefects = !inspectionLocked && <button type="button" className="btn ghost detailing-no-defects"
    aria-pressed={markedClear} disabled={busy} onClick={toggleClear}><Icon name="check" size={17} />Без дефектов</button>
  const transfer = canHandoff && !readOnly && <button type="button" className="btn ghost service-order-inspection-transfer"
    onClick={onTransfer} disabled={busy || offline || isAssigned}><Icon name="phone" size={17} />Передать на устройство</button>
  const overviewActions = (transfer || (!defects.length && markNoDefects)) && <div className="service-order-inspection-controls">
    {!defects.length && (markNoDefects || <p className="detailing-inspection-overview-empty">Без дефектов</p>)}
    {transfer}
  </div>

  return <section className="service-order-inspection" aria-labelledby={title}>
    <header className="service-order-inspection-head">
      <h2 id={title}>Осмотр автомобиля</h2>
      <div className="service-order-inspection-actions">
        {!inspectionLocked && orderId && dirty && <button type="button" className="btn solid" disabled={busy || offline} onClick={save}>
          Сохранить осмотр
        </button>}
        {(isAssigned || isComplete) && <span className={`crm-badge ${isAssigned ? 'accent' : 'green'}`} role="status">
          <Icon name={isAssigned ? 'clock' : 'check'} size={16} />{isAssigned ? 'Осмотр передан на устройство' : 'Осмотр получен'}
        </span>}
      </div>
    </header>
    <CrmErrorNotice message={error} onDismiss={onDismissError} />
    <ServiceInspectionChecklist items={checklistItems} checklist={checklist} readOnly={inspectionLocked} disabled={busy}
      onChange={(item, result) => onChecklistChange(updateInspectionChecklist(checklist, item, result))} />
    <div className="service-order-inspection-grid">
      <div className="service-order-inspection-panel">
        <DetailingInspectionPanel desktop={!compact} defects={defects} onChange={changeDefects}
          readOnly={inspectionLocked} offline={offline} orderId={orderId} orderVersion={orderVersion} draftId={draftId}
          onEnsureDraft={onEnsureDraft} onPhotoDeleted={onPhotoDeleted} photoDraft={photoDraft}
          onBusyChange={(value) => onPhotoBusyChange('defect', value)} showHeading={false} allowCamera={allowCamera}
          emptyDefects={markNoDefects} desktopAction={transfer} overviewActions={compact ? overviewActions : undefined} />
        <label className="crm-order-field"><span>Заметка по осмотру</span>
          <textarea aria-label="Заметка по осмотру" rows={2} maxLength={4000} value={inspection} readOnly={inspectionLocked} disabled={busy}
            onChange={(event) => onInspectionChange(event.target.value)} />
        </label>
      </div>
      <div className="service-order-inspection-panel">
        <h3>Фотографии приёмки</h3>
        <DetailingIntakePhotos orderId={orderId} orderVersion={orderVersion} draftId={draftId} defects={defects}
          onEnsureDraft={onEnsureDraft} onPhotoDeleted={onPhotoDeleted} onBusyChange={(value) => onPhotoBusyChange('general', value)}
          readOnly={inspectionLocked} offline={offline} allowCamera={allowCamera} workspaceRevision={photoRevision}
          checklistPhotoSubjects={checklistPhotoSubjects} photoDraft={photoDraft} />
      </div>
    </div>
  </section>
}

export default function ServiceOrderInspection(props) {
  return <ConfirmActionProvider><InspectionContent {...props} /></ConfirmActionProvider>
}
