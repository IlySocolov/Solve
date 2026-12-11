import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { selectableWashCategories } from '../shared/wash-catalog.mjs';
import { createWorkspace } from './crm-workspace.mjs';
import { RequestError } from './orders.mjs';

test('wash catalog migrates existing aliases and saves independent folders, services, classes and sparse rates', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'wash-setup-test-'));
  const database = join(directory, 'workspace.sqlite');
  let workspace = createWorkspace(database, { demo: true });
  let mayWrite = true;
  const deny = new RequestError(403, 'Недостаточно прав.');
  const server = createServer((request, response) => void workspace.handle(request, response, new URL(request.url, 'http://localhost'), {
    requireServiceSession: () => ({ account: { role: 'owner' } }),
    checkWrite() { if (!mayWrite) throw deny; },
  })).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    workspace.close();
    await Promise.all(['', '-wal', '-shm'].map((suffix) => rm(database + suffix, { force: true })));
    await rmdir(directory);
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  async function request(path, status, method = 'GET', body) {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }
  const initial = await request('/state?enterprise=wash', 200);
  const setupBay = workspace.saveWashBoxes({ boxes: [...workspace.washBoxes(), { name: 'Бокс проверки тарифов' }] }, 'tester')
    .find(({ name }) => name === 'Бокс проверки тарифов');
  const legacy = initial.services.find(({ id }) => id === 'wash-complex');
  const otherAlias = initial.services.find(({ id }) => id === 'wash-complex-wash-sedan-business');
  assert.equal(legacy.definitionId, otherAlias.definitionId);
  assert.equal(legacy.price, 1800);
  assert.equal(initial.vehicleCategories.find(({ id }) => id === 'wash-class-sedan').selectable, false);
  const savedOrder = initial.orders.find((order) => order.items.some(({ serviceId }) => serviceId === otherAlias.id));
  assert.ok(savedOrder);
  assert.ok(initial.vehicleCategories.some(({ id }) => id === 'wash-sedan-business'));
  let version = initial.washSetup.version;
  async function save(change, status = 200) {
    const result = await request('/catalog/wash-setup', status, 'PATCH', { enterprise: 'wash', version, ...change });
    if (status === 200) version = result.washSetup.version;
    return result;
  }

  mayWrite = false;
  await save({ action: 'folder-add', name: 'Недоступная папка' }, 403);
  mayWrite = true;
  await request('/catalog/wash-setup', 404, 'PATCH', { enterprise: 'service', version, action: 'folder-add', name: 'Другая CRM' });
  const folders = await save({ action: 'folder-add', name: 'Дополнительные работы' });
  const folderId = folders.washSetup.folders.at(-1).id;
  const stale = await save({ action: 'folder-add', name: 'Устаревшая запись', version: version - 1 }, 409);
  assert.equal(stale.code, 'WASH_SETUP_CHANGED');
  const subfolders = await save({ action: 'folder-add', name: 'Экстерьер', parentId: folderId });
  const subfolderId = subfolders.washSetup.folders.at(-1).id;
  await save({ action: 'folder-add', name: 'Третий уровень', parentId: subfolderId }, 400);
  const created = await save({ action: 'service-save', folderId: subfolderId, name: 'Полировка стекла', duration: 12 });
  const definition = created.washSetup.services.at(-1);
  assert.equal(definition.repeatable, false);
  assert.ok(created.services.every(({ definitionId }) => definitionId !== definition.id));
  await save({ action: 'service-repeat', id: definition.id, repeatable: true });
  const classes = await save({ action: 'class-add', name: 'Микроавтобус' });
  const classId = classes.washSetup.classes.at(-1).id;
  const classCategory = classes.vehicleCategories.find(({ type, classOnly }) => type === classId && classOnly);
  assert.ok(classCategory);
  assert.ok(selectableWashCategories(classes.vehicleCategories).includes(classCategory));
  assert.ok(classes.services.every(({ vehicleCategoryId }) => vehicleCategoryId !== classCategory.id));
  const classRates = await save({ action: 'rates-save', subclassId: classCategory.id, rates: [{ serviceId: definition.id, amount: 560 }] });
  const classPrice = classRates.services.find(({ vehicleCategoryId, definitionId }) =>
    vehicleCategoryId === classCategory.id && definitionId === definition.id);
  assert.equal(classPrice.price, 560);
  const classClient = await request('/clients', 201, 'POST', {
    enterprise: 'wash', plate: 'К794ВК77', vehicleCategoryId: classCategory.id,
  });
  const classEmployee = await request('/catalog/employees', 201, 'POST', { enterprise: 'wash', name: 'Исполнитель проверки тарифа' });
  const classOrder = await request('/orders', 201, 'POST', { enterprise: 'wash', status: 'queued', plate: classClient.plate,
    vehicleCategoryId: classCategory.id, items: [{ serviceId: classPrice.id, quantity: 1, employeeId: classEmployee.id }],
  });
  assert.equal(classOrder.total, 560);
  const quickFields = { enterprise: 'wash', status: 'scheduled', quickWashBooking: true, scheduledAt: '2037-01-02T09:00:00+03:00',
    bayId: initial.bays[0].id, plate: 'К794ТК77', phone: '+7 900 000 01 29', vehicleCategoryId: classCategory.id,
  };
  const classBooking = await request('/orders', 201, 'POST', quickFields);
  assert.equal(classBooking.vehicleCategoryId, classCategory.id);
  const subclasses = await save({ action: 'subclass-add', classId, name: 'Длинная база' });
  const subclassId = subclasses.washSetup.subclasses.at(-1).id;
  assert.equal(subclasses.vehicleCategories.find(({ id }) => id === subclassId).typeName, 'Микроавтобус');
  assert.equal(subclasses.vehicleCategories.find(({ id }) => id === classCategory.id).selectable, false);
  assert.equal(selectableWashCategories(subclasses.vehicleCategories).some(({ id }) => id === classCategory.id), false);
  assert.equal(subclasses.services.some(({ id }) => id === classPrice.id), false);
  assert.ok(subclasses.washSetup.rates.every((rate) => rate.subclassId !== classCategory.id));
  assert.ok(subclasses.washSetup.rates.every((rate) => rate.subclassId !== subclassId));

  await save({ action: 'rates-save', subclassId: classCategory.id, rates: [{ serviceId: definition.id, amount: 600 }] }, 400);
  await request('/catalog/services', 400, 'POST', { enterprise: 'wash', vehicleCategoryId: classCategory.id, name: 'Новый тариф',
    price: 600, duration: 10 });
  await request('/catalog/services/' + classPrice.id, 400, 'PATCH', { enterprise: 'wash', price: 600 });
  await request('/catalog/services/' + classPrice.id, 400, 'PATCH', { enterprise: 'wash', vehicleCategoryId: subclassId });
  await request('/clients', 400, 'POST', { enterprise: 'wash', plate: 'К796ВК77', vehicleCategoryId: classCategory.id });
  await request('/orders', 400, 'POST', { ...quickFields, plate: 'К796ТК77' });
  await request('/orders', 400, 'POST', { enterprise: 'wash', plate: 'К796ВР77', vehicleCategoryId: classCategory.id,
    items: [{ serviceId: classPrice.id }] });
  await request('/orders/' + classOrder.id, 400, 'PATCH', { enterprise: 'wash', items: [{ serviceId: classPrice.id }] });
  const arrived = await request('/orders/' + classBooking.id, 200, 'PATCH', { enterprise: 'wash', status: 'queued' });
  assert.equal(arrived.id, classBooking.id);
  assert.equal(arrived.vehicleCategoryId, classCategory.id);
  const revised = await request('/orders/' + classOrder.id, 200, 'PATCH', {
    enterprise: 'wash', vehicleCategoryId: classCategory.id, notes: 'Существующий заказ',
    items: classOrder.items.map(({ id, serviceId, quantity }) => ({ id, serviceId, quantity })),
  });
  assert.deepEqual(revised.items, classOrder.items);
  await request('/orders/' + classOrder.id, 200, 'PATCH', { enterprise: 'wash', status: 'in_progress', bayId: setupBay.id });
  await request('/orders/' + classOrder.id, 200, 'PATCH', { enterprise: 'wash', status: 'ready' });
  const closed = await request('/orders/' + classOrder.id + '/payments', 201, 'POST', {
    enterprise: 'wash', method: 'cash', amount: classOrder.total, requestId: 'legacy-class-payment',
  });
  assert.equal(closed.status, 'delivered');
  assert.equal(closed.paid, classOrder.total);
  assert.deepEqual(closed.items, classOrder.items);

  await save({ action: 'rates-save', subclassId, rates: [{ serviceId: definition.id, amount: 10 }, { serviceId: legacy.definitionId, amount: -1 }] }, 400);
  const none = await request('/state?enterprise=wash', 200);
  assert.equal(none.washSetup.version, version);
  assert.ok(none.washSetup.rates.every((rate) => rate.subclassId !== subclassId));
  const zero = await save({ action: 'rates-save', subclassId, rates: [{ serviceId: definition.id, amount: 0 }] });
  const priced = zero.services.find(({ definitionId }) => definitionId === definition.id);
  assert.deepEqual({ price: priced.price, repeatable: priced.repeatable, duration: priced.duration }, { price: 0, repeatable: true, duration: 12 });
  const order = await request('/orders', 201, 'POST', { enterprise: 'wash', plate: 'Т793ВК77', vehicleCategoryId: subclassId,
    items: [{ serviceId: priced.id, quantity: 2 }] });
  assert.equal(order.total, 0);
  await request('/orders/' + order.id, 400, 'PATCH', {
    enterprise: 'wash', vehicleCategoryId: classCategory.id, items: [{ serviceId: classPrice.id }],
  });
  const updatedBooking = await request('/orders/' + classBooking.id, 200, 'PATCH', {
    enterprise: 'wash', expectedUpdatedAt: arrived.updatedAt, vehicleCategoryId: subclassId, items: [{ serviceId: priced.id }],
  });
  assert.equal(updatedBooking.id, classBooking.id);
  assert.equal(updatedBooking.vehicleCategoryId, subclassId);
  assert.equal(updatedBooking.items[0].serviceId, priced.id);
  const clear = await save({ action: 'rates-save', subclassId, rates: [{ serviceId: definition.id, amount: null }] });
  assert.equal(clear.services.some(({ id }) => id === priced.id), false);
  await request('/orders', 400, 'POST', { enterprise: 'wash', plate: 'Т792ВК77', vehicleCategoryId: subclassId, items: [{ serviceId: priced.id }] });
  const restored = await save({ action: 'rates-save', subclassId, rates: [{ serviceId: definition.id, amount: 125.5 }] });
  assert.equal(restored.services.find(({ id }) => id === priced.id).price, 125.5);

  const rename = { action: 'class-edit', id: classId, name: '  Лёгкие   микроавтобусы  ' };
  const staleRename = await save({ ...rename, version: version - 1 }, 409);
  assert.equal(staleRename.code, 'WASH_SETUP_CHANGED');
  await save({ ...rename, id: 'missing-class' }, 400);
  await save({ ...rename, name: ' ' }, 400);
  await save({ ...rename, name: '  сЕДАн  ' }, 409);
  await save({ ...rename, name: 'Микроавтобус' });
  const renamed = await save(rename);
  const className = 'Лёгкие микроавтобусы';
  assert.deepEqual(renamed.washSetup.classes.find(({ id }) => id === classId), { id: classId, name: className });
  assert.deepEqual(renamed.washSetup.subclasses, restored.washSetup.subclasses);
  assert.deepEqual(renamed.washSetup.rates, restored.washSetup.rates);
  assert.deepEqual(renamed.services, restored.services);
  assert.equal(renamed.vehicleCategories.find(({ id }) => id === classCategory.id).name, className);
  assert.equal(renamed.vehicleCategories.find(({ id }) => id === subclassId).typeName, className);

  await request('/catalog/services/' + otherAlias.id, 200, 'PATCH', { enterprise: 'wash', name: 'Комплекс для бизнеса' });
  workspace.close();
  workspace = createWorkspace(database, { demo: true });
  const reopened = await request('/state?enterprise=wash', 200);
  version = reopened.washSetup.version;
  assert.equal(reopened.services.find(({ id }) => id === legacy.id).name, legacy.name);
  assert.equal(reopened.services.find(({ id }) => id === otherAlias.id).name, 'Комплекс для бизнеса');
  assert.equal(reopened.orders.find(({ id }) => id === savedOrder.id).items.find(({ serviceId }) => serviceId === otherAlias.id).name, savedOrder.items.find(({ serviceId }) => serviceId === otherAlias.id).name);
  assert.equal(reopened.orders.find(({ id }) => id === order.id).total, 0);
  assert.equal(reopened.services.find(({ id }) => id === priced.id).price, 125.5);
  assert.equal(reopened.services.some(({ id }) => id === classPrice.id), false);
  assert.equal(reopened.vehicleCategories.find(({ id }) => id === classCategory.id).typeName, className);
  assert.equal(reopened.vehicleCategories.find(({ id }) => id === subclassId).typeName, className);
  assert.equal(reopened.clients.find(({ id }) => id === classClient.id).vehicleCategoryId, classCategory.id);
  assert.equal(reopened.orders.find(({ id }) => id === classOrder.id).vehicleCategoryId, classCategory.id);
  assert.deepEqual(reopened.orders.find(({ id }) => id === classOrder.id).items, classOrder.items);
  const persisted = new DatabaseSync(database, { readOnly: true });
  try {
    const savedSetup = JSON.parse(persisted.prepare('SELECT document FROM wash_setup WHERE singleton = 1').get().document);
    assert.deepEqual(savedSetup.rates.find(({ aliasId }) => aliasId === classPrice.id), {
      subclassId: classCategory.id, serviceId: definition.id, aliasId: classPrice.id, amount: 560,
    });
  } finally {
    persisted.close();
  }

  const secondAdded = await save({ action: 'service-save', folderId, name: 'Осмотр', duration: 5 });
  const secondId = secondAdded.washSetup.services.at(-1).id;
  await save({ action: 'rates-save', subclassId, rates: [{ serviceId: secondId, amount: 20 }] });
  const moved = await save({ action: 'service-move', id: secondId, folderId: subfolderId, beforeId: definition.id });
  assert.deepEqual(moved.washSetup.services.filter(({ folderId: id }) => id === subfolderId).map(({ id }) => id), [secondId, definition.id]);
  assert.deepEqual(moved.services.filter(({ vehicleCategoryId }) => vehicleCategoryId === subclassId).map(({ definitionId }) => definitionId),
    [secondId, definition.id]);
  const legacyFolder = moved.washSetup.folders.find(({ id }) => id !== folderId && id !== subfolderId);
  await save({ action: 'folder-move', id: folderId, parentId: legacyFolder.id }, 400);
  const reordered = await save({ action: 'folder-move', id: folderId, parentId: null, beforeId: legacyFolder.id });
  assert.equal(reordered.washSetup.folders.filter(({ parentId }) => !parentId)[0].id, folderId);
  const direct = (await save({ action: 'service-save', folderId, name: 'Дополнительная услуга', duration: 11 })).washSetup.services.at(-1);
  const promoted = await save({ action: 'folder-delete', id: folderId });
  assert.equal(promoted.washSetup.folders.find(({ id }) => id === subfolderId).parentId, null);
  assert.equal(promoted.washSetup.services.find(({ id }) => id === direct.id).folderId, null);
  assert.equal(promoted.washSetup.services.find(({ id }) => id === secondId).folderId, subfolderId);
  const unfiled = await save({ action: 'folder-delete', id: subfolderId });
  assert.equal(unfiled.washSetup.services.find(({ id }) => id === definition.id).folderId, null);
  const removed = await save({ action: 'service-delete', id: definition.id });
  assert.ok(removed.washSetup.rates.every(({ serviceId }) => serviceId !== definition.id));
  assert.ok(removed.services.every(({ id }) => id !== classPrice.id && id !== priced.id));
  const history = (await request('/state?enterprise=wash', 200)).orders;
  assert.deepEqual(history.find(({ id }) => id === classOrder.id).items, classOrder.items);
  assert.deepEqual(history.find(({ id }) => id === order.id).items, order.items);
  assert.equal((await request('/state?enterprise=service', 200)).washSetup, undefined);
});

