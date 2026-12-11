import { requestCrm } from '../crm/data.js'
import { teamInvitationRoles } from '../../shared/team-invitation.mjs'

export function platformRequest(path, method = 'GET', body, signal) {
  return requestCrm(`/api/platform/${path}`, { method, body, signal })
}

const numberFormat = new Intl.NumberFormat('ru-RU')
const currencyFormat = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 2 })
const wholeCurrencyFormat = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 })
const dateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeZone: 'Europe/Moscow' })
const timeFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Moscow' })
const inputDateFormat = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Europe/Moscow' })

export function dateLabel(value, withTime = false) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.valueOf()) ? '—' : (withTime ? timeFormat : dateFormat).format(date)
}

export function countLabel(value) {
  return numberFormat.format(Number(value) || 0)
}

export function moneyLabel(value) {
  const kopecks = Number(value) || 0
  return (kopecks % 100 ? currencyFormat : wholeCurrencyFormat).format(kopecks / 100)
}

export function todayValue() {
  return inputDateFormat.format(new Date())
}

export function formValues(event) {
  return Object.fromEntries(new FormData(event.currentTarget))
}

export function initials(value) {
  return Array.from(String(value || '').trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0] || '').join('')).slice(0, 2).join('') || '—'
}

export const platformRoles = { owner: 'Владелец платформы', finance: 'Финансы', support: 'Поддержка', viewer: 'Просмотр' }
export const tenantRoles = {
  owner: 'Владелец компании', ...teamInvitationRoles, staff: 'Сотрудник', accountant: 'Бухгалтер',
  photo_staff: 'Фото по нарядам',
}
export const serviceTeamRoles = ['receptionist', 'photo_staff']

export const companyStates = { active: 'Активна', suspended: 'Приостановлена', archived: 'В архиве' }
export const branchEnterpriseLabels = { service: 'Автосервис', wash: 'Автомойка', detailing: 'Детейлинг' }
export const subscriptionStates = {
  active: 'Активна', trial: 'Пробный период', trialing: 'Пробный период', unpaid: 'Ожидает оплаты',
  past_due: 'Просрочена', grace: 'Льготный период', read_only: 'Только чтение', expired: 'Истекла', canceled: 'Отменена',
  cancelled: 'Отменена', suspended: 'Приостановлена', pending: 'Ожидает оплаты', scheduled_cancel: 'Отмена запланирована',
}
export const subscriptionLabels = { ...subscriptionStates, restricted: 'Только чтение', ended: 'Завершена', unconfigured: 'Без тарифа' }
export const invoiceStates = {
  draft: 'Черновик', open: 'Выставлен', pending: 'Ожидает оплаты', issued: 'Выставлен', paid: 'Оплачен', partial: 'Частично оплачен',
  partially_paid: 'Частично оплачен', overdue: 'Просрочен', void: 'Аннулирован', cancelled: 'Аннулирован', refunded: 'Возвращён',
}
export const paymentStates = { allocated: 'Сверен', unmatched: 'Без счёта', unallocated: 'Без счёта', partial: 'Частично сверен', partially_allocated: 'Частично сверен', refunded: 'Возвращён', confirmed: 'Подтверждён', matched: 'Сверен', paid: 'Подтверждён', received: 'Получен' }
export const deliveryStates = { queued: 'В очереди', pending: 'В очереди', sent: 'Отправлено', delivered: 'Доставлено', failed: 'Ошибка', retry: 'Повтор', retrying: 'Повтор', processing: 'Отправляется', skipped: 'Пропущено', captured: 'В журнале', suppressed: 'Без отправки' }
export const invitationStates = { pending: 'Ожидает принятия', accepted: 'Принято', revoked: 'Отозвано', expired: 'Истекло' }
export const publicationStates = { active: 'Доступен', inactive: 'Скрыт' }
export const memberStates = { active: 'Активен', revoked: 'Отозван' }

export const statusTones = {
  active: 'green', paid: 'green', confirmed: 'green', allocated: 'green', matched: 'green', accepted: 'green',
  delivered: 'green', sent: 'green', trialing: 'blue', trial: 'blue', received: 'blue', issued: 'blue', open: 'blue',
  pending: 'amber', past_due: 'amber', grace: 'amber', overdue: 'amber', unpaid: 'amber', partial: 'amber',
  partially_paid: 'amber', unallocated: 'amber', unmatched: 'amber', partially_allocated: 'amber', retry: 'amber',
  retrying: 'amber', failed: 'red', suspended: 'red', revoked: 'red', read_only: 'amber',
}

export function optionsFrom(labels) {
  return Object.entries(labels).map(([value, label]) => ({ value, label }))
}

export function matchesFilter(row, query, keys) {
  const normalized = query.trim().toLowerCase()
  return !normalized || keys.some((key) => String(row[key] ?? '').toLowerCase().includes(normalized))
}
