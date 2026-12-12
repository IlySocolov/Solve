import { plateKey, shortDate, STATUS } from './data.js'
import { formatSavedPhone } from './orderPhone.js'

const resultLimit = 7
const sectionLimit = 10
const movementNames = {
  receipt: 'Приход',
  issue: 'Списание',
  transfer: 'Перемещение',
  order_issue: 'Выдача по наряду',
  order_return: 'Возврат по наряду',
  order_reserve: 'Резерв по наряду',
  order_release: 'Снятие резерва',
}
const purchaseStatuses = { ordered: 'Заказано', received: 'Получено', issued: 'Выдано в работу', cancelled: 'Отменено' }
const itemKinds = { service: 'Работа', part: 'Запчасть', consumable: 'Расходник' }

export function searchText(value) {
  return String(value ?? '').replaceAll('№', ' ').normalize('NFKC').toLowerCase()
    .replaceAll('ё', 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function key(value) {
  return plateKey(String(value ?? '').normalize('NFKC')).replaceAll('Ё', 'Е')
}

function phoneDigits(value) {
  return String(value ?? '').replace(/\D/g, '')
}

function phoneKey(value) {
  const digits = phoneDigits(value)
  return /^[78]\d{10}$/.test(digits) ? digits.slice(1) : digits
}

function numberKey(value) {
  return String(value ?? '').replace(/^0+(?=\d)/, '')
}

function orderNumber(number) {
  return number == null ? '' : `№ ${number}`
}

function dateText(date) {
  return Number.isFinite(Date.parse(date)) ? shortDate(date) : ''
}

function describe(...values) {
  return [...new Set(values.filter(Boolean))].join(' · ')
}

function folderText(folder, byId) {
  const names = []
  const visited = new Set()
  for (let current = folder; current && !visited.has(current.id); current = byId.get(current.parentId)) {
    visited.add(current.id)
    names.unshift(current.name)
  }
  return names.filter(Boolean).join(' / ')
}

function compileItem({ fields = [], codes = [], phone, number, owner, ...item }) {
  return {
    item,
    owner,
    title: searchText(item.title),
    fields: [...new Set([item.description, ...fields].map(searchText).filter(Boolean))],
    codes: [...new Set(codes.map(key).filter(Boolean))],
    phones: [...new Set([phoneKey(phone), phoneDigits(phone)].filter(Boolean))],
    number: numberKey(number),
  }
}
export { compileItem as compileCrmSearchItem }

export function buildServiceSearchIndex(state, pages, canOpenPage) {
  const inventory = state?.inventory
  const products = new Map((inventory?.products ?? []).map((record) => [record.id, record]))
  const warehouses = new Map((inventory?.warehouses ?? []).map((record) => [record.id, record.name]))
  const folders = new Map((state?.bodyParts ?? []).map((record) => [record.id, record]))
  const organizations = new Map((state?.organizations ?? []).map((record) => [record.id, record.name]))

  function records(page, kind, icon, data, toItem) {
    if (!canOpenPage(page)) return []
    return (data ?? []).filter(({ id }) => id != null && id !== '').map((record) => {
      const { query, ...item } = toItem(record)
      return {
        ...item, id: `${kind}:${record.id}`, icon,
        target: { page, kind, id: record.id, ...(query ? { query } : {}) },
      }
    })
  }

  const groups = [
    {
      id: 'sections', label: 'Разделы',
      items: pages.filter(({ id }) => canOpenPage(id)).map(({ id, label, icon, keywords, description = '' }) => ({
        id: `page:${id}`, icon, title: label, description, target: { page: id },
        fields: [].concat(keywords ?? []),
      })),
    },
    {
      id: 'orders', label: 'Заказ-наряды',
      items: records('orders', 'order', 'briefcase', state?.orders, (order) => {
        const status = STATUS[order.status]?.[0]
        const client = order.clientName || order.clientOrganization?.name
        return {
          title: describe(orderNumber(order.number) || 'Заказ-наряд', order.vehicle || order.plate),
          description: describe(client, order.plate, status),
          fields: [order.vehicle, order.plate, order.vin, order.productionYear, client, order.clientOrganization?.name,
            status, dateText(order.scheduledAt), dateText(order.createdAt)],
          codes: [order.plate, order.vin],
          phone: order.phone,
          number: order.number,
        }
      }),
    },
    {
      id: 'clients', label: 'Клиенты и автомобили',
      items: records('clients', 'client', 'users', state?.clients, (client) => ({
        title: client.name || client.vehicle || client.plate || 'Клиент',
        description: describe(client.vehicle, client.plate, formatSavedPhone(String(client.phone ?? ''))),
        fields: [client.name, client.vehicle, client.productionYear, client.plate, client.vin,
          organizations.get(client.organizationId), ...(client.previousPlates ?? [])],
        codes: [client.plate, client.vin, ...(client.previousPlates ?? [])],
        phone: client.phone,
        owner: client.ownerId,
      })),
    },
    {
      id: 'organizations', label: 'Организации',
      items: records('organizations', 'organization', 'building', state?.organizations, (organization) => {
        const roles = (organization.kinds ?? []).map((role) => role === 'supplier' ? 'Поставщик' : 'Клиент')
        return {
          title: organization.name,
          description: describe(organization.inn && `ИНН ${organization.inn}`, ...roles),
          fields: [organization.inn, organization.kpp, organization.ogrn, organization.address, ...roles],
          codes: [organization.inn, organization.kpp, organization.ogrn],
          phone: organization.phone,
        }
      }),
    },
    {
      id: 'inventory', label: 'Склад',
      items: [
        ...records('inventory', 'product', 'layers', inventory?.products, (product) => ({
          title: product.name,
          description: describe(product.sku, itemKinds[product.kind], product.unit),
          fields: [product.sku, itemKinds[product.kind]],
          codes: [product.sku],
        })),
        ...records('inventory', 'warehouse', 'building', inventory?.warehouses, (warehouse) => ({
          title: warehouse.name,
          description: 'Склад',
        })),
        ...records('inventory-movements', 'movement', 'arrowRight', inventory?.movements, (movement) => {
          const product = products.get(movement.productId)
          const type = movementNames[movement.type] || 'Движение по складу'
          const source = warehouses.get(movement.warehouseId)
          const destination = warehouses.get(movement.toWarehouseId)
          return {
            title: describe(type, product?.name),
            description: describe(source, destination, orderNumber(movement.orderNumber), movement.supplier, dateText(movement.createdAt)),
            fields: [product?.name, product?.sku, source, destination, movement.supplier, dateText(movement.createdAt)],
            codes: [product?.sku],
            number: movement.orderNumber,
          }
        }),
        ...records('inventory-procurements', 'procurement', 'file', inventory?.procurements, (purchase) => {
          const status = purchaseStatuses[purchase.status]
          return {
            title: purchase.name,
            description: describe(status, purchase.supplier, orderNumber(purchase.orderNumber), dateText(purchase.createdAt)),
            fields: [status, purchase.supplier, dateText(purchase.createdAt), purchase.expectedDate],
            number: purchase.orderNumber,
          }
        }),
      ],
    },
    {
      id: 'catalog', label: 'Каталог',
      items: [
        ...records('catalog', 'service', 'briefcase', state?.services, (record) => {
          const path = folderText(folders.get(record.bodyPartId), folders)
          const kind = itemKinds[record.kind] || 'Работа'
          return {
            title: record.name,
            description: describe(kind, path),
            fields: [kind, path, record.supplier],
          }
        }),
        ...records('catalog', 'folder', 'folder', state?.bodyParts, (folder) => {
          const parent = folderText(folders.get(folder.parentId), folders)
          return {
            title: folder.name,
            description: describe('Папка каталога', parent),
            fields: [folderText(folder, folders)],
          }
        }),
      ],
    },
    {
      id: 'staff', label: 'Сотрудники и посты',
      items: [
        ...records('settings-employees', 'employee', 'user', state?.employees?.filter(({ workforceAccount }) => !workforceAccount), (employee) => ({
          title: employee.name,
          description: employee.position || 'Сотрудник',
          fields: [employee.position],
          phone: employee.phone,
          query: employee.name,
        })),
        ...records('settings-bays', 'bay', 'building', state?.bays, (bay) => ({
          title: bay.name,
          description: 'Пост автосервиса',
          query: bay.name,
        })),
      ],
    },
    {
      id: 'finance', label: 'Финансы',
      items: records('finance', 'expense', 'chart', state?.expenses, (expense) => ({
        title: expense.name,
        description: describe('Расход', dateText(expense.createdAt)),
        fields: [dateText(expense.createdAt)],
        query: expense.name,
      })),
    },
  ]
  return groups.map(({ items, ...group }) => ({ ...group, items: items.map(compileItem) }))
}

function parseQuery(value) {
  const raw = String(value ?? '').normalize('NFKC').trim()
  const text = searchText(value)
  const number = String(value ?? '').match(/^\s*(?:(?:заказ(?:\s*-?\s*наряд)?|наряд|зн|zn)[\s-]*)?(?:№|#)?\s*(\d+)\s*$/iu)?.[1]
  const identifier = raw.replace(/^(?:vin|вин|госномер|инн|кпп|огрн|артикул)(?:\s*[:#-]\s*|\s+)(?=\S)/iu, '')
  const telephone = raw.replace(/^(?:телефон|тел\.?)\s*[:.-]?\s*(?=\+?\d)/iu, '')
  const digits = /^[+\d()\s.-]+$/.test(telephone) ? phoneDigits(telephone) : ''
  const phone = digits.length >= 4 && /^[78]/.test(digits) ? digits.slice(1) : digits
  return {
    text, words: text.split(' ').map((word) => ({ text: word, code: /\d/.test(word) ? key(word) : '' })),
    code: key(identifier), phone, digits, number: numberKey(number),
  }
}

function textScore(entry, query) {
  const { title, fields } = entry
  const { text, words } = query
  if (title === text) return 140
  if (fields.includes(text)) return 128
  if (title.startsWith(text)) return 108
  if (fields.some((field) => field.startsWith(text))) return 99
  if (title.includes(text)) return 88
  if (fields.some((field) => field.includes(text))) return 79
  if (words.length > 1 && words.every((word) => title.includes(word.text) ||
    fields.some((field) => field.includes(word.text)) || (word.code.length >= 3 && entry.codes.some((code) => code.includes(word.code))))) {
    return 71
  }
  return 0
}

function recordScore(entry, query, group) {
  let score = textScore(entry, query)
  if (query.number && entry.number === query.number) score = Math.max(score, group === 'orders' ? 190 : 151)
  if (query.number.length >= 2 && entry.number.startsWith(query.number)) score = Math.max(score, 111)
  if (query.code && entry.codes.includes(query.code)) score = Math.max(score, 174)
  if (query.code.length >= 3 && entry.codes.some((code) => code.includes(query.code))) score = Math.max(score, 113)
  if (query.digits.length >= 3) {
    const exact = entry.phones.some((phone) => phone === query.digits || phone === query.phone)
    const partial = entry.phones.some((phone) => phone.includes(query.digits) ||
      (query.phone.length >= 3 && phone.includes(query.phone)))
    if (exact) score = Math.max(score, group === 'clients' ? 180 : 176)
    else if (partial) score = Math.max(score, 115)
  }
  return score
}

export function searchServiceIndex(index, query) {
  const parsed = parseQuery(query)
  if (!parsed.text) {
    return index.filter(({ id, items }) => id === 'sections' && items.length)
      .map(({ id, label, items }) => ({ id, label, items: items.slice(0, sectionLimit).map(({ item }) => item) }))
  }

  const matches = []
  for (const { id, label, items } of index) {
    const ranked = items.map((entry) => ({ entry, score: recordScore(entry, parsed, id) }))
      .filter(({ score }) => score > 0).sort((first, second) => second.score - first.score)
    if (!ranked.length) continue
    const owners = new Set()
    const results = []
    for (const { entry } of ranked) {
      if (entry.owner && owners.has(entry.owner)) continue
      if (entry.owner) owners.add(entry.owner)
      results.push(entry.item)
      if (results.length === resultLimit) break
    }
    matches.push({ id, label, items: results, score: ranked[0].score })
  }
  return matches.sort((first, second) => second.score - first.score).map(({ id, label, items }) => ({ id, label, items }))
}
