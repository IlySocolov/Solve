import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';

async function shiftWorkspace(t, enterprise = 'service') {
  const workspace = createWorkspace(':memory:', { branchEnterprise: enterprise });
  const auth = { requireServiceSession: () => ({ account: { id: 'manager-shifts', role: 'manager' } }) };
  const server = createServer((request, response) => {
    void workspace.handle(request, response, new URL(request.url, 'http://localhost'), auth);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    workspace.close();
  });

  return async (path, method, body, status) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  };
}

test('a range creates separate Moscow shifts on selected dates and can be retried', async t => {
  const request = await shiftWorkspace(t);
  const employee = await request('/catalog/employees', 'POST', { enterprise: 'service', name: 'Мастер смены' }, 201);
  await request('/enterprise-profile', 'PATCH', { opensAt: '21:00', closesAt: '06:00' }, 200);
  const range = {
    employeeId: employee.id, startDate: '2030-03-04', endDate: '2030-03-10',
    weekdays: [1, 3, 7], note: 'Ночная смена',
  };
  const shifts = await request('/employee-shifts', 'POST', range, 201);
  assert.deepEqual(shifts.map(({ startsAt, endsAt }) => [startsAt, endsAt]), [
    ['2030-03-04T18:00:00.000Z', '2030-03-05T03:00:00.000Z'],
    ['2030-03-06T18:00:00.000Z', '2030-03-07T03:00:00.000Z'],
    ['2030-03-10T18:00:00.000Z', '2030-03-11T03:00:00.000Z'],
  ]);
  assert.ok(shifts.every(({ employeeId, note }) => employeeId === employee.id && note === range.note));
  assert.deepEqual(await request('/employee-shifts', 'POST', range, 201), shifts);
  const changed = await request('/employee-shifts/' + shifts[1].id, 'PATCH', { note: 'Замена комментария' }, 200);
  assert.deepEqual(changed, { ...shifts[1], note: 'Замена комментария' });
  assert.deepEqual((await request('/state?enterprise=service', 'GET', null, 200)).employeeShifts, [shifts[0], changed, shifts[2]]);
});

test('a conflict or invalid date prevents the entire service shift range from being created', async t => {
  const request = await shiftWorkspace(t);
  const employee = await request('/catalog/employees', 'POST', { enterprise: 'service', name: 'Мастер смены' }, 201);
  const existing = await request('/employee-shifts', 'POST', {
    employeeId: employee.id, startsAt: '2030-03-06T10:00:00+03:00', endsAt: '2030-03-06T14:00:00+03:00',
  }, 201);
  assert.ok(existing.id);
  const range = { employeeId: employee.id, startDate: '2030-03-04', endDate: '2030-03-10', weekdays: [1, 3] };
  const blocked = await request('/employee-shifts', 'POST', range, 409);
  assert.equal(blocked.code, 'SHIFT_CONFLICT');
  assert.match(blocked.error, /06\.03\.2030/);
  for (const invalid of [
    { startDate: '2030-02-30' }, { endDate: '2030-03-03' }, { endDate: '2032-03-10' },
    { weekdays: [] }, { weekdays: [0] }, { endDate: '2030-03-04', weekdays: [3] },
  ]) await request('/employee-shifts', 'POST', { ...range, ...invalid }, 400);
  assert.deepEqual((await request('/state?enterprise=service', 'GET', null, 200)).employeeShifts, [existing]);
});

test('shift range creation is available only in the service branch', async t => {
  const request = await shiftWorkspace(t, 'wash');
  await request('/employee-shifts', 'POST', {
    employeeId: 'wash-person', startDate: '2030-03-04', endDate: '2030-03-10', weekdays: [1],
  }, 404);
});
