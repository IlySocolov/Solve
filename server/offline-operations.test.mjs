import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';

const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCuoAAAAASUVORK5CYII=';
const prefix = 'solve-offline-test-';

async function fixture(t) {
  const folder = await mkdtemp(join(tmpdir(), prefix));
  const path = join(folder, 'branch.sqlite');
  let workspace = createWorkspace(path);
  const server = createServer((request, response) => {
    const id = request.headers['x-test-user'];
    void workspace.handle(request, response, new URL(request.url, 'http://localhost'), {
      requireServiceSession: () => ({ account: { id }, editScope: id, canEditClosedOrders: true }),
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolveClose) => server.close(resolveClose));
    workspace.close();
    const target = resolve(folder);
    assert.equal(dirname(target), resolve(tmpdir()));
    assert.ok(basename(target).startsWith(prefix));
    await rm(target, { recursive: true, force: true });
  });
  function as(userId) {
    return async (path, method = 'GET', body, status = 200) => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
        method, body: body === undefined ? undefined : JSON.stringify(body),
        headers: { 'x-test-user': userId, ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      });
      const data = response.headers.get('content-type')?.includes('application/json')
        ? await response.json() : Buffer.from(await response.arrayBuffer());
      assert.equal(response.status, status, `${method} ${path} ${JSON.stringify(data)}`);
      return data;
    };
  }
  return { as, reopen() { workspace.close(); workspace = createWorkspace(path); } };
}

test('client lookup ranks exact VIN, plate and phone matches, includes previous plates and uses live branch cards', async (t) => {
  const { as, reopen } = await fixture(t);
  const request = as('owner-a');
  const lookup = (kind, q) => '/clients/lookup?' + new URLSearchParams({ kind, q, offlineUserId: 'owner-a' });
  const vin = 'WBA12345678901234';
  assert.deepEqual(await request(lookup('vin', 'wba')), []);

  const profile = await request('/clients', 'POST', {
    name: 'Владелец BMW', plate: 'А123ВС 777', phone: '8 (901) 234-56-78', vin,
    vehicle: 'BMW 5', productionYear: 2019, note: 'Заметка о машине',
  }, 201);
  const exactVin = await request(lookup('vin', 'wba12345678901234'));
  assert.deepEqual(exactVin, [{
    id: profile.id, ownerId: profile.ownerId, name: 'Владелец BMW', plate: 'А123ВС 777',
    phone: '8 (901) 234-56-78', vin, vehicle: 'BMW 5', productionYear: 2019, note: 'Заметка о машине', previousPlates: [],
  }]);
  assert.equal((await request(lookup('vin', '34567')))[0].id, profile.id);
  for (const query of ['+7 (901)', '234-56', '79012345678', '89012345678']) {
    assert.equal((await request(lookup('phone', query)))[0].id, profile.id);
  }
  for (let index = 0; index < 9; index++) {
    await request('/clients', 'POST', { name: 'Другой клиент', plate: `А123ВС 777${index}` }, 201);
  }
  const plates = await request(lookup('plate', 'А123BC-777'));
  assert.equal(plates.length, 8);
  assert.equal(plates[0].id, profile.id);
  await request('/clients/' + profile.id, 'PATCH', { plate: 'Х272ХХ 777', phone: '+7 (999) 000-00-11' });
  const oldPlate = (await request(lookup('plate', 'A123BC777')))[0];
  assert.equal(oldPlate.plate, 'Х272ХХ 777');
  assert.deepEqual(oldPlate.previousPlates, ['А123ВС 777']);
  assert.deepEqual(await request(lookup('phone', '89012345678')), []);
  assert.deepEqual(await request(lookup('plate', 'a')), []);
  assert.equal((await as('owner-b')(lookup('plate', 'X272'), 'GET', undefined, 403)).code, 'OFFLINE_ACCOUNT_CHANGED');
  await request(lookup('name', 'Клиент'), 'GET', undefined, 400);
  reopen();
  assert.equal((await request(lookup('phone', '+79990000011')))[0].id, profile.id);

  const previousOrder = await request('/orders', 'POST', {
    enterprise: 'service', plate: 'А303АА777', vin: 'WBA12345678909876', phone: '+7 (903) 111-22-33',
  }, 201);
  const client = (await request(lookup('vin', previousOrder.vin)))[0];
  assert.equal(client.id, 'vin-' + previousOrder.vin);
  assert.equal(client.plate, previousOrder.plate);
});

