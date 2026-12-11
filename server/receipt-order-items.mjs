import { washDiscountCents, washLineCents } from '../shared/wash-checkout.mjs';
import { serviceLineKopecks } from '../shared/service-order-money.mjs';

const kopecks = (amount) => Math.round(amount * 100);

export function finalReceiptItems(order) {
  const lines = (order.items ?? []).filter(({ approval }) => !approval || approval === 'approved').map((item) => {
    const grossKopecks = order.enterprise === 'service' ? serviceLineKopecks(item.price, item.quantity) : washLineCents(item);
    const beforeOrderDiscount = grossKopecks - washDiscountCents(grossKopecks, item.washDiscount);
    return { id: item.id, name: item.name, quantity: item.quantity, unitPriceKopecks: kopecks(item.price),
      grossKopecks, beforeOrderDiscount };
  });
  const subtotal = lines.reduce((total, item) => total + item.beforeOrderDiscount, 0);
  const scaledTotal = BigInt(kopecks(order.total));
  let cumulative = 0;
  let allocated = 0;
  return lines.map(({ beforeOrderDiscount, ...item }) => {
    cumulative += beforeOrderDiscount;
    // Round each cumulative share, so discounted lines sum to the exact order total.
    const share = subtotal === 0 ? 0 : Number((BigInt(cumulative) * scaledTotal + BigInt(Math.floor(subtotal / 2))) / BigInt(subtotal));
    const amountKopecks = share - allocated;
    allocated = share;
    return { ...item, amountKopecks, discountKopecks: item.grossKopecks - amountKopecks, calculationMethodCode: 4 };
  });
}
