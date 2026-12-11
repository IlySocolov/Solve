const settingsPages = {
  telephony: 'settings-telephony',
  messenger: 'settings-messengers',
  website_leads: 'settings-website-leads',
}

const historyPages = { telephony: 'marketing-telephony', messenger: 'messenger', website_leads: 'marketing-requests' }

export default function BranchCommunicationPlugins({ registry, plugin, onNavigate, canOpen }) {
  if (!plugin?.available || !onNavigate) return null
  const { key, label, enabled } = plugin
  const target = enabled ? settingsPages[key] : historyPages[key]
  if (!target || (enabled && !registry.data?.canManage) || canOpen?.(target, !enabled) === false) return null

  return <section className="crm-panel branch-plugin-panel">
    <h2>{enabled ? 'Настройки плагина' : 'История'}</h2>
    <div className="branch-plugin-actions">
      <button type="button" className="btn ghost" onClick={() => onNavigate(target, !enabled)}
        aria-label={enabled ? `Настроить плагин «${label}»` : `Открыть историю плагина «${label}»`}>
        {enabled ? 'Настроить' : 'Открыть историю'}
      </button>
    </div>
  </section>
}
