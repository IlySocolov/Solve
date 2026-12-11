import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';

test('wash staff projections preserve legacy assignments, journal adjustments, and writes from another connection', (t) => {
  const tempRoot = resolve(tmpdir());
  const directory = mkdtempSync(join(tempRoot, 'wash-live-projection-'));
  const file = join(directory, 'workspace.sqlite');
  const workspace = createWorkspace(file, { branchEnterprise: 'wash' });
  const peer = new DatabaseSync(file);
  t.after(() => {
    peer.close();
    workspace.close();
    assert.equal(dirname(directory), tempRoot);
    assert.ok(basename(directory).startsWith('wash-live-projection-'));
    rmSync(directory, { recursive: true, force: true });
  });
  const employee = { id: 'my-worker', name: 'Мойщик' };
  workspace.db.prepare("INSERT INTO catalog (enterprise, type, id, document) VALUES ('wash', 'employees', ?, ?)")
    .run(employee.id, JSON.stringify(employee));
  const stamp = '2026-02-28T22:15:00.000Z';
  const service = { id: 'legacy', name: 'Мойка', duration: 10, quantity: 2, price: 250 };
  const order = {
    id: 'my-order', number: 12, status: 'queued', plate: 'А123ВС 77', employeeId: employee.id,
    items: [
      service,
      { ...service, id: 'explicitly-unassigned', employeeId: null },
      { ...service, id: 'colleague', employeeId: 'other-worker' },
      { ...service, id: 'stock', stockProductId: 'warehouse-item' },
      { ...service, id: 'declined', approval: 'declined' },
    ],
    motivationAccruals: [
      { id: 'own1', employeeId: employee.id, name: 'Начисление', amount: 100, stamp },
      { id: 'own2', employeeId: employee.id, name: 'Корректировка', amount: -50, stamp },
      { id: 'other1', employeeId: 'other-worker', name: 'Чужое начисление', amount: 200, stamp },
    ],
  };
  workspace.db.prepare("INSERT INTO orders (enterprise, id, number, document) VALUES ('wash', ?, ?, ?)")
    .run(order.id, order.number, JSON.stringify(order));
  const before = workspace.washRevision();
  const snapshot = workspace.washStaffSnapshot(employee.id);
  assert.deepEqual(snapshot.orders[0].items, [{ id: service.id, name: service.name, quantity: 2, minutes: 10 }]);
  assert.equal(snapshot.orders[0].earningsAmount, 50);
  assert.deepEqual(snapshot.accruals.map(({ id, amount, date, time }) => [id, amount, date, time]),
    [['own1', 100, '2026-03-01', '01:15'], ['own2', -50, '2026-03-01', '01:15']]);
  assert.ok(snapshot.accruals.every(({ orderId }) => orderId === order.id));
  assert.deepEqual(workspace.washRevision(), before);
  assert.deepEqual(workspace.washStaffSnapshot(employee.id), snapshot);

  peer.prepare(`
    INSERT INTO wash_motivation_month_accruals (id, employee_id, rule_id, scheme_id, name, month, stamp, amount_cents)
    VALUES ('salary', ?, 'rule', 'scheme', 'Оклад', '2026-02', '2026-02-28T20:59:59.999Z', 50000)
  `).run(employee.id);
  assert.notDeepEqual(workspace.washRevision(), before);
  assert.deepEqual(workspace.washStaffSnapshot(employee.id).accruals.at(-1), {
    id: 'salary', name: 'Оклад', plate: '', amount: 500, date: '2026-02-28', time: '23:59',
  });
  const save = peer.prepare("UPDATE orders SET document = ? WHERE enterprise = 'wash' AND id = ?");
  const deliveredAt = new Date().toISOString();
  const closed = { ...order, status: 'delivered', deliveredAt };
  save.run(JSON.stringify(closed), order.id);
  const afterCheckout = workspace.washStaffSnapshot(employee.id);
  assert.equal(afterCheckout.orders[0].status, 'delivered');
  assert.equal(afterCheckout.orders[0].earningsAmount, 50);
  assert.deepEqual(afterCheckout.orders[0].items, snapshot.orders[0].items);
  assert.deepEqual(workspace.washStaffOrder(employee.id, order.id).order, afterCheckout.orders[0]);
  assert.equal(afterCheckout.accruals.length, 3);

  const reassigned = { ...closed, items: closed.items.map((item) => ({ ...item, employeeId: 'other-worker' })) };
  save.run(JSON.stringify(reassigned), order.id);
  assert.deepEqual(workspace.washStaffSnapshot(employee.id).orders[0].items, []);

  peer.prepare("UPDATE catalog SET document = json_set(document, '$.dismissedAt', '2026-03-01') WHERE id = ?").run(employee.id);
  assert.throws(() => workspace.washStaffSnapshot(employee.id), (error) => error.status === 403);
});

test('wash staff completed pages are bounded and order-linked earnings still open older authorized orders', (t) => {
  const workspace = createWorkspace(':memory:', { branchEnterprise: 'wash' });
  t.after(() => workspace.close());
  const ownId = 'washer';
  const otherId = 'colleague';
  const saveEmployee = workspace.db.prepare("INSERT INTO catalog (enterprise, type, id, document) VALUES ('wash', 'employees', ?, ?)");
  for (const id of [ownId, otherId]) saveEmployee.run(id, JSON.stringify({ id, name: 'Мойщик' }));
  const stamp = '2026-01-01T10:00:00.000Z';
  const saveOrder = workspace.db.prepare("INSERT INTO orders (enterprise, id, number, document) VALUES ('wash', ?, ?, ?)");
  for (let number = 1; number <= 34; number += 1) {
    const id = 'order-' + number;
    const employeeId = number < 34 ? ownId : otherId;
    const order = {
      id, number, employeeId, status: 'delivered', deliveredAt: number === 1 ? '2026-02-01T10:00:00.000Z' : stamp,
      notes: 'Личные данные', phone: '+79999999999', payments: [{ amount: 1100, method: 'cash' }],
      items: [{ id: 'wash-line', name: 'Мойка', duration: 10, quantity: 1 }],
      motivationAccruals: number === 2 ? [{ id: 'record', employeeId, name: 'Начисление', amount: 50, stamp }] : [],
    };
    saveOrder.run(id, number, JSON.stringify(order));
  }
  const snapshot = workspace.washStaffSnapshot(ownId);
  assert.equal(snapshot.orders.length, 30);
  assert.equal(snapshot.orders[0].id, 'order-1');
  assert.equal(snapshot.orders.some(({ id }) => id === 'order-34'), false);
  assert.equal(snapshot.accruals[0].orderId, 'order-2');
  const cursor = JSON.parse(snapshot.completedBefore);
  const remaining = workspace.washStaffCompletedOrders(ownId, cursor);
  assert.deepEqual(remaining.orders.map(({ id }) => id), ['order-4', 'order-3', 'order-2']);
  assert.equal(remaining.completedBefore, undefined);
  const { order } = workspace.washStaffOrder(ownId, 'order-2');
  assert.equal(order.earningsAmount, 50);
  assert.doesNotMatch(JSON.stringify(order), /99{4}|Личные данные|payments/);
  assert.throws(() => workspace.washStaffOrder(otherId, order.id), (error) => error.status === 404);
});
