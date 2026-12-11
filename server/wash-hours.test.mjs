import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';

test('wash working hours limit new reservations for one branch and retain existing bookings', async (t) => {
  const workspace = createWorkspace(':memory:', { branchEnterprise: 'wash' });
  const otherBranch = createWorkspace(':memory:', { branchEnterprise: 'wash' });
  const bays = workspace.saveWashBoxes({ boxes: [{ name: 'Бокс 1' }] }, 'tester');
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const scoped = url.pathname.startsWith('/other/');
    if (scoped) url.pathname = url.pathname.slice('/other'.length);
    void (scoped ? otherBranch : workspace).handle(request, response, url, {});
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    workspace.close();
    otherBranch.close();
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(path, status, method = 'GET', body) {
    const response = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body && JSON.stringify({ enterprise: 'wash', ...body }),
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }
  const setHours = (hours, status = 200) => request('/api/catalog/wash-hours', status, 'PATCH', hours);
  function book(hour, plate, status, day = '03') {
    return request('/api/orders', status, 'POST', {
      status: 'scheduled', quickWashBooking: true, phone: '+79000000001', bayId: bays[0].id,
      scheduledAt: `2036-02-${day}T${hour}:00+03:00`, plate,
    });
  }

  assert.equal((await request('/api/state', 200)).washHours, null);
  const legacy = await book('07:00', 'А123ВС777', 201);
  await setHours({ expectedVersion: 0, opensAt: '09:00', closesAt: '09:00' }, 400);
  await setHours({ expectedVersion: 0, opensAt: '9:00', closesAt: '19:00' }, 400);
  await setHours({ expectedVersion: 0, opensAt: ['09:00'], closesAt: '19:00' }, 400);
  const day = { opensAt: '09:00', closesAt: '18:00' };
  assert.deepEqual((await setHours({ expectedVersion: 0, ...day })).washHours, { ...day, version: 1 });
  assert.equal((await setHours({ expectedVersion: 0, ...day }, 409)).code, 'WASH_HOURS_CHANGED');
  assert.equal((await request('/other/api/state', 200)).washHours, null);

  assert.equal((await book('08:59', 'В123ВС777', 409)).code, 'WASH_OUTSIDE_WORKING_HOURS');
  await book('09:00', 'С123ВС777', 201);
  await book('17:00', 'М123ВС777', 201);
  assert.equal((await book('17:01', 'Р123ВС777', 409)).code, 'WASH_OUTSIDE_WORKING_HOURS');
  assert.equal((await book('18:00', 'Т123ВС777', 409)).code, 'WASH_OUTSIDE_WORKING_HOURS');
  const edited = await request('/api/orders/' + legacy.id, 200, 'PATCH', { notes: 'Сохранённая ранее запись' });
  assert.equal(edited.scheduledAt, legacy.scheduledAt);
  assert.equal((await request('/api/orders/' + legacy.id, 409, 'PATCH', {
    scheduledAt: '2036-02-04T07:00:00+03:00',
  })).code, 'WASH_OUTSIDE_WORKING_HOURS');

  const overnight = { opensAt: '20:00', closesAt: '03:00' };
  assert.deepEqual((await setHours({ expectedVersion: 1, ...overnight })).washHours, { ...overnight, version: 2 });
  await book('23:30', 'Е123ВС777', 201, '04');
  await book('02:00', 'Н123ВС777', 201, '05');
  assert.equal((await book('02:01', 'К123ВС777', 409, '05')).code, 'WASH_OUTSIDE_WORKING_HOURS');
  assert.equal((await book('03:00', 'О123ВС777', 409, '05')).code, 'WASH_OUTSIDE_WORKING_HOURS');
});