test('new wash branches stay blank and only unused vehicle classes and subclasses can be deleted', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'wash-blank-catalog-test-'));
  const database = join(directory, 'workspace.sqlite');
  let workspace = createWorkspace(database, { branchEnterprise: 'wash' });
  let canWrite = true;
  const server = createServer((request, response) => void workspace.handle(request, response, new URL(request.url, 'http://localhost'), {
    requireServiceSession: () => ({ account: { role: 'owner' } }),
    checkWrite() { if (!canWrite) throw new RequestError(403, 'Недостаточно прав.'); },
  })).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    workspace.close();
    await Promise.all(['', '-wal', '-shm'].map((suffix) => rm(database + suffix, { force: true })));
    await rmdir(directory);
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  async function request(path, status, method = 'GET', body) {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' },
      body: body && JSON.stringify({ enterprise: 'wash', ...body }) });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }
  const state = () => request('/state', 200);
  const initial = await state();
  assert.deepEqual(initial.vehicleCategories, []);
  assert.deepEqual(initial.washSetup, { version: 0, classes: [], subclasses: [], folders: [], services: [], rates: [] });
  workspace.close();
  workspace = createWorkspace(database, { branchEnterprise: 'wash' });
  assert.deepEqual((await state()).washSetup, initial.washSetup);

  let version = initial.washSetup.version;
  async function change(input, status = 200) {
    const result = await request('/catalog/wash-setup', status, 'PATCH', { version, ...input });
    if (status === 200) version = result.washSetup.version;
    return result;
  }
  async function addClass(name) {
    return (await change({ action: 'class-add', name })).washSetup.classes.at(-1);
  }
  async function addSubclass(parent, name) {
    return (await change({ action: 'subclass-add', classId: parent.id, name })).washSetup.subclasses.at(-1);
  }
  const car = await addClass('Седан');
  const economy = await addSubclass(car, 'Эконом');
  const business = await addSubclass(car, 'Бизнес');
  const spare = await addSubclass(car, 'Другой');
  const folder = (await change({ action: 'folder-add', name: 'Мойка' })).washSetup.folders.at(-1);
  const service = (await change({ action: 'service-save', folderId: folder.id, name: 'Мойка кузова', duration: 20 })).washSetup.services.at(-1);
  const price = (classOfVehicle, amount) => change({
    action: 'rates-save', subclassId: classOfVehicle.id, rates: [{ serviceId: service.id, amount }],
  });
  const priced = await price(business, 600);
  const alias = priced.services.find(({ vehicleCategoryId }) => vehicleCategoryId === business.id);
  await price(economy, 0);

  canWrite = false;
  await change({ action: 'subclass-delete', id: economy.id }, 403);
  canWrite = true;
  assert.equal((await change({ action: 'subclass-delete', id: economy.id, version: version - 1 }, 409)).code, 'WASH_SETUP_CHANGED');
  await change({ action: 'class-delete', id: business.id }, 404);
  const removedSubclass = await change({ action: 'subclass-delete', id: economy.id });
  assert.ok(removedSubclass.vehicleCategories.every(({ id }) => id !== economy.id));
  assert.ok(removedSubclass.washSetup.rates.every(({ subclassId }) => subclassId !== economy.id));
  assert.ok(removedSubclass.services.some(({ id }) => id === alias.id));

  const active = await request('/orders', 201, 'POST', {
    status: 'queued', plate: 'А123ВС 77', vehicleCategoryId: business.id, items: [{ serviceId: alias.id }],
  });
  assert.equal((await change({ action: 'subclass-delete', id: business.id }, 409)).code, 'WASH_CATEGORY_IN_USE');
  const cancelled = await request('/orders/' + active.id, 200, 'PATCH', { status: 'cancelled' });
  if (cancelled.clientId) await request('/clients/' + cancelled.clientId, 200, 'PATCH', { vehicleCategoryId: null });
  assert.equal((await change({ action: 'class-delete', id: car.id }, 409)).code, 'WASH_CATEGORY_IN_USE');
  const afterRejected = await state();
  assert.equal(afterRejected.washSetup.version, version);
  assert.ok(afterRejected.washSetup.subclasses.some(({ id }) => id === spare.id));
  assert.deepEqual(afterRejected.orders.find(({ id }) => id === active.id), cancelled);

  const group = await addClass('Внедорожник');
  const groupChild = await addSubclass(group, 'Средний');
  await addSubclass(group, 'Крупный');
  await price(groupChild, 1500);
  const removedClass = await change({ action: 'class-delete', id: group.id });
  assert.ok(removedClass.washSetup.classes.every(({ id }) => id !== group.id));
  assert.ok(removedClass.washSetup.subclasses.every(({ classId }) => classId !== group.id));
  assert.ok(removedClass.washSetup.rates.every(({ subclassId }) => subclassId !== groupChild.id));
  assert.deepEqual(removedClass.washSetup.services, [service]);

  const pickup = await addClass('Пикап');
  const pickupCategory = (await state()).vehicleCategories.find(({ type }) => type === pickup.id);
  const client = await request('/clients', 201, 'POST', { plate: 'М842КТ 797', vehicleCategoryId: pickupCategory.id });
  assert.equal((await change({ action: 'class-delete', id: pickup.id }, 409)).code, 'WASH_CATEGORY_IN_USE');
  await request('/clients/' + client.id, 200, 'PATCH', { vehicleCategoryId: null });
  await change({ action: 'class-delete', id: pickup.id });
  workspace.close();
  workspace = createWorkspace(database, { branchEnterprise: 'wash' });
  const persisted = await state();
  assert.deepEqual(persisted.washSetup.classes, [car]);
  assert.deepEqual(persisted.orders.find(({ id }) => id === active.id), cancelled);


  const unsynced = await request('/orders', 201, 'POST', {
    status: 'queued', plate: 'А125ВС 77', vehicleCategoryId: business.id, items: [{ serviceId: alias.id }],
  });
  const put = workspace.db.prepare("UPDATE orders SET document = ? WHERE enterprise = 'wash' AND id = ?");
  put.run(JSON.stringify({ ...unsynced, items: [{ ...unsynced.items[0], duration: 0 }] }), unsynced.id);
  workspace.close();
  workspace = createWorkspace(database, { branchEnterprise: 'wash' });
  const corrected = (await state()).orders.find(({ id }) => id === unsynced.id);
  assert.equal(corrected.items[0].duration, 20);
  assert.ok(Date.parse(corrected.updatedAt) > Date.parse(unsynced.updatedAt));
  workspace.close();
  workspace = createWorkspace(database, { branchEnterprise: 'wash' });
  const reopened = await state();
  assert.deepEqual(reopened.orders.find(({ id }) => id === unsynced.id), corrected);
  assert.deepEqual(reopened.orders.find(({ id }) => id === active.id), cancelled);
});
