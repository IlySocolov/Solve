import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import CrmLoading from '../components/CrmLoading.jsx'
import useDebouncedQuery from '../components/useDebouncedQuery.js'
import { buildServiceSearchIndex, searchServiceIndex } from './serviceSearch.js'
import './service-search.css'

function positionSearch(dialog, anchor) {
  const viewport = window.visualViewport
  const start = viewport?.offsetLeft ?? 0
  const top = viewport?.offsetTop ?? 0
  const gap = 12
  const visibleWidth = viewport?.width ?? document.documentElement.clientWidth
  const visibleHeight = viewport?.height ?? document.documentElement.clientHeight
  const width = Math.min(570, Math.max(0, visibleWidth - 2 * gap))
  const rect = anchor?.getBoundingClientRect()
  const end = start + visibleWidth - gap
  const requestedLeft = (rect?.right ?? end) - width
  const left = Math.max(start + gap, Math.min(requestedLeft, end - width))
  const requestedTop = (rect?.bottom ?? top + 58) + 8
  const panelTop = Math.max(top + gap, Math.min(requestedTop, top + visibleHeight - 160))
  const origin = rect ? Math.max(16, Math.min(rect.left + rect.width / 2 - left, width - 16)) : width - 22

  dialog.style.setProperty('--service-search-left', `${left + window.scrollX}px`)
  dialog.style.setProperty('--service-search-top', `${panelTop + window.scrollY}px`)
  dialog.style.setProperty('--service-search-width', `${width}px`)
  dialog.style.setProperty('--service-search-height', `${Math.max(0, top + visibleHeight - panelTop - gap)}px`)
  dialog.style.setProperty('--service-search-origin', `${origin}px`)
}

