import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createBranchTerminalPayments } from './branch-terminal-payments.mjs';

const now = '2026-12-06T08:30:01.000Z';
const after = '2026-12-06T08:30:02.000Z';

function purchase(overrides = {}) {
  const amountKopecks = 140_500;
  return {
    orderId: 'wash-order-1', requestId: randomUUID(), expectedUpdatedAt: '2026-12-06T08:29:00Z',
    actor: { id: 'manager-1', name: 'Администратор' }, amountKopecks, now,
    receiptSnapshot: { kind: 'sell', totalKopecks: amountKopecks, seller: { inn: '7701234567' },
      items: [{ id: 'main', name: 'Мойка', kind: 'service', quantity: 1, unitPriceKopecks: 150_000,
        amountKopecks, discountKopecks: 9_500 }] },
    ...overrides,
  };
}

function proof(overrides = {}) {
  return { type: 'receipt_issued', amountKopecks: 140_500, printed: true, sellerInn: '7701234567', fn: '9289000100000001', fd: '124',
    fp: '0098842200', issuedAt: '2026-12-06T11:30:02+03:00', url: 'https://receipts.example.invalid/check/124', ...overrides };
}

function setup(t, filename = ':memory:') {
  let db;
  let store;
  function open() {
    db = new DatabaseSync(filename);
    store = createBranchTerminalPayments(db);
    db.exec(`CREATE TABLE IF NOT EXISTS native_payment (id TEXT PRIMARY KEY, operation_id TEXT UNIQUE,
      order_id TEXT NOT NULL, bank_reference TEXT NOT NULL)`);
  }
  open();
  t.after(() => db.close());

  function transaction(operation) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function recordPayment(operation, bankReference) {
    const nativeId = randomUUID();
    db.prepare('INSERT INTO native_payment VALUES (?, ?, ?, ?)').run(nativeId, operation.id, operation.orderId, bankReference);
    return nativeId;
  }

  return {
    get store() { return store; },
    start: (input) => transaction(() => store.start(input)),
    nextCommand: (sellerInn = '7701234567') => transaction(() => store.nextCommand({ sellerInn, now })),
    report: (commandId, input, record = recordPayment) => transaction(() => store.report(commandId, input, { recordPayment: record, now: after })),
    recordPayment,
    paymentCount: () => db.prepare('SELECT count(*) AS count FROM native_payment').get().count,
    reopen() { db.close(); open(); },
  };
}

test('one committed command is immutable and blocks both its order and another order until resolved', (t) => {
  const fixture = setup(t);
  const { store } = fixture;
  assert.equal(store.pending(), false);
  assert.equal(store.pendingOrder('wash-order-1'), false);
  assert.equal(fixture.nextCommand(), null);
  const input = purchase();
  const started = fixture.start(input);
  assert.throws(() => fixture.report(started.id, { type: 'awaiting_card' }), { code: 'TERMINAL_PAYMENT_NOT_DISPATCHED' });
  assert.equal(fixture.nextCommand('7707654321'), null);
  const command = fixture.nextCommand();
  assert.deepEqual(command, { id: started.id, kind: 'sale', currency: 'RUB', amountKopecks: 140_500,
    receipt: input.receiptSnapshot, dispatch: 'execute' });
  const reconcile = { ...command, dispatch: 'reconcile' };
  assert.deepEqual(store.byRequest(input.requestId.toUpperCase()), started);
  assert.deepEqual(store.resume(input.orderId, input.requestId, input.expectedUpdatedAt, input.amountKopecks), started);
  assert.equal(store.resume(input.orderId, randomUUID(), input.expectedUpdatedAt, input.amountKopecks), null);
  assert.throws(() => store.resume(input.orderId, input.requestId, input.expectedUpdatedAt, 150_000),
    { code: 'TERMINAL_PAYMENT_REQUEST_CONFLICT' });
  assert.throws(() => store.resume('different', input.requestId, input.expectedUpdatedAt, input.amountKopecks),
    { code: 'TERMINAL_PAYMENT_REQUEST_CONFLICT' });
  assert.deepEqual(fixture.start({ ...input, now: after }), started);
  assert.deepEqual(store.list(input.orderId), { operations: [started] });
  assert.equal(Object.hasOwn(started, 'actor'), false);
  assert.equal(Object.hasOwn(started, 'receiptSnapshot'), false);
  assert.equal(store.pendingOrder(input.orderId), true);
  assert.equal(store.pending(), true);
  assert.throws(() => fixture.start({ ...input, orderId: 'different' }), { code: 'TERMINAL_PAYMENT_REQUEST_CONFLICT' });
  assert.throws(() => fixture.start(purchase()), { code: 'TERMINAL_PAYMENT_PENDING' });
  assert.throws(() => fixture.start(purchase({ orderId: 'different' })), { code: 'TERMINAL_PAYMENT_BUSY' });

  assert.equal(fixture.report(started.id, { type: 'awaiting_card' }).bankStatus, 'awaiting_card');
  assert.equal(fixture.report(started.id, { type: 'bank_unknown' }).bankStatus, 'unknown');
  assert.equal(fixture.report(started.id, { type: 'awaiting_card' }).bankStatus, 'unknown');
  assert.deepEqual(fixture.nextCommand(), reconcile);
  const declined = fixture.report(started.id, { type: 'declined' });
  assert.equal(declined.bankStatus, 'declined');
  assert.equal(fixture.report(started.id, { type: 'bank_unknown' }).bankStatus, 'declined');
  assert.throws(() => fixture.report(started.id, { type: 'approved', amountKopecks: 140_500, bankReference: 'ref-a' }),
    { code: 'TERMINAL_PAYMENT_RESULT_CONFLICT' });
  assert.deepEqual(fixture.start(input), declined);
  assert.equal(fixture.nextCommand(), null);
  assert.equal(store.pending(), false);
  assert.equal(fixture.paymentCount(), 0);
  assert.notEqual(fixture.start(purchase({ orderId: 'different' })).id, started.id);
});

