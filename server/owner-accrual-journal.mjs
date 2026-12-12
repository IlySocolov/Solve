import { reportCardAccounts, reportEmployeeDetails, reportEmployeeFilter } from './owner-finance-employees.mjs';
import {
  employeeAccrualTables, financeMovement, orderAccrualColumns, orderFinanceAccruals, reportBranchScope, reportPagination,
  reportRange, withFinanceDatabase,
} from './owner-finance.mjs';

const staffFields = {
  monthly: 'month AS period',
  daily: 'order_id AS orderId, order_number AS orderNumber',
  confirmed: "'fixed' AS rateType, rate_cents / 100.0 AS rate, quantity_hundredths / 100.0 AS quantity, note",
};
const finite = (value) => typeof value === 'number' && Number.isFinite(value) ? value : null;

function employeeTarget(key, branchId, accounts) {
  const [scope, id, cardId] = key.split(':');
  if (scope === 'card') {
    return id === branchId && !accounts.get(cardId) ? { employeeId: cardId, account: null } : null;
  }
  for (const [employeeId, account] of accounts) {
    if (account?.id === id) return { employeeId, account };
  }
  return null;
}

function scopedAccruals(database, enterprise, tables, employeeId, collect) {
  if (tables.has('orders')) {
    const orders = database.prepare(`SELECT ${orderAccrualColumns} FROM orders WHERE enterprise = ?`);
    for (const order of orders.iterate(enterprise)) {
      for (const entry of orderFinanceAccruals(enterprise, order, { employeeId, includeJournalSource: true })) {
        collect(`order:${order.id}:${entry.sourceKind}:${entry.id ?? 'legacy'}:${entry.sourceIndex}`, entry, order.id, order.number);
      }
    }
  }
  for (const [source, suffix] of Object.entries(employeeAccrualTables)) {
    const table = `${enterprise}_${suffix}`;
    if (!tables.has(table)) continue;
    const ledger = database.prepare(`
      SELECT id, name, stamp, amount_cents AS amountKopecks, ${staffFields[source]}
      FROM ${table} WHERE employee_id = ?
    `);
    for (const entry of ledger.iterate(employeeId)) collect(`${source}:${entry.id}`, entry, entry.orderId);
  }
}

function savedKopecks(amount) {
  if (!Number.isFinite(amount)) return null;
  const kopecks = Math.round(amount * 100);
  return Number.isSafeInteger(kopecks) ? kopecks : null;
}

function savedWorkLines(lines) {
  if (!Array.isArray(lines)) return [];
  const result = [];
  for (const line of lines) {
    const name = typeof line === 'string' ? line : line?.name;
    if (typeof name !== 'string' || !name.trim()) continue;
    const id = line?.lineId;
    result.push({ ...(typeof id === 'string' && id.trim() && { id }), name, amountKopecks: savedKopecks(line?.netAmount) });
  }
  return result;
}

function accrualRow(branchId, eventId, event, movement, orderId, orderNumber) {
  const rateType = ['fixed', 'percent'].includes(event.rateType) ? event.rateType : null;
  const workLines = savedWorkLines(event.sourceLines);
  const { occurredAt, amountKopecks } = movement;
  return {
    id: `${branchId}:${eventId}`, branchId, occurredAt, amountKopecks,
    reason: typeof event.name === 'string' && event.name.trim() ? event.name : 'Начисление',
    orderId: typeof orderId === 'string' && orderId.trim() ? orderId : null,
    orderNumber: finite(event.orderNumber ?? orderNumber), baseKopecks: savedKopecks(event.baseAmount),
    rateType, rateValue: rateType ? finite(event.rate) : null, quantity: finite(event.quantity),
    note: typeof event.note === 'string' && event.note ? event.note : null,
    workNames: [...new Set(workLines.map(({ name }) => name))], workLines,
    period: typeof event.period === 'string' && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(event.period) ? event.period : null,
    adjustment: event.adjustment === true || amountKopecks < 0,
  };
}

export function readOwnerAccrualJournal(workspaces, tenantId, query, now = new Date(), members = [], scope) {
  const employeeKey = reportEmployeeFilter(query, { required: true });
  const range = reportRange(query, now);
  const { branchId, branches, selectedBranches } = reportBranchScope(workspaces, tenantId, query, scope?.branchIds);
  const { page, pageSize, offset, through } = reportPagination(query);
  const accounts = reportCardAccounts(selectedBranches, members);
  const positions = new Set();
  const rows = [];
  let employee = null;
  let amountKopecks = 0;
  for (const branch of selectedBranches) {
    const target = employeeTarget(employeeKey, branch.id, accounts.get(branch.id));
    if (!branch.path || !target) continue;
    const { employeeId, account } = target;
    if (scope && !scope.employeeIdsByBranch.get(branch.id)?.has(employeeId)) continue;
    const detail = withFinanceDatabase(branch, (database, enterprise) => {
      const tables = new Set(database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(({ name }) => name));
      const card = tables.has('catalog') && database.prepare(`
        SELECT json_extract(document, '$.name') AS name, json_extract(document, '$.position') AS position
        FROM catalog WHERE enterprise = ? AND type = 'employees' AND id = ?
      `).get(enterprise, employeeId);
      let found = Boolean(card);
      scopedAccruals(database, enterprise, tables, employeeId, (eventId, event, orderId, orderNumber) => {
        found = true;
        const movement = financeMovement(event.stamp, event.amount, event.amountKopecks);
        if (!movement || movement.day < range.from || movement.day > range.to) return;
        rows.push(accrualRow(branch.id, eventId, event, movement, orderId, orderNumber));
        amountKopecks += movement.amountKopecks;
      });
      const payouts = `${enterprise}_employee_payouts`;
      if (!found && tables.has(payouts)) {
        found = Boolean(database.prepare(`
          SELECT 1 FROM ${payouts} WHERE employee_id = ? AND voided_at IS NULL LIMIT 1
        `).get(employeeId));
      }
      return found ? reportEmployeeDetails(branch.id, employeeId, card, account) : null;
    });
    if (detail) {
      employee ??= detail;
      if (detail.position) positions.add(detail.position);
    }
  }
  if (employee && positions.size !== 1) employee.position = '';
  else if (employee) employee.position = positions.values().next().value;
  rows.sort((left, right) => right.occurredAt.localeCompare(left.occurredAt) || left.id.localeCompare(right.id));
  return {
    range, branchId, branches: branches.map(({ id, name, enterprise, status }) => ({ id, name, enterprise, status })), employee,
    rows: rows.slice(offset, through), totals: { count: rows.length, amountKopecks }, page, pageSize,
  };
}
