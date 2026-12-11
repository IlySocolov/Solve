import { randomUUID } from 'node:crypto';
import { confirmedAccrualAmount, confirmedMotivationBases, confirmedMotivationRules, confirmedShiftAccrualKopecks, workDayMotivationLabel } from '../shared/staff-motivation-confirmation.mjs';
import { optionalText, positiveAmount, RequestError, requireText } from './orders.mjs';
import { compensationField } from './service-settings.mjs';

const groupKinds = new Map([['departmentId', 'department'], ['brigadeId', 'brigade'], ['motivationId', 'motivation']]);
const payoutKinds = new Set(['piecework', 'salary', 'advance', 'other']);
const orderBases = new Set(['work', 'parts_revenue', 'parts_margin', 'order']);
const orderTriggers = new Set(['ready', 'delivered', 'paid']);
const defaultDiscountBasis = { service: 'after', wash: 'before' };
const moscowDate = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Europe/Moscow' });

function requireSeniorPayroll(policy, isSeniorTarget) {
  if (!policy || policy.canManageSeniorPayroll === true || isSeniorTarget(policy) === false) return;
  if (policy.denied) throw policy.denied();
  throw new RequestError(403, 'Начисления, выплаты и мотивацию руководителя меняет только владелец компании.',
    'STAFF_SENIOR_PAYROLL_FORBIDDEN');
}

function staffDay(value, title, now) {
  const date = typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) && new Date(value + 'T00:00:00Z');
  if (!date || !Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== value || value > moscowDate.format(new Date(now))) {
    throw new RequestError(400, `Проверьте поле «${title}». Нужна корректная дата не позже сегодняшней.`);
  }
  return value;
}

function motivationRules(input, previous, scope) {
  if (!Array.isArray(input) || !input.length || input.length > 50) {
    throw new RequestError(400, 'Добавьте от 1 до 50 правил начисления.');
  }
  if (input.filter((rule) => rule?.basis === 'work_day').length > 1) {
    throw new RequestError(400, 'Добавьте одну ставку за день с выполненной работой.');
  }
  const previousById = new Map(previous.map((rule) => [rule.id, rule]));
  const usedIds = new Set();
  return input.map((rule) => {
    const { id = randomUUID(), type, amount, basis, trigger } = rule ?? {};
    const savedRule = previousById.get(id);
    if ((rule?.id !== undefined && !savedRule) || usedIds.has(id)) {
      throw new RequestError(400, 'Проверьте правила начисления в этой мотивации.');
    }
    usedIds.add(id);
    if (type !== 'fixed' && type !== 'percent') throw new RequestError(400, 'Выберите сумму или процент начисления.');
    const compatible = (basis === 'month' && type === 'fixed' && trigger === 'month_end') ||
      (basis === 'work_day' && type === 'fixed' && trigger === 'ready') ||
      (Object.hasOwn(confirmedMotivationBases, basis) && type === 'fixed' && trigger === 'confirmed') ||
      (orderBases.has(basis) && orderTriggers.has(trigger));
    if (!compatible) throw new RequestError(400, 'Проверьте базу и момент начисления.');
    const label = type === 'percent' ? 'Процент' : 'Размер начисления';
    const rate = positiveAmount(amount, label);
    if (type === 'percent' && amount > 100) throw new RequestError(400, 'Процент начисления не может превышать 100.');
    const normalized = { id, type, amount: rate, basis, trigger };
    if (type === 'percent') {
      const previousBasis = savedRule?.type === 'percent' ? savedRule.discountBasis ?? defaultDiscountBasis[scope] : undefined;
      const { discountBasis = previousBasis ?? (scope === 'service' ? defaultDiscountBasis.service : undefined) } = rule;
      if (discountBasis !== 'before' && discountBasis !== 'after') {
        throw new RequestError(400, 'Выберите, начислять процент до или после вычета скидки.');
      }
      normalized.discountBasis = discountBasis;
    }
    return normalized;
  });
}

