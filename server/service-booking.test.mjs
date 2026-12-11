import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { detailingReadyTime, detailingWorkDuration, serviceBookingHours, serviceBookingRange, serviceBookingTimeAllowed } from '../shared/service-booking.mjs';
import { createWorkspace } from './crm-workspace.mjs';
import { saveOrderFields } from './orders.mjs';

test('service booking hours use the Moscow clock and distinguish closing boundaries', () => {
  assert.deepEqual(serviceBookingHours(), { opens: 540, closes: 1080 });
  assert.equal(serviceBookingTimeAllowed('2030-02-02T06:00:00Z'), true);
  assert.equal(serviceBookingTimeAllowed('2030-02-02T15:00:00Z'), false);
  assert.equal(serviceBookingTimeAllowed('2030-02-02T15:00:00Z', null, { closingAllowed: true }), true);
  assert.equal(serviceBookingTimeAllowed('2030-02-02T15:00:00.001Z', null, { closingAllowed: true }), false);

  const overnight = { opensAt: '20:00', closesAt: '02:00' };
  assert.deepEqual(serviceBookingHours(overnight), { opens: 1200, closes: 1560 });
  assert.equal(serviceBookingTimeAllowed('01:59', overnight), true);
  assert.equal(serviceBookingTimeAllowed('02:00', overnight), false);
  assert.equal(serviceBookingTimeAllowed('02:00', overnight, { closingAllowed: true }), true);
  assert.equal(serviceBookingTimeAllowed('12:00', overnight), false);
});

async function testWorkspace(t, options) {
  const workspace = createWorkspace(':memory:', options);
  const auth = { requireServiceSession: () => ({ account: { id: 'booking-test-user', role: 'client' } }) };
  const server = createServer((request, response) => {
    void workspace.handle(request, response, new URL(request.url, 'http://localhost'), auth);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    workspace.close();
  });

  const base = `http://127.0.0.1:${server.address().port}/api`;
  async function request(path, method = 'GET', body) {
    const response = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    return [response.status, await response.json()];
  }
  return { request, workspace };
}

async function addAssignee(request, name = 'Мастер филиала') {
  const [status, employee] = await request('/catalog/employees', 'POST', { enterprise: 'service', name });
  assert.equal(status, 201);
  return employee.id;
}

test('automatic service readiness follows catalog work, quantities and approval without replacing a manual promise', async (t) => {
  const { request, workspace } = await testWorkspace(t);
  const enterprise = 'service';
  const moscow = (time) => `2030-03-01T${time}:00+03:00`;
  const iso = (time) => new Date(moscow(time)).toISOString();
  const [, catalogWork] = await request('/catalog/services', 'POST', {
    enterprise, name: 'Полировка для проверки готовности', duration: 95, price: 2500,
  });
  const [createdStatus, created] = await request('/orders', 'POST', {
    enterprise, status: 'scheduled', plate: 'AA701', scheduledAt: moscow('10:00'), readinessMode: 'auto',
    items: [{ id: 'polish', serviceId: catalogWork.id, name: catalogWork.name, price: 2500 }],
  });
  assert.equal(createdStatus, 201);
  assert.equal(created.items[0].duration, 95);
  assert.equal(created.promisedAt, iso('12:00'));
  const path = `/orders/${created.id}`;
  const [addedStatus, added] = await request(path, 'PATCH', { enterprise, items: [
    ...created.items,
    { id: 'second-polish', name: catalogWork.name, serviceId: catalogWork.id, price: 2500, quantity: 2 },
    { id: 'pending', name: 'Дополнительная очистка', price: 1500, duration: 40, approval: 'pending', approvalReason: 'Ожидает ответа' },
  ] });
  assert.equal(addedStatus, 200);
  assert.equal(added.readinessMode, 'auto');
  assert.equal(added.promisedAt, iso('15:00'));
  const [, approval] = await request(path + '/approval-link', 'POST', {});
  workspace.publicApproval('respond', { token: approval.token, itemId: 'pending', decision: 'approved' });
  const [, confirmed] = await request(path + '/current');
  assert.equal(confirmed.promisedAt, iso('15:30'));
  const [, booking] = await request('/booking/state?enterprise=service');
  assert.equal(booking.orders.find(({ id }) => id === created.id).promisedAt, iso('15:30'));

  const [manualStatus, manual] = await request(path, 'PATCH', { enterprise, promisedAt: moscow('16:00') });
  assert.equal(manualStatus, 200);
  assert.equal(manual.readinessMode, 'manual');
  const [, adjusted] = await request(path, 'PATCH', { enterprise, items: manual.items.map((item) => ({ ...item, duration: 0 })) });
  assert.equal(adjusted.promisedAt, iso('16:00'));
  assert.deepEqual(adjusted.items.map(({ duration }) => duration), [0, 0, 0]);
  const [, noWork] = await request(path, 'PATCH', { enterprise, readinessMode: 'auto' });
  assert.equal(noWork.promisedAt, null);
});

test('starting service work recalculates automatic readiness from the actual start', () => {
  const enterprise = 'service';
  const catalog = { services: [], bays: [{ id: 'post-a' }], employees: [{ id: 'employee-a' }] };
  const [arrival, startedAt] = ['2030-03-01T07:00:00.000Z', '2030-03-01T08:20:00.000Z'];
  const order = saveOrderFields(null, {
    plate: 'AA701', scheduledAt: arrival, readinessMode: 'auto', bayId: 'post-a', employeeId: 'employee-a',
    items: [{ name: 'Полировка', price: 2500, duration: 30 }],
  }, enterprise, catalog, arrival);
  assert.equal(order.promisedAt, '2030-03-01T07:30:00.000Z');
  const started = saveOrderFields(order, { status: 'in_progress' }, enterprise, catalog, startedAt);
  assert.equal(started.startedAt, startedAt);
  assert.equal(started.promisedAt, '2030-03-01T09:00:00.000Z');

  const earlyStart = '2030-03-01T06:25:00.000Z';
  const startedEarly = saveOrderFields(order, { status: 'in_progress' }, enterprise, catalog, earlyStart);
  assert.equal(startedEarly.startedAt, earlyStart);
  assert.equal(startedEarly.promisedAt, arrival);
});

