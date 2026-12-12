import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detailingOrderEarnings, estimateWashOrderEarnings, syncOrderMotivation } from './service-motivation-accruals.mjs';

const receivedAt = '2026-01-03T08:00:00Z';
const readyAt = '2026-01-03T09:00:00Z';
const deliveredAt = '2026-01-03T10:00:00Z';
const paidAt = '2026-01-03T11:00:00Z';
const refundedAt = '2026-01-03T12:00:00Z';
const repaidAt = '2026-01-04T09:00:00Z';

function rulesForOrder() {
  return new Map([
    ['senior', { id: 'senior', name: 'Основная', rules: [
      { id: 'monthly', basis: 'month', type: 'fixed', trigger: 'month_end', amount: 50_000 },
      { id: 'own', basis: 'work', type: 'percent', trigger: 'ready', amount: 10 },
      { id: 'bonus', basis: 'work', type: 'fixed', trigger: 'ready', amount: 25 },
      { id: 'revenue', basis: 'parts_revenue', type: 'percent', trigger: 'ready', amount: 5 },
      { id: 'margin', basis: 'parts_margin', type: 'percent', trigger: 'delivered', amount: 10 },
      { id: 'paid-order', basis: 'order', type: 'percent', trigger: 'paid', amount: 2 },
    ] }],
    ['mechanic', { id: 'mechanic', name: 'Механик', rules: [
      { id: 'assigned', basis: 'work', type: 'percent', trigger: 'ready', amount: 15 },
      { id: 'whole-order', basis: 'order', type: 'percent', trigger: 'ready', amount: 80 },
    ] }],
  ]);
}

const employees = new Map([
  ['anna', { id: 'anna', motivationId: 'senior' }],
  ['ivan', { id: 'ivan', motivationId: 'mechanic' }],
]);

const line = (id, price, changes = {}) => ({ id, kind: 'service', price, quantity: 1, approval: 'approved', ...changes });
const order = (changes = {}) => ({
  id: 'first', enterprise: 'service', number: 12, status: 'in_progress', employeeId: 'anna', paid: 0, total: 3150,
  items: [line('work-a', 1000), line('work-b', 400, { employeeId: 'ivan', quantity: 2 }),
    line('manual', 200, { pieceworkAccrued: 20 }), line('pending', 5000, { approval: 'pending' }),
    line('part', 500, { kind: 'part', quantity: 2, costPrice: 360 }),
    line('stock', 300, { kind: 'consumable', stockCostTotal: 120, costPrice: 299 }),
    line('missing', 200, { kind: 'part' })],
  createdAt: receivedAt, ...changes,
});

function save(change, previous, now, schemes = rulesForOrder(), options) {
  const updated = { ...previous, ...change };
  const result = syncOrderMotivation(updated, previous, employees, schemes, now, options);
  return result ? { ...updated, motivationSnapshots: result.snapshots, motivationAccruals: result.entries,
    ...(result.detailMotivationScope && { detailMotivationScope: result.detailMotivationScope }) } : updated;
}

const amounts = (record) => (record.motivationAccruals ?? []).map(({ ruleId, amount }) => [ruleId, amount]);

