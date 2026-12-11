import assert from 'node:assert/strict'
import { test } from 'node:test'
import { washShiftCards } from './wash-shift-orders.js'

test('carries unclosed or unpaid work ahead of current work, followed by today’s bookings by time', () => {
  const yesterday = '2026-12-05T18:00:00Z'
  const orders = [
    { id: 'later', status: 'scheduled', scheduledAt: '2026-12-06T14:30:00+03:00' },
    { id: 'arrived', status: 'queued', createdAt: yesterday, receivedAt: '2026-12-05T21:05:00Z' },
    { id: 'payment', status: 'ready', createdAt: yesterday, total: 1450, paid: 500 },
    { id: 'paid-ongoing', status: 'in_progress', startedAt: yesterday, total: 1450, paid: 1450 },
    { id: 'earlier', status: 'scheduled', scheduledAt: '2026-12-06T07:00:00Z' },
    { id: 'debt', status: 'closed', createdAt: yesterday, total: 600, payments: [{ amount: 300 }] },
    { id: 'paid-closed', status: 'delivered', createdAt: yesterday, total: 600, payments: [{ amount: 600 }] },
    { id: 'free-closed', status: 'delivered', createdAt: yesterday, total: 0 },
    { id: 'cancelled', status: 'cancelled', createdAt: yesterday, total: 1450, paid: 0 },
    { id: 'old-booking', status: 'scheduled', scheduledAt: yesterday },
    { id: 'undated-booking', status: 'scheduled' },
    { id: 'tomorrow', status: 'scheduled', scheduledAt: '2026-12-06T21:05:00Z' },
    { id: 'earlier-tie', status: 'scheduled', scheduledAt: '2026-12-06T10:00:00+03:00' },
  ]

  const cards = washShiftCards(orders, '2026-12-06')
  assert.deepEqual(cards.map(({ order }) => order.id), [
    'payment', 'paid-ongoing', 'debt', 'arrived', 'earlier', 'earlier-tie', 'later',
  ])
  assert.deepEqual(cards.filter(({ carryOver }) => carryOver).map(({ order }) => order.id), ['payment', 'paid-ongoing', 'debt'])
  assert.deepEqual(cards.filter(({ closedWithBalance }) => closedWithBalance).map(({ order }) => order.id), ['debt'])
})

test('uses the new Moscow date without rescheduling an open order', () => {
  const order = { id: 'open', status: 'queued', createdAt: '2026-12-05T20:55:00Z' }
  const bookings = [
    { id: 'dec-5', status: 'scheduled', scheduledAt: '2026-12-05T20:57:00Z' },
    { id: 'dec-6', status: 'scheduled', scheduledAt: '2026-12-05T21:02:00Z' },
  ]
  const orders = [order, ...bookings]
  assert.deepEqual(washShiftCards(orders, '2026-12-05').map(card => [card.order.id, card.carryOver ?? false]), [
    ['open', false], ['dec-5', false],
  ])
  assert.deepEqual(washShiftCards(orders, '2026-12-06').map(card => [card.order.id, card.carryOver ?? false]), [
    ['open', true], ['dec-6', false],
  ])
  assert.equal(order.createdAt, '2026-12-05T20:55:00Z')
})
