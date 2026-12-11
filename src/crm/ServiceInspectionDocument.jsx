import { detailingDefectTypeLabels, detailingDefectZoneLabels } from '../../shared/detailing-intake.mjs'
import { inspectionChecklistStatusLabels } from '../../shared/service-inspection-checklist.mjs'
import { VehicleInspectionPreview } from '../components/detailing/VehicleInspection.jsx'
import './service-inspection-document.css'

const inspectionColorNames = {
  scratch: 'жёлтый', chip: 'оранжевый', dent: 'красный', scuff: 'бирюзовый', crack: 'синий', other: 'фиолетовый',
}

export default function ServiceInspectionDocument({ order, showNote = false, showPhotoCount = false }) {
  const defects = order.detailDefects ?? []
  const checklist = order.inspectionChecklist ?? []
  const note = showNote && order.inspection?.trim()
  const showDiagram = defects.length > 0 || (!showNote && Array.isArray(order.detailDefects) && Boolean(order.inspection?.trim()))
  if (!showDiagram && !note && !checklist.length) return null

  return <section className="crm-service-sheet-inspection" aria-label="Осмотр автомобиля">
    {!showDiagram && note && <h3>Осмотр автомобиля</h3>}
    {note && !showDiagram && <p className="crm-service-inspection-note">{note}</p>}
    {showDiagram && <figure className="crm-service-inspection-chart">
      <h3>Схема осмотра автомобиля</h3>
      {note && <p className="crm-service-inspection-note">{note}</p>}
      <div className="crm-service-inspection-diagram">
        <VehicleInspectionPreview defects={defects} />
        {defects.length > 0 && <ul className="crm-service-inspection-legend detailing-inspection-overview-defects"
          aria-label="Цвета отметок осмотра">
          {Object.entries(inspectionColorNames).map(([type, color]) => <li key={type}>
            <span className="detailing-defect-swatch" data-defect={type} aria-hidden="true" />
            <span>{detailingDefectTypeLabels[type]} <small>({color})</small></span>
          </li>)}
        </ul>}
      </div>
    </figure>}
    {defects.length > 0 && <ol className="crm-service-inspection-findings detailing-inspection-overview-defects"
      aria-label="Отметки осмотра по номерам">
      {defects.map(({ id, type, zone, note, photoIds }, index) => <li key={id}>
        <span className="detailing-defect-number" data-defect={type}>{index + 1}</span>
        <div>
          <strong>{detailingDefectTypeLabels[type]}</strong>
          <span className="crm-service-inspection-zone">
            {' · '}{detailingDefectZoneLabels[zone]}{showPhotoCount && photoIds?.length > 0 && ` · Фото ${photoIds.length}`}
          </span>
          {note && <p>{note}</p>}
        </div>
      </li>)}
    </ol>}
    {checklist.length > 0 && <section className="crm-service-inspection-checklist">
      <h3>Результаты проверки</h3>
      <dl>
        {checklist.map(({ id, label, status, note }) => <div key={id}>
          <dt>{label}</dt>
          <dd>{inspectionChecklistStatusLabels[status]}{note && <p>{note}</p>}</dd>
        </div>)}
      </dl>
    </section>}
  </section>
}
