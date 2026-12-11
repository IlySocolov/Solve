export function paymentImagePath(url) {
  return /^\/api(?:\/t\/[a-z\d-]+\/b\/[a-f\d-]+)?\/catalog\/wash-checkout-qr(?:\?[\w=&.-]+)?$/.test(url ?? '') ? url : ''
}

export function hasWashPaymentDetails(method, payment) {
  if (method === 'transfer') return Boolean(payment?.transferNumber)
  return method === 'sbp' && Boolean(paymentImagePath(payment?.qrImageUrl))
}
