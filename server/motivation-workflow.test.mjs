import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';

test('service orders record motivation at the chosen event and correct it once after a refund', async (t) => {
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

  async function expect(path, method, body, status = 200) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }

  const scheme = await expect('/staff-groups', 'POST', {
    kind: 'motivation', name: 'Механик', rules: [
      { type: 'fixed', amount: 50_000, basis: 'month', trigger: 'month_end' },
      { type: 'percent', amount: 20, basis: 'work', trigger: 'ready' },
      { type: 'percent', amount: 10, basis: 'parts_margin', trigger: 'delivered' },
      { type: 'percent', amount: 5, basis: 'order', trigger: 'paid' },
    ],
  }, 201);
  const [, workRule, partRule, paidRule] = scheme.rules;
  const addEmployee = (name) => expect('/catalog/employees', 'POST', { enterprise: 'service', name }, 201);
  const mechanic = await addEmployee('Иван Механик');
  const colleague = await addEmployee('Анна Механик');
  for (const employee of [mechanic, colleague]) {
    const saved = await expect(`/catalog/employees/${employee.id}`, 'PATCH', { enterprise: 'service', motivationId: scheme.id });
    assert.equal(saved.motivationId, scheme.id);
  }
  const order = await expect('/orders', 'POST', {
    enterprise: 'service', plate: 'А101АА777', employeeId: mechanic.id, discountMode: 'percent', discountValue: 10,
    items: [
      { name: 'Диагностика', price: 1000 },
      { name: 'Работа другого мастера', price: 500, employeeId: colleague.id },
      { name: 'Ручное начисление', price: 200, pieceworkAccrued: 80 },
      { name: 'Запчасть', kind: 'part', price: 600, costPrice: 300 },
      { name: 'Несогласованная работа', price: 800, approval: 'declined' },
    ],
  }, 201);
  assert.equal(order.total, 2070);
  const path = `/orders/${order.id}`;
  const patch = (fields) => expect(path, 'PATCH', { enterprise: 'service', ...fields });
  const post = (operation, fields) => expect(`${path}/${operation}`, 'POST', { enterprise: 'service', ...fields }, 201);
  const accruals = (record, rule) => (record.motivationAccruals ?? []).filter(({ ruleId }) => ruleId === rule.id);
  const amounts = (record, rule) => accruals(record, rule).map(({ amount }) => amount);

  const { bays: [bay] } = await expect('/state?enterprise=service', 'GET');
  const started = await patch({ status: 'in_progress', bayId: bay.id });
  assert.equal(started.motivationAccruals?.length ?? 0, 0);
  const ready = await patch({ status: 'ready' });
  assert.deepEqual(accruals(ready, workRule).map(({ employeeId, amount }) => [employeeId, amount]).sort(),
    [[mechanic.id, 180], [colleague.id, 90]].sort());
  assert.equal(ready.items[2].pieceworkAccrued, 80);
  assert.deepEqual(amounts(ready, partRule), []);
  assert.deepEqual(amounts(ready, paidRule), []);

  const editedRules = scheme.rules.map((rule) => rule.id === workRule.id ? { ...rule, amount: 25 } : rule);
  await expect(`/staff-groups/${scheme.id}`, 'PATCH', { rules: editedRules });
  const edited = await patch({ notes: 'Уточнение без изменения работ' });
  assert.deepEqual(edited.motivationAccruals, ready.motivationAccruals);

  const deposit = { amount: 1000, method: 'cash', requestId: 'motivation-deposit' };
  const partial = await post('payments', deposit);
  assert.equal(partial.paid, 1000);
  assert.deepEqual(amounts(partial, paidRule), []);
  const delivered = await patch({ status: 'delivered' });
  assert.deepEqual(amounts(delivered, partRule), [24]);
  assert.deepEqual(amounts(delivered, paidRule), []);

  const payment = { amount: 1070, method: 'cash', requestId: 'motivation-balance' };
  const paid = await post('payments', payment);
  assert.equal(paid.paid, 2070);
  assert.deepEqual(amounts(paid, paidRule), [103.5]);
  assert.deepEqual((await post('payments', payment)).motivationAccruals, paid.motivationAccruals);

  const refund = { paymentId: paid.payments.at(-1).id, requestId: 'motivation-refund', amount: 120, reason: 'Корректировка' };
  const refunded = await post('refunds', refund);
  assert.deepEqual(amounts(refunded, paidRule), [103.5, -103.5]);
  assert.deepEqual(amounts(refunded, partRule), [24]);
  assert.deepEqual((await post('refunds', refund)).motivationAccruals, refunded.motivationAccruals);

  const repaid = await post('payments', { amount: 120, method: 'cash', requestId: 'motivation-repayment' });
  assert.deepEqual(amounts(repaid, paidRule), [103.5, -103.5, 103.5]);
  assert.equal(new Set(repaid.motivationAccruals.map(({ id }) => id)).size, repaid.motivationAccruals.length);
  const state = await expect('/state?enterprise=service', 'GET');
  assert.deepEqual(state.orders.find(({ id }) => id === order.id).motivationAccruals, repaid.motivationAccruals);
  const schemePath = `/staff-groups/${scheme.id}?enterprise=service`;
  assert.equal((await expect(schemePath, 'DELETE', undefined, 409)).code, 'STAFF_MOTIVATION_IN_USE');
  const afterRejectedDeletion = await expect('/state?enterprise=service', 'GET');
  assert.deepEqual(afterRejectedDeletion.staffGroups.find(({ id }) => id === scheme.id).rules, editedRules);
  for (const employee of [mechanic, colleague]) {
    await expect(`/catalog/employees/${employee.id}`, 'PATCH', { enterprise: 'service', motivationId: null });
  }
  assert.deepEqual(await expect(schemePath, 'DELETE'), { id: scheme.id, kind: 'motivation' });
  const afterDeletion = await expect('/state?enterprise=service', 'GET');
  assert.ok(!afterDeletion.staffGroups.some(({ id }) => id === scheme.id));
  const historicalOrder = afterDeletion.orders.find(({ id }) => id === order.id);
  assert.deepEqual(historicalOrder.motivationSnapshots, repaid.motivationSnapshots);
  assert.deepEqual(historicalOrder.motivationAccruals, repaid.motivationAccruals);
  assert.deepEqual(afterDeletion.employeeMotivationAccruals, state.employeeMotivationAccruals);
});

