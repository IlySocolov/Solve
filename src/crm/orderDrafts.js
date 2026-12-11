import { crmBranchPath } from './data.js'

const storagePrefix = 'carwash.order-draft.v1.'
const workspaceDrafts = new Map()

export function orderDrafts(enterprise, orderId) {
  if (crmBranchPath()) {
    return [...workspaceDrafts.values()].filter((draft) => draft.enterprise === enterprise && draft.orderId === orderId)
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt))
  }
  try {
    return Object.keys(localStorage).filter((key) => key.startsWith(storagePrefix)).flatMap((key) => {
      try {
        const draft = JSON.parse(localStorage.getItem(key))
        return draft?.enterprise === enterprise && draft.orderId === orderId && draft.form ? [draft] : []
      } catch {
        return []
      }
    }).sort((a, b) => b.savedAt.localeCompare(a.savedAt))
  } catch {
    return []
  }
}

export function writeDraft(draft) {
  if (crmBranchPath()) {
    workspaceDrafts.set(draft.id, draft)
    return
  }
  localStorage.setItem(storagePrefix + draft.id, JSON.stringify(draft))
}

export function removeDraft(id) {
  if (crmBranchPath()) {
    workspaceDrafts.delete(id)
    return
  }
  localStorage.removeItem(storagePrefix + id)
}