test('phone-only clients deduplicate by exact phone and keep their owner when the first car is booked', async (t) => {
  const { as, reopen } = await fixture(t);
  const request = as('owner-a');
  const postContact = (name, phone, status = 201) => request('/clients', 'POST', { name, phone, contactOnly: true }, status);
  const directory = async () => (await request('/state?enterprise=service')).clients;
  assert.equal((await postContact('Неизвестный номер', '+7', 400)).code, 'SERVICE_CONTACT_INVALID_PHONE');

  const ownerWithCar = await request('/clients', 'POST', {
    name: 'Клиент с машиной', phone: '8 (901) 123-45-67', plate: 'А302АА777',
  }, 201);
  const sameOwner = await postContact('Имя из звонка', '+7 901 123 45 67', 200);
  assert.equal(sameOwner.id, ownerWithCar.id);
  assert.equal(sameOwner.name, ownerWithCar.name);
  assert.equal(sameOwner.matchedExisting, true);

  const contact = await postContact('Первый звонок', '8-999-123-45-60');
  const unrelated = await postContact(undefined, '+7 (999) 123-45-61');
  assert.equal(contact.plate, '');
  assert.equal(contact.contactOnly, true);
  assert.ok(contact.ownerId);
  assert.notEqual(contact.ownerId, unrelated.ownerId);
  assert.equal(unrelated.name, '');
  const unnamedMatch = await postContact('Введённое имя', '89991234561', 200);
  assert.equal(unnamedMatch.id, unrelated.id);
  assert.equal(unnamedMatch.name, '');
  await request('/clients/' + unrelated.id, 'PATCH', { name: 'Имя уточнили' });
  const nameCleared = await request('/clients/' + unrelated.id, 'PATCH', { name: ' ' });
  assert.equal(nameCleared.name, '');
  assert.equal(nameCleared.phone, unrelated.phone);
  assert.equal((await postContact('Дубль', '9991234560', 200)).id, contact.id);
  assert.equal((await request('/clients/' + contact.id, 'PATCH', {
    phone: '8 999 123 45 61',
  }, 409)).code, 'SERVICE_CONTACT_PHONE_EXISTS');
  const edited = await request('/clients/' + contact.id, 'PATCH', {
    name: 'Имя уточнили', phone: '+79991234562', plate: '',
  });
  assert.equal(edited.id, contact.id);
  assert.equal(edited.contactOnly, true);
  assert.deepEqual(edited.previousPlates, []);
  reopen();
  const lookup = (await request('/clients/lookup?kind=phone&q=89991234562'))[0];
  assert.equal(lookup.ownerId, contact.ownerId);
  assert.equal(lookup.name, edited.name);

  const booking = await request('/orders', 'POST', {
    enterprise: 'service', quickBooking: true, scheduledAt: '2099-05-03T11:00:00+03:00', status: 'scheduled',
    phone: '8 (999) 123-45-62', plate: 'А403АА777', vehicle: 'BMW 5',
  }, 201);
  assert.equal(booking.ownerId, contact.ownerId);
  const profiles = await directory();
  const car = profiles.find(({ ownerId }) => ownerId === contact.ownerId);
  assert.equal(car.plate, booking.plate);
  assert.equal(car.name, edited.name);
  assert.deepEqual(car.orderIds, [booking.id]);
  assert.equal(profiles.some(({ id }) => id === contact.id), false);
  assert.deepEqual(profiles.find(({ id }) => id === unrelated.id).orderIds, []);
  assert.equal((await postContact('Клиент при перезвоне', '+79991234562', 200)).id, car.id);
  await request('/clients/' + contact.id, 'PATCH', { name: 'Обновлённое имя' });
  assert.equal((await directory()).find(({ id }) => id === car.id).name, 'Обновлённое имя');
});

test('autofill from phone-only contacts leaves existing cars and ambiguous phone owners separate', async (t) => {
  const { as } = await fixture(t);
  const request = as('owner-a');
  const phone = '+7 (999) 123-45-80';
  const contact = await request('/clients', 'POST', { name: 'Контакт', phone, contactOnly: true }, 201);
  const car = await request('/clients', 'POST', { name: 'Владелец', phone: '89991234580', plate: 'А403АА797' }, 201);
  const knownCar = await request('/orders', 'POST', { enterprise: 'service', phone, plate: car.plate }, 201);
  assert.equal(knownCar.ownerId, car.ownerId);
  const newCar = await request('/orders', 'POST', { enterprise: 'service', phone, plate: 'А404АА797' }, 201);
  assert.notEqual(newCar.ownerId, car.ownerId);
  assert.notEqual(newCar.ownerId, contact.ownerId);
});

