import { useEffect, useRef, useState } from 'react'
import { catalogDrop } from './wash-catalog-move.js'

function findDrop(setup, gesture) {
  const row = document.elementFromPoint(gesture.x, gesture.y)?.closest('[data-wash-catalog-target]')
  if (!row || !gesture.scope.contains(row)) return null
  const { washCatalogTarget: kind, washCatalogId: id } = row.dataset
  const { top, height } = row.getBoundingClientRect()
  return catalogDrop(setup, gesture.source, { kind, id }, (gesture.y - top) / Math.max(1, height))
}

export default function useWashCatalogDrag(setup, busy, onMove, onOpen) {
  const tracking = useRef(null)
  const frame = useRef(0)
  const suppressClick = useRef(null)
  const [preview, setPreview] = useState(null)

  useEffect(() => () => window.cancelAnimationFrame(frame.current), [])

  function draw() {
    frame.current = 0
    const gesture = tracking.current
    if (!gesture?.dragging) return
    const { source, scroller, y } = gesture
    const target = findDrop(setup, gesture)
    setPreview((previous) => previous?.source === source && previous.target?.id === target?.id &&
      previous.target?.kind === target?.kind && previous.target?.edge === target?.edge
      ? previous : { source, target })

    if (!scroller) return
    const bounds = scroller.getBoundingClientRect()
    const viewport = window.visualViewport
    const top = Math.max(bounds.top, viewport?.offsetTop ?? 0)
    const bottom = Math.min(bounds.bottom, viewport ? viewport.offsetTop + viewport.height : window.innerHeight)
    if (y < top || y > bottom) return
    const distance = y < top + 44 ? -12 : y > bottom - 44 ? 12 : 0
    if (!distance) return
    const before = scroller.scrollTop
    scroller.scrollTop += distance
    if (scroller.scrollTop !== before) frame.current = window.requestAnimationFrame(draw)
  }

  function stop(event, commit = false) {
    const gesture = tracking.current
    if (!gesture || (event.pointerId != null && event.pointerId !== gesture.pointerId)) return
    tracking.current = null
    window.cancelAnimationFrame(frame.current)
    frame.current = 0
    setPreview(null)
    if (gesture.handle.hasPointerCapture?.(gesture.pointerId)) gesture.handle.releasePointerCapture(gesture.pointerId)
    if (!gesture.dragging) return
    suppressClick.current = gesture.handle
    if (!commit || busy) return
    event.preventDefault()
    const target = findDrop(setup, { ...gesture, x: event.clientX, y: event.clientY })
    if (target) onMove(target.change)
  }

  function grip(source) {
    return {
      'aria-label': `Переместить «${source.name}»`,
      'aria-haspopup': 'dialog',
      title: 'Перетащить или открыть перемещение',
      onPointerDown(event) {
        if (busy || tracking.current || !event.isPrimary || event.button !== 0) return
        const handle = event.currentTarget
        suppressClick.current = null
        handle.focus({ preventScroll: true })
        handle.setPointerCapture?.(event.pointerId)
        tracking.current = {
          handle, source, pointerId: event.pointerId,
          scope: handle.closest('.wash-setup-catalog'),
          scroller: handle.closest('.crm-main') || document.scrollingElement,
          startX: event.clientX, startY: event.clientY, dragging: false,
        }
      },
      onPointerMove(event) {
        const gesture = tracking.current
        if (!gesture || gesture.pointerId !== event.pointerId) return
        gesture.x = event.clientX
        gesture.y = event.clientY
        if (!gesture.dragging && Math.hypot(gesture.x - gesture.startX, gesture.y - gesture.startY) < 6) return
        gesture.dragging = true
        if (!frame.current) frame.current = window.requestAnimationFrame(draw)
      },
      onPointerUp: (event) => stop(event, true),
      onPointerCancel: (event) => stop(event),
      onLostPointerCapture: (event) => stop(event),
      onKeyDown(event) {
        if (event.key === 'Escape' && tracking.current) {
          event.preventDefault()
          stop(event)
        }
      },
      onClick(event) {
        if (event.detail && suppressClick.current === event.currentTarget) {
          suppressClick.current = null
          event.preventDefault()
          return
        }
        if (!busy) onOpen(source)
      },
    }
  }

  function row(kind, id = '') {
    const dragging = preview?.source.kind === kind && preview.source.id === id
    const target = preview?.target
    return {
      'data-wash-catalog-target': kind,
      'data-wash-catalog-id': id,
      'data-wash-catalog-dragging': dragging ? '' : undefined,
      'data-wash-catalog-drop': target?.kind === kind && target.id === id ? target.edge : undefined,
    }
  }

  return { grip, row }
}
