import assert from 'node:assert/strict'
import { test } from 'node:test'
import { washOrderStatus, washOrderStatusKey, washOrdersInWorkByBay } from './wash-order-status.js'

test('only an open fully paid wash has the green payment status', () => {
  for (const status of ['queued', 'in_progress', 'waiting', 'ready']) {
    const order = { status, total: 1450.10, paid: 1450.10 }
    assert.equal(washOrderStatusKey(order), 'paid')
    assert.deepEqual(washOrderStatus(order), ['Оплачен', 'green'])
    assert.equal(order.status, status)
  }
  assert.deepEqual(washOrderStatus({ status: 'in_progress', total: 1450.10, paid: 1450.09 }), ['В работе', 'accent'])
  assert.deepEqual(washOrderStatus({ status: 'delivered', total: 1450.10, paid: 1450.10 }), ['Закрыт', 'neutral'])
  assert.equal(washOrderStatusKey({ status: 'ready', total: 1450, paid: 1450, deliveredAt: '2026-12-02T10:00:00Z' }), 'delivered')
  assert.equal(washOrderStatusKey({ status: 'cancelled', total: 1450, paid: 1450 }), 'cancelled')
})

test('finished washes with a balance are red and free washes are not treated as paid', () => {
  assert.deepEqual(washOrderStatus({ status: 'ready', total: 1450.10 }), ['К оплате', 'red'])
  assert.deepEqual(washOrderStatus({ status: 'ready', total: 1450.10, paid: 1450.09 }), ['К оплате', 'red'])
  assert.deepEqual(washOrderStatus({ status: 'ready', total: 0, paid: 0 }), ['Готов', 'neutral'])
  assert.equal(washOrderStatusKey({ status: 'queued', total: 0, paid: 0, scheduledAt: '2026-12-02T10:00:00Z',
    receivedAt: '2026-12-02T10:00:00Z' }), 'arrived')
})

test('only orders in progress occupy a bay, including overlapping work and prepaid orders', () => {
  const reserved = ['scheduled', 'queued', 'waiting', 'ready', 'delivered', 'cancelled']
    .map(status => ({ status, bayId: status, scheduledAt: '2026-12-05T10:00:00Z' }))
  const ongoing = { status: 'in_progress', bayId: 'wash-1' }
  const prepaid = { status: 'in_progress', bayId: 'wash-1', total: 1300, paid: 1300 }
  const withoutBay = { status: 'in_progress' }
  assert.deepEqual([...washOrdersInWorkByBay([...reserved, ongoing, prepaid, withoutBay])], [
    ['wash-1', [ongoing, prepaid]],
  ])
})
