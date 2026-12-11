import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createDemoPayments } from './demo-payments.mjs';
import { recordPayment, recordRefund, RequestError } from './orders.mjs';

const now = '2026-12-06T09:00:00.000Z';

function fixture(t, enterprise = 'wash') {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE orders (id TEXT PRIMARY KEY, document TEXT NOT NULL)');
  const engine = createDemoPayments(db, { secretKey: Buffer.alloc(32, 3) });
  const getOrder = (id) => {
    const row = db.prepare('SELECT document FROM orders WHERE id = ?').get(id);
    if (!row) throw new RequestError(404, 'Заказ не найден.');
    return JSON.parse(row.document);
  };
  const putOrder = (order) => {
    db.prepare(`INSERT INTO orders VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET document = excluded.document`)
      .run(order.id, JSON.stringify(order));
    return order;
  };
  const placeOrder = (id, total, status = 'ready', items = []) => putOrder({
    id, number: 501, enterprise, status, total, paid: 0, payments: [], refunds: [], updatedAt: now, items,
  });
  const context = {
    now, getOrder,
    closeOrder: (id) => putOrder({ ...getOrder(id), status: 'delivered', deliveredAt: now }),
    record: ({ orderId, id, amount, method, kind, originalPaymentId, reason, splitPart, splitFrom, expectedBalanceKopecks }) => {
      const current = getOrder(orderId);
      const native = kind === 'refund'
        ? recordRefund(current, { requestId: id, amount, paymentId: originalPaymentId, reason }, now)
        : recordPayment(current, { requestId: id, amount, method,
          ...(splitPart && { splitPart, ...(splitFrom && { splitFrom }), expectedBalanceKopecks }) }, now);
      return putOrder(native);
    },
  };
  function connect() {
    engine.saveSettings({ seller: { name: 'Тестовый продавец', inn: '7707083893' },
      providers: Object.fromEntries(['kkt', 'sbp', 'card'].map((provider) => [provider, { enabled: true }])) });
    for (const provider of ['kkt', 'sbp', 'card']) engine.check({ provider }, now);
    engine.shift({ action: 'open' }, now);
  }
  const start = (orderId, method, amount, extra = {}) => engine.create({
    orderId, method, amount, requestId: randomUUID(), ...extra,
  }, context);
  return { db, engine, placeOrder, putOrder, context, connect, start };
}

