import { useEffect, useId, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { CrmNavigationIcon } from './ServiceNavigation.jsx'
import { MARKETING_PAGE, marketingSectionUnread, navigationUnreadLabel, visibleCrmSections } from './serviceNavigation.js'

export const workspacePhoneQuery = '(max-width: 560px), (max-height: 500px) and (pointer: coarse)'

function isDrawerBackdrop(event) {
  if (event.target !== event.currentTarget) return false
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
  return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom
}

export default function WorkspaceNavigationDrawer({ page, activePage = page, theme, sections, pluginSettings,
  canViewPage, canManageBilling, onNavigate, dialogLabel, sectionsLabel, messengerUnread = 0, marketingUnread }) {
  const drawer = useRef(null)
  const trigger = useRef(null)
  const backdropPressed = useRef(false)
  const drawerId = useId()
  const [open, setOpen] = useState(false)
  const available = visibleCrmSections(sections, (id) => canViewPage(id) && (id !== 'billing-admin' || canManageBilling), pluginSettings)

  useEffect(() => {
    const media = window.matchMedia(workspacePhoneQuery)
    const closeForWideScreen = () => { if (!media.matches) drawer.current?.close() }
    media.addEventListener('change', closeForWideScreen)
    return () => media.removeEventListener('change', closeForWideScreen)
  }, [])

  useEffect(() => { drawer.current?.close() }, [page])

  function showDrawer() {
    const dialog = drawer.current
    if (!dialog || dialog.open || !window.matchMedia(workspacePhoneQuery).matches) return
    backdropPressed.current = false
    dialog.showModal()
    dialog.querySelector('[aria-current="page"]')?.focus()
    setOpen(true)
  }

  function choosePage(target) {
    drawer.current.close()
    onNavigate(target)
  }

  return <>
    <button ref={trigger} type="button" className="btn ghost wash-workspace-menu-trigger" aria-label="Открыть меню"
      aria-haspopup="dialog" aria-expanded={open} aria-controls={drawerId} onClick={showDrawer}>
      <span className="wash-workspace-menu-icon" aria-hidden="true" />
    </button>
    <dialog ref={drawer} id={drawerId} className="wash-workspace-drawer" aria-label={dialogLabel}
      onClose={() => {
        setOpen(false)
        if (window.matchMedia(workspacePhoneQuery).matches) trigger.current?.focus({ preventScroll: true })
      }}
      onPointerDown={(event) => { backdropPressed.current = isDrawerBackdrop(event) }}
      onClick={(event) => {
        if (backdropPressed.current && isDrawerBackdrop(event)) drawer.current.close()
        backdropPressed.current = false
      }}>
      <div className="wash-workspace-drawer-head">
        <img className="crm-service-brand-logo" src={theme === 'dark' ? '/brand/solve-logo-dark.svg' : '/brand/solve-logo.svg'}
          alt="SOLVE" width={124} height={33} />
        <button type="button" className="btn ghost wash-workspace-menu-close" aria-label="Закрыть меню"
          onClick={() => drawer.current.close()}><Icon name="close" size={18} /></button>
      </div>
      <nav className="wash-workspace-drawer-nav" aria-label={sectionsLabel}>
        {available.map((section) => {
          const { id, target = id, label, icon, children } = section
          const unread = id === 'messenger' ? messengerUnread : marketingSectionUnread(section, marketingUnread)
          const marketingHighlighted = id === MARKETING_PAGE && unread > 0 || undefined
          const accessibleName = navigationUnreadLabel(label, unread, id === 'messenger' ? 'сообщений' : undefined)
          if (!children) return <button key={id} type="button" aria-current={activePage === target ? 'page' : undefined}
            aria-label={accessibleName} data-marketing-unread={marketingHighlighted} onClick={() => choosePage(target)}>
            <CrmNavigationIcon icon={icon} size={18} unread={unread} />{label}
          </button>
          return <details key={id} open={children.some(([child]) => child === activePage) || undefined}>
            <summary aria-label={accessibleName} data-marketing-unread={marketingHighlighted}>
              <CrmNavigationIcon icon={icon} size={18} unread={unread} />{label}<Icon name="chevDown" size={14} />
            </summary>
            <div className="wash-workspace-drawer-children">
              {children.map(([child, title, glyph]) => {
                const childUnread = id === MARKETING_PAGE ? marketingUnread?.[child] ?? 0 : 0
                return <button key={child} type="button" aria-current={activePage === child ? 'page' : undefined}
                  aria-label={navigationUnreadLabel(title, childUnread)} data-marketing-unread={childUnread > 0 || undefined}
                  onClick={() => choosePage(child)}>
                  <CrmNavigationIcon icon={glyph} size={18} unread={childUnread} />{title}
                </button>
              })}
            </div>
          </details>
        })}
      </nav>
    </dialog>
  </>
}
