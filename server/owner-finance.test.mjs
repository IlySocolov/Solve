import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { readOwnerFinance } from './owner-finance.mjs';

const sampleDay = '2026-12-01T22:30:00Z'; // 2 December in Moscow.
const now = new Date('2026-12-10T10:00:00Z');

function fixture(t) {
  const root = resolve(tmpdir());
  const prefix = 'solve-owner-finance-';
  const directory = mkdtempSync(join(root, prefix));
  t.after(() => {
    assert.equal(dirname(directory), root);
    assert.ok(basename(directory).startsWith(prefix));
    rmSync(directory, { recursive: true, force: true });
  });
  const makeBranch = (id, name, enterprise, status = 'active') => ({ id, name, enterprise, status });
  const companies = {
    'company-a': [
      makeBranch('service', 'Сервис', 'service'),
      makeBranch('wash', 'Мойка', 'wash'),
      makeBranch('detailing', 'Детейлинг', 'detailing', 'archived'),
      makeBranch('archived-empty', 'Старый филиал', 'service', 'archived'),
      makeBranch('planned', 'Новый филиал', 'service'),
    ],
    'company-b': [makeBranch('other', 'Чужой филиал', 'service')],
  };
  const workspaces = {
    branches: (tenantId) => companies[tenantId],
    pathFor: ({ tenantId, id }) => join(directory, `${tenantId}-${id}.sqlite`),
  };
  function seed(tenantId, id, callback) {
    const database = new DatabaseSync(workspaces.pathFor({ tenantId, id }));
    try {
      database.exec(`
        CREATE TABLE orders(enterprise TEXT, id TEXT, number INTEGER, document TEXT);
        CREATE TABLE expenses(enterprise TEXT, document TEXT);
        CREATE TABLE catalog(enterprise TEXT, type TEXT, id TEXT, document TEXT);
      `);
      callback(database);
    } finally {
      database.close();
    }
  }
  return { workspaces, seed, report(query = '', tenantId = 'company-a', members = []) {
    return readOwnerFinance(workspaces, tenantId, new URLSearchParams(query), now, members);
  } };
}

function payment(amount, createdAt = sampleDay, extra) {
  return { amount, createdAt, ...extra };
}

function writeOrder(db, enterprise, id, document) {
  db.prepare('INSERT INTO orders VALUES (?, ?, ?, ?)').run(enterprise, id, 1, JSON.stringify({
    clientName: 'Частные данные клиента', phone: '+70000000000', ...document,
  }));
}

