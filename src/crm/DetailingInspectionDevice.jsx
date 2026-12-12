import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import { CameraIcon, InspectionDiagram, InspectionTypeChoices } from '../components/detailing/VehicleInspection.jsx'
import Icon from '../components/Icon.jsx'
import { detailingDefectLimits, detailingDefectTypeLabels, detailingDefectZoneLabels,
  detailingGeneralPhotos, detailingPhotoAngles } from '../../shared/detailing-intake.mjs'
import { inspectionChecklistPhotoName, updateInspectionChecklist } from '../../shared/service-inspection-checklist.mjs'
import { requestCrm } from './data.js'
import { intakeId } from './detailingIntakeId.js'
import { photoUploadBody, prepareIntakePhoto } from './orderPhotoUpload.js'
import ServiceInspectionChecklist from './ServiceInspectionChecklist.jsx'
import { StaffAccessShell, StaffAccessStatus, StaffLoginForm } from './StaffAccessShell.jsx'
import syncWorkspaceKeyboardViewport from './washKeyboardViewport.js'
import './detailing-inspection-device.css'

const waiting = { orderId: null, assignmentId: null }
const noDefects = 'Видимых дефектов нет.'
const inspectionLengthLimit = 4000
const confirmedNoteLimit = inspectionLengthLimit - noDefects.length - 1
const cameraLabel = 'Снять фото автомобиля'
const exteriorPhotoAngles = detailingPhotoAngles.slice(1, 5)

function containInspectionTouchScroll(scroller) {
  if (window.CSS?.supports('overscroll-behavior-y', 'none')) return
  let lastTouch = null

  function rememberTouch(event) {
    lastTouch = event.touches.length === 1 ? event.touches[0] : null
  }

  function clampTouch(event) {
    const previous = lastTouch
    rememberTouch(event)
    if (!lastTouch || !previous || lastTouch.identifier !== previous.identifier || !event.cancelable) return

    const deltaY = lastTouch.clientY - previous.clientY
    if (Math.abs(deltaY) <= Math.abs(lastTouch.clientX - previous.clientX)) return

    const field = event.target instanceof Element ? event.target.closest('textarea') : null
    if (field && field === document.activeElement && field.selectionStart !== field.selectionEnd) return
    const canScroll = (area) => deltaY > 0 ? area.scrollTop > .5 : area.scrollTop + area.clientHeight + .5 < area.scrollHeight
    if (canScroll(scroller) || (field && canScroll(field))) return
    event.preventDefault()
  }

  scroller.addEventListener('touchstart', rememberTouch, { passive: true })
  scroller.addEventListener('touchmove', clampTouch, { passive: false })
  return () => {
    scroller.removeEventListener('touchstart', rememberTouch)
    scroller.removeEventListener('touchmove', clampTouch)
  }
}

function assignmentOf({ orderId, assignmentId }) {
  return orderId && assignmentId ? `${orderId}:${assignmentId}` : ''
}

function inspectionParts(inspection) {
  const lines = inspection.split('\n')
  return { note: lines.filter((line) => line !== noDefects).join('\n'), confirmed: lines.includes(noDefects) }
}

function inspectionWithConfirmation(note, confirmed) {
  return confirmed ? [note, noDefects].filter(Boolean).join('\n') : note
}

function applyInspectionEdits(snapshot, edits) {
  let detailDefects = snapshot.detailDefects ?? []
  let inspection = snapshot.inspection ?? ''
  let inspectionChecklist = snapshot.inspectionChecklist ?? []
  for (const edit of edits) {
    if (edit.kind === 'confirm') {
      inspection = inspectionWithConfirmation(inspectionParts(inspection).note, edit.value && !detailDefects.length)
    } else if (edit.kind === 'inspection-note') {
      inspection = inspectionWithConfirmation(edit.value, inspectionParts(inspection).confirmed)
    } else if (edit.kind === 'checklist' || edit.kind === 'checklist-note') {
      inspectionChecklist = updateInspectionChecklist(inspectionChecklist, edit.item, edit.result)
    } else if (edit.kind === 'add') {
      if (!detailDefects.some(({ id }) => id === edit.defect.id)) detailDefects = [...detailDefects, edit.defect]
      inspection = inspectionParts(inspection).note
    } else if (edit.kind === 'remove') {
      detailDefects = detailDefects.filter(({ id }) => id !== edit.id)
    } else {
      detailDefects = detailDefects.map((defect) => {
        if (defect.id !== edit.id) return defect
        if (edit.kind === 'note') return { ...defect, note: edit.value }
        return { ...defect, photoIds: Array.from(new Set([...defect.photoIds, edit.photoId])) }
      })
    }
  }
  return { detailDefects, inspection, inspectionChecklist }
}