test('rules accrue approved own work, material sales, discounted margin and paid order on their selected events', () => {
  const previous = order();
  previous.items = previous.items.map((item) => item.id === 'work-a' ? { ...item, name: 'Диагностика' } : item);
  const ready = save({ status: 'ready' }, previous, readyAt);
  assert.deepEqual(amounts(ready), [['own', 90], ['bonus', 25], ['revenue', 67.5], ['assigned', 108]]);
  assert.deepEqual(ready.motivationAccruals.map(({ rateType, rate, baseAmount, adjustment }) => [rateType, rate, baseAmount, adjustment]),
    [['percent', 10, 900, false], ['fixed', 25, undefined, false], ['percent', 5, 1350, false], ['percent', 15, 720, false]]);
  assert.deepEqual(ready.motivationAccruals[0].sourceLines, [{ lineId: 'work-a', name: 'Диагностика', netAmount: 900 }]);
  assert.equal(ready.motivationAccruals.at(-1).sourceLines, undefined);
  assert.ok(ready.motivationAccruals.every(({ stamp, orderNumber }) => stamp === readyAt && orderNumber === 12));

  const delivered = save({ status: 'delivered', deliveredAt, paid: 3000 }, ready, deliveredAt);
  assert.deepEqual(amounts(delivered).slice(4), [['margin', 33]]);
  const paid = save({ paid: 3150 }, delivered, paidAt);
  assert.deepEqual(amounts(paid).slice(5), [['paid-order', 63]]);
  const renamed = paid.items.map((item) => item.id === 'work-a' ? { ...item, name: 'Новое название' } : item);
  assert.deepEqual(save({ items: renamed }, paid, refundedAt).motivationAccruals, paid.motivationAccruals);
});

test('service percentages keep a separate discount basis for each rule and freeze it after accrual', () => {
  const percent = { type: 'percent', amount: 10, trigger: 'ready' };
  const rules = ['work', 'parts_revenue', 'parts_margin', 'order'].flatMap((basis) =>
    ['before', 'after'].map((discountBasis) => ({ ...percent, basis, discountBasis, id: `${basis}-${discountBasis}` })));
  rules.push({ ...percent, basis: 'work', id: 'legacy' });
  rules.push({ ...percent, type: 'fixed', amount: 25, basis: 'work', discountBasis: 'before', id: 'bonus' });
  const schemesWith = (seniorRules) => new Map([
    ['senior', { id: 'senior', name: 'Основная', rules: seniorRules }],
    ['mechanic', { id: 'mechanic', name: 'Механик', rules: [
      { ...percent, basis: 'work', discountBasis: 'before', id: 'assigned-work' },
      { ...percent, basis: 'order', discountBasis: 'before', id: 'other-order' },
    ] }],
  ]);
  const ready = save({ status: 'ready' }, order(), readyAt, schemesWith(rules));
  assert.deepEqual(amounts(ready), [
    ['work-before', 100], ['work-after', 90],
    ['parts_revenue-before', 150], ['parts_revenue-after', 135],
    ['parts_margin-before', 46], ['parts_margin-after', 33],
    ['order-before', 350], ['order-after', 315],
    ['legacy', 90], ['bonus', 25], ['assigned-work', 80],
  ]);
  const changedRules = schemesWith(rules.map((rule) => ({
    ...rule, discountBasis: rule.discountBasis === 'before' ? 'after' : 'before',
  })));
  assert.deepEqual(save({ notes: 'Изменили справочник' }, ready, paidAt, changedRules).motivationAccruals, ready.motivationAccruals);
  const discounted = save({ total: 2800 }, ready, paidAt, changedRules);
  assert.deepEqual(amounts(discounted).slice(ready.motivationAccruals.length), [
    ['work-after', -10], ['parts_revenue-after', -15], ['parts_margin-after', -13], ['order-after', -35], ['legacy', -10],
  ]);
  assert.ok(discounted.motivationAccruals.slice(ready.motivationAccruals.length).every(({ adjustment }) => adjustment));
  assert.equal(discounted.motivationAccruals[ready.motivationAccruals.length].baseAmount, 800);
});