test('a customer can approve extra work even when its estimate reaches another reservation', async (t) => {
  const { request, workspace } = await testWorkspace(t);
  const [, { bays: [post] }] = await request('/state?enterprise=service');
  const at = (time) => new Date(`2030-03-01T${time}:00+03:00`).toISOString();
  const common = { enterprise: 'service', status: 'scheduled', bayId: post.id };
  const [created, first] = await request('/orders', 'POST', {
    ...common, plate: 'AA701', scheduledAt: at('10:00'), readinessMode: 'auto', items: [
      { id: 'initial', name: 'Осмотр', price: 2500, duration: 30 },
      { id: 'extra', name: 'Полировка', price: 4200, duration: 90, approval: 'pending', approvalReason: 'Видны царапины' },
    ],
  });
  assert.equal(created, 201);
  assert.equal(first.promisedAt, at('10:30'));
  const [booked, second] = await request('/orders', 'POST', {
    ...common, plate: 'AA702', scheduledAt: at('11:00'), promisedAt: at('12:00'),
  });
  assert.equal(booked, 201);
  const [, { token }] = await request(`/orders/${first.id}/approval-link`, 'POST', {});
  workspace.publicApproval('respond', { token, itemId: 'extra', decision: 'approved' });
  const [, current] = await request(`/orders/${first.id}/current`);
  assert.equal(current.items.find(({ id }) => id === 'extra').approval, 'approved');
  assert.equal(current.promisedAt, at('10:30'));
  assert.equal((await request(`/orders/${second.id}/current`))[1].scheduledAt, at('11:00'));
});

test('service booking state returns calendar data and approved work only', async t => {
  const { request } = await testWorkspace(t);
  const route = '/booking/state?enterprise=service';
  const [, initial] = await request(route);
  assert.ok(initial.bays.length);
  assert.equal((await request('/enterprise-profile', 'PATCH', { opensAt: '08:00', closesAt: '20:00' }))[0], 200);

  const booked = {
    enterprise: 'service', status: 'scheduled', plate: 'AA701', bayId: initial.bays[0].id,
    scheduledAt: '2030-03-01T10:00:00+03:00', promisedAt: '2030-03-01T12:00:00+03:00',
    clientName: 'Клиент записи', notes: 'Проверить тормоза',
    items: [
      { name: 'Диагностика тормозов', price: 600, quantity: 2, duration: 30 },
      { name: 'Несогласованная работа', price: 450, duration: 45, approval: 'pending', approvalReason: 'План' },
      { kind: 'part', name: 'Колодка', price: 500 },
    ],
  };
  const [bookedStatus, order] = await request('/orders', 'POST', booked);
  assert.equal(bookedStatus, 201);
  const employeeId = await addAssignee(request);
  const [activeStatus, active] = await request('/orders', 'POST', { enterprise: 'service', status: 'in_progress',
    plate: 'AA702', bayId: initial.bays[0].id, employeeId, items: [{ name: 'Осмотр', price: 100 }] });
  assert.equal(activeStatus, 201);
  const [queuedStatus, queued] = await request('/orders', 'POST', { enterprise: 'service', plate: 'AA703' });
  assert.equal(queuedStatus, 201);

  const [status, snapshot] = await request(route + '&offlineUserId=booking-test-user');
  assert.equal(status, 200);
  assert.deepEqual(Object.keys(snapshot).sort(), ['bays', 'enterpriseProfile', 'orders']);
  assert.deepEqual(snapshot.enterpriseProfile, { opensAt: '08:00', closesAt: '20:00' });
  assert.deepEqual(snapshot.bays, initial.bays);
  assert.ok(snapshot.orders.some(({ id, status: state }) => id === active.id && state === 'in_progress'));
  assert.ok(!snapshot.orders.some(({ id }) => id === queued.id));
  const card = snapshot.orders.find(({ id }) => id === order.id);
  assert.equal(card.updatedAt, order.updatedAt);
  assert.equal(card.clientName, booked.clientName);
  assert.equal(card.notes, booked.notes);
  const { start, end } = serviceBookingRange(card);
  assert.deepEqual([start, end], [Date.parse(booked.scheduledAt), Date.parse(booked.promisedAt)]);
  assert.deepEqual(card.items, [
    { id: order.items[0].id, name: booked.items[0].name, kind: 'service', approval: 'approved', quantity: 2, duration: 30 },
  ]);
  for (const field of ['total', 'vin', 'payments', 'estimateHistory']) assert.ok(!Object.hasOwn(card, field));
  const [differentAccount, error] = await request(route + '&offlineUserId=wrong-user');
  assert.equal(differentAccount, 403);
  assert.equal(error.code, 'OFFLINE_ACCOUNT_CHANGED');
  assert.equal((await request('/booking/state?enterprise=wash'))[0], 404);
});