for (const enterprise of ['wash', 'service']) {
  test(`payment switches are independent and preserve in-flight ${enterprise} provider and fiscal operations`, (t) => {
    const branch = fixture(t, enterprise);
    branch.connect();
    const calls = [];
    const context = { ...branch.context, plugins: { fiscal_receipts: true, sbp: true },
      requirePlugin: (key) => calls.push(key) };
    const pay = (orderId, method, amount, extra = {}) => branch.engine.create({ orderId, requestId: randomUUID(), method, amount, ...extra }, context);
    const advance = (id, action) => branch.engine.advance(id, { action }, context);
    for (const id of ['card-fiscal', 'sbp-no-fiscal', 'cash-no-fiscal', 'cash-prepaid']) branch.placeOrder(id, 1000);

    const requestId = randomUUID();
    const card = pay('card-fiscal', 'card', 100, { requestId, fault: 'bank-timeout' });
    assert.deepEqual(calls.splice(0), ['fiscal_receipts']);
    context.plugins.fiscal_receipts = false;
    const disabled = branch.engine.paymentCapabilities(context.plugins);
    assert.deepEqual(disabled.methods, { cash: true, card: false, sbp: true });
    assert.equal(disabled.fiscalMode, 'tracking');
    assert.equal(disabled.fiscalRecovery, true);
    assert.equal(pay('card-fiscal', 'card', 100, { requestId, fault: 'bank-timeout' }).operation.id, card.operation.id);
    assert.deepEqual(calls, []);
    assert.throws(() => pay('cash-no-fiscal', 'card', 5), { code: 'DEMO_PAYMENT_PLUGIN_DISABLED' });

    branch.engine.check({ provider: 'kkt', offline: true }, now, context.plugins);
    const recorded = advance(card.operation.id, 'check');
    assert.equal(recorded.order.payments.length, 1);
    assert.equal(recorded.receipt.status, 'pending');
    assert.equal(recorded.receipt.amountKopecks, 10_000);
    assert.equal(branch.engine.hasFiscalRecovery(), true);
    branch.engine.check({ provider: 'kkt' }, now, context.plugins);
    const receipted = advance(card.operation.id, 'retryReceipt');
    assert.equal(receipted.receipt.status, 'issued');
    assert.equal(receipted.receipt.id, recorded.receipt.id);

    const sbp = pay('sbp-no-fiscal', 'sbp', 500);
    assert.equal(sbp.operation.bankStatus, 'waiting');
    assert.equal(sbp.operation.receiptRequired, false);
    context.plugins.sbp = false;
    assert.throws(() => pay('cash-no-fiscal', 'sbp', 10), { code: 'DEMO_PAYMENT_PLUGIN_DISABLED' });
    const confirmed = advance(sbp.operation.id, 'confirm');
    assert.equal(confirmed.receipt, null);
    assert.equal(confirmed.order.paid, 500);
    assert.throws(() => advance(sbp.operation.id, 'retryReceipt'), { code: 'DEMO_RECEIPT_NOT_REQUIRED' });

    const originalPaymentId = receipted.operation.nativeLedgerId;
    const refund = pay('card-fiscal', 'card', 30, { kind: 'refund', originalPaymentId });
    assert.equal(refund.operation.originalBankId, card.operation.bankId);
    assert.equal(refund.receipt.amountKopecks, 3000);
    assert.equal(refund.order.paid, 70);
    branch.engine.shift({ action: 'close' }, now, context.plugins);
    const cash = pay('cash-no-fiscal', 'cash', 200);
    assert.equal(cash.order.paid, 200);
    assert.equal(cash.receipt, null);
    assert.throws(() => pay('cash-prepaid', 'cash', 100, { kind: 'prepayment' }), { code: 'DEMO_FISCAL_PLUGIN_DISABLED' });
    assert.throws(() => branch.engine.shift({ action: 'open' }, now, context.plugins), { code: 'DEMO_FISCAL_PLUGIN_DISABLED' });
    const { reconciliation } = branch.engine.state(null, context.plugins);
    assert.equal(reconciliation.ledgerKopecks, 77_000);
    assert.equal(reconciliation.expectedFiscalKopecks, 7_000);
    assert.equal(reconciliation.fiscalKopecks, 7_000);

    context.plugins.fiscal_receipts = true;
    branch.engine.shift({ action: 'open' }, now, context.plugins);
    const prepaid = pay('cash-prepaid', 'cash', 1000, { kind: 'prepayment' });
    assert.equal(prepaid.receipt.calculationMethodCode, 1);
    branch.engine.shift({ action: 'close' }, now, context.plugins);
    context.plugins.fiscal_receipts = false;
    assert.equal(branch.engine.hasFiscalRecovery(), true);
    branch.engine.shift({ action: 'open' }, now, context.plugins);
    const final = pay('cash-prepaid', null, 0, { kind: 'settlement' });
    assert.equal(final.receipt.calculationMethodCode, 4);
    assert.equal(final.receipt.prepaidKopecks, 100_000);
    assert.equal(final.order.payments.length, 1);
    assert.equal(branch.engine.hasFiscalRecovery(), false);
    context.plugins.fiscal_receipts = true;
    assert.deepEqual(branch.engine.paymentCapabilities(context.plugins).methods, { cash: true, card: true, sbp: false });
    assert.equal(branch.engine.providerSettings().sbp.status, 'ready');
  });
}

