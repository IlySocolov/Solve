import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { RequestError } from './orders.mjs';

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const devicePattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
export const terminalSellerInn = /^(?:\d{10}|\d{12})$/;
const heartbeatLifetime = 20_000;
const heartbeatWriteInterval = 5_000;
const hash = (token) => createHash('sha256').update(token).digest();

export function terminalDeviceToken(header) {
  return /^Bearer ([A-Za-z0-9_-]{43})$/.exec(header ?? '')?.[1];
}

export function createBranchTerminalConnection(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS branch_terminal_connection (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    token_hash BLOB NOT NULL,
    device_id TEXT,
    last_seen INTEGER,
    seller_inn TEXT
  )`);
  const get = db.prepare('SELECT token_hash AS tokenHash, device_id AS deviceId, last_seen AS lastSeen, seller_inn AS sellerInn FROM branch_terminal_connection WHERE id = 1');
  const replace = db.prepare(`INSERT INTO branch_terminal_connection(id, token_hash) VALUES (1, ?)
    ON CONFLICT(id) DO UPDATE SET token_hash = excluded.token_hash, device_id = NULL, last_seen = NULL, seller_inn = NULL`);
  const remove = db.prepare('DELETE FROM branch_terminal_connection WHERE id = 1');
  const bind = db.prepare('UPDATE branch_terminal_connection SET device_id = ? WHERE id = 1 AND device_id IS NULL');
  const update = db.prepare('UPDATE branch_terminal_connection SET last_seen = ?, seller_inn = ? WHERE id = 1');

  function state(now = Date.now()) {
    const connection = get.get();
    const connected = connection?.lastSeen != null && now - connection.lastSeen < heartbeatLifetime;
    return { configured: Boolean(connection), connected, ready: Boolean(connected && connection.sellerInn),
      lastSeenAt: connection?.lastSeen != null ? new Date(connection.lastSeen).toISOString() : null,
      sellerInn: connected ? connection.sellerInn : null };
  }

  function pair() {
    const token = randomBytes(32).toString('base64url');
    replace.run(hash(token));
    return token;
  }

  function authenticate(token, id, firstSync) {
    const connection = get.get();
    if (!connection || !tokenPattern.test(token ?? '') || !timingSafeEqual(hash(token), connection.tokenHash) ||
        typeof id !== 'string' || !devicePattern.test(id)) {
      throw new RequestError(401, 'Кассовое рабочее место не подключено.', 'TERMINAL_DEVICE_UNAUTHORIZED');
    }
    const deviceId = id.toLowerCase();
    if (connection.deviceId === null && firstSync) bind.run(deviceId);
    else if (connection.deviceId !== deviceId) {
      throw new RequestError(401, 'Ключ привязан к другому рабочему месту.', 'TERMINAL_DEVICE_CHANGED');
    }
    return connection;
  }

  function heartbeat(connection, ready, inn, now = Date.now()) {
    if (typeof ready !== 'boolean' || (ready && (typeof inn !== 'string' || !terminalSellerInn.test(inn))) ||
        (!ready && inn !== undefined)) {
      throw new RequestError(400, 'Укажите готовность рабочего места и ИНН продавца.', 'TERMINAL_HEARTBEAT_INVALID');
    }
    const sellerInn = ready ? inn : null;
    if (connection.lastSeen == null || connection.sellerInn !== sellerInn || now - connection.lastSeen >= heartbeatWriteInterval) {
      update.run(now, sellerInn);
    }
  }

  return { state, pair, disconnect: () => remove.run(), authenticate, heartbeat };
}
