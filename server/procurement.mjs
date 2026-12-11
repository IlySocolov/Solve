import { randomUUID } from 'node:crypto';
import { RequestError } from './orders.mjs';

const steps = new Map([
  [null, ['ordered', 'received']],
  ['ordered', ['received', 'cancelled']],
  ['received', ['issued', 'cancelled']],
  ['issued', ['cancelled']],
  ['cancelled', ['ordered', 'received']],
]);

const stepFields = {
  ordered: 'procurementOrderedAt',
  received: 'procurementReceivedAt',
  issued: 'procurementIssuedAt',
  cancelled: 'procurementCancelledAt',
};

const fulfillmentBlocks = {
  ordered: 'Поставка ещё не получена. Отметьте получение запчасти, затем выдайте её в работу или отклоните позицию.',
  received: 'Запчасть получена. Нажмите «Выдать в работу» в её строке или отклоните позицию.',
  cancelled: 'Закупка отменена. Возобновите закупку или отклоните позицию.',
};

const changeFields = ['name', 'quantity', 'supplier', 'supplierId', 'procurementEta', 'costPrice', 'price'];

function externalLine(line) {
  return line && !line.stockProductId && ['part', 'consumable'].includes(line.kind);
}

function validateEta(value, action) {
  if (!value) return;
  const parsed = new Date(value + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new RequestError(400, 'Проверьте дату поставки.', undefined, action);
  }
}

export function createProcurement(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS service_procurement_log (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      order_number INTEGER NOT NULL,
      item_id TEXT NOT NULL,
      item_name TEXT NOT NULL,
      status TEXT NOT NULL,
      event TEXT NOT NULL CHECK (event IN ('status', 'updated')),
      supplier TEXT NOT NULL,
      supplier_id TEXT,
      expected_date TEXT,
      quantity REAL NOT NULL,
      purchase_price REAL,
      sale_price REAL NOT NULL,
      actor_id TEXT,
      actor_name TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS service_procurement_log_order ON service_procurement_log (order_id, item_id);
  `);

  const addEntry = db.prepare(`INSERT INTO service_procurement_log
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const list = db.prepare(`SELECT id, order_id AS orderId, order_number AS orderNumber, item_id AS orderItemId,
    item_name AS name, status, event, supplier, supplier_id AS supplierId, expected_date AS expectedDate,
    quantity, purchase_price AS costPrice, sale_price AS salePrice, actor_id AS actorId, actor_name AS actorName,
    created_at AS createdAt
    FROM service_procurement_log ORDER BY rowid DESC LIMIT 1000`);

  function syncOrder(previous, order, now, { actor, requireFulfillment = false, preventNewUnfulfilled = false } = {}) {
    const oldById = new Map((previous?.items ?? []).filter(externalLine).map((line) => [line.id, line]));
    const present = new Set();
    function log(line, status, event) {
      addEntry.run(randomUUID(), order.id, order.number, line.id, line.name, status, event, line.supplier ?? '',
        line.supplierId ?? null, line.procurementEta ?? null, line.quantity, line.costPrice ?? null, line.price,
        actor?.id ?? null, actor?.name ?? null, now);
    }

    order.items = order.items.map((line) => {
      if (!externalLine(line)) return line;
      present.add(line.id);
      const prior = oldById.get(line.id);
      const before = prior?.procurementStatus ?? null;
      const status = order.status === 'cancelled' ? (before ? 'cancelled' : null) : line.procurementStatus ?? null;
      const changedStatus = status !== before;
      const changedDetails = changeFields.some((field) => (line[field] ?? null) !== (prior?.[field] ?? null));
      const action = { field: 'procurement', itemIds: [line.id] };

      validateEta(line.procurementEta, action);
      if (changedStatus && !steps.get(before)?.includes(status)) {
        throw new RequestError(409, 'Проверьте последовательность закупки: заказ, получение, выдача в работу.', undefined, action);
      }
      if (changedStatus && status && status !== 'cancelled') {
        if (line.approval !== 'approved') {
          throw new RequestError(409, 'Сначала согласуйте позицию с клиентом.', undefined,
            { ...action, field: 'approval' });
        }
        if (!line.supplier?.trim()) throw new RequestError(400, 'Укажите поставщика запчасти.', undefined, action);
        if (status === 'ordered' && !line.procurementEta) throw new RequestError(400, 'Укажите дату поставки.', undefined, action);
        if (status === 'issued' && !['in_progress', 'waiting', 'ready'].includes(order.status)) {
          throw new RequestError(409, 'Выдача запчасти доступна после начала работ.', undefined, action);
        }
      }
      if (['received', 'issued'].includes(status) && line.costPrice == null && (changedStatus || prior?.costPrice != null)) {
        throw new RequestError(400, 'Для получения запчасти укажите фактическую цену закупки.', undefined,
          { ...action, field: 'costPrice' });
      }
      if (status !== 'cancelled' && ['received', 'issued'].includes(before) &&
        changeFields.slice(1, 4).some((field) => (line[field] ?? null) !== (prior?.[field] ?? null))) {
        throw new RequestError(409, 'Количество и поставщика полученной запчасти можно поменять после отмены закупки.', undefined, action);
      }
      if (line.approval === 'approved' && Object.hasOwn(fulfillmentBlocks, status)) {
        if (requireFulfillment) throw new RequestError(409, fulfillmentBlocks[status], 'PROCUREMENT_NOT_ISSUED', action);
        const existingBlocker = prior?.approval === 'approved' && Object.hasOwn(fulfillmentBlocks, before) &&
          line.quantity <= prior.quantity;
        if (preventNewUnfulfilled && !existingBlocker) {
          throw new RequestError(409, 'Верните наряд в работу, чтобы оформить закупку. Перед завершением работ получите запчасть и выдайте её в работу.',
            'PROCUREMENT_NOT_ISSUED', action);
        }
      }
      if (!status) return { ...line, procurementStatus: null };

      const timestamps = Object.fromEntries(Object.values(stepFields).flatMap((field) => prior?.[field] ? [[field, prior[field]]] : []));
      if (changedStatus && ['ordered', 'received'].includes(status) && before === 'cancelled') {
        Object.keys(timestamps).forEach((field) => { delete timestamps[field]; });
      }
      if (changedStatus) timestamps[stepFields[status]] = now;
      const saved = { ...line, ...timestamps, procurementStatus: status };
      if (changedStatus || changedDetails) log(saved, status, changedStatus ? 'status' : 'updated');
      return saved;
    });
    for (const line of oldById.values()) {
      if (!present.has(line.id) && line.procurementStatus && line.procurementStatus !== 'cancelled') {
        log(line, 'cancelled', 'status');
      }
    }
  }

  return { syncOrder, list: () => list.all() };
}