test('settings isolate and mask credentials, accumulate connection check state, and require a verified KKT and seller', (t) => {
  const first = fixture(t);
  const second = fixture(t, 'service');
  assert.throws(() => first.engine.shift({ action: 'open' }, now), { code: 'DEMO_SELLER_INCOMPLETE' });
  assert.throws(() => first.engine.saveSettings({ seller: { inn: '1' } }), { status: 400 });
  const secret = 'demo-secret-unique';
  const view = first.engine.saveSettings({ seller: { name: 'Тестовый продавец', inn: '7707083893' },
    providers: { kkt: { enabled: true, credential: secret }, sbp: { enabled: true, adapter: 'alfa' } } });
  const raw = first.db.prepare('SELECT document FROM demo_tender_settings').get().document;
  assert.ok(!raw.includes(secret));
  assert.ok(!JSON.stringify(view).includes('encryptedCredential'));
  assert.equal(view.providers.kkt.secretMask, '••••••••');
  assert.equal(second.engine.state().providers.kkt.secretMask, '');
  assert.equal(second.engine.state().seller.name, '');
  assert.throws(() => first.engine.shift({ action: 'open' }, now), { code: 'DEMO_KKT_NOT_READY' });
  assert.equal(first.engine.check({ provider: 'kkt', offline: true }, now).providers.kkt.status, 'error');
  assert.equal(first.engine.check({ provider: 'kkt' }, now).providers.kkt.lastCheckedAt, now);
  assert.equal(first.engine.shift({ action: 'open' }, now).shift.open, true);
  assert.equal(first.engine.saveSettings({ providers: { kkt: { enabled: true } } }).providers.kkt.secretMask, '••••••••');
  assert.equal(first.engine.saveSettings({ providers: { kkt: { credential: '' } } }).providers.kkt.secretMask, '');
});

for (const enterprise of ['wash', 'service']) {
  test(`bank uncertainty checks an existing ${enterprise} operation; fiscal failure does not resubmit it`, (t) => {
    const branch = fixture(t, enterprise);
    branch.connect();
    branch.placeOrder('active', 300);
    const pending = branch.start('active', 'card', 100, { fault: 'bank-timeout' });
    assert.equal(pending.operation.bankStatus, 'unknown');
    assert.equal(pending.operation.status, 'pending');
    assert.equal(pending.receipt, null);
    assert.equal(branch.engine.hasPendingOrderOperation('active'), true);
    assert.equal(branch.context.getOrder('active').paid, 0);
    assert.throws(() => branch.start('active', 'cash', 100), { code: 'DEMO_PAYMENT_PENDING' });
    assert.throws(() => branch.engine.shift({ action: 'close' }, now), { code: 'DEMO_SHIFT_PENDING' });
    assert.throws(() => branch.engine.advance(pending.operation.id, { action: 'confirm' }, branch.context), { code: 'DEMO_PAYMENT_CHECK_FIRST' });
    branch.engine.check({ provider: 'kkt', offline: true }, now);
    const checked = branch.engine.advance(pending.operation.id, { action: 'check' }, branch.context);
    assert.equal(checked.operation.bankId, pending.operation.bankId);
    assert.equal(checked.order.paid, 100);
    assert.equal(checked.receipt.status, 'pending');
    assert.equal(branch.engine.isManagedPayment('active', checked.order.payments[0]), true);
    assert.throws(() => branch.engine.shift({ action: 'close' }, now), { code: 'DEMO_SHIFT_PENDING' });
    const retry = branch.engine.advance(pending.operation.id, { action: 'check' }, branch.context);
    assert.equal(retry.order.payments.length, 1);
    branch.engine.check({ provider: 'kkt' }, now);
    const issued = branch.engine.advance(pending.operation.id, { action: 'retryReceipt' }, branch.context);
    assert.equal(issued.receipt.id, checked.receipt.id);
    assert.equal(issued.receipt.status, 'issued');
    assert.equal(branch.engine.advance(pending.operation.id, { action: 'retryReceipt' }, branch.context).receipt.providerId, issued.receipt.providerId);
    assert.deepEqual(branch.engine.state().reconciliation, {
      ledgerKopecks: 10_000, bankKopecks: 10_000, fiscalKopecks: 10_000, expectedFiscalKopecks: 10_000, cashKopecks: 0,
      ledgerMismatches: 0, pendingOperations: 0, pendingReceipts: 0,
    });
    assert.equal(branch.engine.shift({ action: 'close' }, now).shift.open, false);
  });
}

