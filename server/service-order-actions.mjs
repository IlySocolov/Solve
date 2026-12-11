import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { documentProfileGaps } from '../shared/service-document-profile.mjs';
import { optionalText, RequestError, storedDurationMinutes, storedOrderStatus } from './orders.mjs';

const linkLifetime = 7 * 24 * 60 * 60 * 1000;
const documentTypes = new Set(['order', 'request', 'handover', 'act', 'invoice', 'upd']);
const hiddenEvents = new Set(['payment.recorded', 'payment.refunded', 'payment.voided', 'payment.sbp_confirmed']);
const operationalFields = new Set(['status', 'bayId', 'employeeId', 'scheduledAt', 'promisedAt', 'items',
  'receivedAt', 'completedAt', 'deliveredAt', 'notifiedAt', 'inspection', 'diagnosis', 'notes', 'approvalNote', 'waitReason',
  'detailDefects', 'detailPerformers']);

function digest(token) {
  return createHash('sha256').update(token).digest('hex');
}

function approvalItem(item) {
  return { id: item.id, name: item.name, price: item.price, quantity: item.quantity,
    reason: item.approvalReason ?? '', photoId: item.approvalPhotoId ?? null };
}

function activeOrder(order) {
  return !['delivered', 'cancelled'].includes(storedOrderStatus(order));
}

function documentIssues(order, detailing) {
  const completed = ['ready', 'delivered'].includes(storedOrderStatus(order)) && (order.completedAt || order.deliveredAt);
  const hasApprovedItems = order.items.some(({ approval }) => approval === 'approved');
  const waitingForApproval = order.items.some(({ approval }) => approval === 'pending');
  const issues = {};
  if (!completed || !hasApprovedItems || waitingForApproval) {
    const actName = detailing ? 'акта выполненных работ' : 'акта выдачи';
    issues.act = waitingForApproval
      ? 'Перед оформлением акта согласуйте, отклоните или отложите ожидающие позиции.'
      : `Для ${actName} отметьте готовность наряда и добавьте согласованную позицию.`;
  }
  if (!completed || !hasApprovedItems || waitingForApproval || !(order.clientOrganization?.name || order.clientName)) {
    issues.upd = completed && waitingForApproval
      ? 'Перед оформлением УПД согласуйте, отклоните или отложите ожидающие позиции.'
      : 'Для УПД завершите работы, укажите заказчика и добавьте согласованную позицию.';
  }
  return issues;
}

function documentBuyer(party) {
  if (!party) return null;
  const { name, inn, kpp, ogrn, address, phone } = party;
  return { name, inn, kpp, ogrn, address, phone };
}

export function orderActor(session) {
  const account = session?.account;
  return { id: account?.id ?? account?.login ?? null, name: account?.name ?? account?.fullName ?? account?.login ?? 'Администратор' };
}

function lineDiff(before, after) {
  const prior = new Map((before ?? []).map((item) => [item.id, item]));
  const next = new Map(after.map((item) => [item.id, item]));
  const result = [];
  for (const id of new Set([...prior.keys(), ...next.keys()])) {
    const fields = ['name', 'price', 'quantity', 'approval', 'employeeId', 'pieceworkAccrued', 'procurementStatus'];
    const summary = (item) => item ? {
      ...Object.fromEntries(fields.map((field) => [field, item[field] ?? null])),
      ...((item.kind ?? 'service') === 'service' && { duration: storedDurationMinutes(item.duration) }),
    } : null;
    const from = summary(prior.get(id));
    const to = summary(next.get(id));
    if (JSON.stringify(from) !== JSON.stringify(to)) result.push({ id, from, to });
  }
  return result;
}

function historyDetail(data, canViewFinancials) {
  if (canViewFinancials) return data;
  const { changed, lines, actor, status, previousStatus, schedule, ...details } = data;
  const operational = (line) => line && {
    name: line.name, price: line.price, quantity: line.quantity, duration: line.duration, approval: line.approval,
    employeeId: line.employeeId, procurementStatus: line.procurementStatus,
  };
  return {
    actor, status, previousStatus, schedule,
    changed: changed?.filter((field) => operationalFields.has(field)),
    lines: lines?.map(({ id, from, to }) => ({ id, from: operational(from), to: operational(to) }))
      .filter(({ from, to }) => JSON.stringify(from) !== JSON.stringify(to)),
    stage: details.stage, documentType: details.documentType, decision: details.decision,
  };
}

