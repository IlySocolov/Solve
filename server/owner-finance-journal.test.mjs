import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { readOwnerFinance } from './owner-finance.mjs';
import { readOwnerExpenseJournal, readOwnerIncomeJournal, readOwnerRefundJournal } from './owner-finance-journal.mjs';

const now = new Date('2026-12-10T10:00:00Z');

function fixture(t) {
  const root = resolve(tmpdir());
  const prefix = 'solve-owner-finance-journal-';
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
    { id: 'archived-empty', name: 'Старый филиал без базы', enterprise: 'service', status: 'archived' },
    { id: 'planned', name: 'Новый филиал', enterprise: 'service', status: 'active' },
  ];
  const workspaces = {
    branches: (tenantId) => tenantId === 'main'
      ? branches : [{ id: 'foreign', name: 'Другая компания', enterprise: 'service', status: 'active' }],
    pathFor: ({ id, tenantId }) => join(directory, `${tenantId}-${id}.sqlite`),
  };
  function seed(branchId, configure, tenantId = 'main') {
    const database = new DatabaseSync(workspaces.pathFor({ id: branchId, tenantId }));
    try {
      database.exec(`
        CREATE TABLE orders(enterprise TEXT, id TEXT, number INTEGER, document TEXT);
        CREATE TABLE expenses(enterprise TEXT, id TEXT, document TEXT);
      `);
      const add = database.prepare('INSERT INTO orders VALUES (?, ?, ?, ?)');
      const addExpense = database.prepare('INSERT INTO expenses VALUES (?, ?, ?)');
      const branchEnterprise = branchId === 'wash' ? 'wash' : 'service';
      configure((id, number, name, refunds, enterprise = branchEnterprise, extra) =>
        add.run(enterprise, id, number, JSON.stringify({
          clientName: name, refunds, phone: '+71111111111', vin: 'EXAMPLEVIN', plate: 'Е234АА777', ...extra,
        })), (id, name, amount, createdAt, enterprise = branchEnterprise, extra) =>
        addExpense.run(enterprise, id, JSON.stringify({ name, amount, createdAt, internalDetails: 'private-expense', ...extra })), database);
    } finally { database.close(); }
  }
  const report = (reader, query = '', members) => reader(workspaces, 'main', new URLSearchParams(query), now, members);
  return {
    seed, path: (id) => workspaces.pathFor({ tenantId: 'main', id }),
    refunds: (query) => report(readOwnerRefundJournal, query),
    income: (query) => report(readOwnerIncomeJournal, query),
    expenses: (query, members) => report(readOwnerExpenseJournal, query, members),
    finance: (query) => report(readOwnerFinance, query),
  };
}

function refund(amount, createdAt, extra) {
  return { id: 'shared', amount, createdAt, reason: 'Корректировка', paymentId: 'private-payment', actor: { id: 'private-user' }, ...extra };
}

