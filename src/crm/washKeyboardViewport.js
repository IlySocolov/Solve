const editable = 'input:not([type="file"], [type="checkbox"], [type="radio"], [readonly]), textarea:not([readonly]), [contenteditable="true"]'

export default function syncWorkspaceKeyboardViewport(shell, workArea, viewport, {
  findScroller = (input) => input.closest('dialog[open]') ?? workArea,
  insetProperty = '--wash-keyboard-inset',
} = {}) {
  let frame = 0
  let recovery = 0
  let keyboardDismissed = false

  function resetGeometry() {
    shell.removeAttribute('data-crm-keyboard')
    shell.style.removeProperty('--crm-visible-height')
    shell.style.removeProperty('--crm-visible-top')
    if (insetProperty) shell.style.removeProperty(insetProperty)
  }

  function resetPageOrigin() {
    const root = document.scrollingElement
    if (root) root.scrollTop = 0
    if (window.scrollY) window.scrollTo(window.scrollX, 0)
  }

  function measure() {
    frame = 0
    const input = document.activeElement
    const editing = shell.contains(input) && input.matches(editable)
    const layoutHeight = shell.clientHeight
    const unzoomed = Math.abs(viewport.scale - 1) < .01
    const keyboardOpen = layoutHeight - viewport.height > 80
    if (!editing || !unzoomed || !keyboardOpen || keyboardDismissed) {
      resetGeometry()
      if ((!editing || !keyboardOpen || keyboardDismissed) && unzoomed) resetPageOrigin()
      return
    }

    // Keep Safari's keyboard geometry local to the workspace while preserving
    // the outer shell's layout height if WebKit reports an old visual viewport.
    const height = Math.round(viewport.height)
    const top = Math.max(0, Math.round(viewport.offsetTop))
    const bottom = top + height
    shell.setAttribute('data-crm-keyboard', '')
    shell.style.setProperty('--crm-visible-height', height + 'px')
    shell.style.setProperty('--crm-visible-top', top + 'px')
    if (insetProperty) shell.style.setProperty(insetProperty, Math.max(0, layoutHeight - bottom) + 'px')

    const scroller = findScroller(input)
    if (!scroller?.contains(input)) return
    const area = scroller.getBoundingClientRect()
    const inputBox = input.getBoundingClientRect()
    const visibleBottom = Math.min(area.bottom, bottom) - 12
    const visibleTop = Math.max(area.top, top) + 8
    if (inputBox.bottom > visibleBottom) scroller.scrollTop += inputBox.bottom - visibleBottom
    else if (inputBox.top < visibleTop) scroller.scrollTop -= visibleTop - inputBox.top
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(measure)
  }

  function recover() {
    schedule()
    clearTimeout(recovery)
    recovery = window.setTimeout(schedule, 300)
  }

  function focusInput() {
    keyboardDismissed = false
    recover()
  }

  function reopenInput(event) {
    if (keyboardDismissed && event.target instanceof Element && event.target.closest(editable)) focusInput()
  }

  function dismissKeyboard() {
    keyboardDismissed = true
    resetGeometry()
    recover()
  }

  function resetForPageVisibility() {
    if (!document.hidden) dismissKeyboard()
  }

  viewport.addEventListener('resize', schedule)
  viewport.addEventListener('scroll', schedule)
  shell.addEventListener('focusin', focusInput)
  shell.addEventListener('focusout', recover)
  shell.addEventListener('pointerdown', reopenInput)
  window.addEventListener('resize', recover)
  window.addEventListener('blur', dismissKeyboard)
  window.addEventListener('focus', recover)
  window.addEventListener('pageshow', dismissKeyboard)
  document.addEventListener('visibilitychange', resetForPageVisibility)
  schedule()

  return () => {
    cancelAnimationFrame(frame)
    clearTimeout(recovery)
    viewport.removeEventListener('resize', schedule)
    viewport.removeEventListener('scroll', schedule)
    shell.removeEventListener('focusin', focusInput)
    shell.removeEventListener('focusout', recover)
    shell.removeEventListener('pointerdown', reopenInput)
    window.removeEventListener('resize', recover)
    window.removeEventListener('blur', dismissKeyboard)
    window.removeEventListener('focus', recover)
    window.removeEventListener('pageshow', dismissKeyboard)
    document.removeEventListener('visibilitychange', resetForPageVisibility)
    resetGeometry()
  }
}
