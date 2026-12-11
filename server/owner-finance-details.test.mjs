import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { readOwnerExpenseDetail, readOwnerOrderDetail } from './owner-finance-details.mjs';

const when = '2026-12-01T22:17:00Z';

function fixture(t) {
  const root = resolve(tmpdir());
  const prefix = 'solve-owner-finance-details-';
  const directory = mkdtempSync(join(root, prefix));
  t.after(() => {
    assert.equal(dirname(directory), root);
    assert.ok(basename(directory).startsWith(prefix));
    rmSync(directory, { recursive: true, force: true });
  });
  const branches = [
    { id: 'service', name: 'Автосервис', enterprise: 'service', status: 'active' },
    { id: 'wash', name: 'Мойка', enterprise: 'wash', status: 'active' },
    { id: 'studio', name: 'Архивная студия', enterprise: 'detailing', status: 'archived' },
    { id: 'planned', name: 'Новый филиал', enterprise: 'service', status: 'active' },
  ];
  const workspaces = {
    branches: (tenantId) => tenantId === 'main'
      ? branches : [{ id: 'foreign', name: 'Чужой филиал', enterprise: 'service', status: 'active' }],
    pathFor: ({ id, tenantId }) => join(directory, `${tenantId}-${id}.sqlite`),
  };
  function seed(id, configure, tenantId = 'main') {
    const database = new DatabaseSync(workspaces.pathFor({ id, tenantId }));
    try {
      database.exec(`
        CREATE TABLE orders(enterprise TEXT, id TEXT, number INTEGER, document TEXT);
        CREATE TABLE expenses(enterprise TEXT, id TEXT, document TEXT);
      `);
      configure(database);
    } finally { database.close(); }
  }
  return {
    seed, path: (id) => workspaces.pathFor({ id, tenantId: 'main' }),
    order: (query) => readOwnerOrderDetail(workspaces, 'main', new URLSearchParams(query)),
    expense: (query) => readOwnerExpenseDetail(workspaces, 'main', new URLSearchParams(query)),
  };
}

function orderRecord(database, enterprise, id, number, document) {
  database.prepare('INSERT INTO orders VALUES (?, ?, ?, ?)').run(enterprise, id, number, JSON.stringify({
    phone: '+71111111111', vin: 'EXAMPLEVIN', plate: 'Е234АА777', internalMemo: 'Частная заметка', ...document,
  }));
}

function expenseRecord(database, id, document) {
  database.prepare('INSERT INTO expenses VALUES (?, ?, ?)').run('service', id, JSON.stringify({
    createdAt: when, amount: 0.5, internalMemo: 'Частная заметка', ...document,
  }));
}

test('order finance details return only the number and line items from the requested branch', (t) => {
  const { seed, order, path } = fixture(t);
  seed('service', (database) => {
    orderRecord(database, 'service', 'same', 101, {
      status: 'closed', clientName: 'Ирина', vehicle: 'Lada', createdAt: when, total: '120.25', paid: '65.10',
      items: [
        { id: 'line', name: 'Работа', kind: 'service', quantity: 1.25, price: '110.07', costPrice: 40, employeeId: 'private-id' },
        { name: 'Запчасть', kind: 'part', stockUnit: 'шт.', unitPrice: 6.30 },
      ],
      payments: [
        { id: 'one', method: 'cash', amount: 60, createdAt: when, actor: { id: 'private-id' } },
        { method: 'card', amount: '10.10' },
        { id: 'voided', method: 'transfer', amount: 100, createdAt: when, voidedAt: '2026-12-03T08:13:00Z' },
      ],
      refunds: [{ id: 'refund', amount: 5, reason: 'Корректировка', method: 'cash', createdAt: when }],
      voidedPayments: [{ id: 'archive', method: 'cash', amount: 500, createdAt: when }],
    });
    orderRecord(database, 'wash', 'wrong-enterprise', 103, { clientName: 'Другой режим' });
  });
  seed('wash', (database) => orderRecord(database, 'wash', 'same', 101, {
    clientName: 'Павел', vehicle: 'Kia', total: 15, items: [{ id: 'wash-line', name: 'Мойка', quantity: 1, price: 15 }],
  }));
  seed('studio', (database) => orderRecord(database, 'service', 'old', 99,
    { clientName: 'Анна', total: 15, payments: [{ amount: 10 }], refunds: [{ amount: 2.15 }] }));
  seed('foreign', (database) => orderRecord(database, 'service', 'foreign-order', 801, { clientName: 'Чужой клиент' }), 'other');
  const before = readFileSync(path('service'));

  const service = order('branch=service&order=same');
  assert.deepEqual(service.branch, { id: 'service', name: 'Автосервис', enterprise: 'service', status: 'active' });
  assert.deepEqual(service.order, {
    id: 'same', number: 101,
    lines: [
      { id: 'line', name: 'Работа', kind: 'service', quantity: 1.25, unit: '', unitPriceKopecks: 11007 },
      { id: 'same:line:1', name: 'Запчасть', kind: 'part', quantity: 1, unit: 'шт.', unitPriceKopecks: 630 },
    ],
  });
  for (const hidden of ['+71111111111', 'EXAMPLEVIN', 'Е234АА777', 'Частная заметка', 'private-id', 'costPrice',
    'Ирина', 'Lada', 'Корректировка', '.sqlite']) {
    assert.equal(JSON.stringify(service).includes(hidden), false);
  }
  assert.deepEqual(order('branch=wash&order=same').order, { id: 'same', number: 101,
    lines: [{ id: 'wash-line', name: 'Мойка', kind: 'service', quantity: 1, unit: '', unitPriceKopecks: 1500 }] });
  const archived = order('branch=studio&order=old');
  assert.equal(archived.branch.status, 'archived');
  assert.deepEqual(archived.order, { id: 'old', number: 99, lines: [] });
  for (const query of ['branch=foreign&order=foreign-order', 'branch=service&order=old', 'branch=service&order=wrong-enterprise',
    'branch=planned&order=same', 'branch=service&order=same%27id']) {
    assert.throws(() => order(query), { status: 404 });
  }
  for (const query of ['order=same', 'branch=service', 'branch=service&branch=wash&order=same', 'branch=service&order=same&order=old']) {
    assert.throws(() => order(query), { status: 400 });
  }
  assert.deepEqual(readFileSync(path('service')), before);
  assert.equal(existsSync(path('planned')), false);
});

