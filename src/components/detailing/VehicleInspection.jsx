import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { detailingDefectLimits, detailingDefectTypeLabels as defectTypes, detailingDefectZoneLabels as zones,
  withoutDetailingPhoto } from '../../../shared/detailing-intake.mjs'
import CrmErrorNotice from '../CrmErrorNotice.jsx'
import CrmLoading from '../CrmLoading.jsx'
import CrmSelect from '../CrmSelect.jsx'
import Icon from '../Icon.jsx'
import { api, crmApiPath } from '../../crm/data.js'
import DetailingDraftPhotos from '../../crm/DetailingDraftPhotos.jsx'
import { intakeId } from '../../crm/detailingIntakeId.js'
import OrderPhotoPreview from '../../crm/OrderPhotoPreview.jsx'
import { photoUploadBody, prepareIntakePhoto } from '../../crm/orderPhotoUpload.js'
import useIntakePhotoRemoval from '../../crm/useIntakePhotoRemoval.js'
import './vehicle-inspection.css'

const imageTypes = 'image/*'
const { photos: maxPhotoCount, defects: maxDefectCount, noteLength: maxNoteLength } = detailingDefectLimits
const center = { x: 50, y: 50 }
const keyboardStep = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] }

function inspectionPhotoEndpoint(orderId, draftId) {
  if (orderId) return `/orders/${encodeURIComponent(orderId)}/photos`
  if (draftId) return `/order-drafts/${encodeURIComponent(draftId)}/photos`
  return ''
}

function pointInBounds(value) {
  return Math.min(100, Math.max(0, Math.round(value * 10) / 10))
}

export function CameraIcon() {
  return <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 7.5h3l1.5-2h7l1.5 2h3a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8.5a1 1 0 0 1 1-1Z" />
    <circle cx="12" cy="13.25" r="3" />
  </svg>
}

function TopProfile() {
  return <>
    <path className="detailing-car-outline" d="M27 10Q50 2 73 10Q83 14 85 34L88 65 93 71V78L86 79 87 124 85 151Q84 167 72 172Q50 179 28 172Q16 167 15 151L13 124 14 79 7 78V71L12 65 15 34Q17 14 27 10Z" />
    <path className="detailing-car-glass" d="M25 57Q50 46 75 57L69 76Q50 71 31 76ZM31 119Q50 123 69 119L75 136Q50 144 25 136ZM22 67 27 80 27 117 21 128 19 109 19 83ZM78 67 73 80 73 117 79 128 81 109 81 83Z" />
    <path d="M27 20Q50 14 73 20L76 49Q50 43 24 49ZM31 80Q50 76 69 80V115Q50 119 31 115ZM25 143Q50 151 75 143L73 158Q50 164 27 158ZM14 96H27m46 0h13M16 130l10-6m48 0 10 6M16 32l8 3m52 0 8-3" />
    <path className="detailing-car-lights" d="M18 29 21 19 32 15m36 0 11 4 3 10M17 150l8 9m50 0 8-9" />
  </>
}

function SideProfile({ zone }) {
  return <g transform={zone === 'left' ? 'matrix(0 1 -1 0 100 0)' : 'matrix(0 1 1 0 0 0)'}>
    <path className="detailing-car-outline" d="M7 64Q9 55 27 53L54 49 75 33Q82 27 94 27L121 27Q138 29 151 49L168 54Q173 56 174 61L176 70 172 78H159Q157 66 146 66 135 66 133 78H49Q46 66 36 66 24 66 22 78L8 76 5 71Z" />
    <path className="detailing-car-glass" d="M61 49 79 35Q83 32 93 32H100L99 49ZM105 32H119Q133 34 145 48L103 49Z" />
    <path d="M60 52 62 71 97 71 100 52m2 0 3 19 22-1 11-17M13 57l10 1m140-1 9 2M77 56h9m29 0h8M48 74h84M9 67h12m139 0h14" />
    <circle className="detailing-car-wheel" cx="36" cy="77" r="9.5" />
    <circle className="detailing-car-wheel" cx="146" cy="77" r="9.5" />
    <circle cx="36" cy="77" r="4.25" />
    <circle cx="146" cy="77" r="4.25" />
  </g>
}

