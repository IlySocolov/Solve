import { money } from './data.js'
import { workDayMotivationLabel } from '../../shared/staff-motivation-confirmation.mjs'

export { dateKey, payoutAccruals } from '../../shared/payout-accruals.mjs'
export const dateDisplay = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeZone: 'Europe/Moscow' })

export const workDayMotivation = {
  basisLabel: workDayMotivationLabel,
  triggerLabel: 'При первом завершении работы за день',
  amountLabel: 'Ставка за день, ₽',
}

export const staffGroupSections = {
  'settings-employee-departments': { kind: 'department', property: 'departmentId', title: 'Подразделения', newName: 'Новое подразделение' },
  'settings-employee-brigades': { kind: 'brigade', property: 'brigadeId', title: 'Бригады', newName: 'Новая бригада' },
  'settings-employee-motivations': { kind: 'motivation', property: 'motivationId', title: 'Мотивации', newName: 'Новая мотивация' },
}

export const compensationLabels = { fixed: 'Полная зарплата', salary: 'Оклад', percent: 'Процент от заказа' }

const percent = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })

export function describeCompensation(compensation) {
  if (!compensation || !compensationLabels[compensation.type]) return ''
  const amount = compensation.type === 'percent' ? `${percent.format(compensation.amount)}%` : money(compensation.amount)
  return `${compensationLabels[compensation.type]} · ${amount}`
}
