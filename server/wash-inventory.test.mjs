import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';
import { correctDeliveredWashServices, RequestError } from './orders.mjs';

test('wash stock receipts price goods and orders reserve, issue and close atomically', async (t) => {
  const workspace = createWorkspace(':memory:', { branchEnterprise: 'wash' });
  const [bay] = workspace.saveWashBoxes({ boxes: [{ name: 'Бокс проверки склада' }] }, 'manager');
  const server = createServer((request, response) => void workspace.handle(request, response,
    new URL(request.url, 'http://localhost'), {
      tenant: true, requireServiceSession: () => {
        const role = request.headers['x-test-role'];
        if (role === 'guest') throw new RequestError(401, 'Войдите в CRM.');
        return { account: { id: 'manager', name: 'Управляющий' }, canEditClosedOrders: role !== 'staff' };
      },
    }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); workspace.close(); });
  const origin = 'http://127.0.0.1:' + server.address().port + '/api';

  async function request(path, status, method = 'GET', body, role = 'manager') {
    const response = await fetch(origin + path, { method, ...(body && {
      body: JSON.stringify({ ...body, enterprise: 'wash' }),
    }), headers: { 'Content-Type': 'application/json', 'X-Test-Role': role } });
    const payload = await response.json();
    assert.equal(response.status, status, JSON.stringify(payload));
    return payload;
  }

  const snapshot = () => request('/state?enterprise=wash', 200);
  const warehouseId = (await snapshot()).inventory.defaultWarehouseId;
  const { vehicleCategories: [{ id: vehicleCategoryId }] } = await request('/catalog/wash-setup', 200, 'PATCH', {
    action: 'class-add', version: 0, name: 'Легковой',
  });
  const service = await request('/catalog/services', 201, 'POST', { vehicleCategoryId, name: 'Мойка', price: 600, duration: 30, repeatable: true });
  const employee = await request('/catalog/employees', 201, 'POST', { name: 'Исполнитель проверки склада' });
  const createdStock = await request('/inventory/products', 201, 'POST',
    { name: 'Шампунь', price: 100, kind: 'consumable', unit: 'л' });
  const product = createdStock.products.find(entry => entry.name === 'Шампунь');
  const receipt = {
    type: 'receipt', operationId: 'wash-receipt', productId: product.id, warehouseId, quantity: 2.5, costPrice: 81.25, salePrice: 125.5,
  };
  const received = await request('/inventory/movements', 201, 'POST', receipt);
  assert.equal(received.products[0].price, 125.5);
  assert.equal(received.movements[0].salePrice, 125.5);
  assert.equal(received.balances[0].quantity, 2.5);
  assert.deepEqual((await snapshot()).expenses, []);

  const stockLine = { stockProductId: product.id, stockWarehouseId: warehouseId, quantity: 1.25, price: 1 };
  const orderBase = { vehicleCategoryId, plate: 'А123ВС 77', items: [{ serviceId: service.id, employeeId: employee.id }, stockLine] };
  const booked = await request('/orders', 201, 'POST', orderBase);
  assert.equal(booked.items[1].price, 125.5);
  assert.equal(booked.items[1].stockReservedQuantity, 1.25);
  assert.equal(booked.total, 756.88);
  const excessive = await request('/orders', 409, 'POST', { ...orderBase, plate: 'В124ВС 77', items: [{ serviceId: service.id }, { ...stockLine, quantity: 1.26 }] });
  assert.equal(excessive.code, 'STOCK_INSUFFICIENT');
  await request('/orders', 400, 'POST', { ...orderBase, plate: 'С124ВС 77', items: [stockLine] });
  assert.equal((await snapshot()).orders.length, 1);

  await request('/inventory/products/' + product.id, 200, 'PATCH', { price: 150 });
  const replay = await request('/inventory/movements', 201, 'POST', receipt);
  assert.equal(replay.products[0].price, 150);
  assert.equal(replay.balances[0].quantity, 2.5);
  assert.equal(replay.movements.filter(entry => entry.type === 'receipt').length, 1);
  assert.deepEqual((await snapshot()).expenses, []);
  await request('/inventory/movements', 409, 'POST', { ...receipt, salePrice: 1 });
  assert.equal((await snapshot()).inventory.products[0].price, 150);

  const orderPath = '/orders/' + booked.id;
  const inWork = await request(orderPath, 200, 'PATCH', { status: 'in_progress', bayId: bay.id });
  assert.equal(inWork.items[1].stockIssuedQuantity, 0);
  const completed = await request(orderPath, 200, 'PATCH', { status: 'ready' });
  assert.equal(completed.items[1].stockIssuedQuantity, 1.25);
  assert.equal(completed.items[1].stockReservedQuantity, 0);
  assert.equal(completed.items[1].stockIssuedCostTotal, 101.57);
  const afterEdit = await request(orderPath, 200, 'PATCH', { notes: 'Проверено' });
  assert.equal(afterEdit.total, booked.total);

  const partial = await request(orderPath + '/payments', 201, 'POST', { amount: 200, method: 'cash', requestId: 'first-payment' });
  assert.equal(partial.status, 'ready');
  const payment = { amount: 556.88, method: 'sbp', requestId: 'final-payment' };
  const closed = await request(orderPath + '/payments', 201, 'POST', payment);
  assert.equal(closed.status, 'delivered');
  assert.ok(closed.deliveredAt);
  assert.deepEqual(await request(orderPath + '/payments', 201, 'POST', payment), closed);
  const issued = (await snapshot()).inventory;
  assert.equal(issued.balances[0].quantity, 1.25);
  assert.equal(issued.movements.filter(entry => entry.type === 'order_issue').length, 1);

  const amendment = orderPath + '/services';
  const history = orderPath + '/corrections?enterprise=wash';
  const [original, originalStock] = closed.items;
  const addedService = await request('/catalog/services', 201, 'POST', {
    vehicleCategoryId, name: 'Дополнительная услуга', price: 75, duration: 10,
  });
  const fields = { expectedUpdatedAt: closed.updatedAt, items: [
    { id: original.id, serviceId: original.serviceId, quantity: 2 },
    { id: 'new-service', serviceId: addedService.id, quantity: 1 },
  ] };
  await request(amendment, 401, 'PATCH', fields, 'guest');
  await request(amendment, 403, 'PATCH', fields, 'staff');
  await request(history, 403, 'GET', undefined, 'staff');
  await request(amendment, 400, 'PATCH', { ...fields, employeeId: 'changed' });
  await request(amendment, 400, 'PATCH', { ...fields, items: [{ ...fields.items[0], employeeId: 'changed' }] });
  await request(amendment, 400, 'PATCH', { ...fields, items: [{ id: originalStock.id, serviceId: service.id, quantity: 1 }] });
  await request(amendment, 400, 'PATCH', { ...fields, items: [{ id: 'replacement-id', serviceId: service.id, quantity: 1 }] });
  assert.equal((await request(amendment, 409, 'PATCH', { ...fields, expectedUpdatedAt: completed.updatedAt })).code, 'ORDER_VERSION_CHANGED');
  const corrected = await request(amendment, 200, 'PATCH', fields);
  assert.deepEqual(corrected, {
    ...closed, updatedAt: corrected.updatedAt, postDeliveryEditedAt: corrected.updatedAt,
    postDeliveryEmployeeIds: [employee.id], total: 1431.88,
    items: [{ ...original, quantity: 2 }, originalStock, {
      id: 'new-service', serviceId: addedService.id, name: addedService.name, price: 75, duration: 10,
      repeatable: false, quantity: 1, kind: 'service', approval: 'approved', employeeId: null,
    }],
  });
  assert.deepEqual(await request(amendment, 200, 'PATCH', { ...fields, expectedUpdatedAt: corrected.updatedAt }), corrected);
  assert.deepEqual((await snapshot()).inventory, issued);
  const reduced = await request(amendment, 200, 'PATCH', { expectedUpdatedAt: corrected.updatedAt, items: [] });
  assert.equal(reduced.total, 156.88);
  assert.equal(reduced.paid, closed.paid);
  assert.deepEqual(reduced.items, [originalStock]);
  assert.deepEqual(reduced.postDeliveryEmployeeIds, [employee.id]);
  const methodCorrection = await request(orderPath + '/payments/' + closed.payments[0].id, 200, 'PATCH', {
    expectedUpdatedAt: reduced.updatedAt, method: 'transfer',
  });
  assert.equal(methodCorrection.postDeliveryEditedAt, methodCorrection.updatedAt);
  const events = await request(history, 200);
  assert.equal(events.length, 3);
  assert.deepEqual(events[0].details, {
    paymentId: closed.payments[0].id, previousMethod: 'cash', method: 'transfer', amount: 200,
    actor: closed.payments[0].actor,
  });
  assert.deepEqual(events[2].details, {
    actor: closed.payments[0].actor, previousTotal: closed.total, total: corrected.total, changes: [
      { kind: 'changed', name: original.name, before: { quantity: 1, price: 600 }, after: { quantity: 2, price: 600 } },
      { kind: 'added', name: addedService.name, after: { quantity: 1, price: 75 } },
    ],
  });
  assert.deepEqual((await snapshot()).inventory, issued);
});

test('a legacy fixed wash discount survives an empty service correction', () => {
  const service = { id: 'tariff', name: 'Мойка', vehicleCategoryId: 'class', price: 500, duration: 20 };
  const catalog = { services: [service] };
  const previous = {
    enterprise: 'wash', status: 'closed', vehicleCategoryId: 'class', employeeId: 'existing',
    discount: 150, total: 350, paid: 350, items: [{ ...service, id: 'legacy', quantity: 1 }],
  };
  const { order: removed } = correctDeliveredWashServices(previous, [], catalog, 'after-removal');
  assert.deepEqual([removed.total, removed.discount, removed.washLegacyDiscount, removed.paid], [0, 0, 150, 350]);
  const { order: restored } = correctDeliveredWashServices(removed, [{ id: 'new', serviceId: service.id, quantity: 1 }], catalog, 'after-add');
  assert.deepEqual([restored.total, restored.discount, restored.washLegacyDiscount], [350, 150, undefined]);
  assert.equal(restored.employeeId, 'existing');
  assert.equal(restored.items[0].employeeId, null);
});