test('service booking writes respect profile hours and preserve old bookings and walk-ins', async (t) => {
  const { request } = await testWorkspace(t);
  const appointment = {
    enterprise: 'service',
    plate: 'А123ВС777',
    status: 'scheduled',
    scheduledAt: '2030-02-02T09:00:00+03:00',
    promisedAt: '2030-02-03T18:00:00+03:00',
  };
  for (const times of [
    { scheduledAt: '2030-02-02T08:59:00+03:00' },
    { scheduledAt: '2030-02-02T18:00:00+03:00' },
    { promisedAt: '2030-02-03T18:01:00+03:00' },
  ]) {
    const [status, error] = await request('/orders', 'POST', { ...appointment, ...times });
    assert.equal(status, 400);
    assert.equal(error.code, 'SERVICE_BOOKING_OUTSIDE_HOURS');
  }
  const [created, order] = await request('/orders', 'POST', appointment);
  assert.equal(created, 201);
  const path = `/orders/${order.id}`;

  assert.equal((await request('/enterprise-profile', 'PATCH', { opensAt: '20:00', closesAt: '02:00' }))[0], 200);
  const [edited, saved] = await request(path, 'PATCH', { ...appointment, notes: 'Сохраняем старое время.' });
  assert.equal(edited, 200);
  assert.equal(saved.scheduledAt, order.scheduledAt);
  assert.equal(saved.promisedAt, order.promisedAt);
  const [outsidePromise, promiseError] = await request(path, 'PATCH', { ...appointment, promisedAt: '2030-02-04T03:00:00+03:00' });
  assert.equal(outsidePromise, 400);
  assert.equal(promiseError.code, 'SERVICE_BOOKING_OUTSIDE_HOURS');
  assert.equal(promiseError.action.field, 'promisedAt');
  const [updated, newPromise] = await request(path, 'PATCH', { ...appointment, promisedAt: '2030-02-04T01:00:00+03:00' });
  assert.equal(updated, 200);
  assert.equal(newPromise.scheduledAt, order.scheduledAt);
  assert.equal((await request(path, 'PATCH', { enterprise: 'service', status: 'queued' }))[0], 200);
  const [outsideQueue, queueError] = await request('/orders', 'POST', { ...appointment, status: 'queued' });
  assert.equal(outsideQueue, 400);
  assert.equal(queueError.code, 'SERVICE_BOOKING_OUTSIDE_HOURS');
  assert.equal(queueError.action.field, 'scheduledAt');
  const [walkInResult, walkIn] = await request('/orders', 'POST', { enterprise: 'service', plate: 'А124ВС777' });
  assert.equal(walkInResult, 201);
  assert.equal(walkIn.scheduledAt, null);
  assert.equal((await request('/orders', 'POST', {
    ...appointment,
    scheduledAt: '2030-02-02T23:30:00+03:00',
    promisedAt: '2030-02-03T02:00:00+03:00',
  }))[0], 201);

  const [closedForBooking, closingError] = await request(`/orders/${walkIn.id}`, 'PATCH', {
    enterprise: 'service', scheduledAt: '2030-02-04T02:00:00+03:00',
  });
  assert.equal(closedForBooking, 400);
  assert.equal(closingError.action.field, 'scheduledAt');
  const [, { bays: [bay] }] = await request('/state?enterprise=service');
  const employeeId = await addAssignee(request);
  const [working, inProgress] = await request(`/orders/${walkIn.id}`, 'PATCH', {
    enterprise: 'service', status: 'in_progress', items: [{ name: 'Диагностика', price: 100 }],
    bayId: bay.id, employeeId, promisedAt: '2030-02-04T02:00:00+03:00',
  });
  assert.equal(working, 200);
  assert.equal(inProgress.scheduledAt, null);
  assert.equal(inProgress.promisedAt, '2030-02-03T23:00:00.000Z');
  const [pastClosing, workingHoursError] = await request(`/orders/${walkIn.id}`, 'PATCH', {
    enterprise: 'service', promisedAt: '2030-02-04T02:01:00+03:00',
  });
  assert.equal(pastClosing, 400);
  assert.equal(workingHoursError.code, 'SERVICE_BOOKING_OUTSIDE_HOURS');

  const [, wash] = await request('/state?enterprise=wash');
  const [added, service] = await request('/catalog/services', 'POST', {
    enterprise: 'wash', name: 'Мойка кузова', price: 1000, duration: 30, vehicleCategoryId: wash.vehicleCategories[0].id,
  });
  assert.equal(added, 201);
  assert.equal((await request('/orders', 'POST', {
    ...appointment,
    enterprise: 'wash',
    bayId: wash.bays[0].id,
    vehicleCategoryId: service.vehicleCategoryId,
    items: [{ serviceId: service.id }],
  }))[0], 201);
});

test('service posts reject overlapping creates, time edits and transfers while preserving legacy orders', async (t) => {
  const { request, workspace } = await testWorkspace(t);
  const [, state] = await request('/state?enterprise=service');
  const [first, second] = state.bays;
  const at = (clock) => `2030-03-01T${clock}:00+03:00`;
  const planned = { enterprise: 'service', status: 'scheduled', bayId: first.id, scheduledAt: at('09:00'), promisedAt: at('11:00') };
  const [created, original] = await request('/orders', 'POST', { ...planned, plate: 'AA001' });
  assert.equal(created, 201);
  const [taken, error] = await request('/orders', 'POST', { ...planned, plate: 'AA002', scheduledAt: at('10:00') });
  assert.equal(taken, 409);
  assert.equal(error.code, 'SERVICE_BOOKING_CONFLICT');
  assert.equal(error.conflict.orderId, original.id);
  assert.equal(error.conflict.orderNumber, original.number);
  assert.equal(error.conflict.bayId, first.id);

  const [atEnd, adjacent] = await request('/orders', 'POST', { ...planned, plate: 'AA003', scheduledAt: at('11:00'), promisedAt: null });
  assert.equal(atEnd, 201);
  assert.equal(adjacent.promisedAt, null);
  const adjacentPath = `/orders/${adjacent.id}`;
  assert.equal((await request(adjacentPath, 'PATCH', { enterprise: 'service', scheduledAt: at('10:00') }))[0], 409);

  const [onSecond, move] = await request('/orders', 'POST', { ...planned, bayId: second.id, plate: 'AA004', promisedAt: null });
  assert.equal(onSecond, 201);
  const movedPath = `/orders/${move.id}`;
  assert.equal((await request(movedPath, 'PATCH', { enterprise: 'service', bayId: first.id }))[0], 409);

  const contenders = await Promise.all(['AA005', 'AA006'].map((plate) => request('/orders', 'POST', {
    ...planned, scheduledAt: at('14:00'), promisedAt: null, plate, quickBooking: true,
  })));
  assert.deepEqual(contenders.map(([status]) => status).sort(), [201, 409]);
  const quick = contenders.find(([status]) => status === 201)[1];
  assert.equal(quick.promisedAt, null);
  assert.equal((await request('/orders', 'POST', { ...planned, plate: 'AA007', scheduledAt: at('14:30'), promisedAt: null }))[0], 201);

  const oldConflict = { ...move, bayId: first.id };
  workspace.db.prepare("UPDATE orders SET document = ? WHERE enterprise = 'service' AND id = ?")
    .run(JSON.stringify(oldConflict), oldConflict.id);
  assert.equal((await request(movedPath, 'PATCH', { enterprise: 'service', notes: 'Existing conflict' }))[0], 200);
  assert.equal((await request(movedPath, 'PATCH', { enterprise: 'service', status: 'cancelled' }))[0], 200);

  const employeeId = await addAssignee(request);
  const task = { enterprise: 'service', bayId: second.id, employeeId, status: 'in_progress', items: [{ name: 'Work', price: 1 }] };
  const [started, busy] = await request('/orders', 'POST', { ...task, plate: 'AA008' });
  assert.equal(started, 201);
  const [activeConflict, activeError] = await request('/orders', 'POST', { ...task, plate: 'AA009' });
  assert.equal(activeConflict, 409);
  assert.equal(activeError.conflict.orderId, busy.id);
  assert.equal((await request('/orders', 'POST', { ...planned, bayId: second.id, plate: 'AA010' }))[0], 201);
  assert.equal((await request('/orders', 'POST', { enterprise: 'service', bayId: second.id, plate: 'AA011' }))[0], 201);

  const service = { enterprise: 'service' };
  const waitingPath = `/orders/${busy.id}`;
  const [pausedStatus, paused] = await request(waitingPath, 'PATCH', { ...service, status: 'waiting', waitReason: 'Ждём запчасть' });
  assert.equal(pausedStatus, 200);
  assert.equal(paused.bayId, second.id);
  assert.equal(serviceBookingRange(paused), null);

  const [replacementStatus, replacement] = await request('/orders', 'POST', { ...task, plate: 'AA012' });
  assert.equal(replacementStatus, 201);
  const [resumeStatus, resumeConflict] = await request(waitingPath, 'PATCH', { ...service, status: 'in_progress' });
  assert.equal(resumeStatus, 409);
  assert.equal(resumeConflict.conflict.orderId, replacement.id);
  assert.equal((await request(`/orders/${replacement.id}`, 'PATCH', { ...service, status: 'waiting', waitReason: 'Ждём согласование' }))[0], 200);
  assert.equal((await request(waitingPath, 'PATCH', { ...service, status: 'in_progress' }))[0], 200);
});

