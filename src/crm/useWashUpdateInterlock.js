import { useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { hasPendingCrmWrites, subscribeToCrmWrites } from './data.js'

const focusedEditor = ':is(input:not([type="hidden"], [type="button"], [type="submit"], [type="reset"]), textarea, select, [contenteditable="true"]):not(:disabled, [readonly])'
const visibleEditors = 'form:not([data-wash-update-blocked]), dialog[open], [aria-busy="true"], [data-wash-update-blocked="true"]'

function isEditing(shell) {
  if (!shell || shell.hasAttribute('data-crm-keyboard')) return true
  const focused = document.activeElement
  if (shell.contains(focused) && focused?.matches(focusedEditor) && focused.getClientRects().length) return true
  if (shell.querySelector('.crm-connection-banner[data-visible]')) return true
  return Array.from(shell.querySelectorAll(visibleEditors)).some(editor => editor.getClientRects().length > 0)
}

const noWrites = () => false
const noSubscription = () => () => {}

export default function useWashUpdateInterlock(workspace, enabled, inWorkflow) {
  const saving = useSyncExternalStore(enabled ? subscribeToCrmWrites : noSubscription, enabled ? hasPendingCrmWrites : noWrites, noWrites)
  const [editing, setEditing] = useState(false)

  useLayoutEffect(() => {
    const shell = workspace.current
    if (!enabled || !shell) return
    function measure() { setEditing(isEditing(shell)) }
    let frame = 0
    function schedule() {
      if (frame) return
      frame = requestAnimationFrame(() => { frame = 0; measure() })
    }

    const observer = new MutationObserver(schedule)
    observer.observe(shell, {
      subtree: true, childList: true, attributes: true,
      attributeFilter: ['open', 'hidden', 'aria-busy', 'data-wash-update-blocked', 'data-crm-keyboard', 'data-visible'],
    })
    shell.addEventListener('focusin', schedule)
    shell.addEventListener('focusout', schedule)
    measure()
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      shell.removeEventListener('focusin', schedule)
      shell.removeEventListener('focusout', schedule)
    }
  }, [enabled, workspace])

  function canReload() {
    return enabled && !inWorkflow && !hasPendingCrmWrites() && !isEditing(workspace.current)
  }

  return { blocked: !enabled || inWorkflow || saving || editing, canReload }
}
