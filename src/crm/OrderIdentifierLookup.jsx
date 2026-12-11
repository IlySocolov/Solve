import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { api } from './data.js'
import { identifierQuery, identifierResultLimit, lookupOrderIdentifiers, matchesExactIdentifier, phoneKey, VIN_PATTERN } from './orderClientIndex.js'
import { PlateInput } from './OrderInputFields.jsx'
import PhoneInput from './PhoneInput.jsx'
import { formatStoredPhone } from './phone-format.js'
import useWashSuggestions from './useWashSuggestions.js'
import './order-identifier-lookup.css'

const labels = { vin: 'VIN', plate: 'Госномер', phone: 'Телефон' }
const minimumLength = { vin: 4, plate: 2, phone: 3 }
const empty = []

function subscribeOnline(listener) {
  window.addEventListener('online', listener)
  window.addEventListener('offline', listener)
  return () => {
    window.removeEventListener('online', listener)
    window.removeEventListener('offline', listener)
  }
}

function isOnline() { return navigator.onLine }

function combineMatches(local, remote, field, query) {
  if (!remote.length) return local
  const entries = [...remote, ...local]
  entries.sort((a, b) => Number(matchesExactIdentifier(b, field, query)) - Number(matchesExactIdentifier(a, field, query)))
  const seen = new Set()
  const matches = []
  for (const client of entries) {
    const vin = identifierQuery('vin', client.vin || '')
    const plate = identifierQuery('plate', client.plate || '')
    const keys = [`id:${client.id}`, ...(vin ? [`vin:${vin}`] : []), ...(plate ? [`plate:${plate}`] : [])]
    if (keys.some((key) => seen.has(key))) continue
    keys.forEach((key) => seen.add(key))
    matches.push(client)
    if (matches.length === identifierResultLimit) break
  }
  return matches
}

