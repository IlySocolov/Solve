import { washWorkMinutes } from '../shared/wash-booking.mjs';
import { createWorkspaceRevision } from './notification-stream.mjs';
import { RequestError, storedOrderStatus } from './orders.mjs';
import { estimateWashOrderEarnings } from './service-motivation-accruals.mjs';
import { washVehiclePhotoBucket } from './wash-vehicle-photo.mjs';

const activeStatuses = ['scheduled', 'queued', 'in_progress', 'waiting', 'ready'];
const closedPageSize = 30;
const moscowDay = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Europe/Moscow' });
const moscowTime = new Intl.DateTimeFormat('ru-RU', {
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Moscow',
});

function accrual(entry, plate = '', orderId) {
  const date = new Date(entry.stamp);
  if (!Number.isFinite(date.getTime()) || !Number.isFinite(entry.amount)) return null;
  return {
    id: entry.id, date: moscowDay.format(date), time: moscowTime.format(date),
    name: entry.name, plate, amount: entry.amount, ...(orderId && { orderId }),
  };
}

function assignedServices(order, employeeId) {
  return (order.items ?? []).filter((line) => {
    if (line.stockProductId || line.kind === 'part' || line.kind === 'consumable' ||
        (line.approval && line.approval !== 'approved')) return false;
    return (line.employeeId === undefined ? order.employeeId : line.employeeId) === employeeId;
  });
}

const ownAccrual = `EXISTS (
  SELECT 1 FROM json_each(orders.document, '$.motivationAccruals') AS entry
  WHERE json_extract(entry.value, '$.employeeId') = :employeeId
)`;
const closedAt = `COALESCE(NULLIF(json_extract(document, '$.deliveredAt'), ''),
  NULLIF(json_extract(document, '$.completedAt'), ''), NULLIF(json_extract(document, '$.updatedAt'), ''),
  json_extract(document, '$.createdAt'), '')`;