test('dynamic SBP does not move real funds; cash split, partial and remaining refunds reconcile by kopecks', (t) => {
  const branch = fixture(t);
  branch.connect();
  branch.placeOrder('split', 300.02);
  const first = branch.start('split', 'cash', 100.01, { splitPart: 'first', expectedBalanceKopecks: 30_002 });
  const requestId = randomUUID();
  const secondInput = { splitPart: 'remainder', splitFrom: first.operation.nativeLedgerId, expectedBalanceKopecks: 20_001, requestId };
  const second = branch.start('split', 'sbp', 200.01, secondInput);
  assert.equal(second.operation.bankStatus, 'waiting');
  assert.match(second.operation.qrPayload, /^solve-demo:\/\/sbp\/[^?]+\?amount=200\.01$/);
  assert.equal(branch.start('split', 'sbp', 200.01, secondInput).operation.id, second.operation.id);
  assert.throws(() => branch.start('split', 'sbp', 200.01, { ...secondInput, fault: 'bank-timeout' }), { code: 'DEMO_PAYMENT_REQUEST_CONFLICT' });
  assert.equal(branch.engine.advance(second.operation.id, { action: 'check' }, branch.context).operation.status, 'pending');
  const confirmed = branch.engine.advance(second.operation.id, { action: 'confirm' }, branch.context);
  assert.equal(confirmed.order.paid, 300.02);
  assert.equal(confirmed.receipt.status, 'issued');
  assert.notEqual(first.receipt.id, confirmed.receipt.id);
  assert.equal(confirmed.receipt.settlementId, first.receipt.settlementId);
  assert.equal(confirmed.receipt.purpose, 'settlement');
  const partial = branch.start('split', 'sbp', 80.03, { kind: 'refund', originalPaymentId: confirmed.operation.nativeLedgerId });
  assert.equal(partial.order.paid, 219.99);
  assert.equal(partial.receipt.settlementId, confirmed.receipt.settlementId);
  assert.equal(partial.receipt.purpose, 'refund');
  const full = branch.start('split', 'sbp', 119.98, { kind: 'refund', originalPaymentId: confirmed.operation.nativeLedgerId });
  assert.equal(full.order.paid, 100.01);
  assert.throws(() => branch.start('split', 'sbp', .01, { kind: 'refund', originalPaymentId: confirmed.operation.nativeLedgerId }), { status: 409 });
  assert.deepEqual(branch.engine.state().reconciliation, {
    ledgerKopecks: 10_001, bankKopecks: 0, fiscalKopecks: 10_001, expectedFiscalKopecks: 10_001, cashKopecks: 10_001,
    ledgerMismatches: 0, pendingOperations: 0, pendingReceipts: 0,
  });
});

test('declined bank operations and concurrent order discrepancies remain visible without silently double-recording', (t) => {
  const branch = fixture(t, 'service');
  branch.connect();
  branch.placeOrder('changed', 100);
  const decline = branch.start('changed', 'card', 100, { fault: 'bank-declined' });
  assert.equal(decline.operation.status, 'failed');
  assert.equal(decline.receipt, null);
  assert.equal(branch.context.getOrder('changed').payments.length, 0);
  const pending = branch.start('changed', 'sbp', 100);
  branch.putOrder({ ...branch.context.getOrder('changed'), total: 80 });
  const confirmed = branch.engine.advance(pending.operation.id, { action: 'confirm' }, branch.context);
  assert.equal(confirmed.operation.status, 'confirmed');
  assert.equal(confirmed.operation.nativeLedgerId, null);
  assert.match(confirmed.operation.ledgerError, /превышает/);
  assert.equal(confirmed.receipt.status, 'issued');
  assert.equal(branch.engine.state().reconciliation.ledgerMismatches, 1);
  assert.equal(branch.engine.hasPendingOrderOperation('changed'), true);
  assert.throws(() => branch.start('changed', 'cash', 80), { status: 409 });
  assert.throws(() => branch.engine.shift({ action: 'close' }, now), { code: 'DEMO_SHIFT_PENDING' });
  branch.putOrder({ ...branch.context.getOrder('changed'), total: 100 });
  const reconciled = branch.engine.advance(pending.operation.id, { action: 'check' }, branch.context);
  assert.equal(reconciled.order.payments.length, 1);
  assert.equal(reconciled.receipt.id, confirmed.receipt.id);
  assert.equal(branch.engine.state().reconciliation.ledgerMismatches, 0);
});