test('planned records and active work can overlap on one service post', async t => {
  const { request } = await testWorkspace(t);
  const [, { bays: [first, second] }] = await request('/state?enterprise=service');
  const employeeId = await addAssignee(request);
  const at = (clock) => new Date(`2030-03-01T${clock}:00+03:00`).toISOString();
  const work = { enterprise: 'service', employeeId, items: [{ name: 'Диагностика', price: 600 }] };
  const [working, current] = await request('/orders', 'POST', {
    ...work, plate: 'AA210', status: 'in_progress', bayId: first.id, promisedAt: at('12:00'),
  });
  assert.equal(working, 201);

  const booking = { enterprise: 'service', status: 'scheduled', bayId: first.id,
    scheduledAt: at('09:00'), promisedAt: at('10:00'), quickBooking: true };
  const [booked, appointment] = await request('/orders', 'POST', { ...booking, plate: 'AA211' });
  assert.equal(booked, 201);
  const [resized, longer] = await request(`/orders/${appointment.id}`, 'PATCH', {
    enterprise: 'service', expectedUpdatedAt: appointment.updatedAt, promisedAt: at('10:30'),
  });
  assert.equal(resized, 200);
  assert.equal(longer.promisedAt, at('10:30'));
  const [scheduledConflict, reserved] = await request('/orders', 'POST', {
    ...booking, plate: 'AA212', scheduledAt: at('10:00'), promisedAt: at('11:00'),
  });
  assert.equal(scheduledConflict, 409);
  assert.equal(reserved.conflict.orderId, appointment.id);

  const [createdMove, move] = await request('/orders', 'POST', {
    ...booking, plate: 'AA213', bayId: second.id, scheduledAt: at('11:00'), promisedAt: at('11:30'),
  });
  assert.equal(createdMove, 201);
  const [moved, relocated] = await request(`/orders/${move.id}`, 'PATCH', {
    enterprise: 'service', expectedUpdatedAt: move.updatedAt, bayId: first.id,
  });
  assert.equal(moved, 200);
  assert.equal(relocated.bayId, first.id);

  const [queuedConflict, occupied] = await request('/orders', 'POST', {
    ...work, plate: 'AA214', status: 'queued', bayId: first.id, scheduledAt: at('11:30'), promisedAt: at('12:00'),
  });
  assert.equal(queuedConflict, 409);
  assert.equal(occupied.conflict.orderId, current.id);

  assert.equal((await request('/orders', 'POST', { ...booking, plate: 'AA215', bayId: second.id }))[0], 201);
  const [createdQueue, queued] = await request('/orders', 'POST', { ...work, plate: 'AA216' });
  assert.equal(createdQueue, 201);
  const [started, active] = await request(`/orders/${queued.id}`, 'PATCH', {
    enterprise: 'service', status: 'in_progress', bayId: second.id, promisedAt: at('12:00'),
  });
  assert.equal(started, 200);
  assert.equal(active.status, 'in_progress');
  const [doubleWork, blocked] = await request('/orders', 'POST', {
    ...work, plate: 'AA217', status: 'in_progress', bayId: second.id, promisedAt: at('12:30'),
  });
  assert.equal(doubleWork, 409);
  assert.equal(blocked.conflict.orderId, active.id);
});