test('unused client cards can be deleted without removing shared owners or order and draft history', async (t) => {
  const { as } = await fixture(t);
  const request = as('owner-a');
  const colleague = as('owner-b');
  const create = (fields) => request('/clients', 'POST', fields, 201);
  const remove = (id, status = 200) => request(`/clients/${id}?enterprise=service`, 'DELETE', undefined, status);
  const directory = async () => (await request('/state?enterprise=service')).clients;
  const contact = await create({ contactOnly: true, name: 'Звонок', phone: '+79991234001' });
  const retained = await create({ ownerId: contact.ownerId, plate: 'А112АА777' });
  const extra = await create({ ownerId: contact.ownerId, plate: 'А113АА777' });
  assert.deepEqual(await remove(extra.id), { id: extra.id });
  assert.deepEqual(await remove(contact.id), { id: contact.id });
  assert.equal((await directory()).find(({ id }) => id === retained.id).phone, contact.phone);
  const newCar = await create({ ownerId: contact.ownerId, plate: 'А114АА777' });
  assert.equal(newCar.ownerId, retained.ownerId);

  const draftClient = await create({ contactOnly: true, name: 'Клиент из черновика', phone: '+79991234002' });
  const draft = { id: randomUUID(), savedAt: new Date().toISOString(), form: { phone: '8 (999) 123-40-02' } };
  await colleague('/order-drafts', 'POST', draft);
  const draftConflict = await remove(draftClient.id, 409);
  assert.equal(draftConflict.code, 'CLIENT_IN_USE');
  assert.match(draftConflict.error, /черновике/);
  assert.equal((await colleague('/order-drafts'))[0].id, draft.id);
  await colleague(`/order-drafts/${draft.id}`, 'DELETE');
  assert.deepEqual(await remove(draftClient.id), { id: draftClient.id });
  await remove(draftClient.id, 404);
  await request('/clients', 'POST', { ownerId: draftClient.ownerId, plate: 'А115АА777' }, 404);
  assert.deepEqual(await request('/clients/lookup?kind=phone&q=89991234002'), []);

  const withOrder = await create({ plate: 'А117АА777' });
  const madeOrder = await request('/orders', 'POST', { enterprise: 'service', plate: withOrder.plate }, 201);
  assert.equal((await remove(withOrder.id, 409)).code, 'CLIENT_IN_USE');
  await request(`/orders/${madeOrder.id}?enterprise=service`, 'DELETE', { confirmed: true, expectedUpdatedAt: madeOrder.updatedAt });
  assert.equal((await remove(withOrder.id, 409)).code, 'CLIENT_IN_USE');

  const derivedOrder = await request('/orders', 'POST', { enterprise: 'service', plate: 'А118АА777' }, 201);
  const derived = (await directory()).find(({ plate }) => plate === derivedOrder.plate);
  assert.equal((await remove(derived.id, 409)).code, 'CLIENT_IN_USE');
});

test('an offline booking without a post and photo retries preserve their result after reopening', async (t) => {
  const { as, reopen } = await fixture(t);
  const request = as('owner-a');
  const offlineUserId = 'owner-a';
  await request('/state?enterprise=service&offlineUserId=owner-a');
  assert.equal((await as('owner-b')('/state?enterprise=service&offlineUserId=owner-a', 'GET', undefined, 403)).code, 'OFFLINE_ACCOUNT_CHANGED');
  const booking = { offlineOperationId: randomUUID(), offlineUserId, enterprise: 'service', status: 'scheduled',
    quickBooking: true, scheduledAt: '2099-05-03T11:00:00+03:00', bayId: null, plate: 'А101АА777' };
  const [saved, retry] = await Promise.all([
    request('/orders', 'POST', booking, 201), request('/orders', 'POST', booking, 201),
  ]);
  assert.deepEqual(retry, saved);
  assert.equal(saved.bayId, null);
  const newClient = { offlineOperationId: randomUUID(), offlineUserId, name: 'Клиент записи', plate: 'А102АА777' };
  const client = await request('/clients', 'POST', newClient, 201);
  const photos = `/orders/${saved.id}/photos`;
  const upload = { offlineOperationId: randomUUID(), offlineUserId, name: 'До ремонта.png', stage: 'intake', base64: image };
  const photo = await request(photos, 'POST', upload, 201);

  reopen();
  assert.deepEqual(await request('/orders', 'POST', booking, 201), saved);
  assert.deepEqual(await request('/clients', 'POST', newClient, 201), client);
  assert.deepEqual(await request(photos, 'POST', upload, 201), photo);
  assert.equal((await request(photos)).length, 1);
  assert.equal((await request('/state?enterprise=service')).orders.length, 1);
  assert.equal((await request('/orders', 'POST', { ...booking, plate: 'А103АА777' }, 409)).code, 'OFFLINE_OPERATION_CONFLICT');
  assert.equal((await as('owner-b')('/clients', 'POST', newClient, 403)).code, 'OFFLINE_ACCOUNT_CHANGED');
  const other = await as('owner-b')('/clients', 'POST', { ...newClient, offlineUserId: 'owner-b', plate: 'А104АА777' }, 201);
  assert.notEqual(other.id, client.id);
});