function EndProfile({ zone }) {
  return <>
    <path className="detailing-car-outline" d="M17 20 24 10Q28 5 50 5T76 10l7 10 8 3 3 9-2 9H8l-2-9 3-9Z" />
    <path className="detailing-car-glass" d="M23 20l5-8q5-4 22-4t22 4l5 8Q50 17 23 20Z" />
    <path d="M9 41v3h12v-3m58 0v3h12v-3M7 35q43 7 86 0" />
    {zone === 'front' ? <>
      <path className="detailing-car-lights" d="M10 25l19 2-1 5-18-3Zm80 0-19 2 1 5 18-3Z" />
      <path d="M36 27h28l-3 7H39ZM43 31h14" />
    </> : <>
      <path className="detailing-car-lights" d="M10 25l22 2-2 5-20-3Zm80 0-22 2 2 5 20-3Z" />
      <path d="M35 23q15 3 30 0M43 28h14v5H43Z" />
    </>}
  </>
}

function CarDrawing({ zone }) {
  const end = zone === 'front' || zone === 'rear'
  return <svg className="detailing-car-drawing" viewBox={end ? '0 0 100 49' : '0 0 100 180'} aria-hidden="true">
    {end ? <EndProfile zone={zone} /> : zone === 'top' ? <TopProfile /> : <SideProfile zone={zone} />}
  </svg>
}

function CarZone({ zone, markers, keyboardHelp, selectedId, editorId, pendingPoint, onAdd, onSelect, blocked, busy, preview }) {
  const [keyboardPoint, setKeyboardPoint] = useState(null)

  function add(event) {
    const bounds = event.currentTarget.getBoundingClientRect()
    const point = event.detail === 0 ? keyboardPoint ?? center : {
      x: pointInBounds(100 * (event.clientX - bounds.left) / bounds.width),
      y: pointInBounds(100 * (event.clientY - bounds.top) / bounds.height),
    }
    onAdd(zone, point, event.currentTarget)
  }

  function moveKeyboardPoint(event) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (!event.repeat) onAdd(zone, keyboardPoint ?? center, event.currentTarget)
      return
    }
    const shift = keyboardStep[event.key]
    if (!shift) return
    event.preventDefault()
    const point = keyboardPoint ?? center
    setKeyboardPoint({ x: pointInBounds(point.x + shift[0]), y: pointInBounds(point.y + shift[1]) })
  }

  return <div className={`detailing-car-zone detailing-car-zone--${zone}`}>
    <div className="detailing-car-surface">
      {blocked ? <CarDrawing zone={zone} /> :
        <button className="detailing-car-target" type="button" aria-label={`Отметить дефект · ${zones[zone]}`} aria-describedby={keyboardHelp} aria-haspopup="dialog"
          onClick={add} onKeyDown={moveKeyboardPoint} onBlur={() => setKeyboardPoint(null)}>
          <CarDrawing zone={zone} />
          {keyboardPoint && <span className="detailing-car-keyboard-point" style={{ left: `${keyboardPoint.x}%`, top: `${keyboardPoint.y}%` }} />}
        </button>}
      {pendingPoint && <span className="detailing-car-keyboard-point detailing-car-pending-point" aria-hidden="true"
        style={{ left: `${pendingPoint.x}%`, top: `${pendingPoint.y}%` }} />}
      {markers.map(({ defect, number }) => {
        const style = { left: `${defect.x}%`, top: `${defect.y}%` }
        return preview ? <span key={defect.id} className="detailing-car-pin" data-defect={defect.type} style={style}>{number}</span> :
          <button key={defect.id} type="button" className="detailing-car-pin" disabled={busy}
            aria-label={`${number}. ${defectTypes[defect.type]} · ${zones[zone]}`} aria-expanded={selectedId === defect.id}
            aria-controls={selectedId === defect.id ? editorId : undefined}
            data-defect={defect.type} style={style} onClick={(event) => onSelect(defect.id, event.currentTarget)}>{number}</button>
      })}
    </div>
    <span className="detailing-car-zone-label">{zones[zone]}</span>
  </div>
}

export function InspectionDiagram({ marked, typeChoice, uploading, ...controls }) {
  return <div className="detailing-inspection-map crm-loading-region" role="group" aria-label="Развёртка автомобиля">
    <div className="detailing-car-grid">
      {Object.keys(zones).map((zone) => <CarZone key={zone} zone={zone} markers={marked.filter(({ defect }) => defect.zone === zone)}
        pendingPoint={typeChoice?.zone === zone ? typeChoice.point : null} {...controls} />)}
    </div>
    {uploading && <CrmLoading mode="overlay" label="Загрузка фотографии" />}
  </div>
}