test('refund journal matches the summary over the inclusive Moscow date range and projects only report fields', (t) => {
  const { seed, refunds, finance, path } = fixture(t);
  const later = '2026-12-01T22:17:00Z';
  seed('service', (order) => {
    order('same-order', 101, 'Елена', [
      refund(32.11, later),
      refund(0.02, later),
      { amount: 3.40, createdAt: later },
      refund(7, '2026-12-01T20:59:59Z'),
      refund(55, '2026-11-30T20:59:59Z'),
      refund(80, '2026-12-10T21:00:00Z'),
      refund(900, 'invalid date'),
      refund(0, later),
      null,
    ]);
    order('not-this-enterprise', 400, 'Не наш режим', [refund(900, later)], 'wash');
  });
  seed('wash', (order) => order('same-order', 101, 'Иван', [refund(8.53, Date.parse(later))]));
  seed('studio', (order) => order('archive-order', 501, 'Анна', [refund(10, '2026-12-03T08:13:00+03:00')]));
  seed('foreign', (order) => order('other-order', 801, 'Чужой клиент', [refund(900, later)]), 'other');
  const branchBefore = readFileSync(path('service'));

  const all = refunds();
  assert.deepEqual(all.range, { from: '2026-12-01', to: '2026-12-10' });
  assert.equal(all.branchId, null);
  assert.deepEqual(all.branches.map(({ id }) => id), ['service', 'wash', 'studio', 'planned']);
  assert.equal(all.pageSize, 50);
  assert.equal(all.page, 1);
  assert.deepEqual(all.totals, { count: 6, amountKopecks: 6_106 });
  assert.equal(all.totals.amountKopecks, finance().totals.refundsKopecks);
  assert.deepEqual(all.rows.map(({ branchId }) => branchId), ['studio', 'service', 'service', 'service', 'wash', 'service']);
  assert.equal(new Set(all.rows.map(({ id }) => id)).size, 6);
  assert.equal(all.rows[0].occurredAt, '2026-12-03T05:13:00.000Z');
  assert.deepEqual(all.rows.find(({ id }) => id.includes(':legacy:')), {
    id: 'service:same-order:legacy:2', branchId: 'service', orderId: 'same-order', orderNumber: 101, clientName: 'Елена',
    occurredAt: '2026-12-01T22:17:00.000Z', amountKopecks: 340, method: '', reason: '',
  });
  assert.deepEqual(refunds().rows.map(({ id }) => id), all.rows.map(({ id }) => id));
  for (const hidden of ['+71111111111', 'EXAMPLEVIN', 'Е234АА777', 'private-payment', 'private-user',
    'Чужой клиент', 'Не наш режим', '.sqlite']) assert.equal(JSON.stringify(all).includes(hidden), false);

  const filter = 'branch=service&from=2026-12-02&to=2026-12-02';
  const day = refunds(filter);
  assert.equal(day.branchId, 'service');
  assert.deepEqual(day.totals, { count: 3, amountKopecks: 3_553 });
  assert.equal(day.totals.amountKopecks, finance(filter).totals.refundsKopecks);
  assert.equal(refunds('branch=studio').totals.amountKopecks, 1_000);
  assert.deepEqual(refunds('from=2026-01-01&to=2026-01-02').totals, { count: 0, amountKopecks: 0 });
  assert.deepEqual(readFileSync(path('service')), branchBefore);
  assert.equal(existsSync(path('planned')), false);
  assert.equal(existsSync(path('archived-empty')), false);
});

test('refund journal keeps the complete totals and a stable order across pages and tied timestamps', (t) => {
  const { seed, refunds, finance } = fixture(t);
  for (const branchId of ['service', 'wash']) {
    seed(branchId, (order) => {
      for (let n = 30; n > 0; n--) order(String(n).padStart(2, '0'), n, 'Клиент',
        [refund(1, '2026-12-05T05:00:00Z')]);
    });
  }
  const first = refunds();
  const second = refunds('page=2');
  const beyond = refunds('page=3');
  assert.deepEqual(first.totals, { count: 60, amountKopecks: 6_000 });
  assert.equal(first.totals.amountKopecks, finance().totals.refundsKopecks);
  assert.deepEqual(second.totals, first.totals);
  assert.deepEqual(beyond.totals, first.totals);
  assert.equal(first.rows.length, 50);
  assert.equal(second.page, 2);
  assert.equal(second.rows.length, 10);
  assert.equal(first.rows.at(-1).id, 'wash:20:shared:0');
  assert.equal(second.rows[0].id, 'wash:21:shared:0');
  assert.deepEqual(beyond.rows, []);
});

test('refund journal validates report parameters and rejects foreign or missing archived branches', (t) => {
  const { refunds } = fixture(t);
  for (const query of ['page=0', 'page=2&page=3', 'from=2026-02-29', 'to=2026-12-03&from=2026-12-04']) {
    assert.throws(() => refunds(query), { status: 400 });
  }
  for (const query of ['branch=foreign', 'branch=../foreign', 'branch=archived-empty']) {
    assert.throws(() => refunds(query), { status: 404 });
  }
  assert.deepEqual(refunds('branch=planned').rows, []);
});

