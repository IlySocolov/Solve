import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { findWashSlots, washOrderRange } from '../shared/wash-booking.mjs';
import { createWorkspace } from './crm-workspace.mjs';

const minute = 60_000;

async function washWorkspace(t) {
  const workspace = createWorkspace(':memory:', { branchEnterprise: 'wash' });
  const bays = workspace.saveWashBoxes({ boxes: [{ name: 'Бокс 1' }, { name: 'Бокс 2' }] }, 'tester');
  const server = createServer((request, response) => {
    void workspace.handle(request, response, new URL(request.url, 'http://localhost'), {});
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
      body: body && JSON.stringify({ enterprise: 'wash', ...body }),
    });
    return [response.status, await response.json()];
  }
  const [status, { vehicleCategories: [category] }] = await request('/catalog/wash-setup', 'PATCH', {
    action: 'class-add', version: 0, name: 'Легковой',
  });
  assert.equal(status, 200);
  return { request, bays, workspace, category };
}

test('wash intake allows a blank phone for new visits and existing bookings', async (t) => {
  const { request, bays, category } = await washWorkspace(t);
  const [serviceCreated, service] = await request('/catalog/services', 'POST', {
    name: 'Мойка для проверки приёмки', duration: 30, price: 600, vehicleCategoryId: category.id,
  });
  assert.equal(serviceCreated, 201);
  const fields = { vehicleCategoryId: category.id, items: [{ serviceId: service.id }], bayId: bays[0].id };
  for (const [plate, phone] of [['А212АМ777', ''], ['А213АМ777', '+7 900 000-01-01']]) {
    const [status, order] = await request('/orders', 'POST', {
      ...fields, plate, status: 'queued', phone, requireWashIntakePhone: true,
    });
    assert.equal(status, 201);
    assert.equal(order.phone, phone);
  }
  const [booked, order] = await request('/orders', 'POST', {
    ...fields, plate: 'А214АМ777', status: 'scheduled', scheduledAt: '2037-01-03T11:00:00+03:00',
  });
  assert.equal(booked, 201);
  const [accepted, arrived] = await request('/orders/' + order.id, 'PATCH', { status: 'queued' });
  assert.equal(accepted, 200);
  assert.equal(arrived.phone, '');
  assert.equal(arrived.status, 'queued');
});

test('quick wash bookings allow a blank or omitted phone', async (t) => {
  const { request, bays } = await washWorkspace(t);
  const scheduledAt = '2037-01-03T11:00:00+03:00';
  for (const [index, phone] of ['', undefined].entries()) {
    const [status, order] = await request('/orders', 'POST', {
      quickWashBooking: true, status: 'scheduled', scheduledAt, bayId: bays[index].id,
      plate: `А12${index}ВС 777`, phone,
    });
    assert.equal(status, 201);
    assert.equal(order.phone, '');
    assert.equal(order.bookingHoldMinutes, 60);
  }
});