test('expense details use the explicit receipt, saved names and historical price instead of the current stock price', (t) => {
  const { seed, expense } = fixture(t);
  seed('service', (database) => {
    database.exec(`
      CREATE TABLE stock_products(id TEXT, name TEXT, purchase_price REAL, unit TEXT);
      CREATE TABLE stock_warehouses(id TEXT, name TEXT);
      CREATE TABLE stock_movements(id TEXT, type TEXT, warehouse_id TEXT, product_id TEXT, units INTEGER,
        cost_cents INTEGER, supplier TEXT, note TEXT, operation_key TEXT);
      INSERT INTO stock_products VALUES ('film', 'Плёнка переименована', 999, 'м');
      INSERT INTO stock_warehouses VALUES ('main', 'Материалы');
    `);
    const stock = database.prepare('INSERT INTO stock_movements VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    stock.run('explicit-price', 'receipt', 'main', 'film', 50, 50, 'Поставщик', 'Первая партия', '{"purchasePrice":0.99}');
    stock.run('derived-price', 'receipt', 'main', 'film', 250, 3075, '', '', '{"purchasePrice":null}');
    stock.run('ambiguous-price', 'receipt', 'main', 'film', 50, 50, '', '', null);
    stock.run('issue', 'issue', 'main', 'film', 100, 800, '', '', '{"purchasePrice":8}');
    expenseRecord(database, 'saved', { name: 'Закупка · Плёнка оригинальная', source: 'inventory_receipt', stockMovementId: 'explicit-price', amountKopecks: 50 });
    expenseRecord(database, 'derived', { name: 'Закупка · Плёнка', stockMovementId: 'derived-price', amount: 30.75 });
    expenseRecord(database, 'ambiguous', { name: 'Закупка · Плёнка', stockMovementId: 'ambiguous-price' });
    expenseRecord(database, 'incorrect-link', { name: 'Закупка · Плёнка', source: 'inventory_receipt', stockMovementId: 'issue' });
    expenseRecord(database, 'settlement', { name: 'Возврат поставщика · Плёнка', source: 'inventory_supplier_return',
      receiptId: 'explicit-price', amountKopecks: -40 });
    expenseRecord(database, 'stock-receipt:derived-price', { name: 'Закупка · Ручная запись' });
  });
  seed('studio', (database) => {
    database.exec(`
      CREATE TABLE stock_products(id TEXT, name TEXT, purchase_price REAL);
      CREATE TABLE stock_movements(id TEXT, type TEXT, warehouse_id TEXT, product_id TEXT, units INTEGER,
        cost_cents INTEGER, supplier TEXT, note TEXT);
      INSERT INTO stock_products VALUES ('film', 'Архивная позиция', 999);
      INSERT INTO stock_movements VALUES ('historical', 'receipt', 'main', 'film', 100, 700, '', '');
    `);
    expenseRecord(database, 'old', { name: 'Материалы', stockMovementId: 'historical', amount: 7 });
  });
  const explicit = expense('branch=service&expense=saved');
  assert.deepEqual(explicit.expense, {
    id: 'saved', name: 'Закупка · Плёнка оригинальная', occurredAt: '2026-12-01T22:17:00.000Z', amountKopecks: 50,
    source: 'inventory_receipt',
    purchase: { productName: 'Плёнка оригинальная', warehouseName: 'Материалы', quantity: 0.5, unit: 'м',
      unitPriceKopecks: 99, supplier: 'Поставщик', note: 'Первая партия' },
  });
  const derived = expense('branch=service&expense=derived').expense;
  assert.equal(derived.purchase.unitPriceKopecks, 1230);
  assert.equal(derived.purchase.quantity, 2.5);
  assert.equal(expense('branch=service&expense=ambiguous').expense.purchase.unitPriceKopecks, null);
  assert.equal(expense('branch=service&expense=incorrect-link').expense.purchase, null);
  const settlement = expense('branch=service&expense=settlement').expense;
  assert.equal(settlement.amountKopecks, -40);
  assert.equal(settlement.purchase, null);
  assert.equal(settlement.originalPurchase.unitPriceKopecks, 99);
  assert.equal(settlement.originalPurchase.supplier, 'Поставщик');
  const manual = expense('branch=service&expense=stock-receipt%3Aderived-price').expense;
  assert.equal(manual.source, 'manual');
  assert.equal(manual.purchase, null);
  const old = expense('branch=studio&expense=old');
  assert.equal(old.branch.enterprise, 'detailing');
  assert.deepEqual(old.expense.purchase, { productName: 'Архивная позиция', warehouseName: '', quantity: 1, unit: '',
    unitPriceKopecks: 700, supplier: '', note: '' });
  assert.equal(JSON.stringify([explicit, derived, old]).includes('Частная заметка'), false);
  assert.throws(() => expense('branch=wash&expense=old'), { status: 404 });
  assert.throws(() => expense('branch=service&expense='), { status: 400 });
});
