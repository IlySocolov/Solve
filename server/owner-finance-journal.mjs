import { financeIncomeEntries, financeMovement, financeOrderEntries, financeTimestamp, reportBranchScope, reportPagination, reportRange, withFinanceDatabase } from './owner-finance.mjs';
import { createExpensePurchaseReader } from './owner-finance-details.mjs';
import { reportCardAccounts } from './owner-finance-employees.mjs';
import { branchJournal, newestPayoutFirst } from './owner-payout-journal.mjs';
import { RequestError } from './orders.mjs';

const text = (value) => typeof value === 'string' ? value : '';
const hasTable = (database, table) =>
  Boolean(database.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(table));

function* orderRows(database, enterprise, branchId, field) {
  if (!hasTable(database, 'orders')) return;
  const payments = field === 'payments';
  const orders = database.prepare(`
    SELECT id, number, json_extract(document, '$.clientName') AS clientName,
      json_extract(document, '$.status') AS status, json_extract(document, '$.deliveredAt') AS deliveredAt,
      json_extract(document, '$.${field}') AS entries
    FROM orders WHERE enterprise = ? AND json_type(document, '$.${field}') = 'array'
  `);
  for (const order of orders.iterate(enterprise)) {
    const entries = payments ? financeIncomeEntries(order, order.entries) : financeOrderEntries(order.entries);
    for (const { entry, index, ...movement } of entries) {
      yield { ...movement, id: `${branchId}:${order.id}:${text(entry.id) || 'legacy'}:${index}`, branchId,
        orderId: order.id, orderNumber: order.number, clientName: text(order.clientName), method: text(entry.method),
        ...(!payments && { reason: text(entry.reason) }) };
    }
  }
}

function* expenseRows(database, enterprise, branchId) {
  if (!hasTable(database, 'expenses')) return;
  const expenses = database.prepare(`
    SELECT id, json_extract(document, '$.name') AS name,
      json_extract(document, '$.createdAt') AS createdAt, json_extract(document, '$.amount') AS amount,
      json_extract(document, '$.amountKopecks') AS amountKopecks,
      json_extract(document, '$.source') AS source, json_extract(document, '$.stockMovementId') AS stockMovementId
    FROM expenses WHERE enterprise = ?
  `);
  for (const expense of expenses.iterate(enterprise)) {
    const movement = financeMovement(expense.createdAt, expense.amount, expense.amountKopecks);
    if (!movement) continue;
    const stockMovementId = text(expense.stockMovementId).trim() ? expense.stockMovementId : '';
    const supplierReturn = expense.source === 'inventory_supplier_return';
    const category = expense.source === 'inventory_receipt' || supplierReturn || stockMovementId ? 'purchases' : 'other';
    yield { ...movement, id: `${branchId}:${expense.id}`, branchId, expenseId: expense.id,
      name: text(expense.name), category, stockMovementId,
      ...(supplierReturn && { source: expense.source }) };
  }
}

function expensePageWithPurchases(rows, branches) {
  const purchases = new Map();
  for (const branch of branches) {
    const linked = rows.filter(({ branchId, stockMovementId }) => branchId === branch.id && stockMovementId);
    if (!linked.length) continue;
    withFinanceDatabase(branch, (database) => {
      const readPurchase = createExpensePurchaseReader(database);
      for (const { id, stockMovementId, name } of linked) purchases.set(id, readPurchase(stockMovementId, name));
    });
  }
  return rows.map(({ stockMovementId: unused, createdAt: unusedCreatedAt, ...row }) => ({ ...row, purchase: purchases.get(row.id) ?? null }));
}

function newestExpenseFirst(left, right) {
  const byTime = right.occurredAt.localeCompare(left.occurredAt);
  if (byTime) return byTime;
  const leftPayroll = left.category === 'payroll';
  const rightPayroll = right.category === 'payroll';
  if (leftPayroll && rightPayroll) return newestPayoutFirst(left, right);
  return Number(leftPayroll) - Number(rightPayroll) || left.id.localeCompare(right.id);
}

function readJournal(workspaces, tenantId, query, now, readBranchRows, expenseCategory, members = [], scope) {
  const range = reportRange(query, now);
  const { branchId, branches, selectedBranches } = reportBranchScope(workspaces, tenantId, query, scope?.branchIds);
  const { page, pageSize, offset, through } = reportPagination(query);
  const rows = [];
  const categoryTotals = expenseCategory === undefined ? null
    : { purchases: { count: 0, amountKopecks: 0 }, other: { count: 0, amountKopecks: 0 }, payroll: { count: 0, amountKopecks: 0 } };
  const accounts = categoryTotals && reportCardAccounts(selectedBranches, members);
  let count = 0;
  let amountKopecks = 0;
  for (const branch of selectedBranches) {
    if (!branch.path) continue;
    withFinanceDatabase(branch, (database, enterprise) => {
      for (const { day, ...row } of readBranchRows(database, enterprise, branch.id)) {
        if (day < range.from || day > range.to) continue;
        if (categoryTotals) {
          const totals = categoryTotals[row.category];
          totals.count += 1;
          totals.amountKopecks += row.amountKopecks;
          if (expenseCategory && row.category !== expenseCategory) continue;
        }
        rows.push(row);
        count += 1;
        amountKopecks += row.amountKopecks;
      }
      if (categoryTotals) {
        const employeeIds = scope?.employeeIdsByBranch.get(branch.id) ?? (scope ? new Set() : undefined);
        const payouts = branchJournal(database, enterprise, branch.id, accounts.get(branch.id), null, range, null, expenseCategory ? 0 : through, employeeIds);
        if (payouts) {
          categoryTotals.payroll.count += payouts.count;
          categoryTotals.payroll.amountKopecks += payouts.amountKopecks;
          if (!expenseCategory) {
            count += payouts.count;
            amountKopecks += payouts.amountKopecks;
            for (const { id, ...payout } of payouts.rows) {
              rows.push({ ...payout, id: `payroll:${branch.id}:${id}`, payoutId: id, category: 'payroll',
                occurredAt: financeTimestamp(`${payout.paidOn}T00:00:00+03:00`) ?? financeTimestamp(payout.paidOn) ?? '' });
            }
          }
        }
      }
    });
  }
  rows.sort(newestExpenseFirst);
  const pageRows = rows.slice(offset, through);
  return {
    range, branchId, branches: branches.map(({ id, name, enterprise, status }) => ({ id, name, enterprise, status })),
    rows: categoryTotals ? expensePageWithPurchases(pageRows, selectedBranches) : pageRows,
    totals: { count, amountKopecks }, page, pageSize,
    ...(categoryTotals && { categoryTotals }),
  };
}

export function readOwnerIncomeJournal(workspaces, tenantId, query, now = new Date(), scope) {
  return readJournal(workspaces, tenantId, query, now, (database, enterprise, branchId) =>
    orderRows(database, enterprise, branchId, 'payments'), undefined, [], scope);
}

export function readOwnerRefundJournal(workspaces, tenantId, query, now = new Date(), scope) {
  return readJournal(workspaces, tenantId, query, now, (database, enterprise, branchId) =>
    orderRows(database, enterprise, branchId, 'refunds'), undefined, [], scope);
}

export function readOwnerExpenseJournal(workspaces, tenantId, query, now = new Date(), members = [], scope) {
  const [category = '', extra] = query.getAll('category');
  if (extra !== undefined || !['', 'purchases', 'other'].includes(category)) {
    throw new RequestError(400, 'Выберите категорию расходов.');
  }
  return readJournal(workspaces, tenantId, query, now, expenseRows, category, members, scope);
}
