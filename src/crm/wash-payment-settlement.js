function amountKopecks(value) {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null
  const amount = Number(value)
  return Number.isFinite(amount) ? Math.round(amount * 100) : null
}

export function washNetPaidKopecks(order) {
  const saved = amountKopecks(order.paid)
  if (saved !== null) return saved

  const payments = (order.payments ?? []).map(({ amount }) => amountKopecks(amount))
  const refunds = (order.refunds ?? []).map(({ amount }) => amountKopecks(amount))
  if ((!payments.length && !refunds.length) || payments.includes(null) || refunds.includes(null)) return null
  const sum = (amounts) => amounts.reduce((total, amount) => total + amount, 0)
  return sum(payments) - sum(refunds)
}

export function washSettlement(total, paid) {
  const totalKopecks = amountKopecks(total)
  const paidKopecks = amountKopecks(paid)
  if (totalKopecks === null || paidKopecks === null) return null
  const difference = totalKopecks - paidKopecks
  return [difference < 0 ? 'Переплата' : 'К доплате', Math.abs(difference) / 100]
}
