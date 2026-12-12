import { useEffect, useId, useRef, useState } from 'react'
import { supportsBranchPluginNotifications } from '../../shared/branch-plugins.mjs'
import CrmLoading from '../components/CrmLoading.jsx'
import Icon from '../components/Icon.jsx'
import { BranchCameraSettings } from './BranchCameraPlugin.jsx'
import BranchCommunicationPlugins from './BranchCommunicationPlugins.jsx'
import BranchPluginOverview from './BranchPluginOverview.jsx'
import DemoPaymentSettings from './DemoPaymentSettings.jsx'
import LivePaymentProviders from './LivePaymentProviders.jsx'
import { branchPluginDefinitions as definitions } from './branchPluginSettings.js'
import { api } from './data.js'
import { MARKETING_DASHBOARD_PAGE } from './serviceNavigation.js'
import './branch-plugin-settings.css'

const endpoint = '/branch-plugins'
const statuses = {
  unavailable: 'Недоступен',
  disabled: 'Выключен',
  needs_setup: 'Нужна настройка',
  ready: 'Готов',
  error: 'Ошибка',
  loading: 'Загрузка…',
  unknown: 'Статус неизвестен',
}
const statusOrder = { ready: 0, needs_setup: 1, error: 1, disabled: 2, unavailable: 3, loading: 4, unknown: 4 }
const disabledPlugin = Object.freeze({ allowed: false, enabled: false, status: 'unavailable' })
const paymentPluginKeys = new Set(['fiscal_receipts', 'sbp'])

function displayStatus(plugin, fallback = 'loading') {
  if (!plugin) return fallback
  if (!(plugin.available ?? plugin.allowed)) return 'unavailable'
  return Object.hasOwn(statuses, plugin.status) ? plugin.status : 'unknown'
}

function Status({ status, id }) {
  return <span className="branch-plugin-status" data-status={status} id={id}>
    {status === 'unavailable' && <Icon name="lock" size={13} />}{statuses[status]}
  </span>
}

function currentPluginState(registryPlugin, legacyPlugin) {
  if (!registryPlugin) return legacyPlugin
  if (legacyPlugin && legacyPlugin.allowed === registryPlugin.available && legacyPlugin.enabled === registryPlugin.enabled) {
    return legacyPlugin
  }
  return registryPlugin
}

function PluginList({ snapshot, loadError, registry, idPrefix, onOpen }) {
  const entries = Object.entries(definitions).map(([key, definition]) => {
    const registryOnly = key === 'dashboard' || supportsBranchPluginNotifications(key)
    const registryPlugin = registry?.data?.plugins.find(item => item.key === key)
    const plugin = currentPluginState(registryPlugin, registryOnly ? null : snapshot?.plugins?.[key])
    const loaded = registry?.data || (!registryOnly && snapshot)
    const failure = registry?.error || (!registryOnly && loadError && !registry?.loading)
    return { key, ...definition, status: displayStatus(plugin ?? (loaded ? disabledPlugin : null), failure ? 'unknown' : 'loading') }
  }).sort((left, right) => statusOrder[left.status] - statusOrder[right.status])

  return <nav className="branch-plugin-list" aria-label="Плагины филиала">
    {entries.map(({ key, title, icon, description, status }) => {
      const id = `${idPrefix}-${key}`
      return <button key={key} id={id} type="button" className="crm-panel branch-plugin-link" data-plugin={key}
        aria-labelledby={`${id}-title`} aria-describedby={`${id}-description ${id}-status`} onClick={() => onOpen(key)}>
        <span className="branch-plugin-link-top">
          <span className="branch-plugin-icon"><Icon name={icon} size={22} /></span>
          <Icon className="branch-plugin-arrow" name="chevRight" size={18} />
        </span>
        <span className="branch-plugin-link-text">
          <strong id={`${id}-title`}>{title}</strong>
          <small id={`${id}-description`}>{description}</small>
        </span>
        <Status status={status} id={`${id}-status`} />
      </button>
    })}
  </nav>
}

