import { createHash } from 'node:crypto';
import { parseCalendarTime } from '../shared/calendar-time.mjs';
import { withoutDetailingPhoto } from '../shared/detailing-intake.mjs';
import { normalizeOrderDraft } from '../shared/order-draft.mjs';
import { optionalText, RequestError } from './orders.mjs';

const uuidPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

function uuid(value, label) {
  if (typeof value !== 'string' || !uuidPattern.test(value)) throw new RequestError(400, `Проверьте ${label}.`);
  return value.toLowerCase();
}

export function offlineAccount(session, expectedId) {
  const { id, login } = session?.account ?? {};
  if (expectedId !== undefined && (typeof expectedId !== 'string' || expectedId !== (id ?? login))) {
    throw new RequestError(403, 'Операция сохранена под другой учётной записью.', 'OFFLINE_ACCOUNT_CHANGED');
  }
  if (typeof id === 'string' && id) return `account:${id}`;
  if (typeof login === 'string' && login) return `local:${login}`;
  throw new RequestError(401, 'Войдите в CRM.');
}

export function offlineOperation(input, action) {
  if (!Object.hasOwn(input, 'offlineOperationId')) return null;
  const { offlineOperationId, ...payload } = input;
  delete payload.offlineUserId;
  if (action.startsWith('photo:') || action.startsWith('draft-photo:')) delete payload.previewBase64;
  const id = uuid(offlineOperationId, 'идентификатор операции');
  let serialized;
  try {
    serialized = JSON.stringify(payload, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]])) : value);
  } catch {
    throw new RequestError(400, 'Проверьте данные операции.');
  }
  return { id, action, fingerprint: createHash('sha256').update(serialized).digest('hex') };
}

function orderIdOrNull(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^[\w-]{1,100}$/.test(value)) throw new RequestError(400, 'Проверьте номер наряда для черновика.');
  return value;
}

function draftInput(input) {
  const draft = {
    id: uuid(input.id, 'идентификатор черновика'), orderId: orderIdOrNull(input.orderId),
    recordVersion: optionalText(input.recordVersion, 'версию наряда', 100) || null,
    form: normalizeOrderDraft(input.form, { strict: true }),
  };
  const time = parseCalendarTime(input.savedAt, { requireTime: true });
  if (!Number.isFinite(time)) throw new RequestError(400, 'Проверьте время сохранения черновика.');
  if (!draft.form) throw new RequestError(400, 'Проверьте данные черновика.');
  return { ...draft, savedAt: new Date(time).toISOString() };
}

function dto({ form, ...row }) {
  return { ...row, form: normalizeOrderDraft(JSON.parse(form)) };
}

function discardedDraftError() {
  return new RequestError(409, 'Этот черновик уже удалён.', 'OFFLINE_DRAFT_DISCARDED');
}

export function draftPhotoBucket(accountId, draftId) {
  const id = uuid(draftId, 'идентификатор черновика');
  return `draft:${createHash('sha256').update(JSON.stringify([accountId, id])).digest('hex')}`;
}