test('income and expense journals match the gross receipts and expenses in the financial summary', (t) => {
  const { seed, finance, income, expenses, path } = fixture(t);
  const date = '2026-12-01T22:17:00Z'; // 2 December in Moscow.
  const before = '2026-12-01T20:59:59Z';
  const after = '2026-12-10T21:00:00Z';
  const exactReceiptCost = 8_999_995_410_999_999;
  const payment = (id, amount, createdAt, fields) => ({ id, amount, createdAt, method: 'cash', ...fields });
  seed('service', (order, expense) => {
    order('same-order', 101, 'Елена', [refund(10, date)], 'service', {
      status: 'delivered',
      payments: [
        payment('common', 200.01, date),
        payment('common', 0.02, date, { method: 'sbp' }),
        payment(undefined, '15.10', Date.parse(date), { method: undefined }),
        payment('voided', 999, date, { voidedAt: '2026-12-02T10:00:00Z' }),
        payment('expired', 100, 'invalid'),
        payment('next-period', 500, after),
        null,
      ],
      voidedPayments: [payment('history', 800, date)],
    });
    order('other-order', 102, 'Антон', [], 'service', { status: 'closed', payments: [payment('common', 1, date)] });
    expense('same-expense', 'Расходники', 100.29, date);
    expense('earlier-expense', 'Доставка', '18.02', before);
    expense('invalid-date', 'Ошибка даты', 200, 'invalid');
    expense('wrong-enterprise', 'Другая запись', 600, date, 'wash');
    expense('exact-receipt-cost', 'Складской приход', exactReceiptCost / 100, '2026-11-15T12:00:00Z',
      'service', { amountKopecks: exactReceiptCost });
  });
  seed('wash', (order, expense) => {
    order('same-order', 101, 'Иван', [], 'wash', {
      status: 'delivered', payments: [payment('common', 8.53, date, { method: 'card' })],
    });
    expense('same-expense', 'Моющие средства', 20.25, Date.parse(date));
  });
  seed('studio', (order, expense) => {
    order('archived-order', 501, 'Анна', [], 'service', {
      status: 'ready', deliveredAt: date, payments: [payment('common', 10, date)],
    });
    expense('same-expense', 'Услуга подрядчика', 35, date);
  });
  seed('foreign', (order, expense) => {
    order('foreign-order', 1, 'Чужой клиент', [], 'service', { status: 'delivered', payments: [payment('private', 5000, date)] });
    expense('foreign-expense', 'Чужой расход', 999, date);
  }, 'other');
  const database = readFileSync(path('service'));

  const allIncome = income();
  const allExpenses = expenses();
  const summary = finance().totals;
  assert.deepEqual(allIncome.range, { from: '2026-12-01', to: '2026-12-10' });
  assert.equal(allIncome.branchId, null);
  assert.deepEqual(allIncome.branches.map(({ id }) => id), ['service', 'wash', 'studio', 'planned']);
  assert.deepEqual(allIncome.totals, { count: 6, amountKopecks: 23_466 });
  assert.equal(allIncome.totals.amountKopecks, summary.paymentsKopecks);
  assert.equal(summary.netPaymentsKopecks, allIncome.totals.amountKopecks - 1_000);
  assert.equal(new Set(allIncome.rows.map(({ id }) => id)).size, 6);
  assert.deepEqual(allIncome.rows.find(({ id }) => id === 'service:same-order:legacy:2'), {
    id: 'service:same-order:legacy:2', branchId: 'service', occurredAt: '2026-12-01T22:17:00.000Z',
    amountKopecks: 1_510, orderId: 'same-order', orderNumber: 101, clientName: 'Елена', method: '',
  });
  assert.deepEqual(allExpenses.totals, { count: 4, amountKopecks: 17_356 });
  assert.equal(allExpenses.totals.amountKopecks, summary.expensesKopecks);
  assert.deepEqual(allExpenses.rows.find(({ id }) => id === 'wash:same-expense'), {
    id: 'wash:same-expense', branchId: 'wash', expenseId: 'same-expense', occurredAt: '2026-12-01T22:17:00.000Z', amountKopecks: 2_025, name: 'Моющие средства',
    category: 'other', purchase: null,
  });
  for (const hidden of ['+71111111111', 'EXAMPLEVIN', 'Е234АА777', 'private-expense', 'Чужой клиент', 'Чужой расход']) {
    assert.equal(JSON.stringify([allIncome, allExpenses]).includes(hidden), false);
  }

  const filter = 'branch=service&from=2026-12-02&to=2026-12-02';
  const branchSummary = finance(filter).totals;
  assert.equal(income(filter).totals.amountKopecks, branchSummary.paymentsKopecks);
  assert.deepEqual(expenses(filter).totals, { count: 1, amountKopecks: 10_029 });
  assert.equal(expenses(filter).totals.amountKopecks, branchSummary.expensesKopecks);
  const receiptFilter = 'branch=service&from=2026-11-15&to=2026-11-15';
  assert.notEqual(Math.round(exactReceiptCost / 100 * 100), exactReceiptCost);
  assert.equal(expenses(receiptFilter).rows[0].amountKopecks, exactReceiptCost);
  assert.equal(finance(receiptFilter).totals.expensesKopecks, exactReceiptCost);
  assert.deepEqual(income('branch=studio').totals, { count: 1, amountKopecks: 1_000 });
  assert.deepEqual(expenses('branch=studio').totals, { count: 1, amountKopecks: 3_500 });
  assert.deepEqual(income('branch=planned').rows, []);
  assert.deepEqual(expenses('branch=planned').rows, []);
  assert.equal(existsSync(path('planned')), false);
  assert.deepEqual(readFileSync(path('service')), database);
});

