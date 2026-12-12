import { reportBranchScope, reportPagination, reportRange, withFinanceDatabase } from './owner-finance.mjs';
import { reportCardAccounts, reportEmployeeDetails, reportEmployeeFilter } from './owner-finance-employees.mjs';

const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;

function addEmployee(options, byEmployee, branchId, employeeId, card, account) {
  const { id, name, position } = reportEmployeeDetails(branchId, employeeId, card, account);
  const employee = { employeeKey: id, employeeName: name, position };
  byEmployee.set(employeeId, employee);
  if (!options) return employee;
  let option = options.get(id);
  if (!option) {
    option = { id, name, positions: new Set(), branchIds: [] };
    options.set(id, option);
  }
  option.branchIds.push(branchId);
  if (position) option.positions.add(position);
  return employee;
}

export function branchJournal(database, enterprise, branchId, accounts, options, range, employee, through, employeeIds) {
  if (employeeIds && !employeeIds.size) return null;
  const tables = new Set(database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(({ name }) => name));
  const table = `${enterprise}_employee_payouts`;
  const hasPayouts = tables.has(table);
  const byEmployee = new Map();
  if ((options || employee || through) && tables.has('catalog')) {
    const cards = database.prepare(`
      SELECT id, json_extract(document, '$.name') AS name, json_extract(document, '$.position') AS position
      FROM catalog WHERE enterprise = ? AND type = 'employees'
    `);
    for (const card of cards.iterate(enterprise)) {
      if (!employeeIds || employeeIds.has(card.id)) addEmployee(options, byEmployee, branchId, card.id, card, accounts.get(card.id));
    }
  }
  if (!hasPayouts) return null;
  if (options || employee) {
    for (const { employeeId } of database.prepare(`
      SELECT DISTINCT employee_id AS employeeId FROM ${table} WHERE voided_at IS NULL
    `).iterate()) {
      if ((!employeeIds || employeeIds.has(employeeId)) && !byEmployee.has(employeeId)) {
        addEmployee(options, byEmployee, branchId, employeeId, null, accounts.get(employeeId));
      }
    }
  }

  const selected = employee && Array.from(byEmployee).find(([, card]) => card.employeeKey === employee);
  if (employee && !selected) return null;
  const filters = `paid_on BETWEEN ? AND ? AND voided_at IS NULL${selected ? ' AND employee_id = ?' : ''}
    ${employeeIds ? 'AND employee_id IN (SELECT value FROM json_each(?))' : ''}`;
  const args = [range.from, range.to, ...(selected ? [selected[0]] : []), ...(employeeIds ? [JSON.stringify([...employeeIds])] : [])];
  const { count, amountKopecks } = database.prepare(`
    SELECT COUNT(*) AS count, COALESCE(SUM(amount_cents), 0) AS amountKopecks
    FROM ${table} WHERE ${filters}
  `).get(...args);
  const rows = count && through ? database.prepare(`
    SELECT id, employee_id AS employeeId, paid_on AS paidOn, created_at AS createdAt, kind,
      amount_cents AS amountKopecks, note, COALESCE(actor_name, '') AS recordedBy
    FROM ${table} WHERE ${filters}
    ORDER BY paid_on DESC, created_at DESC, id LIMIT ?
  `).all(...args, through).map(({ employeeId, ...payout }) =>
    ({ ...payout, branchId, ...(byEmployee.get(employeeId) ?? addEmployee(options, byEmployee, branchId, employeeId, null, accounts.get(employeeId))) })) : [];
  return { count, amountKopecks, rows };
}

export function newestPayoutFirst(left, right) {
  return compareText(right.paidOn, left.paidOn) || compareText(right.createdAt, left.createdAt) ||
    compareText(left.branchId, right.branchId) || compareText(left.id, right.id);
}

export function readOwnerPayoutJournal(workspaces, tenantId, query, now = new Date(), members = [], scope) {
  const range = reportRange(query, now);
  const { branchId, branches, selectedBranches } = reportBranchScope(workspaces, tenantId, query, scope?.branchIds);
  const employee = reportEmployeeFilter(query);
  const { page, pageSize, offset, through } = reportPagination(query);
  const accounts = reportCardAccounts(selectedBranches, members);
  const options = new Map();
  const totals = { count: 0, amountKopecks: 0 };
  const rows = [];
  for (const branch of selectedBranches) {
    if (!branch.path) continue;
    const employeeIds = scope && scope.employeeIdsByBranch.get(branch.id);
    if (scope && !employeeIds?.size) continue;
    const result = withFinanceDatabase(branch, (database, enterprise) =>
      branchJournal(database, enterprise, branch.id, accounts.get(branch.id), options, range, employee, through, employeeIds));
    if (!result) continue;
    totals.count += result.count;
    totals.amountKopecks += result.amountKopecks;
    for (const row of result.rows) rows.push(row);
  }

  const employees = Array.from(options.values(), ({ id, name, positions, branchIds }) => ({
    id, name, position: positions.size === 1 ? positions.values().next().value : '', branchIds,
  })).sort((left, right) => left.name.localeCompare(right.name, 'ru') || compareText(left.id, right.id));
  return {
    range, branchId, branches: branches.map(({ id, name, enterprise, status }) => ({ id, name, enterprise, status })), employees,
    rows: rows.sort(newestPayoutFirst).slice(offset, through).map(({ createdAt: _createdAt, ...record }) => record),
    totals, page, pageSize,
  };
}
