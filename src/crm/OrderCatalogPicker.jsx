import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import useDebouncedQuery from '../components/useDebouncedQuery.js'
import { money } from './data.js'
import OrderStockBrowser from './OrderStockBrowser.jsx'
import useWashSuggestions from './useWashSuggestions.js'

function searchText(text) {
  return text.toLocaleLowerCase('ru-RU').replaceAll('ё', 'е')
}

function catalogType(entry) {
  if (entry.kind === 'part') return 'part'
  if (entry.kind === 'consumable' || entry.kind === 'material') return 'consumable'
  return 'service'
}

const kindLabel = { part: 'Запчасть', consumable: 'Расходник' }
const catalogPageSize = 60

function catalogDetails(entry, detail) {
  const duration = entry.kind === 'service' && entry.duration > 0 ? `${entry.duration} мин` : ''
  return [detail, duration].filter(Boolean).join(' · ')
}

const CatalogChoice = memo(function CatalogChoice({ entry, checked, detail, onToggle }) {
  const details = catalogDetails(entry, detail)
  return (
    <label className="crm-work-catalog-choice">
      <input type="checkbox" checked={checked} disabled={entry.disabled} onChange={() => onToggle(entry.id)} />
      <span className="crm-work-catalog-choice-name">
        {entry.name}{details && <small>{details}</small>}
      </span>
      <span className="crm-work-catalog-choice-price">{money(entry.price)}</span>
    </label>
  )
})

const CatalogBranch = memo(function Branch({ parentId, groupsByParent, servicesByGroup, selectedIds, expanded, onToggle, onExpand }) {
  const [limit, setLimit] = useState(catalogPageSize)
  const services = servicesByGroup.get(parentId) || []
  return (
    <div className="crm-work-catalog-branch">
      {(groupsByParent.get(parentId) || []).map((group) => (
        <details key={group.id} open={expanded.has(group.id)} onToggle={(event) => {
          if (event.target === event.currentTarget) onExpand(group.id, event.currentTarget.open)
        }}>
          <summary><span className="crm-work-catalog-folder-name">
            <Icon name="folder" size={20} /><span>{group.name}</span>
          </span></summary>
          {expanded.has(group.id) && <CatalogBranch parentId={group.id} groupsByParent={groupsByParent} servicesByGroup={servicesByGroup}
            selectedIds={selectedIds} expanded={expanded} onToggle={onToggle} onExpand={onExpand} />}
        </details>
      ))}
      {services.slice(0, limit).map((entry) => (
        <CatalogChoice key={entry.id} entry={entry} detail={kindLabel[entry.kind]}
          checked={selectedIds.has(entry.id)} onToggle={onToggle} />
      ))}
      {services.length > limit && <button type="button" className="btn ghost crm-work-catalog-more"
        onClick={() => setLimit((previous) => previous + catalogPageSize)}>Показать ещё</button>}
    </div>
  )
})

