import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { serviceOrderProfit } from '../src/crm/orderProfit.js';
import { createWorkspace } from './crm-workspace.mjs';

test('service inventory protects reservations, issues stock once, and journals supplier orders', async (t) => {
  const workspace = createWorkspace(':memory:');
  const server = createServer((request, response) => {
    void workspace.handle(request, response, new URL(request.url, 'http://localhost'), {
      requireServiceSession: () => ({ account: { role: 'client' } }),
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    workspace.close();
  });

  async function request(path, method = 'GET', body) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  }

  async function expect(path, method, body, status) {
    const result = await request(path, method, body);
    assert.equal(result.status, status, JSON.stringify(result.data));
    return result.data;
  }

  const original = await expect('/state?enterprise=service', 'GET', null, 200);
  const employee = await expect('/catalog/employees', 'POST', { enterprise: 'service', name: 'Исполнитель работ' }, 201);
  const startWork = { enterprise: 'service', status: 'in_progress', bayId: original.bays[0].id, employeeId: employee.id };
  const main = original.inventory.warehouses[0].id;
  assert.equal(original.inventory.defaultWarehouseId, main);
  const { warehouses } = await expect('/inventory/warehouses', 'POST', { name: 'Запасной склад' }, 201);
  const alternate = warehouses[1].id;
  const selected = await expect(`/inventory/warehouses/${alternate}`, 'PATCH', { makeDefault: true }, 200);
  assert.equal(selected.defaultWarehouseId, alternate);
  await expect(`/inventory/warehouses/${alternate}`, 'PATCH', { name: 'Дополнительный склад' }, 200);
  const { products: [product] } = await expect('/inventory/products', 'POST', {
    name: 'Тормозные колодки', sku: 'BP-400', kind: 'part', price: 300, costPrice: 10.01, unit: 'компл.',
  }, 201);
  assert.deepEqual([product.costPrice, product.unit], [10.01, 'компл.']);
  const source = { warehouseId: main, productId: product.id };
  const receipt = { ...source, type: 'receipt', quantity: 3, operationId: 'receipt-1' };
  await expect('/inventory/movements', 'POST', receipt, 201);
  await expect(`/inventory/products/${product.id}`, 'PATCH', { costPrice: 99 }, 200);
  const duplicate = await expect('/inventory/movements', 'POST', receipt, 201);
  assert.equal(duplicate.movements.length, 1);
  await expect('/inventory/movements', 'POST', { ...receipt, quantity: 4 }, 409);
  await expect(`/inventory/products/${product.id}`, 'PATCH', { unit: 'шт.' }, 409);
  await expect('/inventory/movements', 'POST', { ...receipt, quantity: 2, costPrice: 10.02, operationId: 'receipt-2' }, 201);
  const transfer = await expect('/inventory/movements', 'POST', {
    ...source, type: 'transfer', quantity: 2, toWarehouseId: alternate,
  }, 201);
  const destinationStock = transfer.balances.find(({ warehouseId }) => warehouseId === alternate);
  assert.deepEqual([destinationStock.quantity, destinationStock.costTotal], [2, 20.03]);

  const item = {
    kind: 'part', name: product.name, price: product.price, stockProductId: product.id, stockWarehouseId: alternate, quantity: 2,
    costPrice: 1, stockCostTotal: 2,
  };
  const order = await expect('/orders', 'POST', { enterprise: 'service', plate: 'А123ВС777', items: [item] }, 201);
  assert.equal(order.items[0].stockCostTotal, 20.03);
  assert.equal(order.items[0].stockUnit, 'компл.');
  assert.equal(order.items[0].stockIssuedQuantity, 0);
  assert.equal(order.items[0].stockReservedQuantity, 2);
  assert.equal(order.estimateHistory[0].items[0].stockCostTotal, 20.03);
  assert.equal(serviceOrderProfit(order), 579.97);
  const orderPath = `/orders/${order.id}`;
  const retry = await expect(orderPath, 'PATCH', { enterprise: 'service', items: order.items }, 200);
  assert.equal(retry.estimateHistory.length, 1);
  const reservedStock = (await expect('/state?enterprise=service', 'GET', null, 200)).inventory
    .balances.find(({ warehouseId }) => warehouseId === alternate);
  assert.deepEqual([reservedStock.quantity, reservedStock.reservedQuantity, reservedStock.availableQuantity], [2, 2, 0]);
  await expect('/inventory/movements', 'POST', { ...source, warehouseId: alternate, type: 'issue', quantity: 1 }, 409);
  const conflict = await expect('/orders', 'POST', { enterprise: 'service', plate: 'Е456КМ777', items: [item] }, 409);
  assert.equal(conflict.code, 'STOCK_INSUFFICIENT');
  await expect(orderPath, 'PATCH', { enterprise: 'service', items: [{ ...order.items[0], quantity: 3 }] }, 409);

  const issue = { itemId: order.items[0].id };
  await expect(orderPath + '/stock-issue', 'PATCH', issue, 409);
  await expect(orderPath, 'PATCH', startWork, 200);
  const incomplete = await expect(orderPath, 'PATCH', { enterprise: 'service', status: 'ready' }, 409);
  assert.equal(incomplete.code, 'STOCK_NOT_ISSUED');
  assert.deepEqual(incomplete.action, { field: 'stock', itemIds: [order.items[0].id] });
  const issued = await expect(orderPath + '/stock-issue', 'PATCH', issue, 200);
  assert.deepEqual([issued.items[0].stockIssuedQuantity, issued.items[0].stockReservedQuantity], [2, 0]);
  await expect(orderPath + '/stock-issue', 'PATCH', issue, 200);

  // A pre-reservation document already has an issue movement and a real cost snapshot.
  const legacyLine = { ...issued.items[0] };
  delete legacyLine.stockIssuedQuantity;
  delete legacyLine.stockIssuedCostTotal;
  delete legacyLine.stockReservedQuantity;
  workspace.db.prepare('UPDATE orders SET document = ? WHERE enterprise = ? AND id = ?')
    .run(JSON.stringify({ ...issued, items: [legacyLine] }), 'service', issued.id);
  await expect(orderPath + '/stock-issue', 'PATCH', issue, 200);

  const reduced = await expect(orderPath, 'PATCH', {
    enterprise: 'service', items: [{ ...order.items[0], quantity: 1 }],
  }, 200);
  assert.equal(reduced.items[0].stockCostTotal, 10.02);
  await expect(orderPath, 'PATCH', { enterprise: 'service', status: 'cancelled' }, 200);
  const service = await expect('/state?enterprise=service', 'GET', null, 200);
  assert.equal(service.inventory.defaultWarehouseId, alternate);
  const purchaseExpenses = service.expenses.filter(({ source }) => source === 'inventory_receipt');
  assert.deepEqual(purchaseExpenses.map(({ stockMovementId, amountKopecks }) => [stockMovementId, amountKopecks]),
    [['receipt-2', 2004], ['receipt-1', 3003]]);
  for (const expense of purchaseExpenses) {
    assert.equal(expense.name, 'Закупка · ' + product.name);
    assert.equal(expense.createdAt, service.inventory.movements.find(({ id }) => id === expense.stockMovementId).createdAt);
  }
  const returned = service.inventory.balances.find(({ warehouseId }) => warehouseId === alternate);
  assert.deepEqual([returned.quantity, returned.costTotal], [2, 20.03]);
  assert.deepEqual(service.inventory.movements.filter(({ orderNumber }) => orderNumber === order.number)
    .filter(({ type }) => ['order_return', 'order_issue'].includes(type))
    .map(({ type, costTotal }) => [type, costTotal]), [['order_return', 10.02], ['order_return', 10.01], ['order_issue', 20.03]]);
  assert.equal(service.orders.length, 1);

  const concurrent = await Promise.all(['К123НА777', 'К124НА777'].map((plate) => request('/orders', 'POST', {
    enterprise: 'service', plate, items: [item],
  })));
  assert.deepEqual(concurrent.map(({ status }) => status).sort(), [201, 409]);
  const reservedOrder = concurrent.find(({ status }) => status === 201).data;
  // A legacy-shaped document can still have an actual reservation in the inventory ledger.
  const legacyReserved = { ...reservedOrder.items[0] };
  delete legacyReserved.stockIssuedQuantity;
  delete legacyReserved.stockIssuedCostTotal;
  delete legacyReserved.stockReservedQuantity;
  workspace.db.prepare('UPDATE orders SET document = ? WHERE enterprise = ? AND id = ?')
    .run(JSON.stringify({ ...reservedOrder, items: [legacyReserved] }), 'service', reservedOrder.id);
  await expect(`/orders/${reservedOrder.id}`, 'PATCH', { enterprise: 'service', status: 'cancelled' }, 200);
  const releasedStock = (await expect('/state?enterprise=service', 'GET', null, 200)).inventory;
  assert.equal(releasedStock.balances.find(({ warehouseId }) => warehouseId === alternate).availableQuantity, 2);
  assert.deepEqual(releasedStock.movements.filter(({ orderId }) => orderId === reservedOrder.id)
    .map(({ type }) => type), ['order_release', 'order_reserve']);

  const supplier = await expect('/organizations', 'POST', { name: 'Внешний склад', kinds: ['supplier'] }, 201);
  const procurement = {
    kind: 'part', name: 'Бампер под заказ', price: 1000, quantity: 2, costPrice: 500,
    supplierId: supplier.id, procurementStatus: 'ordered', procurementEta: '2027-02-28',
  };
  await expect('/orders', 'POST', { enterprise: 'service', plate: 'Т666ТА777', items: [{ ...procurement, procurementEta: '2027-02-29' }] }, 400);
  let incoming = await expect('/orders', 'POST', { enterprise: 'service', plate: 'Т666ТА777', items: [procurement] }, 201);
  const incomingPath = `/orders/${incoming.id}`;
  assert.ok(incoming.items[0].procurementOrderedAt);
  assert.equal(incoming.items[0].supplier, supplier.name);
  await expect(incomingPath, 'PATCH', { enterprise: 'service', items: [{ ...incoming.items[0], procurementStatus: 'issued' }] }, 409);
  await expect(incomingPath, 'PATCH', { enterprise: 'service', items: [{ ...incoming.items[0], procurementStatus: 'received', costPrice: null }] }, 400);
  incoming = await expect(incomingPath, 'PATCH', startWork, 200);
  const undeliveredPurchase = await expect(incomingPath, 'PATCH', { enterprise: 'service', status: 'ready' }, 409);
  assert.equal(undeliveredPurchase.code, 'PROCUREMENT_NOT_ISSUED');
  assert.match(undeliveredPurchase.error, /Поставка ещё не получена/);
  incoming = await expect(incomingPath, 'PATCH', {
    enterprise: 'service', items: [{ ...incoming.items[0], procurementStatus: 'received', costPrice: 550 }],
  }, 200);
  const incompletePurchase = await expect(incomingPath, 'PATCH', { enterprise: 'service', status: 'ready' }, 409);
  assert.equal(incompletePurchase.code, 'PROCUREMENT_NOT_ISSUED');
  assert.match(incompletePurchase.error, /Выдать в работу/);
  assert.deepEqual(incompletePurchase.action, { field: 'procurement', itemIds: [incoming.items[0].id] });
  incoming = await expect(incomingPath, 'PATCH', {
    enterprise: 'service', items: [{ ...incoming.items[0], procurementStatus: 'issued' }],
  }, 200);
  assert.equal(serviceOrderProfit(incoming), 900);
  await expect(incomingPath, 'PATCH', { enterprise: 'service', status: 'ready' }, 200);
  const logged = (await expect('/state?enterprise=service', 'GET', null, 200)).inventory.procurements;
  assert.deepEqual(logged.map(({ status, costPrice }) => [status, costPrice]), [['issued', 550], ['received', 550], ['ordered', 500]]);
  assert.ok(logged.every(({ orderId, orderItemId }) => orderId === incoming.id && orderItemId === incoming.items[0].id));

  const ready = await expect(incomingPath + '/current', 'GET', null, 200);
  const newReadyStock = await expect(incomingPath, 'PATCH', {
    enterprise: 'service', items: [...ready.items, { ...item, id: 'new-ready-stock', quantity: 1 }],
  }, 409);
  assert.equal(newReadyStock.code, 'STOCK_NOT_ISSUED');
  assert.match(newReadyStock.error, /Верните наряд в работу/);
  assert.deepEqual(newReadyStock.action, { field: 'stock', itemIds: ['new-ready-stock'] });
  for (const procurementStatus of ['ordered', 'received']) {
    const newReadyPurchase = await expect(incomingPath, 'PATCH', {
      enterprise: 'service', items: [...ready.items, { ...procurement, id: 'new-ready-purchase', procurementStatus }],
    }, 409);
    assert.equal(newReadyPurchase.code, 'PROCUREMENT_NOT_ISSUED');
    assert.match(newReadyPurchase.error, /Верните наряд в работу/);
    assert.deepEqual(newReadyPurchase.action, { field: 'procurement', itemIds: ['new-ready-purchase'] });
  }
  assert.deepEqual(await expect(incomingPath + '/current', 'GET', null, 200), ready);

  const standard = { id: 'inspection', kind: 'service', name: 'Диагностика', price: 600 };
  const confirmed = { ...item, id: 'confirmed-stock', stockWarehouseId: main, quantity: 1,
    approvedBy: 'Клиент', approvalReason: 'Замена колодок после диагностики' };
  const billingOrder = await expect('/orders', 'POST', { enterprise: 'service', plate: 'Е678КМ777', items: [standard, confirmed] }, 201);
  const billingPath = '/orders/' + billingOrder.id;
  const started = await expect(billingPath, 'PATCH', startWork, 200);
  const updatedQuantity = await expect(billingPath, 'PATCH', { enterprise: 'service', expectedUpdatedAt: started.updatedAt,
    items: [standard, { ...confirmed, quantity: 2, confirmApproval: true }],
  }, 200);
  const confirmedStock = (expectedUpdatedAt) => ({ itemId: confirmed.id, expectedUpdatedAt });
  const staleIssue = await expect(billingPath + '/stock-issue', 'PATCH', confirmedStock(started.updatedAt), 409);
  assert.equal(staleIssue.code, 'ORDER_VERSION_CHANGED');
  const nowIssued = await expect(billingPath + '/stock-issue', 'PATCH', confirmedStock(updatedQuantity.updatedAt), 200);
  assert.equal(nowIssued.items[1].stockIssuedQuantity, 2);
  assert.deepEqual(await expect(billingPath + '/stock-issue', 'PATCH', confirmedStock(updatedQuantity.updatedAt), 200), nowIssued);
  const readyWithIssued = await expect(billingPath, 'PATCH', { enterprise: 'service', status: 'ready' }, 200);
  const increasedReady = await expect(billingPath, 'PATCH', { enterprise: 'service', expectedUpdatedAt: readyWithIssued.updatedAt,
    items: [standard, { ...confirmed, quantity: 3, confirmApproval: true }],
  }, 409);
  assert.equal(increasedReady.code, 'STOCK_NOT_ISSUED');
  assert.deepEqual(increasedReady.action, { field: 'stock', itemIds: [confirmed.id] });
  await expect(billingPath, 'PATCH', { enterprise: 'service', status: 'in_progress' }, 200);
  const repriced = await expect(billingPath, 'PATCH', { enterprise: 'service',
    items: [standard, { ...nowIssued.items[1], price: 500 }],
  }, 200);
  const orderStockMovements = async () => (await expect('/state?enterprise=service', 'GET', null, 200)).inventory
    .movements.filter(({ orderId, type }) => orderId === billingOrder.id && ['order_issue', 'order_return'].includes(type))
    .map(({ type, quantity }) => [type, quantity]);
  assert.deepEqual([repriced.items[1].approval, repriced.items[1].stockIssuedQuantity], ['pending', 2]);
  assert.deepEqual(await orderStockMovements(), [['order_issue', 2]]);
  const declined = await expect(billingPath, 'PATCH', { enterprise: 'service',
    items: [standard, { ...repriced.items[1], approval: 'declined' }],
  }, 200);
  assert.equal(declined.items[1].stockIssuedQuantity, 2);
  await expect(billingPath, 'PATCH', { enterprise: 'service', items: [standard] }, 200);
  assert.deepEqual(await orderStockMovements(), [['order_return', 2], ['order_issue', 2]]);

  const legacyStock = { ...item, quantity: 1 };
  const legacy = await expect('/orders', 'POST', { enterprise: 'service', plate: 'Т667ТА777',
    items: [standard, { ...legacyStock, id: 'first-stock' }, { ...legacyStock, id: 'second-stock' },
      { ...procurement, id: 'old-purchase' }],
  }, 201);
  const legacyPath = '/orders/' + legacy.id;
  workspace.db.prepare('UPDATE orders SET document = ? WHERE enterprise = ? AND id = ?')
    .run(JSON.stringify({ ...legacy, status: 'ready', completedAt: legacy.updatedAt }), 'service', legacy.id);
  const fulfillFirst = await expect(legacyPath + '/stock-issue', 'PATCH', { itemId: 'first-stock', expectedUpdatedAt: legacy.updatedAt }, 200);
  assert.equal(fulfillFirst.items[2].stockReservedQuantity, 1);
  const markReceived = await expect(legacyPath, 'PATCH', { enterprise: 'service',
    items: fulfillFirst.items.map((row) => row.id === 'old-purchase' ? { ...row, procurementStatus: 'received' } : row),
  }, 200);
  const markIssued = await expect(legacyPath, 'PATCH', { enterprise: 'service',
    items: markReceived.items.map((row) => row.id === 'old-purchase' ? { ...row, procurementStatus: 'issued' } : row),
  }, 200);
  await expect(legacyPath + '/stock-issue', 'PATCH', { itemId: 'second-stock', expectedUpdatedAt: markIssued.updatedAt }, 200);
  await expect(legacyPath, 'PATCH', { enterprise: 'service', status: 'delivered' }, 200);

  const wash = await expect('/state?enterprise=wash', 'GET', null, 200);
  assert.equal(wash.inventory, undefined);
});

test('a receipt and its purchase expense commit together and retain exact cents beyond the manual expense limit', async (t) => {
  const workspace = createWorkspace(':memory:', { branchEnterprise: 'detailing' });
  const server = createServer((request, response) => {
    void workspace.handle(request, response, new URL(request.url, 'http://localhost'), {
      requireServiceSession: () => ({ account: { id: 'manager-fixture', name: 'Управляющий' } }),
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((close) => server.close(close));
    workspace.close();
  });
  async function expect(path, status, body) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }
  const { inventory: { defaultWarehouseId: warehouseId } } = await expect('/state', 200);
  const { products: [product] } = await expect('/inventory/products', 201, {
    name: 'Плёнка', price: 99_000_000, costPrice: 90_000_000.01,
  });
  const receipt = { warehouseId, productId: product.id, quantity: 999_999.49, type: 'receipt', operationId: 'film-receipt' };
  workspace.db.exec(`
    CREATE TEMP TRIGGER reject_test_expense BEFORE INSERT ON expenses
    BEGIN SELECT RAISE(ABORT, 'fixture expense failure'); END
  `);
  await expect('/inventory/movements', 500, receipt);
  assert.equal(workspace.db.prepare('SELECT COUNT(*) AS count FROM stock_movements').get().count, 0);
  assert.equal(workspace.db.prepare('SELECT COUNT(*) AS count FROM stock_balances').get().count, 0);
  workspace.db.exec('DROP TRIGGER reject_test_expense');

  await Promise.all([expect('/inventory/movements', 201, receipt), expect('/inventory/movements', 201, receipt)]);
  const { expenses } = await expect('/state', 200);
  const [expense] = expenses;
  assert.equal(expenses.length, 1);
  assert.equal(expense.amountKopecks, 8_999_995_410_999_999);
  assert.notEqual(Math.round(expense.amount * 100), expense.amountKopecks);
  const movement = workspace.db.prepare('SELECT cost_cents, created_at FROM stock_movements WHERE id = ?').get(receipt.operationId);
  assert.equal(expense.stockMovementId, receipt.operationId);
  assert.equal(expense.amountKopecks, movement.cost_cents);
  assert.equal(expense.createdAt, movement.created_at);
  const events = workspace.db.prepare("SELECT details FROM audit_log WHERE entity_id = ? AND event = 'expense.created'").all(expense.id);
  assert.equal(events.length, 1);
  assert.equal(JSON.parse(events[0].details).actor.id, 'manager-fixture');

  const legacyReceipt = { ...receipt, quantity: 0.01, costPrice: 1, operationId: 'legacy-film-receipt' };
  await expect('/inventory/movements', 201, legacyReceipt);
  workspace.db.prepare('DELETE FROM expenses WHERE enterprise = ? AND id = ?').run('service', 'stock-receipt:legacy-film-receipt');
  await expect('/inventory/movements', 201, legacyReceipt);
  assert.deepEqual((await expect('/state', 200)).expenses, expenses);
});

test('inventory deletes unused records and keeps links from stock history, archived orders and drafts', async (t) => {
  const workspace = createWorkspace(':memory:');
  const server = createServer((request, response) => {
    void workspace.handle(request, response, new URL(request.url, 'http://localhost'), {
      requireServiceSession: () => ({ account: { role: 'client' } }),
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    workspace.close();
  });

  async function expect(path, method, fields, status) {
    const deleting = method === 'DELETE';
    const query = deleting ? '?enterprise=service' : '';
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}${query}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: deleting ? undefined : JSON.stringify({ enterprise: 'service', ...fields }),
    });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }

  async function createPair(name) {
    const { warehouses, defaultWarehouseId } = await expect('/inventory/warehouses', 'POST', { name }, 201);
    const { products } = await expect('/inventory/products', 'POST', { name, price: 250 }, 201);
    return { warehouseId: warehouses.at(-1).id, productId: products.at(-1).id, defaultWarehouseId };
  }

  const unused = await createPair('Без связей');
  const productPath = (id) => `/inventory/products/${id}`;
  const warehousePath = (id) => `/inventory/warehouses/${id}`;
  assert.equal((await expect(warehousePath(unused.defaultWarehouseId), 'DELETE', {}, 409)).code, 'STOCK_DEFAULT_WAREHOUSE');
  assert.equal((await expect(productPath(unused.productId), 'DELETE', {}, 200)).products.length, 0);
  const state = await expect(warehousePath(unused.warehouseId), 'DELETE', {}, 200);
  assert.deepEqual(state.warehouses.map(({ id }) => id), [unused.defaultWarehouseId]);

  const { warehouseId, productId } = await createPair('С зависимостями');
  const items = [{ stockWarehouseId: warehouseId, stockProductId: productId }];
  const now = new Date().toISOString();
  async function expectInUse() {
    assert.equal((await expect(productPath(productId), 'DELETE', {}, 409)).code, 'STOCK_PRODUCT_IN_USE');
    assert.equal((await expect(warehousePath(warehouseId), 'DELETE', {}, 409)).code, 'STOCK_WAREHOUSE_IN_USE');
  }

  workspace.db.prepare(`INSERT INTO service_order_drafts (account_id, id, saved_at, form) VALUES (?, ?, ?, ?)`)
    .run('test-account', 'stock-draft', now, JSON.stringify({ items }));
  await expectInUse();
  workspace.db.prepare(`DELETE FROM service_order_drafts WHERE id = 'stock-draft'`).run();

  workspace.db.prepare(`INSERT INTO orders (enterprise, id, number, document) VALUES ('service', ?, ?, ?)`)
    .run('historical-stock', 200, JSON.stringify({ items: [], estimateHistory: [{ items }] }));
  await expectInUse();
  workspace.db.prepare(`DELETE FROM orders WHERE id = 'historical-stock'`).run();

  workspace.db.prepare(`INSERT INTO service_deleted_orders (id, number, document, deleted_at) VALUES (?, ?, ?, ?)`)
    .run('archived-stock', 201, JSON.stringify({ items }), now);
  await expectInUse();
  workspace.db.prepare(`DELETE FROM service_deleted_orders WHERE id = 'archived-stock'`).run();

  workspace.db.prepare('INSERT INTO service_document_versions (id, order_id, type, created_at, snapshot) VALUES (?, ?, ?, ?, ?)')
    .run('stock-document', 'historical-stock', 'act', now, JSON.stringify({ order: { items } }));
  await expectInUse();
  workspace.db.prepare(`DELETE FROM service_document_versions WHERE id = 'stock-document'`).run();

  await expect('/inventory/movements', 'POST', { type: 'receipt', warehouseId, productId, quantity: 1, costPrice: 100 }, 201);
  const issued = await expect('/inventory/movements', 'POST', { type: 'issue', warehouseId, productId, quantity: 1 }, 201);
  assert.equal(issued.balances.length, 0);
  assert.equal(issued.movements.length, 2);
  await expectInUse();
});
