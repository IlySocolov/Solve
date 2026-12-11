import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createServiceStaff } from './service-staff.mjs';

const salary = { type: 'fixed', amount: 45_000, basis: 'month', trigger: 'month_end' };
const work = { type: 'percent', amount: 20, basis: 'work', trigger: 'delivered' };

test('only the company owner can write senior payroll, including retries and shared motivation schemes', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const staff = createServiceStaff(db, (id) => ['manager-card', 'master-card'].includes(id));
  const bonus = { basis: 'bonus', amount: 1_500, type: 'fixed', trigger: 'confirmed' };
  const createScheme = (name, policy) => staff.saveGroup(null, { kind: 'motivation', name, rules: [salary, bonus] }, policy);
  const shared = createScheme('Общая мотивация');
  const regular = createScheme('Мотивация мастера');
  const senior = { id: 'manager-card', motivationId: shared.id };
  const master = { id: 'master-card', motivationId: regular.id };
  const employeePolicy = {
    canManageSeniorPayroll: false,
    isSeniorEmployee: (id) => id === senior.id,
    hasSeniorMotivationMember: (id) => id === senior.motivationId,
  };
  const ownerPolicy = { canManageSeniorPayroll: true };
  const forbidden = { status: 403, code: 'STAFF_SENIOR_PAYROLL_FORBIDDEN' };
  const actor = { id: 'account', name: 'Пользователь' };
  const now = '2026-03-01T10:00:00.000Z';
  const payout = (employee) => ({ requestId: randomUUID(), employeeId: employee.id, paidOn: '2026-03-01', kind: 'salary', amount: 2_500 });
  const accrual = (employee, scheme) => ({
    requestId: randomUUID(), employeeId: employee.id, ruleId: scheme.rules[1].id, quantity: 1, rate: 1_500,
  });
  const seniorPayout = payout(senior);
  const seniorAccrual = accrual(senior, shared);
  assert.throws(() => staff.savePayout(seniorPayout, now, actor, employeePolicy), forbidden);
  assert.throws(() => staff.saveAccrual(seniorAccrual, senior, now, actor, employeePolicy), forbidden);
  assert.deepEqual(staff.payouts(), []);
  assert.deepEqual(staff.accruals(), []);
  staff.savePayout(seniorPayout, now, actor, ownerPolicy);
  staff.saveAccrual(seniorAccrual, senior, now, actor, ownerPolicy);
  assert.throws(() => staff.savePayout(seniorPayout, now, actor, employeePolicy), forbidden);
  assert.throws(() => staff.saveAccrual(seniorAccrual, senior, now, actor, employeePolicy), forbidden);
  assert.throws(() => staff.voidPayout(seniorPayout.requestId, now, actor, employeePolicy), forbidden);
  assert.equal(staff.payouts()[0].voidedAt, null);
  assert.equal(staff.voidPayout(seniorPayout.requestId, now, actor, ownerPolicy).saved.voidedAt, now);

  assert.throws(() => staff.saveGroup(shared.id, { rules: [{ ...shared.rules[0], amount: 1 }] }, employeePolicy), forbidden);
  assert.throws(() => staff.deleteGroup(shared.id, employeePolicy), forbidden);
  assert.deepEqual(staff.groups().find(({ id }) => id === shared.id), shared);
  assert.equal(staff.saveGroup(shared.id, { name: 'Схема руководителя и сотрудников' }, ownerPolicy).name, 'Схема руководителя и сотрудников');

  const masterPayout = payout(master);
  assert.equal(staff.savePayout(masterPayout, now, actor, employeePolicy).changed, true);
  assert.equal(staff.voidPayout(masterPayout.requestId, now, actor, employeePolicy).changed, true);
  assert.equal(staff.saveAccrual(accrual(master, regular), master, now, actor, employeePolicy).changed, true);
  assert.equal(staff.saveGroup(regular.id, { name: 'Новая схема мастера' }, employeePolicy).name, 'Новая схема мастера');
  const fresh = createScheme('Свободная мотивация', employeePolicy);
  assert.deepEqual({ ...staff.deleteGroup(fresh.id, employeePolicy) }, { id: fresh.id, kind: 'motivation' });
  assert.throws(() => staff.savePayout(payout(master), now, actor, { canManageSeniorPayroll: false }), forbidden);
  assert.equal(staff.savePayout(payout(senior), now, actor).changed, true);
  assert.deepEqual({ ...staff.deleteGroup(shared.id, ownerPolicy) }, { id: shared.id, kind: 'motivation' });
});

