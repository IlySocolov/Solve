import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';

const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCuoAAAAASUVORK5CYII=';
const enterprise = 'service';
const defect = { id: 'mark', zone: 'right', x: 54, y: 30, type: 'chip', note: 'Скол передней двери', photoIds: [] };

async function fixture(t, branchEnterprise = 'detailing') {
  const workspace = createWorkspace(':memory:', { branchEnterprise });
  const server = createServer((request, response) => workspace.handle(request, response, new URL(request.url, 'http://localhost'), {
    requireServiceSession: () => ({ account: { id: request.headers['x-test-user'] ?? 'owner', name: 'Приёмщик' } }),
    photoEmployeeId: () => request.headers['x-test-master'],
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    workspace.close();
  });
  const origin = `http://127.0.0.1:${server.address().port}/api`;
  async function call(path, method = 'GET', body, status = 200, headers = {}) {
    const response = await fetch(origin + path, {
      method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers },
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }
  const upload = (path, name, stage = 'intake') => call(path + '/photos', 'POST', { stage, name, base64: image }, 201);
  return { workspace, call, upload };
}

test('removing saved intake photos checks access and revision and preserves issued evidence', async (t) => {
  const { workspace, call, upload } = await fixture(t);
  const order = await call('/orders', 'POST', {
    enterprise, plate: 'А150АА777', vehicle: 'BMW X5', clientName: 'Никита', phone: '+79990000001',
    items: [{ id: 'polish', name: 'Полировка', price: 1000 }],
  }, 201);
  const path = `/orders/${order.id}`;
  const general = await upload(path, 'Весь автомобиль — Вид спереди.png');
  const tagged = await upload(path, 'Дефект — Скол.png');
  const approval = await upload(path, 'Фото для согласования.png');
  const repair = await upload(path, 'В процессе.png', 'repair');
  const saved = await call(path, 'PATCH', {
    enterprise, detailDefects: [{ ...defect, photoIds: [tagged.id] }],
    items: [{ ...order.items[0], approvalPhotoId: approval.id }],
  });
  await call('/enterprise-profile', 'PATCH', { name: 'Студия Solve', inn: '7701234560', address: 'Москва' });
  const issued = await call(path + '/documents', 'POST', { type: 'handover' }, 201);
  const remove = (photoId, expectedUpdatedAt, status = 200, headers) =>
    call(path + '/photos/' + photoId, 'DELETE', { expectedUpdatedAt }, status, headers);
  assert.equal((await remove(general.id, order.updatedAt, 409)).code, 'ORDER_VERSION_CHANGED');
  await remove(general.id, saved.updatedAt, 403, { 'X-Test-Master': 'master' });
  await remove(repair.id, saved.updatedAt, 409);
  assert.equal((await remove(approval.id, saved.updatedAt, 409)).code, 'ORDER_PHOTO_USED_FOR_APPROVAL');
  assert.equal((await call(path + '/photos')).length, 4);

  const first = await remove(general.id, saved.updatedAt);
  assert.equal(first.photoId, general.id);
  assert.notEqual(first.order.updatedAt, saved.updatedAt);
  const lookup = workspace.db.prepare('SELECT archived_at AS archivedAt, length(content) AS size FROM service_order_photos WHERE id = ?');
  assert.equal(lookup.get(general.id), undefined);

  const second = await remove(tagged.id, first.order.updatedAt);
  assert.deepEqual(second.order.detailDefects, [defect]);
  assert.deepEqual((await call(path + '/current')).detailDefects, [defect]);
  assert.deepEqual((await call(path + '/photos')).map(({ id }) => id).sort(), [approval.id, repair.id].sort());
  await call(path + '/photos/' + tagged.id, 'GET', undefined, 404);
  assert.equal(lookup.get(tagged.id).archivedAt, second.order.updatedAt);
  assert.ok(lookup.get(tagged.id).size > 0);
  assert.deepEqual((await call(path + '/documents'))[0].order, issued.order);
  assert.equal((await call(path + '/history')).filter(({ event }) => event === 'order.photo_removed').length, 2);

  const received = await upload(path, 'Весь автомобиль — Состояние кузова.png');
  await call(path, 'PATCH', { enterprise, status: 'in_progress' });
  await call(path, 'PATCH', { enterprise, status: 'ready' });
  const delivered = await call(path, 'PATCH', { enterprise, status: 'delivered' });
  assert.equal((await remove(received.id, delivered.updatedAt, 409)).code, 'ORDER_PHOTO_DELETE_CLOSED');
  assert.equal((await call(path + '/current')).updatedAt, delivered.updatedAt);
  assert.ok((await call(path + '/photos')).some(({ id }) => id === received.id));
});

test('removing a draft intake photo updates private draft references with the file', async (t) => {
  const { workspace, call, upload } = await fixture(t);
  const id = randomUUID();
  const path = `/order-drafts/${id}`;
  const savedAt = new Date().toISOString();
  const form = { plate: 'А150АА777' };
  await call('/order-drafts', 'POST', { id, savedAt, form });
  const photo = await upload(path, 'Дефект — Скол.png');
  await call('/order-drafts', 'POST', {
    id, savedAt: new Date(Date.parse(savedAt) + 1).toISOString(),
    form: { ...form, detailDefects: [{ ...defect, photoIds: [photo.id] }] },
  });
  const target = path + '/photos/' + photo.id;
  await call(target, 'DELETE', undefined, 404, { 'X-Test-User': 'someone-else' });
  assert.equal((await call(path + '/photos')).length, 1);
  assert.deepEqual(await call(target, 'DELETE'), { photoId: photo.id });
  assert.deepEqual(await call(path + '/photos'), []);
  assert.deepEqual((await call('/order-drafts'))[0].form.detailDefects, [defect]);
  assert.equal(workspace.db.prepare('SELECT id FROM service_order_photos WHERE id = ?').get(photo.id), undefined);
});

test('a service inspection can remove intake photos with a current version', async (t) => {
  const { call, upload } = await fixture(t, 'service');
  const order = await call('/orders', 'POST', { enterprise, plate: 'А150АА777' }, 201);
  const path = `/orders/${order.id}`;
  const photo = await upload(path, 'Осмотр.png');
  const repair = await upload(path, 'Ремонт.png', 'repair');
  const saved = await call(path, 'PATCH', { enterprise, detailDefects: [{ ...defect, photoIds: [photo.id] }] });
  const remove = (photoId, expectedUpdatedAt, status = 200) =>
    call(path + '/photos/' + photoId, 'DELETE', { expectedUpdatedAt }, status);
  assert.equal((await remove(photo.id, order.updatedAt, 409)).code, 'ORDER_VERSION_CHANGED');
  await remove(repair.id, saved.updatedAt, 409);
  const removed = await remove(photo.id, saved.updatedAt);
  assert.equal(removed.photoId, photo.id);
  assert.deepEqual(removed.order.detailDefects, [defect]);
  assert.deepEqual(await call(path + '/photos'), [repair]);
});
