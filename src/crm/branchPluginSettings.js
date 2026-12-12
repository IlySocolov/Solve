import { BRANCH_PLUGINS, isBranchPluginKey } from '../../shared/branch-plugins.mjs'

const details = {
  camera_monitoring: { icon: 'video', description: 'Трансляции, архивы и события по постам.' },
  fiscal_receipts: { icon: 'file', description: 'Оплата картой через терминал и печать фискального чека.' },
  sbp: { icon: 'link', description: 'Оплата заказа по ссылке или QR-коду.' },
  telephony: { icon: 'phone', description: 'Входящие звонки и история вызовов.', settings: 'settings-telephony' },
  messenger: { icon: 'mail', description: 'Диалоги с клиентами и история сообщений.', settings: 'settings-messengers' },
  website_leads: { icon: 'globe', description: 'Приём заявок и история обращений.', settings: 'settings-website-leads' },
  dashboard: { icon: 'dashboard', description: 'Статусы обращений и общая доска по источникам.' },
}
const pagePrefix = 'settings-plugin-'

export const branchPluginDefinitions = Object.fromEntries(BRANCH_PLUGINS.map(({ key, label }) => [key, {
  title: label, ...details[key],
}]))

export function branchPluginSettingKey(page) {
  const key = page?.startsWith(pagePrefix) ? page.slice(pagePrefix.length) : null
  return isBranchPluginKey(key) ? key : null
}

export function activeBranchPluginSettings(plugins = [], canOpenSetting) {
  return plugins.flatMap(({ key, available, enabled }) => {
    if (!isBranchPluginKey(key) || !available || !enabled) return []
    const { title, icon, settings } = branchPluginDefinitions[key]
    const page = settings ?? `${pagePrefix}${key}`
    return canOpenSetting(page) ? [{ page, title, icon }] : []
  })
}
