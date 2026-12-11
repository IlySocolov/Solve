import { deleteOfflineLocal, getOfflineLocal, putOfflineLocal } from './offlineStorage.js'
import { intakeId } from './detailingIntakeId.js'

const storageKey = scope => ['wash-intake-draft', ...scope]
const orderStorageKey = (scope, orderId) => ['wash-order-edit-draft', ...scope, orderId]
const checkpointKey = key => 'solve:local-draft:' + JSON.stringify(key)
const photoKey = (key, intent, field) => [...key, 'photo', intent, field]
const photoFields = ['vehicle', 'details', 'form']
const photoFiles = new WeakMap()
const writes = new Map()

function readCheckpoint(key) {
  try { return JSON.parse(localStorage.getItem(checkpointKey(key))) } catch { return null }
}

function writeCheckpoint(key, value) {
  try { localStorage.setItem(checkpointKey(key), JSON.stringify(value)) } catch {
    try { localStorage.removeItem(checkpointKey(key)) } catch { /* IndexedDB is the fallback. */ }
  }
}

function enqueueWrite(key, update) {
  const identifier = JSON.stringify(key)
  const previous = writes.get(identifier)
  const write = previous ? previous.then(update, update) : update()
  writes.set(identifier, write)
  const release = () => { if (writes.get(identifier) === write) writes.delete(identifier) }
  void write.then(release, release)
  return write
}

function photoFor(file) {
  let photo = photoFiles.get(file)
  if (!photo) {
    // Keep File metadata and raw bytes independently for WebKit IndexedDB.
    photo = { id: intakeId(), name: file.name, type: file.type, lastModified: file.lastModified,
      bytes: file.arrayBuffer(), stored: new Map() }
    photoFiles.set(file, photo)
  }
  return photo
}

function savePhoto(key, photo) {
  const identifier = JSON.stringify(key)
  let write = photo.stored.get(identifier)
  if (!write) {
    const { stored, ...attachment } = photo
    // The transaction may start behind another photo selected for this field.
    void attachment.bytes.catch(() => {})
    write = enqueueWrite(key, async () => putOfflineLocal(key, { ...attachment, bytes: await attachment.bytes }))
    stored.set(identifier, write)
    void write.catch(() => { stored.delete(identifier) })
  }
  return write
}

function saveDraft(key, draft) {
  const metadata = { ...draft }
  const pendingPhotos = []
  for (const field of photoFields) {
    if (!draft[field]?.photoFile) continue
    const { photoFile, ...plain } = draft[field]
    const photo = photoFor(photoFile)
    metadata[field] = { ...plain, photoId: photo.id }
    pendingPhotos.push(savePhoto(photoKey(key, draft.intent, field), photo))
  }
  // Persist form fields before returning from the input event, including when a reload follows immediately.
  writeCheckpoint(key, { intent: draft.intent, draft: metadata })
  return Promise.all([enqueueWrite(key, () => putOfflineLocal(key, metadata)), ...pendingPhotos])
}

async function readDraft(key) {
  const checkpoint = readCheckpoint(key)
  if (checkpoint && !checkpoint.draft) return null
  const stored = checkpoint ? undefined : await getOfflineLocal(key)
  const metadata = checkpoint?.draft ?? stored
  if (!metadata) return null
  const draft = { ...metadata }
  await Promise.all(photoFields.map(async (field) => {
    if (!metadata[field]) return
    const { photo, photoId, ...plain } = metadata[field]
    const keyForPhoto = photoId && photoKey(key, metadata.intent, field)
    const attachment = keyForPhoto ? await getOfflineLocal(keyForPhoto).catch(() => null) : photo
    draft[field] = plain
    if (!attachment || (photoId && attachment.id !== photoId)) return
    const { bytes, name, type, lastModified, id } = attachment
    const file = new File([bytes], name, { type, lastModified })
    if (id) photoFiles.set(file, { id, name, type, lastModified, bytes: Promise.resolve(bytes),
      stored: new Map([[JSON.stringify(keyForPhoto), Promise.resolve()]]) })
    draft[field].photoFile = file
  }))
  return draft
}

function discardDraft(key, intent) {
  if (!intent) return Promise.resolve()
  const checkpoint = readCheckpoint(key)
  if (!checkpoint || checkpoint.intent === intent) writeCheckpoint(key, { intent, draft: null })
  return enqueueWrite(key, async () => {
    const saved = await getOfflineLocal(key)
    if (saved?.intent === intent) await deleteOfflineLocal(key)
    await Promise.all(photoFields.map(field => {
      const location = photoKey(key, intent, field)
      return enqueueWrite(location, () => deleteOfflineLocal(location))
    }))
    const latest = readCheckpoint(key)
    if (latest?.intent === intent && latest.draft === null) {
      try { localStorage.removeItem(checkpointKey(key)) } catch { /* Storage is unavailable. */ }
    }
  })
}

export const readWashIntakeDraft = (scope) => readDraft(storageKey(scope))
export const storeWashIntakeDraft = (scope, draft) => saveDraft(storageKey(scope), draft)
export const discardWashIntakeDraft = (scope, intent) => discardDraft(storageKey(scope), intent)

export const readWashOrderDraft = (scope, orderId) => readDraft(orderStorageKey(scope, orderId))
export const storeWashOrderDraft = (scope, orderId, draft) => saveDraft(orderStorageKey(scope, orderId), draft)
export const discardWashOrderDraft = (scope, orderId, intent) => discardDraft(orderStorageKey(scope, orderId), intent)

export function snapshotWashIntake(intake, vehicle, services) {
  if (!vehicle && !intake.details) return null
  const { intent, preset, stage, resumeStage, details } = intake
  return { intent, preset, stage: stage === 'paused' ? resumeStage : stage,
    details: washIntakeContactDraft(details), vehicle, services }
}

export function washIntakeContactDraft(details) {
  if (!details) return null
  const { plate, vehicle, clientName, phone, clientNote, client, order, photoFile, vehicleCategoryId } = details
  return { plate, vehicle, clientName, phone, clientNote, photoFile, vehicleCategoryId,
    clientId: client?.id, orderId: order?.id, orderUpdatedAt: order?.updatedAt }
}

export function restoreWashIntakeContact(draft, state) {
  if (!draft) return null
  const { clientId, orderId, orderUpdatedAt, ...fields } = draft
  const client = state.clients.find(({ id }) => id === clientId)
  const current = state.orders.find(({ id }) => id === orderId)
  const order = current && { ...current, updatedAt: orderUpdatedAt ?? current.updatedAt }
  return { ...fields, client, order }
}
