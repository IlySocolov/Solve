import { Fragment, lazy, startTransition, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Icon from './components/Icon.jsx'
import ConfirmActionProvider from './components/ConfirmActionProvider.jsx'
import CrmErrorNotice from './components/CrmErrorNotice.jsx'
import CrmLoading from './components/CrmLoading.jsx'
import OfflineConnection from './components/OfflineConnection.jsx'
import WashConnection from './components/WashConnection.jsx'
import WashAppUpdate from './components/WashAppUpdate.jsx'
import { Toasts } from './components/ui.jsx'
import ValidationHint from './components/ValidationHint.jsx'
import ShiftPage from './crm/ShiftPage.jsx'
import OrderDialog from './crm/OrderDialog.jsx'
import ServiceBookings, { ServiceBookingWindow } from './crm/ServiceBookings.jsx'
import WashBookings from './crm/WashBookings.jsx'
import WashCatalogSettings from './crm/WashCatalogSettings.jsx'
import WashOrganizationSettings from './crm/WashOrganizationSettings.jsx'
import { WashCheckoutSettings } from './crm/WashCheckoutSettings.jsx'
import { WASH_CHECKOUT_SETTINGS_SECTIONS } from './crm/wash-checkout-settings.js'
import WashIntakeSteps from './crm/WashIntakeSteps.jsx'
import WashIntakeExit from './crm/WashIntakeExit.jsx'
import {
  discardWashIntakeDraft, readWashIntakeDraft, restoreWashIntakeContact, snapshotWashIntake, storeWashIntakeDraft,
} from './crm/wash-intake-draft.js'
import useWashCameraSession from './crm/useWashCameraSession.js'
import syncWorkspaceKeyboardViewport from './crm/washKeyboardViewport.js'
import { compactDetailingViewport } from './crm/detailingViewport.js'
import { intakeId } from './crm/detailingIntakeId.js'
import useWashUpdateInterlock from './crm/useWashUpdateInterlock.js'
import useWorkspaceLiveUpdates from './crm/useWashLiveUpdates.js'
import WashOrderView from './crm/WashOrderView.jsx'
import WashRetailSale from './crm/WashRetailSale.jsx'
import WashNavigationDiscard from './crm/WashNavigationDiscard.jsx'
import WashDeliveryCorrections from './crm/WashDeliveryCorrections.jsx'
import WashGlobalSearch from './crm/WashGlobalSearch.jsx'
import BranchWorkplaces from './crm/BranchWorkplaces.jsx'
import { washSearchPages } from './crm/washGlobalSearch.js'
import { readWashNavigation, washNavigationHash } from './crm/wash-navigation.js'
import { WashIntake, WashShift, WashTopBar } from './crm/WashWorkspace.jsx'
import { prepareWashVehiclePhoto } from './crm/washPlateRecognition.js'
import { ServiceAccess, ServiceProfile } from './crm/ServiceAccess.jsx'
import { readWorkspaceTheme, saveWorkspaceTheme, workspaceThemeColor } from './crm/workspaceTheme.js'
import ServiceNavigation from './crm/ServiceNavigation.jsx'
import WorkspaceNavigationDrawer from './crm/WorkspaceNavigationDrawer.jsx'
import ServiceSearch from './crm/ServiceSearch.jsx'
import { MARKETING_DASHBOARD_PAGE, MARKETING_PAGE, serviceMarketingPages, serviceSearchPages, serviceSections } from './crm/serviceNavigation.js'
import useServiceMessenger from './crm/useServiceMessenger.js'
import avitoMessengerLogo from './crm/messenger-icons/avito.svg'
import maxMessengerLogo from './crm/messenger-icons/max.png'
import telegramMessengerLogo from './crm/messenger-icons/telegram.svg'
import whatsappMessengerLogo from './crm/messenger-icons/whatsapp.png'
import useBranchPlugins from './crm/useBranchPlugins.js'
import useMarketingDashboard from './crm/useMarketingDashboard.js'
import { activeBranchPluginSettings, branchPluginSettingKey } from './crm/branchPluginSettings.js'
import { useServiceTelephony } from './crm/useServiceTelephony.js'
import useServiceBrowserCalling from './crm/useServiceBrowserCalling.js'
import ServiceNotifications from './crm/ServiceNotifications.jsx'
import EmployeeShiftsPage from './crm/EmployeeShiftsPage.jsx'
import EmployeeWorkHistory from './crm/EmployeeWorkHistory.jsx'
import ServiceSettingsPage from './crm/ServiceSettingsPage.jsx'
import InventoryPage from './crm/InventoryPage.jsx'
import { BranchCameraShiftFacts } from './crm/BranchCameraPlugin.jsx'
import { DemoPaymentOperation } from './crm/DemoOrderPayment.jsx'
import useDemoPaymentFlow from './crm/useDemoPaymentFlow.js'
import useTerminalCheckout from './crm/useTerminalCheckout.js'
import useSbpCheckout from './crm/useSbpCheckout.js'
import WashEmployees from './crm/WashEmployees.jsx'
import BillingAdminPage from './crm/BillingAdminPage.jsx'
import { ClientsPage, JournalPage, ServiceCatalogPage, WashSettingsPage } from './crm/RecordsPages.jsx'
import { api, crmApiPath, moscowDate, updateRecord } from './crm/data.js'
import { formatStoredPhone } from './crm/phone-format.js'
import useOfflineService, { offlineIdentity, overlayOfflineState } from './crm/useOfflineService.js'
import { readOrderRecovery, writeOrderRecovery } from './crm/orderRecovery.js'
import { getOfflineLocal, offlineOperations, putOfflineLocal, unavailable } from './crm/offlineStorage.js'
import { defaultServiceProfileName, primaryServiceCompanyId } from '../shared/service-document-profile.mjs'

const ENTERPRISES = { wash: 'Автомойка', service: 'Автосервис' }
const SERVICE_SESSION_EVENT = 'carwash-service-session'
const messengerLogos = new Map([
  ['avito', avitoMessengerLogo], ['max', maxMessengerLogo],
  ['telegram', telegramMessengerLogo], ['whatsapp', whatsappMessengerLogo],
])
const CarWorkbench = lazy(() => import('./crm/CarWorkbench.jsx'))
const FinancePage = lazy(() => import('./crm/FinancePage.jsx'))
const OrganizationsPage = lazy(() => import('./crm/OrganizationsPage.jsx'))
const ServiceMessengerInbox = lazy(() => import('./crm/ServiceMessengerInbox.jsx'))
const ServiceTelephonyPage = lazy(() => import('./crm/ServiceTelephony.jsx').then((module) => ({ default: module.ServiceTelephonyPage })))
const ServiceIncomingCall = lazy(() => import('./crm/ServiceTelephony.jsx').then((module) => ({ default: module.ServiceIncomingCall })))
const ServiceBrowserCall = lazy(() => import('./crm/ServiceBrowserCall.jsx'))
const ServiceCallContact = lazy(() => import('./crm/ServiceCallContact.jsx'))
const BranchPluginSettings = lazy(() => import('./crm/BranchPluginSettings.jsx'))
const WebsiteLeads = lazy(() => import('./crm/WebsiteLeads.jsx'))
const MarketingDashboard = lazy(() => import('./crm/MarketingDashboard.jsx'))
const DetailingIntake = lazy(() => import('./crm/DetailingIntake.jsx'))
const PLUGINS_PAGE = 'settings-plugins'
const communicationHistoryPages = new Set(['marketing-telephony', 'messenger', 'marketing-requests'])
const communicationSettingsPages = new Set(['settings-telephony', 'settings-messengers', 'settings-website-leads'])
const dashboardSourcePages = { telephony: 'marketing-telephony', website_leads: 'marketing-requests', messenger: 'messenger' }
const branchOperationsRoles = ['owner', 'manager', 'administrator']
const inspectionHandoffRoles = [...branchOperationsRoles, 'receptionist']
const receptionistPages = new Set(['booking', 'orders', 'clients', 'organizations'])
const administratorStaffSettings = new Set([
  'employee-shifts', 'employee-work-history', 'settings-employee-departments', 'settings-employee-brigades',
  'settings-employee-motivations', 'settings-employee-payouts',
])
const WORKSPACE_PLUGIN_KEYS = ['camera_monitoring', 'fiscal_receipts', 'sbp']
const DEMO_TENDERS = new Set(['cash', 'card', 'sbp'])
const SERVICE_SETTINGS_PAGES = ['settings', 'settings-bays', 'settings-warehouses', 'settings-employees', 'settings-organization', 'settings-billing', 'billing-admin', 'catalog',
  PLUGINS_PAGE, 'settings-inspection-device',
  'settings-employee-departments', 'settings-employee-brigades', 'settings-employee-motivations', 'settings-employee-payouts',
  'settings-messengers', 'settings-telephony', 'settings-website-leads']
const SERVICE_INVENTORY_PAGES = { inventory: 'stock', 'inventory-movements': 'movements', 'inventory-procurements': 'procurements' }
const WASH_INVENTORY_PAGES = { inventory: 'stock', 'inventory-movements': 'movements' }
const WASH_SETTINGS_SECTIONS = {
  'settings-organization': { kind: 'organization', title: 'Реквизиты и рабочие часы', icon: 'building' },
  'settings-price': { kind: 'vehicleCategories', title: 'Классы и тарифы', icon: 'layers' },
  'settings-services': { kind: 'services', title: 'Услуги', icon: 'folder' },
  'settings-posts': { kind: 'bays', title: 'Боксы', icon: 'serviceBay' },
  'settings-staff': { kind: 'employees', title: 'Сотрудники', icon: 'users' },
  ...WASH_CHECKOUT_SETTINGS_SECTIONS,
}
const WASH_PLUGIN_SETTINGS = { [PLUGINS_PAGE]: { title: 'Плагины', icon: 'plug' } }

function mergeWashSnapshot(current, incoming) {
  if (!current) return incoming
  const previous = new Map(current.orders.map(order => [order.id, order]))
  const incomingIds = new Set(incoming.orders.map(order => order.id))
  const updated = incoming.orders.map(order => {
    const saved = previous.get(order.id)
    return saved?.updatedAt > order.updatedAt ? saved : order
  })
  const orders = [...current.orders.filter(order => !incomingIds.has(order.id)), ...updated]
  const washCheckoutSettings = current.washCheckoutSettings?.version > incoming.washCheckoutSettings?.version
    ? current.washCheckoutSettings : incoming.washCheckoutSettings
  const washHours = current.washHours?.version > (incoming.washHours?.version ?? 0) ? current.washHours : incoming.washHours
  const plugins = { branchPlugins: incoming.branchPlugins ?? current.branchPlugins, demoPayments: incoming.demoPayments ?? current.demoPayments }
  if (current.washSetup?.version > incoming.washSetup?.version) {
    const { washSetup, services, vehicleCategories } = current
    return { ...incoming, ...plugins, orders, washCheckoutSettings, washHours, washSetup, services, vehicleCategories }
  }
  return { ...incoming, ...plugins, orders, washCheckoutSettings, washHours }
}

function mergeDetailingSnapshot(current, incoming) {
  if (!current) return incoming
  const previous = new Map(current.orders.map((order) => [order.id, order]))
  const orders = incoming.orders.map((order) => {
    const saved = previous.get(order.id)
    return saved?.updatedAt > order.updatedAt ? saved : order
  })
  return { ...incoming, orders }
}
const WASH_SEARCH_PAGES = [
  ...washSearchPages({ ...WASH_SETTINGS_SECTIONS, ...WASH_PLUGIN_SETTINGS }),
  ...serviceSearchPages((page) => page === MARKETING_DASHBOARD_PAGE || communicationHistoryPages.has(page) || communicationSettingsPages.has(page)),
]
const NAV = [
  ['shift', 'Смена', 'dashboard'],
  ['booking', 'Запись', 'calendar'],
  ['orders', 'Заказы', 'briefcase'],
  ['inventory', 'Склад', 'layers', 'service'],
  ['clients', 'Клиенты', 'users'],
  ['finance', 'Финансы', 'chart'],
  ['settings-employees', 'Сотрудники', 'users', 'service'],
  ['settings', 'Настройки', 'layers'],
]

function enterprisePage(enterprise, page) {
  if (page === PLUGINS_PAGE || page === 'settings-demo-payments') return PLUGINS_PAGE
  if (page === 'settings-marketing' || page === 'settings-plugin-marketing') return 'settings'
  if (branchPluginSettingKey(page)) return page
  if ([MARKETING_PAGE, MARKETING_DASHBOARD_PAGE].includes(page) || communicationHistoryPages.has(page) || communicationSettingsPages.has(page)) return page
  if (enterprise === 'service' && page === 'settings-employee-roles') return 'settings'
  if (enterprise === 'service' && page === 'documents') return 'orders'
  if (enterprise === 'service' && (['body', 'employee-shifts', 'employee-work-history', 'organizations'].includes(page) ||
    SERVICE_SETTINGS_PAGES.includes(page) || Object.hasOwn(SERVICE_INVENTORY_PAGES, page))) return page
  if (enterprise === 'wash' && (Object.hasOwn(WASH_SETTINGS_SECTIONS, page) || Object.hasOwn(WASH_INVENTORY_PAGES, page))) return page
  return NAV.some(([id, , , onlyFor]) => id === page && (!onlyFor || onlyFor === enterprise)) ? page : 'shift'
}

function readRoute(tenantEnterprise, detailing) {
  const [company, page, orderId] = window.location.hash.replace(/^#\/?/, '').split('/')
  const enterprise = tenantEnterprise ?? (company === 'service' ? 'service' : 'wash')
  if (detailing && page === 'intake') return {
    enterprise, page: 'shift', detailingOrderId: /^[\w-]{1,100}$/.test(orderId ?? '') ? orderId : null,
  }
  const route = enterprise === 'wash' ? readWashNavigation(window.location.hash, (value) => enterprisePage('wash', value))
    : { enterprise, page: enterprisePage(enterprise, page) }
  if (!communicationHistoryPages.has(route.page)) return route
  return { ...route,
    ...(window.history.state?.communicationHistory === route.page && { communicationHistory: true }),
    ...(window.history.state?.dashboardReturnPage === route.page && { dashboardReturn: true }),
  }
}

function firstRoute(tenantEnterprise, detailing) {
  const route = readRoute(tenantEnterprise, detailing)
  const previous = window.history.state?.washOrderOnUpdate
  return route.enterprise === 'wash' && !route.orderId && previous?.id
    ? { ...route, orderId: previous.id, readOnly: previous.readOnly } : route
}

function currentWashEntry(route) {
  const saved = window.history.state?.solveWashNavigation
  const legacy = window.history.state?.washOrderOnUpdate
  return { hash: washNavigationHash(route), route,
    chain: saved?.chain ?? (crypto.randomUUID?.() ?? String(crypto.getRandomValues(new Uint32Array(2)))),
    index: saved?.index ?? 0, parent: saved?.parent ?? null, readOnly: saved?.readOnly ?? route.readOnly ?? legacy?.readOnly }
}

function setWashEntry(entry, replace) {
  const { hash, chain, index, parent, readOnly, route } = entry
  const previous = replace ? window.history.state : null
  window.history[replace ? 'replaceState' : 'pushState']({
    ...previous, solveWashNavigation: { chain, index, parent, readOnly },
    communicationHistory: route.communicationHistory ? route.page : undefined,
    dashboardReturnPage: route.dashboardReturn ? route.page : undefined,
  }, '', hash)
}

function CrmBrand({ onClick, label, serviceTheme }) {
  if (serviceTheme) {
    return (
      <button type="button" className="brand crm-brand crm-service-brand-button" onClick={onClick} aria-label={label}>
        <img className="crm-service-brand-logo" src={serviceTheme === 'dark' ? '/brand/solve-logo-dark.svg' : '/brand/solve-logo.svg'}
          alt="" width={124} height={33} />
      </button>
    )
  }
  return (
    <button type="button" className="brand crm-brand" onClick={onClick} aria-label={label}>
      <svg className="crm-brand-mark" viewBox="306 84 1558 490" aria-hidden="true">
        <defs>
          <filter id="crm-logo-cutout" colorInterpolationFilters="sRGB">
            <feColorMatrix type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 1.3 0 0 -.08" />
          </filter>
        </defs>
        <image href="/kuzovtech-logo.webp" width="2172" height="724" filter="url(#crm-logo-cutout)" onError={({ currentTarget }) => {
          if (currentTarget.getAttribute('href')?.endsWith('.webp')) currentTarget.setAttribute('href', '/kuzovtech-logo.png')
        }} />
      </svg>
    </button>
  )
}

function EnterprisePicker({ enterprise, page, navigate }) {
  return (
    <div className="crm-enterprise-identity">
      <label className="crm-enterprise-select">
        <Icon name="building" size={18} />
        <select aria-label="Предприятие" value={enterprise} onChange={(event) => navigate(event.target.value, page)}>
          {Object.entries(ENTERPRISES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <Icon name="chevDown" size={15} />
      </label>
    </div>
  )
}

function CrmTopBar({ enterprise, page, navigate, search, canViewPage, user, onSessionAction, tenantWorkspace }) {
  const nav = useRef(null)
  const bubble = useRef(null)
  const mainLabel = enterprise === 'service' ? 'Главная' : 'Смена'
  const activePage = SERVICE_SETTINGS_PAGES.includes(page) || Object.hasOwn(WASH_SETTINGS_SECTIONS, page) ? 'settings' : page

  useEffect(() => {
    const position = () => {
      const tab = nav.current?.querySelector('[aria-current="page"]')
      if (!tab || !bubble.current) return
      Object.assign(bubble.current.style, {
        width: `${tab.offsetWidth}px`,
        height: `${tab.offsetHeight}px`,
        transform: `translate(${tab.offsetLeft}px, ${tab.offsetTop}px)`,
      })
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(nav.current)
    return () => observer.disconnect()
  }, [enterprise, page])

  return (
    <header className="topbar crm-topbar">
      <div className="crm-brand-area">
        <CrmBrand onClick={() => navigate(enterprise, 'shift')} label={`${tenantWorkspace ? 'SOLVE' : 'КУЗОВТЕХ'} · ${mainLabel}`}
          serviceTheme={tenantWorkspace ? 'dark' : undefined} />
      </div>
      <nav className="nav crm-nav" ref={nav} aria-label="Разделы сервиса">
        <span className="nav-bubble ready" ref={bubble} aria-hidden="true" hidden={page === 'body'} />
        {NAV.filter(([id, , , onlyFor]) => (!onlyFor || onlyFor === enterprise) && canViewPage(id)).map(([id, label, icon], index) => (
          <button key={id} type="button" aria-current={activePage === id ? 'page' : undefined}
            className={`nav-tab ${activePage === id ? 'on' : ''}`} style={{ '--i': index }} onClick={() => navigate(enterprise, id)}
            aria-label={id === 'shift' ? mainLabel : label}>
            <Icon name={icon} size={17} />
            <span className={id === 'settings' ? 'crm-nav-full-label' : undefined}>{id === 'shift' ? mainLabel : label}</span>
            {id === 'settings' && <span className="crm-nav-short-label" aria-hidden="true">Настр.</span>}
          </button>
        ))}
      </nav>
      <div className="tools crm-tools">
        <button type="button" className="tool crm-search-button" onClick={search} aria-label="Поиск по заказам" title="Поиск по заказам (Ctrl+K)">
          <Icon name="search" size={19} />
        </button>
        {!tenantWorkspace && <EnterprisePicker enterprise={enterprise} page={page} navigate={navigate} />}
        {user && <ServiceProfile name={user.fullName || user.name} position={user.position} onAction={onSessionAction} />}
      </div>
    </header>
  )
}

function ServiceTopBar({ page, navigate, detailing, profile, branchName, user, search, searchButtonRef, searchOpen, searchId, onBody, onClassic, onServiceAction, canViewPage, canManageBilling, pluginSettings,
  tenantWorkspace, workspaceLinks, accountControls, connectionNotice, updateNotice, theme, messengerUnread, messengerNotices, marketingUnread }) {
  const switchers = [
    {
      label: 'Предприятие',
      description: profile?.address,
      options: [
        { label: (profile?.name !== defaultServiceProfileName && profile?.name) || branchName || (detailing ? 'Детейлинг' : ENTERPRISES.service), icon: 'building', active: true },
        ...(!tenantWorkspace ? [{ label: ENTERPRISES.wash, icon: 'building', onSelect: () => navigate('wash', page) }] : []),
      ],
    },
    ...(!tenantWorkspace ? [{
      label: 'Режим автосервиса',
      options: [
        { label: 'Рабочий сервис', icon: 'dashboard', active: page !== 'body', onSelect: onClassic },
        { label: 'Кузовные работы', icon: 'layers', active: page === 'body', onSelect: onBody },
      ],
    }] : []),
  ]
  return (
    <header className={`crm-service-topbar service-workspace-topbar${detailing ? ' detailing-workspace-topbar' : ''}`}>
      <div className="crm-service-brand">
        {detailing && <WorkspaceNavigationDrawer page={page} theme={theme} sections={serviceSections}
          pluginSettings={pluginSettings} canViewPage={canViewPage} canManageBilling={canManageBilling}
          messengerUnread={messengerUnread} marketingUnread={marketingUnread} onNavigate={(target) => navigate('service', target)}
          dialogLabel="Меню детейлинга" sectionsLabel="Разделы детейлинга" />}
        <CrmBrand label="SOLVE · Главная" serviceTheme={theme} onClick={() => navigate('service', 'shift')} />
        <span className="crm-service-branch-type">{detailing ? 'Детейлинг' : ENTERPRISES.service}</span>
      </div>
      <div className="crm-service-update">{connectionNotice}{updateNotice}</div>
      <div className="crm-service-account-controls">
        <button ref={searchButtonRef} type="button" className="btn ghost crm-service-search"
          onClick={search} aria-label="Поиск по сервису" title="Поиск по сервису (Ctrl+K)"
          aria-keyshortcuts="Control+K Meta+K" aria-haspopup="dialog" aria-expanded={searchOpen}
          aria-controls={searchOpen ? searchId : undefined}>
          <Icon name="search" size={18} />
        </button>
        {accountControls}
        <ServiceProfile name={user?.fullName || user?.name} position={user?.position} onAction={onServiceAction}
          canLock={!tenantWorkspace} switchers={switchers} links={workspaceLinks} />
        {messengerNotices}
      </div>
      <ServiceNavigation page={page} onNavigate={(target) => navigate('service', target)}
        sections={serviceSections}
        canViewPage={canViewPage} canManageBilling={canManageBilling} pluginSettings={pluginSettings} messengerUnread={messengerUnread}
        marketingUnread={marketingUnread} />
    </header>
  )
}

function AppearanceControl({ theme, onThemeChange }) {
  return (
    <div className="crm-panel crm-settings-row crm-appearance">
      <span className="crm-service-settings-label"><span className="crm-service-settings-icon"><Icon name="layers" size={18} /></span>Тема оформления</span>
      <div className="crm-segments" aria-label="Тема оформления">
        <button type="button" aria-pressed={theme === 'dark'} onClick={() => onThemeChange('dark')}>Тёмная</button>
        <button type="button" aria-pressed={theme === 'light'} onClick={() => onThemeChange('light')}>Светлая</button>
      </div>
    </div>
  )
}

function canManageWashBays(tenant) {
  return tenant?.branch.enterprise === 'wash' && tenant.branch.status === 'active' &&
    ['owner', 'manager'].includes(tenant.role)
}

function canOpenPage(tenant, page) {
  if (tenant?.role === 'receptionist') return receptionistPages.has(page)
  if (page === 'settings-inspection-device') {
    return Boolean(tenant && ['service', 'detailing'].includes(tenant.branch.enterprise) &&
      ['owner', 'manager'].includes(tenant.role))
  }
  if (!tenant) return true
  if (page === 'settings-bays') return ['service', 'detailing'].includes(tenant.branch.enterprise)
  if (tenant.branch.enterprise === 'wash' && page === 'settings-posts') return tenant.branch.status === 'active' &&
    branchOperationsRoles.includes(tenant.role)
  if (page === 'settings' && canManageWashBays(tenant)) return true
  if (tenant.branch.enterprise === 'detailing' && page === 'body') return false
  if (['billing-admin', 'settings-billing'].includes(page)) return false
  if (page === MARKETING_DASHBOARD_PAGE || communicationHistoryPages.has(page)) return branchOperationsRoles.includes(tenant.role)
  if (communicationSettingsPages.has(page)) return ['owner', 'manager'].includes(tenant.role)
  if (tenant.role === 'administrator') return !administratorStaffSettings.has(page)
  return tenant.role !== 'staff' ||
    (!page.startsWith('settings') && !['finance', 'employee-shifts', 'employee-work-history', 'catalog'].includes(page))
}

function pauseWashIntake(intake) {
  if (!intake || intake.stage === 'paused') return intake
  return { ...intake, resumeStage: intake.stage, stage: 'paused' }
}

function restoreWashIntake(snapshot, state) {
  const orderId = snapshot.details?.orderId || snapshot.vehicle?.found?.orderId || snapshot.preset?.arrivalOrderId
  if (orderId && !state.orders.some((order) => order.id === orderId)) return null
  const contact = restoreWashIntakeContact(snapshot.details, state)
  const items = snapshot.preset?.vehicleCategoryId === contact?.vehicleCategoryId ? snapshot.preset?.items : undefined
  return { intent: snapshot.intent, preset: snapshot.preset, stage: snapshot.stage,
    details: contact && { ...snapshot.preset, ...contact, items }, restored: snapshot }
}

export default function App({ tenant = null, sessionError = '', onDismissSessionError } = {}) {
  const tenantWorkspace = Boolean(tenant)
  const detailing = tenant?.branch.enterprise === 'detailing'
  const tenantEnterprise = tenant ? tenant.branch.enterprise === 'wash' ? 'wash' : 'service' : null
  const recoveryScope = tenant?.user?.id
    ? JSON.stringify([tenant.companyPath, tenant.branch.id, tenant.user.id, tenant.role]) : ''
  const [route, setRoute] = useState(() => firstRoute(tenantEnterprise, detailing))
  const { enterprise, page: requestedPage } = route
  const companyAdministrator = tenant?.role === 'administrator'
  const receptionist = tenant?.role === 'receptionist'
  const defaultPage = receptionist ? 'orders' : 'shift'
  const staffMotivationEndpoint = tenant?.role === 'manager' ? crmApiPath('/staff-motivation') : undefined
  const canCoordinateServiceShift = !receptionist
  const canViewFinancials = !receptionist && (enterprise !== 'service' || tenant?.role !== 'staff')
  const canManageCatalog = !tenant || ['owner', 'manager'].includes(tenant.role)
  const canManageOperations = !tenant || branchOperationsRoles.includes(tenant.role)
  const canManagePayments = canManageOperations
  const [data, setData] = useState({})
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [dialog, setDialog] = useState(() => {
    const saved = route.enterprise === 'service' && readOrderRecovery(recoveryScope, 'order')
    if (saved?.draft && (route.detailingOrderId == null || route.detailingOrderId === saved.id)) {
      return { key: 0, enterprise: 'service', id: saved.id, preset: saved.preset,
        initialStatus: saved.initialStatus, documentType: saved.documentType, recoveryDraft: saved.draft }
    }
    if (route.detailingOrderId !== undefined) return { key: 0, enterprise: 'service', id: route.detailingOrderId }
    return route.enterprise === 'wash' && route.orderId
      ? { key: 0, enterprise: 'wash', id: route.orderId, readOnly: currentWashEntry(route).readOnly }
      : null
  })
  const detailingOpen = detailing && dialog?.enterprise === 'service'
  const [washIntake, setWashIntake] = useState(null)
  const [savedWashIntake, setSavedWashIntake] = useState(null)
  const [washIntakeExit, setWashIntakeExit] = useState(null)
  const [washDraftBusy, setWashDraftBusy] = useState(false)
  const [washNetworkOffline, setWashNetworkOffline] = useState(() => !navigator.onLine)
  const [washRecovery, setWashRecovery] = useState(() => readOrderRecovery(recoveryScope, 'wash-intake'))
  const [washRecoveryId] = useState(() => readOrderRecovery(recoveryScope, 'wash-tab')?.id ?? washRecovery?.id ?? intakeId())
  const washVehicleDraft = useRef(null)
  const washServicesDraft = useRef(null)
  const [washCorrectionOrderId, setWashCorrectionOrderId] = useState(null)
  const [documentSetup, setDocumentSetup] = useState(null)
  const [toasts, setToasts] = useState([])
  const [messengerNoticeState, setMessengerNoticeState] = useState(() => ({ scope: null, items: [], target: null }))
  const [focusSearch, setFocusSearch] = useState(0)
  const [washDiscardOpen, setWashDiscardOpen] = useState(false)
  const [washJournalFilters, setWashJournalFilters] = useState({})
  const [serviceSearchOpen, setServiceSearchOpen] = useState(false)
  const [washSearchOpen, setWashSearchOpen] = useState(false)
  const [washSalesOpen, setWashSalesOpen] = useState(false)
  const [searchTarget, setSearchTarget] = useState(null)
  const [serviceSession, setServiceSession] = useState(null)
  const [callBooking, setCallBooking] = useState(() => {
    const saved = readOrderRecovery(recoveryScope, 'call-booking')
    return saved ? { recoveryBooking: saved } : null
  })
  const [bookingRecovery, setBookingRecovery] = useState(() => readOrderRecovery(recoveryScope, 'booking'))
  const [recoveryError, setRecoveryError] = useState('')
  const [callContact, setCallContact] = useState(null)
  const [accessError, setAccessError] = useState('')
  const [accessReload, setAccessReload] = useState(0)
  const [theme, setTheme] = useState(readWorkspaceTheme)
  const authRevision = useRef(0)
  const sequence = useRef(0)
  const workspace = useRef(null)
  const workArea = useRef(null)
  const previousClassic = useRef('shift')
  const washInitialRoute = useRef(route)
  const washPosition = useRef(null)
  const washRollback = useRef(null)
  const washDraftCheck = useRef(null)
  const washDiscardChoice = useRef(null)
  const washScroll = useRef(new Map())
  const searchButton = useRef(null)
  const searchId = useId()
  const service = enterprise === 'service'
  const washWorkspace = !service && tenantWorkspace
  const washOffline = washWorkspace && (washNetworkOffline || Boolean(tenant.cachedSession || tenant.connectionOffline))
  const communicationsWorkspace = service || washWorkspace
  const washDraftBranch = washWorkspace ? tenant.branch.id : null
  const washDraftUser = washWorkspace ? tenant.user.id : null
  const washDraftScope = useMemo(() => washDraftBranch && washDraftUser
    ? [washDraftBranch, washDraftUser] : null, [washDraftBranch, washDraftUser])
  const washAutoScope = useMemo(() => washDraftScope
    ? [...washDraftScope, 'recovery', tenant.role, washRecoveryId] : null, [tenant?.role, washDraftScope, washRecoveryId])
  const washOrderScope = useMemo(() => washDraftScope
    ? [...washDraftScope, tenant.role, washRecoveryId] : null, [tenant?.role, washDraftScope, washRecoveryId])
  useLayoutEffect(() => {
    if (washDraftScope) writeOrderRecovery(recoveryScope, 'wash-tab', { id: washRecoveryId })
  }, [recoveryScope, washDraftScope, washRecoveryId])
  const dialogPreset = dialog?.preset
  const dialogInitialStatus = dialog?.initialStatus
  const dialogDocumentType = dialog?.documentType
  const saveRecovery = useCallback((editor, draft) => {
    if (!recoveryScope) return false
    const stored = writeOrderRecovery(recoveryScope, editor, draft)
    if (draft) setRecoveryError(stored ? '' : 'Не удалось сохранить черновик в браузере.')
    return stored
  }, [recoveryScope])
  const checkpointOrder = useCallback((draft) => saveRecovery('order', draft && {
    id: draft.orderId || undefined, draft, preset: dialogPreset,
    initialStatus: dialogInitialStatus, documentType: dialogDocumentType,
  }), [dialogDocumentType, dialogInitialStatus, dialogPreset, saveRecovery])
  const checkpointBooking = useCallback((draft) => {
    if (!draft) setBookingRecovery(null)
    return saveRecovery('booking', draft)
  }, [saveRecovery])
  const checkpointCallBooking = useCallback((draft) => saveRecovery('call-booking', draft), [saveRecovery])
  const checkpointWashIntake = useCallback(() => {
    if (!washAutoScope || !washIntake || washIntake.stage === 'paused') return
    const snapshot = snapshotWashIntake(washIntake, washVehicleDraft.current, washServicesDraft.current)
    if (!snapshot) return
    saveRecovery('wash-intake', { id: washRecoveryId, intent: snapshot.intent })
    void storeWashIntakeDraft(washAutoScope, snapshot).catch(() => {
      setRecoveryError('Не удалось сохранить черновик приёмки на устройстве.')
    })
  }, [saveRecovery, washAutoScope, washIntake, washRecoveryId])

  const discardWashRecovery = useCallback(async (intent) => {
    if (!washAutoScope || !intent) return
    await discardWashIntakeDraft(washAutoScope, intent)
    saveRecovery('wash-intake', null)
    setWashRecovery(null)
  }, [saveRecovery, washAutoScope])

  useEffect(() => {
    if (!washDraftScope) return
    let active = true
    readWashIntakeDraft(washDraftScope).then((draft) => {
      if (active) setSavedWashIntake(draft ?? null)
    }).catch(() => {})
    return () => { active = false }
  }, [washDraftScope])

  useEffect(() => {
    if (!washDraftScope || washIntake?.stage !== 'paused') return
    let active = true
    const snapshot = snapshotWashIntake(washIntake, washVehicleDraft.current, washServicesDraft.current)
    const persist = snapshot ? storeWashIntakeDraft(washDraftScope, snapshot).then(() => discardWashRecovery(snapshot.intent)) : Promise.resolve()
    persist.then(() => {
      if (!active) return
      if (snapshot) setSavedWashIntake(snapshot)
      setWashIntake(current => current === washIntake ? null : current)
    }).catch(() => {
      if (active) setWashIntakeExit({ returnToOrder: false, error: 'Не удалось сохранить черновик на устройстве.' })
    })
    return () => { active = false }
  }, [discardWashRecovery, washDraftScope, washIntake])
  const washCamera = useWashCameraSession(!service)
  const companyRevision = service ? tenant?.companyRevision : undefined
  const canLoad = tenantWorkspace || serviceSession?.status === 'active'
  const offlineUser = tenant?.user.id
  const tenantRole = tenant?.role
  const cacheIdentity = tenant ? offlineIdentity(`${tenant.companyPath}/b/${tenant.branch.id}`, offlineUser) : null
  const offlineKey = service ? cacheIdentity : null
  const offlineEndpoint = offlineKey && `/api/tenant/session?slug=${encodeURIComponent(tenant.companyPath.split('/')[2])}`
  const stateCacheKey = useMemo(() => cacheIdentity ? ['state', cacheIdentity, tenantRole] : null, [cacheIdentity, tenantRole])
  const expectedAccount = stateCacheKey
    ? `&offlineUserId=${encodeURIComponent(offlineUser)}&offlineRole=${encodeURIComponent(tenantRole)}` : ''
  const refreshWorkspace = useCallback(() => setReload((value) => value + 1), [])
  const applyOfflineChange = useCallback((kind, saved) => {
    setData((previous) => {
      const current = previous.service
      if (!current) return previous
      const collection = kind === 'booking' ? 'orders' : 'clients'
      const existing = current[collection].find((entry) => entry.id === saved.id)
      if (existing?.updatedAt > saved.updatedAt) return previous
      return { ...previous, service: { ...current, [collection]: updateRecord(current[collection], saved) } }
    })
  }, [])
  const offlineService = useOfflineService({ stateKey: offlineKey, userId: offlineUser, branchId: tenant?.branch.id,
    role: tenant?.role, sessionEndpoint: offlineEndpoint, initiallyOffline: tenant?.cachedSession,
    onRefresh: refreshWorkspace, onApplied: applyOfflineChange })
  const { noteConnected, refreshDrafts } = offlineService
  const baseState = data[enterprise]
  const applyWashSnapshot = useCallback((snapshot) => {
    if (stateCacheKey) void putOfflineLocal(stateCacheKey, snapshot).catch(() => {})
    startTransition(() => {
      setError('')
      setData(previous => ({ ...previous, wash: mergeWashSnapshot(previous.wash, snapshot) }))
    })
  }, [stateCacheKey])
  useWorkspaceLiveUpdates(washWorkspace && Boolean(baseState) && !tenant?.cachedSession, applyWashSnapshot, {
    snapshotPath: `/state?enterprise=wash${expectedAccount}`,
  })
  const detailingLive = detailing && service && Boolean(baseState) && !tenant?.cachedSession
  const regularReload = detailingLive ? undefined : reload
  const regularCompanyRevision = detailingLive ? undefined : companyRevision
  const [detailWorkspaceRevision, setDetailWorkspaceRevision] = useState(0)
  const applyDetailingSnapshot = useCallback((snapshot) => {
    noteConnected(true)
    if (stateCacheKey) void putOfflineLocal(stateCacheKey, snapshot).catch(() => {})
    void refreshDrafts()
    startTransition(() => {
      setError('')
      setData((previous) => ({ ...previous, service: mergeDetailingSnapshot(previous.service, snapshot) }))
      setDetailWorkspaceRevision((value) => value + 1)
    })
  }, [noteConnected, refreshDrafts, stateCacheKey])
  useWorkspaceLiveUpdates(detailingLive, applyDetailingSnapshot, {
    snapshotPath: `/state?enterprise=service${expectedAccount}`,
    refreshKey: detailingLive ? `${reload}:${companyRevision ?? ''}` : undefined,
  })
  const state = useMemo(() => service ? overlayOfflineState(baseState, offlineService.entries) : baseState,
    [baseState, offlineService.entries, service])
  useEffect(() => {
    if (!washRecovery || !washAutoScope || !state || washIntake) return
    let active = true
    readWashIntakeDraft(washAutoScope).then((snapshot) => {
      if (!active) return
      setWashRecovery(null)
      if (snapshot?.intent !== washRecovery.intent) return
      const restored = restoreWashIntake(snapshot, state)
      if (restored) {
        setDialog(null)
        setWashIntake((current) => current ?? restored)
      } else setRecoveryError('Заказ для сохранённой приёмки больше недоступен.')
    }).catch(() => {
      if (active) setRecoveryError('Не удалось открыть сохранённую приёмку.')
    })
    return () => { active = false }
  }, [state, washAutoScope, washIntake, washRecovery])
  const demoPayments = state?.demoPayments
  const branchPlugins = state?.branchPlugins
  const paymentCapabilities = demoPayments?.capabilities
  const demoFlow = useDemoPaymentFlow((saved) => setCollection('orders', saved))
  const demoOperation = demoFlow.result?.operation
  const demoReceipt = demoFlow.result?.receipt
  const demoOrderPayment = demoPayments?.enabled && !companyAdministrator ? {
    onOpen: demoFlow.open,
    onRefund: refundDemoPayment,
    capabilities: paymentCapabilities,
    revision: demoOperation ? `${demoOperation.id}:${demoOperation.updatedAt}:${demoReceipt?.issuedAt ?? ''}` : '',
  } : undefined
  const canConfigureProfile = service && (!tenant || ['owner', 'manager'].includes(tenant.role))
  const canManageBilling = !tenant && serviceSession?.canManageBilling === true
  const pluginScope = tenant && canLoad && !receptionist ? `${tenant.companyPath}:${tenant.branch.id}:${tenant.user.id}` : null
  const pluginsOffline = Boolean(tenant && (tenant.cachedSession || tenant.connectionOffline || offlineService.offline))
  const registry = useBranchPlugins(pluginScope, pluginsOffline)
  const cameraShiftPlugin = registry.data?.plugins.find(({ key }) => key === 'camera_monitoring')
  const legacyPluginRevision = registry.data?.plugins.filter(({ key }) => WORKSPACE_PLUGIN_KEYS.includes(key))
    .map(({ key, available, enabled }) => `${key}:${available}:${enabled}`).join(',')
  const loadedLegacyPlugins = useRef(null)
  useEffect(() => {
    if (!pluginScope || !legacyPluginRevision) return
    const previous = loadedLegacyPlugins.current
    loadedLegacyPlugins.current = { scope: pluginScope, revision: legacyPluginRevision }
    if (previous?.scope === pluginScope && previous.revision !== legacyPluginRevision) refreshWorkspace()
  }, [pluginScope, legacyPluginRevision, refreshWorkspace])
  const telephonyPlugin = registry.data?.plugins.find(({ key }) => key === 'telephony')
  const messengerPlugin = registry.data?.plugins.find(({ key }) => key === 'messenger')
  const websitePlugin = registry.data?.plugins.find(({ key }) => key === 'website_leads')
  const dashboardPlugin = registry.data?.plugins.find(({ key }) => key === 'dashboard')
  const dashboardEnabled = Boolean(communicationsWorkspace && dashboardPlugin?.available && dashboardPlugin.enabled &&
    canOpenPage(tenant, MARKETING_DASHBOARD_PAGE))
  const dashboard = useMarketingDashboard(dashboardEnabled ? pluginScope : null, { offline: pluginsOffline, canWrite: true })
  const [dashboardSourceFilter, setDashboardSourceFilter] = useState('all')
  const [dashboardStatusFilter, setDashboardStatusFilter] = useState('all')
  const [dashboardProviderFilter, setDashboardProviderFilter] = useState(null)
  const [dashboardCallFocus, setDashboardCallFocus] = useState(null)
  const dashboardOpenedCall = useRef(null)
  const clearDashboardCallFocus = useCallback((nonce) => {
    setDashboardCallFocus((current) => current?.nonce === nonce ? null : current)
  }, [])
  const sbpPlugin = registry.data?.plugins.find(({ key }) => key === 'sbp') ?? branchPlugins?.plugins?.sbp
  const sbpEnabled = !tenantWorkspace || ((sbpPlugin?.available ?? sbpPlugin?.allowed) === true && sbpPlugin.enabled === true)
  const dynamicSbp = sbpPlugin?.dynamicCheckout
  const dynamicSbpReady = sbpEnabled && dynamicSbp?.ready === true
  const staticSbpReady = sbpEnabled && !dynamicSbpReady && (tenantWorkspace ? sbpPlugin?.staticQr === true
    : !service && state?.washCheckoutSettings?.payment?.hasQr === true)
  const orderSbpEnabled = dynamicSbpReady || staticSbpReady
  const staticSbpVersion = staticSbpReady && !demoOrderPayment ? sbpPlugin?.staticQrVersion : undefined
  const fiscalPlugin = registry.data?.plugins.find(({ key }) => key === 'fiscal_receipts') ?? branchPlugins?.plugins?.fiscal_receipts
  const terminalCheckoutEnabled = (fiscalPlugin?.available ?? fiscalPlugin?.allowed) === true && fiscalPlugin.enabled === true &&
    fiscalPlugin.terminalCheckout?.configured === true
  const telephonyAvailable = !tenant || telephonyPlugin?.available === true
  const messengerAvailable = !tenant || messengerPlugin?.available === true
  const websiteAvailable = websitePlugin?.available === true
  const telephonyEnabled = !tenant || telephonyAvailable && telephonyPlugin?.enabled === true
  const telephonyOperational = telephonyEnabled && (!tenant || telephonyPlugin?.status === 'ready')
  const messengerEnabled = !tenant || messengerAvailable && messengerPlugin?.enabled === true
  const websiteEnabled = websiteAvailable && websitePlugin?.enabled === true
  const communicationScope = communicationsWorkspace && canLoad && !tenant?.cachedSession
    ? tenant ? `company:${tenant.branch.id}:${tenant.user.id}` : `local:${serviceSession.offlineUserId ?? serviceSession.role}`
    : null
  const mayReceiveCall = Boolean(communicationScope && telephonyOperational && canOpenPage(tenant, 'marketing-telephony'))
  const mayOpenWebsiteLead = websiteEnabled && canOpenPage(tenant, 'marketing-requests')
  const receiveWebsiteNotices = mayOpenWebsiteLead && websitePlugin?.status === 'ready'
  const callAuthorization = useRef(null)
  const outboundRequest = useRef(null)
  const [pendingOutbound, setPendingOutbound] = useState(null)
  useLayoutEffect(() => {
    callAuthorization.current = { pluginScope, telephonyOperational }
    return () => { callAuthorization.current = null }
  }, [pluginScope, telephonyOperational])
  const [selectedWebsiteLead, setSelectedWebsiteLead] = useState(null)
  const [websiteLeadRead, setWebsiteLeadRead] = useState(null)
  const [websiteUnread, setWebsiteUnread] = useState(null)
  const receiveWebsiteUnread = useCallback((count) => {
    setWebsiteUnread(current => current?.scope === pluginScope && current.count === count ? current : { scope: pluginScope, count })
  }, [pluginScope])
  const readWebsiteLead = useCallback((id) => {
    setWebsiteLeadRead({ scope: pluginScope, id })
  }, [pluginScope])
  const dismissWebsiteLead = useCallback((id) => {
    setSelectedWebsiteLead(current => current?.scope === pluginScope && current.id === id ? null : current)
  }, [pluginScope])
  const noticeScope = service && canLoad && (tenant ? `company:${tenant.branch.id}:${tenant.user.id}` : `local:${serviceSession.role}`)
  const telephonyScope = telephonyEnabled && canOpenPage(tenant, 'marketing-telephony') ? communicationScope : null
  const showMissedCall = useCallback(({ id, phone }) => {
    const notice = { id: ++sequence.current, callId: id, kind: 'telephony', title: 'Пропущенный звонок',
      body: formatStoredPhone(phone), icon: 'phone', fade: true }
    setToasts((previous) => [...previous.slice(-2), notice])
  }, [])
  const telephony = useServiceTelephony(telephonyScope, showMissedCall, {
    mayNotify: mayReceiveCall,
  })
  const keepCallToast = ({ kind, callId }) => kind !== 'telephony'
    || (mayReceiveCall && !telephony.resolvedMissedIds.has(callId))
  if (!toasts.every(keepCallToast)) setToasts(toasts.filter(keepCallToast))
  const hasTelephony = Boolean(telephonyScope && telephony.configured && !telephony.demo)
  const showDemoCalls = telephonyEnabled && telephony.demo
  const browserCalling = useServiceBrowserCalling(telephony.exolveConfigured && window.isSecureContext ? telephonyScope : null)
  const activeOutbound = pendingOutbound?.scope === telephonyScope ? pendingOutbound : null
  const messengerScope = messengerEnabled && canOpenPage(tenant, 'messenger') ? communicationScope : null
  const mayReceiveMessenger = Boolean(tenant && messengerScope && messengerEnabled && messengerPlugin?.status === 'ready')
  const showNewMessengerUnread = useCallback((conversation, scope) => {
    const notice = { id: ++sequence.current, conversationId: conversation.id, title: 'Новое сообщение',
      body: conversation.name, preview: conversation.preview, attachment: conversation.attachment,
      logo: messengerLogos.get(conversation.provider), icon: 'mail', fade: true }
    setMessengerNoticeState(previous => {
      if (previous.scope !== scope) return previous
      const other = previous.items.filter(item => item.conversationId !== conversation.id)
      return { ...previous, items: [...other.slice(-2), notice] }
    })
  }, [])
  const dismissReadMessengerNotices = useCallback((readConversations, scope) => {
    setMessengerNoticeState(previous => {
      if (previous.scope !== scope || !previous.items.length) return previous
      const items = previous.items.filter(item => !readConversations.has(item.conversationId))
      return items.length < previous.items.length ? { ...previous, items } : previous
    })
  }, [])
  const messenger = useServiceMessenger(messengerScope, { mayNotify: mayReceiveMessenger, onNewUnread: showNewMessengerUnread,
    onReadConversations: dismissReadMessengerNotices })
  if (messengerNoticeState.scope !== messengerScope || ((!mayReceiveMessenger || messenger.accessDenied) &&
      (messengerNoticeState.items.length || messengerNoticeState.target))) {
    setMessengerNoticeState({ scope: messengerScope, items: [], target: null })
  } else if (messengerNoticeState.target && requestedPage !== 'messenger') {
    setMessengerNoticeState({ ...messengerNoticeState, target: null })
  }
  const canManageMessengers = Boolean(messengerScope && canOpenPage(tenant, 'settings-messengers'))
  const hasMessenger = Boolean(messengerScope && !messenger.accessDenied && messenger.connections.length)
  const dashboardSources = dashboard && [
    ...(websiteEnabled ? [{ source: 'website_leads' }] : []),
    ...(telephonyEnabled ? [{ source: 'telephony' }] : []),
    ...(messengerEnabled && !messenger.accessDenied ? [
      { source: 'messenger' },
      ...[...new Set([...messenger.connections.map(({ provider }) => provider),
        ...dashboard.items.filter(({ source }) => source === 'messenger').map(({ provider }) => provider)].filter(Boolean))]
        .map((provider) => ({ source: 'messenger', provider })),
    ] : []),
  ]
  const canAccessPluginPage = useCallback((target) => {
    if (!canOpenPage(tenant, target)) return false
    if (!communicationsWorkspace && (communicationHistoryPages.has(target) || communicationSettingsPages.has(target))) return false
    if (target === PLUGINS_PAGE) return Boolean(tenant)
    if (target === MARKETING_DASHBOARD_PAGE) return dashboardEnabled
    if (tenant && communicationSettingsPages.has(target) && registry.data?.canManage !== true) return false
    const settingKey = branchPluginSettingKey(target)
    if (settingKey) return Boolean(tenant && registry.data?.canManage && registry.data.plugins.some(({ key, available, enabled }) =>
      key === settingKey && available && enabled))
    if (['marketing-telephony', 'settings-telephony'].includes(target)) return telephonyEnabled
    if (['messenger', 'settings-messengers'].includes(target)) return messengerEnabled
    if (['marketing-requests', 'settings-website-leads'].includes(target)) return websiteEnabled
    return true
  }, [tenant, communicationsWorkspace, telephonyEnabled, messengerEnabled, websiteEnabled, dashboardEnabled, registry.data])
  const [approvalFeed, setApprovalFeed] = useState(null)
  const receiveApprovalNotices = useCallback((notices) => {
    setApprovalFeed({ scope: noticeScope, notices })
  }, [noticeScope])
  const workspaceLinks = tenant?.companyPath ? [
    { label: 'Филиалы компании', icon: 'building', href: tenant.companyPath },
    ...(tenant.photoOrdersPath ? [{ label: 'Мои наряды', icon: 'briefcase', href: tenant.photoOrdersPath }] : []),
    ...(tenant.role === 'owner' ? [
      { label: 'Подписка и оплата', icon: 'chart', href: tenant.companyPath + '#billing' },
      { label: 'Доступы команды', icon: 'users', href: tenant.companyPath + '#team' },
    ] : []),
  ] : undefined
  const canViewServicePage = useCallback((target) => {
    if (!canAccessPluginPage(target)) return false
    if (['marketing-telephony', 'settings-telephony'].includes(target)) {
      return tenant ? telephonyPlugin?.enabled === true : target !== 'marketing-telephony' || hasTelephony
    }
    if (['messenger', 'settings-messengers'].includes(target)) {
      return tenant ? messengerPlugin?.enabled === true : target === 'messenger' ? hasMessenger : canManageMessengers
    }
    if (['marketing-requests', 'settings-website-leads'].includes(target)) return websiteEnabled
    return true
  }, [canAccessPluginPage, tenant, telephonyPlugin?.enabled, hasTelephony, messengerPlugin?.enabled, hasMessenger, canManageMessengers, websiteEnabled])
  const communicationHistory = route.communicationHistory === true
  const requestedPluginSetting = branchPluginSettingKey(requestedPage)
  const workspacePage = requestedPage === MARKETING_PAGE
    ? serviceMarketingPages.find(([target]) => canViewServicePage(target))?.[0] ?? defaultPage
    : canAccessPluginPage(requestedPage) ? requestedPage
      : requestedPluginSetting && canOpenPage(tenant, 'settings') ? 'settings' : defaultPage
  useEffect(() => {
    if (!receptionist || receptionistPages.has(requestedPage) || route.detailingOrderId !== undefined || detailingOpen) return
    const hash = `#/${enterprise}/${defaultPage}`
    if (window.location.hash === hash) return
    window.history.replaceState(null, '', hash)
  }, [receptionist, requestedPage, route.detailingOrderId, detailingOpen, enterprise, defaultPage])
  const page = detailingOpen ? 'intake' : workspacePage
  const pluginSetting = page === requestedPage ? requestedPluginSetting : null
  const pluginSettings = tenantWorkspace ? activeBranchPluginSettings(registry.data?.plugins,
    (target) => canViewServicePage(target) && (target !== 'settings-messengers' || canManageMessengers)) : []
  const canSearchPage = useCallback((target) => canViewServicePage(target) &&
    (target !== 'billing-admin' || canManageBilling), [canViewServicePage, canManageBilling])
  const searchPages = useMemo(() => serviceSearchPages(canSearchPage), [canSearchPage])
  const searchLanding = searchTarget?.page === page ? searchTarget : null

  function dialPhoneNumber(value) {
    if (typeof value !== 'string' || !/^\+?[\d\s().-]+$/.test(value.trim())) return null
    const digits = formatStoredPhone(value).replace(/\D/g, '')
    return /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : null
  }

  async function dialServicePhone(value, source) {
    const phone = dialPhoneNumber(value)
    if (!phone || !telephonyOperational) return false
    const provider = typeof source === 'string' && source ? source : undefined
    if (!tenant) {
      if ((provider && provider !== 'exolve') || !browserCalling.dial(phone)) window.location.assign('tel:' + phone)
      return true
    }
    if (!telephonyScope) return false
    if (outboundRequest.current?.scope === telephonyScope) return false
    const authorization = callAuthorization.current
    const request = { id: crypto.randomUUID(), scope: telephonyScope, phone, status: 'dialing' }
    outboundRequest.current = request
    setPendingOutbound(request)
    try {
      const { mode, label } = await api('/telephony/providers/outbound', {
        method: 'POST', body: { phone, ...(provider && { provider }), requestId: request.id },
      })
      if (callAuthorization.current !== authorization) return false
      if (mode === 'browser') {
        if (!browserCalling.dial(phone)) throw new Error('Подключите SIP в разделе «Звонки в браузере» настроек телефонии.')
      } else if (mode === 'provider') {
        toast('Провайдер принял запрос на звонок', label)
      } else {
        throw new Error('Не удалось определить способ исходящего звонка.')
      }
      return true
    } catch (reason) {
      if (callAuthorization.current === authorization) setError(reason.message)
      return false
    } finally {
      if (outboundRequest.current === request) {
        outboundRequest.current = null
        setPendingOutbound(null)
      }
    }
  }

  function canCallJournal(call) {
    if (!call || !telephonyOperational || communicationHistory || !dialPhoneNumber(call.phone)) return false
    if (!tenant) return true
    const source = call.source ?? 'exolve'
    return source === 'exolve' ? browserCalling.status === 'ready' : telephony.outboundProviders.includes(source)
  }

  function dialJournalCall(call) {
    if (!canCallJournal(call)) return false
    return dialServicePhone(call.phone, call.source)
  }

  async function markJournalCallback(call) {
    await telephony.markCalledBack(call)
    setToasts(current => current.filter(notice => notice.kind !== 'telephony' || notice.callId !== call.id))
  }

  function openWebsiteLead(id) {
    setSelectedWebsiteLead({ scope: pluginScope, id })
    navigate(enterprise, 'marketing-requests')
  }

  function outgoingServiceCall(value) {
    const phone = dialPhoneNumber(value)
    if (activeOutbound?.phone === phone) return activeOutbound
    return browserCalling.call?.phone === phone ? browserCalling.call : null
  }

  useLayoutEffect(() => {
    const solveBrand = service || tenantWorkspace
    document.title = solveBrand ? 'SOLVE' : 'Сервис КУЗОВТЕХ'
    const icon = document.querySelector('link[rel="icon"]')
    if (icon) {
      icon.href = solveBrand ? '/icons/solve-tab-32.png' : '/icons/kuzovtech-192.png'
      icon.sizes.value = solveBrand ? '32x32' : '192x192'
    }
    const touchIcon = document.querySelector('link[rel="apple-touch-icon"]')
    if (touchIcon) touchIcon.href = solveBrand ? '/icons/solve-192.png' : '/icons/kuzovtech-192.png'
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', workspaceThemeColor(canLoad ? theme : 'dark'))
  }, [service, theme, tenantWorkspace, canLoad])

  function changeTheme(value) {
    saveWorkspaceTheme(value)
    setTheme(value)
    if (!service && value !== theme) toast('Оформление сохранено')
  }

  const acceptWashEntry = useCallback((entry, reset = false) => {
    const previous = washPosition.current
    if (previous && previous.hash !== entry.hash && workArea.current) {
      washScroll.current.set(previous.hash, workArea.current.scrollTop)
    }
    washPosition.current = entry
    const next = entry.route
    setRoute(next)
    const key = ++sequence.current
    setDialog((current) => !next.orderId ? null
      : current?.enterprise === 'wash' && current.id === next.orderId && current.readOnly === entry.readOnly
        ? current : { key, enterprise: 'wash', id: next.orderId, readOnly: entry.readOnly })
    if (reset || next.page !== previous?.route.page) {
      setWashIntake(pauseWashIntake)
      setFocusSearch(0)
      setSearchTarget(null)
    }
    setWashCorrectionOrderId(null)
    setDocumentSetup(null)
    setServiceSearchOpen(false)
    setWashSearchOpen(false)
    setWashSalesOpen(false)
  }, [])

  const reportWashDraft = useCallback((check) => { washDraftCheck.current = check }, [])

  const requestWashDiscard = useCallback((leave, stay) => {
    washDiscardChoice.current = { leave, stay }
    setWashDiscardOpen(true)
  }, [])

  function resolveWashDiscard(leave) {
    const choice = washDiscardChoice.current
    washDiscardChoice.current = null
    setWashDiscardOpen(false)
    if (leave) {
      void Promise.resolve(washDraftCheck.current?.discard?.()).then(() => choice?.leave()).catch(() => {
        setRecoveryError('Не удалось удалить черновик с устройства.')
      })
    }
    else choice?.stay?.()
  }

  const moveWash = useCallback((next, { replace = false, reset = false, readOnly, afterMove } = {}) => {
    const move = () => {
      const actual = window.location.hash
      const current = washPosition.current?.hash === actual ? washPosition.current : null
      const position = current ?? currentWashEntry(next)
      const hash = washNavigationHash(next)
      const refresh = replace || actual === hash
      const entry = {
        hash, route: next, readOnly, chain: position.chain, index: position.index + (refresh ? 0 : 1),
        parent: refresh ? current?.parent ?? null : actual,
      }
      setWashEntry(entry, refresh)
      acceptWashEntry(entry, reset)
      afterMove?.()
    }
    if (washDraftCheck.current?.edited) {
      if (!washDraftCheck.current.pending) requestWashDiscard(move)
      return false
    }
    move()
    return true
  }, [acceptWashEntry, requestWashDiscard])

  function closeWashDetails(next) {
    const entry = washPosition.current
    if (entry?.index > 0 && entry.parent === washNavigationHash(next)) {
      window.history.back()
    } else {
      moveWash(next, { replace: true })
    }
  }

  function navigate(nextEnterprise, nextPage, historyOnly = false, { fromDashboard = false, keepDashboardStatus = false, afterMove } = {}) {
    if (tenantEnterprise && nextEnterprise !== tenantEnterprise) return
    const target = receptionist && nextPage === 'shift' ? defaultPage : nextPage
    const destination = enterprisePage(nextEnterprise, target)
    const historical = historyOnly === true && communicationHistoryPages.has(destination)
    if (!canAccessPluginPage(target)) return
    const next = { enterprise: nextEnterprise, page: destination,
      ...(historical && { communicationHistory: true }), ...(fromDashboard && { dashboardReturn: true }) }
    function completeNavigation() {
      if (!keepDashboardStatus && page !== MARKETING_DASHBOARD_PAGE && dashboardEnabled &&
        [MARKETING_DASHBOARD_PAGE, MARKETING_PAGE].includes(destination)) setDashboardStatusFilter('all')
      afterMove?.()
    }
    if (nextEnterprise === 'wash') {
      const current = washPosition.current?.route
      if (current?.page === 'clients' && current.clientId && destination === 'clients') closeWashDetails(next)
      else moveWash(next, { reset: true, afterMove: completeNavigation })
      return
    }
    if (washDraftCheck.current?.edited) return
    washPosition.current = null
    if (nextEnterprise === 'service' && destination === 'settings-employee-payouts' && page !== destination) refreshWorkspace()
    setRoute(next)
    const hash = `#/${nextEnterprise}/${destination}`
    const historyState = {
      communicationHistory: historical ? destination : undefined,
      dashboardReturnPage: fromDashboard ? destination : undefined,
    }
    if (window.location.hash !== hash) window.history.pushState(historyState, '', hash)
    else if ((window.history.state?.communicationHistory === destination) !== historical ||
      (window.history.state?.dashboardReturnPage === destination) !== fromDashboard) {
      window.history.replaceState({ ...window.history.state, ...historyState }, '', hash)
    }
    if (enterprise !== nextEnterprise || !service || detailingOpen) setDialog(null)
    setWashCorrectionOrderId(null)
    setWashIntake(pauseWashIntake)
    setDocumentSetup(null)
    setSearchTarget(null)
    setServiceSearchOpen(false)
    setWashSearchOpen(false)
    if (destination !== 'orders' || enterprise !== nextEnterprise) setFocusSearch(0)
    completeNavigation()
  }

  function openDashboardSource(source, item) {
    const target = dashboardSourcePages[source]
    if (!dashboardEnabled || !target || !canViewServicePage(target)) return
    function select() {
      dashboardOpenedCall.current = source === 'telephony' ? item?.itemId : null
      if (!item) return
      if (source === 'website_leads') setSelectedWebsiteLead({ scope: pluginScope, id: item.itemId })
      if (source === 'telephony') setDashboardCallFocus({ scope: pluginScope, id: item.itemId,
        day: item.sourceCreatedAt ? moscowDate(item.sourceCreatedAt) : telephony.day, nonce: ++sequence.current })
      if (source === 'messenger') {
        const nonce = ++sequence.current
        setMessengerNoticeState((previous) => previous.scope === messengerScope ? {
          ...previous, target: { id: item.itemId, nonce },
        } : previous)
      }
    }
    navigate(enterprise, target, false, { fromDashboard: true, afterMove: select })
  }

  function returnToDashboard() {
    navigate(enterprise, MARKETING_DASHBOARD_PAGE, false, { keepDashboardStatus: true, afterMove() {
      if (dashboardOpenedCall.current && telephony.activeCall?.id === dashboardOpenedCall.current) telephony.dismissCall()
      dashboardOpenedCall.current = null
      setSelectedWebsiteLead(null)
      setDashboardCallFocus(null)
    } })
  }

  function dismissMessengerNotice(id) {
    setMessengerNoticeState(previous => ({ ...previous, items: previous.items.filter(item => item.id !== id) }))
  }

  function openMessengerNotice(notice) {
    if (!messengerScope || !mayReceiveMessenger || messenger.accessDenied || !canViewServicePage('messenger') ||
        messengerNoticeState.scope !== messengerScope) return
    const target = { id: notice.conversationId, nonce: ++sequence.current }
    const selectConversation = () => setMessengerNoticeState(previous => previous.scope === messengerScope ? {
      ...previous, items: previous.items.filter(item => item.id !== notice.id), target,
    } : previous)
    if (washWorkspace) {
      moveWash({ enterprise, page: 'messenger' }, { reset: true, afterMove: selectConversation })
    } else {
      navigate(enterprise, 'messenger')
      selectConversation()
    }
  }

  function bookFromCall(prefill, callId) {
    setCallBooking({ callId, prefill })
  }

  async function saveCallBooking(fields) {
    const { callId, prefill } = callBooking ?? {}
    const result = await saveOrder(service ? { ...fields, quickBooking: true } : fields)
    if (result && prefill && callId) {
      telephony.markCallProcessed(callId)
      telephony.dismissCall(callId)
      setCallBooking((current) => current?.callId === callId ? { ...current, prefill: null } : current)
    }
    return result
  }

  function searchWashOrders() {
    navigate(enterprise, 'orders')
    setFocusSearch((value) => value + 1)
  }

  function openServiceSearch() {
    setServiceSearchOpen(true)
  }

  useEffect(() => {
    function normalizeTenantHash(route) {
      const requestedEnterprise = /^#\/?(service|wash)(?:\/|$)/.exec(window.location.hash)?.[1]
      if (tenantEnterprise && requestedEnterprise && requestedEnterprise !== tenantEnterprise) {
        window.history.replaceState(null, '', `#/${tenantEnterprise}/${route.page}`)
      }
    }
    const sync = () => {
      const route = readRoute(tenantEnterprise, detailing)
      if (route.enterprise === 'wash') {
        const next = currentWashEntry(route)
        const previous = washPosition.current
        if (washRollback.current) {
          if (washRollback.current.hash === window.location.hash && washRollback.current.index === next.index) washRollback.current = null
          return
        }
        if (previous?.hash === next.hash && previous.chain === next.chain && previous.index === next.index) {
          if (washDiscardChoice.current?.stay) {
            washDiscardChoice.current = null
            setWashDiscardOpen(false)
          }
          if (window.location.hash !== next.hash) setWashEntry(next, true)
          return
        }
        const accept = () => {
          if (!window.history.state?.solveWashNavigation || window.location.hash !== next.hash) setWashEntry(next, true)
          acceptWashEntry(next)
        }
        if (previous && washDraftCheck.current?.edited) {
          const delta = previous.chain === next.chain ? previous.index - next.index : 0
          const restore = () => {
            if (delta) {
              washRollback.current = previous
              window.history.go(delta)
            } else setWashEntry(previous, true)
          }
          if (washDraftCheck.current.pending) restore()
          else requestWashDiscard(accept, restore)
          return
        }
        accept()
        return
      }
      washPosition.current = null
      normalizeTenantHash(route)
      if (route.enterprise === 'service' && route.page === 'settings-employee-payouts') refreshWorkspace()
      setRoute(route)
      setDialog(route.detailingOrderId !== undefined
        ? { key: ++sequence.current, enterprise: 'service', id: route.detailingOrderId } : null)
      setWashCorrectionOrderId(null)
      setWashIntake(pauseWashIntake)
      setDocumentSetup(null)
      setFocusSearch(0)
      setSearchTarget(null)
      setServiceSearchOpen(false)
      setWashSearchOpen(false)
    }
    if (washInitialRoute.current.enterprise === 'wash' && !washPosition.current) {
      const initial = currentWashEntry(washInitialRoute.current)
      washPosition.current = initial
      setWashEntry(initial, true)
    } else normalizeTenantHash(readRoute(tenantEnterprise, detailing))
    window.addEventListener('popstate', sync)
    window.addEventListener('hashchange', sync)
    return () => {
      window.removeEventListener('popstate', sync)
      window.removeEventListener('hashchange', sync)
    }
  }, [acceptWashEntry, detailing, refreshWorkspace, requestWashDiscard, tenantEnterprise])

  const clearWorkspace = useCallback(() => {
    setDialog(null)
    setWashCorrectionOrderId(null)
    setDocumentSetup(null)
    setSearchTarget(null)
    setServiceSearchOpen(false)
    setWashSearchOpen(false)
    setData({})
    setToasts([])
  }, [])

  useEffect(() => {
    if (tenantWorkspace) return
    const controller = new AbortController()
    function refresh() {
      const revision = ++authRevision.current
      api('/service-auth/session', { signal: controller.signal })
        .then((next) => {
          if (revision !== authRevision.current) return
          setAccessError('')
          setServiceSession(next)
          if (next.status !== 'active') clearWorkspace()
        })
        .catch((reason) => {
          if (reason.name !== 'AbortError' && revision === authRevision.current) setAccessError(reason.message)
        })
    }
    const sync = (event) => {
      if (event.key !== SERVICE_SESSION_EVENT) return
      setServiceSession(null)
      clearWorkspace()
      refresh()
    }
    refresh()
    window.addEventListener('storage', sync)
    window.addEventListener('focus', refresh)
    return () => {
      controller.abort()
      window.removeEventListener('storage', sync)
      window.removeEventListener('focus', refresh)
    }
  }, [accessReload, clearWorkspace, tenantWorkspace])

  useEffect(() => {
    if (!canLoad || detailingLive) return
    const controller = new AbortController()
    const key = stateCacheKey
    api(`/state?enterprise=${enterprise}${expectedAccount}`, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return
        if (key && service) {
          noteConnected(true)
          void putOfflineLocal(key, result).catch(() => {})
        }
        setError('')
        if (service) setData((previous) => ({ ...previous, [enterprise]: result }))
        else applyWashSnapshot(result)
      })
      .catch(async (reason) => {
        if (!tenantWorkspace && reason.status === 401) {
          setServiceSession(null)
          clearWorkspace()
          setAccessReload((value) => value + 1)
        } else if (key && unavailable(reason)) {
          noteConnected(false)
          const available = await getOfflineLocal(key).catch(() => null)
          if (controller.signal.aborted) return
          if (available) {
            setError('')
            setData((previous) => previous[enterprise] ? previous : { ...previous, [enterprise]: available })
          } else setError(reason.message)
        } else if (reason.name !== 'AbortError') setError(reason.message)
      })
    if (key && (!navigator.onLine || tenant?.cachedSession)) void getOfflineLocal(key).then((available) => {
      if (available && !controller.signal.aborted) setData((previous) => previous[enterprise] ? previous : { ...previous, [enterprise]: available })
    }).catch(() => {})
    return () => controller.abort()
  }, [enterprise, regularReload, regularCompanyRevision, canLoad, clearWorkspace, tenantWorkspace, service, stateCacheKey,
    expectedAccount, noteConnected, tenant?.cachedSession, applyWashSnapshot, detailingLive])

  useEffect(() => {
    const onKey = (event) => {
      if (!canLoad || dialog || event.defaultPrevented || event.repeat || event.isComposing ||
        !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return
      const activeModal = event.target?.closest?.('dialog[open]')
      if (activeModal && activeModal.id !== searchId) return
      event.preventDefault()
      if (service) {
        setServiceSearchOpen((open) => !open)
        return
      }
      if (washWorkspace) {
        setWashSearchOpen((open) => !open)
        return
      }
      if (moveWash({ enterprise: 'wash', page: 'orders' }, { reset: true })) setFocusSearch((value) => value + 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dialog, canLoad, service, searchId, washWorkspace, moveWash])

  async function serviceAuth(action, fields) {
    if (tenant && action === 'logout') return tenant.onLogout()
    const result = await api(`/service-auth/${action}`, { method: 'POST', body: fields })
    authRevision.current += 1
    setServiceSession(result)
    setAccessError('')
    if (result.status !== 'active') clearWorkspace()
    localStorage.setItem(SERVICE_SESSION_EVENT, crypto.randomUUID())
  }

  function dismiss(id) {
    setToasts((previous) => previous.filter((item) => item.id !== id))
  }

  function toast(title, body) {
    const id = ++sequence.current
    const notice = { id, title, body, icon: 'check', tone: 'good', fade: service }
    setToasts((previous) => washOrder ? [notice] : [...previous.slice(-2), notice])
    if (!service) window.setTimeout(() => dismiss(id), 4300)
  }

  function openNewOrder(options = {}) {
    setDialog({ key: ++sequence.current, enterprise, preset: options, initialStatus: options.initialStatus })
  }

  function closeDetailingOrder() {
    if (route.detailingOrderId !== undefined) {
      window.history.replaceState(null, '', `#/service/${workspacePage}`)
      setRoute({ enterprise, page: workspacePage })
    }
    setDialog(null)
  }

  function createFromShift(options = {}) {
    if (options.initialStatus === 'scheduled') {
      navigate(enterprise, 'booking')
      return
    }
    openNewOrder(options)
  }

  function openBodyWorkbench() {
    if (page !== 'body') previousClassic.current = page
    navigate('service', 'body')
  }

  function openOrder(id, options = {}) {
    if (id?.startsWith('offline:')) {
      const pending = state?.orders.find((order) => order.id === id)
      setError(pending?.offlineError || '')
      if (!pending?.offlineError) toast('Запись сохранена на этом ПК', 'Наряд откроется после синхронизации.')
      return
    }
    if (!service && id) {
      const current = washPosition.current?.route ?? route
      moveWash({ ...current, orderId: id }, { readOnly: options.readOnly })
      return
    }
    if (detailing) {
      setCallBooking(null)
      setServiceSearchOpen(false)
    }
    setDialog({ key: ++sequence.current, enterprise, id, readOnly: options.readOnly,
      documentType: options.documentType, preset: options.preset })
  }

  function openWashClient(clientId) {
    moveWash({ enterprise: 'wash', page: 'clients', clientId })
  }

  async function openServiceBookingOrder(id, revision) {
    const saved = state?.orders.find((order) => order.id === id)
    if (offlineService.offline || id?.startsWith('offline:') || (saved && (!revision || saved.updatedAt >= revision))) {
      openOrder(id)
      return
    }
    const location = window.location.href
    try {
      const current = await api(`/orders/${encodeURIComponent(id)}/current`)
      if (window.location.href !== location) return
      setCollection('orders', current)
      openOrder(id)
    } catch (reason) {
      if (window.location.href === location) setError(reason.message || 'Не удалось открыть заказ-наряд.')
    }
  }

  function closeWashOrder() {
    const current = washPosition.current?.route ?? route
    closeWashDetails({ ...current, orderId: null })
  }

  async function createWashSale(items, requestId) {
    const origin = washPosition.current
    const order = await saveOrder({ washRetailSale: true, requestId, items }, undefined, { quiet: true })
      .catch((reason) => {
        if (reason.code === 'STOCK_INSUFFICIENT') refreshWorkspace()
        throw reason
      })
    if (origin === washPosition.current && origin?.route.page === 'shift') {
      moveWash({ ...origin.route, orderId: order.id }, {
        afterMove: () => setDialog((current) => current?.id === order.id ? { ...current, openPayment: true } : current),
      })
    }
  }

  function openWashIntake(preset = null) {
    const intent = preset?.arrivalOrderId ? 'arrival:' + preset.arrivalOrderId
      : preset ? [preset.scheduledAt, preset.bayId].join(':') : 'walk-in'
    if (washIntake?.stage !== 'paused' && savedWashIntake?.intent === intent) {
      resumeWashIntake()
      return
    }
    setWashIntake(current => current?.stage === 'paused' && current.intent === intent
      ? { ...current, stage: current.resumeStage }
      : { intent, preset, stage: 'vehicle' })
  }

  function resumeWashIntake() {
    if (!savedWashIntake) return
    const restored = restoreWashIntake(savedWashIntake, state)
    if (!restored) {
      setWashIntakeExit({ intent: savedWashIntake.intent, unavailable: true, error: 'Заказ для этого черновика больше недоступен.' })
      return
    }
    setWashIntake(restored)
  }

  function openWashArrival(order) {
    setDialog(null)
    openWashIntake({ arrivalOrderId: order.id })
  }

  function leaveWashIntake() {
    washCamera.release()
    if (washDraftScope && (washVehicleDraft.current || washIntake?.details)) {
      setWashIntakeExit({ returnToOrder: true })
      return
    }
    setWashIntake(pauseWashIntake)
    if (washIntake?.preset?.arrivalOrderId) openOrder(washIntake.preset.arrivalOrderId)
  }

  function continueEditingWashIntake() {
    if (washDraftBusy) return
    setWashIntake(current => current?.stage === 'paused' ? { ...current, stage: current.resumeStage } : current)
    setWashIntakeExit(null)
  }

  async function closeWashIntakeDraft(keep) {
    if (washDraftBusy || !washIntakeExit) return
    const { returnToOrder, intent = washIntake?.intent } = washIntakeExit
    const snapshot = keep && snapshotWashIntake(washIntake, washVehicleDraft.current, washServicesDraft.current)
    setWashDraftBusy(true)
    try {
      if (snapshot) {
        await storeWashIntakeDraft(washDraftScope, snapshot)
        setSavedWashIntake(snapshot)
      } else {
        await discardWashIntakeDraft(washDraftScope, intent).catch((reason) => {
          if (savedWashIntake?.intent === intent) throw reason
        })
        setSavedWashIntake(current => current?.intent === intent ? null : current)
      }
      await discardWashRecovery(intent)
      setWashIntake(null)
      setWashIntakeExit(null)
      if (returnToOrder && washIntake?.preset?.arrivalOrderId) openOrder(washIntake.preset.arrivalOrderId)
      if (snapshot) toast('Черновик сохранён')
    } catch {
      setWashIntakeExit(current => ({ ...current, error: keep
        ? 'Не удалось сохранить черновик на устройстве.' : 'Не удалось сбросить черновик. Повторите ещё раз.' }))
    } finally {
      setWashDraftBusy(false)
    }
  }

  async function clearFinishedWashIntake() {
    const intent = washIntake?.intent
    if (washDraftScope && intent) {
      await discardWashIntakeDraft(washDraftScope, intent).catch(() => {})
      setSavedWashIntake(current => current?.intent === intent ? null : current)
    }
    await discardWashRecovery(intent).catch(() => {})
    setWashIntake(null)
  }

  async function continueWashIntake(details) {
    const { order, phone, photoFile } = details
    if (order && ['in_progress', 'waiting', 'ready'].includes(order.status)) {
      if (photoFile || phone !== order.phone) {
        const washVehiclePhoto = photoFile ? await prepareWashVehiclePhoto(photoFile) : null
        await saveOrder({ phone, expectedUpdatedAt: order.updatedAt,
          ...(washVehiclePhoto && { washVehiclePhoto }),
        }, order.id)
      }
      await clearFinishedWashIntake()
      openOrder(order.id)
      return
    }
    setWashIntake(current => {
      if (!current) return current
      const { preset } = current
      const items = preset?.vehicleCategoryId === details.vehicleCategoryId ? preset?.items : undefined
      const restored = current.details?.plate === details.plate && current.details?.vehicleCategoryId === details.vehicleCategoryId
        ? current.restored : current.restored && { ...current.restored, services: null }
      return { ...current, restored, details: { ...preset, ...details, items }, stage: 'services' }
    })
  }

  async function saveWashIntake(fields) {
    const { details, preset } = washIntake
    const existing = details.order
    const washVehiclePhoto = details.photoFile ? await prepareWashVehiclePhoto(details.photoFile) : null
    const acceptingBooking = preset?.arrivalOrderId || (existing?.status === 'scheduled' && preset?.initialStatus !== 'scheduled')
    const order = await saveOrder({ ...fields,
      status: acceptingBooking ? 'queued' : existing?.status ?? preset?.initialStatus ?? 'queued',
      ...(washVehiclePhoto && { washVehiclePhoto }),
      ...(preset?.scheduledAt ? { scheduledAt: preset.scheduledAt } : {}),
      ...(existing?.updatedAt ? { expectedUpdatedAt: existing.updatedAt } : {}),
    }, existing?.id)
    await clearFinishedWashIntake()
    openOrder(order.id)
    return order
  }

  function configureOrderDocuments(order, documentType) {
    if (!canConfigureProfile || dialog?.id !== order.id) return
    setDialog(null)
    navigate('service', 'settings-organization')
    setDocumentSetup({ orderId: order.id, orderNumber: order.number, documentType, returnPage: workspacePage,
      readOnly: dialog.readOnly, issuerCompanyId: order.issuerCompanyId ?? primaryServiceCompanyId })
  }

  function returnToOrderDocuments() {
    if (!documentSetup) return
    const { orderId, documentType, returnPage, readOnly } = documentSetup
    navigate('service', returnPage)
    if (state?.orders.some(({ id }) => id === orderId)) openOrder(orderId, { documentType, readOnly })
  }

  function openSearchResult(target) {
    setServiceSearchOpen(false)
    if (!canSearchPage(target.page)) return
    if (target.page === 'body') {
      openBodyWorkbench()
      return
    }
    navigate('service', target.page)
    if (target.kind === 'order') {
      if (state?.orders.some(({ id }) => id === target.id)) openOrder(target.id)
      return
    }
    if (target.kind) setSearchTarget({ ...target, key: ++sequence.current })
  }

  function openWashSearchResult(target) {
    setWashSearchOpen(false)
    if (!washWorkspace || !canSearchPage(target.page)) return
    if (target.kind === 'order' && !state?.orders.some(({ id }) => id === target.id)) return
    if (target.kind === 'client') {
      if (moveWash({ enterprise: 'wash', page: 'clients' }, { reset: true })) openWashClient(target.id)
      return
    }
    const next = { enterprise: 'wash', page: target.page, ...(target.page === 'booking' && target.date && { date: target.date }) }
    if (!moveWash(next, { reset: true })) return
    if (target.kind && (target.kind !== 'order' || target.page === 'booking')) {
      setSearchTarget({ ...target, key: ++sequence.current })
    }
    if (target.kind === 'order') openOrder(target.id)
  }

  function setCollection(collection, record, previousId = record.id, parentField) {
    setData((previous) => {
      const current = previous[enterprise]
      if (!current) return previous
      const records = current[collection] ?? []
      if (detailing && collection === 'orders' && records.some(({ id, updatedAt }) => id === record.id && updatedAt > record.updatedAt)) return previous
      const items = previousId === record.id ? records : records.filter(({ id }) => id !== previousId)
      const existing = parentField ? items.find(({ id }) => id === record.id) : null
      const append = parentField && (!existing || (existing[parentField] ?? null) !== (record[parentField] ?? null))
      const updated = append ? [...items.filter(({ id }) => id !== record.id), record] : updateRecord(items, record)
      return { ...previous, [enterprise]: { ...current, [collection]: updated } }
    })
  }

  function removeFromCollection(collection, id) {
    setData((previous) => {
      const current = previous[enterprise]
      return current ? { ...previous, [enterprise]: { ...current, [collection]: (current[collection] ?? []).filter((item) => item.id !== id) } } : previous
    })
  }

  async function saveOrder(fields, id, { editToken, sourceDraftId, quiet = false } = {}) {
    const dialogKey = dialog?.key
    const washOrigin = washPosition.current
    if (washWorkspace && (washOffline || !navigator.onLine)) {
      throw new Error('Черновик сохранён на устройстве. Завершите сохранение после восстановления связи.')
    }
    if (offlineService.enabled && service && !id && fields.quickBooking) {
      const order = await offlineService.submit('booking', { ...fields, enterprise })
      if (order.offlinePending) {
        toast('Запись сохранена на этом ПК', 'Отправится после восстановления связи.')
      } else {
        setCollection('orders', order)
        refreshWorkspace()
        toast('Запись создана', order.number)
      }
      return order
    }
    if (offlineService.enabled && service && offlineService.offline) throw new Error('Сохраните изменения в черновик до восстановления связи.')
    if (sourceDraftId && offlineKey) {
      await offlineService.sync()
      const remaining = await offlineOperations(offlineKey)
      if (remaining.some((entry) => entry.entityId === sourceDraftId && ['draft', 'photo'].includes(entry.kind))) {
        throw new Error('Черновик или фото ещё не отправлены. Дождитесь синхронизации и повторите.')
      }
    }
    let payload = fields
    if (service && typeof fields.ownerId === 'string' && fields.ownerId.startsWith('offline:')) {
      const link = await getOfflineLocal(['result', offlineKey, fields.ownerId.slice('offline:'.length)])
      if (!link) throw new Error('Дождитесь синхронизации карточки клиента.')
      payload = { ...fields, ownerId: link.ownerId }
    }
    const order = await api(id ? `/orders/${encodeURIComponent(id)}` : '/orders', {
      method: id ? 'PATCH' : 'POST',
      body: { ...payload, enterprise, ...(editToken ? { editToken } : {}),
        ...(sourceDraftId ? { sourceDraftId, offlineOperationId: sourceDraftId, offlineUserId: offlineUser } : {}) },
    }).catch(async (error) => {
      if (!service && ['WASH_ORDER_EXISTS', 'ORDER_VERSION_CHANGED'].includes(error.code)) {
        refreshWorkspace()
        const existing = !id && error.code === 'WASH_ORDER_EXISTS' && error.conflict?.orderId
        if (existing && washPosition.current === washOrigin && state?.orders.some(item => item.id === existing)) {
          openOrder(existing)
          toast('Открыт существующий заказ')
        }
        throw error
      }
      if (service && ['SERVICE_BOOKING_CONFLICT', 'ORDER_VERSION_CHANGED', 'STOCK_INSUFFICIENT'].includes(error.code)) {
        const current = await api(`/state?enterprise=${enterprise}`).catch(() => null)
        if (current) setData((previous) => ({
          ...previous, [enterprise]: detailing ? mergeDetailingSnapshot(previous[enterprise], current) : current,
        }))
      }
      throw error
    })
    setCollection('orders', order)
    setDialog((current) => current && current.key === dialogKey && current.enterprise === enterprise
      ? { ...current, id: order.id, savedOrder: order }
      : current)
    setReload((value) => value + 1)
    if (!quiet) toast(id ? 'Заказ сохранён' : fields.quickBooking || fields.quickWashBooking ? 'Запись создана' : 'Заказ создан', order.number)
    return order
  }

  async function authorizeOrderEdit(id, expectedUpdatedAt) {
    const result = await api(`/orders/${encodeURIComponent(id)}/edit-access`, {
      method: 'POST', body: { confirmed: true, expectedUpdatedAt },
    })
    return result.editToken
  }

  async function deleteOrder(id, expectedUpdatedAt) {
    const result = await api(`/orders/${encodeURIComponent(id)}`, {
      method: 'DELETE', body: { confirmed: true, expectedUpdatedAt },
    }).catch((error) => {
      if (error.code === 'ORDER_VERSION_CHANGED') refreshWorkspace()
      throw error
    })
    setData((previous) => {
      const current = previous.service
      return current ? { ...previous, service: { ...current, orders: current.orders.filter((order) => order.id !== id) } } : previous
    })
    setDialog((current) => current?.id === id ? null : current)
    refreshWorkspace()
    toast('Заказ-наряд удалён', result.number)
    return result
  }

  async function addPayment(id, amount, method, requestId, {
    quiet = false, splitPart, splitFrom, expectedBalanceKopecks, fault, calculationKind = 'payment', expectedUpdatedAt,
  } = {}) {
    if (id === dialogOrderId && terminalCheckout?.awaitingReply) throw new Error('Проверьте результат текущей оплаты на терминале.')
    if (id === dialogOrderId && sbpCheckout?.reserved) throw new Error('Дождитесь результата оплаты по СБП.')
    if (method === 'sbp' && dynamicSbpReady) throw new Error('Создайте ссылку на оплату по СБП в заказе.')
    if (method === 'sbp' && !staticSbpReady) throw new Error('Для оплаты по СБП настройте плагин в филиале.')
    const request = demoPayments?.enabled && (DEMO_TENDERS.has(method) || (calculationKind === 'settlement' && amount === 0))
      ? demoFlow.start({ orderId: id, kind: calculationKind, amount, method, requestId, splitPart, splitFrom, expectedBalanceKopecks, fault,
        expectedUpdatedAt: expectedUpdatedAt ?? state.orders.find((order) => order.id === id)?.updatedAt })
      : api(`/orders/${encodeURIComponent(id)}/payments`, {
        method: 'POST',
        body: { enterprise, amount, method, requestId,
          ...(!service && splitPart && { splitPart, splitFrom, expectedBalanceKopecks }) },
      })
    const order = await request.catch((error) => {
      if (error.code === 'ORDER_VERSION_CHANGED' || (!service && ['WASH_PAYMENT_BALANCE_CHANGED', 'WASH_PAYMENT_SPLIT_PENDING', 'WASH_PAYMENT_SPLIT_CHANGED'].includes(error.code))) {
        refreshWorkspace()
      }
      throw error
    })
    setCollection('orders', order)
    if (!quiet) {
      const notice = calculationKind === 'prepayment' ? 'Предоплата принята' : calculationKind === 'settlement' ? 'Заказ закрыт'
        : !service && order.status === 'delivered' ? 'Оплата принята, заказ закрыт' : 'Оплата записана'
      toast(notice, order.number)
    }
    return order
  }

  function refundDemoPayment(orderId, payment, amount, requestId = crypto.randomUUID(), reason) {
    return demoFlow.start({ orderId, kind: 'refund', amount, method: payment.method, requestId, reason,
      originalPaymentId: payment.nativeLedgerId ?? payment.id })
  }

  async function editWashPaymentMethod(orderId, paymentId, method, expectedUpdatedAt) {
    const order = await api(`/orders/${encodeURIComponent(orderId)}/payments/${encodeURIComponent(paymentId)}`, {
      method: 'PATCH', body: { enterprise: 'wash', method, expectedUpdatedAt },
    }).catch((error) => {
      if (error.code === 'ORDER_VERSION_CHANGED') refreshWorkspace()
      throw error
    })
    setCollection('orders', order)
    toast('Способ оплаты сохранён', order.number)
    return order
  }

  async function editWashDeliveredServices(orderId, items, expectedUpdatedAt) {
    const order = await api(`/orders/${encodeURIComponent(orderId)}/services`, {
      method: 'PATCH', body: { enterprise: 'wash', items, expectedUpdatedAt },
    }).catch((error) => {
      if (error.code === 'ORDER_VERSION_CHANGED') refreshWorkspace()
      throw error
    })
    setCollection('orders', order)
    toast('Услуги сохранены', order.number)
    return order
  }

  async function addExpense(fields) {
    const expense = await api('/expenses', { method: 'POST', body: { ...fields, enterprise } })
    setCollection('expenses', expense)
    toast('Расход записан', expense.name)
  }

  async function saveClient(fields, id) {
    if (offlineService.enabled && service && !id) {
      const record = await offlineService.submit('client', { ...fields, enterprise })
      if (record.offlinePending) toast('Клиент сохранён на этом ПК', record.name)
      else {
        setCollection('clients', record)
        refreshWorkspace()
        toast('Клиент добавлен', record.name)
      }
      return record
    }
    const { matchedExisting, ...record } = await api(id ? `/clients/${encodeURIComponent(id)}` : '/clients', {
      method: id ? 'PATCH' : 'POST', body: { ...fields, enterprise },
    })
    setCollection('clients', record, id)
    if (!matchedExisting) {
      setReload((value) => value + 1)
      toast(id ? 'Клиент обновлён' : 'Клиент добавлен', record.name)
    }
    return record
  }

  async function saveCallContact(fields) {
    const { matchedExisting, ...record } = await api('/clients', {
      method: 'POST', body: { enterprise: 'service', ...fields, contactOnly: true },
    })
    setCollection('clients', record)
    refreshWorkspace()
    setCallContact(null)
    toast(matchedExisting ? 'Клиент уже есть в базе' : 'Клиент добавлен', record.name || record.phone)
  }

  async function deleteClient(id) {
    await api(`/clients/${encodeURIComponent(id)}?enterprise=${enterprise}`, { method: 'DELETE' })
    removeFromCollection('clients', id)
    refreshWorkspace()
    toast('Карточка удалена')
  }

  async function saveOrganization(fields, id) {
    const record = await api(id ? `/organizations/${encodeURIComponent(id)}` : '/organizations', {
      method: id ? 'PATCH' : 'POST', body: fields,
    })
    setCollection('organizations', record)
    toast(id ? 'Данные организации обновлены' : 'Организация добавлена', record.name)
    return record
  }

  async function deleteOrganization(id) {
    await api(`/organizations/${encodeURIComponent(id)}`, { method: 'DELETE' })
    removeFromCollection('organizations', id)
    refreshWorkspace()
    toast('Организация удалена')
  }

  async function saveEmployeeShift(fields, id) {
    const saved = await api(id ? `/employee-shifts/${encodeURIComponent(id)}` : '/employee-shifts', {
      method: id ? 'PATCH' : 'POST', body: fields,
    })
    if (Array.isArray(saved)) {
      const savedIds = new Set(saved.map((shift) => shift.id))
      setData((previous) => {
        const workspace = previous.service
        if (!workspace) return previous
        const old = (workspace.employeeShifts ?? []).filter((shift) => !savedIds.has(shift.id))
        return { ...previous, service: { ...workspace, employeeShifts: [...old, ...saved] } }
      })
      toast(saved.length > 1 ? 'Смены добавлены' : 'Смена добавлена')
      return
    }
    setCollection('employeeShifts', saved)
    toast(id ? 'Смена обновлена' : 'Смена добавлена')
  }

  async function saveEnterpriseProfile(fields, companyId = primaryServiceCompanyId) {
    const primary = companyId === primaryServiceCompanyId
    const path = primary ? '/enterprise-profile' : `/enterprise-profile/companies${companyId ? `/${encodeURIComponent(companyId)}` : ''}`
    const profile = await api(path, { method: companyId ? 'PATCH' : 'POST', body: fields })
    setData((previous) => {
      const current = previous.service
      if (!current) return previous
      if (primary) return { ...previous, service: { ...current, enterpriseProfile: profile } }
      const companies = current.enterpriseCompanies ?? []
      return { ...previous, service: { ...current, enterpriseCompanies: companyId
        ? companies.map((entry) => entry.id === companyId ? profile : entry) : [...companies, profile] } }
    })
    toast(primary ? 'Предприятие обновлено' : 'Реквизиты компании сохранены')
    return profile
  }

  async function deleteIssuerCompany(id) {
    await api(`/enterprise-profile/companies/${encodeURIComponent(id)}`, { method: 'DELETE' })
    removeFromCollection('enterpriseCompanies', id)
    refreshWorkspace()
    toast('Компания удалена')
  }

  async function removeEmployeeShift(id) {
    await api(`/employee-shifts/${encodeURIComponent(id)}`, { method: 'DELETE' })
    setData((previous) => {
      if (!previous.service) return previous
      return { ...previous, service: { ...previous.service, employeeShifts: (previous.service.employeeShifts ?? []).filter((item) => item.id !== id) } }
    })
    toast('Смена удалена')
  }

  async function saveCatalog(kind, fields, id) {
    const endpoint = { bodyParts: 'body-parts', vehicleCategories: 'vehicle-categories' }[kind] ?? kind
    const record = await api(`/catalog/${endpoint}${id ? `/${encodeURIComponent(id)}` : ''}`, {
      method: id ? 'PATCH' : 'POST', body: { ...fields, enterprise },
    })
    const parentField = enterprise === 'service' ? { bodyParts: 'parentId', services: 'bodyPartId' }[kind] : undefined
    setCollection(kind, record, record.id, parentField)
    toast('Справочник обновлён', record.name)
    return record
  }

  async function saveWashSetup(fields) {
    try {
      const catalog = await api('/catalog/wash-setup', { method: 'PATCH', body: { ...fields, enterprise: 'wash' } })
      setData(current => current.wash && (current.wash.washSetup?.version ?? 0) < catalog.washSetup.version
        ? { ...current, wash: { ...current.wash, ...catalog } } : current)
      refreshWorkspace()
      toast('Настройки сохранены')
      return catalog
    } catch (reason) {
      if (reason.status === 409) refreshWorkspace()
      throw reason
    }
  }

  async function saveWashHours(fields) {
    try {
      const { washHours } = await api('/catalog/wash-hours', {
        method: 'PATCH', body: { ...fields, enterprise: 'wash' },
      })
      setData(current => current.wash && (current.wash.washHours?.version ?? 0) < washHours.version
        ? { ...current, wash: { ...current.wash, washHours } } : current)
      toast('Часы работы сохранены')
      return washHours
    } catch (reason) {
      if (reason.status === 409) refreshWorkspace()
      throw reason
    }
  }

  async function saveWashCheckoutSettings(fields) {
    try {
      const { washCheckoutSettings } = await api('/catalog/wash-checkout-settings', {
        method: 'PATCH', body: { ...fields, enterprise: 'wash' },
      })
      setData(current => current.wash ? { ...current, wash: { ...current.wash, washCheckoutSettings } } : current)
      if (fields.payment?.qrImage || fields.payment?.removeQr) registry.refresh()
      toast('Настройки сохранены')
      return washCheckoutSettings
    } catch (reason) {
      if (reason.status === 409) refreshWorkspace()
      throw reason
    }
  }

  async function changeCatalog(path, options, confirmation) {
    try {
      const catalog = await api(`/catalog/${path}`, options)
      setData((current) => current.service
        ? { ...current, service: { ...current.service, ...catalog } }
        : current)
      refreshWorkspace()
      if (confirmation) toast(confirmation)
      return catalog
    } catch (reason) {
      if (reason.status === 409 || reason.status === 404) refreshWorkspace()
      throw reason
    }
  }

  function deleteCatalogEntry(kind, id, destination) {
    const isFolder = kind === 'folder'
    const endpoint = isFolder ? 'body-parts' : 'services'
    const query = destination === undefined ? '' : `?destination=${encodeURIComponent(destination)}`
    return changeCatalog(`${endpoint}/${encodeURIComponent(id)}${query}`, { method: 'DELETE' }, isFolder ? 'Папка удалена' : 'Позиция удалена')
  }

  async function saveStaff(kind, fields, id) {
    const groups = kind === 'staffGroups'
    const record = await api(`/${groups ? 'staff-groups' : 'employee-payouts'}${id ? `/${encodeURIComponent(id)}` : ''}`, {
      method: id ? 'PATCH' : 'POST', body: fields,
    })
    setCollection(kind, record)
    if (!groups) refreshWorkspace()
    toast(groups ? 'Справочник обновлён' : fields.void ? 'Выплата отменена' : 'Выплата записана')
    return record
  }

  async function saveStaffAccrual(fields) {
    const record = await api('/employee-payouts/accruals', { method: 'POST', body: { ...fields, enterprise } })
    setCollection('employeeMotivationAccruals', record)
    refreshWorkspace()
    toast('Начисление записано')
    return record
  }

  async function settleStaffPayroll(fields) {
    try {
      const record = await api('/employee-payouts/settle', { method: 'POST', body: { ...fields, enterprise } })
      setCollection('employeePayouts', record)
      refreshWorkspace()
      toast('Выплата записана')
      return record
    } catch (error) {
      if (error.code === 'STAFF_PAYROLL_BALANCE_CHANGED') refreshWorkspace()
      throw error
    }
  }

  async function deleteStaffGroup(id) {
    const result = await api(`/staff-groups/${encodeURIComponent(id)}?enterprise=${enterprise}`, { method: 'DELETE' })
    removeFromCollection('staffGroups', id)
    refreshWorkspace()
    toast('Запись удалена')
    return result
  }

  async function changeInventory(section, fields, id) {
    const inventory = await api(`/inventory/${section}${id ? `/${encodeURIComponent(id)}` : ''}`, {
      method: id ? 'PATCH' : 'POST', body: service ? fields : { ...fields, enterprise: 'wash' },
    }).catch((error) => {
      if (error.code === 'STOCK_INSUFFICIENT') setReload((value) => value + 1)
      throw error
    })
    setData((previous) => previous[enterprise] ? { ...previous, [enterprise]: { ...previous[enterprise], inventory } } : previous)
    if (!service || (section === 'movements' && fields.type === 'receipt')) refreshWorkspace()
    toast(section === 'movements' ? 'Движение проведено' : 'Данные склада сохранены')
  }

  async function returnInventoryToSupplier(fields) {
    try {
      const inventory = await api('/inventory/supplier-returns', { method: 'POST', body: fields })
      setData((previous) => previous[enterprise] ? { ...previous, [enterprise]: { ...previous[enterprise], inventory } } : previous)
      refreshWorkspace()
    } catch (error) {
      if (error.status === 409) refreshWorkspace()
      throw error
    }
  }

  async function countInventory(fields) {
    try {
      const inventory = await api('/inventory/counts', { method: 'POST', body: fields })
      setData((previous) => previous[enterprise] ? { ...previous, [enterprise]: { ...previous[enterprise], inventory } } : previous)
      refreshWorkspace()
      toast('Инвентаризация проведена')
    } catch (error) {
      if (error.status === 409) refreshWorkspace()
      throw error
    }
  }

  async function deleteInventory(section, id) {
    const inventory = await api(`/inventory/${section}/${encodeURIComponent(id)}?enterprise=${enterprise}`, { method: 'DELETE' })
    setData((previous) => previous[enterprise] ? { ...previous, [enterprise]: { ...previous[enterprise], inventory } } : previous)
    if (!service) refreshWorkspace()
    toast(section === 'warehouses' ? 'Склад удалён' : 'Позиция удалена')
  }

  const activeDialog = dialog?.enterprise === enterprise ? dialog : null
  const dialogOrder = activeDialog?.id
    ? state?.orders.find(({ id }) => id === activeDialog.id) ?? (detailing ? null : activeDialog.savedOrder)
    : null
  const washOrder = !service ? dialogOrder : null
  const washCorrectionOrder = washWorkspace && canManageOperations && washCorrectionOrderId
    ? state?.orders.find(({ id }) => id === washCorrectionOrderId) ?? null : null
  const washLayer = washOrder ? 'wash-order' : service ? '' : {
    vehicle: 'wash-intake', services: 'wash-services',
  }[washIntake?.stage] || ''
  const washPageLocation = !service && !washLayer ? washNavigationHash(route) : null
  const WorkspacePages = service ? Fragment : 'div'
  const pageSurface = service ? {} : { className: 'wash-page-surface', hidden: Boolean(washLayer) }
  const dialogOrderId = activeDialog?.id
  const dialogOrderVersion = dialogOrder?.updatedAt ?? ''
  const detailingOrderId = detailingOpen ? dialogOrderId : null
  const terminalCheckout = useTerminalCheckout({
    scope: tenant && ['owner', 'manager'].includes(tenant.role) ? pluginScope : null,
    order: dialogOrder, enabled: terminalCheckoutEnabled && !activeDialog?.readOnly, ready: fiscalPlugin?.terminalCheckout?.ready === true,
    online: !tenant?.connectionOffline && !tenant?.cachedSession && !offlineService.offline,
    refreshOrder: refreshWorkspace,
  })
  const sbpCheckout = useSbpCheckout({
    scope: tenant && ['owner', 'manager'].includes(tenant.role) ? pluginScope : null,
    order: dialogOrder, configured: dynamicSbp?.configured === true, ready: dynamicSbpReady,
    minimumKopecks: dynamicSbp?.minimumKopecks, maximumKopecks: dynamicSbp?.maximumKopecks,
    enabled: dynamicSbpReady && !activeDialog?.readOnly && !terminalCheckout?.awaitingReply,
    online: !tenant?.connectionOffline && !tenant?.cachedSession && !offlineService.offline,
    refreshOrder: refreshWorkspace,
  })
  const approvalVersion = (approvalFeed?.scope === noticeScope && approvalFeed.notices
    .find(({ orderId }) => orderId === dialogOrderId)?.createdAt) || ''
  const offlineProblems = service ? offlineService.entries.filter((entry) => entry.error) : []
  const intakeInProgress = washIntake && (washIntake.stage !== 'paused' || washDraftScope)
  const update = useWashUpdateInterlock(workspace, washWorkspace || (service && canLoad), Boolean(
    !state || error || tenant?.connectionOffline || tenant?.cachedSession ||
    callBooking || callContact || telephony.activeCall || browserCalling.call ||
    (service ? activeDialog || documentSetup || serviceSearchOpen || offlineService.offline
      : intakeInProgress || washIntakeExit || washDraftBusy || washSearchOpen || washCorrectionOrder),
  ))

  function preserveWashOrderForUpdate() {
    if (!washOrder) return
    try {
      window.history.replaceState({ ...window.history.state, washOrderOnUpdate: { id: washOrder.id, readOnly: activeDialog.readOnly } }, '')
    } catch {
      // The update remains available if the browser blocks history writes.
    }
  }

  useLayoutEffect(() => {
    if (tenantEnterprise !== 'wash' || !window.history.state?.washOrderOnUpdate) return
    const historyState = { ...window.history.state }
    delete historyState.washOrderOnUpdate
    try {
      window.history.replaceState(historyState, '')
    } catch {
      // The order can still open if the browser blocks history writes.
    }
  }, [tenantEnterprise])

  useLayoutEffect(() => {
    if (!workArea.current) return
    workArea.current.scrollTop = washScroll.current.get(washPageLocation) ?? 0
  }, [enterprise, page, washPageLocation, washIntake?.stage, washIntake?.intent, washOrder?.id, detailingOrderId])

  useEffect(() => {
    if (!service || offlineService.offline || !dialogOrderId || approvalVersion <= dialogOrderVersion) return
    const controller = new AbortController()
    let retry
    async function load(canRetry) {
      try {
        const latest = await api(`/orders/${encodeURIComponent(dialogOrderId)}/current`, { signal: controller.signal })
        if (controller.signal.aborted || latest.updatedAt < approvalVersion) return
        setData((previous) => {
          const current = previous.service
          if (!current || current.orders.some(({ id, updatedAt }) => id === latest.id && updatedAt >= latest.updatedAt)) return previous
          return { ...previous, service: { ...current, orders: updateRecord(current.orders, latest) } }
        })
      } catch (reason) {
        if (canRetry && !controller.signal.aborted && (!reason.status || reason.status >= 500)) {
          retry = window.setTimeout(() => load(false), 2_000)
        }
      }
    }
    void load(true)
    return () => { controller.abort(); window.clearTimeout(retry) }
  }, [approvalVersion, dialogOrderId, dialogOrderVersion, offlineService.offline, service])

  useLayoutEffect(() => {
    const shell = workspace.current
    const viewport = window.visualViewport
    if (!shell || !viewport) return
    if (washWorkspace) return syncWorkspaceKeyboardViewport(shell, workArea.current, viewport)
    function syncClassicViewport() {
      const keyboardOpen = Math.abs(viewport.scale - 1) < .01 && window.innerHeight - viewport.height > 80
      shell.toggleAttribute('data-crm-keyboard', keyboardOpen)
      if (keyboardOpen) {
        shell.style.setProperty('--crm-visible-height', `${viewport.height}px`)
        shell.style.setProperty('--crm-visible-top', `${Math.max(0, viewport.offsetTop)}px`)
      } else {
        shell.style.removeProperty('--crm-visible-height')
        shell.style.removeProperty('--crm-visible-top')
      }
    }
    function trackClassicViewport() {
      syncClassicViewport()
      viewport.addEventListener('resize', syncClassicViewport)
      viewport.addEventListener('scroll', syncClassicViewport)
      return () => {
        viewport.removeEventListener('resize', syncClassicViewport)
        viewport.removeEventListener('scroll', syncClassicViewport)
      }
    }

    if (!detailingOpen) return trackClassicViewport()
    const compact = window.matchMedia(compactDetailingViewport)
    let cleanup
    function trackDetailingViewport() {
      cleanup?.()
      cleanup = compact.matches
        ? syncWorkspaceKeyboardViewport(shell, workArea.current, viewport, {
          findScroller: (input) => input.closest('.detail-step-scroll, .crm-order-scroll, .crm-main'),
          insetProperty: null,
        })
        : trackClassicViewport()
    }
    trackDetailingViewport()
    compact.addEventListener('change', trackDetailingViewport)
    return () => {
      compact.removeEventListener('change', trackDetailingViewport)
      cleanup()
    }
  }, [canLoad, detailingOpen, washWorkspace])

  if (!canLoad) {
    return (
      <div className="app crm-app" data-enterprise="service" data-theme="dark">
        {!serviceSession ? (
          <div className="crm-access">
            {accessError ? <section className="crm-access-card" role="alert">
              <h1>Не удалось открыть сервис</h1>
              <p>{accessError}</p>
              <button type="button" className="btn solid" onClick={() => {
                setAccessError('')
                setAccessReload((value) => value + 1)
              }}>Повторить</button>
            </section> : <CrmLoading mode="screen" label="Проверяем сеанс сервиса" />}
          </div>
        ) : <ServiceAccess key={serviceSession.status} theme="dark" locked={serviceSession.status === 'locked'}
          canUnlockWithPin={serviceSession.canUnlockWithPin !== false} onAction={serviceAuth} />}
        <ValidationHint />
      </div>
    )
  }

  const messengerUnread = !tenant || mayReceiveMessenger ? messenger.unread : 0
  const marketingUnread = {
    'marketing-telephony': mayReceiveCall ? telephony.unreadMissed : 0,
    'marketing-requests': receiveWebsiteNotices && websiteUnread?.scope === pluginScope ? websiteUnread.count : 0,
  }
  const websiteLeadReadId = websiteLeadRead?.scope === pluginScope ? websiteLeadRead?.id : null
  const messengerNotices = mayReceiveMessenger && !messenger.accessDenied && messengerNoticeState.scope === messengerScope &&
    <Toasts items={messengerNoticeState.items} className="crm-messenger-toasts"
      onDismiss={dismissMessengerNotice} onOpen={openMessengerNotice} />
  return (
    <div ref={workspace} className="app crm-app" data-enterprise={enterprise} data-theme={theme}
      data-solve-wash={washWorkspace || undefined} data-branch-type={detailing ? 'detailing' : undefined}>
      <div className="window crm-window" data-shell={washWorkspace ? 'service' : enterprise} data-workspace={detailingOpen ? 'intake' : undefined}>
        {service ? <ServiceTopBar page={page} navigate={navigate} detailing={detailing} profile={state?.enterpriseProfile} branchName={tenant?.branch?.name} theme={theme}
          search={openServiceSearch} searchId={searchId} searchOpen={serviceSearchOpen} searchButtonRef={searchButton}
          user={tenant?.user ?? serviceSession} onServiceAction={serviceAuth} canViewPage={canViewServicePage} pluginSettings={pluginSettings}
          messengerUnread={messengerUnread} messengerNotices={messengerNotices} marketingUnread={marketingUnread}
          connectionNotice={offlineService.enabled && <OfflineConnection inline offline={offlineService.offline || Boolean(tenant?.cachedSession)} />}
          canManageBilling={canManageBilling} onBody={openBodyWorkbench} tenantWorkspace={tenantWorkspace}
          workspaceLinks={workspaceLinks}
          updateNotice={<WashAppUpdate blocked={update.blocked} canReload={update.canReload} />}
          accountControls={!receptionist && <ServiceNotifications key={noticeScope}
            ready={Boolean(state)} showInbox={!detailingOpen} companyPath={tenant?.companyPath} backgroundUpdates={receiveWebsiteNotices}
            showWebsiteLeads={mayOpenWebsiteLead} onWebsiteUnread={receiveWebsiteUnread} websiteLeadReadId={websiteLeadReadId}
            onOpenOrder={(id) => { if (activeDialog?.id !== id) openOrder(id) }}
            onApprovalNotices={receiveApprovalNotices} onOpenLead={mayOpenWebsiteLead ? openWebsiteLead : undefined} />}
          onClassic={() => page === 'body' && navigate('service', previousClassic.current)} />
          : washWorkspace ? <WashTopBar page={page} theme={theme} user={tenant.user} links={workspaceLinks}
            onSelect={(target) => navigate('wash', target)} onSearch={() => setWashSearchOpen(true)} onAction={serviceAuth}
            messengerUnread={messengerUnread} messengerNotices={messengerNotices} marketingUnread={marketingUnread}
            searchId={searchId} searchOpen={washSearchOpen} searchButtonRef={searchButton}
            connectionNotice={<>
              <WashConnection sessionOffline={tenant.connectionOffline || tenant.cachedSession}
                onOfflineChange={setWashNetworkOffline} onReconnect={refreshWorkspace} />
              <WashAppUpdate blocked={update.blocked} canReload={update.canReload} beforeReload={preserveWashOrderForUpdate} />
            </>}
            accountControls={mayOpenWebsiteLead && <ServiceNotifications key={pluginScope} ready={Boolean(state)} websiteLeadsOnly
              backgroundUpdates={receiveWebsiteNotices} onOpenLead={openWebsiteLead}
              onWebsiteUnread={receiveWebsiteUnread} websiteLeadReadId={websiteLeadReadId} />}
            canViewPage={canViewServicePage} />
          : <CrmTopBar enterprise={enterprise} page={page} navigate={navigate} search={searchWashOrders}
            canViewPage={(target) => canOpenPage(tenant, target)} user={tenantWorkspace ? null : serviceSession}
            onSessionAction={serviceAuth} tenantWorkspace={tenantWorkspace} />}
        <main className="main settled crm-main" data-view={washLayer || page} data-enterprise={enterprise} key={enterprise} ref={workArea}>
          {detailingOpen && offlineService.enabled && <OfflineConnection offline={offlineService.offline || Boolean(tenant?.cachedSession)} />}
          {offlineProblems.length > 0 && <details className="crm-panel crm-state">
            <summary>Не отправлено изменений · {offlineProblems.length}</summary>
            <ul>{offlineProblems.map((entry) => <li key={entry.id}>
              {entry.body.clientName || entry.body.name || entry.body.form?.clientName || 'Черновик'} · {entry.error}
            </li>)}</ul>
          </details>}
          {error && (
            <section className="crm-panel crm-state" role="alert">
              <h2>Не удалось загрузить данные</h2>
              <p>{error}</p>
              <button type="button" className="btn solid" onClick={() => {
                setError('')
                setReload((value) => value + 1)
              }}>Повторить</button>
            </section>
          )}
          {!state && !error && (service
            ? <CrmLoading mode="screen" label="Загрузка данных предприятия" />
            : <CrmLoading label="Загрузка данных автомойки" showLabel />)}
          {!service && state && washIntake && <>
            <div className="wash-intake-surface" hidden={Boolean(washOrder) || washIntake.stage !== 'vehicle'}>
              <WashIntake key={washIntake.intent} state={state} preset={washIntake.preset}
                active={!washOrder && !washIntakeExit && washIntake.stage === 'vehicle'}
                restored={washIntake.restored?.vehicle} draftRef={washVehicleDraft}
                offline={washOffline} onDraftChange={checkpointWashIntake}
                cameraSession={washCamera}
                onBack={leaveWashIntake} onHistoryOrder={(order) => openOrder(order.id)}
                onArrive={(order, phone) => saveOrder({ status: 'queued', phone,
                  expectedUpdatedAt: order.updatedAt }, order.id)}
                onProceed={continueWashIntake} />
            </div>
            {washIntake.details && <div className="wash-intake-surface" hidden={Boolean(washOrder) || washIntake.stage !== 'services'}>
              <WashIntakeSteps key={washIntake.details.plate + ':' + washIntake.details.vehicleCategoryId}
                state={state} intake={washIntake.details} restored={washIntake.restored?.services} draftRef={washServicesDraft}
                offline={washOffline} onDraftChange={checkpointWashIntake}
                onSave={saveWashIntake} onExit={washDraftScope ? leaveWashIntake : undefined}
                onBack={() => setWashIntake(current => current && { ...current, stage: 'vehicle' })} />
            </div>}
          </>}
          {state && washOrder && <WashOrderView key={activeDialog.key} state={state} order={washOrder}
            draftScope={washOrderScope} offline={washOffline}
            openPayment={activeDialog.openPayment}
            demoPayment={demoOrderPayment} paymentCapabilities={paymentCapabilities} terminalCheckout={terminalCheckout}
            sbpEnabled={orderSbpEnabled} sbpCheckout={sbpCheckout}
            readOnly={activeDialog.readOnly} canManage={canManageOperations}
            canManagePayments={canManagePayments} canViewPaymentDetails={canViewFinancials} onClose={closeWashOrder}
            onReportDraft={reportWashDraft} onRequestDiscard={requestWashDiscard}
            onIntake={openWashArrival}
            onSave={(fields) => saveOrder({ expectedUpdatedAt: washOrder.updatedAt, ...fields }, washOrder.id)}
            onPayment={(amount, method, requestId, options) => addPayment(washOrder.id, amount, method, requestId, options)}
            onEditPaymentMethod={(paymentId, method, version) => editWashPaymentMethod(washOrder.id, paymentId, method, version)}
            onEditDeliveredServices={canManageOperations ? (items, version) => editWashDeliveredServices(washOrder.id, items, version) : undefined}
            onShowCorrections={canManageOperations ? () => setWashCorrectionOrderId(washOrder.id) : undefined} />}
          <WorkspacePages {...pageSurface}>
          {state && (page === PLUGINS_PAGE || pluginSetting) && <Suspense fallback={<CrmLoading label="Загрузка плагинов" />}>
            <BranchPluginSettings key={page} registry={registry} legacyRevision={legacyPluginRevision} enterprise={enterprise}
              initialPlugin={pluginSetting ?? undefined}
              backLabel="К настройкам" onBack={() => navigate(enterprise, 'settings')}
              bays={state.bays} onNavigate={(target, historyOnly) => navigate(enterprise, target, historyOnly)}
              canOpen={canAccessPluginPage} onRefresh={refreshWorkspace} />
          </Suspense>}
          {page === MARKETING_DASHBOARD_PAGE && dashboard && <Suspense fallback={<CrmLoading label="Загрузка дашборда" />}>
            <MarketingDashboard key={pluginScope} dashboard={dashboard} sources={dashboardSources}
              sourceFilter={dashboardSourceFilter} onSourceFilterChange={setDashboardSourceFilter}
              statusFilter={dashboardStatusFilter} onStatusFilterChange={setDashboardStatusFilter}
              providerFilter={dashboardProviderFilter} onProviderFilterChange={setDashboardProviderFilter}
              onOpen={(item) => openDashboardSource(item.source, item)} onOpenSource={openDashboardSource} />
          </Suspense>}
          {dashboard && route.dashboardReturn && communicationHistoryPages.has(page) &&
            <div className="crm-dashboard-return">
              <button type="button" className="btn ghost" onClick={returnToDashboard}><Icon name="chevLeft" size={17} />К дашборду</button>
            </div>}
          {['marketing-requests', 'settings-website-leads'].includes(page) && websiteAvailable &&
            <Suspense fallback={<CrmLoading label="Загрузка заявок" />}>
              <WebsiteLeads key={`${pluginScope}:${page}`} settings={page === 'settings-website-leads'} canManage={registry.data?.canManage === true}
                enabled={websitePlugin?.status === 'ready'}
                dashboard={websiteEnabled ? dashboard : null}
                openRequest={selectedWebsiteLead?.scope === pluginScope ? selectedWebsiteLead : null}
                onLeadViewed={readWebsiteLead} onLeadDismissed={dismissWebsiteLead}
                onOpenSettings={!communicationHistory && canViewServicePage('settings-website-leads') ? () => navigate(enterprise, 'settings-website-leads') : undefined}
                onOpenQueue={() => navigate(enterprise, 'marketing-requests')} />
            </Suspense>}
          {page === 'messenger' && messengerScope && (
            <Suspense fallback={<CrmLoading label="Загрузка переписок" />}>
              {messenger.loading ? <CrmLoading label="Загрузка переписок" />
                : <ServiceMessengerInbox key={`${messengerScope}:${messenger.accessVersion}`}
                  conversations={messenger.conversations} connections={messenger.connections} unread={messenger.unread}
                  openConversation={messengerNoticeState.scope === messengerScope && !messenger.accessDenied ? messengerNoticeState.target : null}
                  channelOffsets={messenger.channelOffsets} accountOffsets={messenger.accountOffsets}
                  dashboard={messengerEnabled && !messenger.accessDenied ? dashboard : null}
                  showDemoConversations={messengerEnabled && messenger.connections.some(({ demo }) => demo === true)}
                  readOnly={tenant ? communicationHistory || messenger.readOnly || messengerPlugin?.status !== 'ready' : false}
                  showConnectionPrompt={messengerEnabled && !communicationHistory && !messenger.accessDenied}
                  onOpenSettings={canManageMessengers && canViewServicePage('settings-messengers')
                    ? () => navigate(enterprise, 'settings-messengers') : undefined}
                  error={messenger.error} updating={messenger.updating}
                  refresh={messenger.refresh} onAccessDenied={messenger.onAccessDenied} />}
            </Suspense>
          )}
          {state && communicationsWorkspace && page === 'marketing-telephony' && <Suspense fallback={<CrmLoading label="Загрузка телефонии" />}>
            <ServiceTelephonyPage calls={telephony.calls} clients={state.clients} day={telephony.day} onDayChange={telephony.setDay}
              configured={hasTelephony || showDemoCalls} loading={telephony.loading} syncError={telephony.syncError}
              showDemoCalls={showDemoCalls}
              settingsHref={`#/${enterprise}/settings-telephony`}
              onOpenSettings={!communicationHistory && canViewServicePage('settings-telephony')
                ? () => navigate(enterprise, 'settings-telephony') : undefined}
              onOpenCall={telephony.openCall} onBook={bookFromCall}
              dashboard={telephonyEnabled ? dashboard : null}
              focusCall={dashboard && dashboardCallFocus?.scope === pluginScope ? dashboardCallFocus : null}
              onFocusCallHandled={clearDashboardCallFocus}
              onDial={dialJournalCall} dialing={Boolean(activeOutbound)}
              historyOnly={communicationHistory || !telephonyEnabled} canCall={canCallJournal} />
          </Suspense>}
          {state && detailingOpen && (activeDialog.id && !dialogOrder
            ? <section className="crm-panel crm-state">
                <h2>Заказ-наряд не найден</h2>
                <button type="button" className="btn ghost" onClick={closeDetailingOrder}>Главная</button>
              </section>
            : <Suspense fallback={<CrmLoading label="Загрузка приёмки" />}><ConfirmActionProvider>
                <DetailingIntake key={activeDialog.key} state={state} order={dialogOrder} preset={activeDialog.preset} draft={activeDialog.draft}
                  recoveryDraft={activeDialog.recoveryDraft} onRecoveryDraftChange={recoveryScope ? checkpointOrder : undefined}
                  recoveryScope={recoveryScope} recoveryUserId={offlineUser}
                  workspaceRevision={detailWorkspaceRevision}
                  initialTab={activeDialog.documentType ? 'documents' : 'order'} initialDocumentType={activeDialog.documentType}
                  canViewFinancials={canViewFinancials} canManagePayments={canManagePayments} canVoidPayments={canManageOperations}
                  canViewPayroll={canManageCatalog} canUseStock={!receptionist}
                  canCoordinateServiceShift={canCoordinateServiceShift}
                  paymentCapabilities={paymentCapabilities} terminalCheckout={terminalCheckout} sbpCheckout={sbpCheckout}
                  sbpEnabled={orderSbpEnabled} staticSbpVersion={staticSbpVersion} demoPayment={demoOrderPayment}
                  onCallPhone={telephonyOperational && hasTelephony ? dialServicePhone : undefined}
                  getOutgoingCall={hasTelephony ? outgoingServiceCall : undefined}
                  readOnly={activeDialog.readOnly} offline={offlineService.offline} offlineService={offlineService.enabled ? offlineService : undefined}
                  canHandoffInspection={inspectionHandoffRoles.includes(tenant?.role)}
                  onSave={saveOrder} onPayment={addPayment} onBack={closeDetailingOrder}
                  onDeleteOrder={canManageOperations ? deleteOrder : undefined}
                  onSaved={(order) => {
                    if (route.detailingOrderId === null) {
                      window.history.replaceState(null, '', `#/detailing/intake/${encodeURIComponent(order.id)}`)
                      setRoute({ ...route, detailingOrderId: order.id })
                    }
                  }}
                  onOperationalUpdate={(record) => { setCollection('orders', record); refreshWorkspace() }}
                  onConfigureProfile={canConfigureProfile ? configureOrderDocuments : undefined} onNotice={toast} />
              </ConfirmActionProvider></Suspense>)}
          {state && page === 'shift' && <>
            {service
              ? <ShiftPage enterprise={enterprise} state={state} detailing={detailing} offline={offlineService.offline}
                  canCoordinateServiceShift={canCoordinateServiceShift}
                  offlineDrafts={detailing && offlineService.enabled ? offlineService.drafts : undefined}
                  onOpenOrder={openOrder} onNewOrder={createFromShift}
                  onResumeDraft={(draft) => setDialog({ key: ++sequence.current, enterprise, draft, id: draft.orderId || undefined })} />
              : <>
                <WashShift state={state} onOpenOrder={openOrder} onNewOrder={() => openWashIntake()}
                  onResumeIntake={savedWashIntake ? resumeWashIntake : undefined}
                  onOpenSales={canManageOperations ? () => setWashSalesOpen(true) : undefined} />
                {washSalesOpen && !washLayer && <WashRetailSale inventory={state.inventory}
                  onCreate={createWashSale} onClose={() => setWashSalesOpen(false)} />}
              </>}
            <BranchCameraShiftFacts plugin={cameraShiftPlugin} onOpenOrder={openOrder} />
          </>}
          {state && page === 'booking' && (service
            ? <ServiceBookings state={state} detailing={detailing} offline={offlineService.offline} lookupUserId={offlineUser}
                recoveryBooking={bookingRecovery} onRecoveryBookingChange={recoveryScope ? checkpointBooking : undefined}
                onOpenOrder={openServiceBookingOrder} onNewOrder={openNewOrder}
                onQuickBooking={(fields) => saveOrder({ ...fields, quickBooking: true })}
                onMoveBooking={canCoordinateServiceShift ? (order, fields) => saveOrder({ ...fields, expectedUpdatedAt: order.updatedAt }, order.id) : undefined}
                onResizeBooking={canCoordinateServiceShift ? (order, promisedAt) => saveOrder({ promisedAt, expectedUpdatedAt: order.updatedAt }, order.id) : undefined} />
            : <WashBookings key={route.date ?? page} initialDay={route.date} state={state} offline={washOffline}
                recoveryBooking={bookingRecovery} onRecoveryBookingChange={recoveryScope ? checkpointBooking : undefined}
                onOpenOrder={openOrder} onNewOrder={openWashIntake}
                onQuickBooking={(fields) => saveOrder(fields)} />)}
          {state && page === 'orders' && <JournalPage enterprise={enterprise} state={state} onOpenOrder={openOrder} onNewOrder={service ? openNewOrder : undefined}
            focusSearch={focusSearch} canViewFinancials={canViewFinancials} canViewProfit={canManageCatalog && canViewFinancials}
            washFilters={washJournalFilters} onWashFilters={setWashJournalFilters}
            onShowWashCorrections={washWorkspace && canManageOperations ? (order) => setWashCorrectionOrderId(order.id) : undefined} />}
          {state && service && Object.hasOwn(SERVICE_INVENTORY_PAGES, page) && <InventoryPage key={searchLanding?.key ?? page}
            inventory={state.inventory} organizations={state.organizations} searchTarget={searchLanding} detailing={detailing}
            section={SERVICE_INVENTORY_PAGES[page]}
            onSectionChange={(section) => navigate('service', Object.keys(SERVICE_INVENTORY_PAGES).find((target) => SERVICE_INVENTORY_PAGES[target] === section))}
            canManage={canManageOperations} canManageCosts={canViewFinancials}
            onOpenOrder={openOrder}
            onSaveWarehouse={canManageCatalog ? (fields, id) => changeInventory('warehouses', fields, id) : undefined}
            onSaveProduct={(fields, id) => changeInventory('products', fields, id)}
            onDeleteWarehouse={canManageCatalog ? (id) => deleteInventory('warehouses', id) : undefined}
            onDeleteProduct={canManageOperations ? (id) => deleteInventory('products', id) : undefined}
            onMove={(fields) => changeInventory('movements', fields)}
            onSupplierReturn={canManageOperations ? returnInventoryToSupplier : undefined}
            onInventoryCount={canManageOperations ? countInventory : undefined} />}
          {state?.inventory && washWorkspace && Object.hasOwn(WASH_INVENTORY_PAGES, page) &&
            <InventoryPage key={searchLanding?.key ?? page} enterprise="wash" inventory={state.inventory} searchTarget={searchLanding}
              section={WASH_INVENTORY_PAGES[page]} onSectionChange={(section) => navigate('wash', section === 'movements' ? 'inventory-movements' : 'inventory')}
              canManage={canManageOperations} canManageCosts={canViewFinancials} onOpenOrder={openOrder}
              onSaveWarehouse={canManageCatalog ? (fields, id) => changeInventory('warehouses', fields, id) : undefined}
              onSaveProduct={(fields, id) => changeInventory('products', fields, id)}
              onDeleteWarehouse={canManageCatalog ? (id) => deleteInventory('warehouses', id) : undefined}
              onDeleteProduct={canManageOperations ? (id) => deleteInventory('products', id) : undefined}
              onMove={(fields) => changeInventory('movements', fields)} />}
          {state && page === 'clients' && <ClientsPage key={service ? searchLanding?.key ?? page : page} searchTarget={searchLanding}
            enterprise={enterprise} state={state} onOpenOrder={openOrder} onNewOrder={washWorkspace ? undefined : openNewOrder}
            onCallClient={telephonyOperational && hasTelephony ? (client) => dialServicePhone(client.phone) : undefined}
            getOutgoingCall={hasTelephony ? outgoingServiceCall : undefined}
            washClientId={route.clientId} onOpenWashClient={openWashClient}
            onCloseWashClient={() => closeWashDetails({ enterprise: 'wash', page: 'clients' })}
            onOrganizations={service ? () => navigate('service', 'organizations') : undefined}
            onDeleteClient={canManageOperations ? deleteClient : undefined}
            onSaveClient={service || canManageOperations ? saveClient : undefined} />}
          {state && service && page === 'organizations' && (
            <Suspense fallback={<CrmLoading label="Загрузка организаций" />}>
              <OrganizationsPage key={searchLanding?.key ?? page} searchTarget={searchLanding}
                organizations={state.organizations} clients={state.clients} onSave={saveOrganization}
                onDelete={canManageOperations ? deleteOrganization : undefined}
                onLinkCar={(id, organizationId) => saveClient({ organizationId }, id)} onBack={() => navigate('service', 'clients')} />
            </Suspense>
          )}
          {state && page === 'finance' && <Suspense fallback={<CrmLoading label="Загрузка финансов" showLabel={!service} />}>
            <FinancePage key={searchLanding?.key ?? page} searchTarget={searchLanding}
              enterprise={enterprise} state={state} onAddExpense={canManageOperations ? addExpense : undefined} showPayrollDetails={!companyAdministrator}
              cardEnabled={terminalCheckoutEnabled} sbpEnabled={orderSbpEnabled} />
          </Suspense>}
          {state && !service && page !== PLUGINS_PAGE &&
            (page === 'settings' || Object.hasOwn(WASH_SETTINGS_SECTIONS, page)) && (
            page === 'settings-organization'
              ? <WashOrganizationSettings branch={tenant?.branch} hours={state.washHours}
                onSave={washWorkspace && canManageCatalog ? saveWashHours : undefined}
                onBack={() => navigate('wash', 'settings')} />
              : washWorkspace && page === 'settings-staff'
              ? <WashEmployees key={searchLanding?.key ?? page} state={state} searchTarget={searchLanding}
                onBack={() => navigate('wash', 'settings')} canViewFinancials={canManageCatalog && canViewFinancials} onOpenOrder={openOrder}
                staffAppBranchId={canManageCatalog ? tenant?.branch.id : undefined} onStaffAccessSaved={toast}
                onSaveEmployee={canManageCatalog ? (fields, id) => saveCatalog('employees', fields, id) : undefined}
                onSaveAccrual={canManageCatalog && canViewFinancials ? saveStaffAccrual : undefined}
                onSettlePayroll={canManageCatalog && canViewFinancials && !state.manualWashPayrollDisabled ? settleStaffPayroll : undefined}
                onSaveAutoPayroll={canManageCatalog && canViewFinancials ? saveWashCheckoutSettings : undefined}
                staffMotivationEndpoint={staffMotivationEndpoint} onStaffMotivationChanged={refreshWorkspace}
                onSaveMotivation={canManageCatalog ? (fields, id) => saveStaff('staffGroups', { ...fields, enterprise: 'wash' }, id) : undefined}
                onDeleteMotivation={canManageCatalog ? deleteStaffGroup : undefined} />
              : Object.hasOwn(WASH_CHECKOUT_SETTINGS_SECTIONS, page)
              ? <WashCheckoutSettings key={page} section={WASH_CHECKOUT_SETTINGS_SECTIONS[page].kind}
                settings={state.washCheckoutSettings} onSave={saveWashCheckoutSettings} sbpEnabled={sbpEnabled}
                onBack={() => navigate('wash', 'settings')} readOnly={!canManageCatalog} />
              : washWorkspace && ['settings-price', 'settings-services'].includes(page)
              ? <>
                <button type="button" className="btn ghost wash-settings-back" onClick={() => navigate('wash', 'settings')}>
                  <Icon name="chevLeft" size={16} />К настройкам
                </button>
                <WashCatalogSettings key={searchLanding?.key ?? page} section={WASH_SETTINGS_SECTIONS[page].kind}
                  searchTarget={searchLanding} state={state} onSave={canManageCatalog ? saveWashSetup : undefined} />
              </>
              : <WashSettingsPage key={searchLanding?.key ?? page} page={page} sections={{
                ...Object.fromEntries(Object.entries(WASH_SETTINGS_SECTIONS).filter(([target]) => canOpenPage(tenant, target))),
                ...Object.fromEntries(pluginSettings.map(({ page, title, icon }) => [page, { title, icon }])),
                ...(canAccessPluginPage(PLUGINS_PAGE) && WASH_PLUGIN_SETTINGS),
              }} state={state}
                searchTarget={searchLanding} onSave={canManageCatalog ? saveCatalog : undefined}
                bayEditor={page === 'settings-posts' && tenantWorkspace &&
                  <BranchWorkplaces endpoint={crmApiPath('/workplaces')} searchTarget={searchLanding}
                    onSaved={refreshWorkspace} showHeading={false} readOnly={!canManageCatalog} />}
                onNavigate={(target) => navigate('wash', target)} canEditBays={!tenantWorkspace}>
                {page === 'settings' && canManageCatalog && <AppearanceControl theme={theme} onThemeChange={changeTheme} />}
              </WashSettingsPage>
          )}
          {state && service && page === 'catalog' && <ServiceCatalogPage key={searchLanding?.key ?? page} searchTarget={searchLanding}
            normalizeServiceNumbers={!detailing}
            state={state} onSave={canManageCatalog ? saveCatalog : undefined} onDelete={canManageCatalog ? deleteCatalogEntry : undefined}
            onReorder={canManageCatalog ? (body) => changeCatalog('reorder', { method: 'POST', body }) : undefined}
            onDuplicate={canManageCatalog ? (body) => changeCatalog('duplicate', { method: 'POST', body }, 'Копия добавлена') : undefined}
            onBack={() => navigate('service', 'settings')} />}
          {state && service && page === 'billing-admin' && (canManageBilling
            ? <BillingAdminPage onBack={() => navigate('service', 'settings')} />
            : <section className="crm-panel crm-state">
                <h2>Доступ к админ-панели оплаты ограничен</h2>
                <button type="button" className="btn ghost" onClick={() => navigate('service', 'settings')}>К настройкам</button>
              </section>)}
          {state && (service || washWorkspace && communicationSettingsPages.has(page)) && SERVICE_SETTINGS_PAGES.includes(page) &&
            !['catalog', 'billing-admin', 'settings-website-leads', PLUGINS_PAGE].includes(page) &&
            <ServiceSettingsPage key={searchLanding?.key ?? page} page={page} state={state} searchTarget={searchLanding}
              onSave={canManageCatalog ? saveCatalog : undefined}
              onSaveStaff={canManageCatalog ? saveStaff : undefined} onDeleteStaffGroup={canManageCatalog ? deleteStaffGroup : undefined}
              onSaveAccrual={canManageCatalog && canViewFinancials ? saveStaffAccrual : undefined}
              onSettlePayroll={canManageCatalog && canViewFinancials ? settleStaffPayroll : undefined}
              staffMotivationEndpoint={staffMotivationEndpoint} onStaffMotivationChanged={refreshWorkspace}
              onSaveProfile={canManageCatalog ? saveEnterpriseProfile : undefined}
              onDeleteIssuerCompany={canManageCatalog ? deleteIssuerCompany : undefined} onOpenOrder={openOrder}
              detailing={detailing} staffAppBranchId={canManageCatalog && (detailing || tenant?.branch.enterprise === 'service') ? tenant?.branch.id : undefined}
              onStaffAccessSaved={toast}
              onWorkplacesSaved={refreshWorkspace}
              canManageMessengers={canManageMessengers} messengerConnections={messenger.connections}
              onMessengerConnectionChange={messenger.refresh}
              canInspectTelephony={Boolean(telephonyScope && canManageCatalog && window.isSecureContext)}
              onTelephonyConnectionChange={telephony.refresh}
              browserCalling={telephonyOperational && telephony.exolveConfigured && window.isSecureContext ? browserCalling : undefined}
              documentSetup={documentSetup} onReturnToOrder={documentSetup ? returnToOrderDocuments : undefined}
              onSaveWarehouse={canManageCatalog ? (fields, id) => changeInventory('warehouses', fields, id) : undefined}
              onDeleteWarehouse={canManageCatalog ? (id) => deleteInventory('warehouses', id) : undefined}
              canManageBilling={canManageBilling} tenantWorkspace={tenantWorkspace} canListSetting={canViewServicePage} pluginSettings={pluginSettings}
              appearanceControl={<AppearanceControl theme={theme} onThemeChange={changeTheme} />}
              onNavigate={(target) => navigate(enterprise, target)} />}
          {state && service && page === 'employee-shifts' && <EmployeeShiftsPage state={state} onSave={saveEmployeeShift}
            onRemove={removeEmployeeShift} onEmployees={() => navigate('service', 'settings-employees')} />}
          {state && page === 'employee-work-history' && canViewFinancials && <EmployeeWorkHistory state={state} onOpenOrder={openOrder} />}
          {state && page === 'body' && (
            <Suspense fallback={<CrmLoading label="Загрузка модели автомобиля" />}>
              <CarWorkbench state={state} onNewOrder={openNewOrder} onCatalog={() => navigate('service', 'catalog')} />
            </Suspense>
          )}
          </WorkspacePages>
        </main>
        {!service && !washWorkspace && <footer className="foot crm-foot">
          <span className="foot-brand">{tenant?.branch?.name ?? 'КУЗОВТЕХ'}</span><span>{tenant ? tenant.companyName : 'Локальная база'} · {ENTERPRISES[enterprise]}</span>
        </footer>}
      </div>
      {service && <ServiceSearch id={searchId} open={serviceSearchOpen} state={state} pages={searchPages}
        anchorRef={searchButton} canOpenPage={canSearchPage} onSelect={openSearchResult} onClose={() => setServiceSearchOpen(false)} />}
      {communicationsWorkspace && state && telephony.activeCall && <Suspense fallback={null}>
        <ServiceIncomingCall key={telephony.activeCall.id} call={telephony.activeCall} clients={state.clients} orders={state.orders}
          dashboard={telephonyEnabled && !communicationHistory ? dashboard : null}
          showDemoCalls={showDemoCalls}
          onBook={bookFromCall} suspended={Boolean(callBooking)} onOpenOrder={service ? openServiceBookingOrder : openOrder}
          onAddClient={service ? setCallContact : undefined}
          onCallBack={canCallJournal(telephony.activeCall) ? dialJournalCall : undefined} dialing={Boolean(activeOutbound)}
          onMarkCalledBack={tenant && mayReceiveCall && !communicationHistory && telephony.activeCall.source !== 'demo'
            ? markJournalCallback : undefined}
          onDismiss={() => telephony.dismissCall()} />
      </Suspense>}
      {communicationsWorkspace && browserCalling.call && !callBooking && <Suspense fallback={null}>
        <ServiceBrowserCall call={browserCalling.call} onEnd={browserCalling.endCall}
          onDismiss={browserCalling.dismissCall} onBook={bookFromCall} />
      </Suspense>}
      {service && callContact && <Suspense fallback={null}>
        <ServiceCallContact phone={callContact} onSave={saveCallContact} onClose={() => setCallContact(null)} />
      </Suspense>}
      {communicationsWorkspace && state && callBooking && <ServiceBookingWindow onClose={() => {
        checkpointCallBooking(null)
        setCallBooking(null)
      }}>
        {service ? <ServiceBookings state={state} detailing={detailing} offline={offlineService.offline} lookupUserId={offlineUser} showHeading={false}
          recoveryBooking={callBooking.recoveryBooking} onRecoveryBookingChange={recoveryScope ? checkpointCallBooking : undefined}
          quickBookingPrefill={callBooking.prefill} onOpenOrder={openServiceBookingOrder} onNewOrder={openNewOrder} onQuickBooking={saveCallBooking}
          onMoveBooking={canCoordinateServiceShift ? (order, fields) => saveOrder({ ...fields, expectedUpdatedAt: order.updatedAt }, order.id) : undefined}
          onResizeBooking={canCoordinateServiceShift ? (order, promisedAt) => saveOrder({ promisedAt, expectedUpdatedAt: order.updatedAt }, order.id) : undefined} />
          : <WashBookings state={state} offline={washOffline} recoveryBooking={callBooking.recoveryBooking}
            onRecoveryBookingChange={recoveryScope ? checkpointCallBooking : undefined}
            callPrefill={callBooking.prefill} onQuickBooking={saveCallBooking} onOpenOrder={(id) => {
            setCallBooking(null)
            openOrder(id)
          }} />}
      </ServiceBookingWindow>}
      {washWorkspace && <WashGlobalSearch id={searchId} open={washSearchOpen} state={state} pages={WASH_SEARCH_PAGES}
        anchorRef={searchButton} canOpenPage={canSearchPage} onSelect={openWashSearchResult} onClose={() => setWashSearchOpen(false)} />}
      {washDiscardOpen && <WashNavigationDiscard onChoose={resolveWashDiscard} />}
      {washCorrectionOrder && <WashDeliveryCorrections key={washCorrectionOrder.id} order={washCorrectionOrder}
        onClose={() => setWashCorrectionOrderId(null)} />}
      {washIntakeExit && <WashIntakeExit pending={washDraftBusy} error={washIntakeExit.error}
        onBack={continueEditingWashIntake} onSave={washIntakeExit.unavailable ? undefined : () => closeWashIntakeDraft(true)}
        onDiscard={() => closeWashIntakeDraft(false)} />}
      {service && !detailingOpen && state && activeDialog && (!activeDialog.id || dialogOrder) && (
        <OrderDialog key={activeDialog.key} enterprise={enterprise} state={state} detailing={detailing} normalizeServiceNumbers={!detailing}
          order={dialogOrder}
          recoveryDraft={activeDialog.recoveryDraft} onRecoveryDraftChange={recoveryScope ? checkpointOrder : undefined}
          recoveryScope={recoveryScope} recoveryUserId={offlineUser}
          demoPayment={demoOrderPayment} paymentCapabilities={paymentCapabilities} terminalCheckout={terminalCheckout}
          sbpEnabled={orderSbpEnabled} staticSbpVersion={staticSbpVersion} sbpCheckout={sbpCheckout}
          initialStatus={activeDialog.initialStatus} initialDocumentType={activeDialog.documentType} preset={activeDialog.preset}
          onConfigureProfile={canConfigureProfile ? configureOrderDocuments : undefined}
          readOnly={activeDialog.readOnly}
          onAuthorizeEdit={service && canManageOperations ? authorizeOrderEdit : undefined}
          onDeleteOrder={service && canManageOperations ? deleteOrder : undefined}
          onCallPhone={telephonyOperational && hasTelephony ? dialServicePhone : undefined} getOutgoingCall={hasTelephony ? outgoingServiceCall : undefined}
          canViewFinancials={canViewFinancials} canManagePayments={canManagePayments} canCoordinateServiceShift={canCoordinateServiceShift}
          canViewPayroll={canManageCatalog} canUseStock={!receptionist}
          canInspectVehicle={tenant?.branch.enterprise === 'service'}
          canHandoffInspection={tenant?.branch.enterprise === 'service' && inspectionHandoffRoles.includes(tenant.role)}
          offlineService={service && offlineService.enabled ? offlineService : undefined}
          lookupUserId={offlineUser}
          onOperationalOrderUpdate={(record) => { setCollection('orders', record); setReload((value) => value + 1) }}
          onClose={() => setDialog(null)} onSave={saveOrder} onSaveClient={service ? saveClient : undefined} onPayment={addPayment} />
      )}
      {demoPayments?.enabled && demoFlow.result && <DemoPaymentOperation result={demoFlow.result}
        onAction={demoFlow.advance} pending={demoFlow.pending} error={demoFlow.error} onClose={demoFlow.close} />}
      <Toasts items={washOrder ? toasts.slice(-1) : toasts} onDismiss={dismiss} />
      {recoveryError && <CrmErrorNotice message={recoveryError} onDismiss={() => setRecoveryError('')} />}
      {sessionError && <CrmErrorNotice message={sessionError} onDismiss={onDismissSessionError} />}
      {service && <ValidationHint />}
    </div>
  )
}