test('income includes receipts for closed service, wash and detailing orders only and uses the original payment date', (t) => {
  const { seed, finance, income, refunds } = fixture(t);
  const paymentAt = '2026-12-01T22:17:00Z';
  const deliveredAt = '2026-12-08T09:00:00Z';
  const payment = (amount) => ({ id: 'receipt', amount, createdAt: paymentAt, method: 'cash' });
  for (const [branchId, openStatus, closedStatus, amount] of [
    ['service', 'ready', { status: 'delivered', deliveredAt }, 10],
    ['wash', 'ready', { status: 'closed' }, 20],
    ['studio', 'in_progress', { status: 'ready', deliveredAt }, 30],
  ]) {
    seed(branchId, (order) => {
      order('open', 1, 'Предоплата', [refund(1, paymentAt)], undefined, {
        status: openStatus, total: 99, paid: 99, payments: [payment(99)],
      });
      order('closed', 2, 'Выданный заказ', [], undefined, { ...closedStatus, payments: [payment(amount)] });
      order('cancelled', 3, 'Отменённый заказ', [], undefined, {
        status: 'cancelled', deliveredAt, payments: [payment(500)],
      });
    });
    const filter = `branch=${branchId}&from=2026-12-02&to=2026-12-02`;
    assert.deepEqual(income(filter).totals, { count: 1, amountKopecks: amount * 100 });
    assert.equal(finance(filter).totals.paymentsKopecks, amount * 100);
    assert.equal(refunds(filter).totals.amountKopecks, 100);
    assert.equal(finance(filter).totals.recognizedRefundsKopecks, 0);
    assert.equal(finance(filter).totals.netPaymentsKopecks, amount * 100);
  }
  assert.deepEqual(income().totals, { count: 3, amountKopecks: 6_000 });
  assert.deepEqual(income().rows.map(({ orderId, occurredAt }) => [orderId, occurredAt]),
    Array.from({ length: 3 }, () => ['closed', '2026-12-01T22:17:00.000Z']));
  const closingDay = 'from=2026-12-08&to=2026-12-08';
  assert.deepEqual(income(closingDay).rows, []);
  assert.equal(finance(closingDay).totals.paymentsKopecks, 0);
});

test('income and expenses keep full totals and stable page boundaries', (t) => {
  const { seed, income, expenses } = fixture(t);
  const date = '2026-12-05T05:00:00Z';
  for (const branchId of ['service', 'wash']) {
    seed(branchId, (order, expense) => {
      for (let n = 30; n > 0; n--) {
        const id = String(n).padStart(2, '0');
        order(id, n, 'Клиент', [], branchId, {
          status: 'delivered', payments: [{ id: 'same-payment', createdAt: date, amount: 1, method: 'cash' }],
        });
        expense(id, 'Расход', 1.01, date);
      }
    });
  }
  for (const [journal, amount] of [[income, 6_000], [expenses, 6_060]]) {
    const first = journal();
    const second = journal('page=2');
    assert.deepEqual(first.totals, { count: 60, amountKopecks: amount });
    assert.deepEqual(second.totals, first.totals);
    assert.equal(first.rows.length, 50);
    assert.equal(second.rows.length, 10);
    assert.equal(first.rows.at(-1).id.split(':').slice(0, 2).join(':'), 'wash:20');
    assert.equal(second.rows[0].id.split(':').slice(0, 2).join(':'), 'wash:21');
    assert.throws(() => journal('branch=foreign'), { status: 404 });
    assert.throws(() => journal('page=-1'), { status: 400 });
  }
});

