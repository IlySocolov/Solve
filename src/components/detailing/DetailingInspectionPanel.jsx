import { useEffect, useId, useRef, useState } from 'react'
import Icon from '../Icon.jsx'
import { detailingDefectTypeLabels, detailingDefectZoneLabels } from '../../../shared/detailing-intake.mjs'
import VehicleInspection, { VehicleInspectionPreview } from './VehicleInspection.jsx'
import './detailing-inspection-panel.css'

function DesktopInspection({ onBusyChange, notes, emptyDefects, desktopAction, ...inspection }) {
  const [open, setOpen] = useState(false)
  const [uploading, setUploading] = useState(false)
  const title = useId()
  const launcher = useRef(null)
  const dialog = useRef(null)
  const { defects = [] } = inspection

  useEffect(() => {
    if (!open) return
    const element = dialog.current
    const trigger = launcher.current
    element.showModal()
    return () => {
      element.close()
      trigger?.focus({ preventScroll: true })
    }
  }, [open])

  function close() {
    if (!uploading) setOpen(false)
  }

  function setPhotoBusy(value) {
    setUploading(value)
    onBusyChange?.(value)
  }

  const findings = defects.length ? <ol className="detailing-inspection-overview-defects" aria-label="Отмеченные дефекты" tabIndex={0}>
    {defects.map(({ id, type, zone, note }, index) => <li key={id}>
      <span className="detailing-defect-number" data-defect={type}>{index + 1}</span>
      <div>
        <strong>{detailingDefectTypeLabels[type]}</strong>
        <small>{detailingDefectZoneLabels[zone]}</small>
        {note && <span>{note}</span>}
      </div>
    </li>)}
  </ol> : emptyDefects || <p className="detailing-inspection-overview-empty">Без дефектов</p>

  return <>
    <div className="detailing-inspection-overview" data-desktop-action={desktopAction ? true : undefined}>
      <div className="detailing-inspection-launcher">
        <VehicleInspectionPreview defects={defects} />
        <button ref={launcher} type="button" className="detailing-inspection-trigger" aria-haspopup="dialog"
          aria-label="Открыть схему осмотра" onClick={() => setOpen(true)} />
      </div>
      {desktopAction ? <div className="detailing-inspection-overview-side">
        <div className="detailing-inspection-overview-actions">
          {defects.length === 0 && findings}
          {desktopAction}
        </div>
        {defects.length > 0 && findings}
      </div> : findings}
    </div>
    {open && <dialog ref={dialog} className="detailing-inspection-dialog" aria-labelledby={title}
      onCancel={(event) => { event.preventDefault(); close() }}>
      <header className="detailing-inspection-dialog-head">
        <h2 id={title}>Осмотр кузова</h2>
        <button type="button" className="btn ghost" disabled={uploading} onClick={close} autoFocus>
          <Icon name="close" size={17} />Закрыть
        </button>
      </header>
      <div className="detailing-inspection-dialog-content">
        <VehicleInspection {...inspection} emptyDefects={emptyDefects} showHeading={false} allowCamera={false} onBusyChange={setPhotoBusy} />
        {notes && <div className="detailing-inspection-dialog-notes">{notes}</div>}
      </div>
    </dialog>}
  </>
}

export default function DetailingInspectionPanel({ desktop = false, notes, desktopAction, ...props }) {
  return desktop ? <DesktopInspection {...props} notes={notes} desktopAction={desktopAction} /> : <><VehicleInspection {...props} />{notes}</>
}
