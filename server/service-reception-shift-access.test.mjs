import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';

for (const branchEnterprise of ['service', 'detailing']) {
  test(`reception can book and process intake without assigning workers or moving existing posts in ${branchEnterprise}`, async (t) => {
    const workspace = createWorkspace(':memory:', { branchEnterprise });
    const server = createServer((request, response) => {
      const reception = request.headers['x-test-role'] === 'receptionist';
      return workspace.handle(request, response, new URL(request.url, 'http://localhost'), {
        requireServiceSession: () => ({ account: { id: 'fixture', name: 'Проверка роли' }, canCoordinateServiceShift: !reception }),
        canViewFinancials: !reception,
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
      await new Promise((resolve) => server.close(resolve));
      workspace.close();
    });

    async function call(path, method, data, expected, role = 'administrator') {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
        method, headers: { 'Content-Type': 'application/json', 'X-Test-Role': role }, body: data && JSON.stringify(data),
      });
      const result = await response.json();
      assert.equal(response.status, expected, JSON.stringify(result));
      return result;
    }

    const enterprise = 'service';
    const reception = (path, method, data, expected) => call(path, method, data, expected, 'receptionist');
    const { revision, posts } = workspace.servicePosts();
    const [post, anotherPost] = workspace.saveServicePosts({
      revision, posts: [...posts, { name: 'Пост приёмки' }, { name: 'Пост 2' }],
    }, 'fixture').posts.slice(-2);
    const master = await call('/catalog/employees', 'POST', { enterprise, name: 'Мастер 1' }, 201);
    const anotherMaster = await call('/catalog/employees', 'POST', { enterprise, name: 'Мастер 2' }, 201);
    await call('/enterprise-profile', 'PATCH', { name: 'Станция тестирования', inn: '7701234560', address: 'Тестовый адрес' }, 200);
    const form = {
      enterprise, vehicle: 'Тестовый автомобиль', plate: 'А123ВС777', clientName: 'Клиент',
      phone: '+79990000001', items: [{ id: 'job', name: 'Работа', duration: 30, quantity: 1, price: 100 }],
    };

    const booked = await reception('/orders', 'POST', {
      ...form, status: 'scheduled', scheduledAt: '2099-12-10T09:00:00Z', bayId: post.id,
      ...(branchEnterprise === 'service' && { promisedAt: '2099-12-10T10:00:00Z', readinessMode: 'manual' }),
    }, 201);
    const path = '/orders/' + booked.id;
    const deniedPost = await reception(path, 'PATCH', {
      enterprise, bayId: anotherPost.id, scheduledAt: '2099-12-10T11:00:00Z',
    }, 403);
    assert.equal(deniedPost.code, 'SERVICE_POST_COORDINATION_REQUIRED');
    for (const [field, value] of [
      ['scheduledAt', '2099-12-10T10:00:00Z'],
      ['promisedAt', '2099-12-10T11:00:00Z'],
      ['scheduledAt', null],
    ]) {
      const deniedTime = await reception(path, 'PATCH', { enterprise, [field]: value }, 403);
      assert.equal(deniedTime.code, 'SERVICE_BOOKING_COORDINATION_REQUIRED');
      assert.equal(deniedTime.action.field, field);
    }
    if (branchEnterprise === 'service') {
      const deniedMode = await reception(path, 'PATCH', { enterprise, readinessMode: 'auto' }, 403);
      assert.equal(deniedMode.code, 'SERVICE_BOOKING_COORDINATION_REQUIRED');
    }
    const accepted = await reception(path, 'PATCH', {
      enterprise, status: 'queued', bayId: post.id, notes: 'Авто принято',
      scheduledAt: '2099-12-10T12:00:00+03:00', promisedAt: booked.promisedAt,
      ...(branchEnterprise === 'service' && { readinessMode: 'manual' }),
    }, 200);
    assert.equal(accepted.notes, 'Авто принято');
    assert.equal(accepted.bayId, post.id);
    assert.equal(accepted.scheduledAt, booked.scheduledAt);
    assert.equal(accepted.promisedAt, booked.promisedAt);

    const deniedRebooking = await reception(path, 'PATCH', {
      enterprise, status: 'scheduled', scheduledAt: '2099-12-10T10:00:00Z',
    }, 403);
    assert.equal(deniedRebooking.code, 'SERVICE_BOOKING_COORDINATION_REQUIRED');
    const invalidStart = await reception(path, 'PATCH', { enterprise, status: 'in_progress' }, branchEnterprise === 'service' ? 400 : 409);
    assert.equal(invalidStart.code, 'ORDER_MASTER_REQUIRED');
    const deniedOrderMaster = await reception(path, 'PATCH', { enterprise, employeeId: anotherMaster.id }, 403);
    assert.equal(deniedOrderMaster.code, 'SERVICE_ASSIGNMENT_COORDINATION_REQUIRED');
    const deniedWorkMaster = await reception(path, 'PATCH', {
      enterprise, items: [{ ...form.items[0], employeeId: anotherMaster.id }],
    }, 403);
    assert.equal(deniedWorkMaster.code, 'SERVICE_ASSIGNMENT_COORDINATION_REQUIRED');
    const deniedInitialAssignment = await reception('/orders', 'POST', { ...form, bayId: anotherPost.id }, 403);
    assert.equal(deniedInitialAssignment.code, 'SERVICE_POST_COORDINATION_REQUIRED');
    if (branchEnterprise === 'detailing') {
      const deniedTeam = await reception(path, 'PATCH', {
        enterprise, detailPerformers: [{ employeeId: anotherMaster.id, percent: 0 }],
      }, 403);
      assert.equal(deniedTeam.code, 'SERVICE_ASSIGNMENT_COORDINATION_REQUIRED');
      const acceptedFromBookedSlot = await reception('/orders', 'POST', {
        ...form, plate: 'А123ВС778', status: 'queued', scheduledAt: '2099-12-10T10:00:00Z', bayId: anotherPost.id,
      }, 201);
      assert.equal(acceptedFromBookedSlot.bayId, anotherPost.id);
    }

    const assignments = branchEnterprise === 'detailing' ? { detailPerformers: [{ employeeId: master.id, percent: 0 }] }
      : { employeeId: master.id, items: [{ ...form.items[0], employeeId: master.id }] };
    const coordinated = await call(path, 'PATCH', { enterprise, bayId: anotherPost.id, ...assignments }, 200);
    assert.equal(coordinated.employeeId, master.id);
    if (branchEnterprise === 'detailing') {
      await reception(path, 'PATCH', { enterprise, detailPerformers: null }, 400);
      const deniedTeamRemoval = await reception(path, 'PATCH', { enterprise, detailPerformers: [] }, 403);
      assert.equal(deniedTeamRemoval.code, 'SERVICE_ASSIGNMENT_COORDINATION_REQUIRED');
    }
    const started = await reception(path, 'PATCH', {
      enterprise, status: 'in_progress', bayId: coordinated.bayId, ...assignments,
    }, 200);
    assert.equal(started.status, 'in_progress');
    assert.equal(started.employeeId, master.id);
    assert.equal(started.bayId, anotherPost.id);
    assert.equal((await reception(path + '/current', 'GET', undefined, 200)).status, 'in_progress');

    const file = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCuoAAAAASUVORK5CYII=';
    await reception(path + '/photos', 'POST', { name: 'Приёмка.png', stage: 'intake', base64: file }, 201);
    await reception(path + '/documents', 'POST', { type: 'handover' }, 201);
  });
}