test('expense categories keep date and branch totals and use saved receipt data after pagination', (t) => {
  const { seed, finance, expenses, path } = fixture(t);
  const day = '2026-12-02T05:30:00Z';
  seed('service', (order, expense, db) => {
    db.exec(`
      CREATE TABLE stock_products(id TEXT, name TEXT, sku TEXT, purchase_price REAL, unit TEXT);
      CREATE TABLE stock_warehouses(id TEXT, name TEXT);
      CREATE TABLE stock_movements(id TEXT, type TEXT, warehouse_id TEXT, product_id TEXT, units INTEGER,
        cost_cents INTEGER, supplier TEXT, note TEXT, operation_key TEXT);
      INSERT INTO stock_products VALUES ('film', 'Плёнка переименована', 'receipt-sku', 999, 'м');
      INSERT INTO stock_warehouses VALUES ('main', 'Материалы');
      INSERT INTO stock_movements VALUES ('explicit', 'receipt', 'main', 'film', 250, 5025, 'Демо-поставщик', 'Партия 23', '{"purchasePrice":20.1}');
      INSERT INTO stock_movements VALUES ('legacy', 'receipt', 'main', 'film', 100, 1520, '', '', NULL);
      INSERT INTO stock_movements VALUES ('not-receipt', 'issue', 'main', 'film', 100, 900, '', '', '{"purchasePrice":9}');
    `);
    expense('from-receipt', 'Закупка · Плёнка оригинальная', 50.25, day, 'service',
      { source: 'inventory_receipt', stockMovementId: 'explicit' });
    expense('legacy-link', 'Закупка · Старая партия', 15.20, day, 'service', { stockMovementId: 'legacy' });
    expense('known-source', 'Запись о закупке', 10, day, 'service', { source: 'inventory_receipt', stockMovementId: 'not-receipt' });
    expense('stock-receipt:legacy', 'Закупка · receipt-sku', 1.25, day);
    expense('negative-correction', 'Возврат расхода', -4.25, day);
    expense('outside', 'Вне периода', 900, '2026-12-04T05:30:00Z', 'service', { source: 'inventory_receipt' });
    for (let index = 0; index < 49; index += 1) expense(`ordinary-${index}`, 'Прочий расход', 0.01, '2026-12-02T06:00:00Z');
  });
  seed('wash', (order, expense) => expense('own', 'Другой филиал', 20, day));
  const before = readFileSync(path('service'));
  const query = 'branch=service&from=2026-12-02&to=2026-12-02';
  const categoryTotals = {
    purchases: { count: 3, amountKopecks: 7545 }, other: { count: 51, amountKopecks: -251 },
    payroll: { count: 0, amountKopecks: 0 },
  };
  const all = expenses(query);
  assert.deepEqual(all.categoryTotals, categoryTotals);
  assert.deepEqual(all.totals, { count: 54, amountKopecks: 7294 });
  assert.equal(all.totals.amountKopecks, finance(query).totals.expensesKopecks);
  assert.equal(all.rows.length, 50);
  assert.deepEqual(expenses(query + '&category='), all);

  const purchases = expenses(query + '&category=purchases');
  assert.deepEqual(purchases.categoryTotals, categoryTotals);
  assert.deepEqual(purchases.totals, categoryTotals.purchases);
  assert.ok(purchases.rows.every(({ category }) => category === 'purchases'));
  assert.deepEqual(purchases.rows.find(({ expenseId }) => expenseId === 'from-receipt')?.purchase, {
    productName: 'Плёнка оригинальная', warehouseName: 'Материалы', quantity: 2.5, unit: 'м',
    unitPriceKopecks: 2010, supplier: 'Демо-поставщик', note: 'Партия 23',
  });
  assert.equal(purchases.rows.find(({ expenseId }) => expenseId === 'legacy-link')?.purchase?.unitPriceKopecks, 1520);
  assert.equal(purchases.rows.find(({ expenseId }) => expenseId === 'known-source')?.purchase, null);
  assert.equal(purchases.rows.some((row) => Object.hasOwn(row, 'stockMovementId')), false);

  const other = expenses(query + '&category=other&page=2');
  assert.deepEqual(other.categoryTotals, categoryTotals);
  assert.deepEqual(other.totals, categoryTotals.other);
  assert.deepEqual(other.rows.map(({ expenseId, category, purchase }) => [expenseId, category, purchase]),
    [['stock-receipt:legacy', 'other', null]]);
  assert.equal(expenses(query + '&category=other').rows.find(({ expenseId }) => expenseId === 'negative-correction').amountKopecks, -425);
  for (const extra of ['category=salary', 'category=purchases&category=other']) {
    assert.throws(() => expenses(query + '&' + extra), { status: 400 });
  }
  assert.deepEqual(readFileSync(path('service')), before);
});

