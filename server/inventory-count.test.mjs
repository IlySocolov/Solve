import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { serviceOrderProfit } from '../src/crm/orderProfit.js';
import { createInventory } from './inventory.mjs';

const now = '2026-12-11T09:00:00.000Z';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const inventory = createInventory(db);
  const { defaultWarehouseId: warehouseId } = inventory.getState();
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
  function product(name, costPrice = null) {
    inventory.saveProduct({ name, price: 99, costPrice, unit: 'м' });
    return inventory.getState().products.at(-1).id;
  }
  const receive = (productId, quantity, operationId) => transact(() => inventory.move({
    warehouseId, productId, type: 'receipt', quantity, operationId,
  }, now));
  const count = (operationId, lines, note = '') => transact(() => inventory.countStock({ warehouseId, operationId, note, lines }, now));
  return { db, inventory, warehouseId, transact, product, receive, count };
}

test('counting adjusts only selected positions at existing average or opening cost and preserves exact movements', (t) => {
  const { db, inventory, warehouseId, transact, product, receive, count } = fixture(t);
  const increase = product('Пополнение', 4.12);
  const decrease = product('Обнуление', 3.15);
  const existingCost = product('Стоимость из карточки', 2.05);
  const suppliedCost = product('Стоимость из формы');
  const omitted = product('Без пересчёта', 1);
  const unchanged = product('Уже пусто');
  receive(increase, 2.5, 'add-existing');
  inventory.saveProduct({ costPrice: 75 }, increase);
  receive(decrease, 1, 'add-to-remove');
  receive(omitted, 2, 'add-omitted');
  const lines = [
    { productId: increase, expectedQuantity: 2.5, quantity: 3.75 },
    { productId: decrease, expectedQuantity: 1, quantity: 0 },
    { productId: existingCost, expectedQuantity: 0, quantity: 3.25 },
    { productId: suppliedCost, expectedQuantity: 0, quantity: 1.10, unitCost: 1.15 },
    { productId: unchanged, expectedQuantity: 0, quantity: 0 },
  ];
  assert.deepEqual(count('count-one', lines, 'Июньский пересчёт'), { id: 'count-one', created: true, changedCount: 4 });
  assert.deepEqual(count('count-one', lines.toReversed(), 'Июньский пересчёт'), { id: 'count-one', created: false, changedCount: 4 });
  assert.throws(() => count('count-one', lines, 'Другой комментарий'), { status: 409, code: 'STOCK_OPERATION_ID_CONFLICT' });
  assert.throws(() => count('add-omitted', lines), { status: 409, code: 'STOCK_OPERATION_ID_CONFLICT' });
  assert.throws(() => receive(increase, 1, 'count-one'), { status: 409, code: 'STOCK_OPERATION_ID_CONFLICT' });

  const state = inventory.getState();
  const balances = new Map(state.balances.map((row) => [row.productId, row]));
  for (const [productId, expected] of [
    [increase, [3.75, 15.45]], [existingCost, [3.25, 6.66]], [suppliedCost, [1.10, 1.27]], [omitted, [2, 2]],
  ]) {
    const { quantity, costTotal } = balances.get(productId);
    assert.deepEqual([quantity, costTotal], expected);
  }
  assert.equal(balances.has(decrease), false);
  assert.equal(balances.has(unchanged), false);
  const countMovements = state.movements.filter(({ type }) => type === 'inventory_count');
  assert.equal(countMovements.length, 4);
  assert.deepEqual(countMovements.map(({ countId, warehouseId: warehouse, note, createdAt }) => [countId, warehouse, note, createdAt]),
    Array.from({ length: 4 }, () => ['count-one', warehouseId, 'Июньский пересчёт', now]));
  assert.deepEqual(countMovements.map(({ quantityDelta, quantity, costTotal }) => [quantityDelta, quantity, costTotal]).sort((a, b) => a[0] - b[0]),
    [[-1, 1, 3.15], [1.1, 1.1, 1.27], [1.25, 1.25, 5.15], [3.25, 3.25, 6.66]]);
  const added = countMovements.find(({ productId }) => productId === increase);
  assert.equal(Object.hasOwn(added, 'purchasePriceKopecks'), false);
  assert.throws(() => inventory.returnToSupplier({ receiptId: added.id, operationId: 'return-counted-stock', quantity: 1 }, now),
    { status: 404, code: 'STOCK_SUPPLIER_RECEIPT_NOT_FOUND' });
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM stock_count_lines WHERE count_id = ?').get('count-one').count, 5);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);

  const order = { id: 'count-stock-sale', number: 12, enterprise: 'service', status: 'delivered', total: 10,
    items: [{ id: 'count-stock-line', kind: 'part', approval: 'approved', quantity: 1.1, price: 9.09,
      stockWarehouseId: warehouseId, stockProductId: suppliedCost }] };
  transact(() => inventory.syncOrder(null, order, now, { issueAll: true }));
  assert.equal(order.items[0].stockIssuedCostTotal, 1.27);
  assert.equal(serviceOrderProfit(order), 8.73);
});