test('approved payment and signed-off printed fiscal proof remain separate and durable across restarts', (t) => {
  const root = resolve(tmpdir());
  const directory = mkdtempSync(join(root, 'solve-terminal-test-'));
  const fixture = setup(t, join(directory, 'workspace.sqlite'));
  t.after(() => {
    assert.equal(dirname(directory), root);
    assert.ok(basename(directory).startsWith('solve-terminal-test-'));
    rmSync(directory, { recursive: true, force: true });
  });
  const input = purchase();
  const started = fixture.start(input);
  const command = fixture.nextCommand();
  const reconcile = { ...command, dispatch: 'reconcile' };
  assert.equal(command.dispatch, 'execute');
  fixture.reopen();
  assert.deepEqual(fixture.nextCommand(), reconcile);
  assert.throws(() => fixture.report(started.id, proof()), { code: 'TERMINAL_PAYMENT_RESULT_CONFLICT' });
  assert.throws(() => fixture.report(started.id, { type: 'approved', amountKopecks: 145_000, bankReference: 'terminal-42' }),
    { code: 'TERMINAL_PAYMENT_RESULT_CONFLICT' });
  assert.equal(fixture.paymentCount(), 0);
  const approval = { type: 'approved', amountKopecks: 140_500, bankReference: 'terminal-42' };
  assert.throws(() => fixture.report(started.id, approval, (operation, reference) => {
    assert.deepEqual(operation.actor, input.actor);
    assert.equal(operation.expectedUpdatedAt, input.expectedUpdatedAt);
    fixture.recordPayment(operation, reference);
    throw new Error('test native posting failed');
  }), /test native posting failed/);
  assert.equal(fixture.paymentCount(), 0);
  assert.equal(fixture.store.byRequest(input.requestId).bankStatus, 'queued');
  const approved = fixture.report(started.id, approval);
  assert.equal(approved.bankStatus, 'approved');
  assert.equal(approved.receiptStatus, 'pending');
  assert.equal(approved.receipt, null);
  assert.equal(fixture.store.hasPayment(input.orderId), true);
  assert.equal(fixture.store.hasPayment('different'), false);
  assert.equal(fixture.store.ownsPayment(input.orderId, approved.paymentId), true);
  assert.equal(fixture.store.ownsPayment('different', approved.paymentId), false);
  assert.equal(fixture.paymentCount(), 1);
  fixture.reopen();
  assert.deepEqual(fixture.report(started.id, approval, () => assert.fail('approval cannot post twice')), approved);
  assert.deepEqual(fixture.nextCommand(), reconcile);
  assert.equal(fixture.store.pendingOrder(input.orderId), true);
  assert.deepEqual(fixture.report(started.id, { type: 'awaiting_card' }), approved);
  assert.throws(() => fixture.report(started.id, { ...approval, bankReference: 'different' }),
    { code: 'TERMINAL_PAYMENT_RESULT_CONFLICT' });
  assert.throws(() => fixture.report(started.id, { type: 'declined' }), { code: 'TERMINAL_PAYMENT_RESULT_CONFLICT' });
  assert.throws(() => fixture.report(started.id, proof({ printed: false })), { code: 'TERMINAL_PAYMENT_INVALID' });
  assert.throws(() => fixture.report(started.id, proof({ amountKopecks: 100 })), { code: 'TERMINAL_PAYMENT_RESULT_CONFLICT' });
  assert.throws(() => fixture.report(started.id, proof({ sellerInn: '7707654321' })), { code: 'TERMINAL_PAYMENT_RESULT_CONFLICT' });
  assert.equal(fixture.report(started.id, { type: 'receipt_unknown' }).receiptStatus, 'unknown');
  assert.equal(fixture.report(started.id, { type: 'receipt_failed' }).receiptStatus, 'failed');
  assert.equal(fixture.report(started.id, { type: 'receipt_unknown' }).receiptStatus, 'failed');
  assert.deepEqual(fixture.nextCommand(), reconcile);
  const issued = fixture.report(started.id, proof());
  assert.equal(issued.receiptStatus, 'issued');
  assert.deepEqual(issued.receipt, { amountKopecks: 140_500, printed: true, sellerInn: '7701234567', fn: '9289000100000001',
    fd: '124', fp: '0098842200', issuedAt: after, url: 'https://receipts.example.invalid/check/124' });
  assert.deepEqual(fixture.report(started.id, proof()), issued);
  assert.deepEqual(fixture.report(started.id, { type: 'receipt_failed' }), issued);
  assert.throws(() => fixture.report(started.id, proof({ fp: '1100' })), { code: 'TERMINAL_PAYMENT_RESULT_CONFLICT' });
  assert.equal(fixture.store.pending(), false);
  assert.equal(fixture.nextCommand(), null);
  fixture.reopen();
  assert.deepEqual(fixture.start(input), issued);
  assert.deepEqual(fixture.store.resume(input.orderId, input.requestId, input.expectedUpdatedAt, input.amountKopecks), issued);
  assert.equal(fixture.paymentCount(), 1);

  const second = fixture.start(purchase({ orderId: 'wash-order-2' }));
  assert.equal(fixture.nextCommand().dispatch, 'execute');
  assert.throws(() => fixture.report(second.id, approval), { code: 'TERMINAL_PAYMENT_RESULT_CONFLICT' });
  fixture.report(second.id, { ...approval, bankReference: 'terminal-43' });
  assert.throws(() => fixture.report(second.id, proof()), { code: 'TERMINAL_PAYMENT_RESULT_CONFLICT' });
});

