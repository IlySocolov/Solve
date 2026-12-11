import { WASH_STAFF_ORIGIN, washStaffPageRoute, washStaffPath } from '../../shared/wash-staff-route.mjs'

const key = 'solve.wash-staff.branch'

export function lastWashStaffBranch() {
  try {
    const branchId = window.localStorage.getItem(key)
    return branchId && washStaffPageRoute.test(washStaffPath(branchId)) ? branchId : null
  } catch {
    return null
  }
}

export function saveWashStaffBranch(branchId) {
  if (window.location.origin !== WASH_STAFF_ORIGIN) return
  try {
    if (branchId === null) window.localStorage.removeItem(key)
    else if (typeof branchId === 'string' && washStaffPageRoute.test(washStaffPath(branchId))) {
      window.localStorage.setItem(key, branchId)
    }
  } catch {
    // Staff can continue with the same branch URL if browser storage is unavailable.
  }
}
