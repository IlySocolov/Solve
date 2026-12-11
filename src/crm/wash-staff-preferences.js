function storageKey(scope, option) {
  return 'solve-wash-staff:' + scope + ':' + option
}

export function readWashStaffPreference(scope, option) {
  if (!scope) return null
  try {
    return JSON.parse(window.sessionStorage.getItem(storageKey(scope, option)))
  } catch {
    return null
  }
}

export function saveWashStaffPreference(scope, option, value) {
  if (!scope) return
  try {
    window.sessionStorage.setItem(storageKey(scope, option), JSON.stringify(value))
  } catch {
    // The current selection still works when storage is disabled.
  }
}
