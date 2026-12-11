export const digitsOf = (value) => value.replace(/\D/g, '')

export function phoneLayout(digits) {
  if (digits.length === 0) return '+7'
  const area = digits.slice(0, 3)
  const number = digits.slice(3, 6)
  const firstPair = digits.slice(6, 8)
  const secondPair = digits.slice(8, 10)
  return `+7 (${area}${area.length === 3 ? ')' : ''}${number ? ` ${number}` : ''}${firstPair ? `-${firstPair}` : ''}${secondPair ? `-${secondPair}` : ''}`
}

export function formatSavedPhone(value) {
  if (!value) return ''
  const digits = digitsOf(value)
  if (digits.length === 11 && /^[78]/.test(digits)) return phoneLayout(digits.slice(1))
  if (digits.length === 10 && !value.startsWith('+')) return phoneLayout(digits)
  return value
}

export function washPhoneMatcher(query) {
  const search = query.trim()
  const digits = /^[\d+\s().-]+$/.test(search) ? digitsOf(search) : ''
  if (digits.length < 3) return () => false
  const international = search.startsWith('+')
  const russianPrefix = /^[78]\d{3,10}$/.test(digits) &&
    (international ? digits.startsWith('7') : digits.length !== 10)
  const national = russianPrefix ? digits.slice(1) : ''

  return value => {
    const phone = String(value ?? '').trim()
    const stored = digitsOf(phone)
    if (stored.includes(digits)) return true
    if (!national) return false
    if (digits.length !== 11) return stored.includes(national)
    return stored === national || (/^[78]\d{10}$/.test(stored) &&
      (!phone.startsWith('+') || stored.startsWith('7')) && stored.slice(1) === national)
  }
}