test('contact-only wash bookings appear for one hour and preserve the class on arrival', async (t) => {
  const { request, bays, category } = await washWorkspace(t);
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(new Date());
  const scheduledAt = day + 'T09:00:00+03:00';
  const input = {
    quickWashBooking: true, status: 'scheduled', scheduledAt, bayId: bays[0].id,
    plate: 'а123вс 777', phone: '+7 (900) 000-01-01', notes: 'Уточнить услуги на месте.', vehicleCategoryId: category.id,
  };
  assert.equal((await request('/orders', 'POST', { ...input, phone: '42' }))[0], 400);
  assert.equal((await request('/orders', 'POST', { ...input, phone: '+7 900 000-01-0' }))[0], 400);
  assert.equal((await request('/orders', 'POST', { ...input, plate: '?' }))[0], 400);
  assert.equal((await request('/orders', 'POST', { ...input, bayId: undefined }))[0], 400);
  assert.equal((await request('/orders', 'POST', { ...input, quickWashBooking: false }))[0], 400);
  assert.equal((await request('/orders', 'POST', { ...input, vehicleCategoryId: 'stale-category' }))[0], 400);
  const [created, first] = await request('/orders', 'POST', input);
  assert.equal(created, 201);
  assert.equal(first.status, 'scheduled');
  assert.equal(first.bookingHoldMinutes, 60);
  assert.equal(first.vehicleCategoryId, category.id);
  assert.equal(first.plate, 'А123ВС 777');
  assert.equal(first.phone, input.phone);
  assert.deepEqual(first.items, []);
  const { start, end } = washOrderRange(first, Date.parse(scheduledAt));
  assert.equal(end - start, 60 * minute);
  assert.equal(washOrderRange({ ...first, bookingHoldMinutes: 30 }).end - start, 30 * minute);
  const [next] = findWashSlots({ orders: [first], bays: [bays[0]], start, end: end + 30 * minute, duration: 30, now: start });
  assert.equal(next.start, end);

  const [overlapping, second] = await request('/orders', 'POST', {
    ...input, plate: 'В234КМ777', scheduledAt: day + 'T09:45:00+03:00',
  });
  assert.equal(overlapping, 201);
  assert.equal(second.bayId, first.bayId);
  assert.ok(washOrderRange(second).start < end);

  const [changed, arrived] = await request('/orders/' + first.id, 'PATCH', { status: 'queued', expectedUpdatedAt: first.updatedAt });
  assert.equal(changed, 200);
  assert.equal(arrived.id, first.id);
  assert.equal(arrived.status, 'queued');
  assert.equal(arrived.bookingHoldMinutes, 60);
  assert.equal(arrived.vehicleCategoryId, category.id);
  assert.ok(Number.isFinite(Date.parse(arrived.receivedAt)));
  assert.equal(arrived.notes, input.notes);
  assert.equal((await request('/orders/' + first.id, 'PATCH', { notes: 'Устаревший черновик', expectedUpdatedAt: first.updatedAt }))[0], 409);
  const [, state] = await request('/state');
  assert.equal(state.orders.length, 2);
  assert.equal(state.orders.find(({ id }) => id === first.id).receivedAt, arrived.receivedAt);
  assert.equal(state.clients.find(({ plate }) => plate === first.plate).phone, first.phone);
  const [serviceCreated, service] = await request('/catalog/services', 'POST', {
    name: 'Мойка кузова', duration: 20, price: 600, vehicleCategoryId: category.id,
  });
  assert.equal(serviceCreated, 201);
  const [duplicate, existingVisit] = await request('/orders', 'POST', {
    status: 'queued', plate: 'A123BC777', vehicleCategoryId: category.id, items: [{ serviceId: service.id }],
  });
  assert.equal(duplicate, 409);
  assert.equal(existingVisit.code, 'WASH_ORDER_EXISTS');
  assert.equal(existingVisit.conflict.orderId, first.id);

  const [bookedSamePlate] = await request('/orders', 'POST', { ...input, plate: 'A123BC777', bayId: bays[1].id });
  assert.equal(bookedSamePlate, 201);
});

test('an upcoming reservation and a running wash both allow another wash to start in the same bay', async (t) => {
  const { request, bays, category } = await washWorkspace(t);
  const [serviceCreated, service] = await request('/catalog/services', 'POST', {
    name: 'Мойка кузова', duration: 30, price: 600, vehicleCategoryId: category.id,
  });
  assert.equal(serviceCreated, 201);
  const [employeeCreated, employee] = await request('/catalog/employees', 'POST', { name: 'Мойщик' });
  assert.equal(employeeCreated, 201);

  const scheduledAt = new Date(Date.now() + 5 * minute).toISOString();
  const [booked, reservation] = await request('/orders', 'POST', {
    quickWashBooking: true, status: 'scheduled', plate: 'А230АМ777', bayId: bays[0].id, scheduledAt,
  });
  assert.equal(booked, 201);

  const draft = { status: 'queued', vehicleCategoryId: category.id,
    items: [{ serviceId: service.id, employeeId: employee.id }] };
  const start = async (plate, bayId) => {
    const [queued, order] = await request('/orders', 'POST', { ...draft, plate, bayId });
    assert.equal(queued, 201);
    const [started, active] = await request('/orders/' + order.id, 'PATCH', {
      status: 'in_progress', expectedUpdatedAt: order.updatedAt,
    });
    assert.equal(started, 200);
    assert.equal(active.status, 'in_progress');
    assert.equal(active.bayId, bayId);
    return active;
  };

  const first = await start('А230АМ777', bays[0].id);
  assert.ok(washOrderRange(first).end > Date.parse(scheduledAt));
  const [duplicate, conflictingOrder] = await request('/orders', 'POST', {
    ...draft, plate: first.plate, bayId: bays[1].id,
  });
  assert.equal(duplicate, 409);
  assert.equal(conflictingOrder.code, 'WASH_ORDER_EXISTS');
  assert.equal(conflictingOrder.conflict.orderId, first.id);

  const second = await start('А232АМ777', bays[0].id);
  const third = await start('А233АМ777', bays[1].id);
  const [moved, transferred] = await request('/orders/' + third.id, 'PATCH', {
    bayId: bays[0].id, expectedUpdatedAt: third.updatedAt,
  });
  assert.equal(moved, 200);
  assert.equal(transferred.bayId, bays[0].id);
  const [, state] = await request('/state');
  for (const active of [first, second, transferred]) {
    assert.equal(state.orders.find(({ id }) => id === active.id).status, 'in_progress');
  }
  assert.equal(state.orders.find(({ id }) => id === reservation.id).status, 'scheduled');
});

