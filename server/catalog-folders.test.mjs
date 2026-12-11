import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';

async function catalogWorkspace(t) {
  const tempRoot = resolve(tmpdir());
  const prefix = 'solve-catalog-test-';
  const directory = await mkdtemp(join(tempRoot, prefix));
  const database = join(directory, 'workspace.sqlite');
  const legacy = new DatabaseSync(database);
  legacy.exec(`
    CREATE TABLE service_body_parts (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE catalog (
      enterprise TEXT NOT NULL, type TEXT NOT NULL, id TEXT NOT NULL, document TEXT NOT NULL,
      PRIMARY KEY (enterprise, type, id)
    );
  `);
  legacy.close();
  let workspace = createWorkspace(database, { demo: true });
  const session = { account: { role: 'client' }, edits: new Map() };
  const server = createServer((request, response) => {
    void workspace.handle(request, response, new URL(request.url, 'http://localhost'), {
      requireServiceSession: () => session,
    });
  });
  t.after(async () => {
    await new Promise((done) => server.close(done));
    workspace.close();
    const target = resolve(directory);
    assert.equal(dirname(target), tempRoot);
    assert.ok(basename(target).startsWith(prefix));
    await rm(target, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  const base = `http://127.0.0.1:${server.address().port}/api`;
  const enterprise = 'service';
  async function request(path, method = 'GET', body, status = 200) {
    const response = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body && JSON.stringify({ enterprise, ...body }),
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }
  function reopen(demo = true) {
    workspace.close();
    workspace = createWorkspace(database, { demo });
  }
  return { request, reopen };
}

test('deleting a catalog folder moves its contents atomically and keeps order history editable', async (t) => {
  const { request, reopen } = await catalogWorkspace(t);
  const folders = '/catalog/body-parts';
  const addFolder = (name, parentId) => request(folders, 'POST', { name, parentId }, 201);
  const addItem = (name, bodyPartId, kind = 'service') => request('/catalog/services', 'POST', {
    name, bodyPartId, kind, price: 1200,
  }, 201);
  const remove = (id, destination, status = 200) => {
    const query = destination === undefined ? '' : '?destination=' + destination;
    return request(`${folders}/${id}${query}`, 'DELETE', undefined, status);
  };
  const state = () => request('/state?enterprise=service');

  const parent = await addFolder('Кузовные работы');
  const child = await addFolder('Подготовка', parent.id);
  const grandchild = await addFolder('Грунтовка', child.id);
  const target = await addFolder('Новая категория');
  const conflictingFolder = await addFolder('ПОДГОТОВКА', target.id);
  const item = await addItem('Осмотр', parent.id);
  const nestedItem = await addItem('Осмотр', child.id);
  const name = `${parent.name} · ${item.name}`;
  const order = await request('/orders', 'POST', {
    plate: 'А101АА777', items: [{ name, price: item.price, bodyPartId: parent.id }],
  }, 201);

  assert.equal((await remove(parent.id, undefined, 409)).code, 'CATALOG_FOLDER_NOT_EMPTY');
  for (const invalidTarget of [parent.id, grandchild.id, 'unknown']) {
    assert.equal((await remove(parent.id, invalidTarget, 400)).code, 'CATALOG_FOLDER_INVALID_DESTINATION');
  }
  assert.equal((await remove(parent.id, target.id, 409)).code, 'CATALOG_FOLDER_MOVE_CONFLICT');
  await remove(conflictingFolder.id);
  assert.equal((await remove(parent.id, conflictingFolder.id, 400)).code, 'CATALOG_FOLDER_INVALID_DESTINATION');
  const conflictingItem = await addItem('ОСМОТР', target.id);
  await addItem('Осмотр', target.id, 'part');
  assert.equal((await remove(parent.id, target.id, 409)).code, 'CATALOG_FOLDER_MOVE_CONFLICT');

  const unchanged = await state();
  assert.equal(unchanged.bodyParts.find(({ id }) => id === child.id).parentId, parent.id);
  assert.equal(unchanged.services.find(({ id }) => id === item.id).bodyPartId, parent.id);
  await request(`/catalog/services/${conflictingItem.id}`, 'PATCH', { name: 'Другой осмотр' });
  const moved = await remove(parent.id, target.id);
  assert.ok(!moved.bodyParts.some(({ id }) => id === parent.id));
  assert.equal(moved.bodyParts.find(({ id }) => id === child.id).parentId, target.id);
  assert.equal(moved.bodyParts.find(({ id }) => id === grandchild.id).parentId, child.id);
  assert.deepEqual(moved.services.find(({ id }) => id === item.id), { ...item, bodyPartId: target.id });
  assert.deepEqual(moved.services.find(({ id }) => id === nestedItem.id), nestedItem);
  assert.deepEqual(await remove(parent.id), moved);
  assert.equal((await remove('unknown', undefined, 404)).code, 'CATALOG_FOLDER_NOT_FOUND');
  await request(`${folders}/${parent.id}`, 'PATCH', { name: 'Старая папка' }, 404);

  const path = `/orders/${order.id}`;
  const { items: oldItems } = await request(`${path}/current`);
  assert.deepEqual(oldItems, order.items);
  const added = { name: 'Работа из открытого черновика', price: 600, bodyPartId: parent.id };
  const edited = await request(path, 'PATCH', { items: [{ ...oldItems[0], quantity: 2 }, added] });
  assert.equal(edited.items[0].bodyPartId, parent.id);
  assert.equal(edited.items[0].name, name);
  assert.equal(edited.items[0].quantity, 2);
  assert.equal(edited.items[1].bodyPartId, undefined);
  assert.equal(edited.items[1].name, added.name);
  await request(path, 'PATCH', { items: [{ ...added, id: oldItems[0].id, bodyPartId: 'unknown' }] }, 400);
  const photo = await request(`${path}/photos`, 'POST', {
    name: 'Старый черновик.png', stage: 'repair', bodyPartId: parent.id,
    base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCuoAAAAASUVORK5CYII=',
  }, 201);
  assert.equal(photo.bodyPartId, parent.id);

  const defaults = unchanged.services.filter(({ bodyPartId }) => bodyPartId === 'hood');
  assert.ok(defaults.length > 0);
  const ungrouped = await remove('hood', '');
  assert.ok(!ungrouped.bodyParts.some(({ id }) => id === 'hood'));
  for (const fixture of defaults) {
    const relocated = ungrouped.services.find(({ id }) => id === fixture.id);
    assert.equal(relocated.name, fixture.name);
    assert.equal(relocated.bodyPartId, undefined);
  }
  reopen();
  assert.deepEqual(await remove('hood'), ungrouped);
  reopen(false);
  const reloaded = await state();
  assert.deepEqual(reloaded.bodyParts, ungrouped.bodyParts);
  assert.deepEqual(reloaded.services, ungrouped.services);
  assert.deepEqual(reloaded.orders.find(({ id }) => id === order.id).items, edited.items);
});

test('deleted service catalog positions stay removed across restart and past orders retain their lines', async (t) => {
  const { request, reopen } = await catalogWorkspace(t);
  const state = () => request('/state?enterprise=service');
  const initial = await state();
  const grouped = initial.services.find(({ bodyPartId }) => bodyPartId === 'hood');
  const ungrouped = initial.services.find(({ bodyPartId }) => !bodyPartId);
  assert.ok(grouped && ungrouped);
  const order = await request('/orders', 'POST', {
    plate: 'А111АА177', items: [
      { name: `Капот · ${grouped.name}`, bodyPartId: grouped.bodyPartId, price: grouped.price },
      { name: ungrouped.name, price: ungrouped.price },
    ],
  }, 201);

  const positions = '/catalog/services/';
  const remove = (id, status = 200) => request(positions + id, 'DELETE', undefined, status);
  const withoutGrouped = await remove(grouped.id);
  assert.deepEqual(withoutGrouped.services, initial.services.filter(({ id }) => id !== grouped.id));
  const withoutUngrouped = await remove(ungrouped.id);
  assert.deepEqual(withoutUngrouped.services, withoutGrouped.services.filter(({ id }) => id !== ungrouped.id));
  assert.deepEqual(await remove(grouped.id), withoutUngrouped);
  assert.equal((await remove('unknown', 404)).code, 'CATALOG_POSITION_NOT_FOUND');
  await request(positions + grouped.id, 'PATCH', { name: 'Ранее удалена' }, 404);
  const wash = await request('/state?enterprise=wash');
  await remove(wash.services[0].id, 404);
  assert.deepEqual((await request('/state?enterprise=wash')).services, wash.services);

  reopen();
  const restored = await state();
  assert.deepEqual(restored.bodyParts, initial.bodyParts);
  assert.deepEqual(restored.services, withoutUngrouped.services);
  assert.deepEqual(await remove(ungrouped.id), withoutUngrouped);
  const path = `/orders/${order.id}`;
  assert.deepEqual((await request(`${path}/current`)).items, order.items);
  const saved = await request(path, 'PATCH', { items: order.items, notes: 'Данные заказа можно сохранить.' });
  assert.deepEqual(saved.items, order.items);

  const replacement = await request('/catalog/services', 'POST', {
    name: grouped.name, bodyPartId: grouped.bodyPartId, price: grouped.price,
  }, 201);
  assert.notEqual(replacement.id, grouped.id);
});

test('catalog siblings keep their order across reopening, editing and moving folder contents', async (t) => {
  const { request, reopen } = await catalogWorkspace(t);
  const state = () => request('/state?enterprise=service');
  const folderIds = (data, parentId) => data.bodyParts.filter((entry) => entry.parentId === parentId).map(({ id }) => id);
  const positionIds = (data, parentId) => data.services.filter((entry) => (entry.bodyPartId ?? null) === parentId).map(({ id }) => id);
  const addFolder = (name, parentId) => request('/catalog/body-parts', 'POST', { name, parentId }, 201);
  const addItem = (name, bodyPartId) => request('/catalog/services', 'POST', { name, bodyPartId, price: 1200 }, 201);
  const reorder = (kind, parentId, ids, status = 200) => request('/catalog/reorder', 'POST', { kind, parentId, ids }, status);

  const initial = await state();
  const roots = [...folderIds(initial, null)].reverse();
  assert.deepEqual(folderIds(await reorder('folders', null, roots), null), roots);
  const ungrouped = [...positionIds(initial, null)].reverse();
  assert.deepEqual(positionIds(await reorder('positions', null, ungrouped), null), ungrouped);
  const target = await addFolder('Назначение');
  const source = await addFolder('Источник');
  const first = await addFolder('Первый в источнике', source.id);
  const second = await addFolder('Второй в источнике', source.id);
  const firstItem = await addItem('Первая работа', source.id);
  const secondItem = await addItem('Вторая работа', source.id);
  await reorder('folders', source.id, [second.id, first.id]);
  await reorder('positions', source.id, [secondItem.id, firstItem.id]);
  const targetFirst = await addFolder('Первый в назначении', target.id);
  const targetSecond = await addFolder('Второй в назначении', target.id);
  const targetItem = await addItem('Работа в назначении', target.id);
  await reorder('folders', target.id, [targetSecond.id, targetFirst.id]);

  assert.equal((await reorder('folders', source.id, [first.id], 409)).code, 'CATALOG_ORDER_CONFLICT');
  assert.equal((await reorder('folders', source.id, [first.id, first.id], 409)).code, 'CATALOG_ORDER_CONFLICT');
  assert.equal((await reorder('positions', 'unknown', [], 409)).code, 'CATALOG_ORDER_CONFLICT');
  assert.equal((await reorder('folders', source.id, [first.id, targetFirst.id], 409)).code, 'CATALOG_ORDER_CONFLICT');
  await reorder('unknown', source.id, [], 400);
  await request(`/catalog/body-parts/${first.id}`, 'PATCH', { name: 'Переименован' });
  await request(`/catalog/services/${firstItem.id}`, 'PATCH', { price: 1400 });
  const third = await addFolder('Третий в источнике', source.id);
  const thirdItem = await addItem('Третья работа', source.id);

  reopen();
  const reloaded = await state();
  assert.deepEqual(folderIds(reloaded, null), [...roots, target.id, source.id]);
  assert.deepEqual(folderIds(reloaded, source.id), [second.id, first.id, third.id]);
  assert.deepEqual(positionIds(reloaded, source.id), [secondItem.id, firstItem.id, thirdItem.id]);
  assert.deepEqual(positionIds(reloaded, null), ungrouped);

  await request(`/catalog/body-parts/${third.id}`, 'PATCH', { parentId: target.id });
  await request(`/catalog/services/${thirdItem.id}`, 'PATCH', { bodyPartId: target.id });
  const path = `/catalog/body-parts/${source.id}?destination=${target.id}`;
  const moved = await request(path, 'DELETE');
  assert.deepEqual(folderIds(moved, target.id), [targetSecond.id, targetFirst.id, third.id, second.id, first.id]);
  assert.deepEqual(positionIds(moved, target.id), [targetItem.id, thirdItem.id, secondItem.id, firstItem.id]);
});

test('duplicating catalog nodes copies descendants and position values in order with fresh IDs', async (t) => {
  const { request, reopen } = await catalogWorkspace(t);
  const addFolder = (name, parentId) => request('/catalog/body-parts', 'POST', { name, parentId }, 201);
  const addItem = (name, bodyPartId, fields) => request('/catalog/services', 'POST', { name, bodyPartId, price: 1200, ...fields }, 201);
  const duplicate = (kind, id, parentId, name, status = 200) => request('/catalog/duplicate', 'POST', { kind, id, parentId, name }, status);
  const source = await addFolder('Услуги кузовного ремонта');
  const target = await addFolder('Другая папка');
  const sibling = await addFolder('Существующая подпапка', target.id);
  const first = await addFolder('Осмотр', source.id);
  const second = await addFolder('Подготовка', source.id);
  const deepest = await addFolder('Материалы', first.id);
  const firstItem = await addItem('Ремонт', source.id, { costPrice: 450 });
  const secondItem = await addItem('Пена', source.id, { kind: 'consumable', costPrice: 350, supplier: 'Поставщик' });
  const deepItem = await addItem('Крепёж', deepest.id, { kind: 'part', price: 840, costPrice: 340 });
  const archivedItem = await addItem('Архивный', deepest.id);
  await request(`/catalog/services/${archivedItem.id}`, 'DELETE');
  await request('/catalog/reorder', 'POST', { kind: 'folders', parentId: source.id, ids: [second.id, first.id] });
  await request('/catalog/reorder', 'POST', { kind: 'positions', parentId: source.id, ids: [secondItem.id, firstItem.id] });

  assert.equal((await duplicate('folders', source.id, deepest.id, undefined, 400)).code, 'CATALOG_DUPLICATE_INVALID_DESTINATION');
  assert.equal((await duplicate('folders', source.id, source.id, undefined, 400)).code, 'CATALOG_DUPLICATE_INVALID_DESTINATION');
  assert.equal((await duplicate('folders', source.id, null, source.name.toUpperCase(), 409)).code, 'CATALOG_DUPLICATE_NAME');
  assert.equal((await duplicate('positions', firstItem.id, source.id, undefined, 409)).code, 'CATALOG_DUPLICATE_NAME');
  assert.equal((await duplicate('positions', archivedItem.id, source.id, undefined, 404)).code, 'CATALOG_POSITION_NOT_FOUND');

  const copied = await duplicate('folders', source.id, target.id);
  const [existing, clone] = copied.bodyParts.filter(({ parentId }) => parentId === target.id);
  assert.equal(existing.id, sibling.id);
  assert.equal(clone.name, source.name);
  assert.notEqual(clone.id, source.id);
  const children = copied.bodyParts.filter(({ parentId }) => parentId === clone.id);
  assert.deepEqual(children.map(({ name }) => name), [second.name, first.name]);
  assert.ok(children.every(({ id }) => id !== first.id && id !== second.id));
  const nested = copied.bodyParts.find(({ parentId }) => parentId === children[1].id);
  assert.equal(nested.name, deepest.name);
  assert.notEqual(nested.id, deepest.id);
  const positions = copied.services.filter(({ bodyPartId }) => bodyPartId === clone.id);
  assert.deepEqual(positions.map(({ name }) => name), [secondItem.name, firstItem.name]);
  assert.deepEqual(positions[0], { ...secondItem, id: positions[0].id, bodyPartId: clone.id });
  assert.notEqual(positions[0].id, secondItem.id);
  const deepPositions = copied.services.filter(({ bodyPartId }) => bodyPartId === nested.id);
  assert.equal(deepPositions.length, 1);
  assert.deepEqual(deepPositions[0], { ...deepItem, id: deepPositions[0].id, bodyPartId: nested.id });
  assert.notEqual(deepPositions[0].id, deepItem.id);
  assert.deepEqual(copied.services.find(({ id }) => id === deepItem.id), deepItem);

  const final = await duplicate('positions', secondItem.id, null, 'Пена в наличии');
  const ungroupedCopy = final.services.filter(({ bodyPartId }) => !bodyPartId).at(-1);
  assert.deepEqual(ungroupedCopy, { id: ungroupedCopy.id, name: 'Пена в наличии', price: 1200, kind: 'consumable', costPrice: 350, supplier: 'Поставщик' });
  assert.notEqual(ungroupedCopy.id, secondItem.id);
  reopen();
  const reloaded = await request('/state?enterprise=service');
  assert.deepEqual(reloaded.bodyParts, final.bodyParts);
  assert.deepEqual(reloaded.services, final.services);
});