test('service work starts with an active post and an order or per-work assignee', async t => {
  const { request, workspace } = await testWorkspace(t);
  const [, { bays: [bay, anotherBay] }] = await request('/state?enterprise=service');
  const firstEmployee = await addAssignee(request, 'Первый мастер');
  const secondEmployee = await addAssignee(request, 'Второй мастер');
  const service = { enterprise: 'service' };
  const start = { ...service, status: 'in_progress' };
  const items = [
    { id: 'inspection', name: 'Диагностика', price: 800, employeeId: firstEmployee },
    { id: 'repair', name: 'Ремонт', price: 1200 },
    { id: 'polish', name: 'Полировка', price: 1000, approval: 'pending', approvalReason: 'Звонок клиенту' },
  ];
  const [created, order] = await request('/orders', 'POST', { ...service, plate: 'AA401', items });
  assert.equal(created, 201);
  const patch = (data) => request(`/orders/${order.id}`, 'PATCH', { ...service, ...data });
  const [missingPost, postError] = await patch(start);
  assert.equal(missingPost, 400);
  assert.equal(postError.code, 'SERVICE_BAY_REQUIRED');
  assert.deepEqual(postError.action, { field: 'bayId' });
  const [unassigned, assigneeError] = await patch({ ...start, bayId: bay.id });
  assert.equal(unassigned, 400);
  assert.equal(assigneeError.code, 'ORDER_MASTER_REQUIRED');
  assert.deepEqual(assigneeError.action, { field: 'employeeId', itemIds: ['repair'] });
  const [, unchanged] = await request(`/orders/${order.id}/current`);
  assert.equal(unchanged.status, 'queued');
  assert.equal(unchanged.startedAt, null);
  const [started, work] = await patch({ ...start, bayId: bay.id,
    items: order.items.map((item) => item.id === 'repair' ? { ...item, employeeId: secondEmployee } : item),
  });
  assert.equal(started, 200);
  assert.equal(work.status, 'in_progress');
  assert.equal(work.employeeId, null);
  assert.equal(work.items.find(({ id }) => id === 'polish').employeeId, null);

  const materialOnly = { ...start, plate: 'AA402', bayId: anotherBay.id, items: [{ name: 'Колодки', kind: 'part', price: 4200 }] };
  const [missingMaster, masterError] = await request('/orders', 'POST', materialOnly);
  assert.equal(missingMaster, 400);
  assert.equal(masterError.code, 'ORDER_MASTER_REQUIRED');
  assert.deepEqual(masterError.action, { field: 'employeeId' });
  const [withMaster, assigned] = await request('/orders', 'POST', { ...materialOnly, employeeId: firstEmployee });
  assert.equal(withMaster, 201);
  assert.equal(assigned.employeeId, firstEmployee);

  const legacy = { ...assigned, employeeId: null, bayId: null };
  workspace.db.prepare('UPDATE orders SET document = ? WHERE enterprise = ? AND id = ?')
    .run(JSON.stringify(legacy), 'service', legacy.id);
  const legacyPath = `/orders/${legacy.id}`;
  assert.equal((await request(legacyPath, 'PATCH', { ...service, notes: 'Редактируем уже начатый наряд.' }))[0], 200);
  assert.equal((await request(legacyPath, 'PATCH', { ...service, status: 'ready' }))[0], 200);
});

test('service bookings can share an unassigned time and move onto or off a post', async t => {
  const { request } = await testWorkspace(t);
  const [, { bays: [post] }] = await request('/state?enterprise=service');
  const scheduledAt = '2030-03-01T06:00:00.000Z';
  const promisedAt = '2030-03-01T07:00:00.000Z';
  const booking = { enterprise: 'service', status: 'scheduled', scheduledAt };

  const [booked, quick] = await request('/orders', 'POST', {
    ...booking, quickBooking: true, bayId: null, plate: 'AA220', vin: 'WBA12345678901234',
  });
  assert.equal(booked, 201);
  assert.deepEqual([quick.bayId, quick.status, quick.scheduledAt, quick.promisedAt, quick.vin],
    [null, 'scheduled', scheduledAt, null, 'WBA12345678901234']);
  const [bookedRange, range] = await request('/orders', 'POST', {
    ...booking, bayId: '', plate: 'AA221', promisedAt,
  });
  assert.equal(bookedRange, 201);
  assert.deepEqual([range.bayId, range.scheduledAt, range.promisedAt], [null, scheduledAt, promisedAt]);

  const onPost = { ...booking, bayId: post.id, promisedAt };
  const [bookedOnPost, assigned] = await request('/orders', 'POST', { ...onPost, plate: 'AA222' });
  assert.equal(bookedOnPost, 201);
  const [unassigned, removed] = await request(`/orders/${assigned.id}`, 'PATCH', {
    enterprise: 'service', bayId: null, expectedUpdatedAt: assigned.updatedAt,
  });
  assert.equal(unassigned, 200);
  assert.deepEqual([removed.bayId, removed.scheduledAt, removed.promisedAt], [null, scheduledAt, promisedAt]);
  const [bookedReplacement, replacement] = await request('/orders', 'POST', { ...onPost, plate: 'AA223' });
  assert.equal(bookedReplacement, 201);

  const assignPost = { enterprise: 'service', bayId: post.id, expectedUpdatedAt: quick.updatedAt };
  const [blocked, conflict] = await request(`/orders/${quick.id}`, 'PATCH', assignPost);
  assert.equal(blocked, 409);
  assert.equal(conflict.conflict.orderId, replacement.id);
  assert.equal((await request(`/orders/${replacement.id}`, 'PATCH', { enterprise: 'service', status: 'cancelled' }))[0], 200);
  const [reassigned, point] = await request(`/orders/${quick.id}`, 'PATCH', assignPost);
  assert.equal(reassigned, 200);
  assert.deepEqual([point.bayId, point.scheduledAt, point.promisedAt], [post.id, scheduledAt, null]);

  const noPost = { ...booking, bayId: null, quickBooking: true, plate: 'AA224' };
  const [missingTime, time] = await request('/orders', 'POST', { ...noPost, scheduledAt: null });
  assert.equal(missingTime, 400);
  assert.equal(time.action.field, 'scheduledAt');
  const [outside, hours] = await request('/orders', 'POST', { ...noPost, scheduledAt: '2030-03-01T05:30:00Z' });
  assert.equal(outside, 400);
  assert.equal(hours.code, 'SERVICE_BOOKING_OUTSIDE_HOURS');
  const [past, interval] = await request('/orders', 'POST', { ...noPost, scheduledAt: '2000-03-01T06:00:00Z' });
  assert.equal(past, 409);
  assert.equal(interval.action.field, 'scheduledAt');
  const [invalidVin, vin] = await request('/orders', 'POST', { ...noPost, vin: 'некорректный' });
  assert.equal(invalidVin, 400);
  assert.match(vin.error, /VIN/);
});