test('supplier returns reduce purchases on the date of the return', (t) => {
  const { seed, expenses, finance, refunds } = fixture(t);
  seed('service', (order, expense) => {
    expense('receipt-one', 'Закупка · Плёнка', 250, '2026-12-01T10:00:00Z', 'service',
      { source: 'inventory_receipt', stockMovementId: 'original' });
    expense('refund-one', 'Возврат поставщика · Плёнка', -100, '2026-12-02T10:00:00Z', 'service',
      { source: 'inventory_supplier_return', amountKopecks: -10_000, receiptId: 'original' });
    expense('refund-two', 'Возврат поставщика · Плёнка', -50, '2026-12-04T10:00:00Z', 'service',
      { source: 'inventory_supplier_return', amountKopecks: -5000, receiptId: 'original' });
  });

  const range = 'branch=service&from=2026-12-01&to=2026-12-04';
  const purchases = expenses(range + '&category=purchases');
  assert.deepEqual(purchases.totals, { count: 3, amountKopecks: 10_000 });
  assert.deepEqual(purchases.rows.map(({ source, amountKopecks }) => [source, amountKopecks]),
    [['inventory_supplier_return', -5000], ['inventory_supplier_return', -10_000], [undefined, 25_000]]);
  assert.equal(expenses(range + '&category=other').totals.count, 0);
  assert.equal(refunds(range).totals.count, 0);
  assert.equal(finance(range).totals.expensesKopecks, 10_000);
  assert.equal(finance(range).totals.cashResultKopecks, -10_000);
  assert.equal(expenses('branch=service&from=2026-12-02&to=2026-12-02').totals.amountKopecks, -10_000);
});

