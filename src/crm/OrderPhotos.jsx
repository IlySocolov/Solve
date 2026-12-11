import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import CrmErrorNotice from '../components/CrmErrorNotice.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import CrmSelect from '../components/CrmSelect.jsx'
import Icon from '../components/Icon.jsx'
import { crmApiPath, requestCrm } from './data.js'
import OrderPhotoPreview from './OrderPhotoPreview.jsx'
import { photoUploadBody } from './orderPhotoUpload.js'
import './order-photos.css'

const stageLabels = { intake: 'Приёмка', repair: 'Работа', delivery: 'Выдача' }
const acceptedTypes = 'image/jpeg,image/png,image/webp'
const maxFileBytes = 10 * 1024 * 1024
const timestamp = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Moscow' })
const desktopPointer = '(hover: hover) and (pointer: fine)'

function subscribeToDesktopPointer(listener) {
  const query = window.matchMedia(desktopPointer)
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}

function hasDesktopPointer() {
  return window.matchMedia(desktopPointer).matches
}

function preparePhotoFile(file) {
  if (!acceptedTypes.split(',').includes(file.type) && !/\.(jpe?g|png|webp)$/i.test(file.name)) {
    throw new Error('Выберите фото в формате JPEG, PNG или WebP.')
  }
  if (!file.size || file.size > maxFileBytes) {
    throw new Error('Фотография должна быть непустой и не больше 10 МБ.')
  }
  const name = file.name.trim().normalize('NFC')
  const hasControl = [...name].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
  if (!name || name.length > 180 || /[/\\:]/.test(name) || hasControl) {
    throw new Error('Проверьте имя фотографии. Допускается до 180 символов.')
  }
  return { file, name }
}

function PhotoBatchDialog({ files, bodyParts, busy, error, onAttach, onClose }) {
  const dialog = useRef(null)
  const titleId = useId()
  const [stage, setStage] = useState('')
  const [detail, setDetail] = useState('')

  useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])

  function submit(event) {
    event.preventDefault()
    if (!busy && stage && detail) onAttach(stage, detail === 'whole-car' ? '' : detail.slice('part:'.length))
  }

  return (
    <dialog ref={dialog} className="crm-order-dialog crm-order-layer" aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); event.stopPropagation(); if (!busy) onClose() }}
      onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget && !busy) onClose() }}>
      <form className="crm-order-dialog-inner crm-loading-region" onSubmit={submit}>
        <header className="crm-order-head">
          <h2 id={titleId}>Добавить фотографии</h2>
          <button type="button" className="crm-order-icon crm-order-close" aria-label="Закрыть окно" disabled={busy} onClick={onClose}>
            <Icon name="close" size={20} />
          </button>
        </header>
        <div className="crm-order-scroll crm-order-layer-content crm-order-photo-batch">
          <ul className="crm-order-photo-batch-files" aria-label="Выбранные фотографии">
            {files.map(({ name }, index) => <li key={index}>{name}</li>)}
          </ul>
          <label className="crm-order-field">
            <span>Этап</span>
            <CrmSelect value={stage} onChange={(event) => setStage(event.target.value)} disabled={busy} required autoFocus>
              <option value="" disabled>Выберите этап</option>
              {Object.entries(stageLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </CrmSelect>
          </label>
          <label className="crm-order-field">
            <span>Деталь кузова</span>
            <CrmSelect value={detail} onChange={(event) => setDetail(event.target.value)} disabled={busy} required>
              <option value="" disabled>Выберите деталь</option>
              <option value="whole-car">Весь автомобиль</option>
              {bodyParts.map(({ id, name }) => <option key={id} value={`part:${id}`}>{name}</option>)}
            </CrmSelect>
          </label>
          {error && <p className="crm-order-feedback crm-order-error" role="alert">{error}</p>}
          <div className="crm-order-layer-actions">
            <button type="submit" className="btn solid" disabled={busy || !stage || !detail}>Прикрепить</button>
            <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Отмена</button>
          </div>
        </div>
        {busy && <CrmLoading mode="overlay" label="Сохранение фотографий" />}
      </form>
    </dialog>
  )
}

