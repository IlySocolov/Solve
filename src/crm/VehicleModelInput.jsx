import { useCallback, useId, useRef, useState } from 'react'
import useWashSuggestions from './useWashSuggestions.js'
import { suggestVehicleModels } from './vehicleModels.js'

export default function VehicleModelInput({ value, onChange, name, disabled, wash = false, touchSelect = false,
  required = false, maxLength = 120, 'aria-describedby': description }) {
  const input = useRef(null)
  const panel = useRef(null)
  const listId = useId()
  const [searching, setSearching] = useState(false)
  const [index, setIndex] = useState(-1)
  const matches = searching && !disabled ? suggestVehicleModels(value) : []
  const open = matches.length > 0
  const close = useCallback(() => {
    setSearching(false)
    setIndex(-1)
  }, [])
  const { touch, optionEvents } = useWashSuggestions({ open, input, popup: panel, maxHeight: 230, close, blurAfterSelection: touchSelect })

  function choose(model) {
    onChange(model)
    close()
  }

  function handleKey(event) {
    if (!open || event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
    } else if (event.key === 'Enter' && (wash || matches[index])) {
      event.preventDefault()
      choose(matches[index] ?? matches[0])
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const backwards = event.key === 'ArrowUp'
      const next = index < 0 ? (backwards ? matches.length - 1 : 0) : (index + (backwards ? -1 : 1) + matches.length) % matches.length
      setIndex(next)
      const option = panel.current.children[next]
      if (option && panel.current.matches(':popover-open')) {
        const bounds = panel.current.getBoundingClientRect()
        const row = option.getBoundingClientRect()
        if (row.bottom > bounds.bottom) panel.current.scrollTop += row.bottom - bounds.bottom
        else if (row.top < bounds.top) panel.current.scrollTop -= bounds.top - row.top
      }
    }
  }

  return (
    <>
      <input ref={input} role="combobox" aria-label="Марка и модель" aria-describedby={description} aria-autocomplete="list"
        aria-expanded={open} aria-controls={open ? listId : undefined}
        aria-activedescendant={open && matches[index] ? `${listId}-${index}` : undefined} autoComplete="off" name={name}
        placeholder="Например, BMW 5" value={value} maxLength={maxLength} disabled={disabled} required={required}
        onBlur={() => { if (!touch.current) close() }} onKeyDown={handleKey}
        onChange={(event) => { onChange(event.target.value); setSearching(true); setIndex(-1) }} />
      <ul ref={panel} id={listId} className="crm-vehicle-options crm-vehicle-model-options" popover="manual" role="listbox" aria-label="Модели автомобилей">
        {matches.map((model, position) => <li key={model} id={`${listId}-${position}`} role="option" aria-selected={index === position}
          {...optionEvents(() => choose(model))}>{model}</li>)}
      </ul>
    </>
  )
}