test('all expenses merge paid payroll from separate branches before pagination and never add accruals or voids', (t) => {
  const { seed, finance, expenses, path } = fixture(t);
  const paidOn = '2026-12-02';
  const recordedAt = '2026-12-10T09:00:00Z';
  const members = [{ id: 'manager', name: 'Дарья Соколова', branchIds: ['service', 'wash'],
    employeeLinks: { service: 'manager-card', wash: 'manager-card' } }];
  for (const [branchId, payouts] of [['service', 60], ['wash', 1]]) {
    seed(branchId, (_order, expense, db) => {
      db.exec(`
        CREATE TABLE catalog(enterprise TEXT, type TEXT, id TEXT, document TEXT);
        INSERT INTO catalog VALUES ('${branchId}', 'employees', 'manager-card', '{"name":"Локальная карточка","position":"Управляющий"}');
        CREATE TABLE ${branchId}_employee_payouts (
          id TEXT PRIMARY KEY, employee_id TEXT, paid_on TEXT, created_at TEXT, kind TEXT,
          amount_cents INTEGER, note TEXT, actor_name TEXT, voided_at TEXT
        );
        CREATE TABLE ${branchId}_staff_accruals (employee_id TEXT, stamp TEXT, amount_cents INTEGER);
        INSERT INTO ${branchId}_staff_accruals VALUES ('manager-card', '2026-12-02T03:00:00Z', 500);
      `);
      const addPayout = db.prepare(`INSERT INTO ${branchId}_employee_payouts VALUES (?, 'manager-card', ?, ?, 'salary', ?, 'Оплачено', 'Владелец', ?)`);
      for (let index = payouts; index > 0; index -= 1) {
        addPayout.run(`payout-${String(index).padStart(2, '0')}`, paidOn, recordedAt, branchId === 'service' ? 100 : 200, null);
      }
      addPayout.run('voided', paidOn, recordedAt, 100000, recordedAt);
      addPayout.run('outside', '2026-12-03', '2026-12-02T05:00:00Z', 100000, null);
      if (branchId === 'service') {
        expense('late', 'Услуга', 2, '2026-12-02T09:00:00Z');
        expense('midnight', 'Внесено в полночь', 3, '2026-12-01T21:00:00Z');
      }
    });
  }
  seed('studio', (_order, expense) => expense('archived', 'Расход архивного филиала', 4, '2026-12-02T06:00:00Z'));
  seed('foreign', (_order, expense) => expense('foreign', 'Расход другой компании', 800, '2026-12-02T09:00:00Z'), 'other');
  const before = readFileSync(path('service'));
  const range = `from=${paidOn}&to=${paidOn}`;
  const first = expenses(range, members);
  const second = expenses(range + '&page=2', members);
  const third = expenses(range + '&page=3', members);
  const summary = finance(range).totals;
  assert.deepEqual(first.categoryTotals, {
    purchases: { count: 0, amountKopecks: 0 }, other: { count: 3, amountKopecks: 900 }, payroll: { count: 61, amountKopecks: 6200 },
  });
  assert.deepEqual(first.totals, { count: 64, amountKopecks: 7100 });
  assert.equal(first.totals.amountKopecks, summary.expensesKopecks + summary.payrollPayoutsKopecks);
  assert.equal(summary.payrollAccrualsKopecks, 1000);
  assert.deepEqual(second.categoryTotals, first.categoryTotals);
  assert.deepEqual(second.totals, first.totals);
  assert.deepEqual(third.totals, first.totals);
  assert.equal(first.rows.length, 50);
  assert.equal(second.rows.length, 14);
  assert.deepEqual(third.rows, []);
  assert.deepEqual(first.rows.slice(0, 4).map(({ id }) => id), ['service:late', 'studio:archived', 'service:midnight', 'payroll:service:payout-01']);
  assert.equal(first.rows.at(-1).id, 'payroll:service:payout-47');
  assert.equal(second.rows[0].id, 'payroll:service:payout-48');
  assert.equal(second.rows.at(-1).id, 'payroll:wash:payout-01');
  const together = [...first.rows, ...second.rows];
  assert.equal(new Set(together.map(({ id }) => id)).size, 64);
  const payroll = together.filter(({ category }) => category === 'payroll');
  assert.ok(payroll.every((row) => row.paidOn === paidOn && row.employeeKey === 'member:manager' &&
    row.employeeName === 'Дарья Соколова' && row.occurredAt === '2026-12-01T21:00:00.000Z' && !Object.hasOwn(row, 'createdAt')));
  const wash = expenses(range + '&branch=wash', members);
  assert.deepEqual(wash.totals, { count: 1, amountKopecks: 200 });
  assert.equal(wash.rows[0].payoutId, 'payout-01');
  assert.equal(wash.rows[0].purchase, null);
  assert.deepEqual(expenses(range + '&branch=planned', members).categoryTotals.payroll, { count: 0, amountKopecks: 0 });
  assert.deepEqual(expenses(range + '&branch=studio', members).categoryTotals.payroll, { count: 0, amountKopecks: 0 });
  const other = expenses(range + '&category=other', members);
  assert.deepEqual(other.totals, first.categoryTotals.other);
  assert.deepEqual(other.categoryTotals, first.categoryTotals);
  assert.ok(other.rows.every(({ category }) => category === 'other'));
  assert.throws(() => expenses(range + '&category=payroll', members), { status: 400 });
  assert.deepEqual(readFileSync(path('service')), before);
});
