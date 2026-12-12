import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dateKey, payoutAccruals } from '../shared/payout-accruals.mjs';
import { RequestError, storedOrderStatus } from './orders.mjs';

const categories = ['paymentsKopecks', 'refundsKopecks', 'recognizedRefundsKopecks', 'expensesKopecks',
  'payrollAccrualsKopecks', 'payrollPayoutsKopecks'];
const newTotals = () => Object.fromEntries(categories.map((category) => [category, 0]));
const newManagementTotals = () => ({ managementAccrualsKopecks: 0, managementPayoutsKopecks: 0 });

function multiBranchManagerLinks(branches, members) {
  const knownBranches = new Set(branches.map(({ id }) => id));
  const links = new Map();
  for (const { id: userId, name, role, branchIds, employeeLinks } of members) {
    if (role !== 'manager') continue;
    const assigned = [...new Set(branchIds)].filter((id) => knownBranches.has(id));
    if (assigned.length < 2) continue;
    const manager = { userId, name, branchIds: assigned };
    for (const branchId of assigned) {
      const employeeId = employeeLinks?.[branchId];
      if (!employeeId) continue;
      if (!links.has(branchId)) links.set(branchId, new Map());
      const branchLinks = links.get(branchId);
      // A shared card has no unique account to attribute it to.
      branchLinks.set(employeeId, branchLinks.has(employeeId) ? null : manager);
    }
  }
  return links;
}

function withResults(totals) {
  const { paymentsKopecks, recognizedRefundsKopecks, expensesKopecks, payrollAccrualsKopecks, payrollPayoutsKopecks } = totals;
  const netPaymentsKopecks = paymentsKopecks - recognizedRefundsKopecks;
  const balance = netPaymentsKopecks - expensesKopecks;
  return { ...totals, netPaymentsKopecks, operatingResultKopecks: balance - payrollAccrualsKopecks,
    cashResultKopecks: balance - payrollPayoutsKopecks };
}

function dayParameter(query, name, fallback) {
  const values = query.getAll(name);
  if (!values.length) return fallback;
  const [day] = values;
  const date = new Date(`${day}T00:00:00Z`);
  if (values.length !== 1 || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith('0000-') ||
      !Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== day) {
    throw new RequestError(400, 'Укажите дату в формате ГГГГ-ММ-ДД.');
  }
  return day;
}

export function reportRange(query, now) {
  const to = dayParameter(query, 'to', dateKey.format(now));
  const from = dayParameter(query, 'from', to.slice(0, 7) + '-01');
  if (from > to) throw new RequestError(400, 'Дата начала должна быть не позже даты окончания.');
  return { from, to };
}

export function reportPagination(query) {
  const [pageText = '1', extraPage] = query.getAll('page');
  const page = Number(pageText);
  if (extraPage !== undefined || !/^[1-9]\d*$/.test(pageText) || !Number.isSafeInteger(page)) {
    throw new RequestError(400, 'Проверьте номер страницы.');
  }
  const pageSize = 50;
  const offset = Math.min(Number.MAX_SAFE_INTEGER, (page - 1) * pageSize);
  const through = Math.min(Number.MAX_SAFE_INTEGER, offset + pageSize);
  return { page, pageSize, offset, through };
}

export function reportBranchScope(workspaces, tenantId, query, allowedBranchIds) {
  const selected = query.getAll('branch');
  if (selected.length > 1 || selected.includes('')) throw new RequestError(400, 'Выберите один филиал.');
  const branchId = selected[0] ?? null;
  const branches = workspaces.branches(tenantId).flatMap(({ id, name, enterprise, status }) => {
    if (allowedBranchIds && !allowedBranchIds.has(id)) return [];
    const path = workspaces.pathFor({ id, tenantId });
    const exists = statSync(path, { throwIfNoEntry: false })?.isFile() === true;
    return status === 'active' || exists ? [{ id, name, enterprise, status, path: exists ? path : null }] : [];
  });
  const selectedBranches = branchId ? branches.filter(({ id }) => id === branchId) : branches;
  if (branchId && !selectedBranches.length) throw new RequestError(404, 'Филиал не найден.');
  return { branchId, branches, selectedBranches };
}

export function withFinanceDatabase(branch, operation) {
  const database = new DatabaseSync(branch.path, { readOnly: true });
  try {
    database.exec('BEGIN');
    const result = operation(database, branch.enterprise === 'wash' ? 'wash' : 'service');
    database.exec('COMMIT');
    return result;
  } finally { database.close(); }
}

export function readOwnerWashPayoutRevision(workspaces, tenantId, allowedBranchIds) {
  const hash = createHash('sha256').update(tenantId);
  for (const { id, status, enterprise } of workspaces.branches(tenantId)) {
    if (status !== 'active' || enterprise !== 'wash' || (allowedBranchIds && !allowedBranchIds.has(id))) continue;
    const path = workspaces.pathFor({ id, tenantId });
    if (statSync(path, { throwIfNoEntry: false })?.isFile() !== true) continue;
    const rowId = withFinanceDatabase({ path, enterprise }, (database) => {
      const exists = database.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'wash_employee_payouts'").get();
      return exists ? database.prepare('SELECT COALESCE(MAX(rowid), 0) AS id FROM wash_employee_payouts').get().id : 0;
    });
    if (rowId) hash.update(`\0${id}:${rowId}`);
  }
  return { revision: hash.digest('base64url') };
}