test('wash order edits preserve captured prices and allow extending into a reservation', async (t) => {
  const { request, bays, workspace, category } = await washWorkspace(t);
  const serviceFields = { name: 'Чистка коврика', duration: 20, price: 125, repeatable: true, vehicleCategoryId: category.id };
  const [serviceCreated, service] = await request('/catalog/services', 'POST', serviceFields);
  assert.equal(serviceCreated, 201);
  const [employeeCreated, employee] = await request('/catalog/employees', 'POST', { name: 'Исполнитель прежнего заказа' });
  assert.equal(employeeCreated, 201);
  const [opened, active] = await request('/orders', 'POST', {
    status: 'in_progress', plate: 'А432КР777', bayId: bays[0].id, vehicleCategoryId: category.id,
    items: [{ serviceId: service.id, quantity: 1, employeeId: employee.id }],
  });
  assert.equal(opened, 201);
  const [booked, neighbor] = await request('/orders', 'POST', {
    quickWashBooking: true, status: 'scheduled', plate: 'М842КТ777', phone: '+7 900 000-01-09',
    bayId: bays[0].id, scheduledAt: new Date(Date.parse(active.startedAt) + 50 * minute).toISOString(),
  });
  assert.equal(booked, 201);
  assert.equal((await request('/catalog/services/' + service.id, 'PATCH', { ...serviceFields, duration: 25, price: 999 }))[0], 200);
  const [stale, versionConflict] = await request('/orders/' + active.id, 'PATCH', {
    notes: 'Устаревший черновик', expectedUpdatedAt: active.updatedAt,
  });
  assert.equal(stale, 409);
  assert.equal(versionConflict.code, 'ORDER_VERSION_CHANGED');
  const [, state] = await request('/state');
  const refreshed = state.orders.find(({ id }) => id === active.id);
  assert.equal(refreshed.items[0].duration, 25);

  const line = refreshed.items[0];
  const [updated, revised] = await request('/orders/' + active.id, 'PATCH', {
    expectedUpdatedAt: refreshed.updatedAt, items: [{ id: line.id, serviceId: service.id, quantity: 2 }],
  });
  assert.equal(updated, 200);
  assert.equal(revised.id, active.id);
  assert.equal(revised.status, 'in_progress');
  assert.equal(revised.items[0].price, 125);
  assert.equal(revised.items[0].duration, 25);
  assert.equal(revised.total, 250);
  const [extended, longer] = await request('/orders/' + active.id, 'PATCH', {
    expectedUpdatedAt: revised.updatedAt, items: [{ id: line.id, serviceId: service.id, quantity: 3 }],
  });
  assert.equal(extended, 200);
  assert.equal(longer.total, 375);
  assert.ok(washOrderRange(longer).end > Date.parse(neighbor.scheduledAt));

  const [unchanged, saved] = await request('/orders/' + active.id, 'PATCH', { expectedUpdatedAt: longer.updatedAt, notes: 'Без изменения времени.' });
  assert.equal(unchanged, 200);
  assert.equal(saved.notes, 'Без изменения времени.');
  assert.deepEqual(saved.items, longer.items);
  const [shortened, shorter] = await request('/orders/' + active.id, 'PATCH', {
    expectedUpdatedAt: saved.updatedAt, items: [{ id: line.id, serviceId: service.id, quantity: 1 }],
  });
  assert.equal(shortened, 200);
  assert.equal(shorter.total, 125);

  const legacyActive = { ...shorter, bayId: null, employeeId: null,
    items: shorter.items.map((line) => ({ ...line, employeeId: null })) };
  workspace.db.prepare('UPDATE orders SET document = ? WHERE enterprise = ? AND id = ?')
    .run(JSON.stringify(legacyActive), 'wash', active.id);
  const [legacyUpdated, keptInProgress] = await request('/orders/' + active.id, 'PATCH', {
    expectedUpdatedAt: shorter.updatedAt, notes: 'Заметка в действующем заказе без бокса.',
  });
  assert.equal(legacyUpdated, 200);
  assert.equal(keptInProgress.status, 'in_progress');
  assert.equal(keptInProgress.bayId, null);
  assert.equal(keptInProgress.startedAt, active.startedAt);

  const legacyQueued = { ...active, status: 'queued', startedAt: null, bayId: bays[1].id, items: [{ ...active.items[0] }] };
  delete legacyQueued.items[0].employeeId;
  workspace.db.prepare('UPDATE orders SET document = ? WHERE enterprise = ? AND id = ?')
    .run(JSON.stringify(legacyQueued), 'wash', active.id);
  const [legacyStarted, withInheritedEmployee] = await request('/orders/' + active.id, 'PATCH', {
    status: 'in_progress',
  });
  assert.equal(legacyStarted, 200);
  assert.equal(withInheritedEmployee.employeeId, employee.id);
});