test('refund reverses only payment-based accrual, a retry is idempotent and payment restores the frozen rule', () => {
  const ready = save({ status: 'ready' }, order(), readyAt);
  const paid = save({ status: 'delivered', deliveredAt, paid: 3150 }, ready, paidAt);
  const refunded = save({ paid: 3149.99 }, paid, refundedAt, new Map());
  assert.deepEqual(amounts(refunded).slice(-1), [['paid-order', -63]]);
  assert.equal(refunded.motivationAccruals.at(-1).stamp, refundedAt);
  assert.deepEqual([refunded.motivationAccruals.at(-1).adjustment, refunded.motivationAccruals.at(-1).rate, refunded.motivationAccruals.at(-1).baseAmount],
    [true, 2, 3150]);
  assert.deepEqual(save({ paid: 3149.99 }, refunded, repaidAt).motivationAccruals, refunded.motivationAccruals);
  const repaid = save({ paid: 3150 }, refunded, repaidAt, new Map());
  assert.deepEqual(amounts(repaid).slice(-2), [['paid-order', -63], ['paid-order', 63]]);
  assert.equal(repaid.motivationAccruals.at(-1).adjustment, true);
  assert.equal(new Set(repaid.motivationAccruals.map(({ id }) => id)).size, repaid.motivationAccruals.length);
  const legacy = { ...paid, motivationAccruals: paid.motivationAccruals.map((entry) => {
    const old = { ...entry };
    for (const field of ['rateType', 'rate', 'baseAmount', 'sourceLines', 'adjustment']) delete old[field];
    return old;
  }) };
  const legacyRefund = save({ paid: 3149.99 }, legacy, refundedAt, new Map()).motivationAccruals;
  assert.deepEqual(legacyRefund.slice(0, -1), legacy.motivationAccruals);
  assert.equal(legacyRefund.at(-1).adjustment, true);
  assert.equal(legacyRefund.at(-1).rate, undefined);
  assert.equal(legacyRefund.at(-1).baseAmount, undefined);
});

test('changing assignment, manually overriding a work, and returning an order to work correct the frozen accruals', () => {
  const ready = save({ status: 'ready' }, order(), readyAt);
  const corrected = save({ items: ready.items.map((item) => item.id === 'work-a' ? { ...item, employeeId: 'ivan' } : item) },
    ready, deliveredAt, new Map());
  assert.deepEqual(amounts(corrected).slice(4), [['own', -90], ['bonus', -25], ['assigned', 135]]);
  const overridden = save({ items: corrected.items.map((item) => item.id === 'work-a' ? { ...item, pieceworkAccrued: 0 } : item) },
    corrected, paidAt);
  assert.deepEqual(amounts(overridden).slice(-1), [['assigned', -135]]);
  const reopened = save({ status: 'in_progress' }, overridden, refundedAt);
  assert.deepEqual(amounts(reopened).slice(-2), [['revenue', -67.5], ['assigned', -108]]);
  const readyAgain = save({ status: 'ready' }, reopened, repaidAt, new Map());
  assert.deepEqual(amounts(readyAgain).slice(-2), [['revenue', 67.5], ['assigned', 108]]);
});

test('old eligible orders do not backfill and cancelled or wash orders do not create accruals', () => {
  const old = order({ status: 'closed', paid: 3150, deliveredAt });
  assert.equal(save({ notes: 'A new edit' }, old, paidAt).motivationAccruals, undefined);
  assert.equal(save({ status: 'cancelled', paid: 3150 }, order(), paidAt).motivationAccruals, undefined);
  assert.equal(save({ status: 'ready' }, order({ enterprise: 'wash' }), readyAt).motivationAccruals, undefined);
});

test('apportioning one cent among works stays exact and changing row order does not change it', () => {
  const schemes = new Map([['senior', { id: 'senior', name: 'Все работы', rules: [
    { id: 'own', basis: 'work', trigger: 'ready', type: 'percent', amount: 100 },
  ] }]]);
  const previous = order({ total: 0.01, items: [line('a', 0.01), line('b', 0.01), line('c', 0.01)] });
  const ready = save({ status: 'ready' }, previous, readyAt, schemes);
  assert.deepEqual(amounts(ready), [['own', 0.01]]);
  assert.deepEqual(save({ items: ready.items.toReversed() }, ready, paidAt, schemes).motivationAccruals, ready.motivationAccruals);
});