export default function BranchPluginSettings({ enterprise, bays = [], registry, legacyRevision, initialPlugin, backLabel = 'К настройкам',
  onBack, onNavigate, onRefresh, canOpen }) {
  const [snapshot, setSnapshot] = useState(null)
  const [selected, setSelected] = useState(initialPlugin ?? null)
  const [loadError, setLoadError] = useState(null)
  const [reload, setReload] = useState(0)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const headingRef = useRef(null)
  const lastOpened = useRef(null)
  const idPrefix = useId()
  const communication = supportsBranchPluginNotifications(selected)
  const legacyReadOnly = loadError?.status === 403
  const mayManage = registry?.data?.canManage === true
  const usesRegistry = selected === 'dashboard' || communication || !mayManage || legacyReadOnly
  const registryPlugin = selected ? registry?.data?.plugins.find(item => item.key === selected) : null
  const legacyPlugin = usesRegistry ? null : snapshot?.plugins?.[selected]
  const plugin = currentPluginState(registryPlugin, legacyPlugin) ?? disabledPlugin
  const hasPluginState = Boolean(registry?.data || (!usesRegistry && snapshot))
  const allowed = plugin.available ?? plugin.allowed
  const enabled = allowed && plugin.enabled === true
  const showOverview = selected && hasPluginState && !enabled && !initialPlugin
  const canConfigure = mayManage && snapshot?.canConfigure === true
  const canEditPlugin = (enabled || initialPlugin) && plugin.allowed && canConfigure
  const heading = selected ? definitions[selected].title : 'Плагины филиала'
  const hasPaymentArchive = selected === 'fiscal_receipts' && canConfigure &&
    (snapshot?.archivedPayments === true || snapshot?.fiscalRecovery === true)

  useEffect(() => {
    if (!mayManage) return
    const controller = new AbortController()
    api(endpoint, { signal: controller.signal }).then((incoming) => {
      if (!controller.signal.aborted) {
        setSnapshot(incoming)
        setLoadError(null)
      }
    }).catch((failure) => {
      if (!controller.signal.aborted) {
        if (failure.status === 403) setSnapshot(null)
        setLoadError(failure)
      }
    })
    return () => controller.abort()
  }, [enterprise, legacyRevision, mayManage, reload])

  useEffect(() => {
    if (selected) headingRef.current?.focus()
    else if (lastOpened.current) document.getElementById(`${idPrefix}-${lastOpened.current}`)?.focus()
  }, [selected, idPrefix])

  function open(key) {
    if (key) lastOpened.current = key
    setSelected(key)
    setArchiveOpen(false)
  }

  async function synchronize(incoming) {
    setSnapshot(incoming ?? await api(endpoint))
    onRefresh?.()
  }

  return <div className="branch-plugin-settings">
    <header className="branch-plugin-heading branch-plugin-top">
      <button type="button" className="btn ghost" onClick={selected && !initialPlugin ? () => open(null) : onBack}>
        <Icon name="chevLeft" size={17} />{initialPlugin ? backLabel : selected ? 'К плагинам' : 'К настройкам'}
      </button>
    </header>
    <h1 ref={headingRef} tabIndex={-1}>{heading}</h1>
    {!selected && <PluginList snapshot={mayManage ? snapshot : null} loadError={loadError} registry={registry}
      idPrefix={idPrefix} onOpen={open} />}
    {!showOverview && !usesRegistry && loadError && <section className="crm-panel branch-plugin-panel" aria-label="Загрузка настроек плагинов">
      <p className="branch-plugin-error" role="alert">{loadError.message || 'Не удалось загрузить плагины.'}</p>
      <button type="button" className="btn ghost" onClick={() => { setLoadError(null); setReload(value => value + 1) }}>Повторить</button>
    </section>}
    {(!selected || usesRegistry) && registry?.error && <section className="crm-panel branch-plugin-panel" aria-label="Загрузка списка плагинов">
      <p className="branch-plugin-error" role="alert">{registry.error}</p>
      <button type="button" className="btn ghost" onClick={registry.refresh}>Повторить загрузку</button>
    </section>}
    {selected && !showOverview && !usesRegistry && !snapshot && !loadError && <CrmLoading label="Загрузка плагина" />}
    {selected && usesRegistry && registry?.loading && !registry.data && <CrmLoading label="Загрузка плагина" />}
    {selected && hasPluginState && <>
      <section className="crm-panel branch-plugin-panel">
        <div className="branch-plugin-heading">
          <h2>Состояние плагина</h2>
          <Status status={displayStatus(plugin)} />
        </div>
        {!showOverview && <p>{definitions[selected].description}</p>}
      </section>
      {showOverview && <BranchPluginOverview pluginKey={selected} />}
      {selected === 'dashboard' && enabled && canOpen?.(MARKETING_DASHBOARD_PAGE) &&
        <section className="crm-panel branch-plugin-panel">
          <button type="button" className="btn ghost" onClick={() => onNavigate?.(MARKETING_DASHBOARD_PAGE)}>Открыть дашборд</button>
        </section>}
      {canEditPlugin && <>
        {selected === 'camera_monitoring' && <BranchCameraSettings plugin={plugin} bays={bays}
          onChanged={() => synchronize()} />}
        {paymentPluginKeys.has(selected) && <LivePaymentProviders key={selected} pluginKey={selected} plugin={plugin}
          enterprise={enterprise} onChanged={synchronize}
          onNavigate={canOpen?.('settings-payment') ? onNavigate : undefined} />}
      </>}
      {hasPaymentArchive && <details className="crm-panel branch-plugin-archive" onToggle={(event) => setArchiveOpen(event.currentTarget.open)}>
        <summary>Архив расчётов</summary>
        <p>Архив хранит ранее начатые операции. Чеки из архива нефискальные.</p>
        {archiveOpen && <DemoPaymentSettings enterprise={enterprise} reportOnly recoverFiscal recoveryOnly />}
      </details>}
    </>}
    <BranchCommunicationPlugins registry={registry} plugin={communication ? registryPlugin : null}
      onNavigate={onNavigate} canOpen={canOpen} />
  </div>
}
