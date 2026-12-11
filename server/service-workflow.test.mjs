import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { serviceOrderMargins } from '../src/crm/orderProfit.js';
import { createWorkspace } from './crm-workspace.mjs';

test('service order approvals, photo evidence, buyer details and margin share the saved order', async (t) => {
  const workspace = createWorkspace(':memory:');
  const session = { account: { role: 'client' }, edits: new Map(), canEditClosedOrders: true };
  const server = createServer((request, response) => {
    void workspace.handle(request, response, new URL(request.url, 'http://localhost'), {
      requireServiceSession: () => session,
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    workspace.close();
  });

  const base = `http://127.0.0.1:${server.address().port}/api`;
  async function expect(path, method, body, status = 200) {
    const response = await fetch(base + path, {
      method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }

  const { inventory } = await expect('/state?enterprise=service', 'GET');
  const bodyPart = await expect('/catalog/body-parts', 'POST', { enterprise: 'service', name: 'Крыло' }, 201);
  const customer = await expect('/organizations', 'POST', {
    name: 'ООО Тестовый автопарк', inn: '1234567890', kpp: '123401001', address: 'Тестовый адрес', kinds: ['customer'],
  }, 201);
  const supplier = await expect('/organizations', 'POST', { name: 'Поставщик испытаний', kinds: ['supplier'] }, 201);
  const [found] = await expect('/organizations/lookup?inn=1234567890', 'GET');
  assert.equal(found.id, customer.id);
  for (const plate of ['А101АА777', 'А102АА777']) {
    const saved = await expect('/clients', 'POST', { name: 'Водитель автопарка', plate }, 201);
    await expect(`/clients/${saved.id}`, 'PATCH', { organizationId: customer.id });
  }
  const linked = await expect('/state?enterprise=service', 'GET');
  assert.equal(linked.clients.filter(({ organizationId }) => organizationId === customer.id).length, 2);
  const { products: [product] } = await expect('/inventory/products', 'POST', {
    name: 'Тестовая запчасть', sku: 'TEST-01', price: 600,
  }, 201);
  const receipt = await expect('/inventory/movements', 'POST', {
    type: 'receipt', warehouseId: inventory.defaultWarehouseId, productId: product.id, quantity: 2, costPrice: 300, supplierId: supplier.id,
  }, 201);
  assert.equal(receipt.movements[0].supplierId, supplier.id);
  assert.equal(receipt.movements[0].supplier, supplier.name);

  await t.test('deletes only organizations without order, client, draft or stock associations', async () => {
    const partyPath = (id) => `/organizations/${id}`;
    const unused = await expect('/organizations', 'POST', { name: 'Организация без связей' }, 201);
    assert.deepEqual(await expect(partyPath(unused.id), 'DELETE'), { id: unused.id });
    await expect(partyPath(unused.id), 'DELETE', undefined, 404);
    assert.equal((await expect('/state?enterprise=service', 'GET')).organizations.some(({ id }) => id === unused.id), false);

    async function expectInUse(party) {
      assert.equal((await expect(partyPath(party.id), 'DELETE', undefined, 409)).code, 'ORGANIZATION_IN_USE');
    }
    await expectInUse(customer);
    await expectInUse(supplier);

    const activeParty = await expect('/organizations', 'POST', { name: 'Заказчик с нарядом' }, 201);
    const active = await expect('/orders', 'POST', { enterprise: 'service', organizationId: activeParty.id,
      plate: 'А177АА777', items: [{ name: 'Осмотр', price: 250 }] }, 201);
    await expectInUse(activeParty);
    workspace.db.prepare(`INSERT INTO service_deleted_orders (id, number, document, deleted_at) VALUES (?, ?, ?, ?)`)
      .run(active.id, active.number, JSON.stringify(active), active.updatedAt);
    workspace.db.prepare(`DELETE FROM orders WHERE enterprise = 'service' AND id = ?`).run(active.id);
    await expectInUse(activeParty);

    const draftParty = await expect('/organizations', 'POST', { name: 'Поставщик в черновике', kinds: ['supplier'] }, 201);
    const now = new Date().toISOString();
    workspace.db.prepare(`INSERT INTO service_order_drafts (account_id, id, saved_at, form) VALUES (?, ?, ?, ?)`)
      .run('test-account', 'supplier-draft', now, JSON.stringify({ items: [{ supplierId: draftParty.id }] }));
    await expectInUse(draftParty);
    workspace.db.prepare(`DELETE FROM service_order_drafts WHERE id = 'supplier-draft'`).run();
    assert.deepEqual(await expect(partyPath(draftParty.id), 'DELETE'), { id: draftParty.id });

    const procurementParty = await expect('/organizations', 'POST', { name: 'Поставщик из истории закупок', kinds: ['supplier'] }, 201);
    workspace.db.prepare(`INSERT INTO service_procurement_log (id, order_id, order_number, item_id, item_name, status, event,
      supplier, supplier_id, quantity, sale_price, created_at) VALUES ('supplier-history', ?, ?, 'part', 'Запчасть', 'ordered',
      'status', ?, ?, 1, 200, ?)`)
      .run(active.id, active.number, procurementParty.name, procurementParty.id, now);
    await expectInUse(procurementParty);
  });

  const vin = 'WBAAA12345ZY12345';
  const employee = await expect('/catalog/employees', 'POST', { enterprise: 'service', name: 'Исполнитель работ' }, 201);
  const order = await expect('/orders', 'POST', { enterprise: 'service', plate: 'А101АА777', organizationId: customer.id,
    bayId: linked.bays[0].id, employeeId: employee.id,
    vin: vin.toLowerCase(), vehicle: 'BMW 530i', productionYear: 2019,
    discountMode: 'percent', discountValue: 10, pieceworkCost: 120, contractorCost: 80,
    items: [{ name: 'Диагностика', price: 1000, costPrice: 100 }],
  }, 201);
  assert.deepEqual([order.vin, order.vehicle, order.productionYear], [vin, 'BMW 530i', 2019]);
  await expect(`/vehicles/vin/${vin}`, 'GET', undefined, 404);
  assert.equal(order.clientOrganization.name, customer.name);
  const orderPath = `/orders/${order.id}`;
  await expect(`/organizations/${customer.id}`, 'PATCH', { name: 'Автопарк после переименования' });
  const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCuoAAAAASUVORK5CYII=';
  const photo = await expect(orderPath + '/photos', 'POST', {
    name: 'Дефект.png', stage: 'repair', bodyPartId: bodyPart.id, base64: image,
  }, 201);
  const bytes = await fetch(base + orderPath + '/photos/' + photo.id);
  assert.equal(bytes.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await bytes.arrayBuffer()).toString('base64'), image);
  const historicPreview = await fetch(base + orderPath + '/photos/' + photo.id + '?preview=1');
  assert.equal(historicPreview.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await historicPreview.arrayBuffer()).toString('base64'), image);
  const replacement = {
    name: product.name, price: 600, kind: 'part', stockProductId: product.id, stockWarehouseId: inventory.defaultWarehouseId,
    approval: 'pending', approvalReason: 'Дефект после разборки', approvalPhotoId: photo.id,
  };
  const pending = await expect(orderPath, 'PATCH', { enterprise: 'service', items: [order.items[0], replacement] });
  assert.equal(pending.total, 900);
  assert.equal(pending.items[1].approval, 'pending');
  assert.equal(pending.clientOrganization.name, customer.name);
  assert.equal((await expect('/state?enterprise=service', 'GET')).inventory.balances[0].quantity, 2);
  const refreshed = await expect(orderPath, 'PATCH', { enterprise: 'service', notes: 'Проверка во время ожидания.' });
  assert.equal(refreshed.items[1].approval, 'pending');
  const incompleteApproval = await expect(orderPath, 'PATCH', {
    enterprise: 'service', items: [pending.items[0], { ...pending.items[1], approval: 'approved' }],
  }, 400);
  assert.deepEqual(incompleteApproval.action, { field: 'approvedBy', itemIds: [pending.items[1].id] });
  const approved = await expect(orderPath, 'PATCH', {
    enterprise: 'service', items: [pending.items[0], { ...pending.items[1], approval: 'approved', approvedBy: 'Ответственный автопарка' }],
  });
  assert.equal(approved.total, 1440);
  assert.ok(approved.items[1].approvedAt);
  assert.equal(approved.items[1].approvalPhotoId, photo.id);
  const reserved = (await expect('/state?enterprise=service', 'GET')).inventory.balances[0];
  assert.deepEqual([reserved.quantity, reserved.reservedQuantity, reserved.availableQuantity], [2, 1, 1]);

  await expect(orderPath, 'PATCH', { enterprise: 'service', status: 'in_progress' });
  const extraWork = { name: 'Проверка креплений', price: 250 };
  const withExtraWork = await expect(orderPath, 'PATCH', { enterprise: 'service', items: [...approved.items, extraWork] });
  assert.equal(withExtraWork.items.at(-1).approval, 'pending');
  assert.equal(withExtraWork.total, approved.total);
  await expect(orderPath, 'PATCH', { enterprise: 'service', status: 'waiting' }, 400);
  const inWaiting = await expect(orderPath, 'PATCH', {
    enterprise: 'service', status: 'waiting', waitReason: 'Проверяем наличие детали', items: withExtraWork.items,
  });
  assert.equal(inWaiting.waitReason, 'Проверяем наличие детали');
  assert.equal(inWaiting.items.at(-1).approval, 'pending');
  await expect(orderPath, 'PATCH', { enterprise: 'service', status: 'in_progress', items: approved.items });
  await expect(orderPath + '/stock-issue', 'PATCH', { itemId: approved.items[1].id });
  await expect(orderPath, 'PATCH', { enterprise: 'service', status: 'ready' });
  const emptyDelivery = await expect(orderPath, 'PATCH', { enterprise: 'service', status: 'delivered', items: [] }, 400);
  assert.deepEqual(emptyDelivery.action, { field: 'items' });
  assert.equal((await expect(orderPath + '/current', 'GET')).status, 'ready');
  const paymentPath = orderPath + '/payments';
  const directPayment = { enterprise: 'service', amount: 100, requestId: 'company-deposit' };
  assert.equal((await expect(paymentPath, 'POST', { ...directPayment, method: 'cash' }, 400)).code, 'SERVICE_PAYMENT_INVOICE_REQUIRED');
  await expect(paymentPath, 'POST', { ...directPayment, method: 'invoice' }, 201);
  const deliveryPayment = { amount: 300, requestId: 'delivery-payment' };
  assert.equal((await expect(orderPath, 'PATCH', { enterprise: 'service', status: 'delivered',
    payment: { ...deliveryPayment, method: 'transfer' } }, 400)).code, 'SERVICE_PAYMENT_INVOICE_REQUIRED');
  const closed = await expect(orderPath, 'PATCH', { enterprise: 'service', status: 'delivered',
    payment: { ...deliveryPayment, method: 'invoice' } });
  assert.deepEqual(closed.payments.map(({ method }) => method), ['invoice', 'invoice']);
  assert.deepEqual([closed.vin, closed.vehicle, closed.productionYear], [vin, 'BMW 530i', 2019]);
  assert.deepEqual(serviceOrderMargins(closed), {
    work: { revenue: 900, cost: 300, complete: true },
    parts: { revenue: 540, cost: 300, complete: true },
    total: { revenue: 1440, cost: 600, complete: true },
    paid: 400, debt: 1040, pieceworkCost: 120, contractorCost: 80,
  });
  await expect(orderPath + '/photos', 'POST', { name: 'После.png', stage: 'delivery', base64: image }, 409);

  const editClosed = (fields, status) => expect(orderPath, 'PATCH', { enterprise: 'service', ...fields }, status);
  const editAccess = (record) => expect(orderPath + '/edit-access', 'POST', { confirmed: true, expectedUpdatedAt: record.updatedAt });
  const additional = { id: 'follow-up', name: 'Дополнительная работа', kind: 'service', price: 200, quantity: 1,
    approval: 'pending', approvalReason: 'Обнаружен дефект' };
  assert.equal((await editClosed({ notes: 'Правка без доступа' }, 403)).code, 'ORDER_CLOSED_EDIT_REQUIRED');
  const editAccessPath = orderPath + '/edit-access';
  const confirmationRequired = await expect(editAccessPath, 'POST', { expectedUpdatedAt: closed.updatedAt }, 403);
  assert.equal(confirmationRequired.code, 'ORDER_CONFIRMATION_REQUIRED');
  await expect(editAccessPath, 'POST', { confirmed: true }, 400);
  assert.equal((await expect(editAccessPath, 'POST', { confirmed: true, expectedUpdatedAt: 'old-revision' }, 409)).code, 'ORDER_VERSION_CHANGED');
  const access = await editAccess(closed);
  assert.equal(access.updatedAt, closed.updatedAt);
  const addedPending = await editClosed({ ...access, items: [...closed.items, additional] }, 409);
  assert.equal(addedPending.code, 'ORDER_APPROVALS_PENDING');
  assert.deepEqual(addedPending.action, { field: 'approval', itemIds: [additional.id] });
  const corrected = await editClosed({ ...access, notes: 'Уточнение по выданному наряду' });
  assert.equal(corrected.status, 'delivered');
  assert.equal(corrected.items.length, closed.items.length);
  assert.equal((await editClosed({ ...access, notes: 'Повтор использованного доступа' }, 403)).code, 'ORDER_CLOSED_EDIT_REQUIRED');

  workspace.db.prepare('UPDATE orders SET document = ? WHERE enterprise = ? AND id = ?')
    .run(JSON.stringify({ ...corrected, items: [...corrected.items, additional] }), 'service', corrected.id);
  const legacy = await expect(orderPath + '/current', 'GET');
  const legacyAccess = await editAccess(legacy);
  const updatedPending = await editClosed({ ...legacyAccess, items: [...corrected.items, { ...additional, price: 300 }] }, 409);
  assert.equal(updatedPending.code, 'ORDER_APPROVALS_PENDING');
  assert.deepEqual(updatedPending.action, { field: 'approval', itemIds: [additional.id] });
  const unchangedPending = await editClosed({ ...legacyAccess, items: legacy.items, notes: 'Уточнение по старому наряду' }, 409);
  const legacyNotes = await editClosed({ ...legacyAccess, notes: 'Уточнение по старому наряду' }, 409);
  for (const blocked of [unchangedPending, legacyNotes]) {
    assert.equal(blocked.code, 'ORDER_APPROVALS_PENDING');
    assert.deepEqual(blocked.action, { field: 'approval', itemIds: [additional.id] });
  }
  const correctedLegacy = await editClosed({
    ...legacyAccess, items: legacy.items.map((item) => item.id === additional.id ? { ...item, approval: 'deferred' } : item),
    notes: 'Уточнение по старому наряду',
  });
  assert.equal(correctedLegacy.items.at(-1).approval, 'deferred');
  assert.equal(correctedLegacy.items.at(-1).price, additional.price);

  const [work, part, deferredWork] = correctedLegacy.items;
  const changedPart = { ...part, price: 700 };
  const renewalAccess = await editAccess(correctedLegacy);
  const renewedPending = await editClosed({ ...renewalAccess, items: [work, changedPart, deferredWork] }, 409);
  assert.equal(renewedPending.code, 'ORDER_APPROVALS_PENDING');
  assert.deepEqual(renewedPending.action, { field: 'approval', itemIds: [part.id] });
  const confirmationWithoutName = await editClosed({
    ...renewalAccess, items: [work, { ...changedPart, confirmApproval: true, approvedBy: undefined }, deferredWork],
  }, 400);
  assert.deepEqual(confirmationWithoutName.action, { field: 'approvedBy', itemIds: [part.id] });
  const reconfirmed = await editClosed({
    ...renewalAccess, items: [work, { ...changedPart, confirmApproval: true }, deferredWork],
  });
  assert.equal(reconfirmed.items[1].approval, 'approved');
  assert.equal(reconfirmed.items[1].approvedBy, part.approvedBy);
  assert.notEqual(reconfirmed.items[1].approvedAt, part.approvedAt);
  assert.equal(reconfirmed.items[1].decisionAt, reconfirmed.updatedAt);
  assert.equal(reconfirmed.items[1].decisionSource, 'staff');
  assert.equal(Object.hasOwn(reconfirmed.items[1], 'confirmApproval'), false);

  const removedPart = await editClosed({
    ...await editAccess(reconfirmed), items: reconfirmed.items.filter(({ id }) => id !== part.id),
  });
  assert.deepEqual(removedPart.items.map(({ id, approval }) => [id, approval]), [
    [work.id, 'approved'], [deferredWork.id, 'deferred'],
  ]);
  const { inventory: afterReturn } = await expect('/state?enterprise=service', 'GET');
  assert.equal(afterReturn.balances.find(({ productId }) => productId === product.id).quantity, 2);
  assert.ok(afterReturn.movements.some(({ type, orderItemId }) => type === 'order_return' && orderItemId === part.id));

  await t.test('service duration is validated and stored per catalog item and order snapshot', async () => {
    const catalogPath = '/catalog/services';
    const fields = { enterprise: 'service', name: 'Проверка длительности', price: 1200 };
    for (const duration of [-1, 1.5, '30', 10081]) {
      const error = await expect(catalogPath, 'POST', { ...fields, duration }, 400);
      assert.equal(error.action.field, 'duration');
    }
    const catalogItem = await expect(catalogPath, 'POST', { ...fields, duration: 10080 }, 201);
    const savedCatalog = await expect(`${catalogPath}/${catalogItem.id}`, 'PATCH', { enterprise: 'service', price: 1500 });
    assert.equal(savedCatalog.duration, 10080);
    const manualCatalog = await expect(catalogPath, 'POST', { ...fields, name: 'Старая услуга' }, 201);
    assert.equal(manualCatalog.duration, 0);
    workspace.db.prepare(`UPDATE catalog SET document = json_remove(document, '$.duration') WHERE enterprise = 'service' AND id = ?`)
      .run(manualCatalog.id);
    const { services } = await expect('/state?enterprise=service', 'GET');
    assert.equal(services.find(({ id }) => id === manualCatalog.id).duration, 0);
    const partCatalog = await expect(catalogPath, 'POST', { ...fields, name: 'Запчасть без длительности', kind: 'part', duration: 60 }, 201);
    assert.equal(Object.hasOwn(partCatalog, 'duration'), false);

    const items = [
      { id: 'catalog-work', name: catalogItem.name, serviceId: catalogItem.id, price: 1500 },
      { id: 'manual-work', name: 'Дополнительная диагностика', price: 500 },
      { id: 'manual-part', name: 'Крепление', kind: 'part', price: 350, duration: 35 },
    ];
    const created = await expect('/orders', 'POST', { enterprise: 'service', plate: 'А170АА777', items }, 201);
    assert.deepEqual(created.items.map(({ duration }) => duration), [10080, 0, undefined]);
    assert.equal(created.promisedAt, null);
    assert.equal(created.estimateHistory.at(-1).items[0].duration, 10080);
    const durationPath = `/orders/${created.id}`;
    await expect(`${catalogPath}/${catalogItem.id}`, 'PATCH', { enterprise: 'service', duration: 0 });
    const olderItems = created.items.map(({ duration, ...item }) => item);
    for (const duration of [-1, 1.5, '30', 10081]) {
      const error = await expect(durationPath, 'PATCH', { enterprise: 'service', items: [{ ...olderItems[0], duration }, ...olderItems.slice(1)] }, 400);
      assert.deepEqual(error.action, { field: 'duration', itemIds: [olderItems[0].id] });
    }
    const unchanged = await expect(durationPath, 'PATCH', { enterprise: 'service', notes: 'Старый клиент API', items: olderItems });
    assert.deepEqual(unchanged.items.map(({ duration }) => duration), [10080, 0, undefined]);
    assert.equal(unchanged.estimateHistory.length, created.estimateHistory.length);

    const legacyRow = structuredClone(unchanged);
    delete legacyRow.items[1].duration;
    delete legacyRow.estimateHistory.at(-1).items[1].duration;
    workspace.db.prepare('UPDATE orders SET document = ? WHERE enterprise = ? AND id = ?')
      .run(JSON.stringify(legacyRow), 'service', legacyRow.id);
    assert.equal((await expect(durationPath + '/current', 'GET')).items[1].duration, 0);
    const restored = await expect(durationPath, 'PATCH', { enterprise: 'service', items: olderItems });
    assert.equal(restored.estimateHistory.length, unchanged.estimateHistory.length);

    const changed = await expect(durationPath, 'PATCH', { enterprise: 'service', items: [{ ...olderItems[0], duration: 45 }, ...olderItems.slice(1)] });
    assert.equal(changed.items[0].duration, 45);
    assert.equal(changed.promisedAt, null);
    assert.deepEqual(changed.estimateHistory.map(({ items }) => items[0].duration), [10080, 45]);
    const events = await expect(durationPath + '/history', 'GET');
    const line = events.find(({ details }) => details.lines?.some(({ to }) => to?.duration === 45)).details.lines[0];
    assert.deepEqual([line.from.duration, line.to.duration], [10080, 45]);
  });
});