export function financeAmountKopecks(value, storedKopecks) {
  if (Number.isSafeInteger(storedKopecks)) return storedKopecks;
  const cents = Math.round(Number(value) * 100);
  return Number.isSafeInteger(cents) ? cents : 0;
}

const recordDate = (value) => new Date(typeof value === 'number' ? value : Date.parse(value));

function calendarDay(value) {
  const date = recordDate(value);
  return Number.isFinite(date.valueOf()) ? dateKey.format(date) : '';
}

export function financeTimestamp(value) {
  const date = recordDate(value);
  return Number.isFinite(date.valueOf()) ? date.toISOString() : null;
}

export function financeMovement(createdAt, amount, storedKopecks) {
  const date = recordDate(createdAt);
  const kopecks = financeAmountKopecks(amount, storedKopecks);
  if (!Number.isFinite(date.valueOf()) || !kopecks) return null;
  return { occurredAt: date.toISOString(), day: dateKey.format(date), amountKopecks: kopecks };
}

export function* financeOrderEntries(serialized, { excludeVoided = false, includeUndated = false } = {}) {
  if (typeof serialized !== 'string' || !serialized.startsWith('[')) return;
  const entries = JSON.parse(serialized);
  for (const [index, entry] of entries.entries()) {
    if (!entry || typeof entry !== 'object' || (excludeVoided && entry.voidedAt)) continue;
    const movement = financeMovement(entry.createdAt, entry.amount);
    if (movement) yield { entry, index, ...movement };
    else if (includeUndated) {
      const amountKopecks = financeAmountKopecks(entry.amount);
      if (amountKopecks) yield { entry, index, occurredAt: null, amountKopecks };
    }
  }
}

const isClosedFinanceOrder = (order) => storedOrderStatus(order) === 'delivered';

export function* financeIncomeEntries(order, serialized) {
  if (isClosedFinanceOrder(order)) {
    yield* financeOrderEntries(serialized, { excludeVoided: true });
  }
}

export const orderAccrualColumns = `id, number, json_extract(document, '$.status') AS status,
  json_extract(document, '$.employeeId') AS employeeId,
  json_extract(document, '$.completedAt') AS completedAt, json_extract(document, '$.deliveredAt') AS deliveredAt,
  json_extract(document, '$.items') AS items, json_extract(document, '$.motivationAccruals') AS motivationAccruals`;

export const employeeAccrualTables = {
  monthly: 'motivation_month_accruals', confirmed: 'staff_accruals', daily: 'staff_daily_accruals',
};

export function orderFinanceAccruals(enterprise, row, options) {
  const { id, number, employeeId, completedAt, deliveredAt, status } = row;
  const order = { id, number, employeeId, completedAt, deliveredAt,
    status: enterprise === 'service' ? storedOrderStatus(row) : status,
    items: JSON.parse(row.items ?? '[]'), motivationAccruals: JSON.parse(row.motivationAccruals ?? '[]') };
  return payoutAccruals([order], options);
}

function readBranchLedger(database, enterprise, range, collect, employeeCards) {
  const tables = new Set(database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(({ name }) => name));
  if (tables.has('catalog')) {
    const employees = database.prepare(`
      SELECT id, json_extract(document, '$.name') AS name, json_extract(document, '$.position') AS position
      FROM catalog WHERE enterprise = ? AND type = 'employees'
    `);
    for (const { id, name, position } of employees.iterate(enterprise)) employeeCards.set(id, { name, position });
  }
  if (tables.has('orders')) {
    const orders = database.prepare(`
      SELECT ${orderAccrualColumns},
        json_extract(document, '$.payments') AS payments, json_extract(document, '$.refunds') AS refunds
      FROM orders WHERE enterprise = ?
    `);
    for (const row of orders.iterate(enterprise)) {
      for (const payment of financeIncomeEntries(row, row.payments)) {
        collect('paymentsKopecks', payment.day, payment.amountKopecks);
      }
      const closed = isClosedFinanceOrder(row);
      for (const refund of financeOrderEntries(row.refunds)) {
        collect('refundsKopecks', refund.day, refund.amountKopecks);
        if (closed) collect('recognizedRefundsKopecks', refund.day, refund.amountKopecks);
      }
      for (const accrual of orderFinanceAccruals(enterprise, row, range)) {
        collect('payrollAccrualsKopecks', calendarDay(accrual.stamp), financeAmountKopecks(accrual.amount), accrual.employeeId);
      }
    }
  }
  if (tables.has('expenses')) {
    const expenses = database.prepare(`
      SELECT json_extract(document, '$.createdAt') AS createdAt, json_extract(document, '$.amount') AS amount,
        json_extract(document, '$.amountKopecks') AS amountKopecks
      FROM expenses WHERE enterprise = ?
    `);
    for (const expense of expenses.iterate(enterprise)) {
      const movement = financeMovement(expense.createdAt, expense.amount, expense.amountKopecks);
      if (movement) collect('expensesKopecks', movement.day, movement.amountKopecks);
    }
  }
  for (const suffix of Object.values(employeeAccrualTables)) {
    const table = `${enterprise}_${suffix}`;
    if (!tables.has(table)) continue;
    const accruals = database.prepare(`SELECT employee_id AS employeeId, stamp, amount_cents AS amount FROM ${table}`);
    for (const accrual of accruals.iterate()) {
      collect('payrollAccrualsKopecks', calendarDay(accrual.stamp), accrual.amount, accrual.employeeId);
    }
  }
  const payouts = `${enterprise}_employee_payouts`;
  if (tables.has(payouts)) {
    const paid = database.prepare(`
      SELECT employee_id AS employeeId, paid_on AS date, amount_cents AS amount
      FROM ${payouts} WHERE paid_on BETWEEN ? AND ? AND voided_at IS NULL
    `);
    for (const payout of paid.iterate(range.from, range.to)) {
      collect('payrollPayoutsKopecks', payout.date, payout.amount, payout.employeeId);
    }
  }
}

