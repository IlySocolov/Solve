const settingsPages = {
  telephony: 'settings-telephony',
  messenger: 'settings-messengers',
  website_leads: 'settings-website-leads',
}

export default function BranchCommunicationPlugins({ registry, plugin, onNavigate, canOpen }) {
  if (!plugin?.available || !plugin.enabled || !onNavigate || !registry.data?.canManage) return null
  const { key, label } = plugin
  const target = settingsPages[key]
  if (!target || canOpen?.(target) === false) return null

  return <section className="crm-panel branch-plugin-panel">
    <h2>Настройки плагина</h2>
    <div className="branch-plugin-actions">
      <button type="button" className="btn ghost" onClick={() => onNavigate(target)}
        aria-label={`Настроить плагин «${label}»`}>
        Настроить
      </button>
    </div>
  </section>
}
