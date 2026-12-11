import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';
import { readOwnerFinance } from './owner-finance.mjs';
import { readOwnerPayoutJournal } from './owner-payout-journal.mjs';

const prefix = 'solve-wash-auto-payout-';

async function serve(workspace) {
  const session = { account: { id: 'fixture-closer', name: 'Оператор' } };
  const server = createServer((request, response) => void workspace.handle(request, response,
    new URL(request.url, 'http://localhost'), { tenant: true, requireServiceSession: () => session }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    async request(path, method = 'GET', body, status = 200) {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
        method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify({ ...body, enterprise: 'wash' }),
      });
      const data = await response.json();
      assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(data)}`);
      return data;
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
      workspace.close();
    },
  };
}

test('wash payroll fixes order earnings at first closure, protects old and senior wages, and reports actual entries', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-10T20:30:00Z') });
  const time = (stamp) => t.mock.timers.setTime(Date.parse(stamp));
  const temp = resolve(tmpdir());
  const directory = await mkdtemp(join(temp, prefix));
  const mainPath = join(directory, 'main.sqlite');
  let seniorId;
  const workspace = createWorkspace(mainPath, { branchEnterprise: 'wash', seniorPayrollEmployeeIds: () => seniorId ? [seniorId] : [] });
  const neighbor = await serve(createWorkspace(':memory:', { branchEnterprise: 'wash' }));
  const main = await serve(workspace);
  t.after(async () => {
    await Promise.all([main.close(), neighbor.close()]);
    assert.equal(dirname(directory), temp);
    assert.ok(basename(directory).startsWith(prefix));
    await rm(directory, { recursive: true, force: true });
  });

  const { request } = main;
  const state = () => request('/state?enterprise=wash');
  const settingsPath = '/catalog/wash-checkout-settings';
  const { version } = (await state()).washCheckoutSettings;
  assert.equal((await state()).washCheckoutSettings.washAutoPayrollPayout, false);
  const { washCheckoutSettings: discounts } = await request(settingsPath, 'PATCH', { expectedVersion: version,
    discounts: [{ name: 'Скидка десять', percent: 10 }, { name: 'Без оплаты', percent: 100 }] });
  const [bay] = workspace.saveWashBoxes({ boxes: [{ name: 'Бокс' }] }, 'fixture');
  const { vehicleCategories: [category] } = await request('/catalog/wash-setup', 'PATCH', {
    action: 'class-add', version: 0, name: 'Легковой',
  });
  const addService = (name, price) => request('/catalog/services', 'POST', {
    name, price, duration: 30, vehicleCategoryId: category.id,
  }, 201);
  const whole = await addService('Кузов', 1000);
  const mats = await addService('Коврики', 300);
  const extra = await addService('Дополнительная услуга', 500);
  const scheme = await request('/staff-groups', 'POST', { kind: 'motivation', name: 'Сдельная работа', rules: [
    { type: 'percent', amount: 10, basis: 'work', trigger: 'ready', discountBasis: 'before' },
    { type: 'percent', amount: 5, basis: 'order', trigger: 'paid', discountBasis: 'before' },
    { type: 'fixed', amount: 12, basis: 'work', trigger: 'delivered' },
    { type: 'fixed', amount: 70, basis: 'work_day', trigger: 'ready' },
  ] }, 201);
  const addEmployee = (name) => request('/catalog/employees', 'POST', { name, motivationId: scheme.id }, 201);
  const older = await addEmployee('Исторический сотрудник');
  const first = await addEmployee('Первый сотрудник');
  const second = await addEmployee('Второй сотрудник');
  const senior = await addEmployee('Связанная карточка руководителя');
  seniorId = senior.id;

  const orderPath = (order) => `/orders/${order.id}`;
  const next = (order, status) => request(orderPath(order), 'PATCH', { status, expectedUpdatedAt: order.updatedAt });
  const make = async (plate, items, washDiscountId) => request('/orders', 'POST', {
    plate, items: items.map(([serviceId, employeeId]) => ({ serviceId, employeeId })),
    status: 'queued', bayId: bay.id, vehicleCategoryId: category.id, washDiscountId,
  }, 201);
  const ready = async (order) => next(await next(order, 'in_progress'), 'ready');
  const pay = (order, requestId, status = 201) => request(orderPath(order) + '/payments', 'POST', {
    method: 'cash', amount: order.total, requestId,
  }, status);
  const liveOld = await ready(await make('А101АА777', [[whole.id, older.id]]));
  const oldClosed = await pay(liveOld, 'historical-receipt');
  const oldReady = await ready(await make('А102АА777', [[whole.id, older.id]]));
  assert.deepEqual((await state()).employeePayouts, []);

  time('2026-12-10T20:45:00Z');
  await request(settingsPath, 'PATCH', { expectedVersion: discounts.version, washAutoPayrollPayout: true });
  assert.equal((await neighbor.request('/state?enterprise=wash')).washCheckoutSettings.washAutoPayrollPayout, false);
  await pay(oldReady, 'earned-before-activation');
  assert.deepEqual(await pay(liveOld, 'historical-receipt'), oldClosed);
  assert.deepEqual((await state()).employeePayouts, []);

  const queued = await make('А103АА777', [[whole.id, first.id], [mats.id, second.id], [extra.id, senior.id]], discounts.discounts[0].id);
  const firstReady = await ready(queued);
  const reopened = await next(firstReady, 'in_progress');
  const correctedReady = await next(reopened, 'ready');
  assert.equal(correctedReady.total, 1620);
  const before = await state();
  const firstBalance = before.employeePayrollBalances.find(({ employeeId }) => employeeId === first.id);
  assert.deepEqual([firstBalance.accruedKopecks, firstBalance.paidKopecks, firstBalance.amountKopecks, firstBalance.pendingAutoPayoutKopecks],
    [17000, 0, 7000, 10000]);
  assert.equal(before.employeePayrollBalances.find(({ employeeId }) => employeeId === senior.id).amountKopecks, 12000);
  const manual = (expectedKopecks, status = 201) => request('/employee-payouts/settle', 'POST', {
    employeeId: first.id, expectedKopecks, requestId: randomUUID(),
  }, status);
  assert.equal((await manual(17000, 409)).code, 'STAFF_PAYROLL_BALANCE_CHANGED');
  assert.equal((await manual(7000)).amount, 70);

  time('2026-12-10T21:05:00Z');
  workspace.db.exec(`CREATE TEMP TRIGGER fail_automatic_payout BEFORE INSERT ON wash_employee_payouts
    WHEN NEW.kind = 'piecework' BEGIN SELECT RAISE(ABORT, 'fixture payroll write failed'); END`);
  try {
    const error = await pay(correctedReady, 'current-sale', 500);
    assert.equal(JSON.stringify(error).includes('fixture payroll write failed'), false);
    const unchanged = (await state()).orders.find(({ id }) => id === correctedReady.id);
    assert.deepEqual([unchanged.status, unchanged.paid, unchanged.washPayrollClosedAt], ['ready', 0, undefined]);
    assert.equal((await state()).employeePayouts.length, 1);
  } finally { workspace.db.exec('DROP TRIGGER fail_automatic_payout'); }

  const [closed, replay] = await Promise.all([pay(correctedReady, 'current-sale'), pay(correctedReady, 'current-sale')]);
  assert.deepEqual(replay, closed);
  assert.equal(closed.status, 'delivered');
  assert.ok(closed.washPayrollClosedAt);
  const firstPayouts = (await state()).employeePayouts.filter(({ kind }) => kind === 'piecework');
  assert.deepEqual(firstPayouts.map(({ employeeId, amount, paidOn }) => [employeeId, amount, paidOn]).sort(),
    [[first.id, 162, '2026-12-11'], [second.id, 57, '2026-12-11']].sort());

  const changed = await request(`${orderPath(closed)}/payments/${closed.payments[0].id}`, 'PATCH', {
    method: 'transfer', expectedUpdatedAt: closed.updatedAt,
  });
  assert.equal(changed.payments[0].method, 'transfer');
  assert.deepEqual((await state()).employeePayouts.filter(({ kind }) => kind === 'piecework'), firstPayouts);
  const recovery = { ...changed, status: 'ready', deliveredAt: null };
  workspace.db.prepare("UPDATE orders SET document = ? WHERE enterprise = 'wash' AND id = ?").run(JSON.stringify(recovery), closed.id);
  await next(recovery, 'delivered');
  assert.deepEqual((await state()).employeePayouts.filter(({ kind }) => kind === 'piecework'), firstPayouts);

  const free = await ready(await make('А104АА777', [[whole.id, first.id]], discounts.discounts[1].id));
  assert.equal(free.total, 0);
  const freeClosed = await next(free, 'delivered');
  const finalPayouts = (await state()).employeePayouts.filter(({ kind }) => kind === 'piecework');
  assert.equal(finalPayouts.length, 3);
  assert.equal(finalPayouts.reduce((sum, { amount }) => sum + amount, 0), 381);
  const freeCorrected = await request(orderPath(freeClosed) + '/services', 'PATCH', { expectedUpdatedAt: freeClosed.updatedAt, items: [] });
  assert.deepEqual(freeCorrected.items, []);
  assert.deepEqual(freeCorrected.motivationAccruals, freeClosed.motivationAccruals);
  assert.deepEqual((await state()).employeePayouts.filter(({ kind }) => kind === 'piecework'), finalPayouts);
  assert.deepEqual((await neighbor.request('/state?enterprise=wash')).employeePayouts, []);

  const workspaces = { branches: () => [{ id: 'main', name: 'Мойка', enterprise: 'wash', status: 'active' }], pathFor: () => mainPath };
  const range = new URLSearchParams({ branch: 'main', from: '2026-12-11', to: '2026-12-11' });
  const journal = readOwnerPayoutJournal(workspaces, 'tenant', range, new Date());
  assert.deepEqual(journal.totals, { count: 3, amountKopecks: 38100 });
  assert.equal(readOwnerFinance(workspaces, 'tenant', range, new Date()).totals.payrollPayoutsKopecks, 38100);
});