test('owner finance reads Moscow days, active payments, independent results and historical payroll', (t) => {
  const { workspaces, seed, report } = fixture(t);
  seed('company-a', 'service', (db) => {
    db.exec(`
      CREATE TABLE service_motivation_month_accruals(employee_id TEXT, stamp TEXT, amount_cents INTEGER);
      CREATE TABLE service_staff_accruals(employee_id TEXT, stamp TEXT, amount_cents INTEGER);
      CREATE TABLE service_employee_payouts(employee_id TEXT, paid_on TEXT, amount_cents INTEGER, voided_at TEXT);
    `);
    writeOrder(db, 'service', 'one', { status: 'closed', completedAt: sampleDay, employeeId: 'dismissed',
      items: [{ id: 'legacy', approval: 'approved', pieceworkAccrued: 10 }],
      payments: [payment(150.01), payment(0.02), payment(20, '2026-12-03T21:00:00Z'), payment(99, sampleDay, { voidedAt: sampleDay })],
      voidedPayments: [payment(500, sampleDay, { voidedAt: sampleDay })],
      refunds: [payment(20.01)], motivationAccruals: [
        { employeeId: 'dismissed', amount: 15.12, stamp: sampleDay },
        { employeeId: 'dismissed', amount: -2.12, stamp: sampleDay },
      ],
    });
    writeOrder(db, 'wash', 'other-mode', { status: 'delivered', payments: [payment(700)] });
    db.prepare('INSERT INTO expenses VALUES (?, ?)').run('service', JSON.stringify(payment(8)));
    db.prepare('INSERT INTO catalog VALUES (?, ?, ?, ?)').run('service', 'employees', 'dismissed',
      JSON.stringify({ name: 'Фёдор', position: 'Механик', dismissedAt: '2026-12-07', phone: '+71111111111' }));
    db.prepare('INSERT INTO service_motivation_month_accruals VALUES (?, ?, ?)').run('dismissed', sampleDay, 3_000);
    db.prepare('INSERT INTO service_staff_accruals VALUES (?, ?, ?)').run('dismissed', sampleDay, 750);
    const pay = db.prepare('INSERT INTO service_employee_payouts VALUES (?, ?, ?, ?)');
    pay.run('dismissed', '2026-12-02', 3_000, null);
    pay.run('dismissed', '2026-12-02', 2_500, sampleDay);
  });
  seed('company-a', 'wash', (db) => writeOrder(db, 'wash', 'wash-order', {
    status: 'delivered', payments: [payment(70, '2026-12-01T20:59:59Z')],
  }));
  seed('company-a', 'detailing', (db) => writeOrder(db, 'service', 'detail-order', {
    status: 'ready', deliveredAt: sampleDay, payments: [payment(40)],
  }));
  seed('company-b', 'other', (db) => writeOrder(db, 'service', 'private-order', { status: 'delivered', payments: [payment(999)] }));
  const path = workspaces.pathFor({ tenantId: 'company-a', id: 'service' });
  const original = readFileSync(path);

  const all = report();
  assert.equal(all.currency, 'RUB');
  assert.equal(all.timeZone, 'Europe/Moscow');
  assert.deepEqual(all.range, { from: '2026-12-01', to: '2026-12-10' });
  assert.deepEqual(all.branches.map(({ id, status }) => [id, status]),
    [['service', 'active'], ['wash', 'active'], ['detailing', 'archived'], ['planned', 'active']]);
  assert.deepEqual(all.byBranch.map(({ branchId, paymentsKopecks }) => [branchId, paymentsKopecks]),
    [['service', 17_003], ['wash', 7_000], ['detailing', 4_000], ['planned', 0]]);
  assert.deepEqual(all.byDay.map(({ date, paymentsKopecks }) => [date, paymentsKopecks]),
    [['2026-12-01', 7_000], ['2026-12-02', 19_003], ['2026-12-04', 2_000]]);

  const singleDay = report('branch=service&from=2026-12-02&to=2026-12-02');
  assert.equal(singleDay.branchId, 'service');
  assert.deepEqual(singleDay.totals, {
    paymentsKopecks: 15_003, refundsKopecks: 2_001, recognizedRefundsKopecks: 2_001, expensesKopecks: 800, payrollAccrualsKopecks: 6_050,
    payrollPayoutsKopecks: 3_000, netPaymentsKopecks: 13_002, operatingResultKopecks: 6_152, cashResultKopecks: 9_202,
    managementAccrualsKopecks: 0, managementPayoutsKopecks: 0,
  });
  assert.deepEqual(singleDay.employees, [{ branchId: 'service', employeeId: 'dismissed', name: 'Фёдор', position: 'Механик',
    payrollAccrualsKopecks: 6_050, payrollPayoutsKopecks: 3_000 }]);
  for (const privateText of ['Частные данные клиента', '+70000000000', '+71111111111', 'company-b', '.sqlite']) {
    assert.equal(JSON.stringify(all).includes(privateText), false);
  }
  assert.deepEqual(readFileSync(path), original);
  assert.equal(existsSync(workspaces.pathFor({ tenantId: 'company-a', id: 'planned' })), false);
  assert.equal(existsSync(workspaces.pathFor({ tenantId: 'company-a', id: 'archived-empty' })), false);
  assert.equal(report('branch=detailing').totals.paymentsKopecks, 4_000);
  assert.equal(report('branch=planned').totals.paymentsKopecks, 0);
  assert.equal(report('', 'company-b').totals.paymentsKopecks, 99_900);
});

test('cash result uses actual payroll and only refunds of closed orders on their original Moscow days', (t) => {
  const { workspaces, seed, report } = fixture(t);
  const refundAt = '2026-12-02T22:30:00Z'; // 3 December in Moscow.
  seed('company-a', 'service', (db) => {
    db.exec(`
      CREATE TABLE service_staff_accruals(employee_id TEXT, stamp TEXT, amount_cents INTEGER);
      CREATE TABLE service_employee_payouts(employee_id TEXT, paid_on TEXT, amount_cents INTEGER, voided_at TEXT);
      INSERT INTO service_staff_accruals VALUES ('card', '2026-12-02T22:30:00Z', 7000);
      INSERT INTO service_employee_payouts VALUES ('card', '2026-12-03', 5000, NULL), ('card', '2026-12-03', 1000, 'voided');
    `);
    writeOrder(db, 'service', 'prepaid', { status: 'ready', payments: [payment(200)], refunds: [payment(30, refundAt)] });
    const addExpense = db.prepare('INSERT INTO expenses VALUES (?, ?)');
    addExpense.run('service', JSON.stringify(payment(20, refundAt, { source: 'inventory_receipt', amountKopecks: 2_000 })));
    addExpense.run('service', JSON.stringify(payment(3, refundAt)));
  });
  const amounts = ({ paymentsKopecks, refundsKopecks, recognizedRefundsKopecks, netPaymentsKopecks, expensesKopecks,
    payrollAccrualsKopecks, payrollPayoutsKopecks, operatingResultKopecks, cashResultKopecks }) =>
    [paymentsKopecks, refundsKopecks, recognizedRefundsKopecks, netPaymentsKopecks, expensesKopecks,
      payrollAccrualsKopecks, payrollPayoutsKopecks, operatingResultKopecks, cashResultKopecks];
  const before = report();
  assert.deepEqual(amounts(before.totals), [0, 3_000, 0, 0, 2_300, 7_000, 5_000, -9_300, -7_300]);

  const db = new DatabaseSync(workspaces.pathFor({ tenantId: 'company-a', id: 'service' }));
  try {
    db.prepare(`UPDATE orders SET document = json_set(document, '$.status', 'delivered', '$.deliveredAt', ?)
      WHERE enterprise = 'service' AND id = 'prepaid'`).run('2026-12-08T10:00:00Z');
  } finally { db.close(); }
  const closed = report();
  const after = [20_000, 3_000, 3_000, 17_000, 2_300, 7_000, 5_000, 7_700, 9_700];
  assert.deepEqual(amounts(closed.totals), after);
  assert.deepEqual(amounts(closed.byBranch[0]), after);
  assert.deepEqual(closed.byDay.map((day) => [day.date, ...amounts(day)]), [
    ['2026-12-02', 20_000, 0, 0, 20_000, 0, 0, 0, 20_000, 20_000],
    ['2026-12-03', 0, 3_000, 3_000, -3_000, 2_300, 7_000, 5_000, -12_300, -10_300],
  ]);
  assert.deepEqual(amounts(report('from=2026-12-03&to=2026-12-03').totals), amounts(closed.byDay[1]));
});