export function VehicleInspectionPreview({ defects = [] }) {
  return <div className="detailing-inspection detailing-inspection-preview" aria-hidden="true">
    <InspectionDiagram marked={defects.map((defect, index) => ({ defect, number: index + 1 }))} blocked preview />
  </div>
}

function placeTypeChoices(panel, { anchor, point }) {
  const bounds = anchor.getBoundingClientRect()
  const viewport = window.visualViewport
  const edge = 8
  const leftEdge = (viewport?.offsetLeft ?? 0) + edge
  const topEdge = (viewport?.offsetTop ?? 0) + edge
  const rightEdge = leftEdge + (viewport?.width ?? window.innerWidth) - 2 * edge
  const bottomEdge = topEdge + (viewport?.height ?? window.innerHeight) - 2 * edge
  const x = Math.min(rightEdge, Math.max(leftEdge, bounds.left + bounds.width * (point?.x ?? 50) / 100))
  const y = Math.min(bottomEdge, Math.max(topEdge, bounds.top + bounds.height * (point?.y ?? 50) / 100))
  const below = bottomEdge - y - edge
  const above = y - topEdge - edge
  const openBelow = below >= panel.scrollHeight || below >= above
  panel.style.maxHeight = `${openBelow ? below : above}px`
  panel.style.left = `${Math.max(leftEdge, Math.min(x + edge, rightEdge - panel.offsetWidth))}px`
  panel.style.top = `${openBelow ? y + edge : y - edge - panel.offsetHeight}px`
}

export function InspectionTypeChoices({ choice, onChoose, onDismiss }) {
  const panel = useRef(null)
  const tabbing = useRef(false)
  const title = useId()

  useLayoutEffect(() => {
    const element = panel.current
    const viewport = window.visualViewport
    element.showPopover?.()
    function place() { placeTypeChoices(element, choice) }
    place()
    element.querySelector('.detailing-defect-choice')?.focus({ preventScroll: true })
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    viewport?.addEventListener('resize', place)
    viewport?.addEventListener('scroll', place)
    return () => {
      element.hidePopover?.()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      viewport?.removeEventListener('resize', place)
      viewport?.removeEventListener('scroll', place)
    }
  }, [choice])

  useEffect(() => {
    function dismissOutside(event) {
      if (!panel.current?.contains(event.target)) onDismiss()
    }
    document.addEventListener('pointerdown', dismissOutside, true)
    return () => document.removeEventListener('pointerdown', dismissOutside, true)
  }, [onDismiss])

  function dismiss() {
    choice.anchor.focus({ preventScroll: true })
    onDismiss()
  }

  function moveFocus(event) {
    tabbing.current = event.key === 'Tab'
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      dismiss()
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const buttons = [...event.currentTarget.querySelectorAll('.detailing-defect-choice')]
    const index = buttons.indexOf(event.target)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    buttons[next]?.focus()
  }

  return <div ref={panel} className="detailing-defect-choices" role="dialog" aria-labelledby={title} popover="manual" onKeyDown={moveFocus}
    onBlur={(event) => {
      // WebKit can move focus outside during a touch, before it dispatches the button click.
      if (tabbing.current && !event.currentTarget.contains(event.relatedTarget)) onDismiss()
      tabbing.current = false
    }}>
    <div className="detailing-defect-heading">
      <h4 id={title}>Тип дефекта</h4>
      <button type="button" className="icon-btn sm" aria-label="Закрыть выбор типа дефекта" onClick={dismiss}><Icon name="close" size={17} /></button>
    </div>
    {Object.entries(defectTypes).map(([type, label]) => <button key={type} type="button" className="detailing-defect-choice"
      onClick={(event) => onChoose(type, event)}>
      <span className="detailing-defect-swatch" data-defect={type} aria-hidden="true" />{label}
    </button>)}
  </div>
}

