import { financeAmountKopecks, financeTimestamp, reportBranchScope, withFinanceDatabase } from './owner-finance.mjs';
import { RequestError } from './orders.mjs';

const text = (value) => typeof value === 'string' ? value : '';
const tablesIn = (database) => new Set(database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(({ name }) => name));

function recordId(query, parameter) {
  const [id, extra] = query.getAll(parameter);
  if (!id?.trim() || id.length > 160 || /\p{Cc}/u.test(id) || extra !== undefined) {
    throw new RequestError(400, 'Выберите одну запись.');
  }
  return id;
}

function readDetail(workspaces, tenantId, query, parameter, reader, scope) {
  const id = recordId(query, parameter);
  const { branchId, selectedBranches: [selected] } = reportBranchScope(workspaces, tenantId, query, scope?.branchIds);
  if (!branchId) throw new RequestError(400, 'Выберите филиал.');
  const record = selected?.path && withFinanceDatabase(selected, (database, enterprise) => reader(database, enterprise, id));
  if (!record) throw new RequestError(404, 'Запись в филиале не найдена.');
  const { name, enterprise, status } = selected;
  return { branch: { id: branchId, name, enterprise, status }, [parameter]: record };
}

function storedNumber(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function presentOrderLines(serialized, orderId) {
  if (typeof serialized !== 'string' || !serialized.startsWith('[')) return [];
  return JSON.parse(serialized).flatMap((line, index) => {
    if (!line || typeof line !== 'object') return [];
    const price = storedNumber(line.price ?? line.unitPrice);
    return [{
      id: text(line.id) || `${orderId}:line:${index}`, name: text(line.name), kind: text(line.kind) || 'service',
      quantity: storedNumber(line.quantity) ?? 1, unit: text(line.stockUnit) || text(line.unit),
      unitPriceKopecks: price === null ? null : financeAmountKopecks(price),
    }];
  });
}

function readOrder(database, enterprise, id) {
  if (!tablesIn(database).has('orders')) return null;
  const row = database.prepare(`
    SELECT id, number, json_extract(document, '$.items') AS items
    FROM orders WHERE enterprise = ? AND id = ?
  `).get(enterprise, id);
  return row ? { id: row.id, number: row.number, lines: presentOrderLines(row.items, id) } : null;
}

function purchaseUnitPrice(purchasePrice, costCents, units) {
  const saved = storedNumber(purchasePrice);
  const savedCents = saved === null ? null : Math.round(saved * 100);
  if (Number.isSafeInteger(savedCents) && savedCents >= 0) return savedCents;
  if (!Number.isSafeInteger(units) || units < 1 || !Number.isSafeInteger(costCents) || costCents < 0) return null;

  const exactCost = BigInt(costCents);
  const quantity = BigInt(units);
  const roundedUnitPrice = (2n * exactCost * 100n + quantity) / (2n * quantity);
  const receiptCost = (price) => (2n * price * quantity + 100n) / 200n;
  // Fractional receipts can round different prices to the same movement total.
  if (receiptCost(roundedUnitPrice) !== exactCost || receiptCost(roundedUnitPrice + 1n) === exactCost ||
      (roundedUnitPrice > 0n && receiptCost(roundedUnitPrice - 1n) === exactCost)) return null;
  const price = Number(roundedUnitPrice);
  return Number.isSafeInteger(price) ? price : null;
}

export function createExpensePurchaseReader(database, tables = tablesIn(database)) {
  if (!tables.has('stock_movements')) return () => null;
  const movementColumns = new Set(database.prepare('PRAGMA table_info(stock_movements)').all().map(({ name }) => name));
  const products = tables.has('stock_products');
  const warehouses = tables.has('stock_warehouses');
  const productUnit = products && database.prepare('PRAGMA table_info(stock_products)').all().some(({ name }) => name === 'unit');
  const receipt = database.prepare(`
    SELECT m.units, m.cost_cents AS costCents, m.supplier, m.note,
      ${movementColumns.has('purchase_price_cents') ? 'm.purchase_price_cents' : 'NULL'} AS purchasePriceKopecks,
      ${movementColumns.has('operation_key')
        ? "CASE WHEN json_valid(m.operation_key) THEN json_extract(m.operation_key, '$.purchasePrice') END" : 'NULL'} AS purchasePrice,
      ${products ? 'product.name' : 'NULL'} AS productName, ${productUnit ? 'product.unit' : 'NULL'} AS unit,
      ${warehouses ? 'warehouse.name' : 'NULL'} AS warehouseName
    FROM stock_movements m
      ${products ? 'LEFT JOIN stock_products product ON product.id = m.product_id' : ''}
      ${warehouses ? 'LEFT JOIN stock_warehouses warehouse ON warehouse.id = m.warehouse_id' : ''}
    WHERE m.id = ? AND m.type = 'receipt'
  `);
  return (stockMovementId, expenseName) => {
    if (!text(stockMovementId).trim()) return null;
    const row = receipt.get(stockMovementId);
    if (!row) return null;
    const prefix = 'Закупка · ';
    const name = expenseName.startsWith(prefix) ? expenseName.slice(prefix.length).trim() : '';
    return {
      productName: name || text(row.productName), warehouseName: text(row.warehouseName),
      quantity: storedNumber(row.units) === null ? null : Number(row.units) / 100, unit: text(row.unit),
      unitPriceKopecks: row.purchasePriceKopecks ?? purchaseUnitPrice(row.purchasePrice, row.costCents, row.units),
      supplier: text(row.supplier), note: text(row.note),
    };
  };
}

function readExpense(database, enterprise, id) {
  const tables = tablesIn(database);
  if (!tables.has('expenses')) return null;
  const row = database.prepare(`
    SELECT id, json_extract(document, '$.name') AS name, json_extract(document, '$.createdAt') AS createdAt,
      json_extract(document, '$.amount') AS amount, json_extract(document, '$.amountKopecks') AS amountKopecks,
      json_extract(document, '$.source') AS source, json_extract(document, '$.stockMovementId') AS stockMovementId,
      json_extract(document, '$.receiptId') AS receiptId
    FROM expenses WHERE enterprise = ? AND id = ?
  `).get(enterprise, id);
  if (!row) return null;
  const name = text(row.name);
  const supplierReturn = row.source === 'inventory_supplier_return';
  const originalMovementId = supplierReturn ? row.receiptId : row.stockMovementId;
  const originalPurchase = text(originalMovementId).trim()
    ? createExpensePurchaseReader(database, tables)(originalMovementId, supplierReturn ? '' : name) : null;
  const purchase = supplierReturn ? null : originalPurchase;
  return {
    id: row.id, name, occurredAt: financeTimestamp(row.createdAt), amountKopecks: financeAmountKopecks(row.amount, row.amountKopecks),
    source: text(row.source) || (purchase ? 'inventory_receipt' : 'manual'), purchase,
    ...(supplierReturn && { originalPurchase }),
  };
}

export function readOwnerOrderDetail(workspaces, tenantId, query, scope) {
  return readDetail(workspaces, tenantId, query, 'order', readOrder, scope);
}

export function readOwnerExpenseDetail(workspaces, tenantId, query, scope) {
  return readDetail(workspaces, tenantId, query, 'expense', readExpense, scope);
}
