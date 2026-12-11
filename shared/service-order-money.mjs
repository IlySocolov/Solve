function roundedProduct(amount, scale, divisor) {
  if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(scale) || amount < 0 || scale < 0) return 0;
  return Number((BigInt(amount) * BigInt(scale) + divisor / 2n) / divisor);
}

export function serviceLineKopecks(price, quantity = 1) {
  return roundedProduct(Math.round(Number(price) * 100), Math.round(Number(quantity) * 100), 100n);
}

export function serviceDiscountKopecks(subtotalKopecks, percent) {
  return roundedProduct(subtotalKopecks, Math.round(Number(percent) * 100), 10_000n);
}