export function createServiceOrderActions(db, { detailing = false } = {}) {
  db.exec(`
    CREATE INDEX IF NOT EXISTS order_audit_by_entity ON audit_log (enterprise, entity_id);
    CREATE TABLE IF NOT EXISTS service_document_versions (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, type TEXT NOT NULL, created_at TEXT NOT NULL, snapshot TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS service_document_versions_order ON service_document_versions (order_id);
    CREATE TABLE IF NOT EXISTS service_approval_links (
      token_hash TEXT PRIMARY KEY, order_id TEXT NOT NULL, expires_at TEXT NOT NULL, items TEXT NOT NULL,
      responses TEXT NOT NULL DEFAULT '{}', revoked INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS service_approval_order ON service_approval_links (order_id);
    CREATE TABLE IF NOT EXISTS service_assignment_notices (
      id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, order_id TEXT NOT NULL, order_number INTEGER NOT NULL,
      created_at TEXT NOT NULL, read_at TEXT
    );
    CREATE INDEX IF NOT EXISTS service_assignment_by_employee ON service_assignment_notices (employee_id);
    DROP INDEX IF EXISTS service_assignment_employee;
    CREATE TABLE IF NOT EXISTS service_assignment_reads (
      notice_id TEXT NOT NULL, account_id TEXT NOT NULL, read_at TEXT NOT NULL,
      PRIMARY KEY (notice_id, account_id)
    );
    CREATE TABLE IF NOT EXISTS service_approval_notices (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, order_number INTEGER NOT NULL, item_id TEXT NOT NULL,
      item_name TEXT NOT NULL, decision TEXT NOT NULL CHECK (decision IN ('approved', 'declined')),
      decision_source TEXT NOT NULL CHECK (decision_source IN ('client', 'staff')), decision_by TEXT NOT NULL,
      created_at TEXT NOT NULL, UNIQUE (order_id, item_id, created_at)
    );
    CREATE INDEX IF NOT EXISTS service_approval_notices_latest ON service_approval_notices (created_at DESC, id DESC);
    CREATE TABLE IF NOT EXISTS service_approval_notice_reads (
      notice_id TEXT NOT NULL REFERENCES service_approval_notices(id), account_id TEXT NOT NULL, read_at TEXT NOT NULL,
      PRIMARY KEY (notice_id, account_id)
    );
  `);
  const auditRows = db.prepare(`SELECT rowid AS id, event_at AS createdAt, event, details FROM audit_log
    WHERE enterprise = 'service' AND entity_id = ? ORDER BY rowid DESC LIMIT 250`);
  const addDocument = db.prepare('INSERT INTO service_document_versions VALUES (?, ?, ?, ?, ?)');
  const documentRows = db.prepare(`SELECT id, type, created_at AS createdAt, snapshot FROM service_document_versions
    WHERE order_id = ? ORDER BY rowid DESC`);
  const documentPhoto = db.prepare(`SELECT 1 FROM service_document_versions AS document
    JOIN json_each(document.snapshot, '$.order.detailDefects') AS defect
    JOIN json_each(defect.value, '$.photoIds') AS photo
    WHERE document.order_id = ? AND photo.value = ? LIMIT 1`);
  const findLink = db.prepare('SELECT * FROM service_approval_links WHERE token_hash = ?');
  const addLink = db.prepare(`INSERT INTO service_approval_links (token_hash, order_id, expires_at, items) VALUES (?, ?, ?, ?)`);
  const revokeLinks = db.prepare('UPDATE service_approval_links SET revoked = 1 WHERE order_id = ? AND revoked = 0');
  const respond = db.prepare('UPDATE service_approval_links SET responses = ? WHERE token_hash = ?');
  const addAssignment = db.prepare('INSERT INTO service_assignment_notices VALUES (?, ?, ?, ?, ?, NULL)');
  const assignmentFields = `n.id, n.order_id AS orderId, n.order_number AS orderNumber, n.created_at AS createdAt,
    coalesce(r.read_at, n.read_at) AS readAt`;
  const assignmentRows = `FROM service_assignment_notices n
    JOIN orders o ON o.enterprise = 'service' AND o.id = n.order_id
    LEFT JOIN service_assignment_reads r ON r.notice_id = n.id AND r.account_id = ?`;
  const recentAssignments = 'WHERE n.employee_id = ? ORDER BY n.rowid DESC LIMIT 60';
  const assignments = db.prepare(`SELECT ${assignmentFields} ${assignmentRows} ${recentAssignments}`);
  const photoAssignments = db.prepare(`SELECT ${assignmentFields}, o.document ${assignmentRows}
    ${recentAssignments}`);
  const readAssignment = db.prepare(`INSERT OR IGNORE INTO service_assignment_reads (notice_id, account_id, read_at)
    SELECT id, ?, ? FROM service_assignment_notices WHERE id = ? AND employee_id = ?`);
  const addApprovalNotice = db.prepare(`INSERT INTO service_approval_notices
    (id, order_id, order_number, item_id, item_name, decision, decision_source, decision_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (order_id, item_id, created_at) DO NOTHING`);
  const approvalNotices = db.prepare(`SELECT n.id, n.order_id AS orderId, n.order_number AS orderNumber,
    n.item_id AS itemId, n.item_name AS itemName, n.decision, n.decision_source AS decisionSource, n.decision_by AS decisionBy,
    n.created_at AS createdAt, r.read_at AS readAt FROM service_approval_notices n
    JOIN orders o ON o.enterprise = 'service' AND o.id = n.order_id
    LEFT JOIN service_approval_notice_reads r ON r.notice_id = n.id AND r.account_id = ?
    ORDER BY n.created_at DESC, n.id DESC LIMIT 150`);
  const readApprovalNotice = db.prepare(`INSERT OR IGNORE INTO service_approval_notice_reads (notice_id, account_id, read_at)
    SELECT id, ?, ? FROM service_approval_notices WHERE id = ?`);

  function previewDocument(order, profile, parts, invoiceOrganization = order.clientOrganization) {
    const fields = ['id', 'number', 'enterprise', 'status', 'createdAt', 'updatedAt', 'scheduledAt', 'receivedAt',
      'promisedAt', 'completedAt', 'deliveredAt', 'plate', 'vehicle', 'productionYear', 'clientName', 'phone', 'vin', 'mileage',
      'notes', 'inspection', 'intakeEquipment', 'diagnosis', 'total', 'paid', 'discount', 'discountMode', 'discountValue', 'issuerCompanyId', 'detailDefects'];
    if (!detailing) fields.push('urgentRecommendations', 'recommendations', 'inspectionChecklist');
    const shown = Object.fromEntries(fields.map((field) => [field, order[field]]));
    if (order.clientOrganization) shown.clientOrganization = documentBuyer(order.clientOrganization);
    const items = order.items.filter(({ approval }) => approval === 'approved').map((item) => ({
      id: item.id, name: item.name, approval: item.approval, kind: item.kind, price: item.price, quantity: item.quantity,
      bodyPartId: item.bodyPartId, stockProductId: item.stockProductId, stockWarehouseId: item.stockWarehouseId, stockUnit: item.stockUnit,
    }));
    const snapshot = { order: { ...shown, items }, profile, parts, layoutVersion: 1 };
    const issues = documentIssues(order, detailing);
    const revision = digest(JSON.stringify({ snapshot, issues }));
    const buyer = documentBuyer(invoiceOrganization);
    const issue = order.organizationId && !buyer?.name
      ? 'Выберите действующую организацию заказчика в наряде и сохраните изменения.' : null;
    const invoice = { buyer, issue, revision: digest(JSON.stringify({ revision, buyer, issue })) };
    return { ...snapshot, issues, revision, invoice };
  }

  function issueDocument(order, type, date, actor, profile, parts, { expectedUpdatedAt, previewRevision, invoiceOrganization } = {}) {
    if (!documentTypes.has(type)) throw new RequestError(400, 'Выберите документ наряда.');
    const { revision, issues, invoice, ...content } = previewDocument(order, profile, parts, invoiceOrganization);
    const isInvoice = type === 'invoice';
    if ((expectedUpdatedAt !== undefined && expectedUpdatedAt !== order.updatedAt) ||
      (previewRevision !== undefined && previewRevision !== revision && (!isInvoice || previewRevision !== invoice.revision))) {
      throw new RequestError(409, 'Данные документа изменились. Обновите предпросмотр перед сохранением.', 'SERVICE_DOCUMENT_PREVIEW_CHANGED');
    }
    if (!profile) throw new RequestError(409, 'Выберите компанию-исполнителя в заказ-наряде.', 'SERVICE_DOCUMENT_COMPANY_REQUIRED');
    const gaps = documentProfileGaps(profile, type);
    if (gaps.length) {
      const fields = gaps.map(({ label }) => `«${label}»`).join(', ');
      throw new RequestError(409, `Заполните поля ${fields} в реквизитах предприятия.`, 'SERVICE_DOCUMENT_PROFILE_REQUIRED');
    }
    if (issues[type]) throw new RequestError(409, issues[type], type === 'act' ? 'SERVICE_DOCUMENT_ACT_BLOCKED' : undefined);
    if (isInvoice && invoice.issue) throw new RequestError(409, invoice.issue, 'SERVICE_INVOICE_CUSTOMER_REQUIRED');
    if (isInvoice) {
      if (invoice.buyer) content.order.clientOrganization = invoice.buyer;
      else delete content.order.clientOrganization;
    }
    const snapshot = { ...content, actor };
    const result = { id: randomUUID(), type, createdAt: date, ...snapshot };
    addDocument.run(result.id, order.id, type, date, JSON.stringify(snapshot));
    return result;
  }

  function issueLink(order, now) {
    const items = order.items.filter(({ approval }) => approval === 'pending').map(approvalItem);
    if (!activeOrder(order) || !items.length) throw new RequestError(409, 'В открытом наряде должны быть позиции, ожидающие согласования.');
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.parse(now) + linkLifetime).toISOString();
    revokeLinks.run(order.id);
    addLink.run(digest(token), order.id, expiresAt, JSON.stringify(items));
    return { token, expiresAt, count: items.length };
  }

  function getLink(token, now, getOrder) {
    const stored = typeof token === 'string' && /^[\w-]{43}$/.test(token) ? findLink.get(digest(token)) : null;
    if (!stored || stored.revoked || stored.expires_at <= now) throw new RequestError(404, 'Ссылка недействительна или истекла.');
    const order = getOrder(stored.order_id);
    const responses = JSON.parse(stored.responses);
    const items = JSON.parse(stored.items).map((item) => {
      const current = order.items.find(({ id }) => id === item.id);
      const matches = current && JSON.stringify(approvalItem(current)) === JSON.stringify(item);
      const status = matches && activeOrder(order) && current.approval === 'pending' ? 'pending'
        : matches && responses[item.id] === current.approval ? responses[item.id] : 'unavailable';
      return { ...item, status, photoId: status === 'unavailable' ? null : item.photoId };
    });
    return { stored, order, responses, items };
  }

  return {
    issueDocument, previewDocument, issueLink,
    hasDocumentPhoto: (orderId, photoId) => Boolean(documentPhoto.get(orderId, photoId)),
    revokeOrderLinks: (orderId) => revokeLinks.run(orderId),
    documents(orderId) {
      return documentRows.all(orderId).map(({ snapshot, ...row }) => ({ ...row, ...JSON.parse(snapshot) }));
    },
    history(orderId, canViewFinancials) {
      return auditRows.all(orderId).filter(({ event }) => canViewFinancials || !hiddenEvents.has(event))
        .map(({ details, ...row }) => ({ ...row, details: historyDetail(JSON.parse(details), canViewFinancials) }));
    },
    auditChanges: (previous, order) => ({
      schedule: ['scheduledAt', 'promisedAt', 'bayId', 'employeeId'].flatMap((field) => {
        const from = previous?.[field] ?? null;
        const to = order[field] ?? null;
        return from === to ? [] : [{ field, from, to }];
      }),
      lines: lineDiff(previous?.items, order.items),
    }),
    notifyAssignments(previous, order, now) {
      if (!activeOrder(order)) return;
      const assigned = (record) => new Set([
        record?.employeeId,
        ...(record?.detailPerformers ?? []).map(({ employeeId }) => employeeId),
        ...(record?.items ?? []).map(({ employeeId }) => employeeId),
      ].filter(Boolean));
      const prior = assigned(previous);
      for (const employeeId of assigned(order)) {
        if (!prior.has(employeeId)) addAssignment.run(randomUUID(), employeeId, order.id, order.number, now);
      }
    },
    assignments: (employeeId, accountId, withOrders) => (withOrders ? photoAssignments : assignments).all(accountId, employeeId),
    readAssignments(employeeId, accountId, ids, now) {
      for (const id of ids) readAssignment.run(accountId, now, id, employeeId);
    },
    recordApprovalDecision(order, item, previous, { now, actor, source }) {
      const changed = previous?.approval !== item.approval;
      const confirmed = item.approval === 'approved' && (
        (changed && ['pending', 'declined', 'deferred'].includes(previous?.approval))
        || (item.approvalReason && item.approvedAt && !previous?.approvedAt)
        || (previous?.approval === 'approved' && item.approvedAt && item.approvedAt !== previous.approvedAt && !item.decisionAt)
      );
      const declined = item.approval === 'declined' && changed;
      if (confirmed || declined || (changed && previous?.approval === 'pending')) {
        Object.assign(item, { decisionAt: now, decisionBy: actor.name, decisionSource: source });
      }
      if (!confirmed && !declined) return;
      addApprovalNotice.run(`approval-${randomUUID()}`, order.id, order.number, item.id, item.name, item.approval,
        item.decisionSource, item.decisionBy, item.decisionAt);
    },
    approvalNotices(accountId) {
      return approvalNotices.all(accountId).map((entry) => ({
        ...entry, kind: 'approval',
        title: entry.decision === 'approved' ? 'Допработа согласована' : 'Допработа отклонена',
        message: `${entry.itemName} · Наряд № ${entry.orderNumber}`,
      }));
    },
    readApprovalNotices(accountId, ids, now) {
      for (const id of ids) readApprovalNotice.run(accountId, now, id);
    },
    approval(input, action, now, getOrder, updateOrder, photos) {
      const { stored, items, responses, order } = getLink(input.token, now, getOrder);
      if (action === 'photo') {
        const photoId = items.find((item) => item.id === input.itemId)?.photoId;
        if (!photoId) throw new RequestError(404, 'Фото недоступно.');
        return photos.get(order.id, photoId);
      }
      if (action === 'respond') {
        const id = optionalText(input.itemId, 'позиция', 100);
        const selected = items.find((item) => item.id === id);
        const decision = input.decision;
        if (!['approved', 'declined'].includes(decision)) throw new RequestError(400, 'Выберите решение по позиции.');
        if (!selected || selected.status !== 'pending') {
          if (selected?.status !== decision || responses[id] !== decision) throw new RequestError(409, 'Позиция изменилась. Запросите у сервиса новую смету.');
        } else {
          updateOrder(order.id, order.items.map((item) => item.id === id
            ? { ...item, approval: decision, approvedBy: decision === 'approved' ? 'Клиент по ссылке' : '' } : item));
          respond.run(JSON.stringify({ ...responses, [id]: decision }), stored.token_hash);
          selected.status = decision;
        }
      }
      return { orderNumber: order.number, expiresAt: stored.expires_at,
        items: items.map(({ photoId, ...item }) => ({ ...item, hasPhoto: Boolean(photoId) })) };
    },
  };
}