export default memo(function OrderCatalogPicker({ groups, services, inventory, prepareInventory, onAdd, onAddMany, disabled,
  canManageCosts = true, onCloseCatalog, initialCatalogQuery = '', compact = false }) {
  const detached = Boolean(onCloseCatalog)
  const id = useId()
  const search = useRef(null)
  const suggest = useRef(null)
  const catalog = useRef(null)
  const catalogTrigger = useRef(null)
  const catalogTitle = useRef(null)
  const catalogSearch = useRef(null)
  const stockTrigger = useRef(null)
  const [stockOpen, setStockOpen] = useState(false)
  const [catalogOpen, setCatalogOpen] = useState(detached)
  const [catalogQuery, setCatalogQuery] = useState(initialCatalogQuery)
  const [searchLimit, setSearchLimit] = useState(catalogPageSize)
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [reviewing, setReviewing] = useState(false)
  const [expandedGroups, setExpandedGroups] = useState(() => new Set())
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(-1)
  const { groupsById, groupsByParent, servicesByGroup, entries, entriesById, entriesByName } = useMemo(() => {
    const groupsById = new Map(groups.map((group) => [group.id, group]))
    const root = (groupId) => groupsById.has(groupId) ? groupId : null
    const entries = services.map((service) => {
      const groupId = root(service.bodyPartId)
      return { ...service, kind: catalogType(service), groupId, searchKey: searchText(`${service.name} ${groupsById.get(groupId)?.name || ''}`) }
    })
    return {
      groupsById,
      groupsByParent: Map.groupBy(groups, (group) => root(group.parentId)),
      servicesByGroup: Map.groupBy(entries, (service) => service.groupId),
      entries,
      entriesById: new Map(entries.map((entry) => [entry.id, entry])),
      entriesByName: Map.groupBy(entries, (entry) => searchText(entry.name.trim())),
    }
  }, [groups, services])
  const searchCatalog = useCallback((text, limit = Infinity) => {
    if (!text) return []
    const terms = searchText(text).split(/\s+/)
    const result = []
    for (const entry of entries) {
      if (!terms.every((term) => entry.searchKey.includes(term))) continue
      result.push(entry)
      if (result.length === limit) break
    }
    return result
  }, [entries])

  const needle = query.trim()
  const exactMatches = needle ? entriesByName.get(searchText(needle)) : null
  const exactMatch = exactMatches?.length === 1 ? exactMatches[0] : null
  const addLabel = exactMatch ? 'Добавить из каталога' : 'Добавить свою работу'
  const [suggestQuery, suggestPending, applySuggestQuery] = useDebouncedQuery(needle)
  const [filterQuery, catalogPending, applyCatalogQuery] = useDebouncedQuery(catalogQuery.trim())
  const matches = useMemo(() => searching && !disabled ? searchCatalog(suggestQuery, 12) : [],
    [searching, disabled, searchCatalog, suggestQuery])
  const catalogMatches = useMemo(() => catalogOpen ? searchCatalog(filterQuery, searchLimit + 1) : [],
    [catalogOpen, searchCatalog, filterQuery, searchLimit])
  const filteringCatalog = Boolean(catalogQuery.trim())
  const selectedEntries = useMemo(() => Array.from(selectedIds, (entryId) => entriesById.get(entryId)).filter(Boolean), [entriesById, selectedIds])
  const showSelected = compact && reviewing && selectedEntries.length > 0
  const suggestOpen = searching && !disabled && !suggestPending && matches.length > 0
  const stockInventory = useMemo(() => stockOpen && inventory && (prepareInventory?.(inventory) ?? inventory),
    [stockOpen, inventory, prepareInventory])
  const hideSuggestions = useCallback(() => {
    setSearching(false)
    setIndex(-1)
  }, [])
  const { touch, optionEvents } = useWashSuggestions({
    open: !detached && suggestOpen, input: search, popup: suggest, maxHeight: 205, minWidth: 270, close: hideSuggestions,
  })

  useEffect(() => {
    if (!detached) return
    const dialog = catalog.current
    dialog.showModal()
    catalogTitle.current?.focus()
    return () => dialog.close()
  }, [detached])

  useEffect(() => {
    if (!suggestOpen || index < 0) return
    const panel = suggest.current
    if (!panel?.matches(':popover-open')) return
    const option = panel.querySelectorAll('[role="option"]')[index]?.getBoundingClientRect()
    if (!option) return
    const frame = panel.getBoundingClientRect()
    if (option.bottom > frame.bottom) panel.scrollTop += option.bottom - frame.bottom
    else if (option.top < frame.top) panel.scrollTop -= frame.top - option.top
  }, [suggestOpen, index])

  function add(kind, service) {
    catalog.current.hidePopover()
    setCatalogOpen(false)
    hideSuggestions()
    setQuery('')
    onAdd(kind, service)
  }

  function addFromCatalog(service) {
    add(service.kind, service)
  }

  const toggleSelection = useCallback((entryId) => {
    setSelectedIds((previous) => {
      const next = new Set(previous)
      if (next.has(entryId)) next.delete(entryId)
      else next.add(entryId)
      return next
    })
  }, [])

  const expandGroup = useCallback((groupId, open) => {
    setExpandedGroups((previous) => {
      if (previous.has(groupId) === open) return previous
      const next = new Set(previous)
      if (open) next.add(groupId)
      else next.delete(groupId)
      return next
    })
  }, [])

  function removeSelection(event, entryId) {
    const item = event.currentTarget.closest('li')
    const neighbor = item.nextElementSibling ?? item.previousElementSibling
    const focusTarget = neighbor?.querySelector('button') ?? (compact ? catalogTitle.current : catalogSearch.current)
    focusTarget.focus({ preventScroll: true })
    if (compact && !neighbor) setReviewing(false)
    toggleSelection(entryId)
  }

  function confirmSelection() {
    if (!selectedEntries.length || disabled) return
    if (detached) {
      onAddMany(selectedEntries)
      return
    }
    catalog.current.hidePopover()
    setCatalogOpen(false)
    hideSuggestions()
    setQuery('')
    setSelectedIds(new Set())
    onAddMany(selectedEntries)
  }

  function closeCatalog() {
    if (detached) {
      onCloseCatalog()
      return
    }
    catalog.current.hidePopover()
    setCatalogOpen(false)
    catalogTrigger.current.focus()
  }

  function toggleCatalog() {
    hideSuggestions()
    if (catalog.current.matches(':popover-open')) {
      closeCatalog()
      return
    }
    setCatalogQuery(query)
    setSearchLimit(catalogPageSize)
    applyCatalogQuery(needle)
    setCatalogOpen(true)
    catalog.current.showPopover()
    catalogTitle.current.focus()
  }

  function openStock() {
    hideSuggestions()
    catalog.current.hidePopover()
    setCatalogOpen(false)
    setStockOpen(true)
  }

  function closeStock() {
    setStockOpen(false)
    requestAnimationFrame(() => stockTrigger.current?.focus())
  }

  function confirmStock(entries) {
    setStockOpen(false)
    setQuery('')
    onAddMany(entries)
  }

  function handleSearchKey(event) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape' && (suggestOpen || (searching && suggestPending))) {
      event.preventDefault()
      event.stopPropagation()
      hideSuggestions()
    } else if (event.key === 'Enter' && needle) {
      event.preventDefault()
      const options = suggestPending || !searching ? searchCatalog(needle, 12) : matches
      const match = options[index] || options[0]
      if (match) addFromCatalog(match)
      else add('service', { name: needle })
    } else if (searching && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      const options = suggestPending ? searchCatalog(needle, 12) : matches
      if (!options.length) return
      event.preventDefault()
      const backwards = event.key === 'ArrowUp'
      const next = index < 0 ? (backwards ? options.length - 1 : 0) : (index + (backwards ? -1 : 1) + options.length) % options.length
      if (suggestPending) applySuggestQuery()
      setIndex(next)
    }
  }

  const CatalogSurface = detached ? 'dialog' : 'div'
  return (
    <section className={detached ? undefined : 'crm-work-entry'} aria-label={detached ? undefined : 'Добавление работы или материала'}>
      {!detached && <>
      <div className="crm-work-entry-search">
        <label htmlFor={`${id}-search`} className="crm-work-entry-label">Добавить позицию</label>
        <input ref={search} id={`${id}-search`} type="search" role="combobox" autoComplete="off" aria-autocomplete="list"
          aria-busy={searching && suggestPending}
          aria-expanded={suggestOpen} aria-controls={suggestOpen ? `${id}-results` : undefined}
          aria-activedescendant={suggestOpen && matches[index] ? `${id}-result-${index}` : undefined}
          placeholder="Найти в каталоге или ввести название" disabled={disabled} value={query}
          onChange={(event) => { setQuery(event.target.value); setSearching(true); setIndex(-1) }}
          onFocus={() => setSearching(true)} onBlur={() => { if (!touch.current) hideSuggestions() }} onKeyDown={handleSearchKey} />
      </div>
      <button type="button" className="crm-order-icon" aria-label={addLabel} title={addLabel}
        disabled={disabled} onClick={() => exactMatch ? addFromCatalog(exactMatch) : add('service', { name: needle })}><Icon name="plus" size={21} /></button>
      <button type="button" className="crm-order-icon" ref={catalogTrigger} aria-label="Открыть каталог" title="Открыть каталог"
        aria-haspopup="dialog" aria-expanded={catalogOpen} aria-controls={`${id}-catalog`}
        disabled={disabled} onClick={toggleCatalog}><Icon name="folder" size={21} /></button>
      <div className="crm-work-entry-supplies">
        {inventory && <button ref={stockTrigger} type="button" className="btn ghost" aria-haspopup="dialog" aria-expanded={stockOpen}
          disabled={disabled} onClick={openStock}><Icon name="layers" size={16} /> Со склада</button>}
        <button type="button" className="btn ghost" disabled={disabled}
          onClick={() => add('part', { name: query.trim(), procurementStatus: 'ordered' })}>
          <Icon name="plus" size={16} /> Под заказ
        </button>
      </div>
      {stockInventory && <OrderStockBrowser inventory={stockInventory} initialQuery={query} onClose={closeStock}
        onConfirm={confirmStock} canManageCosts={canManageCosts} />}

      <div ref={suggest} popover="manual" className="crm-order-catalog-popover crm-work-suggestions">
        <ul role="listbox" id={`${id}-results`} aria-label="Совпадения в каталоге">
          {suggestOpen && matches.map((service, position) => {
            const details = catalogDetails(service, groupsById.get(service.groupId)?.name)
            return <li key={service.id} id={`${id}-result-${position}`} role="option"
              aria-selected={index === position} data-active={index === position || undefined} {...optionEvents(() => addFromCatalog(service))}>
              <span>{service.name}{details && <small>{details}</small>}</span>
              <small>{money(service.price)}</small>
            </li>
          })}
        </ul>
      </div>
      </>}
      <CatalogSurface ref={catalog} id={`${id}-catalog`} popover={detached ? undefined : 'auto'} role="dialog" aria-labelledby={`${id}-catalog-title`}
        className={`crm-order-catalog-popover crm-work-catalog crm-work-catalog-browser${detached ? ' detail-catalog-browser' : ''}`}
        data-layout={compact ? 'compact' : undefined}
        onCancel={detached ? (event) => { event.preventDefault(); closeCatalog() } : undefined}
        onClick={detached ? (event) => { if (event.target === event.currentTarget) closeCatalog() } : undefined}
        onToggle={(event) => {
          if (!detached && event.target === event.currentTarget) setCatalogOpen(event.newState === 'open')
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          closeCatalog()
        }}>
        <header className="crm-work-catalog-browser-head">
          <h3 ref={catalogTitle} id={`${id}-catalog-title`} tabIndex={-1}>Каталог</h3>
          <button type="button" className="crm-order-icon" aria-label="Закрыть каталог" title="Закрыть каталог" onClick={closeCatalog}>
            <Icon name="close" size={19} />
          </button>
        </header>
        <div className="crm-work-catalog-browser-grid">
          <section className="crm-work-catalog-pane" aria-labelledby={`${id}-catalog-groups`} hidden={showSelected}>
            <div className="crm-work-catalog-pane-head">
              <h4 id={`${id}-catalog-groups`}>Категории</h4>
              <input ref={catalogSearch} type="search" aria-label="Поиск по каталогу" placeholder="Название или категория" aria-busy={catalogPending}
                autoComplete="off" value={catalogQuery} onChange={(event) => {
                  setCatalogQuery(event.target.value)
                  setSearchLimit(catalogPageSize)
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                  event.preventDefault()
                  if (catalogPending) applyCatalogQuery()
                }} />
            </div>
            <div className="crm-work-catalog-browser-body">
              {catalogOpen && (filteringCatalog
                ? catalogPending ? <CrmLoading label="Поиск по каталогу" /> : catalogMatches.length ? <div className="crm-work-catalog-branch">
                  {catalogMatches.slice(0, searchLimit).map((entry) => <CatalogChoice key={entry.id} entry={entry} checked={selectedIds.has(entry.id)}
                    detail={groupsById.get(entry.groupId)?.name || kindLabel[entry.kind]} onToggle={toggleSelection} />)}
                  {catalogMatches.length > searchLimit && <button type="button" className="btn ghost crm-work-catalog-more"
                    onClick={() => setSearchLimit((previous) => previous + catalogPageSize)}>Показать ещё</button>}
                </div> : <p role="status">По этому запросу ничего не найдено.</p>
                : entries.length ? <CatalogBranch parentId={null} groupsByParent={groupsByParent} servicesByGroup={servicesByGroup}
                  selectedIds={selectedIds} expanded={expandedGroups} onToggle={toggleSelection} onExpand={expandGroup} />
                  : <p>В каталоге пока нет позиций.</p>)}
            </div>
          </section>
          <section className="crm-work-catalog-pane crm-work-catalog-selected" aria-labelledby={`${id}-catalog-selected`}
            hidden={compact && !showSelected}>
            <div className="crm-work-catalog-pane-head">
              <h4 id={`${id}-catalog-selected`} aria-live="polite">Выбрано <span>{selectedEntries.length}</span></h4>
            </div>
            <div className="crm-work-catalog-browser-body">
              {selectedEntries.length ? <ul className="crm-work-catalog-selected-list">
                {selectedEntries.map((entry) => {
                  const details = catalogDetails(entry, groupsById.get(entry.groupId)?.name)
                  return <li key={entry.id}>
                    <span className="crm-work-catalog-choice-name">{entry.name}{details && <small>{details}</small>}</span>
                    <span className="crm-work-catalog-choice-price">{money(entry.price)}</span>
                    <button type="button" className="crm-order-icon" aria-label={`Убрать ${entry.name}`} title="Убрать из выбранных"
                      onClick={(event) => removeSelection(event, entry.id)}><Icon name="close" size={16} /></button>
                  </li>
                })}
              </ul> : <p>Отметьте позиции в каталоге.</p>}
            </div>
          </section>
        </div>
        <footer className="crm-work-catalog-browser-footer">
          {compact && selectedEntries.length > 0 && <button type="button" className="btn ghost"
            aria-pressed={showSelected} onClick={() => setReviewing((previous) => !previous)}>
            {showSelected ? 'К каталогу' : `Выбрано ${selectedEntries.length}`}
          </button>}
          {!compact && selectedEntries.length > 0 && <button type="button" className="btn ghost" onClick={() => setSelectedIds(new Set())}>Сбросить</button>}
          <button type="button" className="btn solid" onClick={confirmSelection} disabled={disabled || !selectedEntries.length}>Добавить</button>
        </footer>
      </CatalogSurface>
    </section>
  )
})