test('wash duration settings update open orders, preserve payments and allow a non-blocking zero-minute booking', async (t) => {
  const { request, bays, workspace, category } = await washWorkspace(t);
  const [serviceCreated, service] = await request('/catalog/services', 'POST', {
    name: 'Проверка длительности', duration: 60, price: 600, vehicleCategoryId: category.id,
  });
  assert.equal(serviceCreated, 201);
  const [employeeCreated, employee] = await request('/catalog/employees', 'POST', { name: 'Мойщик проверки' });
  assert.equal(employeeCreated, 201);
  const items = [{ serviceId: service.id, employeeId: employee.id }];
  const fields = { vehicleCategoryId: category.id, items };
  const make = async (plate, bay, status) => {
    const [created, order] = await request('/orders', 'POST', { ...fields, plate, bayId: bay?.id, status });
    assert.equal(created, 201);
    return order;
  };
  const orderPath = (order) => '/orders/' + order.id;
  const readOrder = (order) => JSON.parse(workspace.db.prepare("SELECT document FROM orders WHERE enterprise = 'wash' AND id = ?").get(order.id).document);

  const active = await make('А141ВС 77', bays[0], 'in_progress');
  const [partiallyPaid, paidWork] = await request(orderPath(active) + '/payments', 'POST', {
    method: 'cash', amount: 50, requestId: 'wash-duration-partial-payment',
  });
  assert.equal(partiallyPaid, 201);
  const historic = await make('А142ВС 77', bays[1], 'in_progress');
  assert.equal((await request(orderPath(historic), 'PATCH', { status: 'ready' }))[0], 200);
  const [paidClosed, closed] = await request(orderPath(historic) + '/payments', 'POST', {
    method: 'cash', amount: 600, requestId: 'wash-duration-closed-payment',
  });
  assert.equal(paidClosed, 201);
  assert.equal(closed.status, 'delivered');
  const finishing = await make('А143ВС 77', bays[1], 'in_progress');
  const [readyStatus, ready] = await request(orderPath(finishing), 'PATCH', { status: 'ready' });
  assert.equal(readyStatus, 200);
  const queued = await make('А144ВС 77', null, 'queued');

  const [, state] = await request('/state');
  const setupPath = '/catalog/wash-setup';
  const write = { action: 'service-save', id: service.definitionId, version: state.washSetup.version };
  assert.equal((await request(setupPath, 'PATCH', { ...write, duration: 1_441 }))[0], 400);
  const [zeroSaved, catalog] = await request(setupPath, 'PATCH', { ...write, duration: 0 });
  assert.equal(zeroSaved, 200);
  assert.equal(catalog.services.find(({ id }) => id === service.id).duration, 0);

  const updatedWork = readOrder(paidWork);
  assert.equal(updatedWork.items[0].duration, 0);
  assert.deepEqual({ ...updatedWork, updatedAt: paidWork.updatedAt, items: paidWork.items }, paidWork);
  assert.ok(Date.parse(updatedWork.updatedAt) > Date.parse(paidWork.updatedAt));
  assert.equal(readOrder(queued).items[0].duration, 0);
  assert.deepEqual(readOrder(ready), ready);
  assert.deepEqual(readOrder(closed), closed);

  const booking = { ...fields, bayId: bays[0].id, scheduledAt: '2037-01-03T11:00:00+03:00', status: 'scheduled' };
  const [pointCreated, point] = await request('/orders', 'POST', { ...booking, plate: 'А145ВС 77' });
  assert.equal(pointCreated, 201);
  assert.equal(washOrderRange(point).end, washOrderRange(point).start);
  assert.equal((await request('/orders', 'POST', {
    ...booking, plate: 'А146ВС 77', phone: '+7 900 000 01 29', items: [], quickWashBooking: true,
  }))[0], 201);
  const [started, occupied] = await request('/orders', 'POST', {
    ...fields, plate: 'А147ВС 77', bayId: bays[0].id, status: 'in_progress',
  });
  assert.equal(started, 201);
  assert.equal(occupied.status, 'in_progress');
  assert.equal(occupied.bayId, active.bayId);

  assert.equal((await request('/catalog/services/' + service.id, 'PATCH', { duration: 15, price: 900 }))[0], 200);
  assert.equal(readOrder(point).items[0].duration, 15);
  assert.equal(readOrder(paidWork).items[0].duration, 15);
  assert.equal(readOrder(paidWork).items[0].price, 600);
  assert.deepEqual(readOrder(paidWork).payments, paidWork.payments);
  assert.deepEqual(readOrder(closed), closed);
});
