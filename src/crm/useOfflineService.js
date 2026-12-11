import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, requestCrm } from './data.js'
import { intakeId } from './detailingIntakeId.js'
import {
  finishOfflineOperation, getOfflineLocal, offlineOperations, putOfflineLocal,
  putOfflineOperation, removeOfflineOperation, unavailable,
} from './offlineStorage.js'
import { photoUploadBody } from './orderPhotoUpload.js'

const none = []
const localPrefix = 'offline:'
const neutral = { entries: none, drafts: none }
const timeOrder = (a, b) => a.queuedAt - b.queuedAt || a.sequence - b.sequence || a.id.localeCompare(b.id)
let sequence = 0

export function offlineIdentity(scope, userId) {
  return scope && userId ? `${scope}:${userId}` : ''
}

function makeOperation(scope, kind, body, options) {
  const id = options.id || intakeId()
  return { id, scope, kind, body, entityId: options.entityId, draftPhoto: options.draftPhoto,
    queuedAt: Date.now(), sequence: ++sequence, createdAt: new Date().toISOString() }
}

function asClient(operation) {
  const id = localPrefix + operation.id
  return { ...operation.body, id, ownerId: id, plate: operation.body.plate || '', vin: operation.body.vin || '',
    vehicle: operation.body.vehicle || '', orderIds: [], previousPlates: [], updatedAt: operation.createdAt,
    offlinePending: true, offlineError: operation.error }
}

function asBooking(operation) {
  return { ...operation.body, id: localPrefix + operation.id, number: '…', status: 'scheduled',
    items: [], payments: [], total: 0, paid: 0, returned: 0, createdAt: operation.createdAt, updatedAt: operation.createdAt,
    offlinePending: true, offlineError: operation.error }
}

export function overlayOfflineState(state, operations) {
  if (!state) return state
  const bookings = operations.filter((record) => record.kind === 'booking').map(asBooking)
  const clients = operations.filter((record) => record.kind === 'client').map(asClient)
  return bookings.length || clients.length ? { ...state, orders: [...bookings, ...state.orders], clients: [...clients, ...state.clients] } : state
}

function overlayDrafts(drafts, operations) {
  const result = new Map(drafts.map((draft) => [draft.id, draft]))
  for (const operation of operations) {
    if (operation.kind === 'draft') result.set(operation.entityId, { ...operation.body, offlineError: operation.error })
    if (operation.kind === 'deleteDraft') result.delete(operation.entityId)
  }
  return [...result.values()].sort((a, b) => b.savedAt.localeCompare(a.savedAt))
}

async function clientOwner(scope, ownerId) {
  if (!ownerId?.startsWith(localPrefix)) return ownerId
  const result = await getOfflineLocal(['result', scope, ownerId.slice(localPrefix.length)])
  return result?.ownerId || null
}

async function requestOperation(operation, userId, signal) {
  const { scope, kind, body, entityId, draftPhoto } = operation
  const draftPath = `/order-drafts/${encodeURIComponent(entityId)}`
  const marker = { offlineOperationId: operation.id, offlineUserId: userId }
  if (kind === 'deleteDraft') return api(draftPath, { method: 'DELETE', body: marker, signal })
  if (kind === 'draft') {
    const ownerId = await clientOwner(scope, body.form.ownerId)
    return api('/order-drafts', { method: 'POST', body: { ...body, form: { ...body.form, ownerId }, ...marker }, signal })
  }
  if (kind === 'photo') {
    const path = draftPhoto ? draftPath : `/orders/${encodeURIComponent(entityId)}`
    const photo = await photoUploadBody(body)
    return api(path + '/photos', { method: 'POST', body: { ...photo, ...marker }, signal })
  }
  const payload = body.ownerId?.startsWith(localPrefix) ? { ...body, ownerId: await clientOwner(scope, body.ownerId) } : body
  return api(kind === 'booking' ? '/orders' : '/clients', { method: 'POST', body: { ...payload, ...marker }, signal })
}

