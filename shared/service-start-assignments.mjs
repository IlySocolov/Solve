export function serviceStartAssignmentIssue(order, { bays = [], archivedBays = [], employees = [] }) {
  const post = bays.find(({ id }) => id === order.bayId)
  if (post?.active === false || archivedBays.some(({ id }) => id === order.bayId)) {
    return { code: 'SERVICE_POST_INACTIVE', field: 'bayId', message: 'Пост отключён. Выберите действующий пост.' }
  }
  if (!post) {
    return { code: 'SERVICE_BAY_REQUIRED', field: 'bayId', message: 'Выберите действующий пост для начала работ.' }
  }

  const activeEmployees = new Set(employees.filter(({ dismissed, dismissedAt }) => !dismissed && !dismissedAt).map(({ id }) => id))
  if (activeEmployees.has(order.employeeId)) return null

  const approvedWorks = order.items.filter(({ kind, approval }) => (kind ?? 'service') === 'service' && (approval ?? 'approved') === 'approved')
  if (!approvedWorks.length) {
    return { code: 'ORDER_MASTER_REQUIRED', field: 'employeeId', message: 'Назначьте исполнителя по наряду для начала работ.' }
  }

  const itemIds = approvedWorks.filter(({ employeeId }) => !activeEmployees.has(employeeId)).map(({ id }) => id)
  return itemIds.length ? {
    code: 'ORDER_MASTER_REQUIRED', field: 'employeeId', itemIds,
    message: 'Назначьте исполнителя по наряду или укажите исполнителей в выделенных работах.',
  } : null
}
