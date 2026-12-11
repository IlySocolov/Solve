import { plateKey } from './data.js'
import { digitsOf } from './orderPhone.js'

const indexes = new WeakMap()
const emptyMatches = []

export function phoneKey(value) {
  const digits = digitsOf(value || '')
  if (/^[78]\d{10}$/.test(digits)) return digits.slice(1)
  return digits.length === 10 ? digits : ''
}

export function clientIdentifierIndex(clients) {
  const existing = indexes.get(clients)
  if (existing) return existing
  const byPlate = new Map()
  const byVin = new Map()
  const byPhone = new Map()

  function add(map, key, client) {
    if (!key) return
    const list = map.get(key)
    if (list) list.push(client)
    else map.set(key, [client])
  }

  const records = clients.map((client) => {
    const plates = [...new Set([client.plate, ...(client.previousPlates ?? [])].map((entry) => plateKey(entry ?? '')))]
    const vin = client.vin?.trim().toUpperCase() ?? ''
    const phone = phoneKey(client.phone)
    for (const plate of plates) add(byPlate, plate, client)
    add(byVin, vin, client)
    add(byPhone, phone, client)
    return { client, plates, vin, phone: phone || digitsOf(client.phone || '') }
  })
  const index = { records, byPlate, byVin, byPhone }
  indexes.set(clients, index)
  return index
}

export function knownOrderVehicle(clients, vin, plate) {
  if (!vin && !plate) return undefined
  const { byVin, byPlate } = clientIdentifierIndex(clients)
  return vin ? byVin.get(vin)?.[0] : byPlate.get(plate)?.find((client) => plateKey(client.plate) === plate)
}

export const identifierResultLimit = 8
export const VIN_PATTERN = '[A-HJ-NPR-Z0-9]{17}'

export function identifierQuery(field, value) {
  if (field === 'plate') return plateKey(value)
  if (field === 'vin') return value.trim().toUpperCase().replace(/[\s-]+/g, '')
  const digits = digitsOf(value)
  if (/^\s*\+\s*[78]/.test(value)) return digits.slice(1)
  return phoneKey(value) || digits
}

export function matchesExactIdentifier(client, field, query) {
  if (field === 'plate') return [client.plate, ...(client.previousPlates ?? [])].some((plate) => plateKey(plate ?? '') === query)
  return identifierQuery(field, client[field] || '') === query
}

export function lookupOrderIdentifiers(clients, field, query) {
  if (!query) return emptyMatches
  const { records, byPlate, byVin, byPhone } = clientIdentifierIndex(clients)
  const exact = (field === 'plate' ? byPlate : field === 'vin' ? byVin : byPhone).get(query) ?? emptyMatches
  if (exact.length >= identifierResultLimit) return exact.slice(0, identifierResultLimit)
  const prefixes = []
  const partial = []
  const found = new Set(exact)
  const available = identifierResultLimit - exact.length
  for (const { client, vin, plates, phone } of records) {
    if (found.has(client)) continue
    const keys = field === 'plate' ? plates : [field === 'vin' ? vin : phone]
    if (keys.some((key) => key.startsWith(query))) {
      prefixes.push(client)
      if (prefixes.length === available) break
    } else if (partial.length < available && keys.some((key) => key.includes(query))) partial.push(client)
  }
  return [...exact, ...prefixes, ...partial].slice(0, identifierResultLimit)
}