export default function OrderIdentifierLookup({ field, value, clients, onChange, onSelect, onSelectOwner, currentPlate = '',
  onFocus, onBlur, disabled, autoFocus, offline, lookupUserId, washPhone = false, touchSelect = false,
  required = field !== 'phone' || washPhone, afterInput,
  inputId, label = labels[field] }) {
  const generatedId = useId()
  const id = inputId ?? generatedId
  const listId = id + '-options'
  const input = useRef(null)
  const popup = useRef(null)
  const [searching, setSearching] = useState(false)
  const [selectedId, setSelectedId] = useState(null)
  const [server, setServer] = useState(null)
  const online = useSyncExternalStore(subscribeOnline, isOnline, () => false)
  const normalized = identifierQuery(field, value)
  const longEnough = normalized.length >= minimumLength[field]
  const validQuery = longEnough && (field !== 'vin' || /^[A-HJ-NPR-Z0-9]+$/.test(normalized))
  const query = !disabled && searching && validQuery ? normalized : ''
  const deferredQuery = useDeferredValue(query)
  const queryKey = lookupUserId ? `${lookupUserId}:${query}` : query
  const local = useMemo(() => lookupOrderIdentifiers(clients, field, deferredQuery), [clients, deferredQuery, field])
  const remote = server?.key === queryKey ? server.matches : empty
  const matches = useMemo(() => {
    const current = deferredQuery === query ? local : lookupOrderIdentifiers(local, field, query)
    return combineMatches(current, remote, field, query)
  }, [deferredQuery, query, local, remote, field])
  const open = matches.length > 0
  const pending = deferredQuery !== query || (online && !offline && server?.key !== queryKey)
  const selectedIndex = matches.findIndex(({ id }) => id === selectedId)
  const close = useCallback(() => {
    setSearching(false)
    setSelectedId(null)
  }, [])
  const { touch, optionEvents } = useWashSuggestions({ open, input, popup, maxHeight: 272, minWidth: 236, close })

  useEffect(() => {
    if (!query || offline || !online) return
    const controller = new AbortController()
    const params = new URLSearchParams({ kind: field, q: query })
    if (lookupUserId) params.set('offlineUserId', lookupUserId)
    function finish(matches) {
      if (!controller.signal.aborted) setServer({ key: queryKey, matches })
    }
    const timer = window.setTimeout(() => {
      api(`/clients/lookup?${params}`, { signal: controller.signal })
        .then((matches) => finish(Array.isArray(matches) ? matches : empty), () => finish(empty))
    }, 240)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [field, lookupUserId, offline, online, query, queryKey])

  useEffect(() => {
    if (!open || selectedIndex < 0) return
    const panel = popup.current
    if (!panel.matches(':popover-open')) return
    const option = document.getElementById(`${listId}-${selectedIndex}`)?.getBoundingClientRect()
    if (!option) return
    const frame = panel.getBoundingClientRect()
    if (option.bottom > frame.bottom) panel.scrollTop += option.bottom - frame.bottom
    else if (option.top < frame.top) panel.scrollTop -= frame.top - option.top
  }, [listId, open, selectedIndex])

  function linksOwner(client) {
    const plate = identifierQuery('plate', currentPlate)
    return field === 'phone' && onSelectOwner && plate && client.ownerId && phoneKey(value) === query &&
      matchesExactIdentifier(client, 'phone', query) && !matchesExactIdentifier(client, 'plate', plate)
  }

  function choose(client) {
    close()
    if (linksOwner(client)) onSelectOwner(client)
    else onSelect(client)
  }

  function onKeyDown(event) {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      setSearching(false)
      setSelectedId(null)
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && validQuery) {
      event.preventDefault()
      setSearching(true)
      if (!matches.length) return
      const direction = event.key === 'ArrowDown' ? 1 : -1
      const next = selectedIndex < 0 ? (direction > 0 ? 0 : matches.length - 1)
        : (selectedIndex + direction + matches.length) % matches.length
      setSelectedId(matches[next].id)
    } else if (event.key === 'Enter' && open) {
      event.preventDefault()
      if (selectedIndex >= 0) choose(matches[selectedIndex])
      else setSelectedId(matches[0].id)
    }
  }

  const inputProps = {
    ref: input, id, value, role: 'combobox', disabled, autoFocus,
    'aria-autocomplete': 'list', 'aria-expanded': open, 'aria-controls': listId,
    'aria-activedescendant': open && selectedIndex >= 0 ? `${listId}-${selectedIndex}` : undefined,
    onFocus, onKeyDown,
    onBlur: () => {
      if (touch.current) return
      close()
      onBlur?.()
    },
    onChange: (next) => { onChange(next); setSearching(true); setSelectedId(null) },
  }
  const vinGuide = '*'.repeat(Math.max(0, 17 - value.length))
  const control = field === 'phone' ? <PhoneInput {...inputProps} required={required} maxLength={48}
    onChange={(event) => inputProps.onChange(event.target.value)} /> : field === 'vin' ? <div className="crm-vin-mask">
      <PlateInput {...inputProps} className="crm-vin-input" placeholder="*****************" pattern={VIN_PATTERN} maxLength={17} />
      {value && vinGuide && <span className="crm-vin-guide" aria-hidden="true" style={{ '--vin-filled': value.length }}>{vinGuide}</span>}
    </div> : <PlateInput {...inputProps} placeholder="А123ВС 77" required={required} />
  return <div className="crm-order-field crm-vehicle-lookup">
    <label htmlFor={id}>{label}</label>
    {afterInput ? <div className="crm-order-identifier-with-action">{control}{afterInput}</div> : control}
    <div ref={popup} popover="manual" className="crm-vehicle-options crm-vehicle-model-options crm-order-identifier-popup"
      data-touch-select={touchSelect || undefined}>
      <ul id={listId} role="listbox" aria-label={`Совпадения · ${labels[field]}`} aria-busy={pending}>
        {matches.map((client, index) => <li key={client.id} id={`${listId}-${index}`} role="option" aria-selected={index === selectedIndex}
          {...optionEvents(() => choose(client))}>
          <strong>{[client.name, client.plate].filter(Boolean).join(' · ') || client.vin || formatStoredPhone(client.phone)}</strong>
          <small>{linksOwner(client) ? 'Добавить введённый автомобиль клиенту'
            : [client.vehicle, field === 'vin' && client.vin, field === 'phone' && formatStoredPhone(client.phone)].filter(Boolean).join(' · ')}</small>
        </li>)}
      </ul>
    </div>
  </div>
}
