import { randomUUID } from 'node:crypto';
import { RequestError, optionalText, positiveAmount, requireText } from './orders.mjs';

const maximumUnits = 100_000_000;
const defaultUnit = 'шт.';

function quantityUnits(quantity, { allowZero = false } = {}) {
  const scaled = typeof quantity === 'number' ? quantity * 100 : NaN;
  const units = Math.round(scaled);
  if (!Number.isInteger(units) || scaled < 0 || units < (allowZero ? 0 : 1) || units > maximumUnits || Math.abs(units - scaled) > 0.000001) {
    throw new RequestError(400, `Укажите количество от ${allowZero ? '0' : '0,01'} до 1 000 000 с точностью до сотых.`);
  }
  return units;
}

function proportionalCost(cost, units, totalUnits) {
  const base = BigInt(totalUnits);
  return Number((2n * BigInt(cost) * BigInt(units) + base) / (2n * base));
}

function unitCost(cost, units) {
  return proportionalCost(cost, 100, units) / 100;
}

function verifiedReceiptPurchasePrice({ purchasePriceKopecks, recordedPurchasePrice, units, cost }) {
  const price = purchasePriceKopecks ?? (typeof recordedPurchasePrice === 'number'
    ? Math.round(recordedPurchasePrice * 100) : null);
  return Number.isSafeInteger(price) && price >= 0 && proportionalCost(price, units, 100) === cost ? price : null;
}

function nameKey(value) {
  return value.normalize('NFKC').toLocaleLowerCase('ru-RU');
}

function stockItems(order, includeUnapproved = false) {
  return new Map((order?.status === 'cancelled' ? [] : order?.items ?? [])
    .filter(({ stockProductId, approval }) => stockProductId && (includeUnapproved || (approval ?? 'approved') === 'approved'))
    .map((item) => [item.id, item]));
}

function issuedUnits(line, reservation) {
  if (line.stockIssuedQuantity != null) return Math.round(line.stockIssuedQuantity * 100);
  if (line.stockCostTotal == null) return 0;
  // Legacy orders only stored the stock cost. Exclude any reserved quantity from that snapshot.
  const reserved = reservation?.units ?? Math.round((line.stockReservedQuantity ?? 0) * 100);
  return Math.max(0, quantityUnits(line.quantity) - reserved);
}

function sameStock(first, second) {
  return first?.stockProductId === second?.stockProductId && first?.stockWarehouseId === second?.stockWarehouseId;
}