test('wash percentages ignore line discounts and use the matching stock rule', () => {
  const previous = order({
    enterprise: 'wash', total: 1400,
    items: [
      line('wash', 1000, { name: 'Мойка', washDiscount: { percent: 10 } }),
      line('stock', 400, { name: 'Товар', kind: 'part', stockCostTotal: 260 }),
      line('missing', 100, { name: 'Товар без закупки', kind: 'consumable' }),
      line('declined', 1250, { approval: 'declined' }),
    ],
  });
  const update = (order, previous, now) => syncOrderMotivation(order, previous, employees, rulesForOrder(), now, { enterprise: 'wash' });
  const ready = { ...previous, status: 'ready' };
  const readyJournal = update(ready, previous, readyAt);
  assert.deepEqual(readyJournal.entries.map(({ ruleId, amount, baseAmount }) => [ruleId, amount, baseAmount]),
    [['own', 100, 1000], ['bonus', 25, 900], ['revenue', 25, 500]]);
  assert.deepEqual(readyJournal.entries[1].sourceLines, [{ lineId: 'wash', name: 'Мойка', netAmount: 900 }]);
  const readySnapshot = { ...ready, motivationSnapshots: readyJournal.snapshots, motivationAccruals: readyJournal.entries };
  const delivered = update({ ...readySnapshot, status: 'delivered', paid: 1400 }, readySnapshot, deliveredAt);
  assert.deepEqual(delivered.entries.slice(3).map(({ ruleId, amount, baseAmount }) => [ruleId, amount, baseAmount]),
    [['margin', 14, 140], ['paid-order', 30, 1500]]);
  assert.deepEqual(delivered.entries.find(({ ruleId }) => ruleId === 'margin').sourceLines,
    [{ lineId: 'stock', name: 'Товар', netAmount: 400 }]);
});

test('a wash fully discounted at checkout earns its paid percentage on delivery', () => {
  const schemes = new Map([['senior', { id: 'senior', name: 'Процент', rules: [
    { id: 'order-share', basis: 'order', type: 'percent', amount: 30, trigger: 'paid' },
    { id: 'after-share', basis: 'order', type: 'percent', amount: 30, trigger: 'paid', discountBasis: 'after' },
    { id: 'fixed-paid', basis: 'order', type: 'fixed', amount: 25, trigger: 'paid' },
  ] }]]);
  const previous = order({ enterprise: 'wash', status: 'ready', total: 0, discount: 1000, items: [line('wash', 1000)] });
  assert.equal(estimateWashOrderEarnings(previous, employees.get('anna'), schemes), 300);
  const calculate = (changes) => syncOrderMotivation({ ...previous, ...changes }, previous, employees, schemes, deliveredAt, { enterprise: 'wash' });
  assert.deepEqual(calculate({ status: 'delivered' }).entries.map(({ ruleId, amount }) => [ruleId, amount]), [['order-share', 300]]);
  assert.deepEqual(calculate({ status: 'delivered', discount: 0, items: [line('wash', 0)] }).entries, []);
  assert.equal(calculate({ status: 'cancelled' }), null);
});