test('moving a service booking changes its post and both times in the same versioned write', async (t) => {
  const { request } = await testWorkspace(t);
  const [, state] = await request('/state?enterprise=service');
  const [first, second] = state.bays;
  const at = (clock) => new Date(`2030-03-01T${clock}:00+03:00`).toISOString();
  const booking = { enterprise: 'service', status: 'scheduled', plate: 'AA100', bayId: first.id,
    scheduledAt: at('09:00'), promisedAt: at('10:00') };
  const [created, original] = await request('/orders', 'POST', booking);
  assert.equal(created, 201);
  const path = `/orders/${original.id}`;
  const [saved, moved] = await request(path, 'PATCH', { enterprise: 'service', bayId: second.id,
    scheduledAt: at('11:30'), promisedAt: at('12:30'), expectedUpdatedAt: original.updatedAt });
  assert.equal(saved, 200);
  assert.deepEqual([moved.bayId, moved.scheduledAt, moved.promisedAt], [second.id, at('11:30'), at('12:30')]);
  const range = serviceBookingRange(moved);
  assert.equal(range.end - range.start, serviceBookingRange(original).end - serviceBookingRange(original).start);
  const [stale, conflict] = await request(path, 'PATCH', { ...booking, expectedUpdatedAt: original.updatedAt });
  assert.equal(stale, 409);
  assert.equal(conflict.code, 'ORDER_VERSION_CHANGED');
  assert.deepEqual((await request(path + '/current'))[1], moved);
});

test('service quick booking and the client directory share a private owner across cars', async (t) => {
  const { request } = await testWorkspace(t);
  const phone = '+7 900 000 00 77';
  const [first, owner] = await request('/clients', 'POST', { name: 'One owner', phone, plate: 'AA101' });
  assert.equal(first, 201);
  assert.ok(owner.ownerId);
  const [another, otherPerson] = await request('/clients', 'POST', { name: 'Other owner', phone, plate: 'AA102' });
  assert.equal(another, 201);
  assert.notEqual(otherPerson.ownerId, owner.ownerId);
  const [added, car] = await request('/clients', 'POST', { ownerId: owner.ownerId, plate: 'AA103' });
  assert.equal(added, 201);
  assert.equal(car.ownerId, owner.ownerId);
  assert.equal(car.name, owner.name);
  const [, initial] = await request('/state?enterprise=service');
  const [walkInCreated, walkIn] = await request('/orders', 'POST', { enterprise: 'service', plate: 'AA106' });
  assert.equal(walkInCreated, 201);
  assert.equal((await request(`/orders/${walkIn.id}`, 'PATCH', { enterprise: 'service', clientName: 'Walk in', phone }))[0], 200);
  const [created, appointment] = await request('/orders', 'POST', {
    enterprise: 'service', status: 'scheduled', quickBooking: true, bayId: initial.bays[0].id,
    scheduledAt: '2030-03-01T09:00:00+03:00', ownerId: owner.ownerId, clientName: owner.name, phone, plate: 'AA104',
  });
  assert.equal(created, 201);
  assert.equal(appointment.ownerId, owner.ownerId);
  const [edited, current] = await request(`/clients/${owner.id}`, 'PATCH', { name: 'Updated name' });
  assert.equal(edited, 200);
  assert.equal(current.ownerId, owner.ownerId);
  const [, state] = await request('/state?enterprise=service');
  assert.deepEqual(state.clients.filter(({ ownerId }) => ownerId === owner.ownerId).map(({ plate }) => plate).sort(), ['AA101', 'AA103', 'AA104']);
  assert.ok(state.clients.filter(({ ownerId }) => ownerId === owner.ownerId).every(({ name }) => name === 'Updated name'));
  const bookedCar = state.clients.find(({ plate }) => plate === 'AA104');
  assert.ok(bookedCar.orderIds.includes(appointment.id));
  assert.equal(state.orders.find(({ id }) => id === appointment.id).clientName, 'One owner');
  assert.equal(state.clients.find(({ ownerId }) => ownerId === otherPerson.ownerId).name, 'Other owner');
  const walkInOwner = state.clients.find(({ plate }) => plate === 'AA106');
  assert.equal(walkInOwner.ownerId, walkIn.ownerId);
  assert.equal(walkInOwner.name, 'Walk in');
  const [walkInLinked, anotherCar] = await request('/orders', 'POST', {
    enterprise: 'service', plate: 'AA107', ownerId: walkInOwner.ownerId,
  });
  assert.equal(walkInLinked, 201);
  assert.equal(anotherCar.ownerId, walkInOwner.ownerId);
  assert.equal((await request('/clients', 'POST', { ownerId: 'missing-owner', plate: 'AA105' }))[0], 404);
  const [, wash] = await request('/state?enterprise=wash');
  assert.ok(wash.clients.every(({ ownerId }) => ownerId === undefined));
});

