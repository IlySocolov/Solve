import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { linkSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { inspectExolve, readExolveJournal, readExolveRecording } from './exolve-inspection.mjs';
import { RequestError } from './orders.mjs';

const journalCacheMs = 10_000;
const cachedDays = 8;
const noLocalKey = 'Не удалось прочитать сохранённый ключ МТС Exolve. Проверьте подключение в настройках.';

function readMasterKey(path) {
  const key = readFileSync(path);
  if (key.length !== 32) throw new Error('Invalid local telephony key');
  return key;
}

export function fileMasterKey(path, create) {
  try {
    return readMasterKey(path);
  } catch (error) {
    if (!create || error.code !== 'ENOENT') throw error;
  }
  const candidate = randomBytes(32);
  const temporary = `${path}.${randomBytes(12).toString('hex')}.tmp`;
  writeFileSync(temporary, candidate, { flag: 'wx', mode: 0o600, flush: true });
  try {
    // Publish only the fully written key, with no overwrite if another process won.
    linkSync(temporary, path);
    return candidate;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return readMasterKey(path);
  } finally {
    unlinkSync(temporary);
  }
}

function aad(connectedAt, metadata, workspace) {
  const identifier = workspace ? `solve-exolve-v2\n${workspace}` : 'solve-exolve-v1';
  return Buffer.from(`${identifier}\n${connectedAt}\n${metadata}`);
}

function seal(key, master, connectedAt, inspection, workspace) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', master, iv);
  cipher.setAAD(aad(connectedAt, inspection, workspace));
  const encrypted = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}

function unseal(row, master, workspace) {
  const encrypted = Buffer.from(row.encryptedKey, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', master, encrypted.subarray(0, 12));
  decipher.setAAD(aad(row.connectedAt, row.inspection, workspace));
  decipher.setAuthTag(encrypted.subarray(12, 28));
  return Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]).toString('utf8');
}

function sameKey(row, master, key, workspace) {
  if (!row) return false;
  try {
    return unseal(row, master, workspace) === key;
  } catch {
    // A verified key can replace a connection copied without its local encryption key.
    return false;
  }
}

function storedInspection(inspection) {
  // Keep the capability metadata without retaining recent call samples from diagnostics.
  return JSON.stringify({ ...inspection, calls: [] });
}