test('malformed payloads and stray connector fields are rejected before creating payment state', (t) => {
  const fixture = setup(t);
  const input = purchase();
  assert.throws(() => fixture.start({ ...input, amountKopecks: 140_500.1 }), { code: 'TERMINAL_PAYMENT_INVALID' });
  const items = input.receiptSnapshot.items.map(item => ({ ...item, amountKopecks: 140_499 }));
  assert.throws(() => fixture.start({ ...input, receiptSnapshot: { ...input.receiptSnapshot, items } }),
    { code: 'TERMINAL_PAYMENT_INVALID' });
  assert.throws(() => fixture.start({ ...input, receiptSnapshot: { ...input.receiptSnapshot, secret: 'ignored' } }),
    { code: 'TERMINAL_PAYMENT_INVALID' });
  assert.equal(fixture.nextCommand(), null);
  const { id } = fixture.start(input);
  assert.equal(fixture.nextCommand().dispatch, 'execute');
  assert.throws(() => fixture.report(randomUUID(), { type: 'awaiting_card' }), { code: 'TERMINAL_PAYMENT_NOT_FOUND' });
  assert.throws(() => fixture.report(id, { type: 'awaiting_card', amountKopecks: 140_500 }), { code: 'TERMINAL_PAYMENT_INVALID' });
  assert.throws(() => fixture.report(id, { type: 'approved', amountKopecks: 140_500, bankReference: '4400440044004400' }),
    { code: 'TERMINAL_PAYMENT_INVALID' });
  fixture.report(id, { type: 'approved', amountKopecks: 140_500, bankReference: 'bank-ref-1' });
  for (const url of ['http://example.invalid/receipt', 'https://user@example.invalid', 'https://@example.invalid', 'javascript:alert(0)']) {
    assert.throws(() => fixture.report(id, proof({ url })), { code: 'TERMINAL_PAYMENT_INVALID' });
  }
  assert.equal(fixture.store.byRequest(input.requestId).receiptStatus, 'pending');
  assert.equal(fixture.paymentCount(), 1);
});
