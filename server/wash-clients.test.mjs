import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';
import { RequestError } from './orders.mjs';

test('wash client edits retain history and do not overwrite another plate owner', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'wash-client-test-'));
  const database = join(directory, 'workspace.sqlite');
  let workspace = createWorkspace(database, { branchEnterprise: 'wash' });
  let canWrite = true;
  const server = createServer((request, response) => void workspace.handle(request, response, new URL(request.url, 'http://localhost'), {
    checkWrite() { if (!canWrite) throw new RequestError(403, 'Рабочее пространство доступно только для чтения.'); },
    requireServiceSession: () => ({ account: { id: 'tester' } }),
  })).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    workspace.close();
    await Promise.all(['', '-wal', '-shm'].map((suffix) => rm(database + suffix, { force: true })));
    await rmdir(directory);
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  async function request(path, status, body, method = body === undefined ? 'GET' : 'POST') {
    const response = await fetch(base + path, { method,
      headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }
  const { vehicleCategories: [category] } = await request('/catalog/wash-setup', 200, {
    enterprise: 'wash', action: 'class-add', version: 0, name: 'Легковой',
  }, 'PATCH');
  canWrite = false;
  await request('/clients', 403, { enterprise: 'wash', plate: 'М842КТ 797' });
  canWrite = true;
  await request('/clients', 404, { enterprise: 'service', plate: 'М842КТ 797' });
  await request('/clients', 400, { enterprise: 'wash', plate: 'М842КТ 797', vehicleCategoryId: 'missing' });
  const form = { enterprise: 'wash', plate: 'м842кт 797', name: 'Проверочный клиент', phone: '+7 900 000-01-01',
    vehicle: 'Toyota Camry', vehicleCategoryId: category.id };
  const created = await request('/clients', 201, form);
  assert.equal(created.plate, 'М842КТ 797');
  assert.equal(created.vehicleCategoryId, category.id);
  const matched = await request('/clients', 200, { enterprise: 'wash', plate: 'M842-KT797', name: 'Другое имя' });
  assert.deepEqual(matched, { ...created, matchedExisting: true });

  workspace.close();
  workspace = createWorkspace(database, { branchEnterprise: 'wash' });
  const reopened = await request('/state?enterprise=wash', 200);
  assert.deepEqual(reopened.clients, [created]);
  assert.deepEqual(reopened.orders, []);

  const [bay] = workspace.saveWashBoxes({ boxes: [{ name: 'Бокс истории клиентов' }] }, 'tester');
  const catalogWorker = await request('/catalog/employees', 201, { enterprise: 'wash', name: 'Исполнитель мойки' });
  const service = await request('/catalog/services', 201, {
    enterprise: 'wash', vehicleCategoryId: category.id, name: 'Комплекс для истории', price: 250, duration: 30,
  });
  const orderFields = {
    enterprise: 'wash', plate: created.plate, clientName: created.name, phone: created.phone, vehicle: created.vehicle,
    vehicleCategoryId: category.id, clientNote: 'Снимок комментария', bayId: bay.id, status: 'queued',
    items: [{ serviceId: service.id, employeeId: catalogWorker.id }],
  };
  const patchWash = (path, status, fields) => request(path, status, { enterprise: 'wash', ...fields }, 'PATCH');
  const oldOrder = await request('/orders', 201, orderFields);
  assert.equal(oldOrder.clientId, created.id);
  const deleteClient = (id, status = 200) => request(`/clients/${id}?enterprise=wash`, status, undefined, 'DELETE');
  assert.equal((await deleteClient(created.id, 409)).code, 'CLIENT_IN_USE');
  const oldPath = '/orders/' + oldOrder.id;
  await patchWash(oldPath, 200, { status: 'in_progress' });
  await patchWash(oldPath, 200, { status: 'ready' });
  const paid = await request(oldPath + '/payments', 201, {
    enterprise: 'wash', amount: oldOrder.total, method: 'cash', requestId: 'wash-client-history-test',
  });
  assert.equal(paid.status, 'delivered');
  delete paid.clientId;
  workspace.db.prepare("UPDATE orders SET document = ? WHERE enterprise = 'wash' AND id = ?")
    .run(JSON.stringify(paid), oldOrder.id);
  assert.equal((await deleteClient(created.id, 409)).code, 'CLIENT_IN_USE');
  const active = await request('/orders', 201, orderFields);
  assert.equal(active.clientId, created.id);

  const editPath = '/clients/' + created.id;
  const other = await request('/clients', 201, { enterprise: 'wash', plate: 'Е234АМ 77', name: 'Другой клиент' });
  canWrite = false;
  await patchWash(editPath, 403, { note: 'Не сохранить' });
  canWrite = true;
  await request(editPath, 404, { enterprise: 'service', name: 'Не менять' }, 'PATCH');
  await request('/clients/lookup?enterprise=wash', 404);
  await patchWash('/clients/missing', 404, { note: 'Не сохраняется' });
  const duplicate = await patchWash(editPath, 409, { plate: 'e234-am77' });
  assert.equal(duplicate.code, 'WASH_CLIENT_PLATE_EXISTS');
  await patchWash(editPath, 400, { plate: '' });
  await patchWash(editPath, 400, { vehicleCategoryId: 'missing' });
  assert.equal((await request('/state?enterprise=wash', 200)).clients.find(({ id }) => id === other.id).name, 'Другой клиент');
  const revised = await patchWash(editPath, 200, {
    plate: 'в773ко 77', name: 'Имя клиента уточнено', phone: '', vehicle: 'Toyota Corolla',
    note: 'Новый комментарий из карточки', vehicleCategoryId: null,
  });
  assert.deepEqual(revised, {
    id: created.id, plate: 'В773КО 77', name: 'Имя клиента уточнено', phone: '', vehicle: 'Toyota Corolla',
    note: 'Новый комментарий из карточки', vehicleCategoryId: null, washDiscountId: null,
  });
  const linked = (await request('/state?enterprise=wash', 200)).orders;
  assert.deepEqual(linked.find(({ id }) => id === oldOrder.id), { ...paid, clientId: created.id });
  assert.deepEqual(linked.find(({ id }) => id === active.id), active);

  await patchWash('/orders/' + active.id, 200, { status: 'cancelled' });
  const afterStatus = await request('/state?enterprise=wash', 200);
  assert.deepEqual(afterStatus.clients.find(({ id }) => id === created.id), revised);
  assert.ok(afterStatus.clients.every(({ plate }) => plate !== created.plate));
  const reusedPlate = await request('/orders', 201, { ...orderFields, clientName: 'Новый владелец прежнего номера' });
  assert.notEqual(reusedPlate.clientId, created.id);
  const cleared = await patchWash(editPath, 200, { note: '' });
  assert.deepEqual(cleared, { ...revised, note: '' });
  canWrite = false;
  await deleteClient(other.id, 403);
  canWrite = true;
  assert.deepEqual(await deleteClient(other.id), { id: other.id });
  await deleteClient(other.id, 404);

  workspace.close();
  workspace = createWorkspace(database, { branchEnterprise: 'wash' });
  const persisted = await request('/state?enterprise=wash', 200);
  assert.ok(!persisted.clients.some(({ id }) => id === other.id));
  assert.deepEqual(persisted.clients.find(({ id }) => id === created.id), cleared);
  assert.deepEqual(persisted.orders.filter(({ clientId }) => clientId === created.id).map(({ id }) => id).sort(),
    [oldOrder.id, active.id].sort());

  await t.test('a saved client discount defaults once when services are first added', async () => {
    const discount = { id: 'repeat-client', name: 'Постоянный клиент', percent: 10 };
    const override = { id: 'manual-override', name: 'Ручная скидка', percent: 20 };
    const setDiscounts = (expectedVersion, discounts) =>
      patchWash('/catalog/wash-checkout-settings', 200, { expectedVersion, discounts });
    await setDiscounts(0, [discount, override]);
    await patchWash(editPath, 400, { washDiscountId: 'unknown-preset' });
    const withDiscount = await patchWash(editPath, 200, { washDiscountId: discount.id });
    assert.equal(withDiscount.washDiscountId, discount.id);

    const forClient = { ...orderFields, plate: withDiscount.plate, phone: '+7 900 000-01-01' };
    const createOrder = (fields) => request('/orders', 201, { ...forClient, ...fields });
    const cancelOrder = (order) => patchWash('/orders/' + order.id, 200, { status: 'cancelled' });
    const automatic = await createOrder({ plate: 'B773-KO77', clientName: 'Клиент с сохранённой скидкой' });
    assert.deepEqual(automatic.washDiscount, discount);
    assert.deepEqual([automatic.total, automatic.discount], [225, 25]);
    assert.equal((await request('/state?enterprise=wash', 200)).clients.find(({ id }) => id === created.id).washDiscountId, discount.id);
    await cancelOrder(automatic);

    const explicitNone = await createOrder({ washDiscountId: null });
    assert.equal(explicitNone.washDiscount, null);
    assert.equal(explicitNone.total, 250);
    await cancelOrder(explicitNone);
    const explicitOverride = await createOrder({ washDiscountId: override.id });
    assert.deepEqual(explicitOverride.washDiscount, override);
    assert.equal(explicitOverride.total, 200);
    await cancelOrder(explicitOverride);
    const lineOverride = await createOrder({ items: [{ ...forClient.items[0], washDiscountId: override.id }] });
    assert.equal(lineOverride.washDiscount, null);
    assert.deepEqual(lineOverride.items[0].washDiscount, override);
    assert.equal(lineOverride.total, 200);
    await cancelOrder(lineOverride);

    const booking = await createOrder({
      quickWashBooking: true, scheduledAt: '2037-01-03T11:00:00+03:00', status: 'scheduled', items: [],
    });
    assert.equal(booking.washDiscount, undefined);
    await patchWash('/orders/' + booking.id, 200, { status: 'queued' });
    await patchWash(editPath, 200, { washDiscountId: override.id });
    const arrived = await patchWash('/orders/' + booking.id, 200, { items: forClient.items });
    assert.deepEqual(arrived.washDiscount, override);
    assert.equal(arrived.total, 200);

    await setDiscounts(1, [discount]);
    const historical = await patchWash('/orders/' + arrived.id, 200, { notes: 'Сохранена прежняя скидка' });
    assert.deepEqual(historical.washDiscount, override);
    assert.equal(historical.total, 200);
    await cancelOrder(historical);
    const ignored = await createOrder({});
    assert.equal(ignored.total, 250);
    assert.equal(ignored.washDiscount, undefined);
    assert.equal((await patchWash(editPath, 200, { note: 'Обновление карточки' })).washDiscountId, override.id);
    assert.equal((await patchWash(editPath, 200, { washDiscountId: null })).washDiscountId, null);
  });
});