export function createExolveConnection(db, databasePath, { bindToWorkspace = false } = {}) {
  const database = databasePath === ':memory:' ? null : resolve(databasePath);
  const workspace = bindToWorkspace ? database ?? ':memory:' : null;
  const secretPath = database && join(dirname(database), `.${basename(database)}.solve-exolve.key`);
  const memoryKey = secretPath ? null : randomBytes(32);
  const cache = new Map();
  const masterKey = (create = false) => memoryKey ?? fileMasterKey(secretPath, create);
  db.exec(`
    CREATE TABLE IF NOT EXISTS service_exolve_connection (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      encrypted_key TEXT NOT NULL,
      connected_at TEXT NOT NULL,
      inspection TEXT NOT NULL
    )
  `);
  const select = db.prepare(`
    SELECT encrypted_key AS encryptedKey, connected_at AS connectedAt, inspection
    FROM service_exolve_connection WHERE singleton = 1
  `);
  const upsert = db.prepare(`
    INSERT INTO service_exolve_connection (singleton, encrypted_key, connected_at, inspection)
    VALUES (1, ?, ?, ?)
    ON CONFLICT(singleton) DO UPDATE SET encrypted_key = excluded.encrypted_key,
      connected_at = excluded.connected_at, inspection = excluded.inspection
  `);
  const updateInspection = db.prepare(`
    UPDATE service_exolve_connection SET encrypted_key = ?, inspection = ?
    WHERE singleton = 1 AND encrypted_key = ?
  `);
  const current = () => select.get();
  const summary = (row) => ({ configured: Boolean(row), connectedAt: row?.connectedAt ?? null });
  const connection = () => {
    const row = current();
    return { ...summary(row), inspection: row ? JSON.parse(row.inspection) : null };
  };

  function save(key, inspection) {
    if (inspection.authentication !== 'verified') return { ...summary(current()), inspection };
    const row = current();
    const metadata = storedInspection(inspection);
    let connectedAt = new Date(Math.max(Date.now(), (Date.parse(row?.connectedAt) || 0) + 1)).toISOString();
    try {
      const master = masterKey(true);
      if (sameKey(row, master, key, workspace)) connectedAt = row.connectedAt;
      upsert.run(seal(key, master, connectedAt, metadata, workspace), connectedAt, metadata);
    } catch {
      throw new RequestError(500, 'Не удалось сохранить подключение МТС Exolve.', 'EXOLVE_CONNECTION_SAVE_FAILED');
    }
    cache.clear();
    return { configured: true, connectedAt, inspection };
  }

  async function refresh(authorize) {
    const row = current();
    if (!row) throw new RequestError(409, 'Сначала подключите МТС Exolve.', 'EXOLVE_NOT_CONFIGURED');
    let master, key;
    try {
      master = masterKey();
      key = unseal(row, master, workspace);
    } catch {
      throw new RequestError(503, noLocalKey, 'EXOLVE_CONNECTION_UNAVAILABLE');
    }

    const inspection = await inspectExolve(key);
    authorize();
    const refreshed = inspection.authentication === 'verified';
    const connectionChanged = () => new RequestError(409,
      'Подключение МТС Exolve изменилось. Откройте настройки заново.', 'EXOLVE_CONNECTION_CHANGED');
    if (refreshed) {
      const metadata = storedInspection(inspection);
      // The encryption authenticates the metadata. Seal again with the same credential and connection date.
      const sealed = seal(key, master, row.connectedAt, metadata, workspace);
      if (!updateInspection.run(sealed, metadata, row.encryptedKey).changes) throw connectionChanged();
      cache.clear();
    } else if (current()?.encryptedKey !== row.encryptedKey) throw connectionChanged();
    return { ...summary(row), inspection, refreshed };
  }

  async function journal(day) {
    const row = current();
    if (!row) return { ...summary(row), calls: [] };
    const existing = cache.get(day);
    let entry = existing;
    if (!existing || existing.revision !== row.encryptedKey || existing.expiresAt <= Date.now()) {
      let key;
      try {
        key = unseal(row, masterKey(), workspace);
      } catch {
        return { ...summary(row), calls: [], syncError: noLocalKey };
      }
      entry = { revision: row.encryptedKey, expiresAt: Infinity };
      entry.result = readExolveJournal(key, { day, connectedAt: row.connectedAt })
        .finally(() => { entry.expiresAt = Date.now() + journalCacheMs; });
      cache.delete(day);
      cache.set(day, entry);
      if (cache.size > cachedDays) cache.delete(cache.keys().next().value);
    }
    const result = await entry.result;
    const latest = current();
    if (latest?.encryptedKey !== row.encryptedKey) {
      return { ...summary(latest), calls: [], syncError: 'Подключение МТС Exolve изменилось. Журнал обновляется.' };
    }
    return { ...summary(row), ...result };
  }

  async function cachedJournal(day) {
    const row = current();
    const entry = cache.get(day);
    if (!row || entry?.revision !== row.encryptedKey) return null;
    const result = await entry.result;
    return current()?.encryptedKey === entry.revision ? result : null;
  }

  function recording(id, authorize) {
    const row = current();
    if (!row) throw new RequestError(404, 'Подключение МТС Exolve не настроено.', 'EXOLVE_NOT_CONFIGURED');
    let key;
    try {
      key = unseal(row, masterKey(), workspace);
    } catch {
      throw new RequestError(503, noLocalKey, 'EXOLVE_CONNECTION_UNAVAILABLE');
    }
    const requireSameConnection = () => {
      authorize();
      if (current()?.encryptedKey !== row.encryptedKey) {
        throw new RequestError(409, 'Подключение МТС Exolve изменилось. Обновите журнал.', 'EXOLVE_CONNECTION_CHANGED');
      }
    };
    return readExolveRecording(key, { id, connectedAt: row.connectedAt, authorize: requireSameConnection })
      .then((audio) => {
        requireSameConnection();
        return audio;
      });
  }

  return { connection, save, refresh, journal, cachedJournal, recording };
}

export function sendExolveRecording(request, response, { data, mime }) {
  const headers = {
    'Content-Type': mime,
    'Cache-Control': 'private, no-store',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes',
  };
  let content = data;
  let status = 200;
  const range = typeof request.headers.range === 'string' && /^bytes=(\d*)-(\d*)$/.exec(request.headers.range);
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, data.length - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), data.length - 1) : data.length - 1;
    if (start >= data.length || end < start) {
      response.writeHead(416, { ...headers, 'Content-Range': `bytes */${data.length}` });
      return response.end();
    }
    status = 206;
    content = data.subarray(start, end + 1);
    headers['Content-Range'] = `bytes ${start}-${end}/${data.length}`;
  }
  response.writeHead(status, { ...headers, 'Content-Length': content.length });
  return response.end(request.method === 'HEAD' ? undefined : content);
}
