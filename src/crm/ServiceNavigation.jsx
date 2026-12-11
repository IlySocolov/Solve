import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { MARKETING_PAGE, marketingSectionUnread, navigationUnreadLabel, serviceSections, visibleCrmSections } from './serviceNavigation.js'

export function CrmNavigationIcon({ icon, size, unread }) {
  return unread > 0
    ? <span className="crm-messenger-nav-count" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>
    : <Icon name={icon} size={size} />
}

export default function ServiceNavigation({ page, onNavigate, canViewPage, canManageBilling, pluginSettings = [], messengerUnread = 0,
  marketingUnread, sections = serviceSections, enterprise = 'service', activePage = page }) {
  const panelId = useId()
  const nav = useRef(null)
  const indicator = useRef(null)
  const panel = useRef(null)
  const opener = useRef(null)
  const [expanded, setExpanded] = useState(null)
  const canDisplay = (target) => canViewPage(target) && (target !== 'billing-admin' || canManageBilling)
  const available = visibleCrmSections(sections, canDisplay, pluginSettings)
  const open = expanded?.from === page ? available.find(({ id, children }) => children && id === expanded.id) : null
  const menuId = open?.id
  const menuItemCount = open?.children?.length ?? 0
  const activeSection = available.find(({ id, target, children }) =>
    children ? children.some(([child]) => child === activePage) : (target ?? id) === activePage)?.id
  const visibleSections = available.map(({ id }) => id).join(' ')

  useLayoutEffect(() => {
    if (!activeSection) return
    const navigation = nav.current
    const marker = indicator.current
    const button = navigation.querySelector('button[aria-current="page"]')
    if (!button) return

    function place() {
      const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = button
      Object.assign(marker.style, {
        width: `${offsetWidth}px`,
        height: `${offsetHeight}px`,
        transform: `translate(${offsetLeft}px, ${offsetTop}px)`,
      })
      marker.dataset.positioned = ''
    }

    place()
    const observer = new ResizeObserver(place)
    observer.observe(navigation)
    navigation.querySelectorAll('button').forEach((tab) => observer.observe(tab))
    return () => observer.disconnect()
  }, [activeSection, visibleSections])

  useEffect(() => {
    nav.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [page])

  useLayoutEffect(() => {
    if (!menuId) return
    const menu = panel.current
    const trigger = opener.current
    const navigation = nav.current
    const header = menu?.offsetParent
    if (!trigger || !navigation || !header) return

    function place() {
      const anchor = trigger.getBoundingClientRect()
      const visible = navigation.getBoundingClientRect()
      if (anchor.right <= visible.left || anchor.left >= visible.right) {
        setExpanded(null)
        return
      }
      const bounds = header.getBoundingClientRect()
      const viewportHeight = document.documentElement.clientHeight
      const viewportMargin = 8
      let top = anchor.bottom + 6
      if (menuId === 'settings') {
        const availableBelow = viewportHeight - top - viewportMargin
        const maxColumns = visible.width >= 300 ? 3 : 2
        let shortestHeight = Infinity
        let bestColumns = 1
        function setColumns(columns) {
          menu.style.setProperty('--submenu-columns', columns)
          menu.style.setProperty('--submenu-rows', Math.ceil(menuItemCount / columns))
        }
        for (let columns = 1; columns <= maxColumns; columns++) {
          setColumns(columns)
          const height = menu.offsetHeight
          if (height < shortestHeight) {
            shortestHeight = height
            bestColumns = columns
          }
          if (height <= availableBelow) break
        }
        setColumns(bestColumns)
        top = Math.min(top, Math.max(viewportMargin, viewportHeight - shortestHeight - viewportMargin))
      }
      menu.style.setProperty('--submenu-anchor-left', `${anchor.left - bounds.left - header.clientLeft}px`)
      menu.style.setProperty('--submenu-anchor-top', `${top - bounds.top - header.clientTop}px`)
      menu.style.setProperty('--submenu-available-height', `${Math.max(0, viewportHeight - top - viewportMargin)}px`)
    }

    place()
    const observer = new ResizeObserver(place)
    observer.observe(header)
    observer.observe(trigger)
    navigation.addEventListener('scroll', place, { passive: true })
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      navigation.removeEventListener('scroll', place)
      window.removeEventListener('resize', place)
    }
  }, [menuId, menuItemCount])

  useEffect(() => {
    if (!open?.id) return
    const initial = panel.current?.querySelector('[aria-current="page"]') ?? panel.current?.querySelector('a')
    initial?.focus({ preventScroll: true })
    function closeOutside(event) {
      if (!nav.current?.contains(event.target) && !panel.current?.contains(event.target)) setExpanded(null)
    }
    function escape(event) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      setExpanded(null)
      opener.current?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('focusin', closeOutside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('focusin', closeOutside)
      document.removeEventListener('keydown', escape)
    }
  }, [open?.id])

  function chooseSection(event, section) {
    if (!section.children) {
      setExpanded(null)
      onNavigate(section.target ?? section.id)
      return
    }
    opener.current = event.currentTarget
    setExpanded(open?.id === section.id ? null : { id: section.id, from: page })
  }

  return <>
    <nav ref={nav} className="crm-service-navigation" aria-label={enterprise === 'wash' ? 'Разделы автомойки' : 'Разделы сервиса'}>
      <span ref={indicator} className="crm-service-nav-indicator" aria-hidden="true" hidden={!activeSection} />
      {available.map((section) => {
        const { id, label, icon, children } = section
        const current = activeSection === id
        const isOpen = open?.id === id
        const unread = id === 'messenger' ? messengerUnread : marketingSectionUnread(section, marketingUnread)
        return <button type="button" key={id} aria-current={current ? 'page' : undefined}
          aria-expanded={children ? isOpen : undefined} aria-controls={isOpen ? panelId : undefined}
          aria-label={navigationUnreadLabel(label, unread, id === 'messenger' ? 'сообщений' : undefined)}
          data-messenger-unread={id === 'messenger' && unread > 0 || undefined}
          data-marketing-unread={id === MARKETING_PAGE && unread > 0 || undefined}
          onClick={(event) => chooseSection(event, section)}>
          <CrmNavigationIcon icon={icon} size={17} unread={unread} />
          <span>{label}</span>
          {children && <Icon className="crm-service-nav-chevron" name="chevDown" size={13} />}
        </button>
      })}
    </nav>
    {open?.children && <nav id={panelId} ref={panel} className="crm-service-submenu"
      data-settings-menu={open.id === 'settings' || undefined} aria-label={`Раздел «${open.label}»`}>
      <span className="crm-service-submenu-title">{open.label}</span>
      <ul>{open.children.map(([target, label, icon]) => {
        const unread = open.id === MARKETING_PAGE ? marketingUnread?.[target] ?? 0 : 0
        return <li key={target}><a href={`#/${enterprise}/${target}`} aria-current={target === page ? 'page' : undefined}
          aria-label={navigationUnreadLabel(label, unread)} data-marketing-unread={unread > 0 || undefined}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            event.preventDefault()
            setExpanded(null)
            opener.current?.focus({ preventScroll: true })
            onNavigate(target)
          }}>
          <CrmNavigationIcon icon={icon} size={17} unread={unread} /><span>{label}</span>
          {target === page && <Icon name="check" size={15} />}
        </a></li>
      })}</ul>
    </nav>}
  </>
}