function DefectPhotos({ endpoint, ids, canRemove, busy, offline, removingId, onRemove }) {
  if (!endpoint || !ids.length) return null
  return <ul className="detailing-defect-photos" aria-label="Фотографии дефекта">
    {ids.map((id, index) => {
      const url = crmApiPath(`${endpoint}/${encodeURIComponent(id)}`)
      return <li key={id}>
        {offline ? <span className="crm-order-photo-unavailable">Фото с сервера</span>
          : <OrderPhotoPreview url={url} name={`дефекта ${index + 1}`} alt={`Фото дефекта ${index + 1}`} hasPreview />}
        {canRemove && <button type="button" disabled={busy} className="icon-btn sm detailing-photo-remove"
          onClick={() => onRemove(id)} aria-label={`Удалить фото дефекта ${index + 1}`}><Icon name="trash" size={13} /></button>}
        {removingId === id && <CrmLoading mode="overlay" label="Удаление фотографии" />}
      </li>
    })}
  </ul>
}

export default function VehicleInspection({ defects = [], onChange, readOnly = false, orderId, draftId, onEnsureDraft, onBusyChange,
  orderVersion, onPhotoDeleted, emptyDefects, overviewActions, showHeading = true, allowCamera = true, offline = false, photoDraft }) {
  const [selectedId, setSelectedId] = useState(null)
  const [typeChoice, setTypeChoice] = useState(null)
  const [uploadDraftId, setUploadDraftId] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const galleryInput = useRef(null)
  const cameraInput = useRef(null)
  const photoTarget = useRef(null)
  const latestDefects = useRef(defects)
  const defectList = useRef(null)
  const editorHeading = useRef(null)
  const editorTrigger = useRef(null)
  const request = useRef(null)
  const keyboardHelp = useId()
  const editorId = useId()
  const marked = defects.map((defect, index) => ({ defect, number: index + 1 }))
  const current = marked.find(({ defect }) => defect.id === selectedId)
  const selected = current?.defect
  const endpoint = inspectionPhotoEndpoint(orderId, draftId || uploadDraftId)
  const { removingId, removePhoto, removeError, clearRemoveError } = useIntakePhotoRemoval({
    endpoint, orderId, orderVersion, onBusyChange,
    onPhotoDeleted(result) {
      void photoDraft?.forgetServerPhoto(result.photoId).catch((reason) => setError(reason.message))
      if (onPhotoDeleted) onPhotoDeleted(result)
      else onChange(withoutDetailingPhoto(defects, result.photoId))
    },
  })
  const busy = uploading || Boolean(removingId || photoDraft?.busy)
  const localCapture = photoDraft && !photoDraft.error
  const canAttach = !readOnly && (localCapture ? photoDraft.ready : Boolean(endpoint || onEnsureDraft))
  const canRemove = !readOnly && !offline && Boolean(endpoint) && (!orderId || Boolean(orderVersion))
  const showPicker = !offline || Boolean(localCapture)
  const nearLimit = defects.length >= maxDefectCount
  const stagedCount = (id) => photoDraft?.photos.filter((photo) => photo.defectId === id && !photo.photoId).length ?? 0
  const photoCount = (defect) => (defect.photoIds?.length ?? 0) + stagedCount(defect.id)
  const localPhotoIds = offline && photoDraft ? new Set(photoDraft.photos.map(({ photoId }) => photoId)) : null

  useEffect(() => () => request.current?.abort(), [])
  useLayoutEffect(() => { latestDefects.current = defects }, [defects])
  useEffect(() => {
    const list = defectList.current
    const active = list?.querySelector('[aria-expanded="true"]')
    if (!active) return
    const activeBounds = active.getBoundingClientRect()
    const listBounds = list.getBoundingClientRect()
    const below = activeBounds.bottom - listBounds.bottom
    const above = activeBounds.top - listBounds.top
    if (below > 0) list.scrollTop += below
    if (above < 0) list.scrollTop += above
    editorHeading.current?.focus({ preventScroll: true })
    editorHeading.current?.scrollIntoView({ block: 'nearest' })
  }, [selectedId])

  function selectDefect(id, trigger) {
    editorTrigger.current = trigger
    setSelectedId((previous) => previous === id ? null : id)
    setError('')
    setTypeChoice(null)
  }

  function closeEditor() {
    setSelectedId(null)
    editorTrigger.current?.focus({ preventScroll: true })
  }

  function addDefect(zone, point, anchor) {
    if (busy || readOnly || nearLimit) return
    setSelectedId(null)
    setError('')
    setTypeChoice({ zone, point, anchor })
  }

  function chooseType(type, event) {
    if (!typeChoice || readOnly || busy || nearLimit) return
    const defect = { id: intakeId(), zone: typeChoice.zone, ...typeChoice.point, type, note: '', photoIds: [] }
    onChange([...defects, defect])
    setTypeChoice(null)
    const touch = event.nativeEvent.pointerType === 'touch' || (event.detail > 0 && window.matchMedia('(pointer: coarse)').matches)
    if (touch) openPhotoPicker(cameraInput.current, defect)
    else if (event.detail === 0) typeChoice.anchor.focus({ preventScroll: true })
  }

  function updateDefect(defect, update) {
    onChange(defects.map((item) => item.id === defect.id ? { ...item, ...update } : item))
  }

  async function removeDefect() {
    try {
      if (photoDraft) await photoDraft.discardDefect(selected.id)
      onChange(latestDefects.current.filter(({ id }) => id !== selected.id))
      setSelectedId(null)
    } catch (reason) { setError(reason.message) }
  }

  function openPhotoPicker(input, defect) {
    if (!input || !defect || !canAttach || !showPicker || busy || request.current || photoCount(defect) >= maxPhotoCount) return
    photoTarget.current = defect.id
    input.click()
  }

  function clearPhotoTarget() {
    photoTarget.current = null
  }

  async function attachPhoto(event) {
    const input = event.currentTarget
    const [selected] = input.files
    const defectId = photoTarget.current
    clearPhotoTarget()
    input.value = ''
    if (!selected || !defectId || !canAttach || !showPicker || busy || request.current) return
    if (localCapture) {
      setError('')
      try { await photoDraft.add([selected], { defectId }) }
      catch (reason) { setError(reason.message) }
      return
    }

    const controller = new AbortController()
    request.current = controller
    setError('')
    setUploading(true)
    onBusyChange?.(true)
    try {
      const file = await prepareIntakePhoto(selected, controller.signal)
      const targetDraftId = endpoint ? null : await onEnsureDraft()
      const target = endpoint || inspectionPhotoEndpoint(null, targetDraftId)
      if (!target) throw new Error('Не удалось подготовить черновик для фотографии.')
      const fileName = file.name.trim().normalize('NFC').replace(/[/\\:]/g, '_') || 'Фото'
      const name = `Дефект — ${fileName}`.slice(0, 180)
      const body = await photoUploadBody({ file, name, stage: 'intake' })
      if (controller.signal.aborted) return
      const photo = await api(target, { method: 'POST', signal: controller.signal, body })
      if (controller.signal.aborted) return
      if (targetDraftId) setUploadDraftId(targetDraftId)
      onChange(latestDefects.current.map((defect) => defect.id === defectId
        ? { ...defect, photoIds: [...(defect.photoIds ?? []), photo.id] } : defect))
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason.message || 'Не удалось сохранить фотографию.')
    } finally {
      request.current = null
      onBusyChange?.(false)
      if (!controller.signal.aborted) setUploading(false)
    }
  }

  return <section className="detailing-inspection" aria-label="Осмотр кузова">
    {canAttach && <input ref={galleryInput} type="file" accept={imageTypes} hidden onChange={attachPhoto} onCancel={clearPhotoTarget} />}
    {canAttach && allowCamera && <input ref={cameraInput} type="file" accept={imageTypes} capture="environment" hidden
      onChange={attachPhoto} onCancel={clearPhotoTarget} />}
    {showHeading && <header className="detailing-inspection-header">
      <div>
        <h3>Осмотр кузова</h3>
      </div>
      <span className="detailing-inspection-count" aria-live="polite">Дефекты <strong>{defects.length}</strong></span>
    </header>}
    <span className="detailing-inspection-visually-hidden" id={keyboardHelp}>Стрелки перемещают точку. Enter открывает выбор типа дефекта.</span>
    <div className="detailing-inspection-layout">
      <InspectionDiagram marked={marked} typeChoice={typeChoice} keyboardHelp={keyboardHelp} selectedId={selectedId} editorId={editorId}
        onAdd={addDefect} onSelect={selectDefect} blocked={readOnly || busy || nearLimit} busy={busy} uploading={uploading && !current} />
      <div className="detailing-inspection-details">
        {overviewActions}
        <div className="detailing-defect-heading">
          <h4>Отметки осмотра</h4>
          {!showHeading && <span className="detailing-inspection-count" aria-live="polite">{defects.length}</span>}
        </div>
        {marked.length ? <ul ref={defectList} className="detailing-defect-list">
          {marked.map(({ defect, number }) => <li key={defect.id}>
            <button type="button" disabled={busy} aria-expanded={selectedId === defect.id} aria-controls={selectedId === defect.id ? editorId : undefined}
              onClick={(event) => selectDefect(defect.id, event.currentTarget)}>
              <span className="detailing-defect-number" data-defect={defect.type}>{number}</span>
              <span className="detailing-defect-description"><strong>{defectTypes[defect.type]}</strong><small>{zones[defect.zone]}</small></span>
              {photoCount(defect) > 0 && <span className="detailing-defect-photo-count" aria-label={`Фото: ${photoCount(defect)}`}>
                <CameraIcon /> {photoCount(defect)}
              </span>}
              <Icon name={selectedId === defect.id ? 'chevDown' : 'chevRight'} size={14} />
            </button>
          </li>)}
        </ul> : !overviewActions && (emptyDefects || <p className="detailing-defect-empty">Без дефектов</p>)}
        {nearLimit && !readOnly && <p className="detailing-defect-empty" role="status">Достигнут предел отметок для одного наряда.</p>}
        {current && <div className="detailing-defect-editor" id={editorId}>
          <div className="detailing-defect-heading">
            <h4 ref={editorHeading} tabIndex={-1}>{`Отметка № ${current.number}`}</h4>
            <div className="detailing-defect-editor-buttons">
              {!readOnly && <button type="button" className="icon-btn sm" aria-label={`Удалить отметку ${current.number}`} onClick={removeDefect} disabled={busy}>
                <Icon name="trash" size={16} />
              </button>}
              <button type="button" className="icon-btn sm" aria-label="Свернуть отметку" onClick={closeEditor} disabled={busy}>
                <Icon name="close" size={16} />
              </button>
            </div>
          </div>
          {!readOnly && <label className="crm-order-field">
            <span>Тип дефекта</span>
            <CrmSelect value={selected.type} disabled={busy} onChange={(event) => updateDefect(selected, { type: event.target.value })}>
              {Object.entries(defectTypes).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </CrmSelect>
          </label>}
          {readOnly ? selected.note && <p className="detailing-defect-note">{selected.note}</p> :
            <label className="crm-order-field">
              <span>Комментарий</span>
              <textarea value={selected.note} maxLength={maxNoteLength} rows={2} placeholder="Где находится и что видно" disabled={busy}
                onChange={(event) => updateDefect(selected, { note: event.target.value })} />
            </label>}
          <DefectPhotos endpoint={endpoint} ids={(selected.photoIds ?? []).filter((id) => !localPhotoIds?.has(id))}
            canRemove={canRemove} busy={busy} offline={offline}
            removingId={removingId} onRemove={removePhoto} />
          <DetailingDraftPhotos draft={photoDraft} defectId={selected.id} offline={offline}
            readOnly={readOnly} disabled={Boolean(removingId)} onError={setError} />
          {canAttach && <div className="detailing-defect-actions crm-loading-region">
            {allowCamera && <button type="button" className="btn ghost" disabled={!showPicker || busy || photoCount(selected) >= maxPhotoCount}
              onClick={() => openPhotoPicker(cameraInput.current, selected)}><CameraIcon /> Снять фото</button>}
            <button type="button" className="btn ghost" disabled={!showPicker || busy || photoCount(selected) >= maxPhotoCount}
              onClick={() => openPhotoPicker(galleryInput.current, selected)}>
              <Icon name="plus" size={17} /> Загрузить
            </button>
            {(uploading || photoDraft?.busy) && <CrmLoading mode="overlay"
              label={photoDraft ? 'Сохранение фотографии' : 'Загрузка фотографии'} />}
          </div>}
          {canAttach && photoCount(selected) >= maxPhotoCount && <p className="detailing-defect-empty">Добавлено {maxPhotoCount} фото для этой отметки.</p>}
        </div>}
      </div>
    </div>
    {typeChoice && !readOnly && <InspectionTypeChoices choice={typeChoice}
      onChoose={chooseType} onDismiss={() => setTypeChoice(null)} />}
    <CrmErrorNotice message={error} onDismiss={() => setError('')} />
    <CrmErrorNotice message={removeError} onDismiss={clearRemoveError} />
  </section>
}
