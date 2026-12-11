import assert from 'node:assert/strict'
import { test } from 'node:test'
import { washRecordMatcher } from './data.js'
import { searchServiceIndex } from './serviceSearch.js'
import { buildWashSearchIndex, washSearchPages } from './washGlobalSearch.js'

const state = {
  clients: [
    { id: 'one', name: 'Алёна Лебедева', vehicle: 'Toyota Camry', plate: 'А123ВС 77', phone: '+7 (999) 555-12-34' },
    { id: 'duplicate', name: 'Алёна Лебедева', vehicle: 'Toyota Camry', plate: 'A123BC77' },
    { id: 'another-car', name: 'Алёна Лебедева', vehicle: 'Kia Rio', plate: 'В234КМ 77', phone: '+7 (999) 555-12-34' },
  ],
  orders: [
    { id: 'closed', number: 12, status: 'delivered', vehicle: 'Toyota Camry', plate: 'А123ВС 77', clientName: 'Алёна Лебедева' },
    { id: 'booking', number: 50, status: 'scheduled', scheduledAt: '2027-01-03T22:45:00Z', plate: 'А123ВС 77' },
    { id: 'arrived', number: 51, status: 'queued', scheduledAt: '2027-01-06T09:00:00Z', receivedAt: '2027-01-06T08:55:00Z', plate: 'В234КМ 77' },
  ],
  bays: [{ id: 'a', name: 'Бокс Север' }],
  employees: [{ id: 'employee', name: 'Ирина Дёмина', position: 'Мойщик' }],
  expenses: [{ id: 'expense', name: 'Средство для стёкол', createdAt: '2027-01-01T10:00:00Z' }],
  inventory: {
    products: [{ id: 'product', name: 'Микрофибра', sku: 'MYKA-42' }],
    warehouses: [{ id: 'main', name: 'Основной склад' }],
  },
  washSetup: {
    folders: [{ id: 'd', name: 'Кузов' }, { id: 'c', name: 'Химия', parentId: 'd' }],
    services: [{ id: 'service', name: 'Мойка кузова', folderId: 'c' }],
    classes: [{ id: 'class', name: 'Седан' }],
    subclasses: [{ id: 'subclass', name: 'Бизнес-плюс', classId: 'class' }],
  },
}
const pages = washSearchPages({ 'settings-services': { title: 'Услуги', icon: 'folder' } })
const targets = (index, query) => searchServiceIndex(index, query).flatMap(({ items }) => items.map(({ target }) => target))

test('wash search finds each matching vehicle, all order statuses and the appointment date in Moscow', () => {
  const index = buildWashSearchIndex(state, pages, () => true)
  assert.deepEqual(targets(index, 'A123BC 77').filter(({ kind }) => kind === 'client').map(({ id }) => id), ['one'])
  assert.deepEqual(targets(index, '8 999 555 12 34').filter(({ kind }) => kind === 'client').map(({ id }) => id), ['one', 'another-car'])
  assert.ok(targets(index, 'Алена Camry').some(({ id }) => id === 'one'))
  assert.deepEqual(targets(index, 'заказ № 12')[0], { page: 'orders', kind: 'order', id: 'closed' })
  assert.deepEqual(targets(index, '№ 50')[0], { page: 'booking', kind: 'order', id: 'booking', date: '2027-01-04' })
  assert.deepEqual(targets(index, '51')[0], { page: 'booking', kind: 'order', id: 'arrived', date: '2027-01-06' })
})

test('wash search discovers sections and opens only records from permitted tabs', () => {
  const index = buildWashSearchIndex(state, pages, () => true)
  assert.equal(targets(index, '').length, 8)
  assert.equal(targets(index, 'график')[0].page, 'booking')
  assert.equal(targets(index, 'мойка кузова')[0].id, 'service')
  assert.equal(targets(index, 'Химия').find(({ kind }) => kind === 'wash-folder').id, 'c')
  assert.equal(targets(index, 'Бизнес плюс')[0].classId, 'class')
  assert.equal(targets(index, 'Ирина Демина')[0].id, 'employee')
  assert.equal(targets(index, 'бокс север')[0].id, 'a')
  assert.equal(targets(index, 'стекол')[0].id, 'expense')
  assert.deepEqual(targets(index, 'MYKA-42')[0], { page: 'inventory', kind: 'product', id: 'product' })
  assert.deepEqual(targets(index, 'основной склад')[0], { page: 'inventory', kind: 'warehouse', id: 'main' })

  const restricted = buildWashSearchIndex(state, pages, (page) => ['shift', 'orders', 'clients'].includes(page))
  assert.deepEqual(targets(restricted, 'Мойка кузова'), [])
  assert.deepEqual(targets(restricted, 'стекол'), [])
  assert.deepEqual(targets(restricted, 'микрофибра'), [])
  assert.ok(targets(restricted, '50').every(({ page }) => page === 'orders'))
})

test('wash searches find a stock sale by its label, number or goods and never open the calendar for it', () => {
  const sale = {
    id: 'retail', number: 86, status: 'queued', washRetailSale: true, scheduledAt: '2027-01-03T22:45:00Z',
    createdAt: '2027-01-03T08:30:00Z', plate: null, items: [{ name: 'Губка крупнопористая' }],
  }
  const index = buildWashSearchIndex({ ...state, orders: [...state.orders, sale] }, pages, () => true)
  for (const query of ['Продажа', 'Губка крупнопористая', '86']) {
    assert.deepEqual(targets(index, query), [{ page: 'orders', kind: 'order', id: 'retail' }])
    assert.equal(washRecordMatcher(query)(sale), true)
  }
  assert.equal(washRecordMatcher('Toyota')(sale), false)
})
