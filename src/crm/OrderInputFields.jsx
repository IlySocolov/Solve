import { useLayoutEffect, useRef } from 'react'

export function PlateInput({ onChange, maxLength = 32, ...props }) {
  function edit(event) {
    const input = event.currentTarget
    const original = input.value
    const value = original.toUpperCase().slice(0, maxLength)
    if (value !== original) {
      const { selectionStart, selectionEnd } = input
      input.value = value
      input.setSelectionRange(original.slice(0, selectionStart).toUpperCase().length, original.slice(0, selectionEnd).toUpperCase().length)
    }
    onChange?.(value)
  }

  return <input {...props} maxLength={maxLength} autoComplete="off" autoCapitalize="characters" spellCheck={false} onChange={edit} />
}

export function NumberInput({ onChange, replaceLeadingZero = false, ...props }) {
  function edit(event) {
    const field = event.currentTarget
    const raw = field.value
    const value = replaceLeadingZero ? raw.replace(/^0+(?=\d)/, '').replace(/^\./, '0.') : raw
    if (value !== raw) field.value = value
    onChange(value)
  }

  return <input {...props} type="number" onChange={edit} onFocus={replaceLeadingZero ? (event) => {
    if (event.currentTarget.value === '0') event.currentTarget.select()
  } : undefined} />
}

function fitTextarea(element) {
  element.style.height = ''
  if (!element.value || !element.clientWidth) return

  const { borderTopWidth, borderBottomWidth } = getComputedStyle(element)
  const borderHeight = parseFloat(borderTopWidth) + parseFloat(borderBottomWidth)
  element.style.height = `${element.scrollHeight + borderHeight}px`
}

export function ExpandingTextarea({ value, rows = 1, ...props }) {
  const ref = useRef(null)

  useLayoutEffect(() => {
    if (!CSS.supports('field-sizing', 'content')) fitTextarea(ref.current)
  }, [value, rows])

  useLayoutEffect(() => {
    if (CSS.supports('field-sizing', 'content')) return undefined
    const element = ref.current
    const details = element.closest('details')
    const refit = () => fitTextarea(element)
    let width = element.clientWidth
    const observer = new ResizeObserver(() => {
      const nextWidth = element.clientWidth
      if (nextWidth === width) return
      width = nextWidth
      refit()
    })
    observer.observe(element)
    details?.addEventListener('toggle', refit)
    document.fonts?.addEventListener('loadingdone', refit)
    return () => {
      observer.disconnect()
      details?.removeEventListener('toggle', refit)
      document.fonts?.removeEventListener('loadingdone', refit)
    }
  }, [])

  return <textarea {...props} ref={ref} className="crm-order-textarea" value={value} rows={rows} />
}