test('confirmed motivation records actual hours, shifts and bonuses with immutable rates', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const staff = createServiceStaff(db, () => true);
  const washStaff = createServiceStaff(db, () => true, { enterprise: 'wash' });
  const rule = (basis, amount) => ({ basis, amount, type: 'fixed', trigger: 'confirmed' });
  const rules = [rule('hour', 425.15), rule('shift', 3_000), rule('bonus', 1_500)];
  for (const invalid of [{ ...rules[0], type: 'percent' }, { ...rules[1], trigger: 'delivered' }]) {
    assert.throws(() => staff.saveGroup(null, { kind: 'motivation', name: 'Недопустимая ставка', rules: [invalid] }), { status: 400 });
  }
  const scheme = staff.saveGroup(null, { kind: 'motivation', name: 'Команда смены', rules: [salary, work, ...rules] });
  const [monthly, piecework, hourly, perShift, bonus] = scheme.rules;
  const employee = { id: 'employee', motivationId: scheme.id };
  const actor = { id: 'manager', name: 'Управляющий' };
  const stamp = '2026-03-01T10:00:00.000Z';
  const request = (selected, quantity) => ({
    requestId: randomUUID(), employeeId: employee.id, ruleId: selected.id, quantity, rate: selected.amount, note: 'Февраль',
  });
  const save = (fields) => staff.saveAccrual(fields, employee, stamp, actor);
  assert.deepEqual(staff.accruals(), []);
  const hourRequest = request(hourly, 2.5);
  assert.throws(() => save({ ...hourRequest, quantity: 2.001 }), { status: 400 });
  assert.throws(() => save(request(perShift, 1.5)), { status: 400 });
  assert.throws(() => save(request(bonus, 2)), { status: 400 });
  assert.throws(() => save(request(monthly, 1)), { status: 409 });
  assert.throws(() => save(request(piecework, 1)), { status: 409 });
  const hours = save(hourRequest);
  assert.equal(hours.saved.amount, 1062.88);
  assert.equal(hours.saved.stamp, stamp);
  assert.equal(hours.saved.actorId, actor.id);
  assert.equal(save(request(perShift, 2)).saved.amount, 6_000);
  assert.equal(save(request(bonus, 1)).saved.amount, 1_500);

  staff.saveGroup(scheme.id, { rules: [monthly, piecework, { ...hourly, amount: 650 }, perShift, bonus] });
  assert.deepEqual(staff.saveAccrual(hourRequest, employee, '2026-04-04T10:00:00.000Z', actor),
    { saved: hours.saved, changed: false });
  assert.throws(() => save({ ...hourRequest, quantity: 1 }), { status: 409 });
  assert.throws(() => save({ ...hourRequest, requestId: randomUUID() }), { status: 409 });
  assert.throws(() => washStaff.saveAccrual(hourRequest, employee, stamp, actor), { status: 409 });
  assert.equal(staff.accruals().length, 3);
  assert.deepEqual(staff.payouts(), []);
  assert.deepEqual(washStaff.accruals(), []);
});

