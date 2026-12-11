export function washLineValues(items) {
  return items.map(({ id, serviceId, quantity, approval, employeeId, washDiscount, stockProductId, stockWarehouseId }) => ({
    id, serviceId, quantity: stockProductId ? washStockQuantity(quantity) : quantity, approval, employeeId,
    ...(stockProductId && { stockProductId, stockWarehouseId }),
    ...(washDiscount !== undefined && { washDiscountId: washDiscount?.id ?? null }),
  }))
}

export function washStockQuantity(value) {
  const quantity = Number(value)
  const hundredths = Math.round(quantity * 100)
  return Number.isFinite(quantity) && hundredths >= 1 && hundredths <= 1_000_000 &&
    Math.abs(quantity * 100 - hundredths) < .000001 ? hundredths / 100 : null
}

export function mergeWashStockItems(items, picked) {
  const key = item => JSON.stringify([item.stockWarehouseId, item.stockProductId])
  const combined = new Map(items.map(item => [key(item), item]))
  for (const product of picked) {
    const identity = key(product)
    const previous = combined.get(identity)
    if (previous) {
      const quantity = (washStockQuantity(previous.quantity) ?? 0) + product.quantity
      combined.set(identity, { ...previous, quantity: Math.round(quantity * 100) / 100 })
    } else combined.set(identity, { ...product, stockUnit: product.unit, approval: 'approved' })
  }
  return [...combined.values()]
}

export function washOrderEmployeeNames(order, employees) {
  const ids = new Set(order.postDeliveryEmployeeIds ??
    (order.items ?? []).map(item => item.employeeId === undefined ? order.employeeId : item.employeeId))
  if (!order.postDeliveryEmployeeIds && !ids.size && order.employeeId) ids.add(order.employeeId)
  return employees.filter(employee => ids.has(employee.id)).map(employee => employee.name).join(', ')
}

export function defaultWashClientDiscount(client, order, discounts, items = []) {
  if (!client?.washDiscountId || order?.washDiscount !== undefined || order?.items?.length || order?.discount > 0 ||
      items.some((item) => item.washDiscount)) return undefined
  return discounts?.find(({ id }) => id === client.washDiscountId)
}

