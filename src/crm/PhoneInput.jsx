import { useLayoutEffect, useRef } from 'react'
import { formatPhoneInput, formatStoredPhone, phonePlaceholder } from './phone-format.js'

export default function PhoneInput({
  value, defaultValue, onChange, autoComplete = 'tel', inputMode = 'tel', placeholder = phonePlaceholder, ...props
}) {
  const controlled = value !== undefined
  const displayed = formatStoredPhone(controlled ? value : defaultValue)
  const previous = useRef(displayed)
  useLayoutEffect(() => {
    if (controlled) previous.current = displayed
  }, [controlled, displayed])

  function change(event) {
    const field = event.currentTarget
    if (event.nativeEvent.isComposing) {
      previous.current = field.value
      onChange?.(event)
      return
    }
    const next = formatPhoneInput(field.value, field.selectionStart ?? field.value.length, previous.current, event.nativeEvent.inputType)
    if (next.value !== field.value) {
      field.value = next.value
      field.setSelectionRange(next.position, next.position)
    }
    previous.current = next.value
    onChange?.(event)
  }

  return <input {...props} type="tel" inputMode={inputMode} autoComplete={autoComplete} placeholder={placeholder}
    {...(controlled ? { value: displayed } : { defaultValue: displayed })} onChange={change} />
}
