const databaseName = 'solve-service-offline'
let databasePromise

function database() {
  databasePromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('local')
      request.result.createObjectStore('queue', { keyPath: ['scope', 'id'] }).createIndex('scope', 'scope')
    }
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); databasePromise = null }
      resolve(request.result)
    }
    request.onerror = () => { databasePromise = null; reject(request.error) }
  })
  return databasePromise
}

async function transaction(names, mode, action) {
  const db = await database()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined)
    const request = action(tx)
    tx.oncomplete = () => resolve(request?.result)
    tx.onabort = () => reject(tx.error || new Error('Не удалось записать изменения на этом ПК.'))
  })
}

export function getOfflineLocal(key) {
  return transaction('local', 'readonly', (tx) => tx.objectStore('local').get(key))
}

export function putOfflineLocal(key, value) {
  return transaction('local', 'readwrite', (tx) => tx.objectStore('local').put(value, key))
}

export function deleteOfflineLocal(key) {
  return transaction('local', 'readwrite', (tx) => tx.objectStore('local').delete(key))
}

export function offlineOperations(scope) {
  return transaction('queue', 'readonly', (tx) => tx.objectStore('queue').index('scope').getAll(scope))
}

export function putOfflineOperation(operation) {
  return transaction('queue', 'readwrite', (tx) => tx.objectStore('queue').put(operation))
}

export function removeOfflineOperation(scope, id) {
  return transaction('queue', 'readwrite', (tx) => tx.objectStore('queue').delete([scope, id]))
}

export function finishOfflineOperation(operation, data, role) {
  const { scope, id } = operation
  return transaction(['local', 'queue'], 'readwrite', (tx) => {
    const local = tx.objectStore('local')
    const queue = tx.objectStore('queue')
    // Keep the server identity available to local records that already refer to a queued client.
    if (operation.kind === 'client') local.put({ ownerId: data.ownerId }, ['result', scope, id])
    if (operation.kind === 'draft' || operation.kind === 'deleteDraft') {
      const key = ['drafts', scope, role]
      const request = local.get(key)
      request.onsuccess = () => {
        const drafts = (request.result || []).filter((draft) => draft.id !== operation.entityId)
        if (operation.kind === 'draft') drafts.push(data)
        local.put(drafts, key)
      }
    }
    if (operation.kind === 'client' || operation.kind === 'booking') {
      const key = ['state', scope, role]
      const request = local.get(key)
      request.onsuccess = () => {
        const state = request.result
        if (!state) return
        const list = operation.kind === 'client' ? 'clients' : 'orders'
        const old = state[list]?.find((record) => record.id === data.id)
        if (old?.updatedAt > data.updatedAt) return
        local.put({ ...state, [list]: [data, ...(state[list] || []).filter((record) => record.id !== data.id)] }, key)
      }
    }
    queue.delete([scope, id])
  })
}

export function unavailable(error) {
  return error?.name !== 'AbortError' && (
    !error?.status || error.status === 408 || error.status === 429 || error.status >= 500 || error.status >= 200 && error.status < 300
  )
}
