const interactive = 'a, button, input, select, textarea, label, summary, [contenteditable], [role="button"], [role="link"]'

export default function RecordRow({ as: Tag = 'tr', onActivate, ...props }) {
  function activate(event) {
    if (event.defaultPrevented || event.target.closest(interactive)) return
    const selection = window.getSelection()
    if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode)) return
    onActivate(event)
  }

  return <Tag {...props} data-record-action={onActivate ? '' : undefined} onClick={onActivate ? activate : undefined} />
}