test('a service order supplies the missing owner phone to the directory and booking lookup', async (t) => {
  const { request, workspace } = await testWorkspace(t);
  const phone = '+7 (999) 120-30-40';
  const lookup = (kind, q) => request('/clients/lookup?' + new URLSearchParams({ kind, q }));
  const [freshStatus, fresh] = await request('/orders', 'POST', {
    enterprise: 'service', clientName: 'Новый клиент', phone, plate: 'Е404КМ799',
  });
  assert.equal(freshStatus, 201);
  assert.equal(fresh.phone, phone);
  assert.equal((await lookup('plate', fresh.plate))[1][0].phone, phone);

  const [profileStatus, profile] = await request('/clients', 'POST', { name: 'Постоянный клиент', plate: 'Е405КМ799' });
  assert.equal(profileStatus, 201);
  assert.equal(profile.phone, '');
  const [orderStatus, order] = await request('/orders', 'POST', {
    enterprise: 'service', clientName: profile.name, phone, plate: profile.plate,
  });
  assert.equal(orderStatus, 201);
  assert.equal(order.ownerId, profile.ownerId);
  assert.equal(workspace.db.prepare('SELECT phone FROM service_client_owners WHERE id = ?').get(profile.ownerId).phone, phone);
  assert.equal((await request('/state?enterprise=service'))[1].clients.find(({ id }) => id === profile.id).phone, phone);
  assert.equal((await lookup('plate', profile.plate))[1][0].phone, phone);

  // Simulate an existing order saved before the owner phone was filled from the order.
  workspace.db.prepare("UPDATE service_client_owners SET phone = '' WHERE id = ?").run(profile.ownerId);
  assert.equal((await lookup('plate', profile.plate))[1][0].phone, phone);
  assert.ok((await lookup('phone', phone))[1].some(({ id }) => id === profile.id));

  const preferred = '+7 (999) 111-22-33';
  assert.equal((await request(`/clients/${profile.id}`, 'PATCH', { phone: preferred }))[0], 200);
  assert.equal((await request('/orders', 'POST', { enterprise: 'service', plate: profile.plate, phone }))[0], 201);
  assert.equal((await lookup('plate', profile.plate))[1][0].phone, preferred);

  assert.equal((await request(`/clients/${profile.id}`, 'PATCH', { phone: '' }))[0], 200);
  assert.equal((await request(`/orders/${order.id}`, 'PATCH', { enterprise: 'service', notes: 'Комментарий к визиту' }))[0], 200);
  assert.equal((await lookup('plate', profile.plate))[1][0].phone, '');
  assert.equal((await lookup('phone', phone))[1].some(({ id }) => id === profile.id), false);
});

test('detailing proposes the end of planned services during studio hours and ignores material or declined rows', () => {
  const items = [{ kind: 'service', duration: 80, quantity: 1.5 },
    { kind: 'consumable', duration: 50, quantity: 2 }, { kind: 'service', duration: 20, approval: 'declined' }];
  const start = '2030-02-01T17:00:00+03:00';
  assert.deepEqual(detailingWorkDuration(items), { minutes: 120, missing: 0 });
  assert.equal(detailingReadyTime(start, items), '2030-02-02T07:00:00.000Z');
  assert.equal(detailingReadyTime('2030-02-01T19:00:00+03:00', items), '2030-02-02T08:00:00.000Z');
  assert.equal(detailingReadyTime('2030-02-02T01:30:00+03:00', items, { opensAt: '20:00', closesAt: '02:00' }),
    '2030-02-02T18:30:00.000Z');
  const partial = [...items, { kind: 'service' }];
  assert.equal(detailingReadyTime(start, partial), null);
  const order = { status: 'scheduled', scheduledAt: start, items: partial };
  assert.equal(serviceBookingRange(order, { detailing: true }).end, Date.parse('2030-02-02T10:00:00+03:00'));
  assert.equal(serviceBookingRange(order).end, Date.parse(start));
});

function addDetailingPost(workspace) {
  const { posts, revision } = workspace.servicePosts();
  return workspace.saveServicePosts({ revision, posts: [...posts, { name: 'Пост' }] }, 'booking-test-user').posts.at(-1);
}

test('detailing uses catalog duration snapshots for its reservations and respects later explicit promises', async (t) => {
  const { request, workspace } = await testWorkspace(t, { branchEnterprise: 'detailing' });
  const enterprise = 'service';
  const bay = addDetailingPost(workspace);
  const [serviceStatus, service] = await request('/catalog/services', 'POST', {
    enterprise, name: 'Полировка', price: 1000, duration: 45,
  });
  assert.equal(serviceStatus, 201);
  assert.equal((await request('/state?enterprise=detailing'))[1].services.find(({ id }) => id === service.id).duration, 45);
  const at = (hours) => `2030-03-01T${hours}:00+03:00`;
  const base = { enterprise, status: 'scheduled', bayId: bay.id, scheduledAt: at('09:00'),
    clientName: 'Андрей', phone: '+79990000001', vehicle: 'BMW X5' };
  const items = [{ kind: 'service', serviceId: service.id, name: service.name, price: service.price, quantity: 2, duration: 5 }];
  const [status, order] = await request('/orders', 'POST', { ...base, plate: 'AA210', items, promisedAt: at('09:30') });
  assert.equal(status, 201);
  assert.equal(order.items[0].duration, 45);
  const [busy, conflict] = await request('/orders', 'POST', { ...base, plate: 'AA211', scheduledAt: at('10:05') });
  assert.equal(busy, 409);
  assert.equal(conflict.conflict.end, Date.parse(at('10:30')));
  const [catalogChanged] = await request('/catalog/services/' + service.id, 'PATCH', { enterprise, duration: 120 });
  assert.equal(catalogChanged, 200);
  const [changed, edited] = await request('/orders/' + order.id, 'PATCH', {
    enterprise, items: order.items.map((line) => ({ ...line, duration: 1 })), promisedAt: at('11:00'),
  });
  assert.equal(changed, 200);
  assert.equal(edited.items[0].duration, 45);
  const [late, promisedConflict] = await request('/orders', 'POST', { ...base, plate: 'AA212', scheduledAt: at('10:45') });
  assert.equal(late, 409);
  assert.equal(promisedConflict.conflict.end, Date.parse(at('11:00')));
  const [free, next] = await request('/orders', 'POST', {
    ...base, plate: 'AA213', scheduledAt: at('11:00'), items: [{ kind: 'service', name: 'Осмотр', price: 0 }],
  });
  assert.equal(free, 201);
  assert.equal(next.items[0].duration, undefined);
});