test('wash percentages use each configured discount basis and freeze it for accrued work', () => {
  const percentage = { basis: 'work', type: 'percent', amount: 10, trigger: 'paid' };
  const makeScheme = (rules) => new Map([['senior', { id: 'senior', name: 'Wash rules', rules }]]);
  const rules = [
    { ...percentage, id: 'legacy-work' },
    { ...percentage, id: 'after-work', discountBasis: 'after' },
    { ...percentage, id: 'before-order', basis: 'order', discountBasis: 'before' },
    { ...percentage, id: 'after-order', basis: 'order', discountBasis: 'after' },
  ];
  const previous = order({
    enterprise: 'wash', status: 'ready', total: 1120, discount: 380,
    items: [line('wash', 1000, { washDiscount: { percent: 10 } }), line('stock', 500, { kind: 'part' })],
  });
  const employee = employees.get('anna');
  const schemes = makeScheme(rules);
  const scope = { enterprise: 'wash' };
  assert.equal(estimateWashOrderEarnings(previous, employee, schemes), 434);
  const delivered = { ...previous, status: 'delivered', paid: 1120 };
  const journal = syncOrderMotivation(delivered, previous, employees, schemes, paidAt, scope);
  assert.deepEqual(journal.entries.map(({ ruleId, amount, baseAmount }) => [ruleId, amount, baseAmount]),
    [['legacy-work', 100, 1000], ['after-work', 72, 720], ['before-order', 150, 1500], ['after-order', 112, 1120]]);
  const recorded = { ...delivered, motivationSnapshots: journal.snapshots, motivationAccruals: journal.entries };
  const changedRules = makeScheme(rules.map(rule => ({ ...rule, discountBasis: rule.discountBasis === 'after' ? 'before' : 'after' })));
  assert.equal(estimateWashOrderEarnings(recorded, employee, changedRules), 434);
  const reopened = { ...recorded, paid: 0 };
  const reversal = syncOrderMotivation(reopened, recorded, employees, changedRules, refundedAt, scope);
  assert.deepEqual(reversal.entries.slice(-4).map(({ amount }) => amount), [-100, -72, -150, -112]);
  const refunded = { ...reopened, motivationSnapshots: reversal.snapshots, motivationAccruals: reversal.entries };
  const repaid = syncOrderMotivation({ ...refunded, paid: 1120 }, refunded, employees, changedRules, repaidAt, scope);
  assert.deepEqual(repaid.entries.slice(-4).map(({ amount }) => amount), [100, 72, 150, 112]);
});

test('detailing percentages accrue on explicitly assigned, discounted service profit and exclude inventory', () => {
  const schemes = new Map([
    ['senior', { id: 'senior', name: 'Процент', rules: [
      { id: 'own', basis: 'order', type: 'percent', trigger: 'ready', amount: 10 },
      { id: 'fixed-work', basis: 'work', type: 'fixed', trigger: 'ready', amount: 25 },
      { id: 'paid-work', basis: 'order', type: 'percent', trigger: 'paid', amount: 5 },
      { id: 'materials', basis: 'parts_revenue', type: 'percent', trigger: 'ready', amount: 90 },
      { id: 'inventory', basis: 'parts_margin', type: 'percent', trigger: 'paid', amount: 90 },
    ] }],
    ['mechanic', { id: 'mechanic', name: 'Оклад', rules: [
      { id: 'salary', basis: 'month', type: 'fixed', trigger: 'month_end', amount: 50_000 },
    ] }],
  ]);
  const previous = order({
    employeeId: 'lead', total: 1760, paid: 1760,
    detailPerformers: [
      { employeeId: 'lead', percent: 80 },
      { employeeId: 'second', percent: 70 },
      { employeeId: 'anna', percent: 0, payMode: 'motivation' },
      { employeeId: 'ivan', percent: 0, payMode: 'motivation' },
    ],
    items: [
      line('missing-owner', 300), line('no-approval', 700, { employeeId: 'anna', approval: 'pending' }),
      line('lead-work', 400, { name: 'Полировка', employeeId: 'lead', costPrice: 80 }),
      line('second-work', 300, { employeeId: 'second', costPrice: 20 }),
      line('assigned-work', 200, { employeeId: 'anna', costPrice: 50 }), line('salaried-work', 200, { employeeId: 'ivan' }),
      line('fixed-accrual', 100, { employeeId: 'lead', pieceworkAccrued: 20 }),
      line('material', 700, { employeeId: 'anna', kind: 'consumable', stockCostTotal: 100 }),
    ],
  });
  const options = { detailing: true };
  const ready = save({ status: 'ready' }, { ...previous, paid: 0 }, readyAt, schemes, options);
  assert.deepEqual(ready.motivationAccruals.map(({ employeeId, ruleId, amount }) => [employeeId, ruleId, amount]),
    [['anna', 'own', 11], ['anna', 'fixed-work', 25], ['lead', 'detail_profit', 192], ['second', 'detail_profit', 154]]);
  assert.deepEqual(ready.motivationAccruals.map(({ rateType, rate, baseAmount }) => [rateType, rate, baseAmount]),
    [['percent', 10, 110], ['fixed', 25, undefined], ['percent', 80, 240], ['percent', 70, 220]]);
  assert.deepEqual(ready.motivationAccruals[2].sourceLines, [{ lineId: 'lead-work', name: 'Полировка', netAmount: 320 }]);
  const paid = save({ paid: previous.paid }, ready, paidAt, schemes, options);
  assert.deepEqual(paid.motivationAccruals.slice(ready.motivationAccruals.length)
    .map(({ employeeId, basis, ruleId, amount }) => [employeeId, basis, ruleId, amount]),
  [['anna', 'work', 'paid-work', 5.5]]);
  assert.deepEqual(save({ notes: 'Other edit' }, paid, deliveredAt, schemes, options).motivationAccruals, paid.motivationAccruals);
});

