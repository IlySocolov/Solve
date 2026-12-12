export const BRANCH_PLUGINS = Object.freeze([
  Object.freeze({ key: 'camera_monitoring', label: 'Камеры' }),
  Object.freeze({ key: 'fiscal_receipts', label: 'Касса и чеки' }),
  Object.freeze({ key: 'sbp', label: 'СБП' }),
  Object.freeze({ key: 'telephony', label: 'Телефония' }),
  Object.freeze({ key: 'messenger', label: 'Мессенджеры' }),
  Object.freeze({ key: 'website_leads', label: 'Заявки с сайта' }),
  Object.freeze({ key: 'dashboard', label: 'Dashboard Marketing' }),
]);

const keys = new Set(BRANCH_PLUGINS.map(({ key }) => key));
const notificationKeys = new Set(['telephony', 'messenger', 'website_leads']);

export const isBranchPluginKey = (key) => keys.has(key);
export const supportsBranchPluginNotifications = (key) => notificationKeys.has(key);
