export function washPaymentBalanceKopecks(order) {
  return Math.max(0, Math.round((order.total ?? 0) * 100) - Math.round((order.paid ?? 0) * 100));
}

export function pendingWashSplitPayment(order) {
  const payment = order.payments?.at(-1);
  return payment?.splitPart === 'first' && washPaymentBalanceKopecks(order) > 0 ? payment : null;
}