test('private draft sync retains the latest form and moves photos only after a successful order write', async (t) => {
  const { as, reopen } = await fixture(t);
  const request = as('owner-a');
  const other = as('owner-b');
  const id = randomUUID();
  const draft = { id, orderId: null, recordVersion: null, savedAt: '2026-04-02T12:00:00Z', form: { plate: 'В100ВВ777',
    items: [{ id: 'inspection', kind: 'service', name: 'Диагностика', price: 500, duration: 40 }] },
    offlineOperationId: randomUUID(), offlineUserId: 'owner-a' };
  await request('/order-drafts', 'POST', { ...draft, form: { vin: 532 } }, 400);
  await request('/order-drafts', 'POST', { ...draft, form: { items: [null] } }, 400);
  assert.equal((await request('/order-drafts', 'POST', draft)).id, id);
  const photoPath = `/order-drafts/${id}/photos`;
  const upload = { offlineOperationId: randomUUID(), offlineUserId: 'owner-a', name: 'Осмотр.png', stage: 'intake', base64: image };
  const photo = await request(photoPath, 'POST', upload, 201);
  assert.deepEqual(await request(`${photoPath}/${photo.id}?preview=1`), Buffer.from(image, 'base64'));
  assert.deepEqual(await other('/order-drafts'), []);
  assert.equal((await other('/order-drafts?offlineUserId=owner-a', 'GET', undefined, 403)).code, 'OFFLINE_ACCOUNT_CHANGED');
  await other(photoPath, 'GET', undefined, 404);
  reopen();
  assert.deepEqual(await request(photoPath, 'POST', upload, 201), photo);
  assert.deepEqual(await request('/order-drafts?orderId=&offlineUserId=owner-a'), [{
    id, orderId: null, recordVersion: null, savedAt: '2026-04-02T12:00:00.000Z', form: draft.form,
  }]);
  assert.equal((await request('/order-drafts', 'POST', { ...draft, savedAt: '2026-04-02T11:59:00Z',
    offlineOperationId: randomUUID() }, 409)).code, 'OFFLINE_DRAFT_NEWER');

  const bay = (await request('/state?enterprise=service')).bays[0];
  const booking = { sourceDraftId: id, offlineOperationId: randomUUID(), offlineUserId: 'owner-a', enterprise: 'service',
    status: 'scheduled', quickBooking: true, bayId: bay.id, scheduledAt: '2099-05-03T13:00:00+03:00', ...draft.form };
  await request('/orders', 'POST', { ...booking, scheduledAt: '2099-05-03T03:00:00+03:00' }, 400);
  assert.deepEqual(await request(photoPath), [photo]);
  const saved = await request('/orders', 'POST', booking, 201);
  assert.equal(saved.items[0].duration, 40);
  assert.equal(saved.promisedAt, null);
  assert.deepEqual(await request(`/orders/${saved.id}/photos`), [photo]);
  assert.deepEqual(await request('/order-drafts'), []);
  assert.deepEqual(await request('/orders', 'POST', booking, 201), saved);
  assert.equal((await request('/order-drafts', 'POST', draft, 409)).code, 'OFFLINE_DRAFT_DISCARDED');

  const disposable = { ...draft, id: randomUUID(), offlineOperationId: randomUUID() };
  await request('/order-drafts', 'POST', disposable);
  const discard = { offlineOperationId: randomUUID(), offlineUserId: 'owner-a' };
  assert.deepEqual(await request(`/order-drafts/${disposable.id}`, 'DELETE', discard), { ok: true });
  assert.deepEqual(await request(`/order-drafts/${disposable.id}`, 'DELETE', discard), { ok: true });
  assert.equal((await request('/order-drafts', 'POST', disposable, 409)).code, 'OFFLINE_DRAFT_DISCARDED');
});
