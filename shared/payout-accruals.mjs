export const dateKey = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Europe/Moscow' });

export function payoutAccruals(orders, { employeeId, from, to, monthly = [], includeJournalSource = false } = {}) {
  const manual = orders.flatMap((order) => {
    const stamp = Date.parse(order.completedAt || order.deliveredAt);
    if (!['ready', 'delivered', 'closed'].includes(order.status) || !Number.isFinite(stamp)) return [];
    const day = dateKey.format(stamp);
    if ((from && day < from) || (to && day > to)) return [];
    return (order.items ?? []).flatMap((item, index) => {
      const assignedId = item.employeeId || order.employeeId;
      if (!assignedId || (employeeId && employeeId !== assignedId) || (item.kind && item.kind !== 'service') ||
        item.approval !== 'approved' || !(item.pieceworkAccrued > 0)) return [];
      return [{ id: `${order.id}:${item.id}`, orderId: order.id, orderNumber: order.number, employeeId: assignedId,
        name: item.name, stamp, amount: item.pieceworkAccrued,
        ...(includeJournalSource && { sourceLines: [{ lineId: item.id, name: item.name }], sourceKind: 'item', sourceIndex: index }) }];
    });
  });
  const automatic = [...monthly, ...orders.flatMap((order) => order.motivationAccruals ?? [])].flatMap((record, index) => {
    const stamp = Date.parse(record.stamp);
    if (!Number.isFinite(stamp) || (employeeId && record.employeeId !== employeeId)) return [];
    const day = dateKey.format(stamp);
    return (from && day < from) || (to && day > to) ? [] : [{ ...record, stamp,
      ...(includeJournalSource && { sourceKind: 'motivation', sourceIndex: index }) }];
  });
  return [...manual, ...automatic].sort((a, b) => b.stamp - a.stamp);
}