test('handwritten detailing work stores validated duration and adjusts the reservation on edits', async (t) => {
  const { request, workspace } = await testWorkspace(t, { branchEnterprise: 'detailing' });
  const enterprise = 'service';
  const bay = addDetailingPost(workspace);
  const at = (hours) => `2030-03-01T${hours}:00+03:00`;
  const base = { enterprise, status: 'scheduled', bayId: bay.id, scheduledAt: at('09:00'),
    clientName: 'Андрей', phone: '+79990000001', vehicle: 'BMW X5' };
  const service = { id: 'handwritten-work', kind: 'service', name: 'Уход за внешним пластиком', price: 1200, duration: 90 };
  const material = { id: 'material', kind: 'consumable', name: 'Салфетка', price: 0, duration: 50 };
  for (const duration of [90.5, '90', -1, 10_081]) {
    const [status, error] = await request('/orders', 'POST', { ...base, items: [{ ...service, duration }] });
    assert.equal(status, 400);
    assert.deepEqual(error.action, { field: 'items', itemIds: [service.id] });
  }
  const [created, order] = await request('/orders', 'POST', { ...base, items: [service, material] });
  assert.equal(created, 201);
  assert.equal(order.items[0].duration, 90);
  assert.equal(order.items[1].duration, undefined);
  const [busy, conflict] = await request('/orders', 'POST', { ...base, scheduledAt: at('10:15') });
  assert.equal(busy, 409);
  assert.equal(conflict.conflict.end, Date.parse(at('10:30')));
  const patch = (item) => request('/orders/' + order.id, 'PATCH', { enterprise, items: [item, material] });
  const { duration, ...withoutDuration } = service;
  assert.equal((await patch(withoutDuration))[1].items[0].duration, duration);
  const [edited, changed] = await patch({ ...service, duration: 45 });
  assert.equal(edited, 200);
  assert.equal(changed.items[0].duration, 45);
  assert.equal((await request('/orders', 'POST', { ...base, scheduledAt: at('10:15') }))[0], 201);
  const [cleared, blank] = await patch({ ...service, duration: null });
  assert.equal(cleared, 200);
  assert.equal(blank.items[0].duration, undefined);
});

test('quick detailing bookings require model and contact, keep plateless records separate and require a plate at intake', async (t) => {
  const { request, workspace } = await testWorkspace(t, { branchEnterprise: 'detailing' });
  const enterprise = 'service';
  const bay = addDetailingPost(workspace);
  const base = { enterprise, status: 'scheduled', quickBooking: true, bayId: bay.id,
    scheduledAt: '2099-12-01T10:00:00+03:00', vehicle: 'Volvo XC60', clientName: 'Марина', phone: '+79990000011' };
  for (const [field, value] of [['vehicle', ''], ['clientName', '   '], ['phone', '+7 (999) 00']]) {
    const [status, error] = await request('/orders', 'POST', { ...base, [field]: value });
    assert.equal(status, 400);
    assert.equal(error.code, 'DETAILING_BOOKING_INCOMPLETE');
    assert.equal(error.action.field, field);
  }
  const [firstStatus, first] = await request('/orders', 'POST', base);
  const [secondStatus, second] = await request('/orders', 'POST', {
    ...base, plate: '  ', scheduledAt: '2099-12-01T11:00:00+03:00', vehicle: 'Audi A5', clientName: 'Андрей',
  });
  assert.equal(firstStatus, 201);
  assert.equal(secondStatus, 201);
  assert.deepEqual([first.plate, second.plate], ['', '']);
  assert.notEqual(first.ownerId, second.ownerId);

  const lookup = (await request('/clients/lookup?kind=phone&q=9990000011'))[1];
  assert.deepEqual(new Set(lookup.map(({ name }) => name)), new Set(['Марина', 'Андрей']));
  const clients = async () => (await request('/state?enterprise=detailing'))[1].clients;
  assert.deepEqual((await clients()).find(({ name }) => name === 'Марина').orderIds, [first.id]);
  assert.deepEqual((await clients()).find(({ name }) => name === 'Андрей').orderIds, [second.id]);

  const [incomplete, error] = await request('/orders/' + first.id, 'PATCH', { enterprise, status: 'queued' });
  assert.equal(incomplete, 400);
  assert.equal(error.action.field, 'plate');
  const [acceptedStatus, accepted] = await request('/orders/' + first.id, 'PATCH', { enterprise, status: 'queued', plate: 'М482КХ777' });
  assert.equal(acceptedStatus, 200);
  assert.equal(accepted.ownerId, first.ownerId);
  const [cancelledStatus] = await request('/orders/' + second.id, 'PATCH', { enterprise, status: 'cancelled' });
  assert.equal(cancelledStatus, 200);
  const directory = await clients();
  assert.equal(directory.length, 2);
  assert.equal(directory.find(({ name }) => name === 'Марина').plate, 'М482КХ777');
  assert.equal(directory.find(({ name }) => name === 'Андрей').plate, '');
});

test('a detailing appointment and accepted work may overlap on one post in either write direction', async (t) => {
  const { request, workspace } = await testWorkspace(t, { branchEnterprise: 'detailing' });
  const enterprise = 'service';
  const bay = addDetailingPost(workspace);
  const at = (hours) => `2030-03-01T${hours}:00+03:00`;
  const base = { enterprise, bayId: bay.id, vehicle: 'BMW X5', clientName: 'Андрей', phone: '+79990000001' };
  const [acceptedStatus, work] = await request('/orders', 'POST', { ...base, status: 'queued', plate: 'AA210',
    scheduledAt: at('09:00'), promisedAt: at('11:00') });
  assert.equal(acceptedStatus, 201);
  const [bookingStatus, appointment] = await request('/orders', 'POST', { ...base, status: 'scheduled', plate: 'AA211',
    scheduledAt: at('10:00'), promisedAt: at('12:00') });
  assert.equal(bookingStatus, 201);
  const [blockedStatus, blocked] = await request('/orders', 'POST', { ...base, status: 'scheduled', plate: 'AA212',
    scheduledAt: at('10:30'), promisedAt: at('13:00') });
  assert.equal(blockedStatus, 409);
  assert.equal(blocked.conflict.orderId, appointment.id);
  assert.equal((await request('/orders/' + work.id, 'PATCH', { enterprise, scheduledAt: at('10:15'), promisedAt: at('10:45') }))[0], 200);
  const [overlappingWork] = await request('/orders', 'POST', { ...base, status: 'queued', plate: 'AA213',
    scheduledAt: at('11:00'), promisedAt: at('11:30') });
  assert.equal(overlappingWork, 201);
  const [cannotAccept, conflict] = await request('/orders/' + appointment.id, 'PATCH', { enterprise, status: 'queued' });
  assert.equal(cannotAccept, 409);
  assert.equal(conflict.conflict.orderId, work.id);
});