test('motivation rules preserve legacy group writes and persist stable rule IDs', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE service_staff_groups (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, name_key TEXT NOT NULL, compensation TEXT,
      UNIQUE (kind, name_key)
    )`);
    // The previous release writes this exact five-column shape while a new slot starts.
    const oldWrite = db.prepare(`INSERT INTO service_staff_groups VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, name_key = excluded.name_key, compensation = excluded.compensation`);
    const legacy = { type: 'salary', amount: 30_000 };
    oldWrite.run('legacy', 'motivation', 'Механик', 'механик', JSON.stringify(legacy));

    const staff = createServiceStaff(db, () => true);
    assert.deepEqual(staff.groups()[0].rules, []);
    assert.deepEqual(staff.groups()[0].compensation, legacy);
    assert.equal(staff.decorateEmployee({ motivationId: 'legacy' }).compensation.amount, 30_000);

    const converted = staff.saveGroup('legacy', { rules: [salary, work] });
    const [salaryRule, workRule] = converted.rules;
    assert.notEqual(salaryRule.id, workRule.id);
    assert.deepEqual(converted.compensation, legacy);
    assert.deepEqual(staff.saveGroup('legacy', { name: 'Механик 2' }).rules, converted.rules);

    oldWrite.run('legacy', 'motivation', 'Механик 3', 'механик 3', JSON.stringify(legacy));
    assert.deepEqual(createServiceStaff(db, () => true).groups()[0].rules, converted.rules);
    const edited = staff.saveGroup('legacy', { rules: [salaryRule, { ...workRule, amount: 24.456 }] });
    assert.deepEqual(edited.rules, [salaryRule, { ...workRule, amount: 24.46 }]);
  } finally {
    db.close();
  }
});

test('motivation rules reject incompatible fields and unknown or repeated IDs', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const staff = createServiceStaff(db, () => true);
    const group = staff.saveGroup(null, { kind: 'motivation', name: 'Мастер', rules: [salary, work] });
    const [rule] = group.rules;
    for (const rules of [[], [rule, rule], [{ ...work, id: 'foreign-rule' }], [{ ...work, amount: 100.01 }],
      [{ ...salary, type: 'percent' }], [{ ...salary, trigger: 'ready' }], [{ ...work, trigger: 'month_end' }]]) {
      assert.throws(() => staff.saveGroup(group.id, { rules }), { status: 400 });
    }
    assert.deepEqual(staff.groups()[0].rules, group.rules);
  } finally {
    db.close();
  }
});


test('service percentage rules preserve the historical after-discount default and configured bases', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const staff = createServiceStaff(db, () => true);
    const create = (rules) => staff.saveGroup(null, { kind: 'motivation', name: 'Мастер', rules });
    for (const discountBasis of [null, 'gross', true, '']) {
      assert.throws(() => create([{ ...work, discountBasis }]), { status: 400 });
    }
    const group = create([work, { ...work, discountBasis: 'before' }, { ...salary, discountBasis: 'before' }]);
    const [after, before, fixed] = group.rules;
    assert.deepEqual(group.rules.map(({ discountBasis }) => discountBasis), ['after', 'before', undefined]);

    const legacy = { ...after };
    delete legacy.discountBasis;
    db.prepare('UPDATE service_staff_motivation_rules SET rules = ? WHERE group_id = ?')
      .run(JSON.stringify([legacy, before, fixed]), group.id);
    assert.deepEqual(staff.groups()[0].rules, group.rules);
    const oldEditorRule = { ...before, amount: 25 };
    delete oldEditorRule.discountBasis;
    const compatible = staff.saveGroup(group.id, { rules: [legacy, oldEditorRule, fixed] });
    assert.deepEqual(compatible.rules, [after, { ...before, amount: 25 }, fixed]);
    const changed = staff.saveGroup(group.id, { rules: [{ ...after, discountBasis: 'before' }, compatible.rules[1], fixed] });
    assert.equal(changed.rules[0].discountBasis, 'before');
  } finally {
    db.close();
  }
});

test('wash percentage rules require a discount basis and preserve it across compatible edits', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const staff = createServiceStaff(db, () => true, { enterprise: 'wash' });
    const create = (rules) => staff.saveGroup(null, { kind: 'motivation', name: 'Wash rules', rules });
    for (const rule of [work, { ...work, discountBasis: null }, { ...work, discountBasis: 'gross' }]) {
      assert.throws(() => create([rule]), { status: 400 });
    }
    const before = { ...work, discountBasis: 'before' };
    const after = { ...work, discountBasis: 'after' };
    const group = create([before, after, salary]);
    assert.deepEqual(group.rules.map(({ discountBasis }) => discountBasis), ['before', 'after', undefined]);
    assert.deepEqual(staff.groups()[0].rules, group.rules);
    const [beforeRule, afterRule, salaryRule] = group.rules;
    const legacyBeforeRule = { ...beforeRule };
    const legacyAfterRule = { ...afterRule };
    delete legacyBeforeRule.discountBasis;
    delete legacyAfterRule.discountBasis;
    const compatible = staff.saveGroup(group.id, { rules: [beforeRule, { ...legacyAfterRule, amount: 25 }, salaryRule] });
    assert.deepEqual(compatible.rules[1], { ...afterRule, amount: 25 });
    assert.throws(() => staff.saveGroup(group.id, { rules: [beforeRule, afterRule, { ...work, id: salaryRule.id }] }), { status: 400 });
    assert.throws(() => staff.saveGroup(group.id, { rules: [{ ...beforeRule, discountBasis: null }, afterRule, salaryRule] }), { status: 400 });

    // A deployed rule can predate the optional JSON field.
    db.prepare('UPDATE wash_staff_motivation_rules SET rules = ? WHERE group_id = ?')
      .run(JSON.stringify([legacyBeforeRule, afterRule, salaryRule]), group.id);
    const legacy = staff.saveGroup(group.id, { rules: [legacyBeforeRule, afterRule, { ...after, id: salaryRule.id }] });
    assert.deepEqual(legacy.rules.map(({ discountBasis }) => discountBasis), ['before', 'after', 'after']);
  } finally {
    db.close();
  }
});
