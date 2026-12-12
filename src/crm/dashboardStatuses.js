import { dashboardStatuses as keys } from '../../shared/dashboard.mjs'

const labels = { new: 'Новый', in_progress: 'В работе', postponed: 'Отложено', realized: 'Реализовано', closed: 'Закрыт' }
export const dashboardStatuses = keys.map((key) => [key, labels[key]])
