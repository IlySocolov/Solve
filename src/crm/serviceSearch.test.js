import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildServiceSearchIndex, searchServiceIndex } from './serviceSearch.js'

const state = {
  orders: [
    {
      id: 'order-1181', number: 1181, clientName: 'Иван Ёлкин', vehicle: 'Mazda 3', plate: 'В900АВ77',
      phone: '89991112233', status: 'scheduled', notes: 'Закрытая заметка про автомобиль',
    },
    {
      id: 'order-181', number: 181, clientName: 'Иван Ёлкин', vehicle: 'BMW X5', plate: 'А123ВС777',
      vin: 'WBAAA12345ZY12345', phone: '+7 (999) 111-22-33', status: 'ready', costPrice: 117001.09,
    },
  ],
  clients: [
    { id: 'second-car', ownerId: 'owner', name: 'Иван Ёлкин', vehicle: 'Mazda 3', plate: 'В900АВ77', phone: '89991112233' },
    {
      id: 'first-car', ownerId: 'owner', name: 'Иван Ёлкин', vehicle: 'BMW X5', plate: 'А123ВС777',
      vin: 'WBAAA12345ZY12345', phone: '+7 (999) 111-22-33', previousPlates: ['А654МО777'],
    },
  ],
  organizations: [{ id: 'org', name: 'Сервисный поставщик', kinds: ['supplier'], inn: '7701122334' }],
  inventory: {
    products: [{ id: 'product', name: 'Колодки', sku: 'XR-012', unit: 'шт.' }],
    warehouses: [{ id: 'warehouse', name: 'Основной склад' }],
    movements: [{ id: 'movement', type: 'order_reserve', warehouseId: 'warehouse', productId: 'product', orderNumber: 181 }],
    procurements: [{ id: 'procurement', name: 'Заказной бампер', status: 'ordered', supplier: 'Сервисный поставщик', price: 89999 }],
  },
  bodyParts: [{ id: 'folder', name: 'Кузовной ремонт' }],
  services: [{ id: 'service', name: 'Подготовка к покраске', bodyPartId: 'folder' }],
  employees: [{ id: 'employee', name: 'Ирина Карпова', position: 'Мастер' }],
  bays: [{ id: 'bay', name: 'Подъёмник' }],
  expenses: [{ id: 'expense', name: 'Аренда', amount: 113257 }],
}

const pages = [
  { id: 'shift', label: 'Главная', icon: 'dashboard' },
  { id: 'orders', label: 'Заказы', icon: 'briefcase', keywords: ['журнал нарядов'] },
  { id: 'finance', label: 'Финансы', icon: 'chart' },
]

const allPages = () => true
const byGroup = (groups, id) => groups.find((group) => group.id === id)?.items ?? []

test('search ranks full identifiers and selects the best matching car for a shared owner', () => {
  const index = buildServiceSearchIndex(state, pages, allPages)
  const numberMatches = searchServiceIndex(index, 'ЗН-0181')
  assert.equal(numberMatches[0].items[0].target.id, 'order-181')
  assert.equal(byGroup(searchServiceIndex(index, '№ 181'), 'inventory')[0].target.id, 'movement')

  for (const query of ['а 123 BС 777', 'BMW A123BC777', 'VIN:WBAAA12345ZY12345', 'а 654 mо 777']) {
    const results = byGroup(searchServiceIndex(index, query), 'clients')
    assert.deepEqual(results.map(({ target }) => target.id), ['first-car'], query)
  }
  const nameMatches = byGroup(searchServiceIndex(index, 'Елкин  Иван'), 'clients')
  assert.equal(nameMatches.length, 1)
  for (const query of ['+7 (999) 111-22-33', '8 999 111 22 33', '9991112233']) {
    const phoneMatches = searchServiceIndex(index, query)
    assert.equal(phoneMatches[0].id, 'clients', query)
    assert.equal(phoneMatches[0].items.length, 1, query)
  }
})

test('search keeps destination ids and excludes unpermitted pages and hidden fields', () => {
  const index = buildServiceSearchIndex(state, pages, allPages)
  const result = (query, group, kind) => byGroup(searchServiceIndex(index, query), group).find(({ target }) => target.kind === kind)?.target
  assert.equal(result('ИНН:7701122334', 'organizations', 'organization').id, 'org')
  assert.equal(result('артикул XR 012', 'inventory', 'product').id, 'product')
  assert.equal(result('Основной склад', 'inventory', 'warehouse').id, 'warehouse')
  assert.equal(result('заказной бампер', 'inventory', 'procurement').page, 'inventory-procurements')
  assert.equal(result('подготовка кузовной', 'catalog', 'service').id, 'service')
  assert.equal(result('кузовной ремонт', 'catalog', 'folder').id, 'folder')
  assert.deepEqual(result('Карпова', 'staff', 'employee'), {
    page: 'settings-employees', kind: 'employee', id: 'employee', query: 'Ирина Карпова',
  })
  assert.equal(result('подъемник', 'staff', 'bay').id, 'bay')
  assert.equal(result('Аренда', 'finance', 'expense').query, 'Аренда')
  for (const hidden of ['Закрытая заметка', '117001.09', '89999', '113257']) {
    assert.deepEqual(searchServiceIndex(index, hidden), [], hidden)
  }

  const allowed = (page) => ['shift', 'orders', 'clients'].includes(page)
  const restricted = buildServiceSearchIndex(state, pages, allowed)
  assert.deepEqual(searchServiceIndex(restricted, '').flatMap(({ items }) => items.map(({ target }) => target.page)), ['shift', 'orders'])
  for (const denied of ['поставщик', 'Колодки', 'бампер', 'Карпова', 'аренда', 'кузовной ремонт', 'Финансы']) {
    assert.deepEqual(searchServiceIndex(restricted, denied), [], denied)
  }
})
