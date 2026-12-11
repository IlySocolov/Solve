export function washRequiresServiceAssignments(status) {
  return status === 'in_progress' || status === 'waiting' || status === 'ready'
}

export function washServiceNeedsAssignee(item, orderEmployeeId) {
  const employeeId = item.employeeId === undefined ? orderEmployeeId : item.employeeId
  return !item.stockProductId && (!item.kind || item.kind === 'service') &&
    (!item.approval || item.approval === 'approved') && !employeeId
}

export function washLineCents(item) {
  return Math.round((Number(item.price) || 0) * (Number(item.quantity ?? 1) || 0) * 100)
}

export function washDiscountCents(subtotal, discount) {
  return Math.round(subtotal * (discount?.percent ?? 0) / 100)
}

export function washCheckoutTotals(items, discount, legacyDiscount = 0) {
  let subtotal = 0
  let lineDiscount = 0
  for (const item of items) {
    if (item.approval && item.approval !== 'approved') continue
    const cents = washLineCents(item)
    subtotal += cents
    lineDiscount += washDiscountCents(cents, item.washDiscount)
  }
  const reduction = discount ? washDiscountCents(subtotal, discount)
    : lineDiscount || Math.round(legacyDiscount * 100)
  return { subtotal: subtotal / 100, discount: reduction / 100, total: (subtotal - reduction) / 100 }
}