export function createServiceStaff(db, employeeExists, { enterprise = 'service' } = {}) {
  const scope = enterprise === 'wash' ? 'wash' : 'service';
  const groupTable = scope + '_staff_groups';
  const ruleTable = scope + '_staff_motivation_rules';
  const payoutTable = scope + '_employee_payouts';
  const accrualTable = scope + '_staff_accruals';
  const dailyAccrualTable = scope + '_staff_daily_accruals';
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${groupTable} (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('department', 'brigade', 'motivation')),
      name TEXT NOT NULL, name_key TEXT NOT NULL, compensation TEXT,
      UNIQUE (kind, name_key)
    );
    CREATE TABLE IF NOT EXISTS ${ruleTable} (
      group_id TEXT PRIMARY KEY REFERENCES ${groupTable}(id) ON DELETE CASCADE,
      rules TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ${payoutTable} (
      id TEXT PRIMARY KEY, employee_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('piecework', 'salary', 'advance', 'other')),
      paid_on TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), note TEXT NOT NULL,
      created_at TEXT NOT NULL, actor_id TEXT, actor_name TEXT, voided_at TEXT, voided_by TEXT
    );
    CREATE INDEX IF NOT EXISTS ${scope}_employee_payout_date ON ${payoutTable} (paid_on);
    CREATE TABLE IF NOT EXISTS ${accrualTable} (
      id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, scheme_id TEXT NOT NULL, rule_id TEXT NOT NULL,
      basis TEXT NOT NULL CHECK (basis IN ('hour', 'shift', 'bonus')), name TEXT NOT NULL, stamp TEXT NOT NULL,
      quantity_hundredths INTEGER NOT NULL CHECK (quantity_hundredths > 0),
      rate_cents INTEGER NOT NULL CHECK (rate_cents > 0), amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
      note TEXT NOT NULL, actor_id TEXT, actor_name TEXT
    );
    CREATE INDEX IF NOT EXISTS ${scope}_staff_accrual_stamp ON ${accrualTable} (stamp);
    CREATE TABLE IF NOT EXISTS ${dailyAccrualTable} (
      id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, day TEXT NOT NULL, scheme_id TEXT NOT NULL,
      rule_id TEXT NOT NULL, order_id TEXT NOT NULL, order_number INTEGER NOT NULL,
      name TEXT NOT NULL, stamp TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
      UNIQUE (employee_id, day)
    );
    CREATE INDEX IF NOT EXISTS ${scope}_staff_daily_accrual_stamp ON ${dailyAccrualTable} (stamp);
  `);

  const groupSelect = `SELECT g.id, g.kind, g.name, g.compensation, r.rules FROM ${groupTable} g
    LEFT JOIN ${ruleTable} r ON r.group_id = g.id`;
  const groups = db.prepare(`${groupSelect} ORDER BY g.kind, g.name_key`);
  const group = db.prepare(`${groupSelect} WHERE g.id = ?`);
  const duplicate = db.prepare(`SELECT id FROM ${groupTable} WHERE kind = ? AND name_key = ?`);
  const putGroup = db.prepare(`
    INSERT INTO ${groupTable} (id, kind, name, name_key, compensation) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, name_key = excluded.name_key, compensation = excluded.compensation
  `);
  const putRules = db.prepare(`
    INSERT INTO ${ruleTable} (group_id, rules) VALUES (?, ?)
    ON CONFLICT(group_id) DO UPDATE SET rules = excluded.rules
  `);
  const removeGroup = db.prepare(`DELETE FROM ${groupTable} WHERE id = ? RETURNING id, kind`);
  const payoutColumns = `id, employee_id AS employeeId, kind, paid_on AS paidOn, amount_cents / 100.0 AS amount,
    note, created_at AS createdAt, actor_id AS actorId, actor_name AS actorName, voided_at AS voidedAt, voided_by AS voidedBy`;
  const payouts = db.prepare(`SELECT ${payoutColumns} FROM ${payoutTable} ORDER BY paid_on DESC, rowid DESC`);
  const payout = db.prepare(`SELECT ${payoutColumns} FROM ${payoutTable} WHERE id = ?`);
  const addPayout = db.prepare(`
    INSERT INTO ${payoutTable} (id, employee_id, kind, paid_on, amount_cents, note, created_at, actor_id, actor_name)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const voidPayout = db.prepare(`UPDATE ${payoutTable} SET voided_at = ?, voided_by = ? WHERE id = ? AND voided_at IS NULL`);
  const accrualColumns = `id, employee_id AS employeeId, scheme_id AS schemeId, rule_id AS ruleId, basis, name, stamp,
    'confirmed' AS trigger, quantity_hundredths / 100.0 AS quantity, rate_cents / 100.0 AS rate,
    amount_cents / 100.0 AS amount, note, actor_id AS actorId, actor_name AS actorName`;
  const accruals = db.prepare(`SELECT ${accrualColumns} FROM ${accrualTable} ORDER BY stamp DESC, rowid DESC`);
  const accrual = db.prepare(`SELECT ${accrualColumns} FROM ${accrualTable} WHERE id = ?`);
  const addAccrual = db.prepare(`
    INSERT INTO ${accrualTable}
      (id, employee_id, scheme_id, rule_id, basis, name, stamp, quantity_hundredths, rate_cents, amount_cents, note, actor_id, actor_name)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const dailyAccruals = db.prepare(`
    SELECT id, employee_id AS employeeId, day, scheme_id AS schemeId, rule_id AS ruleId, order_id AS orderId,
      order_number AS orderNumber, name, stamp, amount_cents / 100.0 AS amount, 'work_day' AS basis, 'ready' AS trigger
    FROM ${dailyAccrualTable} ORDER BY stamp DESC, id
  `);
  const addDailyAccrual = db.prepare(`
    INSERT INTO ${dailyAccrualTable}
      (id, employee_id, day, scheme_id, rule_id, order_id, order_number, name, stamp, amount_cents)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (employee_id, day) DO NOTHING
  `);
  function readGroup(row) {
    if (!row) return row;
    const rules = row.rules == null ? [] : JSON.parse(row.rules);
    return {
      ...row,
      compensation: row.compensation == null ? null : JSON.parse(row.compensation),
      rules: rules.map((rule) => rule.type === 'percent'
        ? { ...rule, discountBasis: rule.discountBasis ?? defaultDiscountBasis[scope] } : rule),
    };
  }

  function employeeFields(input, existing, now) {
    const fields = {};
    for (const [field, kind] of groupKinds) {
      const id = optionalText(Object.hasOwn(input, field) ? input[field] : existing?.[field], 'группа сотрудника', 100) || null;
      if (id && group.get(id)?.kind !== kind) {
        throw new RequestError(400, 'Выберите подходящую группу сотрудника из справочника.');
      }
      fields[field] = id;
    }
    const dismissedAt = Object.hasOwn(input, 'dismissedAt') ? input.dismissedAt : existing?.dismissedAt;
    fields.dismissedAt = dismissedAt ? staffDay(dismissedAt, 'Дата увольнения', now) : null;
    return fields;
  }

  function decorateEmployee(item, byGroup) {
    const scheme = item.motivationId && (byGroup ? byGroup.get(item.motivationId) : readGroup(group.get(item.motivationId)));
    return {
      ...item, departmentId: item.departmentId ?? null, brigadeId: item.brigadeId ?? null,
      motivationId: item.motivationId ?? null, dismissedAt: item.dismissedAt ?? null,
      dismissed: Boolean(item.dismissedAt),
      manualCompensation: item.compensation ?? null,
      compensation: scheme?.compensation ?? item.compensation ?? null,
    };
  }

  function saveGroup(id, input, payrollPolicy, template) {
    const previous = id && readGroup(group.get(id));
    if (id && !previous) throw new RequestError(404, 'Раздел сотрудников не найден.');
    if (previous?.kind === 'motivation') {
      requireSeniorPayroll(payrollPolicy, (policy) => policy.hasSeniorMotivationMember?.(id));
    }
    const source = previous || template;
    const kind = source?.kind ?? input.kind;
    if (scope === 'wash' && kind !== 'motivation') throw new RequestError(400, 'Выберите мотивацию сотрудников автомойки.');
    if (![...groupKinds.values()].includes(kind) || (input.kind != null && input.kind !== kind)) {
      throw new RequestError(400, 'Выберите раздел сотрудников.');
    }
    const name = requireText(input.name ?? source?.name, 'название', 120);
    const key = name.normalize('NFKC').toLocaleLowerCase('ru-RU');
    const conflicting = duplicate.get(kind, key);
    if (conflicting && conflicting.id !== id) throw new RequestError(409, 'Запись с таким названием уже существует.');
    const compensation = kind === 'motivation' ? compensationField(input.compensation ?? source?.compensation ?? null) : null;
    const changesRules = Object.hasOwn(input, 'rules');
    if (changesRules && kind !== 'motivation') throw new RequestError(400, 'Правила начисления настраиваются в мотивации.');
    const rules = changesRules ? motivationRules(input.rules, source?.rules ?? [], scope) : source?.rules ?? [];
    if (kind === 'motivation' && !compensation && !rules.length) throw new RequestError(400, 'Укажите способ и размер начисления.');
    const savedId = id ?? randomUUID();
    putGroup.run(savedId, kind, name, key, compensation ? JSON.stringify(compensation) : null);
    if (changesRules || template?.rules.length) putRules.run(savedId, JSON.stringify(rules));
    return readGroup(group.get(savedId));
  }

  function savePayout(input, now, actor, payrollPolicy) {
    const employeeId = requireText(input.employeeId, 'сотрудник', 100);
    if (!employeeExists(employeeId)) throw new RequestError(404, scope === 'wash' ? 'Сотрудник автомойки не найден.' : 'Сотрудник автосервиса не найден.');
    requireSeniorPayroll(payrollPolicy, (policy) => policy.isSeniorEmployee?.(employeeId));
    if (!payoutKinds.has(input.kind)) throw new RequestError(400, 'Выберите вид выплаты.');
    const paidOn = staffDay(input.paidOn, 'Дата выплаты', now);
    const amount = positiveAmount(input.amount, 'Сумма выплаты');
    const note = optionalText(input.note, 'комментарий выплаты', 500);
    const requestId = optionalText(input.requestId, 'код выплаты', 100);
    if (requestId && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId)) {
      throw new RequestError(400, 'Обновите форму выплаты и повторите сохранение.');
    }
    const id = requestId || randomUUID();
    const previous = payout.get(id);
    if (previous) {
      if (previous.employeeId !== employeeId || previous.kind !== input.kind || previous.paidOn !== paidOn ||
          previous.amount !== amount || previous.note !== note) {
        throw new RequestError(409, 'Выплата по этой форме уже записана. Откройте новую форму для другой выплаты.');
      }
      return { saved: previous, changed: false };
    }
    addPayout.run(id, employeeId, input.kind, paidOn, Math.round(amount * 100), note, now, actor.id, actor.name);
    return { saved: payout.get(id), changed: true };
  }

  function recordOrderPayout({ employeeId, amountKopecks, paidOn, orderNumber }, now, actor) {
    const id = randomUUID();
    addPayout.run(id, employeeId, 'piecework', paidOn, amountKopecks,
      `Автоматически при закрытии заказа №${orderNumber}`, now, actor.id, actor.name);
    return id;
  }

  function saveAccrual(input, employee, now, actor, payrollPolicy, { stamp = now, durationMilliseconds } = {}) {
    const id = requireText(input.requestId, 'код начисления', 100);
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
      throw new RequestError(400, 'Обновите форму начисления и повторите сохранение.');
    }
    const employeeId = requireText(input.employeeId, 'сотрудник', 100);
    requireSeniorPayroll(payrollPolicy, (policy) => policy.isSeniorEmployee?.(employeeId));
    const ruleId = requireText(input.ruleId, 'правило начисления', 100);
    const note = optionalText(input.note, 'комментарий начисления', 500);
    const rate = positiveAmount(input.rate, 'Ставка');
    const quantity = input.quantity;
    const previous = accrual.get(id);
    if (previous) {
      if (previous.employeeId !== employeeId || previous.ruleId !== ruleId ||
          previous.rate !== rate || previous.quantity !== quantity || previous.note !== note) {
        throw new RequestError(409, 'По этой форме уже записано начисление. Откройте новую форму для другого начисления.');
      }
      return { saved: previous, changed: false };
    }
    if (employee?.id !== employeeId) throw new RequestError(404, 'Сотрудник филиала не найден.');
    const scheme = employee.motivationId && readGroup(group.get(employee.motivationId));
    const rule = scheme && confirmedMotivationRules(employee, [scheme]).find(({ id: savedId }) => savedId === ruleId);
    if (!rule || rule.amount !== rate) {
      throw new RequestError(409, 'Мотивация или ставка изменились. Обновите список и выберите действующее правило.');
    }
    const definition = confirmedMotivationBases[rule.basis];
    const units = Math.round(quantity * 100);
    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isSafeInteger(units) || Math.abs(quantity * 100 - units) > 1e-8 ||
        (definition.step === 1 && !Number.isInteger(quantity)) || (rule.basis === 'bonus' && quantity !== 1)) {
      throw new RequestError(400, 'Проверьте количество подтверждённых часов или смен.');
    }
    const rateKopecks = Math.round(rate * 100);
    const amount = positiveAmount(rule.basis === 'hour' && durationMilliseconds !== undefined
      ? confirmedShiftAccrualKopecks(rateKopecks, durationMilliseconds) / 100
      : confirmedAccrualAmount(rate, quantity), 'Начисление');
    addAccrual.run(id, employeeId, scheme.id, ruleId, rule.basis, `${definition.label} · ${scheme.name}`, stamp,
      units, rateKopecks, Math.round(amount * 100), note, actor.id, actor.name);
    return { saved: accrual.get(id), changed: true };
  }

  function recordDailyAccruals(order, { stamp, employeeIds }, employeeById, schemeById) {
    const day = moscowDate.format(new Date(stamp));
    for (const employeeId of employeeIds) {
      const scheme = schemeById.get(employeeById.get(employeeId)?.motivationId);
      const rule = scheme?.rules.find(({ basis, type, trigger }) => basis === 'work_day' && type === 'fixed' && trigger === 'ready');
      if (!rule) continue;
      addDailyAccrual.run(`work-day:${employeeId}:${day}`, employeeId, day, scheme.id, rule.id, order.id, order.number,
        `${workDayMotivationLabel} · ${scheme.name}`, stamp, Math.round(rule.amount * 100));
    }
  }

  return {
    groups: () => groups.all().map(readGroup), employeeFields, decorateEmployee, saveGroup,
    copyMotivation(templateId, input) {
      const template = readGroup(group.get(templateId));
      if (template?.kind !== 'motivation') throw new RequestError(404, 'Мотивация для копирования не найдена.');
      return saveGroup(null, input, undefined, template);
    },
    deleteGroup(id, payrollPolicy) {
      const current = group.get(id);
      if (!current) throw new RequestError(404, 'Раздел сотрудников не найден.');
      if (current.kind === 'motivation') {
        requireSeniorPayroll(payrollPolicy, (policy) => policy.hasSeniorMotivationMember?.(id));
      }
      return removeGroup.get(id);
    },
    accruals: () => [...accruals.all(), ...dailyAccruals.all()], findAccrual: (id) => accrual.get(id), saveAccrual, recordDailyAccruals,
    payouts: () => payouts.all(), findPayout: (id) => payout.get(id), savePayout, recordOrderPayout,
    voidPayout(id, now, actor, payrollPolicy) {
      const current = payout.get(id);
      if (!current) throw new RequestError(404, 'Выплата сотруднику не найдена.');
      requireSeniorPayroll(payrollPolicy, (policy) => policy.isSeniorEmployee?.(current.employeeId));
      const result = voidPayout.run(now, actor.name, id);
      return { saved: payout.get(id), changed: result.changes > 0 };
    },
  };
}
