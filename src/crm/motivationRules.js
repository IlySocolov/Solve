import { confirmedMotivationBases } from '../../shared/staff-motivation-confirmation.mjs'
import { workDayMotivation } from './employeeStaff.js'

export const discountBasisLabels = { before: 'до вычета скидки', after: 'после вычета скидки' }
export const motivationRuleBases = {
  month: 'Оклад за месяц',
  work_day: workDayMotivation.basisLabel,
  ...Object.fromEntries(Object.entries(confirmedMotivationBases).map(([basis, { label }]) => [basis, label])),
  work: 'Свои выполненные работы',
  parts_revenue: 'Выручка за запчасти и материалы',
  parts_margin: 'Прибыль с запчастей и материалов',
  order: 'Сумма заказ-наряда',
}
export const washRuleBases = {
  ...motivationRuleBases, work: 'Свои выполненные услуги', parts_revenue: 'Выручка за товары',
  parts_margin: 'Прибыль с товаров', order: 'Сумма заказа',
}
export const orderTriggers = {
  ready: 'Готов к выдаче',
  delivered: 'Выдан / закрыт',
  paid: 'Полностью оплачен',
}

export function draftMotivationRule(rule = { type: 'fixed', basis: 'month', trigger: 'month_end' }, enterprise = 'service') {
  return {
    ...rule, key: rule.id || crypto.randomUUID(), amount: rule.amount ?? '',
    ...(rule.type === 'percent' && { discountBasis: rule.discountBasis ?? (enterprise === 'wash' ? 'before' : 'after') }),
  }
}

export function draftLegacyMotivationRule(compensation, enterprise) {
  return draftMotivationRule(compensation.type === 'percent'
    ? { type: 'percent', basis: 'order', trigger: 'delivered', amount: compensation.amount }
    : { type: 'fixed', basis: 'month', trigger: 'month_end', amount: compensation.amount }, enterprise)
}

export function serializeMotivationRules(rules) {
  return rules.map(({ id, type, basis, trigger, amount, discountBasis }) => ({
    id, type, basis, trigger, amount: Number(amount),
    ...(type === 'percent' && { discountBasis }),
  }))
}
