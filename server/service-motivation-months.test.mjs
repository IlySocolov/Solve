import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';
import { readOwnerFinance } from './owner-finance.mjs';
import { lastClosedMotivationMonth, scheduledMotivationMonthsDue } from './service-motivation-months.mjs';
import { createServiceStaff } from './service-staff.mjs';
import { createWorkspaces } from './workspaces.mjs';

test('monthly motivation closes once with the rules and assignments in effect at month end', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-02-20T12:00:00+03:00') });
  const workspace = createWorkspace(':memory:');
  const session = { account: { role: 'client' }, edits: new Map() };
  const server = createServer((request, response) => {
    void workspace.handle(request, response, new URL(request.url, 'http://localhost'), {
      requireServiceSession: () => session,
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    workspace.close();
  });

  async function send(path, method = 'GET', body) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
    });
    const payload = await response.json();
    assert.equal(response.status, method === 'POST' ? 201 : 200, JSON.stringify(payload));
    return payload;
  }
  const rule = { type: 'fixed', basis: 'month', trigger: 'month_end', amount: 65_000 };
  const scheme = await send('/staff-groups', 'POST', { kind: 'motivation', name: 'Оклад и работы', rules: [rule] });
  const employee = await send('/catalog/employees', 'POST', { enterprise: 'service', name: 'Мастер', motivationId: scheme.id });
  const washScheme = await send('/staff-groups', 'POST', { enterprise: 'wash', kind: 'motivation', name: 'Оклад автомойки',
    rules: [{ ...rule, amount: 23_000 }] });
  const washEmployee = await send('/catalog/employees', 'POST', {
    enterprise: 'wash', name: 'Исполнитель мойки', motivationId: washScheme.id,
  });
  const state = () => send('/state?enterprise=service');
  const washState = () => send('/state?enterprise=wash');
  assert.deepEqual((await state()).employeeMotivationAccruals, []);
  assert.deepEqual((await washState()).employeeMotivationAccruals, []);

  t.mock.timers.setTime(Date.parse('2026-03-01T00:00:10+03:00'));
  await send(`/staff-groups/${scheme.id}`, 'PATCH', { rules: [{ ...scheme.rules[0], amount: 70_000 }] });
  const { employeeMotivationAccruals: february } = await state();
  assert.deepEqual(february.map(({ employeeId, amount, month }) => [employeeId, amount, month]),
    [[employee.id, 65_000, '2026-02']]);
  assert.equal(february[0].stamp, '2026-02-28T20:59:59.999Z');
  assert.deepEqual((await state()).employeeMotivationAccruals, february);
  const { employeeMotivationAccruals: washFebruary } = await washState();
  assert.deepEqual(washFebruary.map(({ employeeId, amount, month, stamp }) => [employeeId, amount, month, stamp]),
    [[washEmployee.id, 23_000, '2026-02', '2026-02-28T20:59:59.999Z']]);
  assert.deepEqual((await washState()).employeeMotivationAccruals, washFebruary);

  t.mock.timers.setTime(Date.parse('2026-04-04T12:00:00+03:00'));
  await send(`/catalog/employees/${employee.id}`, 'PATCH', { enterprise: 'service', motivationId: null });
  assert.deepEqual((await state()).employeeMotivationAccruals.map(({ amount, month }) => [amount, month]),
    [[70_000, '2026-03'], [65_000, '2026-02']]);

  t.mock.timers.setTime(Date.parse('2026-05-01T00:00:10+03:00'));
  assert.equal((await state()).employeeMotivationAccruals.length, 2);
});

test('background monthly settlement publishes payroll for active provisioned branches without a CRM visit', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'solve-motivation-month-'));
  const platformDb = new DatabaseSync(':memory:');
  const tenantId = randomUUID();
  const inactiveTenantId = randomUUID();
  const workspaces = createWorkspaces(platformDb, directory, {
    audit() {}, organizationById: (id) => ({ status: id === tenantId ? 'active' : 'archived' }),
  });
  const branch = (organization, name, enterprise) => workspaces.edit(null, organization, null, { name, enterprise });
  const active = ['service', 'wash', 'detailing'].map((type) => branch(tenantId, type, type));
  const archived = branch(tenantId, 'Архив', 'wash');
  workspaces.edit(null, tenantId, archived.id, { status: 'archived' });
  const inactive = branch(inactiveTenantId, 'Закрытая компания', 'service');
  const unconfigured = branch(tenantId, 'Без оклада', 'service');
  const unopened = branch(tenantId, 'Без базы', 'wash');

  const previous = '2026-02-20T09:00:00.000Z';
  const now = '2026-02-28T21:00:10.000Z';
  const closed = lastClosedMotivationMonth(now);
  const eligible = [...active, archived, inactive];
  t.after(async () => {
    for (const row of active) {
      if (existsSync(workspaces.pathFor(row))) await workspaces.withWorkspace(row, (workspace) => workspace.close());
    }
    platformDb.close();
    await rm(directory, { force: true, recursive: true });
  });
  for (const row of [...eligible, unconfigured]) {
    const workspace = createWorkspace(workspaces.pathFor(row), { branchEnterprise: row.enterprise });
    try {
      if (row.id !== unconfigured.id) {
        const enterprise = row.enterprise === 'wash' ? 'wash' : 'service';
        const staff = createServiceStaff(workspace.db, () => true, { enterprise });
        const scheme = staff.saveGroup(null, { kind: 'motivation', name: 'Оклад',
          rules: [{ type: 'fixed', basis: 'month', trigger: 'month_end', amount: 35_000 }] });
        const id = randomUUID();
        workspace.db.prepare(`INSERT INTO catalog (enterprise, type, id, document) VALUES (?, 'employees', ?, ?)`)
          .run(enterprise, id, JSON.stringify({ id, name: 'Сотрудник', motivationId: scheme.id }));
      }
      workspace.settleMotivationMonths(previous);
    } finally { workspace.close(); }
  }

  const params = new URLSearchParams({ from: '2026-02-01', to: '2026-02-28' });
  const readTotal = () => readOwnerFinance(workspaces, tenantId, params, new Date(now)).totals.payrollAccrualsKopecks;
  assert.equal(readTotal(), 0);
  assert.equal(await workspaces.settleMotivationMonths(now, closed, () => false), false);
  assert.equal(readTotal(), 0);
  assert.equal(await workspaces.settleMotivationMonths(now, closed, () => true), true);
  assert.equal(readTotal(), 10_500_000);
  assert.equal(await workspaces.settleMotivationMonths(now, closed, () => true), true);
  assert.equal(readTotal(), 10_500_000);
  assert.equal(existsSync(workspaces.pathFor(unopened)), false);

  for (const row of [archived, inactive, unconfigured]) {
    const database = new DatabaseSync(workspaces.pathFor(row), { readOnly: true });
    try {
      const scope = row.enterprise === 'wash' ? 'wash' : 'service';
      assert.equal(database.prepare(`SELECT settled_through FROM ${scope}_motivation_month_cursor WHERE id = 1`).get().settled_through,
        '2026-01');
      assert.equal(scheduledMotivationMonthsDue(database, row.enterprise, closed), row.id !== unconfigured.id);
    } finally { database.close(); }
  }
});
