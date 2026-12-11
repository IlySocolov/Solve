import { washPhoneMatcher } from './orderPhone.js'
import { serviceInvoiceMethod } from '../../shared/service-payments.mjs'

const rubles = new Intl.NumberFormat('ru-RU', {
  style: 'currency', currency: 'RUB', maximumFractionDigits: 2, minimumFractionDigits: 0,
})
const timestamp = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
})
const dateKey = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit',
})

export function moscowDate(value = new Date()) {
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? dateKey.format(date) : ''
}

const cyrillic = { А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', У: 'Y', Х: 'X' }

export const STATUS = {
  scheduled: ['Записан', 'blue'],
  queued: ['В очереди', 'amber'],
  in_progress: ['В работе', 'accent'],
  waiting: ['Ожидание', 'amber'],
  ready: ['Готов', 'green'],
  delivered: ['Выдан', 'neutral'],
  cancelled: ['Отменён', 'red'],
}

export const METHOD = { cash: 'Наличные', card: 'Карта', transfer: 'Перевод', sbp: 'СБП' }
export const SERVICE_METHOD = { ...METHOD, [serviceInvoiceMethod]: 'По счёту' }
export const SERVICE_PROCUREMENT_STATUS = { ordered: 'Заказано', received: 'Получено', issued: 'Выдано в работу', cancelled: 'Отменено' }
export const WASH_RETAIL_SALE_TITLE = 'Продажа со склада'

export function money(amount) {
  return rubles.format(amount || 0)
}

export function hasOutstandingBalance(order) {
  return order?.status === 'delivered' && Math.round((Number(order.total) - Number(order.paid ?? 0)) * 100) > 0
}

export function shortDate(value) {
  return value ? timestamp.format(new Date(value)) : '—'
}

export function plateKey(value = '') {
  return value.toUpperCase().replace(/[АВЕКМНОРСТУХ]/g, (letter) => cyrillic[letter]).replace(/[^\p{L}\p{N}]/gu, '')
}

export function matchesRecord(record, query) {
  const search = query.trim().toLocaleLowerCase('ru-RU')
  if (!search) return true
  if ([record.number, record.vehicle, record.clientName, record.name, record.phone, record.vin]
    .some((item) => String(item ?? '').toLocaleLowerCase('ru-RU').includes(search))) return true

  const plate = plateKey(search)
  if (plate && [record.plate, ...(record.previousPlates || [])].some((value) => plateKey(value).includes(plate))) return true

  const phone = search.replace(/\D/g, '')
  return phone.length >= 3 && /^[\d\s()+.-]+$/.test(search) && (record.phone || '').replace(/\D/g, '').includes(phone)
}

export function washRecordMatcher(query) {
  const search = query.trim().toLowerCase()
  if (!search) return () => true
  const plate = plateKey(search)
  const matchesPhone = washPhoneMatcher(search)
  return record => {
    const fields = [record.number, record.vehicle, record.clientName, record.name, record.phone, record.vin]
    if (record.washRetailSale === true) {
      fields.push(WASH_RETAIL_SALE_TITLE, ...(record.items ?? []).map(({ name }) => name))
    }
    return fields.some(field => field != null && String(field).toLowerCase().includes(search)) ||
      Boolean(plate && [record.plate, ...(record.previousPlates || [])].some(value => plateKey(value ?? '').includes(plate))) ||
      matchesPhone(record.phone)
  }
}

export function crmBranchPath() {
  return /^\/t\/[a-z\d-]+\/b\/[a-f\d-]+\/?$/.test(window.location.pathname)
    ? window.location.pathname.replace(/\/$/, '')
    : ''
}

export function crmApiPath(path) {
  return `/api${crmBranchPath()}${path}`
}

export function api(path, options) {
  return requestCrm(crmApiPath(path), options)
}

let pendingCrmWrites = 0
const writeListeners = new Set()

export function hasPendingCrmWrites() {
  return pendingCrmWrites > 0
}

export function subscribeToCrmWrites(listener) {
  writeListeners.add(listener)
  return () => writeListeners.delete(listener)
}

function changePendingCrmWrites(delta) {
  const before = hasPendingCrmWrites()
  pendingCrmWrites += delta
  if (before !== hasPendingCrmWrites()) writeListeners.forEach(listener => listener())
}

function retryAfterSeconds(response, payload) {
  const header = response.headers?.get('Retry-After')
  const seconds = /^\d+$/.test(header ?? '') ? Number(header) : payload?.retryAfter
  if (Number.isSafeInteger(seconds) && seconds >= 0) return seconds
}

export async function requestCrm(url, { body, signal, ...options } = {}) {
  const write = !['GET', 'HEAD', 'OPTIONS'].includes((options.method ?? 'GET').toUpperCase())
  const fileUpload = typeof body?.base64 === 'string' || typeof body?.attachment?.base64 === 'string'
  const timeoutMs = !write ? 25_000 : fileUpload ? 180_000 : 60_000
  const controller = new AbortController()
  const cancel = () => controller.abort(signal.reason?.name === 'AbortError' ? signal.reason : undefined)
  if (signal?.aborted) cancel()
  else signal?.addEventListener('abort', cancel, { once: true })

  const deadline = new DOMException('Срок ожидания ответа сервиса истёк.', 'TimeoutError')
  const timer = setTimeout(() => controller.abort(deadline), timeoutMs)
  const unconfirmed = 'Операция могла выполниться. Проверьте данные перед повтором.'
  let response
  let payload
  if (write) changePendingCrmWrites(1)
  try {
    controller.signal.throwIfAborted()
    response = await fetch(url, {
      ...options,
      signal: controller.signal,
      ...(body === undefined ? {} : {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    })
    payload = await response.json().catch((error) => {
      if (error?.name !== 'SyntaxError') throw error
      return null
    })
    controller.signal.throwIfAborted()
  } catch (error) {
    const timedOut = controller.signal.reason === deadline
    if (controller.signal.aborted && !timedOut) throw controller.signal.reason
    if (!timedOut && error?.name === 'AbortError') throw error
    const message = timedOut ? deadline.message : 'Не удалось связаться с сервером SOLVE. Проверьте подключение.'
    const requestError = new Error(write ? `${message} ${unconfirmed}` : message, { cause: error })
    if (response) requestError.status = response.status
    throw requestError
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
    if (write) changePendingCrmWrites(-1)
  }
  if (!response.ok || !payload) {
    const missingData = 'Сервер SOLVE не вернул данные.'
    let fallback = write && (response.ok || response.status >= 500) ? `${missingData} ${unconfirmed}` : missingData
    const retryAfter = response.status === 429 ? retryAfterSeconds(response, payload) : undefined
    if (response.status === 429) {
      fallback = retryAfter === undefined ? 'Слишком много запросов. Попробуйте позже.'
        : `Слишком много запросов. Повторите попытку через ${retryAfter} сек.`
    }
    const message = payload?.message || payload?.error?.message || (typeof payload?.error === 'string' && payload.error)
    const error = new Error(message || fallback)
    error.status = response.status
    if (retryAfter !== undefined) error.retryAfter = retryAfter
    const code = payload?.code || payload?.error?.code
    if (code) error.code = code
    if (payload?.conflict) error.conflict = payload.conflict
    if (payload?.action) error.action = payload.action
    throw error
  }
  return payload
}

export function updateRecord(records, item) {
  return records.some(({ id }) => id === item.id)
    ? records.map((record) => record.id === item.id ? item : record)
    : [item, ...records]
}