test('inventory count guards stale quantities, reservations and malformed documents, with atomic recovery', (t) => {
  const { db, inventory, warehouseId, transact, product, receive, count } = fixture(t);
  const reserved = product('В резерве', 4);
  const other = product('Остаток без цены');
  receive(reserved, 4, 'lot');
  const order = { id: 'order', number: 10, enterprise: 'service', status: 'queued', items: [{ id: 'part', name: 'В резерве',
    stockWarehouseId: warehouseId, stockProductId: reserved, kind: 'part', approval: 'approved', quantity: 2 }] };
  transact(() => inventory.syncOrder(null, order, now));
  const availableLine = { productId: other, expectedQuantity: 0, quantity: 2, unitCost: 0 };
  const reservedLine = { productId: reserved, expectedQuantity: 4, quantity: 2 };
  assert.throws(() => count('stale', [{ ...reservedLine, expectedQuantity: 3 }, availableLine]), { status: 409, code: 'STOCK_COUNT_STALE' });
  assert.throws(() => count('reserved', [{ ...reservedLine, quantity: 1.99 }, availableLine]), { status: 409, code: 'STOCK_COUNT_RESERVED' });
  assert.throws(() => count('no-cost', [{ ...availableLine, unitCost: undefined }]), { status: 400, code: 'STOCK_COUNT_COST_REQUIRED' });
  for (const lines of [[], [availableLine, availableLine], Array(1001).fill(availableLine), [{ ...availableLine, quantity: -0.01 }],
    [{ ...availableLine, quantity: 0.001 }], [{ ...availableLine, expectedQuantity: undefined }]]) {
    assert.throws(() => count('invalid', lines), { status: 400 });
  }
  const before = inventory.getState();
  db.exec(`CREATE TEMP TRIGGER fail_count_line BEFORE INSERT ON stock_count_lines
    BEGIN SELECT RAISE(ABORT, 'fixture aborted'); END`);
  assert.throws(() => count('retry-count', [reservedLine, availableLine]), /fixture aborted/);
  db.exec('DROP TRIGGER fail_count_line');
  assert.deepEqual(inventory.getState(), before);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM stock_counts').get().count, 0);
  assert.deepEqual(count('retry-count', [reservedLine, availableLine]), { id: 'retry-count', created: true, changedCount: 2 });
  assert.deepEqual(count('unchanged', [{ ...availableLine, expectedQuantity: 2 }]), { id: 'unchanged', created: true, changedCount: 0 });
  const balances = new Map(inventory.getState().balances.map((row) => [row.productId, row]));
  assert.equal(balances.get(other).costTotal, 0);
  assert.equal(balances.get(reserved).reservedQuantity, 2);
  assert.equal(balances.get(reserved).availableQuantity, 0);
});
