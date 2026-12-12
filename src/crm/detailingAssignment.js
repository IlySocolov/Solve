import { effectiveDetailingMotivation } from '../../shared/detailing-intake.mjs'

export function eligibleDetailingEmployees(state) {
  const allowed = state.masterEmployeeIds ? new Set(state.masterEmployeeIds) : null
  return state.employees.filter(({ id, dismissed, workforceAccount }) => !dismissed && !workforceAccount && (!allowed || allowed.has(id)))
}

export function detailingPerformer(state, employeeId, canViewFinancials) {
  const employee = state.employees.find(({ id }) => id === employeeId)
  const standardPay = !canViewFinancials || effectiveDetailingMotivation(employee, state.staffGroups).length > 0
  return { employeeId, percent: 0, ...(standardPay && { payMode: 'motivation' }) }
}
