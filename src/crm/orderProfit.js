import { serviceLineKopecks } from '../../shared/service-order-money.mjs'

export function serviceOrderMargins(order) {
  const work = { revenue: 0, cost: 0, complete: true }
  const parts = { revenue: 0, cost: 0, complete: true }
  const perWorkCents = (order.items ?? []).filter(({ approval }) => approval === 'approved')
    .reduce((total, item) => total + Math.round((item.pieceworkAccrued ?? 0) * 100), 0)
  let motivationWorkCents = 0
  for (const entry of order.motivationAccruals ?? []) {
    const cents = Math.round(entry.amount * 100)
    if (entry.basis === 'parts_revenue' || entry.basis === 'parts_margin') parts.cost += cents
    else motivationWorkCents += cents
  }
  const pieceworkCost = (Math.round((order.pieceworkCost ?? 0) * 100) + perWorkCents + motivationWorkCents) / 100
  const contractorCost = order.contractorCost ?? 0
  work.cost = Math.round(pieceworkCost * 100) + Math.round(contractorCost * 100)
  for (const item of order.items ?? []) {
    if (item.approval !== 'approved') continue
    const materials = item.kind === 'part' || item.kind === 'consumable'
    const group = materials ? parts : work
    group.revenue += serviceLineKopecks(item.price, item.quantity)
    if (Number.isFinite(item.stockCostTotal)) {
      group.cost += Math.round(item.stockCostTotal * 100)
    } else if (Number.isFinite(item.costPrice)) {
      group.cost += serviceLineKopecks(item.costPrice, item.quantity)
    } else if (materials) {
      group.complete = false
    }
  }
  const netRevenue = Math.round((order.total ?? 0) * 100)
  const grossRevenue = work.revenue + parts.revenue
  const workRevenue = grossRevenue > 0
    ? Number((BigInt(netRevenue) * BigInt(work.revenue) * 2n + BigInt(grossRevenue)) / (2n * BigInt(grossRevenue)))
    : netRevenue
  const paid = Math.round((order.paid ?? 0) * 100)
  return {
    work: { revenue: workRevenue / 100, cost: work.cost / 100, complete: work.complete },
    parts: { revenue: (netRevenue - workRevenue) / 100, cost: parts.cost / 100, complete: parts.complete },
    total: { revenue: netRevenue / 100, cost: (work.cost + parts.cost) / 100, complete: work.complete && parts.complete },
    paid: paid / 100, debt: Math.max(0, netRevenue - paid) / 100, pieceworkCost, contractorCost,
  }
}

export function serviceOrderProfit(order) {
  const { total } = serviceOrderMargins(order)
  return total.complete ? (Math.round(total.revenue * 100) - Math.round(total.cost * 100)) / 100 : null
}