for (const enterprise of ['wash', 'service']) {
  test(`partial ${enterprise} prepayment and its refund are credited exactly once in the final receipt`, (t) => {
    const branch = fixture(t, enterprise);
    branch.connect();
    branch.placeOrder('prepaid', 1000.03, 'in_progress', [
      { id: 'work-one', name: 'Первая работа', price: 401.11, quantity: 1, approval: 'approved' },
      { id: 'work-two', name: 'Вторая работа', price: 325, quantity: 2, approval: 'approved' },
      { id: 'declined', name: 'Отклонённая работа', price: 100, quantity: 1, approval: 'declined' },
    ]);
    const waiting = branch.start('prepaid', 'sbp', 333.33, { kind: 'prepayment' });
    assert.match(waiting.operation.qrPayload, /amount=333\.33$/);
    const advance = branch.engine.advance(waiting.operation.id, { action: 'confirm' }, branch.context);
    assert.equal(advance.order.status, 'in_progress');
    assert.equal(advance.order.paid, 333.33);
    assert.equal(advance.receipt.purpose, 'prepayment');
    assert.equal(advance.receipt.calculationMethodCode, 2);
    assert.equal(branch.engine.isManagedPayment('prepaid', advance.order.payments[0]), true);
    assert.throws(() => branch.start('prepaid', 'cash', 666.70), { code: 'DEMO_SETTLEMENT_REQUIRED' });
    assert.throws(() => branch.start('prepaid', 'cash', 666.70, { kind: 'settlement' }), { code: 'DEMO_SETTLEMENT_NOT_READY' });

    const refund = branch.start('prepaid', 'sbp', 12.34, { kind: 'refund', originalPaymentId: advance.operation.nativeLedgerId });
    assert.equal(refund.receipt.calculationMethodCode, 2);
    branch.putOrder({ ...refund.order, status: 'ready' });
    const summary = branch.engine.getSettlement('prepaid', branch.context.getOrder('prepaid'));
    assert.deepEqual(summary, { hasPrepayment: true, prepaidKopecks: 32_099, balanceKopecks: 67_904, finalOperation: null, finalReceipt: null });
    assert.throws(() => branch.start('prepaid', 'card', 679.05, { kind: 'settlement' }), { code: 'DEMO_SETTLEMENT_BALANCE_CHANGED' });
    const declined = branch.start('prepaid', 'card', 679.04, { kind: 'settlement', fault: 'bank-declined' });
    assert.equal(declined.operation.status, 'failed');
    const final = branch.start('prepaid', 'card', 679.04, { kind: 'settlement', fault: 'bank-timeout' });
    assert.equal(final.operation.status, 'pending');
    assert.equal(branch.start('prepaid', 'cash', 679.04, { kind: 'settlement' }).operation.id, final.operation.id);
    assert.equal(branch.context.getOrder('prepaid').paid, 320.99);

    branch.engine.check({ provider: 'kkt', offline: true }, now);
    const confirmed = branch.engine.advance(final.operation.id, { action: 'check' }, branch.context);
    assert.equal(confirmed.order.status, 'delivered');
    assert.equal(confirmed.order.paid, 1000.03);
    assert.equal(confirmed.order.payments.length, 2);
    assert.equal(confirmed.receipt.status, 'pending');
    assert.equal(confirmed.receipt.purpose, 'final-settlement');
    assert.equal(confirmed.receipt.calculationMethodCode, 4);
    assert.equal(confirmed.receipt.settlementId, advance.receipt.settlementId);
    assert.equal(confirmed.receipt.amountKopecks, 100_003);
    assert.equal(confirmed.receipt.prepaidKopecks, 32_099);
    assert.equal(confirmed.receipt.paymentKopecks, 67_904);
    assert.equal(confirmed.receipt.electronicKopecks, 67_904);
    assert.deepEqual(confirmed.receipt.appliedAdvances.map(({ operationId, amountKopecks }) => [operationId, amountKopecks]),
      [[advance.operation.id, 32_099]]);
    assert.deepEqual(confirmed.receipt.items.map(({ id }) => id), ['work-one', 'work-two']);
    assert.equal(confirmed.receipt.items.reduce((total, { amountKopecks }) => total + amountKopecks, 0), 100_003);
    assert.throws(() => branch.engine.shift({ action: 'close' }, now), { code: 'DEMO_SHIFT_PENDING' });

    branch.engine.check({ provider: 'kkt' }, now);
    const issued = branch.engine.advance(final.operation.id, { action: 'retryReceipt' }, { ...branch.context,
      record: () => assert.fail('Receipt retry reposted a payment'),
      closeOrder: () => assert.fail('Receipt retry reclosed an order'),
    });
    assert.equal(issued.receipt.id, confirmed.receipt.id);
    assert.equal(issued.receipt.status, 'issued');
    assert.deepEqual(branch.engine.state().reconciliation, {
      ledgerKopecks: 100_003, bankKopecks: 100_003, fiscalKopecks: 100_003, expectedFiscalKopecks: 100_003, cashKopecks: 0,
      ledgerMismatches: 0, pendingOperations: 0, pendingReceipts: 0,
    });
    if (enterprise === 'service') {
      const afterDelivery = { ...branch.context, record(operation) {
        const order = branch.context.getOrder(operation.orderId);
        return branch.putOrder(recordPayment(order, { requestId: operation.id, amount: operation.amount, method: operation.method },
          now, { afterDelivery: true }));
      } };
      branch.start('prepaid', 'card', 49.03, { kind: 'refund', originalPaymentId: confirmed.operation.nativeLedgerId });
      const repayment = branch.engine.create({ orderId: 'prepaid', requestId: randomUUID(), method: 'cash', amount: 49.03 }, afterDelivery);
      assert.equal(repayment.order.paid, 1000.03);
      assert.equal(repayment.receipt.calculationMode, 'demo_direct');
      assert.equal(branch.engine.getSettlement('prepaid', repayment.order).finalReceipt.id, confirmed.receipt.id);
      assert.equal(branch.engine.state().reconciliation.fiscalKopecks, 100_003);
    }
    assert.equal(branch.engine.shift({ action: 'close' }, now).shift.open, false);
  });
}