function QueuedPhotoPreview({ file, preview, name }) {
  const link = useRef(null)
  const image = useRef(null)

  useEffect(() => {
    if (!(file instanceof Blob)) return undefined
    const originalUrl = URL.createObjectURL(file)
    const previewUrl = preview instanceof Blob ? URL.createObjectURL(preview) : originalUrl
    link.current.href = originalUrl
    image.current.src = previewUrl
    return () => {
      URL.revokeObjectURL(originalUrl)
      if (previewUrl !== originalUrl) URL.revokeObjectURL(previewUrl)
    }
  }, [file, preview])

  if (!(file instanceof Blob)) return <span className="crm-order-photo-unavailable">Локальный файл недоступен</span>
  return <a ref={link} className="crm-order-photo-preview" target="_blank" rel="noreferrer" aria-label={`Открыть фото ${name}`}>
    <img ref={image} alt={name} width={320} height={240} loading="lazy" decoding="async" onError={(event) => {
      if (event.currentTarget.src !== link.current.href) event.currentTarget.src = link.current.href
    }} />
  </a>
}

function PhotoDetails({ photo, parts, children }) {
  const part = photo.bodyPartId ? parts.get(photo.bodyPartId) || 'Деталь кузова' : 'Весь автомобиль'
  const created = Date.parse(photo.createdAt)
  return <div>
    <strong>{stageLabels[photo.stage]}</strong>
    <span>{part}</span>
    {Number.isFinite(created) && <time dateTime={photo.createdAt}>{timestamp.format(created)}</time>}
    {photo.uploadedByName && <span>Загрузил · {photo.uploadedByName}</span>}
    {children}
  </div>
}