function useDeviceConnection(endpoint, phase, onSnapshot, onSessionClosed) {
  const [connected, setConnected] = useState(false)
  const [connectionError, setConnectionError] = useState('')
  const reload = useRef(null)

  useEffect(() => {
    if (phase !== 'checking' && phase !== 'authorized') return
    let active = true
    let read = null
    let streamReady = false
    let stream = null

    function receive(snapshot) {
      if (!active) return
      setConnected(true)
      setConnectionError('')
      onSnapshot(snapshot)
    }

    function stopSession(status) {
      stream?.close()
      streamReady = false
      onSessionClosed(status)
    }

    async function refresh() {
      if (!active || read) return
      const request = new AbortController()
      read = request
      try {
        const snapshot = await requestCrm(`${endpoint}/current`, { signal: request.signal, cache: 'no-store' })
        if (!request.signal.aborted) receive(snapshot)
      } catch (reason) {
        if (!active || request.signal.aborted || streamReady) return
        if ([401, 403, 404].includes(reason.status)) stopSession(reason.status)
        else {
          setConnected(false)
          setConnectionError(reason.message)
        }
      } finally {
        if (read === request) read = null
      }
    }

    function disconnected() {
      setConnected(false)
      streamReady = false
    }

    reload.current = refresh
    if (phase === 'authorized' && typeof EventSource === 'function') {
      stream = new EventSource(`${endpoint}/stream`)
      stream.addEventListener('inspection', ({ data }) => {
        try {
          const snapshot = JSON.parse(data)
          streamReady = true
          read?.abort()
          read = null
          receive(snapshot)
        } catch { /* The direct snapshot remains available if an event was interrupted. */ }
      })
      stream.onerror = () => {
        streamReady = false
        void refresh()
      }
    }
    void refresh()
    const timer = window.setInterval(() => { if (!streamReady) void refresh() }, 1500)
    function onVisibility() { if (document.visibilityState === 'visible') void refresh() }
    window.addEventListener('online', refresh)
    window.addEventListener('offline', disconnected)
    window.addEventListener('pageshow', refresh)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      active = false
      reload.current = null
      read?.abort()
      stream?.close()
      window.clearInterval(timer)
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', disconnected)
      window.removeEventListener('pageshow', refresh)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [endpoint, onSessionClosed, onSnapshot, phase])

  return { connected, connectionError, refresh: () => { void reload.current?.() } }
}

function DevicePhotos({ endpoint, assignmentId, photos, label }) {
  if (!photos.length) return null
  const query = `assignmentId=${encodeURIComponent(assignmentId)}`
  return <ul className="inspection-device-photos" aria-label={label}>
    {photos.map(({ id, name }) => {
      const url = `${endpoint}/${encodeURIComponent(id)}?${query}`
      return <li key={id}><a href={url} target="_blank" rel="noreferrer" aria-label={name}>
        <img src={`${url}&preview=1`} alt={name} loading="lazy" onError={({ currentTarget }) => {
          if (currentTarget.getAttribute('src') !== url) currentTarget.src = url
        }} />
      </a></li>
    })}
  </ul>
}

function AssignedInspection({ endpoint, snapshot, connected, refresh, onSave, onPhoto, onComplete }) {
  const [pending, setPending] = useState([])
  const [writeError, setWriteError] = useState('')
  const [photoError, setPhotoError] = useState('')
  const [completionError, setCompletionError] = useState('')
  const [completing, setCompleting] = useState(false)
  const [inspectionDraft, setInspectionDraft] = useState(null)
  const [angleChoice, setAngleChoice] = useState('')
  const [selectedId, setSelectedId] = useState(null)
  const [typeChoice, setTypeChoice] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [writeAttempt, setWriteAttempt] = useState(0)
  const write = useRef(null)
  const upload = useRef(null)
  const transfer = useRef(false)
  const camera = useRef(null)
  const gallery = useRef(null)
  const angleTrigger = useRef(null)
  const cameraTarget = useRef(null)
  const galleryTarget = useRef(null)
  const report = useId()
  const instructions = useId()
  const editor = useId()
  const angles = useId()
  const confirmationHint = useId()
  const { orderId, assignmentId } = snapshot
  const { inspection, detailDefects, inspectionChecklist } = applyInspectionEdits(snapshot, pending)
  const marked = detailDefects.map((defect, index) => ({ defect, number: index + 1 }))
  const photosById = new Map((snapshot.inspectionPhotos ?? []).map((photo) => [photo.id, photo]))
  const overallPhotos = detailingGeneralPhotos(Array.from(photosById.values()), detailDefects)
  const photoEndpoint = `${endpoint}/orders/${encodeURIComponent(orderId)}/photos`
  const canShoot = connected && !uploading && !completing
  const checklistPhotoSubjects = inspectionChecklist.filter(({ status }) => status === 'issue').map(({ label }) => label)
  const photoSubjects = [...new Set([...exteriorPhotoAngles, ...checklistPhotoSubjects])]

  function queue(edit) {
    setPending((previous) => [...previous, edit])
    setWriteError('')
  }

  useEffect(() => () => {
    write.current?.abort()
    upload.current?.abort()
  }, [])

  useEffect(() => {
    if (!pending.length && !uploading && !completing) return
    function warn(event) { event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [completing, pending.length, uploading])

  const flush = useEffectEvent(async () => {
    if (write.current || !pending.length || writeError?.status || !connected) return
    const request = new AbortController()
    const edits = pending
    write.current = request

    function save(base) {
      const { inspection, detailDefects, inspectionChecklist } = applyInspectionEdits(base, edits)
      return requestCrm(`${endpoint}/current`, {
        method: 'PATCH', signal: request.signal,
        body: {
          orderId, assignmentId, expectedUpdatedAt: base.expectedUpdatedAt, inspection, detailDefects,
          ...(edits.some(({ kind }) => kind === 'checklist' || kind === 'checklist-note') && { inspectionChecklist }),
        },
      })
    }

    try {
      let saved
      try { saved = await save(snapshot) }
      catch (reason) {
        if (reason.status !== 409) throw reason
        const current = await requestCrm(`${endpoint}/current`, { signal: request.signal, cache: 'no-store' })
        if (assignmentOf(current) !== assignmentOf(snapshot)) {
          refresh()
          return
        }
        saved = await save(current)
      }
      if (request.signal.aborted) return
      onSave(saved)
      setPending((previous) => previous.slice(edits.length))
      setWriteError('')
    } catch (reason) {
      if (request.signal.aborted) return
      setWriteError(reason)
      setCompleting(false)
      refresh()
    } finally {
      if (!request.signal.aborted) setWriteAttempt((previous) => previous + 1)
      write.current = null
    }
  })

  useEffect(() => {
    if (!connected || !pending.length || writeError?.status) return
    const textEdit = ['note', 'inspection-note', 'checklist-note'].includes(pending.at(-1)?.kind)
    const timer = window.setTimeout(flush, completing ? 0 : writeError ? 1600 : textEdit ? 850 : 260)
    return () => window.clearTimeout(timer)
  }, [completing, connected, pending, writeError, writeAttempt])

  const finish = useEffectEvent(async () => {
    if (transfer.current || write.current || upload.current) return
    transfer.current = true
    try { await onComplete(snapshot) }
    catch (reason) {
      setCompletionError(reason.message)
      setCompleting(false)
      refresh()
    } finally { transfer.current = false }
  })

  useEffect(() => {
    if (!completing || !connected || pending.length || uploading || writeError || photoError) return
    const timer = window.setTimeout(finish, 0)
    return () => window.clearTimeout(timer)
  }, [completing, connected, pending.length, photoError, uploading, writeAttempt, writeError])

  function requestCompletion() {
    if (!connected || completing || writeError || photoError) return
    setCompletionError('')
    setTypeChoice(null)
    setAngleChoice('')
    setCompleting(true)
  }

  function openPhotoInput(mode, { id = null, angle = '' }) {
    if (!canShoot) return
    const target = mode === 'camera' ? cameraTarget : galleryTarget
    const input = mode === 'camera' ? camera : gallery
    target.current = { id, angle }
    input.current?.click()
  }

  function chooseType(type, event) {
    const { zone, point } = typeChoice
    const id = intakeId()
    queue({ kind: 'add', defect: { id, zone, ...point, type, note: '', photoIds: [] } })
    setTypeChoice(null)
    setSelectedId(null)
    if (event.detail > 0) openPhotoInput('camera', { id })
    else setSelectedId(id)
  }

  function chooseAngle(mode, event) {
    angleTrigger.current = event.currentTarget
    setAngleChoice((previous) => previous === mode ? '' : mode)
  }

  async function addPhoto(event, target) {
    const input = event.currentTarget
    const file = input.files[0]
    const selection = target.current
    input.value = ''
    target.current = null
    if (!file || !selection || upload.current) return
    const { id, angle } = selection
    if (!connected) {
      setPhotoError('Нет связи. Подключитесь к сети и выберите фото ещё раз.')
      setCompleting(false)
      return
    }
    const defect = detailDefects.find((item) => item.id === id)
    if (id && (!defect || defect.photoIds.length >= detailingDefectLimits.photos)) return
    const request = new AbortController()
    upload.current = request
    setUploading(true)
    setPhotoError('')
    try {
      const prepared = await prepareIntakePhoto(file, request.signal)
      const fileName = [...prepared.name].map((character) => {
        const code = character.codePointAt(0)
        return code < 32 || code === 127 || '/\\:'.includes(character) ? '_' : character
      }).join('').slice(-130) || 'фото.jpg'
      const name = checklistPhotoSubjects.includes(angle) ? inspectionChecklistPhotoName(angle, fileName)
        : `${id ? 'Дефект' : angle} — ${fileName}`
      const body = await photoUploadBody({ file: prepared, name, stage: 'intake' })
      const photo = await requestCrm(photoEndpoint, { method: 'POST', signal: request.signal, body: { ...body, assignmentId } })
      if (request.signal.aborted) return
      onPhoto(assignmentOf(snapshot), photo)
      if (id) queue({ kind: 'attach', id, photoId: photo.id })
      refresh()
    } catch (reason) {
      if (request.signal.aborted) return
      setPhotoError(reason.message)
      setCompleting(false)
      refresh()
    } finally {
      upload.current = null
      if (!request.signal.aborted) setUploading(false)
    }
  }

  function showDefect(id) {
    setSelectedId(id)
    window.requestAnimationFrame(() => { document.getElementById(editor)?.scrollIntoView({ block: 'nearest' }) })
  }

  const limitReached = detailDefects.length >= detailingDefectLimits.defects
  const { note: inspectionNote, confirmed: confirmedNoDefects } = inspectionParts(inspection)
  const confirmationFits = confirmedNoDefects || inspectionNote.length <= confirmedNoteLimit
  const status = !connected ? 'Нет связи' : writeError ? 'Изменения не сохранены' :
    uploading ? 'Отправляем фото…' : pending.length ? 'Сохраняем изменения…' :
      completing ? 'Передаём осмотр…' : 'Изменения сохранены'

  return <main className="inspection-device-assigned detailing-inspection" data-inspection-state="assigned">
    <div className="inspection-device-vehicle">
      <div><h1>{snapshot.model || snapshot.plate || 'Осмотр автомобиля'}</h1>
        <p>{[snapshot.model && snapshot.plate, snapshot.orderNumber && `Наряд № ${snapshot.orderNumber}`].filter(Boolean).join(' · ')}</p></div>
      <span className="inspection-device-status" role="status" data-connected={connected}>{status}</span>
    </div>
    {(writeError || photoError) && <div className="inspection-device-error" role="alert">
      {writeError && <p>{writeError.message} <button type="button" className="btn" disabled={!connected} onClick={() => {
        setWriteError('')
        setWriteAttempt((previous) => previous + 1)
      }}>Повторить</button></p>}
      {photoError && <p>{photoError}</p>}
    </div>}
    {snapshot.inspectionChecklistItems && <ServiceInspectionChecklist items={snapshot.inspectionChecklistItems}
      checklist={inspectionChecklist} disabled={completing} onChange={(item, result) => queue({
        kind: result && item.status === result.status ? 'checklist-note' : 'checklist', item, result,
      })} />}
    <p className="inspection-device-sr-only" id={instructions}>Стрелки перемещают точку, Enter отмечает её на схеме.</p>
    <InspectionDiagram marked={marked} typeChoice={typeChoice} selectedId={selectedId} editorId={editor} keyboardHelp={instructions}
      onAdd={(zone, point, anchor) => setTypeChoice({ zone, point, anchor })} onSelect={showDefect} blocked={limitReached || completing} />
    {typeChoice && <InspectionTypeChoices choice={typeChoice} onChoose={chooseType} onDismiss={() => setTypeChoice(null)} />}
    <input type="file" accept="image/*" capture="environment" ref={camera} data-inspection-camera hidden
      onChange={(event) => { void addPhoto(event, cameraTarget) }} />
    <input type="file" accept="image/*" ref={gallery} data-inspection-gallery hidden
      onChange={(event) => { void addPhoto(event, galleryTarget) }} />
    <section className="inspection-device-section" aria-labelledby={report}>
      <div className="inspection-device-section-heading"><h2 id={report}>Дефекты</h2>
        {!detailDefects.length && <button className="btn ghost" type="button" disabled={completing || !confirmationFits}
          aria-pressed={confirmedNoDefects} aria-describedby={!confirmationFits ? confirmationHint : undefined}
          onClick={() => queue({ kind: 'confirm', value: !confirmedNoDefects })}>Без дефектов</button>}
      </div>
      {limitReached && <p className="inspection-device-muted">Достигнут предел отметок.</p>}
      {!detailDefects.length && <p className="inspection-device-muted">{confirmedNoDefects ? noDefects : 'Дефекты не отмечены.'}</p>}
      {marked.map(({ defect, number }) => {
        const expanded = selectedId === defect.id
        const canAttach = canShoot && defect.photoIds.length < detailingDefectLimits.photos
        return <article className="inspection-device-defect" key={defect.id}>
          <button type="button" className="inspection-device-defect-toggle" aria-expanded={expanded} aria-controls={expanded ? editor : undefined}
            onClick={() => expanded ? setSelectedId(null) : showDefect(defect.id)}>
            <span className="detailing-defect-swatch" data-defect={defect.type}>{number}</span>
            <span><strong>{detailingDefectTypeLabels[defect.type]}</strong><small>{detailingDefectZoneLabels[defect.zone]}</small></span>
            {defect.photoIds.length > 0 && <span className="inspection-device-photo-count"><CameraIcon />{defect.photoIds.length}</span>}
            <span className="inspection-device-caret" aria-hidden="true" />
          </button>
          {expanded && <div id={editor} className="inspection-device-defect-editor">
            <label>Комментарий <textarea rows={2} maxLength={detailingDefectLimits.noteLength} value={defect.note} readOnly={completing}
              onChange={(event) => queue({ kind: 'note', id: defect.id, value: event.target.value })} /></label>
            <DevicePhotos endpoint={photoEndpoint} assignmentId={assignmentId} label="Фотографии дефекта"
              photos={defect.photoIds.map((id) => photosById.get(id) ?? { id, name: 'Фото дефекта' })} />
            <div className="inspection-device-actions">
              <button type="button" className="btn" disabled={!canAttach} onClick={() => openPhotoInput('camera', { id: defect.id })}><CameraIcon />Снять фото</button>
              <button type="button" className="btn" disabled={!canAttach} onClick={() => openPhotoInput('gallery', { id: defect.id })}>Выбрать фото</button>
              <button type="button" className="btn" disabled={uploading || completing} onClick={() => {
                queue({ kind: 'remove', id: defect.id })
                setSelectedId(null)
              }} aria-label="Удалить отметку"><Icon name="trash" size={17} /></button>
            </div>
          </div>}
        </article>
      })}
    </section>
    <section className="inspection-device-section">
      <label>Заметка по осмотру <textarea rows={3} maxLength={confirmedNoDefects ? confirmedNoteLimit : inspectionLengthLimit}
        value={inspectionDraft ?? inspectionNote} readOnly={completing} placeholder="Комплектность, особенности кузова или салона"
        onChange={(event) => {
          const value = event.target.value
          setInspectionDraft(value)
          queue({ kind: 'inspection-note', value })
        }} onBlur={() => setInspectionDraft(null)} /></label>
      {!detailDefects.length && !confirmationFits && <p id={confirmationHint} className="inspection-device-muted">
        Сократите заметку, чтобы добавить отметку «Без дефектов».
      </p>}
    </section>
    <section className="inspection-device-section" aria-label="Фотографии автомобиля">
      <div className="inspection-device-section-heading"><h2>Фотографии автомобиля</h2></div>
      <DevicePhotos endpoint={photoEndpoint} assignmentId={assignmentId} label="Общие фотографии" photos={overallPhotos} />
      <div className="inspection-device-actions">
        <button type="button" className="btn ghost" disabled={!canShoot} aria-expanded={angleChoice === 'camera'} aria-controls={angleChoice ? angles : undefined}
          onClick={(event) => chooseAngle('camera', event)}><CameraIcon />{cameraLabel}</button>
        <button type="button" className="btn" disabled={!canShoot} aria-expanded={angleChoice === 'gallery'} aria-controls={angleChoice ? angles : undefined}
          onClick={(event) => chooseAngle('gallery', event)}>Выбрать фото</button>
      </div>
      {angleChoice && <fieldset className="inspection-device-angles" id={angles} onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        setAngleChoice('')
        angleTrigger.current?.focus()
      }}>
        <legend>{checklistPhotoSubjects.length ? 'Ракурс или пункт осмотра' : 'Ракурс фотографии'}</legend>
        {photoSubjects.map((angle) => <button type="button" className="btn" key={angle} disabled={!canShoot} onClick={() => {
          openPhotoInput(angleChoice, { angle })
          setAngleChoice('')
        }}>{angle}</button>)}
      </fieldset>}
    </section>
    <footer className="inspection-device-completion">
      {completionError && <p className="inspection-device-error" role="alert">{completionError}</p>}
      <button type="button" className="btn solid" disabled={!connected || completing || Boolean(writeError) || Boolean(photoError)} onClick={requestCompletion}>
        {completing ? 'Передаём осмотр…' : 'Передать осмотр'}
      </button>
    </footer>
  </main>
}

export default function DetailingInspectionDevice({ apiBase, loginEmployee, branchLink, branchEnterprise = 'detailing', loginLanguage, loginLabels }) {
  const endpoint = `${apiBase}/inspection-device`
  const [phase, setPhase] = useState('checking')
  const [snapshot, setSnapshot] = useState(waiting)
  const [authError, setAuthError] = useState('')
  const [busy, setBusy] = useState(false)
  const [deliveryNotice, setDeliveryNotice] = useState('')
  const completedAssignment = useRef('')
  const shell = useRef(null)
  const scroll = useRef(null)

  useEffect(() => {
    if (phase !== 'authorized') return
    const viewport = window.visualViewport
    const restoreKeyboard = viewport && syncWorkspaceKeyboardViewport(shell.current, scroll.current, viewport, { insetProperty: null })
    const releaseScroll = containInspectionTouchScroll(scroll.current)
    return () => {
      restoreKeyboard?.()
      releaseScroll?.()
    }
  }, [phase])

  const acceptSnapshot = useCallback((remote) => {
    const assignment = assignmentOf(remote)
    if (assignment && assignment === completedAssignment.current) return
    if (assignment) setDeliveryNotice('')
    setPhase('authorized')
    setSnapshot((previous) => {
      if (assignmentOf(previous) === assignmentOf(remote) && previous.expectedUpdatedAt > remote.expectedUpdatedAt) return previous
      return remote
    })
  }, [])

  const endSession = useCallback((status = 401) => {
    setPhase(status === 401 ? 'login' : 'denied')
    setSnapshot(waiting)
    setDeliveryNotice('')
    setAuthError('')
    completedAssignment.current = ''
  }, [])

  function acceptWrite(remote) {
    setSnapshot((previous) => assignmentOf(previous) === assignmentOf(remote) &&
      !(previous.expectedUpdatedAt > remote.expectedUpdatedAt) ? remote : previous)
  }

  function acceptPhoto(assignment, photo) {
    setSnapshot((previous) => assignmentOf(previous) === assignment
      ? { ...previous, inspectionPhotos: [photo, ...(previous.inspectionPhotos ?? []).filter(({ id }) => id !== photo.id)] }
      : previous)
  }

  const { connected, connectionError, refresh } = useDeviceConnection(endpoint, phase, acceptSnapshot, endSession)

  function retrySession() {
    setAuthError('')
    if (phase === 'checking') refresh()
    else setPhase('checking')
  }

  async function completeInspection({ orderId, assignmentId, expectedUpdatedAt }) {
    const assignment = assignmentOf({ orderId, assignmentId })
    const send = () => requestCrm(`${endpoint}/complete`, { method: 'POST', body: { orderId, assignmentId, expectedUpdatedAt } })
    try { await send() }
    catch (reason) {
      if (reason.status) throw reason
      await send()
    }
    completedAssignment.current = assignment
    setDeliveryNotice('Осмотр передан')
    setSnapshot((previous) => assignmentOf(previous) === assignment ? waiting : previous)
    refresh()
  }

  async function login(event) {
    event.preventDefault()
    if (busy) return
    const { phone, password } = Object.fromEntries(new FormData(event.currentTarget))
    setAuthError('')
    setBusy(true)
    try {
      if (loginEmployee && /^\d{6}$/.test(password)) {
        await loginEmployee(phone.trim(), password)
        return
      }
      const result = await requestCrm(`${endpoint}/login`, { method: 'POST', body: { phone: phone.trim(), password } })
      acceptSnapshot(Object.hasOwn(result, 'orderId') ? result : waiting)
    } catch (reason) {
      if (reason.status === 403 || reason.status === 404) endSession(reason.status)
      else setAuthError(reason.status === 401 ? loginLabels?.invalidCredentials ?? 'Неверный номер телефона или пароль.'
        : loginLabels?.sessionError ?? reason.message)
    }
    finally { setBusy(false) }
  }

  async function logout() {
    setBusy(true)
    setAuthError('')
    try {
      await requestCrm(`${endpoint}/logout`, { method: 'POST' })
      endSession()
    } catch (reason) {
      if (reason.status === 401) endSession()
      else setAuthError(reason.message)
    } finally { setBusy(false) }
  }

  const assignment = assignmentOf(snapshot)
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
  }, [assignment, phase])

  if (phase !== 'authorized') {
    const status = phase === 'checking' && connectionError ? 'offline' : phase
    return <StaffAccessShell title={status === 'login' ? loginLabels?.loginTitle ?? 'Вход' : loginLabels?.staffAccount ?? 'Кабинет исполнителя'}
      state={status} lang={loginLanguage} brandLabel={loginLabels?.employee}
      data-inspection-state={phase} updateBlocked={status === 'checking' || busy}>
      {status === 'login' ? <StaffLoginForm busy={busy} error={authError} onSubmit={login} labels={loginLabels} />
        : <StaffAccessStatus status={status} onRetry={retrySession} labels={loginLabels} />}
      {branchLink}
    </StaffAccessShell>
  }

  return <div ref={shell} className="app crm-app inspection-device" data-enterprise="service" data-branch-type={branchEnterprise} data-theme="dark">
    <header className="inspection-device-topbar">
      <div className="crm-service-brand">
        <img className="crm-service-brand-logo" alt="SOLVE" src="/brand/solve-logo-dark.svg" />
        <span className="crm-service-branch-type">Осмотр</span>
      </div>
      <button className="btn" type="button" disabled={busy || !connected} onClick={() => { void logout() }}>Выйти</button>
    </header>
    <div ref={scroll} className="inspection-device-scroll">
      {authError && <p className="inspection-device-error" role="alert">{authError}</p>}
      {assignment ? <AssignedInspection key={assignment} endpoint={endpoint} snapshot={snapshot}
        connected={connected} refresh={refresh} onSave={acceptWrite} onPhoto={acceptPhoto} onComplete={completeInspection} /> : <main className="inspection-device-center" data-inspection-state="waiting">
        <Icon name="file" size={32} />
        {deliveryNotice && <span className="crm-badge green inspection-transfer-status" role="status">
          <Icon name="check" size={17} />{deliveryNotice}
        </span>}
        <h1>Ждём автомобиль</h1><p>Передайте схему осмотра из заказ-наряда на ПК.</p>
        {!connected && <span role="status">Подключаемся…</span>}
      </main>}
    </div>
  </div>
}