export function createOfflineOperations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS service_offline_operations (
      account_id TEXT NOT NULL, id TEXT NOT NULL, action TEXT NOT NULL, fingerprint TEXT NOT NULL,
      result TEXT, PRIMARY KEY (account_id, id)
    );
    CREATE INDEX IF NOT EXISTS service_offline_operations_action ON service_offline_operations (account_id, action);
    CREATE TABLE IF NOT EXISTS service_order_drafts (
      account_id TEXT NOT NULL, id TEXT NOT NULL, order_id TEXT, record_version TEXT,
      saved_at TEXT NOT NULL, form TEXT NOT NULL, deleted_at TEXT,
      PRIMARY KEY (account_id, id)
    );
    CREATE INDEX IF NOT EXISTS service_order_drafts_account_order ON service_order_drafts (account_id, order_id, saved_at DESC, id)
      WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS service_order_drafts_order ON service_order_drafts (order_id)
      WHERE deleted_at IS NULL AND order_id IS NOT NULL;
  `);
  const getOperation = db.prepare('SELECT action, fingerprint, result FROM service_offline_operations WHERE account_id = ? AND id = ?');
  const insertOperation = db.prepare('INSERT INTO service_offline_operations (account_id, id, action, fingerprint, result) VALUES (?, ?, ?, ?, ?)');
  const clearDraftResults = db.prepare('UPDATE service_offline_operations SET result = NULL WHERE account_id = ? AND action = ?');
  const fields = 'id, order_id AS orderId, record_version AS recordVersion, saved_at AS savedAt, form';
  const allDrafts = db.prepare(`SELECT ${fields} FROM service_order_drafts WHERE account_id = ? AND deleted_at IS NULL ORDER BY saved_at DESC, id`);
  const orderDrafts = db.prepare(`SELECT ${fields} FROM service_order_drafts
    WHERE account_id = ? AND order_id IS ? AND deleted_at IS NULL ORDER BY saved_at DESC, id`);
  const orderDraftIds = db.prepare(`SELECT account_id AS accountId, id FROM service_order_drafts
    WHERE order_id = ? AND deleted_at IS NULL`);
  const findDraft = db.prepare(`SELECT ${fields}, deleted_at AS deletedAt FROM service_order_drafts WHERE account_id = ? AND id = ?`);
  const putDraft = db.prepare(`INSERT INTO service_order_drafts (account_id, id, order_id, record_version, saved_at, form)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (account_id, id) DO UPDATE SET
      order_id = excluded.order_id, record_version = excluded.record_version, saved_at = excluded.saved_at, form = excluded.form`);
  const markDraftDiscarded = db.prepare(`INSERT INTO service_order_drafts (account_id, id, saved_at, form, deleted_at)
    VALUES (?, ?, ?, '{}', ?) ON CONFLICT (account_id, id) DO UPDATE SET
      deleted_at = coalesce(deleted_at, excluded.deleted_at), form = '{}', order_id = NULL, record_version = NULL`);

  // Run inside the same transaction as the business write so neither can commit on its own.
  function replay(accountId, operation, run) {
    if (!operation) return run();
    const { id, action, fingerprint } = operation;
    const previous = getOperation.get(accountId, id);
    if (previous) {
      if (previous.action !== action || previous.fingerprint !== fingerprint) {
        throw new RequestError(409, 'Эта операция уже отправлена с другими данными.', 'OFFLINE_OPERATION_CONFLICT');
      }
      if (previous.result === null) throw discardedDraftError();
      return JSON.parse(previous.result);
    }
    const result = run();
    insertOperation.run(accountId, id, action, fingerprint, JSON.stringify(result));
    return result;
  }

  function discardDraft(accountId, draftId, now) {
    const id = uuid(draftId, 'идентификатор черновика');
    markDraftDiscarded.run(accountId, id, now, now);
    clearDraftResults.run(accountId, `draft:${id}`);
    clearDraftResults.run(accountId, `draft-photo:${id}`);
    return { ok: true };
  }

  function activeDraft(accountId, draftId) {
    const id = uuid(draftId, 'идентификатор черновика');
    const row = findDraft.get(accountId, id);
    if (!row) throw new RequestError(404, 'Черновик не найден.');
    if (row.deletedAt) throw discardedDraftError();
    return row;
  }

  return {
    replay,
    draftInput,
    listDrafts(accountId, orderId) {
      return (orderId == null ? allDrafts.all(accountId) : orderDrafts.all(accountId, orderIdOrNull(orderId))).map(dto);
    },
    requireDraft(accountId, draftId) {
      const { id, orderId } = activeDraft(accountId, draftId);
      return { id, orderId };
    },
    unlinkDraftPhoto(accountId, draftId, photoId, now) {
      const row = activeDraft(accountId, draftId);
      const form = JSON.parse(row.form);
      const detailDefects = withoutDetailingPhoto(form.detailDefects, photoId);
      if (detailDefects === form.detailDefects) return;
      const stamp = new Date(Math.max(Date.parse(now), Date.parse(row.savedAt) + 1)).toISOString();
      putDraft.run(accountId, row.id, row.orderId, row.recordVersion, stamp, JSON.stringify({ ...form, detailDefects }));
    },
    saveDraft(accountId, draft) {
      const previous = findDraft.get(accountId, draft.id);
      if (previous?.deletedAt) throw discardedDraftError();
      let form;
      try {
        form = JSON.stringify(draft.form);
      } catch {
        throw new RequestError(400, 'Проверьте данные черновика.');
      }
      if (previous && (draft.savedAt < previous.savedAt || (draft.savedAt === previous.savedAt
          && (form !== previous.form || draft.orderId !== previous.orderId || draft.recordVersion !== previous.recordVersion)))) {
        throw new RequestError(409, 'Сохранена более свежая версия черновика.', 'OFFLINE_DRAFT_NEWER');
      }
      putDraft.run(accountId, draft.id, draft.orderId, draft.recordVersion, draft.savedAt, form);
      return draft;
    },
    discardDraft,
    discardOrderDrafts(orderId, now) {
      return orderDraftIds.all(orderId).map(({ accountId, id }) => {
        discardDraft(accountId, id, now);
        return draftPhotoBucket(accountId, id);
      });
    },
  };
}
