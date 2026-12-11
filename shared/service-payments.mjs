export const serviceInvoiceMethod = 'invoice'

export function serviceUsesInvoicePayment(order) {
  return Boolean(order?.organizationId || order?.clientOrganization?.name?.trim())
}
