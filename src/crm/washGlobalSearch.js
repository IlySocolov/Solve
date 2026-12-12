import { moscowDate, plateKey, shortDate, WASH_RETAIL_SALE_TITLE } from './data.js'
import { compileCrmSearchItem } from './serviceSearch.js'
import { washOrderStatus } from './wash-order-status.js'

const tabs = [
  ['shift', 'Смена', 'dashboard', ['главная', 'очередь', 'загрузка боксов']],
  ['booking', 'Записи', 'calendar', ['запись', 'календарь', 'график', 'свободное окно']],
  ['orders', 'Заказы', 'briefcase', ['заказ', 'журнал', 'история заказов']],
  ['clients', 'Клиенты', 'users', ['клиент', 'автомобили', 'история автомобиля']],
  ['inventory', 'Склад', 'layers', ['товары', 'остатки', 'оприходование', 'поступление', 'списание']],
  ['finance', 'Финансы', 'chart', ['оплата', 'платежи', 'расходы', 'выручка', 'отчёт']],
  ['settings', 'Настройки', 'layers', ['справочники', 'оформление']],
]
const settingsKeywords = {
  'settings-organization': ['предприятие', 'филиал', 'инн', 'расписание', 'режим работы'],
  'settings-price': ['прайс', 'класс автомобиля', 'подкласс', 'цены'],
  'settings-services': ['услуги мойки', 'каталог', 'папки'],
  'settings-posts': ['боксы', 'посты'],
  'settings-staff': ['исполнитель', 'мойщик', 'сотрудник'],
}

export function washSearchPages(settings = {}) {
  return [
    ...tabs.map(([id, label, icon, keywords]) => ({ id, label, icon, keywords })),
    ...Object.entries(settings).map(([id, { title, icon }]) => ({
      id, label: title, icon, keywords: settingsKeywords[id], description: 'Настройки автомойки',
    })),
  ]
}

const description = (...items) => [...new Set(items.filter(Boolean))].join(' · ')
const dateText = (date) => Number.isFinite(Date.parse(date)) ? shortDate(date) : ''
const hasScheduledVisit = (order) => order.washRetailSale !== true &&
  Boolean(order.scheduledAt && ['scheduled', 'queued'].includes(order.status))

export function buildWashSearchIndex(state, pages, canOpenPage) {
  const orders = state?.orders ?? []
  const bays = new Map((state?.bays ?? []).map(({ id, name }) => [id, name]))
  const employees = new Map((state?.employees ?? []).map(({ id, name }) => [id, name]))
  const setup = state?.washSetup
  const folders = new Map((setup?.folders ?? []).map(({ id, ...folder }) => [id, folder]))
  const classes = new Map((setup?.classes ?? []).map(({ id, name }) => [id, name]))

  function records(page, kind, icon, source, describe) {
    if (!canOpenPage(page)) return []
    const seen = new Set()
    return (source ?? []).flatMap((record) => {
      if (!record.id || seen.has(record.id)) return []
      seen.add(record.id)
      const { target, ...item } = describe(record)
      return [{ ...item, id: `${kind}:${record.id}`, icon, target: { page, kind, id: record.id, ...target } }]
    })
  }

  function orderRecord(order) {
    const [status] = washOrderStatus(order)
    if (order.washRetailSale === true) {
      return {
        title: description(WASH_RETAIL_SALE_TITLE, order.number == null ? '' : `№ ${order.number}`),
        description: description(dateText(order.createdAt), status),
        fields: (order.items ?? []).map(({ name }) => name),
        number: order.number,
      }
    }
    const date = dateText(order.scheduledAt || order.createdAt)
    const fields = [order.clientName, order.vehicle, order.plate, date, status, order.phone, bays.get(order.bayId), employees.get(order.employeeId)]
    return {
      title: description(order.number == null ? 'Заказ' : `№ ${order.number}`, order.vehicle || order.plate),
      description: description(order.clientName, order.plate, date, status),
      number: order.number, codes: [order.plate], fields, phone: order.phone,
      target: hasScheduledVisit(order) ? { date: moscowDate(order.scheduledAt) } : undefined,
    }
  }

  const folderPath = (id) => {
    const folder = folders.get(id)
    return [folders.get(folder?.parentId)?.name, folder?.name].filter(Boolean).join(' / ')
  }
  const groups = [
    { id: 'sections', label: 'Разделы', items: pages.filter(({ id }) => canOpenPage(id)).map(({ id, label, icon, keywords, description: detail }) => ({
      id: `page:${id}`, icon, title: label, description: detail, fields: keywords ?? [], target: { page: id },
    })) },
    { id: 'orders', label: 'Заказы', items: records('orders', 'order', 'briefcase',
      orders.filter((order) => !hasScheduledVisit(order) || !canOpenPage('booking')), orderRecord) },
    { id: 'booking', label: 'Записи', items: records('booking', 'order', 'calendar', orders.filter(hasScheduledVisit), orderRecord) },
    { id: 'clients', label: 'Клиенты и автомобили', items: records('clients', 'client', 'users', state?.clients, (client) => ({
      title: client.name || client.vehicle || client.plate || 'Клиент',
      description: description(client.vehicle, client.plate, client.phone),
      fields: [client.name, client.vehicle, client.plate],
      codes: [client.plate], phone: client.phone, owner: plateKey(client.plate || ''),
    })) },
    { id: 'finance', label: 'Расходы', items: records('finance', 'expense', 'chart', state?.expenses, (expense) => ({
      title: expense.name, description: description('Расход', expense.category, dateText(expense.createdAt)),
    })) },
    { id: 'inventory', label: 'Склад', items: [
      ...records('inventory', 'product', 'layers', state?.inventory?.products, (product) => ({
        title: product.name, description: description('Товар', product.sku), codes: [product.sku],
      })),
      ...records('inventory', 'warehouse', 'layers', state?.inventory?.warehouses, (warehouse) => ({
        title: warehouse.name, description: 'Складские остатки',
      })),
    ] },
    { id: 'catalog', label: 'Услуги и классы', items: [
      ...records('settings-services', 'wash-service', 'briefcase', setup?.services, (service) => ({
        title: service.name, description: folderPath(service.folderId),
      })),
      ...records('settings-services', 'wash-folder', 'folder', setup?.folders, (folder) => ({
        title: folder.name, description: description('Папка услуг', folders.get(folder.parentId)?.name),
      })),
      ...records('settings-price', 'wash-class', 'layers', setup?.classes, (category) => ({
        title: category.name, description: 'Класс автомобиля',
      })),
      ...records('settings-price', 'wash-subclass', 'layers', setup?.subclasses, (category) => ({
        title: category.name, description: description('Подкласс автомобиля', classes.get(category.classId)),
        target: { classId: category.classId },
      })),
    ] },
    { id: 'staff', label: 'Сотрудники и боксы', items: [
      ...records('settings-staff', 'wash-staff', 'user', state?.employees?.filter(({ workforceAccount }) => !workforceAccount), (employee) => ({
        title: employee.name, description: description(employee.position || 'Сотрудник', employee.phone), phone: employee.phone,
      })),
      ...records('settings-posts', 'wash-bay', 'building', state?.bays, (bay) => ({ title: bay.name, description: 'Бокс автомойки' })),
    ] },
  ]
  return groups.map((group) => ({ ...group, items: group.items.map(compileCrmSearchItem) }))
}