test('new detailing snapshots honor discount choice without rewriting historical earnings', () => {
  const rules = ['before', 'after'].map((discountBasis) => ({
    id: discountBasis, basis: 'work', type: 'percent', trigger: 'ready', amount: 20, discountBasis,
  }));
  const scenarios = new Map([['senior', { id: 'senior', name: 'Процент', rules }]]);
  const previous = order({ total: 800, discount: 200,
    detailPerformers: [{ employeeId: 'anna', percent: 0, payMode: 'motivation' }],
    items: [line('work', 1000, { name: 'Полировка', employeeId: 'anna', costPrice: 200 })] });
  const scope = { detailing: true };
  const ready = save({ status: 'ready' }, previous, readyAt, scenarios, scope);
  assert.deepEqual(ready.motivationAccruals.map(({ ruleId, baseAmount, amount, sourceLines }) =>
    [ruleId, baseAmount, amount, sourceLines[0].netAmount]), [['before', 800, 160, 1000], ['after', 600, 120, 800]]);

  const after = ready.motivationAccruals[1];
  const historical = { ...ready, motivationSnapshots: [{ trigger: 'ready', participants: [{ employeeId: 'anna',
    schemeId: 'senior', schemeName: 'Процент', rules: rules.map((rule) => ({ ...rule, deductServiceCost: true })) }] }],
  motivationAccruals: [{ ...after, id: ready.motivationAccruals[0].id, ruleId: 'before' }, after] };
  assert.deepEqual(save({ notes: 'Исторический наряд' }, historical, deliveredAt, scenarios, scope).motivationAccruals,
    historical.motivationAccruals);
});

test('legacy percentage applies at delivery when inherited by a detailing team member', () => {
  const assigned = new Map([...employees, ['legacy', { id: 'legacy', compensation: { type: 'percent', amount: 12.5 } }]]);
  const previous = order({ employeeId: 'lead', total: 1800, items: [
    line('work', 800, { employeeId: 'legacy' }), line('unassigned', 700), line('material', 300, { kind: 'part' }),
  ],
    detailPerformers: [{ employeeId: 'lead', percent: 0 }, { employeeId: 'legacy', percent: 0, payMode: 'motivation' }] });
  const delivered = { ...previous, status: 'delivered', deliveredAt };
  const { entries } = syncOrderMotivation(delivered, previous, assigned, new Map(), deliveredAt, { detailing: true });
  assert.deepEqual(entries.map(({ employeeId, basis, ruleId, amount }) => [employeeId, basis, ruleId, amount]),
    [['legacy', 'work', 'legacy-order', 100]]);
});

test('notes on a finalized detailing order preserve recorded historical shares', () => {
  const previous = order({ employeeId: 'lead', total: 1000,
    detailPerformers: [{ employeeId: 'lead', percent: 50 }], items: [line('unassigned', 1000)] });
  const ready = save({ status: 'ready' }, previous, readyAt);
  const delivered = save({ status: 'delivered', deliveredAt }, ready, deliveredAt);
  assert.deepEqual(amounts(delivered), [['detail_profit', 500]]);
  assert.deepEqual(delivered.motivationAccruals.map(({ baseAmount, rateType, rate }) => [baseAmount, rateType, rate]),
    [[1_000, 'percent', 50]]);
  assert.deepEqual(amounts(save({ notes: 'Повторный осмотр' }, delivered, paidAt, new Map(), { detailing: true })),
    [['detail_profit', 500]]);
});