function SearchPanel({
  id, state, pages, canOpenPage, onSelect, onClose, anchorRef, buildIndex = buildServiceSearchIndex,
  placeholder = 'Клиент, госномер, наряд или раздел',
  emptyMessage = 'Можно искать по имени клиента, госномеру, VIN, номеру наряда или названию раздела.',
  closeAtStart = false, clearable = false, deferRecords = false,
}) {
  const [query, setQuery] = useState('')
  const [activeId, setActiveId] = useState(null)
  const [recordIndex, setRecordIndex] = useState(null)
  const dialog = useRef(null)
  const input = useRef(null)
  const pressedBackdrop = useRef(false)
  const initialState = deferRecords ? null : state
  const initialIndex = useMemo(() => buildIndex(initialState, pages, canOpenPage), [buildIndex, initialState, pages, canOpenPage])
  const buildRecords = useCallback(() => buildIndex(state, pages, canOpenPage), [buildIndex, state, pages, canOpenPage])
  const preparedIndex = recordIndex?.build === buildRecords ? recordIndex.index : null
  const index = preparedIndex ?? initialIndex
  const trimmedQuery = query.trim()
  const [searchQuery, pending, applyQuery] = useDebouncedQuery(trimmedQuery)
  const needsRecords = deferRecords && Boolean(trimmedQuery) && !preparedIndex
  const loading = pending || needsRecords
  const groups = useMemo(() => searchServiceIndex(index, searchQuery), [index, searchQuery])
  const items = loading ? [] : groups.flatMap((group) => group.items)
  const active = items.find((item) => item.id === activeId) ?? items[0]
  const listId = id + '-results'
  const optionId = (item) => `${id}-item-${encodeURIComponent(item.id)}`
  const currentOption = active && optionId(active)

  useEffect(() => {
    if (!needsRecords) return
    let timer
    // Let the browser paint the loading state before indexing the branch records.
    const frame = window.requestAnimationFrame(() => {
      timer = window.setTimeout(() => setRecordIndex({ build: buildRecords, index: buildRecords() }), 0)
    })
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [needsRecords, buildRecords])

  useLayoutEffect(() => {
    const panel = dialog.current
    const viewport = window.visualViewport
    const reposition = () => positionSearch(panel, anchorRef?.current)
    reposition()
    panel.showModal()
    input.current.focus({ preventScroll: true })
    const anchorGroup = anchorRef?.current?.parentElement
    const observer = anchorGroup ? new ResizeObserver(reposition) : null
    observer?.observe(anchorGroup)
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition)
    viewport?.addEventListener('resize', reposition)
    viewport?.addEventListener('scroll', reposition)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition)
      viewport?.removeEventListener('resize', reposition)
      viewport?.removeEventListener('scroll', reposition)
      if (panel.open) panel.close()
    }
  }, [anchorRef])

  useEffect(() => {
    if (currentOption) document.getElementById(currentOption)?.scrollIntoView({ block: 'nearest' })
  }, [currentOption])

  function change(value) {
    setQuery(value)
    setActiveId(null)
  }

  function clear() {
    change('')
    applyQuery('')
    input.current?.focus({ preventScroll: true })
  }

  function dismiss() {
    dialog.current.close()
    anchorRef?.current?.focus({ preventScroll: true })
    onClose()
  }

  function choose(item) {
    dialog.current.close()
    onSelect(item.target)
  }

  function navigate(event) {
    if (event.nativeEvent.isComposing || event.altKey || event.metaKey || event.ctrlKey) return
    if (event.key === 'Escape') {
      event.preventDefault()
      dismiss()
      return
    }
    if (loading && ['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault()
      const currentIndex = needsRecords ? buildRecords() : index
      if (needsRecords) setRecordIndex({ build: buildRecords, index: currentIndex })
      const results = searchServiceIndex(currentIndex, trimmedQuery).flatMap((group) => group.items)
      if (event.key === 'Enter' && results.length) {
        choose(results[0])
        return
      }
      applyQuery()
      if (results.length) {
        const next = event.key === 'ArrowUp' ? results.at(-1) : results[1] ?? results[0]
        setActiveId(next.id)
      }
      return
    }
    if (!active) return
    if (event.key === 'Enter') {
      event.preventDefault()
      choose(active)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const current = items.indexOf(active)
      const direction = event.key === 'ArrowDown' ? 1 : -1
      setActiveId(items[(current + direction + items.length) % items.length].id)
    }
  }

  return (
    <dialog id={id} ref={dialog} className="crm-service-search-dialog" aria-label="Поиск по сервису"
      onCancel={(event) => { event.preventDefault(); dismiss() }}
      onPointerDown={(event) => { pressedBackdrop.current = event.target === event.currentTarget }}
      onClick={(event) => {
        if (pressedBackdrop.current && event.target === event.currentTarget) dismiss()
        pressedBackdrop.current = false
      }}>
      <div className="crm-service-search-panel">
        <header className="crm-service-search-header">
          {closeAtStart ? <button type="button" className="crm-service-search-close" onClick={dismiss} aria-label="Закрыть поиск">
            <Icon name="chevLeft" size={19} />
          </button> : <Icon name="search" size={20} />}
          <input ref={input} type="search" role="combobox" aria-label="Поиск по сервису"
            aria-autocomplete="list" aria-expanded={Boolean(active)}
            aria-busy={loading}
            aria-controls={active ? listId : undefined} aria-activedescendant={currentOption || undefined}
            autoComplete="off" spellCheck={false} maxLength={160} placeholder={placeholder}
            value={query} onChange={(event) => change(event.target.value)} onKeyDown={navigate} />
          <div className="crm-service-search-controls">
            {active && !state && <CrmLoading mode="inline" label="Загрузка данных для поиска по сервису" />}
            {clearable && query && <button type="button" className="crm-service-search-close" onClick={clear} aria-label="Очистить запрос">
              <Icon name="close" size={19} />
            </button>}
            {!closeAtStart && <button type="button" className="crm-service-search-close" onClick={dismiss} aria-label="Закрыть поиск">
              <Icon name="close" size={19} />
            </button>}
          </div>
        </header>
        {loading ? <CrmLoading label="Поиск по сервису" showLabel={deferRecords} /> : active ? (
          <div id={listId} className="crm-service-search-results" role="listbox" aria-label="Результаты поиска">
            {groups.map((group, groupIndex) => {
              const label = `${listId}-group-${groupIndex}`
              return (
                <section className="crm-service-search-group" role="group" aria-labelledby={label} key={group.id}>
                  <h2 id={label}>{group.label}</h2>
                  {group.items.map((item) => (
                    <div key={item.id} id={optionId(item)} role="option" aria-selected={item.id === active.id}
                      className="crm-service-search-item"
                      onPointerMove={(event) => {
                        if (event.pointerType === 'mouse' && item.id !== active.id) setActiveId(item.id)
                      }}
                      onClick={() => choose(item)}>
                      <span className="crm-service-search-item-icon"><Icon name={item.icon} size={16} /></span>
                      <span className="crm-service-search-item-text">
                        <strong>{item.title}</strong>
                        {item.description && <small>{item.description}</small>}
                      </span>
                      <Icon name="arrowRight" size={16} className="crm-service-search-item-arrow" />
                    </div>
                  ))}
                </section>
              )
            })}
          </div>
        ) : !state ? <CrmLoading label="Загрузка данных для поиска по сервису" /> : (
          <p className="crm-service-search-empty" role="status">
            {query.trim() ? 'Ничего не найдено.' : emptyMessage}
          </p>
        )}
        {active && <footer className="crm-service-search-keys" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd> Выбрать</span>
          <span><kbd>Enter</kbd> Открыть</span>
          <span><kbd>Esc</kbd> Закрыть</span>
        </footer>}
      </div>
    </dialog>
  )
}

export default function ServiceSearch({ open, ...props }) {
  return open ? <SearchPanel {...props} /> : null
}
