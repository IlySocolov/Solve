import { withServiceDocumentFooters } from './service-document-footers.mjs'

export const defaultServiceProfileName = 'Автосервис'
export const primaryServiceCompanyId = 'primary'

const text = (value) => typeof value === 'string' ? value.trim() : ''

function hasBusinessName(profile) {
  const name = text(profile?.name)
  return name && (name.toLocaleLowerCase('ru-RU') !== defaultServiceProfileName.toLocaleLowerCase('ru-RU') || text(profile?.legalForm))
}

export function serviceCompanyOptions(profile, companies = [], selectedId) {
  const hasMainCompany = !companies.length || selectedId === primaryServiceCompanyId ||
    hasBusinessName(profile) || text(profile?.inn) || text(profile?.ogrn)
  return hasMainCompany
    ? [{ id: primaryServiceCompanyId, name: profile?.name || defaultServiceProfileName, inn: profile?.inn }, ...companies]
    : companies
}

export function serviceDocumentCompany(profile, companies, companyId) {
  if (companyId === undefined || companyId === primaryServiceCompanyId) return profile
  const issuer = companyId ? companies?.find(({ id }) => id === companyId) : null
  return withServiceDocumentFooters(issuer, profile?.documentFooterTexts)
}

export function documentProfileGaps(profile = {}, type = 'order') {
  const fields = [
    ['name', 'Название предприятия', hasBusinessName(profile)],
    ['inn', 'ИНН', /^(?:\d{10}|\d{12})$/.test(text(profile?.inn))],
    ['address', 'Адрес предприятия', text(profile?.address)],
  ]
  if (type === 'invoice') {
    fields.push(
      ['bankName', 'Название банка', text(profile?.bankName)],
      ['bankBik', 'БИК', /^\d{9}$/.test(text(profile?.bankBik))],
      ['settlementAccount', 'Расчётный счёт', /^\d{20}$/.test(text(profile?.settlementAccount))],
    )
  }
  return fields.filter(([, , present]) => !present).map(([key, label]) => ({ key, label }))
}