test('editing a settled detailing order keeps the inherited rate calculation stored in its snapshot', () => {
  const legacyRule = { id: 'old-ready', basis: 'work', type: 'percent', trigger: 'ready', amount: 20 };
  const legacyEntry = { employeeId: 'anna', orderId: 'first', orderNumber: 12, name: 'Процент · Собственные работы',
    basis: 'work', trigger: 'ready', ruleId: legacyRule.id, schemeId: 'senior', id: 'first:motivation:1', stamp: readyAt, amount: 200 };
  const ready = order({ employeeId: 'anna', total: 1000, status: 'ready', detailMotivationScope: 'own_services',
    detailPerformers: [{ employeeId: 'anna', percent: 0, payMode: 'motivation' }],
    items: [line('own-work', 1000, { employeeId: 'anna', costPrice: 80 })],
    motivationSnapshots: [{ trigger: 'ready', participants: [{ employeeId: 'anna', schemeId: 'senior', schemeName: 'Процент', rules: [legacyRule] }] }],
    motivationAccruals: [legacyEntry] });
  const edited = save({ notes: 'Результат осмотра' }, ready, deliveredAt, new Map(), { detailing: true });
  assert.deepEqual(edited.motivationAccruals, [legacyEntry]);
});

test('apportioning detailing team shares never distributes more kopecks than the shared service pool', () => {
  const previous = order({ employeeId: 'a', total: 0.02, detailPayBasis: 'team_services',
    detailPerformers: [{ employeeId: 'a', percent: 33.33 }, { employeeId: 'b', percent: 33.33 }, { employeeId: 'c', percent: 33.34 }],
    items: [line('work', 0.02)] });
  const ready = save({ status: 'ready' }, previous, readyAt, new Map(), { detailing: true });
  assert.equal(ready.motivationAccruals.reduce((sum, { amount }) => sum + amount, 0), 0.02);
  assert.deepEqual(save({ detailPerformers: previous.detailPerformers.toReversed() }, ready, paidAt, new Map(),
    { detailing: true }).motivationAccruals, ready.motivationAccruals);
});

test('detailing persists override rates and the effective capped portion of the service profit pool', () => {
  const schemes = new Map([['senior', { id: 'senior', name: 'Команда', rules: [
    { id: 'team', basis: 'work', type: 'percent', trigger: 'ready', amount: 20 },
  ] }]]);
  const calculate = (manualRate, override) => {
    const previous = order({ employeeId: 'a', detailPayBasis: 'team_services', total: 1000, items: [
      line('work', 1000, { name: 'Полировка', costPrice: 200 }),
    ], detailPerformers: [
      { employeeId: 'a', percent: manualRate },
      { employeeId: 'anna', percent: 0, payMode: 'motivation', rateOverrides: { team: override } },
    ] });
    return save({ status: 'ready' }, previous, readyAt, schemes, { detailing: true }).motivationAccruals;
  };
  const info = (entries) => entries.map(({ employeeId, amount, rateType, rate, baseAmount }) => [employeeId, amount, rateType, rate, baseAmount]);
  assert.deepEqual(info(calculate(10, 55)), [['a', 80, 'percent', 10, 800], ['anna', 440, 'percent', 55, 800]]);
  const capped = calculate(40, 80);
  assert.deepEqual(info(capped), [['a', 320, 'percent', 40, 800], ['anna', 480, 'percent', 60, 800]]);
  assert.ok(capped.every(({ sourceLines }) => sourceLines[0].name === 'Полировка'));
});