export default function OrderPhotos({ orderId, draftId, bodyParts = [], readOnly = false, onPhotoAdded, onBusyChange, defaultStage = 'intake',
  offline = false, pendingPhotos = [], onQueuePhoto, onRemoveQueuedPhoto, photoRevision, serviceOrderControls = false,
  photoEndpoint }) {
  const fileInput = useRef(null)
  const cameraInput = useRef(null)
  const uploadRequest = useRef(null)
  const removing = useRef(null)
  const [gallery, setGallery] = useState(null)
  const [stage, setStage] = useState(defaultStage)
  const [bodyPartId, setBodyPartId] = useState('')
  const [filterStage, setFilterStage] = useState('')
  const [filterPart, setFilterPart] = useState('')
  const [batch, setBatch] = useState(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [removingId, setRemovingId] = useState(null)
  const [retry, setRetry] = useState(0)
  const endpoint = photoEndpoint ?? (orderId ? crmApiPath(`/orders/${encodeURIComponent(orderId)}/photos`)
    : draftId ? crmApiPath(`/order-drafts/${encodeURIComponent(draftId)}/photos`) : null)
  const currentGallery = gallery?.endpoint === endpoint ? gallery : null
  const photos = currentGallery?.photos
  const galleryError = offline ? '' : currentGallery?.error
  const parts = new Map(bodyParts.map(({ id, name }) => [id, name]))
  if (serviceOrderControls) {
    let archived = 0
    for (const items of [photos ?? [], pendingPhotos]) {
      for (const { bodyPartId } of items) {
        if (bodyPartId && !parts.has(bodyPartId)) parts.set(bodyPartId, `Архивная деталь ${++archived}`)
      }
    }
  }
  const selectedPartId = filterPart.slice('part:'.length)
  const activePart = filterPart === 'whole-car' || parts.has(selectedPartId) ? filterPart : ''
  const filtering = Boolean(filterStage || activePart)
  const matchesFilter = (photo) => (!filterStage || photo.stage === filterStage) &&
    (!activePart || (activePart === 'whole-car' ? !photo.bodyPartId : photo.bodyPartId === selectedPartId))
  const visiblePhotos = filtering ? photos?.filter(matchesFilter) : photos
  const visiblePendingPhotos = filtering ? pendingPhotos.filter(matchesFilter) : pendingPhotos
  const noMatchingPhotos = filtering && Boolean(pendingPhotos.length || photos?.length) &&
    !visiblePendingPhotos.length && !visiblePhotos?.length
  const canAttach = !readOnly && !busy && !removingId && Boolean(onQueuePhoto || (endpoint && !offline && photos))
  const desktop = useSyncExternalStore(subscribeToDesktopPointer, hasDesktopPointer, () => false)
  const desktopFiles = serviceOrderControls && desktop

  useEffect(() => {
    if (!endpoint || offline) return undefined
    const controller = new AbortController()
    requestCrm(endpoint, { signal: controller.signal })
      .then((photos) => { if (!controller.signal.aborted) setGallery({ endpoint, photos }) })
      .catch((reason) => {
        if (!controller.signal.aborted) setGallery((previous) => ({
          endpoint, photos: previous?.endpoint === endpoint ? previous.photos : undefined, error: reason.message,
        }))
      })
    return () => controller.abort()
  }, [endpoint, offline, retry, photoRevision])

  useEffect(() => () => uploadRequest.current?.abort(), [])

  async function selectFiles(event) {
    const input = event.currentTarget
    const selected = Array.from(input.files)
    input.value = ''
    if (!selected.length || !canAttach || uploadRequest.current) return
    try {
      const files = selected.map(preparePhotoFile)
      setActionError('')
      if (desktopFiles) setBatch(files)
      else await uploadPhotos(files, stage, bodyPartId)
    } catch (reason) {
      setActionError(reason.message)
    }
  }

  async function uploadPhotos(files, selectedStage, selectedPartId) {
    if (!canAttach || uploadRequest.current) return 0
    const controller = new AbortController()
    uploadRequest.current = controller
    setBusy(true)
    onBusyChange?.(true)
    setActionError('')
    let uploaded = 0
    try {
      for (const file of files) {
        if (controller.signal.aborted) break
        const input = { ...file, stage: selectedStage, bodyPartId: selectedPartId || null }
        if (onQueuePhoto) {
          await onQueuePhoto(input)
        } else {
          const body = await photoUploadBody(input)
          if (controller.signal.aborted) break
          const photo = await requestCrm(endpoint, { method: 'POST', signal: controller.signal, body })
          if (controller.signal.aborted) break
          setGallery((previous) => ({ endpoint, photos: [photo, ...(previous?.endpoint === endpoint ? previous.photos ?? [] : [])] }))
          onPhotoAdded?.(photo)
        }
        uploaded += 1
      }
    } catch (reason) {
      if (!controller.signal.aborted && reason.name !== 'AbortError') {
        const message = reason.message || 'Не удалось сохранить фотографию.'
        setActionError(uploaded ? `Прикреплено ${uploaded} из ${files.length}. ${message}` : message)
      }
    } finally {
      if (uploadRequest.current === controller) {
        uploadRequest.current = null
        setBusy(false)
        onBusyChange?.(false)
      }
    }
    return uploaded
  }

  async function attachBatch(selectedStage, selectedPartId) {
    const uploaded = await uploadPhotos(batch, selectedStage, selectedPartId)
    if (uploaded === batch.length) setBatch(null)
    else if (uploaded > 0) setBatch(batch.slice(uploaded))
  }

  function closeBatch() {
    setBatch(null)
    setActionError('')
  }

  function retryGallery() {
    setGallery((previous) => previous?.endpoint === endpoint ? { ...previous, error: '' } : previous)
    setRetry((attempt) => attempt + 1)
  }

  async function removeQueuedPhoto(id) {
    if (!onRemoveQueuedPhoto || removing.current || uploadRequest.current || readOnly) return
    removing.current = id
    setRemovingId(id)
    onBusyChange?.(true)
    setActionError('')
    try {
      await onRemoveQueuedPhoto(id)
    } catch (error) {
      setActionError(error.message || 'Не удалось убрать фотографию из очереди.')
    } finally {
      removing.current = null
      setRemovingId(null)
      onBusyChange?.(false)
    }
  }

  const captureFields = !readOnly && !desktopFiles && <>
    <label className="crm-order-field">
      <span>{serviceOrderControls ? 'Этап съёмки' : 'Этап'}</span>
      <CrmSelect value={stage} onChange={(event) => setStage(event.target.value)} disabled={busy}>
        {Object.entries(stageLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </CrmSelect>
    </label>
    <label className="crm-order-field">
      <span>Деталь</span>
      <CrmSelect value={bodyPartId} onChange={(event) => setBodyPartId(event.target.value)} disabled={busy}>
        <option value="">Весь автомобиль</option>
        {bodyParts.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </CrmSelect>
    </label>
  </>
  const photoButtons = !readOnly && <div className="crm-order-photo-buttons">
    <input ref={fileInput} hidden type="file" accept={acceptedTypes} multiple={desktopFiles} onChange={selectFiles} />
    <button type="button" className="btn ghost" onClick={() => fileInput.current.click()} disabled={!canAttach}>
      <Icon name="plus" size={16} /> Добавить фото
    </button>
    {!desktopFiles && <>
      <input ref={cameraInput} hidden type="file" accept={acceptedTypes} capture="environment" onChange={selectFiles} />
      <button type="button" className="btn ghost" onClick={() => cameraInput.current.click()} disabled={!canAttach}>Снять фото</button>
    </>}
  </div>
  const uploading = busy && !batch && <CrmLoading mode="overlay" label={onQueuePhoto ? 'Сохранение фотографии в очередь' : 'Загрузка фотографии'} />

  return (
    <section className="crm-order-photos" aria-label="Фотографии автомобиля" aria-busy={photoEndpoint && busy || undefined}>
      <h3>Фотографии автомобиля</h3>
      {serviceOrderControls ? <div className="crm-order-photo-workspace-controls crm-loading-region">
        <div className="crm-order-photo-toolbar">
          {photoButtons}
          <div className="crm-order-photo-filters">
            <label className="crm-order-field">
              <span>Этап</span>
              <CrmSelect value={filterStage} onChange={(event) => setFilterStage(event.target.value)}>
                <option value="">Все</option>
                {Object.entries(stageLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </CrmSelect>
            </label>
            <label className="crm-order-field">
              <span>Деталь кузова или салона</span>
              <CrmSelect value={activePart} onChange={(event) => setFilterPart(event.target.value)}>
                <option value="">Все</option>
                <option value="whole-car">Весь автомобиль</option>
                {Array.from(parts, ([id, name]) => <option key={id} value={`part:${id}`}>{name}</option>)}
              </CrmSelect>
            </label>
          </div>
        </div>
        {captureFields && <div className="crm-order-photo-capture-fields">{captureFields}</div>}
        {uploading}
      </div> : !readOnly && <div className="crm-order-photo-controls crm-loading-region">
        {captureFields}
        {photoButtons}
        {uploading}
      </div>}
      {batch && <PhotoBatchDialog files={batch} bodyParts={bodyParts} busy={busy} error={actionError} onAttach={attachBatch} onClose={closeBatch} />}
      {actionError && !batch && <CrmErrorNotice message={actionError} onDismiss={() => setActionError('')} />}
      {galleryError && <div className="crm-order-photo-error">
        <p className="crm-order-feedback crm-order-error" role="alert">{galleryError}</p>
        <button type="button" className="btn ghost" onClick={retryGallery}>Повторить</button>
      </div>}
      {offline && endpoint && <p className="crm-order-note" role="status">Фото с сервера доступны после подключения.</p>}
      {endpoint && !offline && !photos && !galleryError && <CrmLoading label="Загрузка фотографий наряда" />}
      {(!endpoint || photos?.length === 0) && !pendingPhotos.length && !offline && <p className="crm-order-note">Фотографий пока нет.</p>}
      {noMatchingPhotos && <p className="crm-order-note" role="status">По выбранным фильтрам фотографий нет.</p>}
      {(visiblePendingPhotos.length > 0 || Boolean(visiblePhotos?.length)) && <ul className="crm-order-photo-gallery">
        {visiblePendingPhotos.map((photo) => <li key={`queued:${photo.id}`} data-queued={photo.status || 'queued'}>
          <QueuedPhotoPreview file={photo.file} preview={photo.preview} name={photo.name} />
          <PhotoDetails photo={photo} parts={parts}>
            <small className="crm-order-photo-queued-status">{photo.status === 'syncing' ? 'Отправляется' : photo.status === 'failed' ? 'Не отправлено' : 'Ожидает синхронизации'}</small>
            {photo.error && <small className="crm-order-photo-queued-error">{photo.error}</small>}
            {onRemoveQueuedPhoto && !readOnly && photo.status !== 'syncing' && <button type="button" className="btn ghost crm-order-photo-remove"
              disabled={Boolean(removingId)} onClick={() => removeQueuedPhoto(photo.id)}>Убрать из очереди</button>}
          </PhotoDetails>
        </li>)}
        {visiblePhotos?.map((photo) => {
          const url = `${endpoint}/${encodeURIComponent(photo.id)}`
          return <li key={photo.id}>
            {offline ? <span className="crm-order-photo-unavailable">Фото с сервера</span>
              : <OrderPhotoPreview key={url} url={url} hasPreview={photo.hasPreview} name={photo.name} />}
            <PhotoDetails photo={photo} parts={parts} />
          </li>
        })}
      </ul>}
    </section>
  )
}