test('multi-branch managers are grouped by their linked account without changing payroll totals', (t) => {
  const { seed, report } = fixture(t);
  for (const [branch, amount] of [['service', 30_000], ['wash', 20_000], ['detailing', 15_000]]) {
    seed('company-a', branch, (db) => {
      const enterprise = branch === 'wash' ? 'wash' : 'service';
      db.exec(`
        CREATE TABLE ${enterprise}_staff_daily_accruals(employee_id TEXT, stamp TEXT, amount_cents INTEGER);
        CREATE TABLE ${enterprise}_employee_payouts(employee_id TEXT, paid_on TEXT, amount_cents INTEGER, voided_at TEXT);
      `);
      writeOrder(db, enterprise, branch, { status: 'delivered', payments: [payment(1_000)] });
      db.prepare(`INSERT INTO ${enterprise}_staff_daily_accruals VALUES (?, ?, ?)`).run('same-card-id', sampleDay, amount);
      db.prepare(`INSERT INTO ${enterprise}_employee_payouts VALUES (?, ?, ?, ?)`).run('same-card-id', '2026-12-02', amount / 2, null);
      db.prepare('INSERT INTO catalog VALUES (?, ?, ?, ?)').run(enterprise, 'employees', 'same-card-id',
        JSON.stringify({ name: 'Дарья', position: 'Администратор' }));
    });
  }
  const manager = { id: 'manager-user', name: 'Дарья', role: 'manager', branchIds: ['service', 'wash', 'other'],
    employeeLinks: { service: 'same-card-id', wash: 'same-card-id', other: 'same-card-id' } };
  const anotherManager = { ...manager, id: 'single-manager', branchIds: ['detailing', 'other'],
    employeeLinks: { detailing: 'same-card-id' } };
  const members = [manager, anotherManager];
  const all = report('', 'company-a', members);
  assert.deepEqual(all.multiBranchManagers, [{ userId: 'manager-user', name: 'Дарья', branchIds: ['service', 'wash'],
    payrollAccrualsKopecks: 50_000, payrollPayoutsKopecks: 25_000 }]);
  assert.deepEqual(all.byBranch.map(({ branchId, managementAccrualsKopecks, managementPayoutsKopecks }) =>
    [branchId, managementAccrualsKopecks, managementPayoutsKopecks]),
  [['service', 30_000, 15_000], ['wash', 20_000, 10_000], ['detailing', 0, 0], ['planned', 0, 0]]);
  assert.equal(all.totals.managementAccrualsKopecks, 50_000);
  assert.equal(all.totals.managementPayoutsKopecks, 25_000);
  assert.equal(all.totals.payrollAccrualsKopecks, 65_000);
  assert.equal(all.totals.payrollPayoutsKopecks, 32_500);
  assert.equal(all.totals.operatingResultKopecks, 235_000);
  assert.equal(all.totals.cashResultKopecks, 267_500);
  const washOnly = report('branch=wash', 'company-a', members);
  assert.equal(washOnly.multiBranchManagers[0].payrollPayoutsKopecks, 10_000);
  assert.equal(report('branch=detailing', 'company-a', members).multiBranchManagers.length, 0);
  const duplicateLink = { ...manager, id: 'duplicate', employeeLinks: { service: 'same-card-id' } };
  const ambiguous = report('', 'company-a', [...members, duplicateLink]);
  assert.equal(ambiguous.totals.managementAccrualsKopecks, 20_000);
  assert.equal(ambiguous.totals.payrollAccrualsKopecks, 65_000);
});

test('owner finance validates range and does not resolve a branch outside the company', (t) => {
  const { report } = fixture(t);
  const status = (query, expected) => assert.throws(() => report(query), { status: expected });
  status('branch=other', 404);
  status('branch=archived-empty', 404);
  status('branch=../company-b/other', 404);
  status('branch=planned&branch=service', 400);
  status('from=2026-02-29', 400);
  status('to=2026-2-02', 400);
  status('to=2026-02-02&to=2026-03-02', 400);
  status('from=2026-12-11&to=2026-12-10', 400);
  assert.deepEqual(report('to=2026-11-18').range, { from: '2026-11-01', to: '2026-11-18' });
});