test('detailing team has one capped share total and exact rounding for mixed discount bases', () => {
  const schemes = new Map([['senior', { id: 'senior', name: 'Команда', rules: [
    { id: 'team', basis: 'work', type: 'percent', trigger: 'ready', amount: 80, discountBasis: 'before' },
  ] }]]);
  const calculate = (price, total, costPrice, manualPercent, inheritedPercent) => {
    const previous = order({ employeeId: 'a', detailPayBasis: 'team_services', total, items: [
      line('work', price, { name: 'Полировка', costPrice }),
    ], detailPerformers: [
      { employeeId: 'a', percent: manualPercent },
      { employeeId: 'anna', percent: 0, payMode: 'motivation', rateOverrides: { team: inheritedPercent } },
    ] });
    return save({ status: 'ready' }, previous, readyAt, schemes, { detailing: true });
  };
  const ready = calculate(1000, 800, 200, 40, 80);
  assert.deepEqual(ready.motivationAccruals.map(({ employeeId, amount, rate, baseAmount, sourceLines }) =>
    [employeeId, amount, rate, baseAmount, sourceLines[0].netAmount]), [['a', 240, 40, 600, 800], ['anna', 480, 60, 800, 1000]]);
  const rounding = calculate(0.02, 0.01, 0, 50, 50);
  assert.deepEqual(rounding.motivationAccruals.map(({ amount }) => amount), [0.01, 0.01]);
  assert.deepEqual(save({ detailPerformers: ready.detailPerformers.toReversed() }, ready, paidAt, schemes,
    { detailing: true }).motivationAccruals, ready.motivationAccruals);
});

test('detailer order earnings show only own service profit with the current accrual state', () => {
  const schemes = new Map([['senior', { id: 'senior', name: 'Команда', rules: [
    { id: 'ready-work', basis: 'work', type: 'percent', trigger: 'ready', amount: 20 },
    { id: 'delivery-work', basis: 'work', type: 'percent', trigger: 'delivered', amount: 10 },
    { id: 'materials', basis: 'parts_revenue', type: 'percent', trigger: 'ready', amount: 99 },
  ] }]]);
  const active = order({ employeeId: 'anna', detailPayBasis: 'team_services', total: 1400,
    detailPerformers: [{ employeeId: 'anna', percent: 0, payMode: 'motivation' }, { employeeId: 'ivan', percent: 50 }],
    items: [line('work', 1000, { name: 'Полировка', costPrice: 200 }),
      line('material', 400, { name: 'Плёнка', kind: 'consumable', stockCostTotal: 50 })] });
  const earnings = (current, now = deliveredAt) => detailingOrderEarnings(current, 'anna', employees, schemes, now);
  assert.deepEqual(earnings(active), { amountKopecks: 24000, status: 'planned' });
  assert.deepEqual(detailingOrderEarnings(active, 'ivan', employees, schemes, deliveredAt), { amountKopecks: 40000, status: 'planned' });
  assert.equal(active.motivationAccruals, undefined);

  const ready = save({ status: 'ready', completedAt: readyAt }, active, readyAt, schemes, { detailing: true });
  assert.deepEqual(earnings(ready), { amountKopecks: 16000, status: 'accrued' });
  const reopened = save({ status: 'in_progress', completedAt: null, items: active.items }, ready, deliveredAt, schemes, { detailing: true });
  assert.deepEqual(reopened.motivationAccruals.filter(({ employeeId }) => employeeId === 'anna').map(({ amount }) => amount), [160, -160]);
  assert.deepEqual(earnings(reopened), { amountKopecks: 24000, status: 'planned' });
  const zeroWork = save({ items: [line('work', 0)], total: 0 }, reopened, paidAt, schemes, { detailing: true });
  assert.deepEqual(earnings(zeroWork, paidAt), { amountKopecks: 0, status: 'accrued' });

  const monthly = new Map([['senior', { id: 'senior', rules: [
    { id: 'salary', basis: 'month', type: 'fixed', trigger: 'month_end', amount: 25_000 },
  ] }]]);
  assert.deepEqual(detailingOrderEarnings(active, 'anna', employees, monthly, deliveredAt),
    { amountKopecks: 0, status: 'unconfigured' });
});
