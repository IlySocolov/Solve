import { useCallback, useDeferredValue, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { plateKey } from './data.js'
import { clientIdentifierIndex, phoneKey } from './orderClientIndex.js'
import { digitsOf, formatSavedPhone } from './orderPhone.js'
import useWashSuggestions from './useWashSuggestions.js'
import './order-client-lookup.css'

const emptyClients = []
const PAGE_SIZE = 8
const nameIndexes = new WeakMap()

function nameWords(value) {
  return value.normalize('NFKC').toLowerCase().replaceAll('ё', 'е').match(/\p{L}+/gu) ?? []
}

function clientNameIndex(clients) {
  let indexed = nameIndexes.get(clients)
  if (!indexed) {
    indexed = clients.map((client) => ({ client, words: nameWords(client.name ?? '') }))
    nameIndexes.set(clients, indexed)
  }
  return indexed
}

function findClients(value, clients) {
  const terms = nameWords(value).sort((first, second) => second.length - first.length)
  if (terms.join('').length < 2) return null
  const matches = []
  for (const { client, words } of clientNameIndex(clients)) {
    if (terms.length === 1) {
      if (words.some((word) => word.startsWith(terms[0]))) matches.push(client)
      continue
    }
    if (words.length < terms.length) continue
    const available = [...words]
    if (terms.every((term) => {
      const index = available.findIndex((word) => word.startsWith(term))
      if (index < 0) return false
      available.splice(index, 1)
      return true
    })) matches.push(client)
  }
  return matches
}

function findBookingClients(value, clients) {
  const query = value.trim().normalize('NFKC')
  if (query.length < 2) return null
  const plate = plateKey(query)
  const vin = query.toUpperCase().replace(/[\s-]/g, '')
  const telephone = /^[+\d\s().-]+$/.test(query)
  const digits = telephone ? digitsOf(query) : ''
  const phone = phoneKey(query) || (digits.length >= 4 && /^[78]/.test(digits) ? digits.slice(1) : digits)
  const nameMatches = new Set(/\d/.test(query) ? [] : findClients(query, clients) ?? [])
  const exact = [], names = [], partial = []
  for (const { client, plates, vin: savedVin, phone: savedPhone } of clientIdentifierIndex(clients).records) {
    if ((plate && plates.includes(plate)) || (vin && savedVin === vin) || (phone.length >= 3 && savedPhone === phone)) {
      exact.push(client)
    } else if (nameMatches.has(client)) {
      names.push(client)
    } else if ((plate && plates.some((entry) => entry.startsWith(plate)))
      || (vin.length >= 3 && savedVin.startsWith(vin))
      || (phone.length >= 3 && savedPhone.includes(phone))) {
      partial.push(client)
    }
  }
  return exact.concat(names, partial)
}

export default function OrderClientLookup({ value = '', clients = emptyClients, disabled, onChange, onSelect, onCreate, inputRef,
  searchAll = false, autoFocus = false, required = false, touchSelect = false, inputId, label = 'Имя клиента',
  placeholder = searchAll ? 'Имя, телефон, госномер или VIN' : undefined }) {
  const generatedId = useId()
  const id = inputId ?? generatedId
  const listId = id + '-clients'
  const createId = id + '-create'
  const input = useRef(null)
  const popup = useRef(null)
  const options = useRef(null)
  const [searching, setSearching] = useState(false)
  const [index, setIndex] = useState(-1)
  const [page, setPage] = useState(0)
  const deferredValue = useDeferredValue(value)
  const queryCurrent = deferredValue === value
  const matches = useMemo(() => {
    if (disabled || !searching) return null
    return searchAll ? findBookingClients(deferredValue, clients) : findClients(deferredValue, clients)
  }, [searching, deferredValue, clients, searchAll, disabled])
  const pageCount = Math.ceil((matches?.length ?? 0) / PAGE_SIZE)
  const pageIndex = Math.min(page, Math.max(0, pageCount - 1))
  const visibleMatches = matches?.slice(pageIndex * PAGE_SIZE, (pageIndex + 1) * PAGE_SIZE) ?? emptyClients
  const listOpen = searching && !disabled && Boolean(matches?.length) && (!touchSelect || queryCurrent)
  const createOpen = queryCurrent && searching && !disabled && matches?.length === 0 && Boolean(onCreate)
  const open = listOpen || createOpen
  const close = useCallback(() => {
    setSearching(false)
    setIndex(-1)
    setPage(0)
  }, [])
  const { touch, optionEvents } = useWashSuggestions({ open, input, popup,
    maxHeight: createOpen ? 65 : 220, blurAfterSelection: touchSelect, close })

  useImperativeHandle(inputRef, () => input.current, [])

  useEffect(() => {
    const panel = popup.current
    if (!listOpen || !panel) return
    const scroll = !touchSelect && pageCount > 1 ? options.current : panel
    if (scroll) scroll.scrollTop = 0
    if (panel.contains(document.activeElement)) input.current?.focus({ preventScroll: true })
  }, [listOpen, pageCount, pageIndex, touchSelect])

  useEffect(() => {
    const scroll = !touchSelect && pageCount > 1 ? options.current : popup.current
    if (!listOpen || index < 0 || !scroll) return
    const option = document.getElementById(`${listId}-${index}`)?.getBoundingClientRect()
    if (!option) return
    const frame = scroll.getBoundingClientRect()
    if (option.bottom > frame.bottom) scroll.scrollTop += option.bottom - frame.bottom
    else if (option.top < frame.top) scroll.scrollTop -= frame.top - option.top
  }, [index, listId, listOpen, pageCount, pageIndex, touchSelect])

  function changePage(nextPage) {
    setPage(nextPage)
    setIndex(-1)
  }

  function choose(client) {
    if (!queryCurrent) return
    close()
    onSelect(client)
  }

  function handleKey(event) {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      if (event.target !== input.current) input.current.focus()
      close()
      return
    }
    if (event.target !== input.current || disabled) return
    const picked = visibleMatches[index] ?? (searchAll && matches?.length === 1 ? matches[0] : null)
    if (event.key === 'Enter' && listOpen && queryCurrent && picked) {
      event.preventDefault()
      choose(picked)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!queryCurrent) return
      const direction = event.key === 'ArrowDown' ? 1 : -1
      if (!searching) {
        const initial = searchAll ? findBookingClients(value, clients) : findClients(value, clients)
        if (!initial) return
        event.preventDefault()
        setSearching(true)
        if (initial.length) setIndex(direction > 0 ? 0 : Math.min(initial.length, PAGE_SIZE) - 1)
        return
      }
      if (!matches) return
      event.preventDefault()
      if (!matches.length) return
      const end = visibleMatches.length - 1
      if ((direction > 0 && index === end && pageIndex < pageCount - 1) || (direction < 0 && index === 0 && pageIndex > 0)) {
        const nextPage = pageIndex + direction
        setPage(nextPage)
        setIndex(direction > 0 ? 0 : PAGE_SIZE - 1)
        return
      }
      const next = index < 0 ? (direction > 0 ? 0 : end) : (index + direction + visibleMatches.length) % visibleMatches.length
      setIndex(next)
    }
  }

  return (
    <div className="crm-order-field crm-order-client-lookup" onKeyDown={handleKey}
      onBlur={(event) => { if (!touch.current && !event.currentTarget.contains(event.relatedTarget)) close() }}>
      <label htmlFor={id}>{label}</label>
      <input id={id} ref={input} role="combobox" aria-autocomplete="list" aria-expanded={listOpen}
        aria-controls={listOpen ? listId : undefined} aria-activedescendant={listOpen && visibleMatches[index] ? `${listId}-${index}` : undefined}
        aria-describedby={createOpen ? createId : undefined} autoComplete="off" autoCapitalize="words" spellCheck={false}
        placeholder={placeholder}
        value={value} maxLength={160} disabled={disabled} autoFocus={autoFocus} required={required}
        onChange={(event) => { onChange(event.target.value); setSearching(true); setIndex(-1); setPage(0) }} />
      {(!touchSelect || open) && <div ref={popup} popover="manual" className="crm-vehicle-options crm-vehicle-model-options crm-order-client-options"
        data-touch-select={touchSelect || undefined} data-paginated={pageCount > 1 && listOpen}>
        {listOpen && <>
          <ul ref={options} role="listbox" id={listId} aria-label="Найденные клиенты">
          {visibleMatches.map((client, position) => {
            const details = [client.vehicle, client.plate, formatSavedPhone(client.phone)].filter(Boolean).join(' · ')
            return (
              <li key={client.id} id={`${listId}-${position}`} role="option" aria-selected={position === index}
                {...optionEvents(() => choose(client))}>
                <strong>{client.name || 'Без имени'}</strong>
                {details && <small>{details}</small>}
              </li>
            )
          })}
          </ul>
          {pageCount > 1 && <div className="crm-order-client-lookup-pages">
            <button type="button" className="btn ghost" disabled={pageIndex === 0}
              {...optionEvents(() => changePage(pageIndex - 1), { blur: false })}>Назад</button>
            <button type="button" className="btn ghost" disabled={pageIndex + 1 >= pageCount}
              {...optionEvents(() => changePage(pageIndex + 1), { blur: false })}>Показать ещё</button>
          </div>}
        </>}
        {createOpen && <button id={createId} type="button" className="crm-order-client-create"
          {...optionEvents(() => { close(); onCreate() }, { blur: false })}>
          <Icon name="userPlus" size={17} />Создать нового клиента
        </button>}
      </div>}
    </div>
  )
}
