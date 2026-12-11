export const serviceDocumentFooterLabels = Object.freeze({
  order: 'Заказ-наряд',
  request: 'Заявка на обслуживание',
  handover: 'Акт приёма',
  act: 'Акт выдачи',
  invoice: 'Счёт',
  upd: 'УПД',
})

export const serviceDocumentFooterLimit = 2500

export function normalizeServiceDocumentFooterText(text) {
  return text.replace(/\r\n?/g, '\n').trim()
}

export function serviceDocumentFooterText(profile, type) {
  const value = profile?.documentFooterTexts?.[type]
  return typeof value === 'string' ? value : ''
}

export function withServiceDocumentFooters(profile, documentFooterTexts) {
  return profile && documentFooterTexts && Object.keys(documentFooterTexts).length
    ? { ...profile, documentFooterTexts }
    : profile
}