function canSend(operation, all) {
  const ownerId = operation.kind === 'draft' ? operation.body.form.ownerId : operation.body.ownerId
  const waitingForClient = ownerId?.startsWith(localPrefix) && all.some((entry) => localPrefix + entry.id === ownerId)
  const waitingForDraft = operation.kind === 'photo' && operation.draftPhoto && all.some((entry) =>
    entry.kind === 'draft' && entry.entityId === operation.entityId)
  return !waitingForClient && !waitingForDraft
}

export default function useOfflineService({ stateKey, userId, branchId, role, sessionEndpoint, initiallyOffline, onRefresh, onApplied }) {
  const [model, setModel] = useState(neutral)
  const [connected, setConnected] = useState(() => navigator.onLine && !initiallyOffline)
  const [photoRevision, setPhotoRevision] = useState(0)
  const [uploading, setUploading] = useState(null)
  const channel = useRef(null)
  const syncRef = useRef(null)
  const refreshRef = useRef(onRefresh)
  const appliedRef = useRef(onApplied)
  const connection = useRef(connected)
  const live = useRef(null)
  const refreshQueue = useCallback(async () => {
    if (!stateKey) return
    const [operations, drafts] = await Promise.all([offlineOperations(stateKey), getOfflineLocal(['drafts', stateKey, role])])
    const entries = operations.sort(timeOrder)
    if (live.current?.scope === stateKey) setModel({ entries, drafts: drafts || none })
  }, [role, stateKey])

  useEffect(() => { refreshRef.current = onRefresh }, [onRefresh])
  useEffect(() => { appliedRef.current = onApplied }, [onApplied])

  const noteConnected = useCallback((value) => {
    if (connection.current === value) return
    connection.current = value
    setConnected(value)
  }, [])

  const publish = useCallback(async () => {
    await refreshQueue()
    channel.current?.postMessage('queue')
  }, [refreshQueue])

  const sync = useCallback((readDrafts = false) => {
    const context = live.current
    if (!stateKey || !context?.controller || !navigator.onLine) return Promise.resolve(false)
    if (readDrafts) context.refreshDrafts = true
    if (syncRef.current) return syncRef.current
    if (context.retryAt > Date.now()) return Promise.resolve(false)
    const signal = context.controller.signal
    const retryKey = ['write-retry-at', stateKey]
    async function pauseForRateLimit(error) {
      context.retryAt = Date.now() + (error.retryAfter ?? 30) * 1000
      await putOfflineLocal(retryKey, context.retryAt).catch(() => {})
    }
    async function drain() {
      const entries = (await offlineOperations(stateKey)).sort(timeOrder)
      const pending = entries.filter((operation) => !operation.error)
      if (pending.length) {
        const retryAt = await getOfflineLocal(retryKey)
        if (retryAt > Date.now()) {
          context.retryAt = retryAt
          return false
        }
      }
      if (!pending.length && !context.refreshDrafts && context.checked && connection.current && Date.now() - context.lastCheck < 10_000) return true
      const session = await requestCrm(sessionEndpoint, { signal })
      context.lastCheck = Date.now()
      signal.throwIfAborted()
      const allowed = (branchId ? session.user?.id : session.offlineUserId) === userId && (branchId
        ? session.role === role && session.tenant?.status === 'active' && session.access?.canWrite &&
          session.branches?.some((branch) => branch.id === branchId && branch.status === 'active')
        : session.status === 'active')
      const reconnected = !connection.current
      noteConnected(true)
      if (!allowed) return false
      if (context.refreshDrafts || !context.checked || reconnected || Date.now() - context.lastDraftRead > 60_000) {
        context.refreshDrafts = false
        try {
          const drafts = await api(`/order-drafts?offlineUserId=${encodeURIComponent(userId)}`, { signal, cache: 'no-store' })
          await putOfflineLocal(['drafts', stateKey, role], drafts)
          context.checked = true
          context.lastDraftRead = Date.now()
          await refreshQueue()
        } catch (error) {
          context.refreshDrafts = true
          throw error
        }
      }
      let refreshState = reconnected
      for (const operation of pending) {
        signal.throwIfAborted()
        const current = await offlineOperations(stateKey)
        if (!current.some(({ id }) => id === operation.id) || !canSend(operation, current)) continue
        try {
          if (operation.kind === 'photo') setUploading(operation.id)
          const saved = await requestOperation(operation, userId, signal)
          await finishOfflineOperation(operation, saved, role)
          refreshState ||= operation.kind === 'client' || operation.kind === 'booking'
          if (operation.kind === 'photo') setPhotoRevision((value) => value + 1)
          if (operation.kind === 'client' || operation.kind === 'booking') appliedRef.current?.(operation.kind, saved)
          await publish()
        } catch (error) {
          if (error.status === 429) {
            await pauseForRateLimit(error)
            break
          }
          if (unavailable(error) || error.name === 'AbortError') throw error
          if ([401, 403].includes(error.status)) {
            if (error.status === 401 || error.code === 'OFFLINE_ACCOUNT_CHANGED') return false
          }
          await putOfflineOperation({ ...operation, error: error.message || 'Сервер не принял изменение.' })
          await publish()
        } finally { if (!signal.aborted && operation.kind === 'photo') setUploading(null) }
      }
      if (refreshState && !signal.aborted) refreshRef.current?.()
      return (context.retryAt ?? 0) <= Date.now()
    }

    const drainSafely = () => drain().catch(async (error) => {
      if (!signal.aborted) {
        if (error.status === 429) await pauseForRateLimit(error)
        else if (unavailable(error)) noteConnected(false)
      }
      return false
    })
    const job = navigator.locks
      ? navigator.locks.request(`solve-offline:${stateKey}`, { ifAvailable: true }, (lock) => lock ? drainSafely() : false)
      : drainSafely()
    const tracked = job.finally(() => { if (syncRef.current === tracked) syncRef.current = null })
    syncRef.current = tracked
    return tracked
  }, [branchId, noteConnected, publish, refreshQueue, role, sessionEndpoint, stateKey, userId])

  useEffect(() => {
    if (!stateKey) return
    const controller = new AbortController()
    live.current = { scope: stateKey, controller, checked: false }
    const wake = (event) => {
      if (event?.type === 'online' || event?.type === 'focus') live.current.checked = false
      void sync()
    }
    const disconnect = () => noteConnected(false)
    if (typeof BroadcastChannel === 'function') {
      channel.current = new BroadcastChannel(`solve-offline:${stateKey}`)
      channel.current.onmessage = () => {
        void refreshQueue().catch(() => {})
        setPhotoRevision((value) => value + 1)
        refreshRef.current?.()
        wake()
      }
    }
    void navigator.storage?.persist?.().catch(() => {})
    void refreshQueue().catch(() => {})
    wake()
    const timer = setInterval(wake, 3500)
    window.addEventListener('offline', disconnect)
    window.addEventListener('online', wake)
    window.addEventListener('focus', wake)
    return () => {
      clearInterval(timer)
      controller.abort()
      live.current = null
      channel.current?.close()
      channel.current = null
      window.removeEventListener('offline', disconnect)
      window.removeEventListener('online', wake)
      window.removeEventListener('focus', wake)
    }
  }, [noteConnected, refreshQueue, stateKey, sync])

  const enqueue = useCallback(async (kind, body, options = {}) => {
    const operation = makeOperation(stateKey, kind, body, options)
    await putOfflineOperation(operation)
    await publish()
    void sync()
    if (kind === 'client') return asClient(operation)
    if (kind === 'booking') return asBooking(operation)
    return operation
  }, [publish, stateKey, sync])

  const submit = useCallback(async (kind, body) => {
    const operation = makeOperation(stateKey, kind, body, {})
    if (!navigator.onLine || !connection.current || body.ownerId?.startsWith(localPrefix)) return enqueue(kind, body, operation)
    try {
      return await requestOperation(operation, userId, live.current?.controller.signal)
    } catch (error) {
      if (error.status === 429 || !unavailable(error)) throw error
      noteConnected(false)
      return enqueue(kind, body, operation)
    }
  }, [enqueue, noteConnected, stateKey, userId])

  const refreshDrafts = useCallback(() => sync(true), [sync])

  const saveDraft = useCallback(async (draft) => {
    const operation = makeOperation(stateKey, 'draft', draft, { entityId: draft.id })
    const signal = live.current?.controller.signal
    async function queue() {
      await putOfflineOperation(operation)
      return { ...draft, offlinePending: true }
    }

    async function save() {
      if (!navigator.onLine || !connection.current || draft.form.ownerId?.startsWith(localPrefix)) return queue()
      const unsent = await offlineOperations(stateKey).catch(() => none)
      const previousWrites = unsent.filter(({ entityId, kind }) => entityId === draft.id && ['draft', 'deleteDraft'].includes(kind))
      if (previousWrites.some(({ error }) => !error)) return queue()
      try {
        const saved = await requestOperation(operation, userId, signal)
        // The server acknowledgement remains valid even when local storage is unavailable.
        await Promise.all([
          finishOfflineOperation(operation, saved, role),
          ...previousWrites.map(({ id }) => removeOfflineOperation(stateKey, id)),
        ]).catch(() => {})
        return saved
      } catch (error) {
        if (error.status === 429 || !unavailable(error)) throw error
        noteConnected(false)
        return queue()
      }
    }

    const saved = navigator.locks ? await navigator.locks.request(`solve-offline:${stateKey}`, { signal }, save) : await save()
    await publish().catch(() => {})
    if (saved.offlinePending) void sync()
    return saved
  }, [noteConnected, publish, role, stateKey, sync, userId])

  const remove = useCallback(async (id) => {
    const discard = async () => {
      await removeOfflineOperation(stateKey, id)
      await publish()
    }
    if (navigator.locks) return navigator.locks.request(`solve-offline:${stateKey}`, discard)
    return discard()
  }, [publish, stateKey])

  const deleteDraft = useCallback(async (id) => {
    // Keep the tombstone ordered after the latest save. Pending photos for an explicitly discarded draft can be cleared.
    const discard = async () => {
      const operations = await offlineOperations(stateKey)
      await Promise.all(operations.filter((entry) => entry.entityId === id && entry.kind !== 'deleteDraft')
        .map((entry) => removeOfflineOperation(stateKey, entry.id)))
      await enqueue('deleteDraft', {}, { entityId: id })
    }
    if (navigator.locks) return navigator.locks.request(`solve-offline:${stateKey}`, discard)
    return discard()
  }, [enqueue, stateKey])

  const drafts = useMemo(() => overlayDrafts(model.drafts, model.entries), [model.drafts, model.entries])
  const getPhotos = useCallback((id, draftPhoto) => model.entries.filter((entry) =>
    entry.kind === 'photo' && entry.entityId === id && Boolean(entry.draftPhoto) === draftPhoto
  ).map((entry) => ({ ...entry.body, id: entry.id, createdAt: entry.createdAt,
    status: entry.error ? 'failed' : uploading === entry.id ? 'syncing' : 'queued', error: entry.error })), [model.entries, uploading])

  return { enabled: Boolean(stateKey), offline: Boolean(stateKey && !connected), entries: model.entries, drafts,
    submit, enqueue, remove, saveDraft, deleteDraft, refreshDrafts, getPhotos, photoRevision, noteConnected, sync,
    isDraftSynced: (id) => model.drafts.some((draft) => draft.id === id),
  }
}