export function readOwnerFinance(workspaces, tenantId, query, now = new Date(), members = [], allowedBranchIds, employeeIdsByBranch) {
  const range = reportRange(query, now);
  const { branchId, branches, selectedBranches } = reportBranchScope(workspaces, tenantId, query, allowedBranchIds);

  const totals = newTotals();
  const managementTotals = newManagementTotals();
  const managerLinks = multiBranchManagerLinks(branches, members);
  const managers = new Map();
  const dailyTotals = new Map();
  const employees = [];
  const byBranch = selectedBranches.map((branch) => {
    const branchTotals = newTotals();
    const branchManagement = newManagementTotals();
    const employeeTotals = new Map();
    const employeeCards = new Map();
    const collect = (category, date, amount, employeeId) => {
      if (!date || date < range.from || date > range.to || !Number.isSafeInteger(amount) || !amount) return;
      totals[category] += amount;
      branchTotals[category] += amount;
      if (!dailyTotals.has(date)) dailyTotals.set(date, newTotals());
      dailyTotals.get(date)[category] += amount;
      if (employeeId && (!allowedBranchIds || employeeIdsByBranch?.get(branch.id)?.has(employeeId))) {
        if (!employeeTotals.has(employeeId)) employeeTotals.set(employeeId, { payrollAccrualsKopecks: 0, payrollPayoutsKopecks: 0 });
        employeeTotals.get(employeeId)[category] += amount;
      }
    };

    if (branch.path) withFinanceDatabase(branch, (database, enterprise) =>
      readBranchLedger(database, enterprise, range, collect, employeeCards));
    for (const [employeeId, amounts] of employeeTotals) {
      const card = employeeCards.get(employeeId);
      employees.push({ branchId: branch.id, employeeId, name: card?.name || 'Сотрудник без карточки',
        position: card?.position || '', ...amounts });
      const manager = managerLinks.get(branch.id)?.get(employeeId);
      if (!manager) continue;
      if (!managers.has(manager.userId)) managers.set(manager.userId, {
        ...manager, payrollAccrualsKopecks: 0, payrollPayoutsKopecks: 0,
      });
      const summary = managers.get(manager.userId);
      summary.payrollAccrualsKopecks += amounts.payrollAccrualsKopecks;
      summary.payrollPayoutsKopecks += amounts.payrollPayoutsKopecks;
      branchManagement.managementAccrualsKopecks += amounts.payrollAccrualsKopecks;
      branchManagement.managementPayoutsKopecks += amounts.payrollPayoutsKopecks;
    }
    managementTotals.managementAccrualsKopecks += branchManagement.managementAccrualsKopecks;
    managementTotals.managementPayoutsKopecks += branchManagement.managementPayoutsKopecks;
    return { branchId: branch.id, ...withResults(branchTotals), ...branchManagement };
  });

  return {
    currency: 'RUB', timeZone: dateKey.resolvedOptions().timeZone, range, branchId,
    branches: branches.map(({ id, name, enterprise, status }) => ({ id, name, enterprise, status })),
    totals: { ...withResults(totals), ...managementTotals }, byBranch,
    byDay: Array.from(dailyTotals, ([date, day]) => ({ date, ...withResults(day) }))
      .sort((left, right) => left.date.localeCompare(right.date)),
    employees: employees.sort((left, right) => left.name.localeCompare(right.name, 'ru') || left.branchId.localeCompare(right.branchId)),
    multiBranchManagers: [...managers.values()].sort((left, right) => left.name.localeCompare(right.name, 'ru')),
  };
}