test('full prepayment closes without another tender and retries one final receipt even with a new request ID', (t) => {
  const branch = fixture(t);
  branch.connect();
  branch.placeOrder('full', 250.05, 'ready', [
    { id: 'work', name: 'Работа', price: 250.05, quantity: 1, approval: 'approved' },
  ]);
  const advance = branch.start('full', 'cash', 250.05, { kind: 'prepayment', fault: 'kkt-offline' });
  assert.equal(advance.order.status, 'ready');
  assert.equal(advance.receipt.calculationMethodCode, 1);
  assert.equal(advance.receipt.status, 'pending');
  assert.throws(() => branch.start('full', undefined, 0, { kind: 'settlement' }), { code: 'DEMO_SETTLEMENT_RECEIPT_PENDING' });
  branch.engine.advance(advance.operation.id, { action: 'retryReceipt' }, branch.context);
  const requestId = randomUUID();
  const create = (id) => branch.engine.create({ orderId: 'full', requestId: id, amount: 0, kind: 'settlement' }, {
    ...branch.context, record: () => assert.fail('Fully prepaid order created another payment'),
  });
  const final = create(requestId);
  assert.equal(final.order.status, 'delivered');
  assert.equal(final.order.payments.length, 1);
  assert.equal(final.operation.nativeLedgerId, null);
  assert.equal(final.operation.bankId, null);
  assert.equal(final.receipt.amountKopecks, 25_005);
  assert.equal(final.receipt.prepaidKopecks, 25_005);
  assert.equal(final.receipt.paymentKopecks, 0);
  assert.equal(branch.engine.hasPendingOrderOperation('full'), false);
  assert.equal(create(requestId).receipt.id, final.receipt.id);
  assert.equal(create(randomUUID()).receipt.id, final.receipt.id);
  assert.equal(branch.engine.getSettlement('full', final.order).finalOperation.id, final.operation.id);
  assert.equal(branch.engine.state().reconciliation.fiscalKopecks, 25_005);
  assert.equal(branch.engine.state().reconciliation.cashKopecks, 25_005);
});

