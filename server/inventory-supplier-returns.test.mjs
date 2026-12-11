import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createInventory } from './inventory.mjs';

const receivedAt = '2026-12-11T08:00:00.000Z';
const returnedAt = '2026-12-11T09:00:00.000Z';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const inventory = createInventory(db);
  inventory.saveProduct({ name: 'Плёнка', unit: 'м', price: 180, costPrice: 1.15 });
  const { products: [product], defaultWarehouseId: warehouseId } = inventory.getState();
  const productId = product.id;
  function transact(operation) {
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
  const receive = (operationId, quantity, options) => transact(() => inventory.move({
    type: 'receipt', operationId, warehouseId, productId, quantity, supplier: 'Поставщик', ...options,
  }, receivedAt));
  const send = (receiptId, operationId, quantity, note = '') => transact(() => inventory.returnToSupplier({
    receiptId, operationId, quantity, note,
  }, returnedAt));
  return { db, inventory, warehouseId, productId, receive, send, transact };
}

test('supplier returns refund the historical receipt, write off current weighted cost and remain idempotent', (t) => {
  const { db, inventory, warehouseId, productId, receive, send } = fixture(t);
  assert.equal(receive('received', 1.10).costKopecks, 127);
  receive('more-stock', 1.10, { costPrice: 5.85 });
  inventory.saveProduct({ costPrice: 99 }, productId);

  const first = send('received', 'returned-a', 1.09, 'Возвращена часть партии');
  assert.deepEqual(first, { id: 'returned-a', receiptId: 'received', warehouseId, productId, productName: 'Плёнка', quantity: 1.09,
    unit: 'м', stockCostKopecks: 382, refundKopecks: 125, note: 'Возвращена часть партии', createdAt: returnedAt, created: true });
  assert.deepEqual(send('received', 'returned-a', 1.09, 'Возвращена часть партии'), { ...first, created: false });
  assert.throws(() => send('received', 'returned-a', 0.01), { status: 409, code: 'STOCK_OPERATION_ID_CONFLICT' });
  assert.throws(() => send('more-stock', 'returned-a', 1.09, 'Возвращена часть партии'), { status: 409, code: 'STOCK_OPERATION_ID_CONFLICT' });
  assert.throws(() => send('received', 'more-stock', 0.01), { status: 409, code: 'STOCK_OPERATION_ID_CONFLICT' });
  const second = send('received', 'returned-b', 0.01);
  assert.deepEqual([second.stockCostKopecks, second.refundKopecks], [4, 2]);
  assert.equal(first.refundKopecks + second.refundKopecks, 127);
  assert.throws(() => send('received', 'returned-c', 0.01), { status: 409, code: 'STOCK_SUPPLIER_RETURN_LIMIT' });
  assert.throws(() => send('returned-a', 'wrong-source', 0.01), { status: 404, code: 'STOCK_SUPPLIER_RECEIPT_NOT_FOUND' });
  assert.throws(() => send('more-stock', '', 0.01), { status: 400 });
  assert.throws(() => send('more-stock', 'invalid-quantity', 0.001), { status: 400 });

  const state = inventory.getState();
  assert.deepEqual(state.movements.filter(({ type }) => type === 'receipt').map(({ id, purchasePriceKopecks, costTotalKopecks }) =>
    [id, purchasePriceKopecks, costTotalKopecks]), [['more-stock', 585, 644], ['received', 115, 127]]);
  assert.equal(Object.hasOwn(state.movements.find(({ id }) => id === first.id), 'purchasePriceKopecks'), false);
  assert.deepEqual(state.balances.map(({ quantity, costTotal }) => [quantity, costTotal]), [[1.10, 3.85]]);
  assert.deepEqual(state.movements.filter(({ type }) => type === 'supplier_return').map(({ id, receiptId, quantity, costTotal }) =>
    [id, receiptId, quantity, costTotal]), [['returned-b', 'received', 0.01, 0.04], ['returned-a', 'received', 1.09, 3.82]]);
  assert.deepEqual(state.supplierReturns, inventory.supplierReturns());
  assert.deepEqual(state.supplierReturns.map(({ id, refundKopecks }) => [id, refundKopecks]), [['returned-b', 2], ['returned-a', 125]]);
  assert.equal(db.prepare('SELECT type FROM stock_movements WHERE id = ?').get(first.id).type, 'issue');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('supplier returns respect reserved stock, roll back and allocate legacy and zero-cost receipts', (t) => {
  const { db, inventory, warehouseId, productId, receive, send, transact } = fixture(t);
  assert.equal(receive('legacy', 0.03, { costPrice: 0.51 }).costKopecks, 2);
  db.prepare('UPDATE stock_movements SET purchase_price_cents = NULL WHERE id = ?').run('legacy');
  assert.equal(inventory.getState().movements.find(({ id }) => id === 'legacy').purchasePriceKopecks, 51);
  db.prepare('UPDATE stock_movements SET operation_key = ? WHERE id = ?').run(JSON.stringify({ purchasePrice: 0.01 }), 'legacy');
  assert.equal(inventory.getState().movements.find(({ id }) => id === 'legacy').purchasePriceKopecks, null);
  db.prepare('UPDATE stock_movements SET purchase_price_cents = NULL, operation_key = NULL WHERE id = ?').run('legacy');
  assert.equal(inventory.getState().movements.find(({ id }) => id === 'legacy').purchasePriceKopecks, null);
  const order = { id: 'work', number: 10, enterprise: 'service', status: 'queued', items: [{ id: 'part', name: 'Плёнка',
    stockWarehouseId: warehouseId, stockProductId: productId, kind: 'part', approval: 'approved', quantity: 0.03 }] };
  transact(() => inventory.syncOrder(null, order, receivedAt));
  assert.throws(() => send('legacy', 'reserve-block', 0.01), { status: 409, code: 'STOCK_INSUFFICIENT' });
  transact(() => inventory.syncOrder(order, { ...order, status: 'cancelled' }, receivedAt));
  assert.deepEqual(inventory.supplierReturns(), []);

  db.exec(`CREATE TEMP TRIGGER fail_return BEFORE INSERT ON stock_supplier_returns
    BEGIN SELECT RAISE(ABORT, 'fixture aborted'); END`);
  assert.throws(() => send('legacy', 'from-legacy-a', 0.01), /fixture aborted/);
  db.exec('DROP TRIGGER fail_return');
  assert.equal(inventory.getState().balances[0].quantity, 0.03);
  assert.deepEqual(inventory.supplierReturns(), []);
  assert.deepEqual(['a', 'b', 'c'].map((suffix) => send('legacy', 'from-legacy-' + suffix, 0.01).refundKopecks), [1, 0, 1]);
  assert.equal(inventory.getState().balances.length, 0);

  receive('free', 1, { costPrice: 0 });
  assert.equal(send('free', 'free-back', 1).refundKopecks, 0);
  assert.equal(inventory.getState().balances.length, 0);
});
