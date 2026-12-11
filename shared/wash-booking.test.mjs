import assert from 'node:assert/strict';
import { test } from 'node:test';
import { minuteMs } from './service-booking.mjs';
import { findWashSlots, washBookingConflictRange, washOrderRange, washRangesOverlap, washRangeVisible } from './wash-booking.mjs';

const start = Date.parse('2030-01-02T10:00:00+03:00');
const now = start + 35 * minuteMs;
const active = { status: 'in_progress', startedAt: new Date(start).toISOString(), bayId: 'wash-bay' };

test('a shorter active wash keeps its exact plan after the end has passed', () => {
  const order = { ...active, promisedAt: new Date(start + 60 * minuteMs).toISOString(),
    items: [{ duration: 20 }, { duration: 0, quantity: 3 }] };
  const expectedEnd = start + 20 * minuteMs;
  assert.equal(washOrderRange(order).end, expectedEnd);
  assert.equal(washBookingConflictRange(order, now).end, expectedEnd);
  assert.equal(washOrderRange(active).uncertain, true);
  assert.ok(washBookingConflictRange(active, now).end > now);
});

test('an explicit zero is a visible time point that does not reserve a bay', () => {
  const order = { ...active, items: [{ duration: 0 }] };
  const point = washOrderRange(order);
  assert.equal(point.end, start);
  assert.equal(point.uncertain, false);
  assert.equal(washRangeVisible(start, start + minuteMs, point), true);
  assert.equal(washRangeVisible(start - minuteMs, start, point), false);
  assert.equal(washRangesOverlap(start - minuteMs, start + minuteMs, point), false);

  const bay = { id: order.bayId };
  const search = { bays: [bay], orders: [order], start, now: start, end: start + 15 * minuteMs };
  assert.deepEqual(findWashSlots({ ...search, duration: 10 }), [{ bay, start, end: start + 10 * minuteMs }]);
  assert.deepEqual(findWashSlots({ ...search, duration: 0 }), [{ bay, start, end: start }]);
});

test('retail sales never occupy appointment time or reserve a wash bay', () => {
  const sale = {
    status: 'in_progress', washRetailSale: true, createdAt: new Date(start).toISOString(),
    bayId: 'wash-bay', items: [{ stockProductId: 'product', duration: 45 }],
  };
  assert.equal(washOrderRange(sale), null);
  assert.equal(washBookingConflictRange(sale, start), null);
  const bay = { id: sale.bayId };
  assert.deepEqual(findWashSlots({ bays: [bay], orders: [sale], start, now: start, end: start + 15 * minuteMs, duration: 15 }),
    [{ bay, start, end: start + 15 * minuteMs }]);
});
