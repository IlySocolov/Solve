import { useLayoutEffect, useRef } from 'react'

function place(panel, input, scrollRegion, maxHeight, minWidth) {
  const viewport = window.visualViewport
  const top = viewport?.offsetTop ?? 0
  const left = viewport?.offsetLeft ?? 0
  const right = left + (viewport?.width ?? document.documentElement.clientWidth)
  const bottom = top + (viewport?.height ?? document.documentElement.clientHeight)
  const anchor = input.getBoundingClientRect()
  const gutter = 8
  const gap = 6
  const width = Math.min(Math.max(anchor.width, minWidth), right - left - 2 * gutter)
  const below = bottom - anchor.bottom - gutter - gap
  const above = anchor.top - top - gutter - gap
  const opensBelow = below >= 96 || below >= above
  const height = Math.min(maxHeight, opensBelow ? below : above)

  const scrollBounds = scrollRegion?.getBoundingClientRect()
  if (width <= 0 || !anchor.width || height < 48 ||
      anchor.bottom <= Math.max(top, scrollBounds?.top ?? top) ||
      anchor.top >= Math.min(bottom, scrollBounds?.bottom ?? bottom) ||
      anchor.right <= left || anchor.left >= right) {
    if (panel.matches(':popover-open')) panel.hidePopover()
    return
  }

  const targetLeft = Math.min(Math.max(anchor.left, left + gutter), right - gutter - width)
  const belowTop = anchor.bottom + gap
  Object.assign(panel.style, {
    left: `${targetLeft}px`, right: 'auto', top: `${belowTop}px`, bottom: 'auto',
    width: `${width}px`, maxHeight: `${height}px`,
  })
  panel.dataset.placement = opensBelow ? 'below' : 'above'
  if (!panel.matches(':popover-open')) panel.showPopover()
  const bounds = panel.getBoundingClientRect()
  const targetTop = opensBelow ? belowTop : anchor.top - gap - bounds.height
  // Match the rendered box to the field after the browser has placed the top layer.
  panel.style.top = `${targetTop - (bounds.top - belowTop)}px`
  panel.style.left = `${targetLeft - (bounds.left - targetLeft)}px`

  const placed = panel.getBoundingClientRect()
  const overlaps = placed.top < anchor.bottom && placed.bottom > anchor.top
  if (overlaps || placed.top < top || placed.bottom > bottom) panel.hidePopover()
}

export default function useWashSuggestions({ open, input, popup, maxHeight, minWidth = 0, close, blurAfterSelection = false }) {
  const touch = useRef(null)
  const releaseTimer = useRef(0)
  const refresh = useRef(null)

  useLayoutEffect(() => {
    const panel = popup.current
    const anchor = input.current
    if (!open || !anchor || !panel?.showPopover) return
    const viewport = window.visualViewport
    const scrollRegion = anchor.closest('.detail-step-scroll, .detailing-order-section, .crm-order-scroll, dialog[open], .crm-main')
    let frame = 0
    function update() {
      frame = 0
      if (!touch.current) place(panel, anchor, scrollRegion, maxHeight, minWidth)
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(update)
    }
    function outside(event) {
      if (!panel.contains(event.target) && event.target !== anchor) close()
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(anchor)
    observer.observe(panel)
    if (scrollRegion) observer.observe(scrollRegion)
    refresh.current = schedule
    update()
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    viewport?.addEventListener('resize', schedule)
    viewport?.addEventListener('scroll', schedule)
    document.addEventListener('pointerdown', outside, true)
    return () => {
      observer.disconnect()
      refresh.current = null
      touch.current = null
      clearTimeout(releaseTimer.current)
      cancelAnimationFrame(frame)
      if (panel.matches(':popover-open')) panel.hidePopover()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      viewport?.removeEventListener('resize', schedule)
      viewport?.removeEventListener('scroll', schedule)
      document.removeEventListener('pointerdown', outside, true)
    }
  }, [open, input, popup, maxHeight, minWidth, close])

  function clearTouch() {
    clearTimeout(releaseTimer.current)
    touch.current = null
  }

  function release() {
    clearTouch()
    if (document.activeElement === input.current) refresh.current?.()
    else close()
  }

  function optionEvents(choose, { blur = blurAfterSelection } = {}) {
    function select() {
      clearTouch()
      choose()
      if (blur) input.current?.blur()
    }
    return {
      onPointerDown(event) {
        if (event.button !== 0) return
        event.preventDefault()
        if (event.pointerType === 'touch') {
          clearTimeout(releaseTimer.current)
          touch.current = { ...touch.current, pointerId: event.pointerId }
        }
      },
      onMouseDown(event) { event.preventDefault() },
      onPointerUp(event) {
        if (event.pointerId === touch.current?.pointerId) {
          releaseTimer.current = window.setTimeout(release, 350)
        }
      },
      onPointerCancel(event) {
        if (event.pointerId === touch.current?.pointerId) release()
      },
      onTouchStart(event) {
        if (event.touches.length !== 1) return release()
        const finger = event.changedTouches[0]
        touch.current = { ...touch.current, identifier: finger.identifier, x: finger.screenX, y: finger.screenY }
      },
      onTouchEnd(event) {
        const start = touch.current
        if (!start) return
        const finger = Array.from(event.changedTouches).find(({ identifier }) => identifier === start.identifier)
        if (!finger || event.touches.length || Math.hypot(finger.screenX - start.x, finger.screenY - start.y) >= 10) {
          release()
          return
        }
        if (!event.cancelable) return
        // Take the tap while the keyboard still has its original viewport.
        // Cancelling touchend also suppresses the delayed click on the revealed form.
        event.preventDefault()
        select()
      },
      onTouchCancel: release,
      onClick: select,
    }
  }

  return { touch, optionEvents }
}