export function createWashLive(db, employeeProfile, washBoxes, orderPhotos, staffGroups = () => []) {
  const washRevision = createWorkspaceRevision(db);
  const candidates = db.prepare(`
    SELECT document FROM orders
    WHERE enterprise = 'wash' AND (
      json_extract(document, '$.status') IN (${activeStatuses.map((status) => "'" + status + "'").join(', ')})
      OR ${ownAccrual}
    ) ORDER BY number DESC
  `);
  const closedCandidates = db.prepare(`
    SELECT document, number, ${closedAt} AS closedAt FROM orders
    WHERE enterprise = 'wash'
      AND (:date IS NULL OR ${closedAt} < :date OR (${closedAt} = :date AND number < :before))
      AND json_extract(document, '$.status') IS NOT 'cancelled'
      AND (json_extract(document, '$.status') IN ('delivered', 'closed')
        OR COALESCE(json_extract(document, '$.deliveredAt'), '') <> '')
      AND (${ownAccrual}
        OR EXISTS (
          SELECT 1 FROM json_each(orders.document, '$.postDeliveryEmployeeIds') AS worker WHERE worker.value = :employeeId
        )
        OR EXISTS (
          SELECT 1 FROM json_each(orders.document, '$.items') AS item
          WHERE json_extract(item.value, '$.stockProductId') IS NULL
            AND COALESCE(json_extract(item.value, '$.kind'), '') NOT IN ('part', 'consumable')
            AND COALESCE(json_extract(item.value, '$.approval'), '') IN ('', 'approved')
            AND CASE WHEN json_type(item.value, '$.employeeId') IS NULL THEN json_extract(document, '$.employeeId')
              ELSE json_extract(item.value, '$.employeeId') END = :employeeId
        )
      ) ORDER BY closedAt DESC, number DESC LIMIT ${closedPageSize + 1}
  `);
  const byId = db.prepare("SELECT document FROM orders WHERE enterprise = 'wash' AND id = ?");
  const monthly = db.prepare(`
    SELECT id, name, stamp, amount_cents / 100.0 AS amount FROM wash_motivation_month_accruals
    WHERE employee_id = ?
  `);
  const cache = new Map();
  let cachedRevision;

  function activeEmployee(employeeId) {
    const employee = employeeId && employeeProfile(employeeId);
    if (!employee || employee.dismissedAt) throw new RequestError(403, 'Доступ к кабинету исполнителя ограничен.');
    return employee;
  }

  function staffOrderAccess(order, employeeId) {
    const status = storedOrderStatus(order);
    if (status !== 'delivered' && !activeStatuses.includes(status)) return null;
    const services = assignedServices(order, employeeId);
    const formerAssignment = status === 'delivered' && order.postDeliveryEmployeeIds?.includes(employeeId);
    const ledger = (order.motivationAccruals ?? []).filter((entry) => entry.employeeId === employeeId && Number.isFinite(entry.amount));
    if (!services.length && !formerAssignment && !(status === 'delivered' && ledger.length)) return null;
    return { status, services, ledger, mayReadPhoto: services.length > 0 || Boolean(formerAssignment) };
  }

  function existingPhotoId(order) {
    const id = order.washVehiclePhotoId;
    if (typeof id === 'string' && id && orderPhotos?.hasPhoto(washVehiclePhotoBucket(order.id), id)) return id;
    return undefined;
  }

  function washStaffOrderPhotoId(employeeId, orderId) {
    activeEmployee(employeeId);
    const row = byId.get(orderId);
    if (!row) return undefined;
    const order = JSON.parse(row.document);
    if (staffOrderAccess(order, employeeId)?.mayReadPhoto) return existingPhotoId(order);
    return undefined;
  }

  function orderProjection(order, access, employee, bays, schemes) {
    const { status, services, ledger, mayReadPhoto } = access;
    const photoId = mayReadPhoto && existingPhotoId(order);
    const actual = ledger.length ? ledger.reduce((sum, entry) => sum + Math.round(entry.amount * 100), 0) / 100 : undefined;
    const earnings = actual ?? (status === 'delivered' ? undefined : estimateWashOrderEarnings(order, employee, schemes));
    return {
      id: order.id, number: order.number, plate: order.plate ?? '', vehicle: order.vehicle ?? '',
      bay: bays.get(order.bayId) ?? '', status, scheduledAt: order.scheduledAt ?? null,
      startedAt: order.startedAt ?? null, completedAt: order.completedAt ?? order.deliveredAt ?? null,
      minutes: washWorkMinutes(order.items),
      items: services.map(({ id, name, quantity, duration }) => ({ id, name, quantity: quantity ?? 1, minutes: duration ?? 0 })),
      ...(photoId && { washVehiclePhotoId: photoId }),
      ...(earnings !== undefined && { earningsAmount: earnings, ...(actual === undefined && { earningsExpected: true }) }),
    };
  }

  const bayNames = () => new Map(washBoxes().map(({ id, name }) => [id, name]));
  const schemesById = () => new Map(staffGroups().filter(({ kind }) => kind === 'motivation').map((group) => [group.id, group]));

  function closedPage(employee, bays, [date, before] = [null, 0]) {
    const rows = closedCandidates.all({ employeeId: employee.id, date, before });
    const page = rows.slice(0, closedPageSize);
    const orders = page.flatMap(({ document }) => {
      const order = JSON.parse(document);
      const access = staffOrderAccess(order, employee.id);
      return access ? [orderProjection(order, access, employee, bays)] : [];
    });
    const oldest = page.at(-1);
    return { orders, ...(rows.length > closedPageSize && { completedBefore: JSON.stringify([oldest.closedAt, oldest.number]) }) };
  }

  function washStaffCompletedOrders(employeeId, before) {
    return closedPage(activeEmployee(employeeId), bayNames(), before);
  }

  function washStaffOrder(employeeId, orderId) {
    const employee = activeEmployee(employeeId);
    const row = byId.get(orderId);
    if (!row) throw new RequestError(404, 'Заказ не найден.');
    const order = JSON.parse(row.document);
    const access = staffOrderAccess(order, employeeId);
    if (!access) throw new RequestError(404, 'Заказ не найден.');
    return { order: orderProjection(order, access, employee, bayNames(), schemesById()) };
  }

  function washStaffSnapshot(employeeId) {
    const employee = activeEmployee(employeeId);
    const { revision } = washRevision();
    if (cachedRevision !== revision) {
      cache.clear();
      cachedRevision = revision;
    }
    if (cache.has(employeeId)) return cache.get(employeeId);

    const bays = bayNames();
    const schemes = schemesById();
    const orders = [];
    const accruals = monthly.all(employeeId).map((entry) => accrual(entry)).filter(Boolean);
    for (const { document } of candidates.iterate({ employeeId })) {
      const order = JSON.parse(document);
      const access = staffOrderAccess(order, employeeId);
      for (const entry of order.motivationAccruals ?? []) {
        if (entry.employeeId !== employeeId) continue;
        const row = accrual(entry, order.plate ?? '', access && order.id);
        if (row) accruals.push(row);
      }
      if (access && access.status !== 'delivered') orders.push(orderProjection(order, access, employee, bays, schemes));
    }
    const completed = closedPage(employee, bays);
    accruals.sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time) || a.id.localeCompare(b.id));
    const snapshot = {
      employee: { id: employee.id, name: employee.name, position: employee.position ?? '' },
      orders: [...orders, ...completed.orders], accruals,
      ...(completed.completedBefore !== undefined && { completedBefore: completed.completedBefore }),
    };
    if (cache.size >= 32) cache.delete(cache.keys().next().value);
    cache.set(employeeId, snapshot);
    return snapshot;
  }

  return { washRevision, washStaffSnapshot, washStaffOrder, washStaffCompletedOrders, washStaffOrderPhotoId };
}
