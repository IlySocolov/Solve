import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDeliveryPaymentRetry, recordPayment, recordRefund, saveOrderFields, voidPayment } from './orders.mjs';
import { finalReceiptItems } from './receipt-order-items.mjs';
import { syncOrderMotivation } from './service-motivation-accruals.mjs';

const paymentTime = '2026-03-16T08:00:00.000Z';
const voidTime = '2026-03-16T08:03:00.000Z';
const actor = { id: 'manager', name: 'Управляющий' };
const input = { amount: 40, method: 'cash', requestId: 'original-transaction' };
const serviceOrder = (changes = {}) => ({
  id: 'order-1', number: 10, enterprise: 'service', status: 'in_progress',
  plate: 'А123ВС777', employeeId: 'technician', total: 100, paid: 0, payments: [], refunds: [],
  items: [{ id: 'repair', name: 'Ремонт', price: 100, quantity: 1, kind: 'service', approval: 'approved' }],
  ...changes,
});

test('service and detailing round each fractional line, percentage discount and receipt in integer kopecks', () => {
  const catalog = { bays: [], employees: [], services: [] };
  for (const detailing of [false, true]) {
    const create = (items, details = {}) => saveOrderFields(null, { plate: 'А123ВС777', items, ...details },
      'service', catalog, paymentTime, { detailing });
    const approved = { id: 'one', name: 'Работа', price: 1.15, quantity: 1.10 };
    assert.equal(create([approved]).total, 1.27);
    const order = create([approved, { ...approved, id: 'two' },
      { ...approved, id: 'declined', price: 9, approval: 'declined' }], { discountMode: 'percent', discountValue: 25 });
    assert.deepEqual([order.discount, order.total], [0.64, 1.90]);
    assert.deepEqual(finalReceiptItems(order).map(({ grossKopecks, amountKopecks }) => [grossKopecks, amountKopecks]),
      [[127, 95], [127, 95]]);
    assert.equal(create([{ ...approved, price: 0.01, quantity: 0.50 }]).total, 0.01);
    assert.equal(create([{ ...approved, price: 0.01, quantity: 0.49 }]).total, 0);
    assert.equal(create([{ ...approved, price: 10_000, quantity: 10_000 }]).total, 100_000_000);
    assert.throws(() => create([{ ...approved, price: 10_000.01, quantity: 10_000 }]), { status: 400 });

    const legacy = { ...create([approved]), total: 1.26 };
    const noteUpdated = saveOrderFields(legacy, { notes: 'Изменили заметку', items: legacy.items },
      'service', catalog, voidTime, { detailing });
    assert.equal(noteUpdated.total, 1.26);
    const edited = saveOrderFields(noteUpdated, { items: [{ ...approved, quantity: 1.50 }] },
      'service', catalog, voidTime, { detailing });
    assert.equal(edited.total, 1.73);
  }
});

test('void removes a receipt from paid totals, retains its original data and rejects recreation with the same request ID', () => {
  const first = recordPayment(serviceOrder(), input, paymentTime, { actor });
  const second = recordPayment(first, { amount: 25.99, method: 'card', requestId: 'another-payment' }, paymentTime);
  const [receipt, other] = second.payments;

  const voided = voidPayment(second, receipt.id, voidTime, actor);
  assert.equal(voided.paid, 25.99);
  assert.equal(voided.updatedAt, voidTime);
  assert.deepEqual(voided.payments, [other]);
  assert.deepEqual(voided.refunds, []);
  assert.deepEqual(voided.voidedPayments, [{ ...receipt, voidedAt: voidTime, voidedBy: actor }]);
  assert.equal(voidPayment(voided, receipt.id, paymentTime, actor), voided);
  assert.equal(second.payments.length, 2);
  assert.throws(() => recordPayment(voided, input, voidTime), { status: 409, code: 'PAYMENT_VOIDED' });
  assert.throws(() => recordPayment(voided, { ...input, amount: 30 }, voidTime), { status: 409, code: 'PAYMENT_REQUEST_CONFLICT' });
  assert.equal(recordPayment(voided, { ...input, requestId: 'new-receipt' }, voidTime).paid, 65.99);
});

test('a refund cannot be made on an already voided receipt and a refunded receipt cannot be voided', () => {
  const order = recordPayment(serviceOrder(), input, paymentTime);
  const paymentId = order.payments[0].id;
  const refund = { paymentId, amount: 10, requestId: 'return', reason: 'Корректировка' };
  const refunded = recordRefund(order, refund, voidTime, actor);
  assert.throws(() => voidPayment(refunded, paymentId, voidTime, actor), { status: 409, code: 'PAYMENT_HAS_REFUNDS' });
  assert.throws(() => voidPayment(order, 'missing-id', voidTime, actor), { status: 404 });
  const voided = voidPayment(order, paymentId, voidTime, actor);
  assert.throws(() => recordRefund(voided, refund, voidTime, actor), { status: 404 });
  assert.throws(() => voidPayment({ ...order, enterprise: 'wash' }, paymentId, voidTime, actor), { status: 404 });
});

test('void of payment at delivery rejects the original delivery retry and reverses the paid motivation accrual', () => {
  const employee = { id: 'technician', motivationId: 'scheme' };
  const ready = serviceOrder({ status: 'ready' });
  const delivery = { status: 'delivered', payment: { ...input, amount: 100 } };
  const delivered = saveOrderFields(ready, delivery, 'service', { employees: [employee], bays: [] }, paymentTime);
  const employees = new Map([[employee.id, employee]]);
  const schemes = new Map([['scheme', { id: 'scheme', name: 'Оплата', rules: [
    { id: 'commission', basis: 'order', type: 'percent', trigger: 'paid', amount: 10 },
  ] }]]);
  const paidAccrual = syncOrderMotivation(delivered, ready, employees, schemes, paymentTime);
  const paid = { ...delivered, motivationSnapshots: paidAccrual.snapshots, motivationAccruals: paidAccrual.entries };
  assert.equal(isDeliveryPaymentRetry(paid, delivery), true);

  const voided = voidPayment(paid, paid.payments[0].id, voidTime, actor);
  assert.equal(voided.status, 'delivered');
  assert.equal(voided.paid, 0);
  assert.throws(() => isDeliveryPaymentRetry(voided, delivery), { status: 409, code: 'PAYMENT_VOIDED' });
  const corrected = syncOrderMotivation(voided, paid, employees, schemes, voidTime);
  assert.deepEqual(corrected.entries.map(({ trigger, amount }) => [trigger, amount]), [['paid', 10], ['paid', -10]]);
});
