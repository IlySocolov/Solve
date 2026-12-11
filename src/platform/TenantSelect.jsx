import { Children, useEffect, useId, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'

export default function TenantSelect({ label, children, name, value, defaultValue, onChange, required, validationMessage, disabled }) {
  const id = useId()
  const field = useRef(null)
  const trigger = useRef(null)
  const menu = useRef(null)
  const options = Children.toArray(children).map(({ props }) => ({ value: props.value, label: props.children }))
  const [uncontrolled, setUncontrolled] = useState(defaultValue ?? options[0]?.value ?? '')
  const [active, setActive] = useState(null)
  const [invalid, setInvalid] = useState(false)
  const selected = value ?? uncontrolled
  const selectedIndex = options.findIndex((option) => option.value === selected)
  const opened = active !== null && active < options.length

  useEffect(() => {
    if (!opened) return
    const closeOutside = (event) => { if (!field.current?.contains(event.target)) setActive(null) }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [opened])

  useEffect(() => {
    if (opened) menu.current?.children[active]?.scrollIntoView?.({ block: 'nearest' })
  }, [active, opened])

  function choose(index) {
    const option = options[index]
    if (!option) return
    if (value === undefined) setUncontrolled(option.value)
    onChange?.(option.value)
    setInvalid(false)
    setActive(null)
  }

  function keyDown(event) {
    if (!options.length) return
    const last = options.length - 1
    const start = Math.max(0, selectedIndex)
    switch (event.key) {
      case 'ArrowDown': event.preventDefault(); setActive(opened ? Math.min(last, active + 1) : start); break
      case 'ArrowUp': event.preventDefault(); setActive(opened ? Math.max(0, active - 1) : start); break
      case 'Home': event.preventDefault(); setActive(0); break
      case 'End': event.preventDefault(); setActive(last); break
      case 'Enter':
      case ' ': event.preventDefault(); if (opened) choose(active); else setActive(start); break
      case 'Escape': if (opened) { event.preventDefault(); event.stopPropagation(); setActive(null) } break
      case 'Tab': setActive(null); break
    }
  }

  return <div className="tc-select-field" ref={field}>
    <label id={`${id}-label`} htmlFor={id}>{label}</label>
    <select aria-hidden="true" tabIndex={-1} className="tc-select-native" name={name} value={selected} required={required} disabled={disabled}
      onChange={(event) => choose(options.findIndex(({ value: option }) => option === event.target.value))}
      onInvalid={(event) => { event.preventDefault(); setInvalid(true); trigger.current?.focus() }}>{children}</select>
    <button id={id} ref={trigger} className="tc-select-trigger" type="button" role="combobox" aria-labelledby={`${id}-label`} disabled={disabled}
      aria-expanded={opened} aria-controls={opened ? `${id}-choices` : undefined} aria-required={required}
      aria-invalid={invalid || undefined} aria-describedby={invalid ? `${id}-error` : undefined}
      aria-activedescendant={opened ? `${id}-option-${active}` : undefined}
      onClick={() => setActive(opened ? null : Math.max(0, selectedIndex))} onBlur={() => setActive(null)} onKeyDown={keyDown}>
      <span>{options[selectedIndex]?.label ?? 'Выберите значение'}</span><Icon name="chevDown" size={16} />
    </button>
    {opened && <ul className="tc-select-menu" id={`${id}-choices`} role="listbox" aria-labelledby={`${id}-label`} ref={menu}>
      {options.map((option, index) => <li key={option.value} id={`${id}-option-${index}`} role="option"
        aria-selected={index === selectedIndex} data-active={index === active || undefined}
        onMouseDown={(event) => event.preventDefault()} onClick={() => choose(index)}>
        <span>{option.label}</span>{index === selectedIndex && <Icon name="check" size={15} />}
      </li>)}
    </ul>}
    {invalid && <small className="tc-select-error" id={`${id}-error`}>{validationMessage ?? 'Выберите значение.'}</small>}
  </div>
}
