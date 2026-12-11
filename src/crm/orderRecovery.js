const prefix = 'solve.order-recovery.v1:'

function key(scope, editor) {
  return prefix + scope + ':' + editor
}

export function readOrderRecovery(scope, editor) {
  if (!scope) return null
  try {
    return JSON.parse(sessionStorage.getItem(key(scope, editor)))
  } catch {
    return null
  }
}

export function writeOrderRecovery(scope, editor, draft) {
  if (!scope) return false
  try {
    if (draft) sessionStorage.setItem(key(scope, editor), JSON.stringify(draft))
    else sessionStorage.removeItem(key(scope, editor))
    return true
  } catch {
    return false
  }
}
