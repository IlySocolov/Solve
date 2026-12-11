import { useEffect, useRef, useState } from 'react'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import CrmSelect from '../components/CrmSelect.jsx'
import Icon from '../components/Icon.jsx'
import { detailingGeneralPhotos, detailingPhotoAngles } from '../../shared/detailing-intake.mjs'
import { inspectionChecklistPhotoName } from '../../shared/service-inspection-checklist.mjs'
import { api, crmApiPath } from './data.js'
import DetailingDraftPhotos from './DetailingDraftPhotos.jsx'
import OrderPhotoPreview from './OrderPhotoPreview.jsx'
import { photoUploadBody, prepareIntakePhoto } from './orderPhotoUpload.js'
import useIntakePhotoRemoval from './useIntakePhotoRemoval.js'
import './order-photos.css'

const accepted = 'image/*'

export default function DetailingIntakePhotos({ orderId, draftId, defects, onEnsureDraft, onBusyChange, readOnly,
  orderVersion, onPhotoDeleted, offline = false, allowCamera = true, workspaceRevision, checklistPhotoSubjects = [], photoDraft }) {
  const [results, setResults] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [angle, setAngle] = useState(detailingPhotoAngles[0])
  const [retry, setRetry] = useState(0)
  const fileInput = useRef(null)
  const cameraInput = useRef(null)
  const upload = useRef(null)
  const removed = useRef(new Set())
  const busy = uploading || Boolean(photoDraft?.busy)
  const endpoint = orderId ? `/orders/${encodeURIComponent(orderId)}/photos`
    : draftId ? `/order-drafts/${encodeURIComponent(draftId)}/photos` : null
  const { removingId, removePhoto, removeError, clearRemoveError } = useIntakePhotoRemoval({
    endpoint, orderId, orderVersion, onBusyChange,
    onPhotoDeleted(result) {
      removed.current.add(result.photoId)
      setResults((previous) => previous?.endpoint === endpoint
        ? { ...previous, photos: previous.photos?.filter(({ id }) => id !== result.photoId) } : previous)
      void photoDraft?.forgetServerPhoto(result.photoId).catch((reason) => setError(reason.message))
      onPhotoDeleted?.(result)
    },
  })
  const gallery = results?.endpoint === endpoint ? results : null
  const localPhotoIds = offline && photoDraft ? new Set(photoDraft.photos.map(({ photoId }) => photoId)) : null
  const photos = detailingGeneralPhotos(gallery?.photos ?? [], defects).filter(({ id }) => !localPhotoIds?.has(id))
  const localCapture = photoDraft && !photoDraft.error
  const canAttach = !readOnly && (localCapture ? photoDraft.ready : !offline) && !busy && !removingId
  const canRemove = !readOnly && !offline && Boolean(endpoint) && (!orderId || Boolean(orderVersion))
  const galleryLoading = endpoint && !offline && gallery?.attempt !== retry
  const galleryError = !offline && !galleryLoading ? gallery?.error : ''
  const subjects = [...new Set([...detailingPhotoAngles, ...checklistPhotoSubjects])]
  const selectedSubject = subjects.includes(angle) ? angle : detailingPhotoAngles[0]
  const uploadedPhotoIds = photoDraft?.photos.map(({ photoId }) => photoId).filter(Boolean).join(':')

  useEffect(() => {
    if (!endpoint || offline || busy || removingId) return
    const request = new AbortController()
    api(endpoint, { signal: request.signal })
      .then((files) => {
        if (request.signal.aborted) return
        setResults({
          endpoint, attempt: retry,
          photos: files.filter(({ id }) => !removed.current.has(id)),
        })
      })
      .catch((reason) => {
        if (!request.signal.aborted) setResults((previous) => ({
          endpoint, attempt: retry, photos: previous?.endpoint === endpoint ? previous.photos : undefined, error: reason.message,
        }))
      })
    return () => request.abort()
  }, [busy, endpoint, offline, orderVersion, removingId, retry, uploadedPhotoIds, workspaceRevision])

  useEffect(() => () => upload.current?.abort(), [])

  async function addPhotos(event) {
    const input = event.currentTarget
    const files = Array.from(input.files)
    if (!files.length || upload.current || !canAttach) return
    if (localCapture) {
      input.value = ''
      setError('')
      try {
        await photoDraft.add(files, {
          subject: selectedSubject,
          photoName: checklistPhotoSubjects.includes(selectedSubject)
            ? (name) => inspectionChecklistPhotoName(selectedSubject, name) : undefined,
        })
      } catch (reason) { setError(reason.message) }
      return
    }
    const request = new AbortController()
    upload.current = request
    setUploading(true)
    onBusyChange?.(true)
    setError('')
    let path = endpoint
    let imported = 0
    let firstError = ''
    try {
      for (const selected of files) {
        let file
        try { file = await prepareIntakePhoto(selected, request.signal) }
        catch (reason) {
          if (request.signal.aborted) return
          firstError ||= reason.message
          continue
        }
        const fileName = [...file.name.trim()].map((character) => {
          const code = character.codePointAt(0)
          return code < 32 || code === 127 || '/\\:'.includes(character) ? '_' : character
        }).join('').slice(-140)
        const name = checklistPhotoSubjects.includes(selectedSubject) ? inspectionChecklistPhotoName(selectedSubject, fileName)
          : `${selectedSubject} — ${fileName}`
        const body = await photoUploadBody({ file, name, stage: 'intake' })
        if (request.signal.aborted) return
        path ??= `/order-drafts/${encodeURIComponent(await onEnsureDraft())}/photos`
        const saved = await api(path, { method: 'POST', signal: request.signal, body })
        if (request.signal.aborted) return
        imported += 1
        setResults((previous) => ({
          ...(previous?.endpoint === path ? previous : {}),
          endpoint: path, photos: [saved, ...(previous?.endpoint === path ? previous.photos ?? [] : [])],
        }))
      }
    } catch (reason) {
      firstError = reason.message || 'Не удалось сохранить фотографии.'
    } finally {
      input.value = ''
      if (upload.current === request) {
        upload.current = null
        if (!request.signal.aborted) {
          if (firstError) setError(imported ? `Прикреплено ${imported} из ${files.length}. ${firstError}` : firstError)
          setUploading(false)
          onBusyChange?.(false)
        }
      }
    }
  }

  return <section className="crm-order-photos" aria-label="Общие фотографии приёмки">
    {!readOnly && <div className="crm-order-photo-controls detail-photo-add crm-loading-region">
      <label className="crm-order-field"><span>{checklistPhotoSubjects.length ? 'Ракурс или пункт осмотра' : 'Ракурс'}</span>
        <CrmSelect value={selectedSubject} onChange={(event) => setAngle(event.target.value)} disabled={!canAttach}>
          {subjects.map((label) => <option key={label}>{label}</option>)}
        </CrmSelect>
      </label>
      <input ref={fileInput} hidden type="file" accept={accepted} multiple onChange={addPhotos} />
      {allowCamera && <input ref={cameraInput} hidden type="file" accept={accepted} capture="environment" onChange={addPhotos} />}
      <div className="crm-order-photo-buttons">
        <button type="button" className="btn ghost" disabled={!canAttach} onClick={() => fileInput.current.click()}><Icon name="plus" size={17} />Загрузить фото</button>
        {allowCamera && <button type="button" className="btn ghost" disabled={!canAttach}
          onClick={() => cameraInput.current.click()}><Icon name="video" size={17} />Снять фото</button>}
      </div>
      {busy && <CrmLoading mode="overlay" label="Загрузка фотографий" />}
    </div>}
    {error && <div className="crm-order-photo-error">
      <p className="crm-order-feedback crm-order-error" role="alert">{error}</p>
      <button type="button" className="btn ghost" onClick={() => setError('')}>Закрыть</button>
    </div>}
    <CrmErrorNotice message={removeError} onDismiss={clearRemoveError} />
    {galleryError && <div className="crm-order-photo-error">
      <p className="crm-order-feedback crm-order-error" role="alert">{galleryError}</p>
      <button type="button" className="btn ghost" onClick={() => setRetry((value) => value + 1)}>Повторить</button>
    </div>}
    {offline && <p className="crm-order-note" role="status">{localCapture
      ? 'Новые фотографии сохраняются в черновике на устройстве.'
      : 'Загрузка фото доступна после подключения.'}</p>}
    <DetailingDraftPhotos draft={photoDraft} offline={offline} readOnly={readOnly} disabled={Boolean(removingId)} onError={setError} />
    {galleryLoading && !busy && <CrmLoading label="Загрузка фото приёмки" showLabel />}
    {!offline && !galleryLoading && (!endpoint || gallery?.photos) && !photos.length && !busy &&
      !photoDraft?.photos.some((photo) => !photo.defectId && !photo.photoId) &&
      <p className="crm-order-note">Общих фотографий пока нет.</p>}
    {photos.length > 0 && <ul className="crm-order-photo-gallery">
      {photos.map((photo) => {
        const url = crmApiPath(`${endpoint}/${encodeURIComponent(photo.id)}`)
        return <li key={photo.id}>
          {offline ? <span className="crm-order-photo-unavailable">Фото с сервера</span>
            : <OrderPhotoPreview url={url} hasPreview={photo.hasPreview} name={photo.name} />}
          <div className="detail-intake-photo-caption">
            <strong>{photo.name.split(' — ', 1)[0]}</strong>
            {canRemove && <button className="icon-btn sm" type="button" aria-label={`Удалить фото ${photo.name}`}
              disabled={busy || Boolean(removingId)} onClick={() => removePhoto(photo.id)}>
              <Icon name="trash" size={16} />
            </button>}
          </div>
          {removingId === photo.id && <CrmLoading mode="overlay" label="Удаление фотографии" />}
        </li>
      })}
    </ul>}
  </section>
}
