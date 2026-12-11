import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { RequestError, storedOrderStatus } from './orders.mjs';

const editLifetime = 10 * 60 * 1000;
const grantKey = (session, id) => `${session?.editScope ?? ''}${id}`;
const digest = (value) => createHash('sha256').update(value).digest('hex');

function orderRevision(order) {
  return digest(JSON.stringify(order));
}

function matchesGrant(entered, expected) {
  return typeof entered === 'string' && /^[\da-f]{64}$/.test(entered) &&
    timingSafeEqual(Buffer.from(digest(entered), 'hex'), Buffer.from(expected, 'hex'));
}

export function createOrderEditStorage(db, scope) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS service_order_edit_grants (
      key_hash TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL,
      revision TEXT NOT NULL,
      expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS service_order_edit_grants_expiry ON service_order_edit_grants (expires);
  `);
  const find = db.prepare('SELECT token_hash AS tokenHash, revision, expires FROM service_order_edit_grants WHERE key_hash = ?');
  const save = db.prepare(`
    INSERT INTO service_order_edit_grants (key_hash, token_hash, revision, expires) VALUES (?, ?, ?, ?)
    ON CONFLICT(key_hash) DO UPDATE SET token_hash = excluded.token_hash, revision = excluded.revision, expires = excluded.expires
  `);
  const remove = db.prepare('DELETE FROM service_order_edit_grants WHERE key_hash = ?');
  const removeExpired = db.prepare('DELETE FROM service_order_edit_grants WHERE expires <= ?');
  return {
    get(key) {
      const record = find.get(digest(key));
      return record && { ...record, scope };
    },
    set(key, { tokenHash, revision, expires }) {
      save.run(digest(key), tokenHash, revision, expires);
    },
    delete(key) { remove.run(digest(key)); },
    deleteExpired(now) { removeExpired.run(now); },
  };
}

export function createOrderEditGrant(session, order, scope) {
  const now = Date.now();
  if (session.locked || (session.expires != null && session.expires <= now)) {
    throw new RequestError(401, 'Войдите в автосервис.');
  }
  if (order.enterprise !== 'service' || storedOrderStatus(order) !== 'delivered') {
    throw new RequestError(409, 'Редактирование с подтверждением доступно только для выданного наряда.');
  }
  const edits = session.edits;
  if (edits.deleteExpired) edits.deleteExpired(now);
  else {
    for (const [key, access] of edits) if (access.expires <= now) edits.delete(key);
  }
  const editToken = randomBytes(32).toString('hex');
  edits.set(grantKey(session, order.id), {
    tokenHash: digest(editToken),
    scope,
    revision: orderRevision(order),
    expires: Math.min(session.expires ?? Infinity, now + editLifetime),
  });
  return { editToken };
}

export function canEditClosedOrder(session, order, entered, scope) {
  const access = session?.edits?.get(grantKey(session, order.id));
  const now = Date.now();
  return Boolean(access && !session.locked && (session.expires == null || session.expires > now) &&
    access.expires > now && access.scope === scope && matchesGrant(entered, access.tokenHash) &&
    access.revision === orderRevision(order));
}

export function consumeOrderEditGrant(session, id, entered, scope) {
  const key = grantKey(session, id);
  const access = session?.edits?.get(key);
  if (access && access.scope === scope && matchesGrant(entered, access.tokenHash)) session.edits.delete(key);
}
