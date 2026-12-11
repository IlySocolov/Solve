import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { readOwnerAccrualJournal } from './owner-accrual-journal.mjs';
import { readOwnerFinance } from './owner-finance.mjs';

const now = new Date('2026-12-10T10:00:00Z');
const stamp = '2026-12-01T22:17:00Z'; // 2 December in Moscow.
const memberKey = 'member:manager';

function fixture(t) {
  const root = resolve(tmpdir());
  const prefix = 'solve-owner-accrual-journal-';
  const directory = mkdtempSync(join(root, prefix));
  t.after(() => {
    assert.equal(dirname(directory), root);
    assert.ok(basename(directory).startsWith(prefix));
    rmSync(directory, { recursive: true, force: true });
  });
  const branches = [
    { id: 'service', name: 'Автосервис', enterprise: 'service', status: 'active' },
    { id: 'wash', name: 'Автомойка', enterprise: 'wash', status: 'active' },
    { id: 'studio', name: 'Старый детейлинг', enterprise: 'detailing', status: 'archived' },
    { id: 'planned', name: 'Новый филиал', enterprise: 'service', status: 'active' },
  ];
  const members = [
    { id: 'manager', name: 'Управляющий', status: 'active', branchIds: ['service', 'wash', 'studio'],
      employeeLinks: { service: 'manager-one', wash: 'manager-two', studio: 'manager-three' } },
    { id: 'duplicate-one', name: 'Двойная связь 1', status: 'active', branchIds: ['service'],
      employeeLinks: { service: 'double' } },
    { id: 'duplicate-two', name: 'Двойная связь 2', status: 'revoked', branchIds: ['service'],
      employeeLinks: { service: 'double' } },
  ];
  const workspaces = {
    branches: (tenantId) => tenantId === 'main'
      ? branches : [{ id: 'foreign', name: 'Другая компания', enterprise: 'service', status: 'active' }],
    pathFor: ({ id, tenantId }) => join(directory, `${tenantId}-${id}.sqlite`),
  };
  function seed(branchId, configure, tenantId = 'main') {
    const database = new DatabaseSync(workspaces.pathFor({ id: branchId, tenantId }));
    try {
      const enterprise = branchId === 'wash' ? 'wash' : 'service';
      database.exec(`
        CREATE TABLE catalog(enterprise TEXT, type TEXT, id TEXT, document TEXT);
        CREATE TABLE orders(enterprise TEXT, id TEXT, number INTEGER, document TEXT);
        CREATE TABLE ${enterprise}_staff_accruals(
          id TEXT, name TEXT, employee_id TEXT, stamp TEXT, amount_cents INTEGER,
          rate_cents INTEGER, quantity_hundredths INTEGER, note TEXT
        );
        CREATE TABLE ${enterprise}_staff_daily_accruals(
          id TEXT, name TEXT, employee_id TEXT, stamp TEXT, amount_cents INTEGER, order_id TEXT, order_number INTEGER
        );
        CREATE TABLE ${enterprise}_motivation_month_accruals(id TEXT, name TEXT, employee_id TEXT, stamp TEXT, amount_cents INTEGER, month TEXT);
        CREATE TABLE ${enterprise}_employee_payouts(employee_id TEXT, paid_on TEXT, amount_cents INTEGER, voided_at TEXT);
      `);
      configure({
        card(id, name, position) {
          database.prepare('INSERT INTO catalog VALUES (?, ?, ?, ?)').run(enterprise, 'employees', id,
            JSON.stringify({ name, position, dismissedAt: '2026-12-03', phone: '+71111111111' }));
        },
        order(id, number, document) {
          database.prepare('INSERT INTO orders VALUES (?, ?, ?, ?)').run(enterprise, id, number,
            JSON.stringify({ clientName: 'Частные данные клиента', phone: '+72222222222', ...document }));
        },
        staff(...values) { database.prepare(`INSERT INTO ${enterprise}_staff_accruals VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(...values); },
        daily(...values) { database.prepare(`INSERT INTO ${enterprise}_staff_daily_accruals VALUES (?, ?, ?, ?, ?, ?, ?)`).run(...values); },
        month(...values) { database.prepare(`INSERT INTO ${enterprise}_motivation_month_accruals VALUES (?, ?, ?, ?, ?, ?)`).run(...values); },
        paid(...values) { database.prepare(`INSERT INTO ${enterprise}_employee_payouts VALUES (?, ?, ?, ?)`).run(...values); },
      });
    } finally { database.close(); }
  }
  const fetchReport = (reader, query) => reader(workspaces, 'main', new URLSearchParams(query), now, members);
  return {
    seed, path: (id) => workspaces.pathFor({ id, tenantId: 'main' }),
    report: (query = `employee=${memberKey}`) => fetchReport(readOwnerAccrualJournal, query),
    finance: (query = '') => fetchReport(readOwnerFinance, query),
  };
}

test('accrual drilldown reuses posted amounts and keeps historical calculations, manual details and corrections across linked branches', (t) => {
  const { seed, report, finance, path } = fixture(t);
  seed('service', ({ card, order, staff, daily, month, paid }) => {
    card('manager-one', 'Сотрудник автосервиса', 'Управляющий');
    card('double', 'С карточкой', 'Мастер');
    order('same-order', 101, { status: 'closed', completedAt: stamp, employeeId: 'manager-one',
      items: [{ id: 'manual-work', kind: 'service', name: 'Ручная работа', approval: 'approved', pieceworkAccrued: 20.25,
        price: 4_000, quantity: 1 }],
      motivationAccruals: [
        { id: 'same-accrual', employeeId: 'manager-one', stamp, name: 'Процент за работы', amount: 56.75, rateType: 'percent',
          rate: 10, baseAmount: 567.5, sourceLines: [{ lineId: 'x', name: 'Полировка', netAmount: 567.5, other: 'hidden' }] },
        { id: 'same-accrual', employeeId: 'manager-one', stamp, name: 'Старая корректировка', amount: -7.50 },
        { employeeId: 'manager-one', stamp, name: 'Доначисление', amount: 2.50, adjustment: true, rateType: 'fixed', rate: 20.25 },
        { id: 'private', employeeId: 'double', stamp, name: 'Чужое начисление', amount: 190.15 },
      ],
    });
    staff('confirmed', 'Смена · Ставка', 'manager-one', stamp, 200_000, 80_000, 250, 'Две с половиной смены');
    daily('daily', 'За рабочий день', 'manager-one', stamp, 70_000, 'day-order', 105);
    month('month', 'Оклад · Месяц', 'manager-one', stamp, 300_000, '2026-11');
    paid('historical-card', '2026-10-28', 5000, null);
  });
  seed('wash', ({ card, order }) => {
    card('manager-two', 'Сотрудник автомойки', 'Администратор');
    order('same-order', 101, { motivationAccruals: [{ id: 'same-accrual', employeeId: 'manager-two', stamp,
      name: 'Заказ на мойке', amount: 125.34 }] });
  });
  seed('studio', ({ card, month }) => {
    card('manager-three', 'Сотрудник старой студии', 'Управляющий');
    month('month', 'Начисление в архиве', 'manager-three', stamp, 7780, '2026-11');
  });
  seed('foreign', ({ staff }) => staff('foreign', 'Чужая организация', 'manager-one', stamp, 5000, 5000, 100, 'секрет'), 'other');
  const branchBefore = readFileSync(path('service'));

  const all = report();
  assert.deepEqual(all.employee, { id: memberKey, name: 'Управляющий', position: '' });
  assert.deepEqual(all.range, { from: '2026-12-01', to: '2026-12-10' });
  assert.equal(all.pageSize, 50);
  assert.equal(all.totals.count, 9);
  const summary = finance();
  assert.equal(all.totals.amountKopecks, summary.totals.payrollAccrualsKopecks - 19_015);
  assert.equal(new Set(all.rows.map(({ id }) => id)).size, 9);
  const percent = all.rows.find(({ reason }) => reason === 'Процент за работы');
  assert.deepEqual(percent, {
    id: 'service:order:same-order:motivation:same-accrual:0', branchId: 'service', occurredAt: '2026-12-01T22:17:00.000Z',
    amountKopecks: 5675, reason: 'Процент за работы', orderId: 'same-order', orderNumber: 101, baseKopecks: 56_750,
    rateType: 'percent', rateValue: 10, quantity: null, note: null, workNames: ['Полировка'],
    workLines: [{ id: 'x', name: 'Полировка', amountKopecks: 56_750 }], period: null, adjustment: false,
  });
  const correction = all.rows.find(({ reason }) => reason === 'Старая корректировка');
  assert.equal(correction.amountKopecks, -750);
  assert.equal(correction.adjustment, true);
  assert.equal(correction.baseKopecks, null);
  assert.equal(correction.rateType, null);
  assert.deepEqual(correction.workLines, []);
  const added = all.rows.find(({ reason }) => reason === 'Доначисление');
  assert.equal(added.amountKopecks, 250);
  assert.equal(added.adjustment, true);
  assert.equal(added.rateValue, 20.25);
  const confirmed = all.rows.find(({ reason }) => reason === 'Смена · Ставка');
  assert.deepEqual([confirmed.quantity, confirmed.rateType, confirmed.rateValue, confirmed.note], [2.5, 'fixed', 800, 'Две с половиной смены']);
  assert.equal(confirmed.orderId, null);
  const piecework = all.rows.find(({ reason }) => reason === 'Ручная работа');
  assert.deepEqual([piecework.amountKopecks, piecework.workNames, piecework.rateValue], [2025, ['Ручная работа'], null]);
  assert.deepEqual(piecework.workLines, [{ id: 'manual-work', name: 'Ручная работа', amountKopecks: null }]);
  const daily = all.rows.find(({ reason }) => reason === 'За рабочий день');
  assert.deepEqual([daily.orderId, daily.orderNumber, daily.rateValue, daily.baseKopecks], ['day-order', 105, null, null]);
  assert.equal(all.rows.find(({ reason }) => reason === 'Оклад · Месяц').period, '2026-11');
  for (const hidden of ['Другой филиал', 'Чужая организация', 'Чужое начисление', '+71111111111', '+72222222222', 'Частные данные клиента', 'hidden']) {
    assert.equal(JSON.stringify(all).includes(hidden), false);
  }

  const wash = report(`employee=${memberKey}&branch=wash&from=2026-12-02&to=2026-12-02`);
  assert.deepEqual(wash.employee, { id: memberKey, name: 'Управляющий', position: 'Администратор' });
  assert.deepEqual(wash.totals, { count: 1, amountKopecks: 12_534 });
  assert.deepEqual(report(`employee=${memberKey}&branch=studio`).totals, { count: 1, amountKopecks: 7780 });
  const previous = report(`employee=${memberKey}&branch=wash&from=2026-12-01&to=2026-12-01`);
  assert.deepEqual(previous.employee, wash.employee);
  assert.deepEqual(previous.rows, []);
  assert.equal(report('employee=member:duplicate-one').employee, null);
  assert.equal(report('employee=card:service:manager-one').employee, null);
  assert.equal(report('employee=card:service:double').totals.amountKopecks, 19_015);
  assert.deepEqual(report('employee=card:service:historical-card').employee,
    { id: 'card:service:historical-card', name: 'Сотрудник без карточки', position: '' });
  assert.deepEqual(readFileSync(path('service')), branchBefore);
  assert.equal(existsSync(path('planned')), false);
});

test('accrual drilldown keeps the saved lines of each calculation without inferring prices or relating unrelated work', (t) => {
  const { seed, report } = fixture(t);
  seed('studio', ({ order }) => {
    order('detail-order', 105, {
      status: 'delivered', completedAt: stamp,
      items: [
        { id: 'first', name: 'Текущее название', price: 8_000, quantity: 3 },
        { id: 'other', name: 'Посторонняя работа', price: 6_000, quantity: 1 },
      ],
      motivationAccruals: [
        { id: 'profit', employeeId: 'manager-three', name: 'Доля прибыли', stamp, rateType: 'percent', rate: 10,
          baseAmount: 600, amount: 60, adjustment: true, sourceLines: [
            { lineId: 'first', name: 'Мойка', netAmount: 399.55 },
            { lineId: 'second', name: 'Мойка', netAmount: 400.45 },
            { lineId: 'free', name: 'Подготовка', netAmount: 0 },
          ] },
        { id: 'legacy', employeeId: 'manager-three', name: 'Старая ставка', stamp, amount: 25,
          sourceLines: ['Снятие плёнки', { lineId: 'first', name: 'Первичная обработка' }, null] },
        { id: 'unrelated', employeeId: 'other-card', stamp, amount: 12, sourceLines: ['Чужая позиция'] },
      ],
    });
  });
  const { rows } = report();
  const profit = rows.find(({ reason }) => reason === 'Доля прибыли');
  assert.deepEqual(profit.workLines, [
    { id: 'first', name: 'Мойка', amountKopecks: 39_955 },
    { id: 'second', name: 'Мойка', amountKopecks: 40_045 },
    { id: 'free', name: 'Подготовка', amountKopecks: 0 },
  ]);
  assert.deepEqual(profit.workNames, ['Мойка', 'Подготовка']);
  assert.deepEqual([profit.baseKopecks, profit.rateValue, profit.amountKopecks, profit.adjustment], [60_000, 10, 6_000, true]);
  assert.deepEqual(rows.find(({ reason }) => reason === 'Старая ставка').workLines, [
    { name: 'Снятие плёнки', amountKopecks: null },
    { id: 'first', name: 'Первичная обработка', amountKopecks: null },
  ]);
  for (const hidden of ['Текущее название', 'Посторонняя работа', 'Чужая позиция']) {
    assert.equal(JSON.stringify(rows).includes(hidden), false);
  }
});

test('accrual journal rejects invalid or foreign filters and keeps the full total on later pages', (t) => {
  const { seed, report } = fixture(t);
  seed('service', ({ card, staff }) => {
    card('manager-one', 'Управляющий автосервиса', 'Управляющий');
    for (let n = 52; n > 0; n--) staff(String(n).padStart(2, '0'), 'Премия', 'manager-one', stamp, 215, 215, 100, '');
    staff('hidden', 'Другой сотрудник', 'other-card', stamp, 100_000, 100_000, 100, '');
  });
  assert.deepEqual(report().totals, { count: 52, amountKopecks: 11_180 });
  const second = report(`employee=${memberKey}&page=2`);
  assert.deepEqual(second.totals, { count: 52, amountKopecks: 11_180 });
  assert.deepEqual(second.rows.map(({ id }) => id), ['service:confirmed:51', 'service:confirmed:52']);
  assert.throws(() => report(''), { status: 400 });
  assert.throws(() => report('employee=invalid'), { status: 400 });
  assert.throws(() => report(`employee=${memberKey}&page=0`), { status: 400 });
  assert.throws(() => report(`employee=${memberKey}&branch=foreign`), { status: 404 });
  assert.equal(report(`employee=${memberKey}&branch=planned`).employee, null);
});