export function createInventory(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS stock_warehouses (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS stock_products (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      sku TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('part', 'consumable')),
      price REAL NOT NULL,
      purchase_price REAL,
      unit TEXT NOT NULL DEFAULT 'шт.'
    );
    CREATE TABLE IF NOT EXISTS stock_preferences (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      default_warehouse_id TEXT NOT NULL REFERENCES stock_warehouses(id)
    );
    CREATE TABLE IF NOT EXISTS stock_balances (
      warehouse_id TEXT NOT NULL REFERENCES stock_warehouses(id),
      product_id TEXT NOT NULL REFERENCES stock_products(id),
      units INTEGER NOT NULL CHECK (units > 0),
      cost_cents INTEGER NOT NULL CHECK (cost_cents >= 0),
      PRIMARY KEY (warehouse_id, product_id)
    );
    CREATE TABLE IF NOT EXISTS stock_movements (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN ('receipt', 'issue', 'transfer', 'order_issue', 'order_return')),
      warehouse_id TEXT NOT NULL REFERENCES stock_warehouses(id),
      to_warehouse_id TEXT REFERENCES stock_warehouses(id),
      product_id TEXT NOT NULL REFERENCES stock_products(id),
      units INTEGER NOT NULL CHECK (units > 0),
      cost_cents INTEGER NOT NULL CHECK (cost_cents >= 0),
      supplier TEXT NOT NULL,
      supplier_id TEXT,
      note TEXT NOT NULL,
      order_id TEXT,
      order_number INTEGER,
      order_item_id TEXT,
      created_at TEXT NOT NULL,
      sale_price REAL,
      operation_key TEXT,
      purchase_price_cents INTEGER CHECK (purchase_price_cents >= 0)
    );
    CREATE INDEX IF NOT EXISTS stock_movements_product ON stock_movements (product_id);
    CREATE UNIQUE INDEX IF NOT EXISTS stock_movements_reference ON stock_movements (id, warehouse_id, product_id);
    CREATE TABLE IF NOT EXISTS stock_supplier_returns (
      id TEXT PRIMARY KEY,
      receipt_id TEXT NOT NULL CHECK (receipt_id <> id),
      warehouse_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      product_name TEXT NOT NULL,
      refund_cents INTEGER NOT NULL CHECK (refund_cents >= 0),
      created_at TEXT NOT NULL,
      FOREIGN KEY (id, warehouse_id, product_id) REFERENCES stock_movements(id, warehouse_id, product_id),
      FOREIGN KEY (receipt_id, warehouse_id, product_id) REFERENCES stock_movements(id, warehouse_id, product_id)
    );
    CREATE INDEX IF NOT EXISTS stock_supplier_returns_receipt ON stock_supplier_returns (receipt_id);
    CREATE TABLE IF NOT EXISTS stock_counts (
      id TEXT PRIMARY KEY,
      warehouse_id TEXT NOT NULL REFERENCES stock_warehouses(id),
      operation_key TEXT NOT NULL,
      note TEXT NOT NULL,
      changed_count INTEGER NOT NULL CHECK (changed_count >= 0),
      created_at TEXT NOT NULL,
      UNIQUE (id, warehouse_id)
    );
    CREATE TABLE IF NOT EXISTS stock_count_lines (
      count_id TEXT NOT NULL,
      warehouse_id TEXT NOT NULL,
      product_id TEXT NOT NULL REFERENCES stock_products(id),
      previous_units INTEGER NOT NULL CHECK (previous_units >= 0),
      counted_units INTEGER NOT NULL CHECK (counted_units >= 0),
      movement_id TEXT UNIQUE,
      PRIMARY KEY (count_id, product_id),
      CHECK ((movement_id IS NULL) = (previous_units = counted_units)),
      FOREIGN KEY (count_id, warehouse_id) REFERENCES stock_counts(id, warehouse_id),
      FOREIGN KEY (movement_id, warehouse_id, product_id) REFERENCES stock_movements(id, warehouse_id, product_id)
    );
    CREATE INDEX IF NOT EXISTS stock_counts_warehouse ON stock_counts (warehouse_id);
    CREATE INDEX IF NOT EXISTS stock_count_lines_product ON stock_count_lines (product_id);
    CREATE TABLE IF NOT EXISTS stock_reservations (
      order_id TEXT NOT NULL,
      order_item_id TEXT NOT NULL,
      warehouse_id TEXT NOT NULL REFERENCES stock_warehouses(id),
      product_id TEXT NOT NULL REFERENCES stock_products(id),
      units INTEGER NOT NULL CHECK (units > 0),
      PRIMARY KEY (order_id, order_item_id)
    );
    CREATE INDEX IF NOT EXISTS stock_reservations_product ON stock_reservations (warehouse_id, product_id);
    CREATE TABLE IF NOT EXISTS stock_reservation_events (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN ('order_reserve', 'order_release')),
      warehouse_id TEXT NOT NULL REFERENCES stock_warehouses(id),
      product_id TEXT NOT NULL REFERENCES stock_products(id),
      units INTEGER NOT NULL CHECK (units > 0),
      order_id TEXT NOT NULL,
      order_number INTEGER NOT NULL,
      order_item_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    INSERT INTO stock_warehouses (id, name)
      SELECT 'main', 'Основной склад' WHERE NOT EXISTS (SELECT 1 FROM stock_warehouses);
    INSERT OR IGNORE INTO stock_preferences (id, default_warehouse_id)
      SELECT 1, id FROM stock_warehouses ORDER BY rowid LIMIT 1;
  `);
  const productColumns = db.prepare('PRAGMA table_info(stock_products)').all();
  if (!productColumns.some(({ name }) => name === 'purchase_price')) {
    db.exec('ALTER TABLE stock_products ADD COLUMN purchase_price REAL');
  }
  if (!productColumns.some(({ name }) => name === 'unit')) {
    db.exec("ALTER TABLE stock_products ADD COLUMN unit TEXT NOT NULL DEFAULT 'шт.'");
  }
  const movementColumns = db.prepare('PRAGMA table_info(stock_movements)').all();
  if (!movementColumns.some(({ name }) => name === 'supplier_id')) {
    db.exec('ALTER TABLE stock_movements ADD COLUMN supplier_id TEXT');
  }
  if (!movementColumns.some(({ name }) => name === 'sale_price')) {
    db.exec('ALTER TABLE stock_movements ADD COLUMN sale_price REAL');
  }
  if (!movementColumns.some(({ name }) => name === 'purchase_price_cents')) {
    db.exec('ALTER TABLE stock_movements ADD COLUMN purchase_price_cents INTEGER CHECK (purchase_price_cents >= 0)');
  }

  const returnRows = `
    SELECT r.id, r.receipt_id AS receiptId, r.warehouse_id AS warehouseId, r.product_id AS productId,
      r.product_name AS productName, m.units, p.unit, m.cost_cents AS stockCostKopecks, r.refund_cents AS refundKopecks,
      m.note, r.created_at AS createdAt
    FROM stock_supplier_returns r JOIN stock_movements m ON m.id = r.id JOIN stock_products p ON p.id = r.product_id
  `;

  const statements = {
    warehouses: db.prepare('SELECT id, name FROM stock_warehouses ORDER BY rowid'),
    warehouse: db.prepare('SELECT id, name FROM stock_warehouses WHERE id = ?'),
    putWarehouse: db.prepare(`
      INSERT INTO stock_warehouses (id, name) VALUES (?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name
    `),
    defaultWarehouse: db.prepare('SELECT default_warehouse_id AS id FROM stock_preferences WHERE id = 1'),
    setDefaultWarehouse: db.prepare('UPDATE stock_preferences SET default_warehouse_id = ? WHERE id = 1'),
    deleteWarehouse: db.prepare('DELETE FROM stock_warehouses WHERE id = ?'),
    warehouseReferences: db.prepare(`
      SELECT 1 FROM stock_balances WHERE warehouse_id = :id
      UNION ALL SELECT 1 FROM stock_movements WHERE warehouse_id = :id OR to_warehouse_id = :id
      UNION ALL SELECT 1 FROM stock_reservations WHERE warehouse_id = :id
      UNION ALL SELECT 1 FROM stock_reservation_events WHERE warehouse_id = :id
      UNION ALL SELECT 1 FROM stock_counts WHERE warehouse_id = :id LIMIT 1
    `),
    products: db.prepare('SELECT id, name, sku, kind, price, purchase_price AS costPrice, unit FROM stock_products ORDER BY rowid'),
    product: db.prepare('SELECT id, name, sku, kind, price, purchase_price AS costPrice, unit FROM stock_products WHERE id = ?'),
    updateSalePrice: db.prepare('UPDATE stock_products SET price = ? WHERE id = ?'),
    putProduct: db.prepare(`
      INSERT INTO stock_products (id, name, sku, kind, price, purchase_price, unit) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, sku = excluded.sku, kind = excluded.kind,
        price = excluded.price, purchase_price = excluded.purchase_price, unit = excluded.unit
    `),
    balance: db.prepare('SELECT units, cost_cents AS cost FROM stock_balances WHERE warehouse_id = ? AND product_id = ?'),
    balances: db.prepare(`
      SELECT b.warehouse_id AS warehouseId, b.product_id AS productId, b.units, b.cost_cents AS cost,
        (SELECT COALESCE(SUM(r.units), 0) FROM stock_reservations r
         WHERE r.warehouse_id = b.warehouse_id AND r.product_id = b.product_id) AS reserved
      FROM stock_balances b
    `),
    reservationUnits: db.prepare(`
      SELECT COALESCE(SUM(units), 0) AS units FROM stock_reservations WHERE warehouse_id = ? AND product_id = ?
    `),
    orderReservations: db.prepare(`
      SELECT order_item_id AS id, warehouse_id AS stockWarehouseId, product_id AS stockProductId, units
      FROM stock_reservations WHERE order_id = ?
    `),
    clearOrderReservations: db.prepare('DELETE FROM stock_reservations WHERE order_id = ?'),
    addReservation: db.prepare('INSERT INTO stock_reservations VALUES (?, ?, ?, ?, ?)'),
    addReservationEvent: db.prepare('INSERT INTO stock_reservation_events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    reservationEvents: db.prepare(`
      SELECT id, type, warehouse_id AS warehouseId, product_id AS productId, units,
        order_id AS orderId, order_number AS orderNumber, order_item_id AS orderItemId, created_at AS createdAt
      FROM stock_reservation_events ORDER BY rowid DESC
    `),
    putBalance: db.prepare(`
      INSERT INTO stock_balances (warehouse_id, product_id, units, cost_cents) VALUES (?, ?, ?, ?)
      ON CONFLICT(warehouse_id, product_id) DO UPDATE SET units = excluded.units, cost_cents = excluded.cost_cents
    `),
    deleteBalance: db.prepare('DELETE FROM stock_balances WHERE warehouse_id = ? AND product_id = ?'),
    movements: db.prepare(`
      SELECT m.id, CASE WHEN c.movement_id IS NOT NULL THEN 'inventory_count'
        WHEN r.id IS NOT NULL THEN 'supplier_return' ELSE m.type END AS type,
        m.warehouse_id AS warehouseId, m.to_warehouse_id AS toWarehouseId, m.product_id AS productId,
        m.units, m.cost_cents AS cost, m.supplier, m.supplier_id AS supplierId, m.note, m.order_id AS orderId, m.order_number AS orderNumber,
        m.order_item_id AS orderItemId, m.created_at AS createdAt, m.sale_price AS salePrice, r.receipt_id AS receiptId,
        m.purchase_price_cents AS purchasePriceKopecks, c.count_id AS countId, c.counted_units - c.previous_units AS countDeltaUnits,
        CASE WHEN c.movement_id IS NULL AND m.type = 'receipt' AND m.purchase_price_cents IS NULL AND json_valid(m.operation_key)
          THEN json_extract(m.operation_key, '$.purchasePrice') END AS recordedPurchasePrice
      FROM stock_movements m LEFT JOIN stock_supplier_returns r ON r.id = m.id
      LEFT JOIN stock_count_lines c ON c.movement_id = m.id
      ORDER BY m.rowid DESC
    `),
    productUsed: db.prepare(`
      SELECT 1 FROM stock_movements WHERE product_id = :id
      UNION ALL SELECT 1 FROM stock_reservations WHERE product_id = :id
      UNION ALL SELECT 1 FROM stock_count_lines WHERE product_id = :id LIMIT 1
    `),
    deleteProduct: db.prepare('DELETE FROM stock_products WHERE id = ?'),
    productReferences: db.prepare(`
      SELECT 1 FROM stock_balances WHERE product_id = :id
      UNION ALL SELECT 1 FROM stock_movements WHERE product_id = :id
      UNION ALL SELECT 1 FROM stock_reservations WHERE product_id = :id
      UNION ALL SELECT 1 FROM stock_reservation_events WHERE product_id = :id
      UNION ALL SELECT 1 FROM stock_count_lines WHERE product_id = :id LIMIT 1
    `),
    operation: db.prepare('SELECT operation_key AS operationKey FROM stock_movements WHERE id = ?'),
    addMovement: db.prepare(`
      INSERT INTO stock_movements (id, type, warehouse_id, to_warehouse_id, product_id, units, cost_cents, supplier, supplier_id,
        note, order_id, order_number, order_item_id, created_at, operation_key, sale_price, purchase_price_cents)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    supplierReceipt: db.prepare(`
      SELECT warehouse_id AS warehouseId, product_id AS productId, units, cost_cents AS cost, supplier,
        supplier_id AS supplierId, purchase_price_cents AS purchasePriceKopecks,
        CASE WHEN purchase_price_cents IS NULL AND json_valid(operation_key)
          THEN json_extract(operation_key, '$.purchasePrice') END AS recordedPurchasePrice
      FROM stock_movements m WHERE id = ? AND type = 'receipt'
        AND NOT EXISTS (SELECT 1 FROM stock_count_lines WHERE movement_id = m.id)
    `),
    returnedUnits: db.prepare(`
      SELECT COALESCE(SUM(m.units), 0) AS units
      FROM stock_supplier_returns r JOIN stock_movements m ON m.id = r.id WHERE r.receipt_id = ?
    `),
    returnById: db.prepare(`${returnRows} WHERE r.id = ?`),
    allReturns: db.prepare(`${returnRows} ORDER BY r.rowid DESC`),
    addReturn: db.prepare(`
      INSERT INTO stock_supplier_returns (id, receipt_id, warehouse_id, product_id, product_name, refund_cents, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `),
    countById: db.prepare('SELECT operation_key AS operationKey, changed_count AS changedCount FROM stock_counts WHERE id = ?'),
    addCount: db.prepare(`
      INSERT INTO stock_counts (id, warehouse_id, operation_key, note, changed_count, created_at) VALUES (?, ?, ?, ?, ?, ?)
    `),
    addCountLine: db.prepare(`
      INSERT INTO stock_count_lines (count_id, warehouse_id, product_id, previous_units, counted_units, movement_id)
      VALUES (?, ?, ?, ?, ?, ?)
    `),
  };

  function getWarehouse(id) {
    const warehouse = statements.warehouse.get(id);
    if (!warehouse) throw new RequestError(404, 'Склад не найден.');
    return warehouse;
  }

  function getProduct(id) {
    const product = statements.product.get(id);
    if (!product) throw new RequestError(404, 'Складская позиция не найдена.');
    return product;
  }

  function saveWarehouse(input, id) {
    const prior = id && getWarehouse(id);
    const name = requireText(input.name ?? prior?.name, 'название склада', 160);
    if (statements.warehouses.all().some((warehouse) => warehouse.id !== id && nameKey(name) === nameKey(warehouse.name))) {
      throw new RequestError(409, 'Склад с таким названием уже существует.');
    }
    if ('makeDefault' in input && typeof input.makeDefault !== 'boolean') {
      throw new RequestError(400, 'Проверьте выбор склада по умолчанию.');
    }
    const warehouseId = id ?? randomUUID();
    statements.putWarehouse.run(warehouseId, name);
    if (input.makeDefault) statements.setDefaultWarehouse.run(warehouseId);
  }

  function saveProduct(input, id) {
    const prior = id && getProduct(id);
    const name = requireText(input.name ?? prior?.name, 'название позиции', 160);
    const sku = optionalText(Object.hasOwn(input, 'sku') ? input.sku : prior?.sku, 'артикул', 80);
    const kind = input.kind ?? prior?.kind ?? 'part';
    if (!['part', 'consumable'].includes(kind)) throw new RequestError(400, 'Выберите запчасть или расходник.');
    const unit = requireText(Object.hasOwn(input, 'unit') ? input.unit : prior?.unit ?? defaultUnit, 'единицу измерения', 24);
    if (prior && (prior.kind !== kind || prior.unit !== unit) && statements.productUsed.get({ id })) {
      throw new RequestError(409, prior.unit !== unit
        ? 'У позиции уже есть складские движения. Для другой единицы измерения создайте отдельную позицию.'
        : 'Тип позиции с движениями нельзя изменить.');
    }
    const price = positiveAmount(input.price ?? prior?.price, 'Цена продажи', { allowZero: true });
    const costPrice = Object.hasOwn(input, 'costPrice') ? input.costPrice : prior?.costPrice;
    const purchasePrice = costPrice == null ? null : positiveAmount(costPrice, 'Себестоимость за единицу', { allowZero: true });
    const conflict = statements.products.all().some((product) => product.id !== id && (sku
      ? nameKey(product.sku) === nameKey(sku)
      : !product.sku && product.kind === kind && nameKey(product.name) === nameKey(name)));
    if (conflict) throw new RequestError(409, sku ? 'Такой артикул уже есть на складе.' : 'Позиция с таким названием уже существует.');
    statements.putProduct.run(id ?? randomUUID(), name, sku, kind, price, purchasePrice, unit);
  }

  let orderReferences;
  function orderUsesStock(field, id) {
    // Include estimate history and drafts whose lines have never reserved stock.
    orderReferences ??= db.prepare(`
      SELECT 1 FROM orders, json_tree(orders.document) AS entry
        WHERE entry.key = :field AND entry.atom = :id
      UNION ALL SELECT 1 FROM service_deleted_orders, json_tree(service_deleted_orders.document) AS entry
        WHERE entry.key = :field AND entry.atom = :id
      UNION ALL SELECT 1 FROM service_document_versions, json_tree(service_document_versions.snapshot) AS entry
        WHERE entry.key = :field AND entry.atom = :id
      UNION ALL SELECT 1 FROM service_order_drafts, json_tree(service_order_drafts.form) AS entry
        WHERE deleted_at IS NULL AND entry.key = :field AND entry.atom = :id LIMIT 1
    `);
    return Boolean(orderReferences.get({ field, id }));
  }

  function deleteWarehouse(id) {
    getWarehouse(id);
    if (statements.defaultWarehouse.get().id === id) {
      throw new RequestError(409, 'Перед удалением назначьте другой склад по умолчанию.', 'STOCK_DEFAULT_WAREHOUSE');
    }
    if (statements.warehouseReferences.get({ id }) || orderUsesStock('stockWarehouseId', id)) {
      throw new RequestError(409, 'Склад используется в учёте, заказах или черновиках. Выберите другой склад для новых операций.', 'STOCK_WAREHOUSE_IN_USE');
    }
    statements.deleteWarehouse.run(id);
  }

  function deleteProduct(id) {
    getProduct(id);
    if (statements.productReferences.get({ id }) || orderUsesStock('stockProductId', id)) {
      throw new RequestError(409, 'Позиция используется в учёте, заказах или черновиках. Для новых операций можно создать другую позицию.', 'STOCK_PRODUCT_IN_USE');
    }
    statements.deleteProduct.run(id);
  }

  function changeBalance(warehouse, product, units, incomingCost) {
    const stock = statements.balance.get(warehouse.id, product.id) ?? { units: 0, cost: 0 };
    const newUnits = stock.units + units;
    if (newUnits < 0) {
      throw new RequestError(409,
        `На складе «${warehouse.name}» недостаточно позиции «${product.name}». Доступно: ${stock.units / 100}.`,
        'STOCK_INSUFFICIENT');
    }
    const cost = units > 0 ? incomingCost : proportionalCost(stock.cost, -units, stock.units);
    const newCost = stock.cost + (units > 0 ? cost : -cost);
    if (newUnits > maximumUnits || !Number.isSafeInteger(newCost)) {
      throw new RequestError(400, 'Остаток или стоимость позиции превышает допустимый предел.');
    }
    if (newUnits > 0) statements.putBalance.run(warehouse.id, product.id, newUnits, newCost);
    else statements.deleteBalance.run(warehouse.id, product.id);
    return cost;
  }

  function availableBalance(warehouse, product, units, itemId) {
    const balance = statements.balance.get(warehouse.id, product.id) ?? { units: 0, cost: 0 };
    const available = balance.units - statements.reservationUnits.get(warehouse.id, product.id).units;
    if (units > available) {
      throw new RequestError(409,
        `На складе «${warehouse.name}» недостаточно свободного остатка позиции «${product.name}». Доступно: ${available / 100}.`,
        'STOCK_INSUFFICIENT', itemId ? { field: 'stock', itemIds: [itemId] } : undefined);
    }
    return balance;
  }

  function record({ id = randomUUID(), type, warehouseId, toWarehouseId = null, productId, units, cost, supplier = '', supplierId = null, note = '',
    orderId = null, orderNumber = null, orderItemId = null, createdAt, operationKey = null, salePrice = null, purchasePriceKopecks = null }) {
    statements.addMovement.run(id, type, warehouseId, toWarehouseId, productId, units, cost, supplier, supplierId, note,
      orderId, orderNumber, orderItemId, createdAt, operationKey, salePrice, purchasePriceKopecks);
  }

  function move(input, now, { allowSalePrice = false } = {}) {
    const { type } = input;
    if (!['receipt', 'issue', 'transfer'].includes(type)) throw new RequestError(400, 'Выберите вид движения.');
    const warehouse = getWarehouse(requireText(input.warehouseId, 'склад', 100));
    const product = getProduct(requireText(input.productId, 'позицию склада', 100));
    const units = quantityUnits(input.quantity);
    const destination = type === 'transfer' ? getWarehouse(requireText(input.toWarehouseId, 'склад назначения', 100)) : null;
    if (destination?.id === warehouse.id) throw new RequestError(400, 'Укажите другой склад назначения.');
    const supplierId = type === 'receipt' ? optionalText(input.supplierId, 'поставщик', 100) : '';
    const supplier = type === 'receipt' ? optionalText(input.supplier, 'поставщик', supplierId ? 320 : 160) : '';
    const note = optionalText(input.note, 'комментарий', 2000);
    const purchasePrice = type === 'receipt' && input.costPrice != null
      ? positiveAmount(input.costPrice, 'Цена закупки', { allowZero: true })
      : null;
    const salePrice = allowSalePrice && type === 'receipt' && input.salePrice != null
      ? positiveAmount(input.salePrice, 'Цена продажи', { allowZero: true })
      : null;
    const details = { type, warehouseId: warehouse.id, toWarehouseId: destination?.id ?? null, productId: product.id, units, supplier, note,
      ...(supplierId ? { supplierId } : {}) };
    const id = optionalText(input.operationId, 'номер операции', 100) || randomUUID();
    const operationKey = JSON.stringify({ ...details, supplier: supplierId ? '' : supplier, purchasePrice,
      ...(salePrice !== null && { salePrice }) });
    const previous = statements.operation.get(id);
    if (previous) {
      if (previous.operationKey !== operationKey) throw new RequestError(409, 'Номер операции уже использован.');
      return;
    }
    if (statements.countById.get(id)) throw new RequestError(409, 'Номер операции уже использован для инвентаризации.', 'STOCK_OPERATION_ID_CONFLICT');
    let cost;
    let purchasePriceKopecks = null;
    if (type === 'receipt') {
      const actualPrice = purchasePrice ?? positiveAmount(product.costPrice, 'Цена закупки', { allowZero: true });
      purchasePriceKopecks = Math.round(actualPrice * 100);
      cost = changeBalance(warehouse, product, units, proportionalCost(purchasePriceKopecks, units, 100));
    } else {
      availableBalance(warehouse, product, units);
      cost = changeBalance(warehouse, product, -units);
    }
    if (destination) changeBalance(destination, product, units, cost);
    if (salePrice !== null) statements.updateSalePrice.run(salePrice, product.id);
    record({ ...details, id, cost, createdAt: now, operationKey, salePrice, purchasePriceKopecks });
    if (type === 'receipt') return { id, costKopecks: cost, productName: product.name, createdAt: now };
  }

  function presentReturn({ units, ...entry }) {
    return { ...entry, quantity: units / 100 };
  }

  function supplierReturns() {
    return statements.allReturns.all().map(presentReturn);
  }

  function returnToSupplier(input, now) {
    const id = requireText(input.operationId, 'номер операции', 100);
    if (!/^[\w-]+$/.test(id)) throw new RequestError(400, 'Проверьте номер операции.');
    const receiptId = requireText(input.receiptId, 'исходный приход', 100);
    const units = quantityUnits(input.quantity);
    const note = optionalText(input.note, 'комментарий', 2000);
    const previous = statements.returnById.get(id);
    if (previous && previous.receiptId === receiptId && previous.units === units && previous.note === note) {
      return { ...presentReturn(previous), created: false };
    }
    if (previous || statements.operation.get(id) || statements.countById.get(id)) {
      throw new RequestError(409, 'Номер операции уже использован для другой записи.', 'STOCK_OPERATION_ID_CONFLICT');
    }

    const receipt = statements.supplierReceipt.get(receiptId);
    if (!receipt) throw new RequestError(404, 'Исходный складской приход не найден.', 'STOCK_SUPPLIER_RECEIPT_NOT_FOUND');
    const { warehouseId, productId, supplier, supplierId } = receipt;
    const returned = statements.returnedUnits.get(receiptId).units;
    if (returned + units > receipt.units) {
      throw new RequestError(409, 'Количество превышает остаток исходного прихода.', 'STOCK_SUPPLIER_RETURN_LIMIT');
    }

    const warehouse = getWarehouse(warehouseId);
    const product = getProduct(productId);
    availableBalance(warehouse, product, units);
    const historicalPrice = verifiedReceiptPurchasePrice(receipt);
    // The total from a legacy receipt is the authoritative fallback when its unit price was not recorded.
    const receiptCost = historicalPrice ?? receipt.cost;
    const receiptBasis = historicalPrice === null ? receipt.units : 100;
    const refundKopecks = proportionalCost(receiptCost, returned + units, receiptBasis) - proportionalCost(receiptCost, returned, receiptBasis);
    const cost = changeBalance(warehouse, product, -units);
    record({ id, type: 'issue', warehouseId, productId, units, cost, supplier, supplierId, note, createdAt: now });
    statements.addReturn.run(id, receiptId, warehouseId, productId, product.name, refundKopecks, now);
    return { ...presentReturn(statements.returnById.get(id)), created: true };
  }

  function countStock(input, now) {
    const id = requireText(input.operationId, 'номер операции', 100);
    if (!/^[\w-]+$/.test(id)) throw new RequestError(400, 'Проверьте номер операции.');
    const warehouseId = requireText(input.warehouseId, 'склад', 100);
    const note = optionalText(input.note, 'комментарий', 2000);
    if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > 1000) {
      throw new RequestError(400, 'Укажите от 1 до 1000 позиций инвентаризации.');
    }
    const seen = new Set();
    const lines = input.lines.map((line) => {
      if (!line || typeof line !== 'object' || Array.isArray(line)) throw new RequestError(400, 'Проверьте позиции инвентаризации.');
      const productId = requireText(line.productId, 'складскую позицию', 100);
      if (seen.has(productId)) throw new RequestError(400, 'Укажите каждую складскую позицию один раз.');
      seen.add(productId);
      const unitCost = line.unitCost == null ? null : positiveAmount(line.unitCost, 'Себестоимость за единицу', { allowZero: true });
      return { productId, expected: quantityUnits(line.expectedQuantity, { allowZero: true }),
        counted: quantityUnits(line.quantity, { allowZero: true }), unitCost };
    }).sort((left, right) => left.productId.localeCompare(right.productId));

    const operationKey = JSON.stringify({ warehouseId, note, lines });
    const previous = statements.countById.get(id);
    if (previous?.operationKey === operationKey) return { id, created: false, changedCount: previous.changedCount };
    if (previous || statements.operation.get(id)) {
      throw new RequestError(409, 'Номер операции уже использован для другой записи.', 'STOCK_OPERATION_ID_CONFLICT');
    }

    const warehouse = getWarehouse(warehouseId);
    const adjustments = lines.map(({ productId, expected, counted, unitCost }) => {
      const product = getProduct(productId);
      const balance = statements.balance.get(warehouseId, productId) ?? { units: 0, cost: 0 };
      if (balance.units !== expected) {
        throw new RequestError(409, `Остаток позиции «${product.name}» изменился. Обновите данные склада.`,
          'STOCK_COUNT_STALE', { productId, currentQuantity: balance.units / 100 });
      }
      const { units: reserved } = statements.reservationUnits.get(warehouseId, productId);
      if (counted < reserved) {
        throw new RequestError(409, `Остаток позиции «${product.name}» не может быть меньше количества в резерве.`,
          'STOCK_COUNT_RESERVED', { productId, reservedQuantity: reserved / 100 });
      }
      const delta = counted - expected;
      const openingCost = unitCost ?? product.costPrice;
      if (delta > 0 && !expected && openingCost == null) {
        throw new RequestError(400, `Укажите себестоимость позиции «${product.name}». Можно указать 0.`,
          'STOCK_COUNT_COST_REQUIRED', { productId });
      }
      const incomingCost = delta <= 0 ? 0 : expected ? proportionalCost(balance.cost, delta, expected)
        : proportionalCost(Math.round(positiveAmount(openingCost, 'Себестоимость за единицу', { allowZero: true }) * 100), delta, 100);
      return { product, expected, counted, delta, incomingCost };
    });

    const changedCount = adjustments.filter(({ delta }) => delta !== 0).length;
    statements.addCount.run(id, warehouseId, operationKey, note, changedCount, now);
    for (const { product, expected, counted, delta, incomingCost } of adjustments) {
      let movementId = null;
      if (delta) {
        movementId = randomUUID();
        const cost = changeBalance(warehouse, product, delta, incomingCost);
        record({ id: movementId, type: delta > 0 ? 'receipt' : 'issue', warehouseId, productId: product.id,
          units: Math.abs(delta), cost, note, createdAt: now });
      }
      statements.addCountLine.run(id, warehouseId, product.id, expected, counted, movementId);
    }
    return { id, created: true, changedCount };
  }

  function issuedOrderStock(order, itemId) {
    const items = stockItems(order, order.enterprise === 'service');
    const lines = itemId ? [items.get(itemId)].filter(Boolean) : [...items.values()];
    if (!lines.length) return [];
    const reservations = new Map(lines.some(({ stockIssuedQuantity }) => stockIssuedQuantity == null)
      ? statements.orderReservations.all(order.id).map((entry) => [entry.id, entry]) : []);
    const warehouses = new Map(statements.warehouses.all().map(({ id, name }) => [id, name]));
    return lines.flatMap((line) => {
      const units = issuedUnits(line, reservations.get(line.id));
      if (units <= 0) return [];
      return [{ id: line.id, name: line.name, quantity: units / 100,
        unit: line.stockUnit ?? statements.product.get(line.stockProductId)?.unit ?? defaultUnit,
        warehouseName: warehouses.get(line.stockWarehouseId) ?? '' }];
    });
  }

  function syncOrder(previous, order, now, {
    issueLineId, requireFulfillment = false, preventNewUnfulfilled = false, issueAll = false,
  } = {}) {
    const preserveIssuedStock = order.enterprise === 'service';
    const priorItems = stockItems(previous, preserveIssuedStock);
    const nextItems = stockItems(order);
    const retainedItems = preserveIssuedStock ? stockItems(order, true) : nextItems;
    if (issueLineId && (!nextItems.has(issueLineId) || !['in_progress', 'waiting', 'ready'].includes(order.status))) {
      throw new RequestError(409, 'Выдача доступна для согласованной позиции наряда, принятого в работу.');
    }
    if (!priorItems.size && !order.items.some(({ stockProductId }) => stockProductId)) return;
    const retained = new Map();
    const movement = { orderId: order.id, orderNumber: order.number, createdAt: now };
    const previousReservations = statements.orderReservations.all(order.id);
    const priorReservations = new Map(previousReservations.map((entry) => [entry.id, entry]));
    const reservations = new Map();
    statements.clearOrderReservations.run(order.id);

    for (const [id, line] of priorItems) {
      const next = retainedItems.get(id);
      const oldUnits = issuedUnits(line, priorReservations.get(id));
      if (!oldUnits) continue;
      const unitsToKeep = sameStock(line, next) ? Math.min(oldUnits, quantityUnits(next.quantity)) : 0;
      const oldCost = line.stockIssuedCostTotal == null
        ? proportionalCost(Math.round((line.stockCostTotal ?? 0) * 100), oldUnits, quantityUnits(line.quantity))
        : Math.round(line.stockIssuedCostTotal * 100);
      const keptCost = proportionalCost(oldCost, unitsToKeep, oldUnits);
      retained.set(id, { units: unitsToKeep, cost: keptCost });
      if (unitsToKeep < oldUnits) {
        const warehouse = getWarehouse(line.stockWarehouseId);
        const product = getProduct(line.stockProductId);
        const units = oldUnits - unitsToKeep;
        const cost = oldCost - keptCost;
        changeBalance(warehouse, product, units, cost);
        record({ ...movement, type: 'order_return', warehouseId: warehouse.id, productId: product.id, orderItemId: id, units, cost });
      }
    }

    order.items = order.items.map((line) => {
      if (!line.stockProductId) return line;
      const warehouse = getWarehouse(line.stockWarehouseId);
      const product = getProduct(line.stockProductId);
      const stockUnit = product.unit;
      if (product.kind !== line.kind) throw new RequestError(400, 'Вид позиции в наряде должен совпадать с видом складской позиции.');
      const kept = retained.get(line.id) ?? { units: 0, cost: 0 };
      if (!nextItems.has(line.id)) {
        const prior = priorItems.get(line.id);
        if (order.status === 'cancelled' && sameStock(prior, line) && prior.quantity === line.quantity) {
          return { ...line, stockUnit, costPrice: prior.costPrice, stockCostTotal: prior.stockCostTotal, stockReservedQuantity: 0 };
        }
        return { ...line, stockUnit, costPrice: kept.units ? unitCost(kept.cost, kept.units) : null,
          stockCostTotal: kept.units ? kept.cost / 100 : null,
          stockIssuedQuantity: kept.units / 100, stockIssuedCostTotal: kept.cost / 100, stockReservedQuantity: 0 };
      }
      const units = quantityUnits(line.quantity);
      let issued = kept.units;
      let issuedCost = kept.cost;
      const remaining = units - issued;
      const closedCorrection = order.status === 'delivered' && previous?.status === 'delivered';
      if (remaining && (issueAll || line.id === issueLineId || closedCorrection)) {
        availableBalance(warehouse, product, remaining, line.id);
        const cost = changeBalance(warehouse, product, -remaining);
        record({ ...movement, type: 'order_issue', warehouseId: warehouse.id, productId: product.id,
          orderItemId: line.id, units: remaining, cost });
        issued += remaining;
        issuedCost += cost;
      }
      const reserved = units - issued;
      let estimate = issuedCost;
      if (reserved) {
        const action = { field: 'stock', itemIds: [line.id] };
        if (requireFulfillment) {
          throw new RequestError(409, 'Перед завершением работ выдайте зарезервированные позиции со склада.',
            'STOCK_NOT_ISSUED', action);
        }
        if (preventNewUnfulfilled) {
          const prior = priorItems.get(line.id);
          const priorReservation = priorReservations.get(line.id);
          const previouslyUnissued = sameStock(prior, line) && (prior.approval ?? 'approved') === 'approved'
            ? priorReservation?.units ?? Math.max(0, quantityUnits(prior.quantity) - issuedUnits(prior, priorReservation))
            : 0;
          if (reserved > previouslyUnissued) {
            throw new RequestError(409, 'Верните наряд в работу, сохраните позицию и выдайте её со склада перед завершением работ.',
              'STOCK_NOT_ISSUED', action);
          }
        }
        const balance = availableBalance(warehouse, product, reserved, line.id);
        estimate += proportionalCost(balance.cost, reserved, balance.units);
        statements.addReservation.run(order.id, line.id, warehouse.id, product.id, reserved);
        reservations.set(line.id, { ...line, units: reserved });
      }
      return {
        ...line, stockUnit, costPrice: unitCost(estimate, units), stockCostTotal: estimate / 100,
        stockIssuedQuantity: issued / 100, stockIssuedCostTotal: issuedCost / 100, stockReservedQuantity: reserved / 100,
      };
    });
    function logReservation(type, line, units) {
      statements.addReservationEvent.run(randomUUID(), type, line.stockWarehouseId, line.stockProductId,
        units, order.id, order.number, line.id, now);
    }
    for (const prior of previousReservations) {
      const next = reservations.get(prior.id);
      const released = prior.units - (sameStock(prior, next) ? next.units : 0);
      if (released > 0) logReservation('order_release', prior, released);
    }
    for (const [id, line] of reservations) {
      const prior = priorReservations.get(id);
      const added = line.units - (sameStock(prior, line) ? prior.units : 0);
      if (added > 0) logReservation('order_reserve', line, added);
    }
  }

  function stockValues({ units, cost, salePrice, receiptId, purchasePriceKopecks, recordedPurchasePrice, countId, countDeltaUnits, ...entry }) {
    return { ...entry, quantity: units / 100, costPrice: unitCost(cost, units), costTotal: cost / 100,
      ...(salePrice != null && { salePrice }), ...(receiptId && { receiptId }),
      ...(countId && { countId, quantityDelta: countDeltaUnits / 100 }),
      ...(entry.type === 'receipt' && { costTotalKopecks: cost,
        purchasePriceKopecks: verifiedReceiptPurchasePrice({ purchasePriceKopecks, recordedPurchasePrice, units, cost }) }) };
  }

  function getState() {
    return {
      warehouses: statements.warehouses.all(),
      defaultWarehouseId: statements.defaultWarehouse.get().id,
      products: statements.products.all(),
      balances: statements.balances.all().map(({ reserved, ...entry }) => ({
        ...stockValues(entry), reservedQuantity: reserved / 100, availableQuantity: (entry.units - reserved) / 100,
      })),
      movements: [...statements.movements.all().map(stockValues), ...statements.reservationEvents.all().map(({ units, ...entry }) => ({
        ...entry, quantity: units / 100,
      }))].sort((left, right) => right.createdAt.localeCompare(left.createdAt)),
      supplierReturns: supplierReturns(),
    };
  }

  return { getState, getProduct, saveWarehouse, saveProduct, deleteWarehouse, deleteProduct, move, returnToSupplier, countStock,
    supplierReturns, issuedOrderStock, syncOrder };
}