for (const branchEnterprise of ['service', 'detailing']) {
  test(`${branchEnterprise} only allows order deletion after order accruals are corrected`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-01T11:00:00+03:00') });
    const workspace = createWorkspace(':memory:', { branchEnterprise });
    const session = { account: { id: 'manager', name: 'Управляющий' }, canEditClosedOrders: true, edits: new Map() };
    const server = createServer((request, response) => void workspace.handle(request, response,
      new URL(request.url, 'http://localhost'), { requireServiceSession: () => session }));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
      await new Promise((resolve) => server.close(resolve));
      workspace.close();
    });

    async function request(path, method = 'GET', body, status = 200) {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
        method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify({ ...body, enterprise: 'service' }),
      });
      const result = await response.json();
      assert.equal(response.status, status, JSON.stringify(result));
      return result;
    }

    const { revision, posts } = workspace.servicePosts();
    const { id: bayId } = workspace.saveServicePosts({ revision, posts: [...posts, { name: 'Пост' }] }, 'fixture').posts.at(-1);
    const scheme = await request('/staff-groups', 'POST', { kind: 'motivation', name: 'Оплата работы', rules: [
      { type: 'percent', basis: 'work', trigger: 'ready', amount: 20 },
      { type: 'fixed', basis: 'work_day', trigger: 'ready', amount: 100 },
    ] }, 201);
    const employee = await request('/catalog/employees', 'POST', { name: 'Мастер', motivationId: scheme.id }, 201);
    const makeOrder = (plate, items, additional = {}) => request('/orders', 'POST', {
      plate, bayId, vehicle: 'Тестовый автомобиль', clientName: 'Клиент', phone: '+79990000001', items, ...additional,
    }, 201);
    const order = await makeOrder('А101АА777', [{ name: 'Работа', price: 1000 }], {
      employeeId: employee.id,
      ...(branchEnterprise === 'detailing' && { detailPayBasis: 'team_services',
        detailPerformers: [{ employeeId: employee.id, percent: 0, payMode: 'motivation' }] }),
    });
    const path = `/orders/${order.id}`;
    const remove = (current, status = 200) => request(`/orders/${current.id}`, 'DELETE', {
      confirmed: true, expectedUpdatedAt: current.updatedAt,
    }, status);
    const state = () => request('/state?enterprise=service');
    const payroll = (snapshot) => snapshot.employeePayrollBalances.find(({ employeeId }) => employeeId === employee.id);
    await request(path, 'PATCH', { status: 'in_progress' });
    const ready = await request(path, 'PATCH', { status: 'ready' });
    const payout = await request('/employee-payouts', 'POST', {
      employeeId: employee.id, kind: 'salary', paidOn: '2026-03-01', amount: 50,
    }, 201);
    assert.equal(payroll(await state()).accruedKopecks, 30_000);
    assert.equal((await remove(ready, 409)).code, 'ORDER_DELETE_ACCRUALS_EXIST');
    assert.equal(payroll(await state()).accruedKopecks, 30_000);
    assert.deepEqual((await request(path + '/current')).motivationAccruals, ready.motivationAccruals);

    const corrected = await request(path, 'PATCH', { status: 'in_progress' });
    assert.deepEqual(corrected.motivationAccruals.map(({ amount }) => amount), [200, -200]);
    assert.equal((await remove(corrected)).id, order.id);
    const archived = await state();
    assert.equal(payroll(archived).accruedKopecks, 10_000);
    assert.equal(payroll(archived).amountKopecks, 5_000);
    assert.ok(archived.employeePayouts.some(({ id, voidedAt }) => id === payout.id && !voidedAt));
    assert.ok(!archived.orders.some(({ id }) => id === order.id));

    const noAccrual = await makeOrder('А102АА777', [{ name: 'Работа', price: 1000 }]);
    assert.equal((await remove(noAccrual)).id, noAccrual.id);

    const piecework = await makeOrder('А103АА777', [{ name: 'Ручное начисление', price: 1000, pieceworkAccrued: 40 }],
      { employeeId: employee.id });
    const pieceworkPath = `/orders/${piecework.id}`;
    await request(pieceworkPath, 'PATCH', { status: 'in_progress' });
    await request(pieceworkPath, 'PATCH', { status: 'ready' });
    const delivered = await request(pieceworkPath, 'PATCH', { status: 'delivered' });
    assert.equal((await remove(delivered, 409)).code, 'ORDER_DELETE_ACCRUALS_EXIST');
    const grant = await request(pieceworkPath + '/edit-access', 'POST', { confirmed: true, expectedUpdatedAt: delivered.updatedAt });
    const manualCorrection = await request(pieceworkPath, 'PATCH', { ...grant, expectedUpdatedAt: delivered.updatedAt,
      items: delivered.items.map((item) => ({ ...item, pieceworkAccrued: 0 })) });
    assert.equal((await remove(manualCorrection)).id, piecework.id);
  });
}
