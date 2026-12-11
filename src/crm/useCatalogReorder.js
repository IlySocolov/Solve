import { useEffect, useRef, useState } from 'react'

function dropTarget(gesture) {
  const { id, ids, kind, x, y } = gesture
  const row = document.elementFromPoint(x, y)?.closest('[data-catalog-sort-id]')
  const targetId = row?.dataset.catalogSortId
  if (!row || row.dataset.catalogSortKind !== kind || targetId === id || !ids.includes(targetId)) return null
  const rectangle = row.getBoundingClientRect()
  return { id: targetId, edge: y < rectangle.top + rectangle.height / 2 ? 'before' : 'after' }
}

export default function useCatalogReorder(onReorder, busy) {
  const gesture = useRef(null)
  const frame = useRef(0)
  const [preview, setPreview] = useState(null)

  useEffect(() => () => window.cancelAnimationFrame(frame.current), [])

  function updatePreview() {
    frame.current = 0
    const current = gesture.current
    if (!current?.started) return
    const target = dropTarget(current)
    setPreview((previous) => previous?.kind === current.kind && previous.id === current.id &&
      previous.target?.id === target?.id && previous.target?.edge === target?.edge
      ? previous : { kind: current.kind, id: current.id, target })

    const scroll = current.scroll
    if (!scroll) return
    const bounds = scroll.getBoundingClientRect()
    const top = Math.max(0, bounds.top)
    const bottom = Math.min(window.innerHeight, bounds.bottom)
    if (current.y < top || current.y > bottom) return
    const step = current.y < top + 40 ? -12 : current.y > bottom - 40 ? 12 : 0
    if (!step) return
    const before = scroll.scrollTop
    scroll.scrollTop += step
    if (before !== scroll.scrollTop) frame.current = window.requestAnimationFrame(updatePreview)
  }

  function finish(event, commit = false) {
    const current = gesture.current
    if (!current || (event.pointerId != null && event.pointerId !== current.pointerId)) return
    gesture.current = null
    window.cancelAnimationFrame(frame.current)
    frame.current = 0
    setPreview(null)
    if (current.element.hasPointerCapture(current.pointerId)) current.element.releasePointerCapture(current.pointerId)
    if (!commit || !current.started) return
    const target = dropTarget({ ...current, x: event.clientX, y: event.clientY })
    if (!target) return
    const ids = current.ids.filter((id) => id !== current.id)
    const index = ids.indexOf(target.id) + (target.edge === 'after' ? 1 : 0)
    ids.splice(index, 0, current.id)
    if (ids.every((id, position) => id === current.ids[position])) return
    void onReorder({ kind: current.kind, parentId: current.parentId, ids }, current.name, index + 1)
  }

  function handleProps(kind, parentId, record, ids) {
    return {
      'data-catalog-sort-handle': '',
      'aria-label': `Переместить «${record.name}»`,
      'aria-keyshortcuts': 'ArrowUp ArrowDown',
      'aria-disabled': busy || undefined,
      title: 'Перетащить или нажать ↑ / ↓',
      onPointerDown(event) {
        if (busy || gesture.current || !event.isPrimary || event.button !== 0) return
        event.preventDefault()
        const element = event.currentTarget
        element.focus({ preventScroll: true })
        element.setPointerCapture(event.pointerId)
        gesture.current = { kind, parentId, id: record.id, name: record.name, ids, element,
          pointerId: event.pointerId, scroll: element.closest('.crm-main'),
          startX: event.clientX, startY: event.clientY, started: false }
      },
      onPointerMove(event) {
        const current = gesture.current
        if (!current || current.pointerId !== event.pointerId) return
        current.x = event.clientX
        current.y = event.clientY
        if (!current.started && Math.hypot(current.x - current.startX, current.y - current.startY) < 5) return
        current.started = true
        if (!frame.current) frame.current = window.requestAnimationFrame(updatePreview)
      },
      onPointerUp: (event) => finish(event, true),
      onPointerCancel: finish,
      onLostPointerCapture: finish,
      onKeyDown(event) {
        if (event.key === 'Escape' && gesture.current) {
          event.preventDefault()
          finish(event)
        }
        if (busy || gesture.current || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
        event.preventDefault()
        const index = ids.indexOf(record.id)
        const destination = index + (event.key === 'ArrowUp' ? -1 : 1)
        if (destination < 0 || destination >= ids.length) return
        const next = [...ids]
        next.splice(index, 1)
        next.splice(destination, 0, record.id)
        const element = event.currentTarget
        void onReorder({ kind, parentId, ids: next }, record.name, destination + 1).then(() => {
          if (element.isConnected && document.activeElement === document.body) element.focus({ preventScroll: true })
        })
      },
    }
  }

  function rowProps(kind, id) {
    const active = preview?.kind === kind
    return {
      'data-catalog-sort-kind': kind,
      'data-catalog-sort-id': id,
      'data-catalog-dragging': active && preview.id === id ? '' : undefined,
      'data-catalog-drop': active && preview.target?.id === id ? preview.target.edge : undefined,
    }
  }

  return { handleProps, rowProps }
}
