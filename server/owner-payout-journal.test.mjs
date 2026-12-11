import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { readOwnerPayoutJournal } from './owner-payout-journal.mjs';

const now = new Date('2026-12-10T10:00:00Z');

function fixture(t) {
  const root = resolve(tmpdir());
  const prefix = 'solve-owner-payout-journal-';
  const directory = mkdtempSync(join(root, prefix));
  t.after(() => {
    assert.equal(dirname(directory), root);
    assert.ok(basename(directory).startsWith(prefix));
    rmSync(directory, { recursive: true, force: true });
  });
  const branches = [
    { id: 'service', name: 'Автосервис', enterprise: 'service', status: 'active' },
    { id: 'wash', name: 'Автомойка', enterprise: 'wash', status: 'active' },
    { id: 'detail', name: 'Старый детейлинг', enterprise: 'detailing', status: 'archived' },
    { id: 'empty-old', name: 'Старый филиал без базы', enterprise: 'service', status: 'archived' },
    { id: 'planned', name: 'Новый филиал', enterprise: 'service', status: 'active' },
  ];
  const workspaces = {
    branches: (tenantId) => tenantId === 'main' ? branches : [{ id: 'foreign', name: 'Чужой филиал', status: 'active', enterprise: 'service' }],
    pathFor: ({ id, tenantId }) => join(directory, `${tenantId}-${id}.sqlite`),
  };
  function seed(branchId, configure, tenantId = 'main') {
    const database = new DatabaseSync(workspaces.pathFor({ id: branchId, tenantId }));
    try {
      const enterprise = branchId === 'wash' ? 'wash' : 'service';
      const payouts = `${enterprise}_employee_payouts`;
      database.exec(`
        CREATE TABLE catalog(enterprise TEXT, type TEXT, id TEXT, document TEXT);
        CREATE TABLE ${payouts} (
          id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, kind TEXT, paid_on TEXT, amount_cents INTEGER,
          note TEXT, created_at TEXT, actor_id TEXT, actor_name TEXT, voided_at TEXT
        );
      `);
      const addCard = database.prepare('INSERT INTO catalog VALUES (?, ?, ?, ?)');
      const addPayout = database.prepare(`INSERT INTO ${payouts} VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      configure({
        card(id, name, position, extra) {
          addCard.run(enterprise, 'employees', id, JSON.stringify({ name, position, phone: '+71111111111', ...extra }));
        },
        payout(id, employeeId, amount, {
          date = '2026-12-03', createdAt = '2026-12-10T14:00:00Z', kind = 'salary', note = 'Наличные',
          actor = 'Бухгалтер', voidedAt = null,
        } = {}) {
          addPayout.run(id, employeeId, kind, date, amount, note, createdAt, 'private-actor-id', actor, voidedAt);
        },
      });
    } finally { database.close(); }
  }
  return {
    seed, path: (id) => workspaces.pathFor({ id, tenantId: 'main' }),
    report: (query = '', members = []) => readOwnerPayoutJournal(workspaces, 'main', new URLSearchParams(query), now, members),
  };
}

test('payout journal groups only unambiguous linked accounts and filters payments without losing historical options', (t) => {
  const { seed, report, path } = fixture(t);
  const members = [
    { id: 'manager', name: 'Действующий управляющий', branchIds: ['service', 'wash', 'detail'],
      employeeLinks: { service: 'manager-service', wash: 'manager-wash', detail: 'manager-detail' } },
    { id: 'duplicate-one', name: 'Неоднозначная связь I', branchIds: ['service'],
      employeeLinks: { service: 'ambiguous' } },
    { id: 'duplicate-two', name: 'Неоднозначная связь II', status: 'revoked', branchIds: ['service'],
      employeeLinks: { service: 'ambiguous' } },
  ];
  seed('service', ({ card, payout }) => {
    card('manager-service', 'Локальная карточка сервиса', 'Управляющий');
    card('ambiguous', 'Общая карточка', 'Мастер');
    card('same-name', 'Иван', 'Мастер');
    card('no-pay', 'Без выплат', 'Администратор');
    payout('manager-dec', 'manager-service', 13_045, { createdAt: '2026-12-09T15:00:00Z', kind: 'advance' });
    payout('manager-nov', 'manager-service', 5_000, { date: '2026-11-30' });
    payout('ambiguous-payout', 'ambiguous', 400);
    payout('shared-id', 'same-name', 500);
    payout('historic-payout', 'old-employee', 600, { date: '2026-10-28', actor: null });
    payout('void-only', 'old-voided', 999_999, { voidedAt: '2026-12-04T10:00:00Z' });
  });
  seed('wash', ({ card, payout }) => {
    card('manager-wash', 'Карточка мойки', 'Администратор', { dismissedAt: '2026-12-05' });
    card('same-name', 'Иван', 'Мастер');
    payout('manager-wash', 'manager-wash', 20_600, { date: '2026-12-04', createdAt: '2026-12-08T14:00:00Z' });
    payout('shared-id', 'same-name', 1_000);
  });
  seed('detail', ({ card, payout }) => {
    card('manager-detail', 'Карточка архивной студии', 'Управляющий', { dismissedAt: '2026-11-01' });
    payout('manager-detail', 'manager-detail', 10_000);
  });
  seed('foreign', ({ payout }) => payout('foreign-payout', 'foreign-id', 500_000), 'foreign');
  const serviceBefore = readFileSync(path('service'));

  const all = report('', members);
  assert.deepEqual(all.range, { from: '2026-12-01', to: '2026-12-10' });
  assert.deepEqual(all.branches.map(({ id }) => id), ['service', 'wash', 'detail', 'planned']);
  assert.equal(all.pageSize, 50);
  assert.equal(all.page, 1);
  assert.deepEqual(all.totals, { count: 6, amountKopecks: 45_545 });
  assert.deepEqual(all.rows.map(({ branchId, id }) => [branchId, id]), [
    ['wash', 'manager-wash'], ['detail', 'manager-detail'], ['service', 'ambiguous-payout'],
    ['service', 'shared-id'], ['wash', 'shared-id'], ['service', 'manager-dec'],
  ]);
  assert.deepEqual(all.rows.at(-1), { id: 'manager-dec', employeeKey: 'member:manager',
    employeeName: 'Действующий управляющий', position: 'Управляющий', branchId: 'service', paidOn: '2026-12-03',
    kind: 'advance', amountKopecks: 13_045, note: 'Наличные', recordedBy: 'Бухгалтер' });
  const employeeById = new Map(all.employees.map((employee) => [employee.id, employee]));
  assert.deepEqual(employeeById.get('member:manager'), { id: 'member:manager', name: 'Действующий управляющий',
    position: '', branchIds: ['service', 'wash', 'detail'] });
  assert.equal(employeeById.get('card:service:ambiguous').name, 'Общая карточка');
  assert.equal(employeeById.get('card:service:same-name').name, 'Иван');
  assert.equal(employeeById.get('card:wash:same-name').name, 'Иван');
  assert.equal(employeeById.get('card:service:no-pay').name, 'Без выплат');
  assert.equal(employeeById.get('card:service:old-employee').name, 'Сотрудник без карточки');
  assert.equal(employeeById.has('card:service:old-voided'), false);
  for (const hidden of ['+71111111111', 'foreign-payout', 'private-actor-id', '.sqlite', 'createdAt']) {
    assert.equal(JSON.stringify(all).includes(hidden), false);
  }

  const manager = report('employee=member:manager', members);
  assert.deepEqual(manager.totals, { count: 3, amountKopecks: 43_645 });
  assert.ok(manager.rows.every(({ employeeKey }) => employeeKey === 'member:manager'));
  const atWash = report('branch=wash&employee=member:manager&from=2026-12-04&to=2026-12-04', members);
  assert.deepEqual(atWash.totals, { count: 1, amountKopecks: 20_600 });
  assert.deepEqual(atWash.employees.map(({ id }) => id).sort(), ['card:wash:same-name', 'member:manager']);
  assert.deepEqual(atWash.employees.find(({ id }) => id === 'member:manager').branchIds, ['wash']);
  assert.equal(atWash.employees.find(({ id }) => id === 'member:manager').position, 'Администратор');
  const archived = report('branch=detail', members);
  assert.deepEqual(archived.totals, { count: 1, amountKopecks: 10_000 });
  assert.equal(report('employee=member:duplicate-one', members).totals.count, 0);
  assert.equal(report('employee=card:service:ambiguous', members).totals.count, 1);
  const historical = report('branch=service&to=2026-10-28', members);
  assert.equal(historical.rows[0].recordedBy, '');
  const empty = report('branch=service&from=2026-08-03&to=2026-08-09&employee=card:service:no-pay', members);
  assert.deepEqual(empty.totals, { count: 0, amountKopecks: 0 });
  assert.deepEqual(empty.rows, []);
  assert.ok(empty.employees.some(({ id }) => id === 'card:service:no-pay'));
  assert.deepEqual(readFileSync(path('service')), serviceBefore);
  assert.equal(existsSync(path('planned')), false);
  assert.equal(existsSync(path('empty-old')), false);
});

test('payout journal sorts a merged page deterministically and keeps totals independent of pagination', (t) => {
  const { seed, report } = fixture(t);
  for (const branchId of ['service', 'wash']) {
    seed(branchId, ({ card, payout }) => {
      card('employee', 'Сотрудник');
      for (let i = 35; i > 0; i--) payout(String(i).padStart(2, '0'), 'employee', 100);
      if (branchId === 'wash') payout('newest', 'employee', 500, { createdAt: '2026-12-10T15:00:00Z' });
    });
  }
  const first = report();
  const second = report('page=2');
  const third = report('page=3');
  assert.deepEqual(first.totals, { count: 71, amountKopecks: 7_500 });
  assert.deepEqual(second.totals, first.totals);
  assert.deepEqual(third.totals, first.totals);
  assert.equal(first.rows.length, 50);
  assert.equal(second.rows.length, 21);
  assert.equal(second.page, 2);
  assert.deepEqual(third.rows, []);
  assert.equal(first.rows[0].id, 'newest');
  assert.deepEqual([first.rows[1].branchId, first.rows[1].id], ['service', '01']);
  assert.deepEqual([first.rows.at(-1).branchId, first.rows.at(-1).id], ['wash', '14']);
  assert.deepEqual([second.rows[0].branchId, second.rows[0].id], ['wash', '15']);
});

test('payout journal validates filters and cannot open a path beyond the company branches', (t) => {
  const { report } = fixture(t);
  for (const query of ['employee=', 'employee=unknown', 'employee=member:one&employee=member:two',
    'page=0', 'page=1.5', 'page=NaN', 'page=1&page=2', 'from=2026-02-29', 'to=2026-12-02&from=2026-12-03']) {
    assert.throws(() => report(query), { status: 400 });
  }
  for (const query of ['branch=foreign', 'branch=../foreign', 'branch=empty-old']) {
    assert.throws(() => report(query), { status: 404 });
  }
  assert.deepEqual(report('branch=planned').rows, []);
});
