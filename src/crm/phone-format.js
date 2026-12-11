import { digitsOf } from './orderPhone.js'

export const phonePlaceholder = '+7 900 000-00-00'

function russianPhoneParts(value, editing) {
  const text = value.trim()
  if (!/^\+?[\d\s().-]+$/.test(text)) return null
  const digits = digitsOf(text)
  if (!digits || digits.length > 11) return null

  if (text.startsWith('+')) return digits.startsWith('7') ? { digits, hasPrefix: true } : null
  if (digits.length === 11) return /^[78]/.test(digits) ? { digits, hasPrefix: true } : null
  if (digits.length === 10 && /^[3489]/.test(digits)) return { digits, hasPrefix: false }
  if (!editing) return null
  if (/^[78]/.test(digits)) return { digits, hasPrefix: true }
  return digits.startsWith('9') ? { digits, hasPrefix: false } : null
}

function russianPhoneLayout(national) {
  const area = national.slice(0, 3)
  const number = national.slice(3, 6)
  const suffix = [national.slice(6, 8), national.slice(8)].filter(Boolean).join('-')
  return '+7' + (area ? ' ' + area : '') + (number ? ' ' + number : '') + (suffix ? '-' + suffix : '')
}

export function formatStoredPhone(value) {
  const text = String(value ?? '')
  const parts = russianPhoneParts(text, false)
  if (!parts) return text
  return russianPhoneLayout(parts.digits.slice(Number(parts.hasPrefix)))
}

export function formatPhoneInput(value, position, previous, inputType) {
  const parts = russianPhoneParts(value, true)
  if (!parts) return { value, position }

  let national = parts.digits.slice(Number(parts.hasPrefix))
  let before = digitsOf(value.slice(0, position)).length + Number(!parts.hasPrefix)
  const backwards = inputType === 'deleteContentBackward'
  const forwards = inputType === 'deleteContentForward'
  // When the keyboard removed only a separator, delete the adjacent digit.
  if ((backwards || forwards) && previous.startsWith('+7 ') && parts.digits === digitsOf(previous) &&
      previous.length === value.length + 1) {
    const index = before - Number(backwards) - 1
    if (index >= 0 && index < national.length) {
      national = national.slice(0, index) + national.slice(index + 1)
      if (backwards) before -= 1
    }
  }

  const formatted = russianPhoneLayout(national)
  if (formatted === value) return { value, position }
  const offset = [...formatted.matchAll(/\d/g)][before - 1]?.index
  return { value: formatted, position: before === 0 ? position : offset === undefined ? formatted.length : offset + 1 }
}