test('a confirmed prepayment waits for its ledger entry before issuing the advance receipt', (t) => {
  const branch = fixture(t);
  branch.connect();
  branch.placeOrder('price-changed', 300);
  const pending = branch.start('price-changed', 'sbp', 300, { kind: 'prepayment' });
  branch.putOrder({ ...branch.context.getOrder('price-changed'), total: 250 });
  const confirmed = branch.engine.advance(pending.operation.id, { action: 'confirm' }, branch.context);
  assert.equal(confirmed.operation.status, 'confirmed');
  assert.equal(confirmed.operation.nativeLedgerId, null);
  assert.equal(confirmed.receipt, null);
  assert.equal(branch.engine.hasPendingOrderOperation('price-changed'), true);
  assert.throws(() => branch.engine.advance(pending.operation.id, { action: 'retryReceipt' }, branch.context), { status: 409 });

  branch.putOrder({ ...branch.context.getOrder('price-changed'), total: 350 });
  const reconciled = branch.engine.advance(pending.operation.id, { action: 'check' }, branch.context);
  assert.equal(reconciled.order.payments.length, 1);
  assert.equal(reconciled.order.paid, 300);
  assert.equal(reconciled.receipt.status, 'issued');
  assert.equal(reconciled.receipt.calculationMethodCode, 2);
  assert.equal(branch.engine.hasPendingOrderOperation('price-changed'), false);
});

test('final posting waits for closing validation and historical ordinary tenders remain ordinary', (t) => {
  const branch = fixture(t);
  branch.connect();
  branch.placeOrder('ordinary', 100);
  const ordinary = branch.start('ordinary', 'cash', 30);
  assert.equal(ordinary.receipt.purpose, 'settlement');
  assert.throws(() => branch.start('ordinary', 'cash', 20, { kind: 'prepayment' }), { code: 'DEMO_PREPAYMENT_PAYMENT_CONFLICT' });
  assert.equal(branch.start('ordinary', 'cash', 70).order.paid, 100);

  branch.placeOrder('blocked', 300);
  const advance = branch.start('blocked', 'cash', 50, { kind: 'prepayment' });
  const pending = branch.engine.create({ orderId: 'blocked', requestId: randomUUID(), method: 'card', amount: 250, kind: 'settlement' }, {
    ...branch.context, closeOrder: () => { throw new RequestError(409, 'Проверьте данные для закрытия.'); },
  });
  assert.equal(pending.operation.status, 'confirmed');
  assert.match(pending.operation.ledgerError, /Проверьте данные/);
  assert.equal(pending.operation.nativeLedgerId, null);
  assert.equal(pending.receipt, null);
  assert.equal(branch.context.getOrder('blocked').payments.length, 1);
  assert.equal(branch.engine.hasPendingOrderOperation('blocked'), true);
  assert.throws(() => branch.start('blocked', 'cash', 10, { kind: 'refund', originalPaymentId: advance.operation.nativeLedgerId }), { code: 'DEMO_PAYMENT_PENDING' });
  assert.throws(() => branch.engine.advance(pending.operation.id, { action: 'retryReceipt' }, branch.context), { status: 409 });
  const reconciled = branch.engine.advance(pending.operation.id, { action: 'check' }, branch.context);
  assert.equal(reconciled.order.payments.length, 2);
  assert.equal(reconciled.order.status, 'delivered');
  assert.equal(reconciled.receipt.status, 'issued');
  assert.equal(branch.engine.hasPendingOrderOperation('blocked'), false);
});
