import { useEffect, useRef, useState } from 'react'
import { api } from './data.js'
import { intakeId } from './detailingIntakeId.js'
import { offlineOperations, putOfflineOperation, removeOfflineOperation } from './offlineStorage.js'
import { photoUploadBody, prepareIntakePhoto } from './orderPhotoUpload.js'

const noPhotos = []
const maxSourceBytes = 25 * 1024 * 1024

function restoreFile({ bytes, fileName, fileType, lastModified }) {
  return new File([bytes], fileName, { type: fileType, lastModified })
}

function photoBytes(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error('Не удалось прочитать фотографию с устройства.'))
    reader.onabort = reader.onerror
    reader.readAsArrayBuffer(file)
  })
}

function safeFileName(fileName) {
  return [...fileName.trim().normalize('NFC')].map((character) => {
    const code = character.codePointAt(0)
    return code < 32 || code === 127 || '/\\:'.includes(character) ? '_' : character
  }).join('').slice(-140) || 'Фото'
}

export default function useDetailingPhotoDraft({ recoveryScope, recoveryId, recoveryUserId, orderId, offline,
  onEnsureDraft, onCheckpoint, onDefectPhotoSaved }) {
  const scope = recoveryScope && recoveryId && recoveryUserId
    ? JSON.stringify(['detail-photo-draft-v1', recoveryScope, recoveryId]) : ''
  const [model, setModel] = useState(null)
  const [workingScope, setWorkingScope] = useState('')
  const active = useRef(null)
  const linked = useRef(new Set())
  const result = model?.scope === scope ? model : null
  const photos = result?.photos ?? noPhotos
  const busy = Boolean(scope && workingScope === scope)

  useEffect(() => {
    if (!scope) return
    let open = true
    offlineOperations(scope).then((entries) => {
      if (open) setModel({ scope, photos: entries.sort((a, b) => a.createdAt.localeCompare(b.createdAt)), error: '' })
    }).catch(() => {
      if (open) setModel({ scope, photos: [], error: 'Не удалось прочитать фотографии из черновика.' })
    })
    return () => {
      open = false
      if (active.current?.scope === scope) active.current.controller.abort()
    }
  }, [scope])

  useEffect(() => {
    if (!onDefectPhotoSaved) return
    for (const { id, defectId, photoId } of photos) {
      if (!defectId || !photoId || linked.current.has(id)) continue
      linked.current.add(id)
      onDefectPhotoSaved(defectId, photoId)
    }
  }, [onDefectPhotoSaved, photos])

  if (!scope) return null

  async function store(photo) {
    try { await putOfflineOperation(photo) }
    catch (cause) { throw new Error('Не удалось сохранить фотографию на устройстве.', { cause }) }
    setModel((previous) => {
      if (previous?.scope !== scope) return previous
      const exists = previous.photos.some(({ id }) => id === photo.id)
      const photos = exists ? previous.photos.map((entry) => entry.id === photo.id ? photo : entry) : [...previous.photos, photo]
      return { ...previous, photos }
    })
  }

  async function remove(records) {
    if (!records.length) return
    const ids = new Set(records.map(({ id }) => id))
    await Promise.all(records.map(({ id }) => removeOfflineOperation(scope, id)))
    setModel((previous) => previous?.scope === scope
      ? { ...previous, photos: previous.photos.filter(({ id }) => !ids.has(id)) } : previous)
  }

  async function run(action) {
    if (active.current || !result || result.error) return
    const controller = new AbortController()
    const operation = { scope, controller }
    active.current = operation
    setWorkingScope(scope)
    try { return await action(controller.signal) }
    finally {
      if (active.current === operation) {
        active.current = null
        setWorkingScope((current) => current === scope ? '' : current)
      }
    }
  }

  async function upload(original, signal) {
    let photo = original
    try {
      signal.throwIfAborted()
      if (!photo.destination) {
        const file = await prepareIntakePhoto(restoreFile(photo), signal)
        const draftId = orderId ? null : await onEnsureDraft()
        if (!orderId && !draftId) throw new Error('Не удалось подготовить черновик для фотографии.')
        const target = orderId ? { orderId } : { draftId }
        signal.throwIfAborted()
        photo = { ...photo, destination: target, bytes: await photoBytes(file),
          fileName: file.name, fileType: file.type, lastModified: file.lastModified }
        await store(photo)
      }
      const { destination, id, name } = photo
      const prefix = destination.orderId ? '/orders/' + encodeURIComponent(destination.orderId)
        : '/order-drafts/' + encodeURIComponent(destination.draftId)
      const body = await photoUploadBody({ file: restoreFile(photo), name, stage: 'intake' })
      signal.throwIfAborted()
      const saved = await api(prefix + '/photos', { method: 'POST', signal,
        body: { ...body, offlineOperationId: id, offlineUserId: recoveryUserId } })
      if (!saved?.id) throw new Error('Сервер не подтвердил сохранение фотографии.')
      await store({ ...photo, photoId: saved.id, error: '' })
      if (photo.defectId && !signal.aborted && onDefectPhotoSaved) {
        linked.current.add(id)
        onDefectPhotoSaved(photo.defectId, saved.id)
      }
    } catch (reason) {
      if (!signal.aborted) await store({ ...photo, error: reason.message || 'Не удалось отправить фотографию.' })
    }
  }

  function add(files, { subject = '', defectId = null, photoName }) {
    onCheckpoint?.()
    return run(async (signal) => {
      const added = []
      let firstError = ''
      for (const file of files) {
        signal.throwIfAborted()
        try {
          if (!file?.size || file.size > maxSourceBytes) {
            throw new Error('Выберите непустую фотографию размером до 25 МБ.')
          }
          const cleanName = safeFileName(file.name)
          const name = photoName?.(cleanName) ?? `${defectId ? 'Дефект' : subject} — ${cleanName}`.slice(0, 180)
          const photo = { id: intakeId(), scope, subject, defectId, name, createdAt: new Date().toISOString(),
            bytes: await photoBytes(file), fileName: file.name, fileType: file.type, lastModified: file.lastModified }
          await store(photo)
          added.push(photo)
        } catch (reason) {
          firstError ||= reason.message || 'Не удалось сохранить фотографию на устройстве.'
        }
      }
      if (!offline && navigator.onLine) {
        for (const photo of added) await upload(photo, signal)
      }
      if (firstError) throw new Error(firstError)
    })
  }

  function send(id) {
    const photo = photos.find((entry) => entry.id === id && !entry.photoId)
    if (photo && !offline && navigator.onLine) return run((signal) => upload(photo, signal))
  }

  return {
    ready: Boolean(result && !result.error), error: result?.error, busy, photos,
    pendingCount: photos.filter(({ photoId }) => !photoId).length, add, send,
    discard: (id) => remove(photos.filter((photo) => photo.id === id && !photo.photoId)),
    discardDefect: (id) => remove(photos.filter((photo) => photo.defectId === id)),
    forgetServerPhoto: (id) => remove(photos.filter((photo) => photo.photoId === id)),
    clear: async () => remove(await offlineOperations(scope)),
  }
}
