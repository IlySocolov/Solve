import { createHash } from 'node:crypto';
import { requestBody, sendJson } from './http.mjs';
import { RequestError } from './orders.mjs';

const requestLifetime = 24 * 60 * 60 * 1000;
const e164 = /^\+[1-9]\d{6,14}$/u;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const isRecord = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const noLine = () => new RequestError(409, 'Настройте исходящую линию для вашей учётной записи в настройках телефонии.', 'TELEPHONY_LINE_REQUIRED');

function lineValues(fields, input, previous) {
  if (!isRecord(input)) throw new RequestError(400, 'Заполните настройки исходящей линии.');
  return Object.fromEntries(fields.flatMap(({ name, label, type, required = true, maxLength = 256 }) => {
    let value = typeof input[name] === 'string' ? input[name].trim() : '';
    if (!value && type === 'password') value = previous?.[name] ?? '';
    if (!value && !required) return [];
    if (!value || value.length > maxLength || !value.isWellFormed() || /\p{Cc}/u.test(value)) {
      throw new RequestError(400, `Проверьте поле «${label}».`);
    }
    return [[name, value]];
  }));
}

export function createTelephonyOutbound(db, catalog, { fetcher, clock, exolveConnected }) {
  let storage;

  function getStorage() {
    if (storage) return storage;
    db.exec(`CREATE TABLE IF NOT EXISTS service_telephony_outbound_lines (
      account TEXT NOT NULL, provider TEXT NOT NULL, connection_at TEXT NOT NULL,
      encrypted TEXT NOT NULL, checked_at TEXT NOT NULL, preferred INTEGER NOT NULL,
      PRIMARY KEY (account, provider)
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS service_telephony_outbound_preferred
      ON service_telephony_outbound_lines (account) WHERE preferred = 1;
    CREATE TABLE IF NOT EXISTS service_telephony_outbound_requests (
      account TEXT NOT NULL, request_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
      provider TEXT NOT NULL, created INTEGER NOT NULL, accepted INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (account, request_id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS service_telephony_outbound_requests_created ON service_telephony_outbound_requests (created);`);
    const columns = 'provider, encrypted, connection_at AS connectedAt, checked_at AS checkedAt, preferred';
    storage = {
      select: db.prepare(`SELECT ${columns} FROM service_telephony_outbound_lines WHERE account = ? AND provider = ?`),
      all: db.prepare(`SELECT ${columns} FROM service_telephony_outbound_lines WHERE account = ?`),
      clearPreferred: db.prepare('UPDATE service_telephony_outbound_lines SET preferred = 0 WHERE account = ? AND preferred = 1'),
      save: db.prepare(`INSERT INTO service_telephony_outbound_lines (account, provider, connection_at, encrypted, checked_at, preferred)
        VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (account, provider) DO UPDATE SET connection_at = excluded.connection_at,
        encrypted = excluded.encrypted, checked_at = excluded.checked_at, preferred = excluded.preferred`),
      remove: db.prepare('DELETE FROM service_telephony_outbound_lines WHERE account = ? AND provider = ?'),
      expire: db.prepare('DELETE FROM service_telephony_outbound_requests WHERE created < ?'),
      request: db.prepare('SELECT fingerprint, provider, accepted FROM service_telephony_outbound_requests WHERE account = ? AND request_id = ?'),
      reserve: db.prepare('INSERT OR IGNORE INTO service_telephony_outbound_requests (account, request_id, fingerprint, provider, created) VALUES (?, ?, ?, ?, ?)'),
      accept: db.prepare('UPDATE service_telephony_outbound_requests SET accepted = 1 WHERE account = ? AND request_id = ?'),
      discard: db.prepare('DELETE FROM service_telephony_outbound_requests WHERE account = ? AND request_id = ?'),
    };
    return storage;
  }

  function openLine(persisted, account, line) {
    return persisted.cipher.open({ ...line, provider: `outbound:${account}:${line.provider}` });
  }

  function activeLine(data, account, provider, connection) {
    const line = data.select.get(account, provider);
    return connection && line?.connectedAt === connection.connectedAt ? line : undefined;
  }

  function activeLines(data, persisted, account) {
    return data.all.all(account).flatMap(line => {
      const provider = catalog.get(line.provider);
      const connection = provider?.outbound && persisted.select.get(line.provider);
      return connection?.connectedAt === line.connectedAt ? [{ provider, connection, line }] : [];
    });
  }

  function availableProviders(persisted, account) {
    if (!account) return [];
    return activeLines(getStorage(), persisted, account).map(({ provider }) => provider.id);
  }

  async function settings(request, response, { account, providerId, persisted, authorize, accounts }) {
    const provider = catalog.get(providerId);
    if (!provider?.outbound || !accounts().some(({ id }) => id === account)) {
      throw new RequestError(404, 'Настройки исходящей линии недоступны.');
    }
    const data = getStorage();
    const { method } = request;
    if (method === 'DELETE') {
      data.remove.run(account, providerId);
      return sendJson(response, 200, { configured: false, fields: {}, preferred: false, savedSecrets: [] });
    }
    const input = method === 'PUT' ? await requestBody(request, 16384) : undefined;
    authorize();
    if (!accounts().some(({ id }) => id === account)) throw new RequestError(404, 'Сотрудник недоступен в этом филиале.');
    const connection = persisted.select.get(providerId);
    if (!connection) throw new RequestError(409, 'Сначала подключите провайдера телефонии.');
    const line = activeLine(data, account, providerId, connection);
    const fields = provider.outbound.fields;
    const saved = line && openLine(persisted, account, line);
    let values = saved ?? {};
    let preferred = Boolean(line?.preferred);
    if (method === 'PUT') {
      if (!input || typeof input.preferred !== 'boolean') throw new RequestError(400, 'Проверьте настройки исходящей линии.');
      values = lineValues(fields, input.fields, values);
      preferred = input.preferred;
      const stamp = new Date(clock()).toISOString();
      const encrypted = persisted.cipher.seal(values, `outbound:${account}:${providerId}`, connection.connectedAt, stamp);
      db.exec('BEGIN IMMEDIATE');
      try {
        if (preferred) data.clearPreferred.run(account);
        data.save.run(account, providerId, connection.connectedAt, encrypted, stamp, Number(preferred));
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
    return sendJson(response, 200, {
      configured: Boolean(line || method === 'PUT'),
      fields: Object.fromEntries(fields.filter(({ name, type }) => type !== 'password' && Object.hasOwn(values, name))
        .map(({ name }) => [name, values[name]])),
      preferred,
      savedSecrets: fields.filter(({ name, type }) => type === 'password' && Boolean(values[name])).map(({ name }) => name),
    });
  }

  function resolveCall(data, persisted, account, providerId) {
    if (providerId === 'exolve' && exolveConnected()) return { mode: 'browser', provider: 'exolve', label: 'МТС Exolve' };
    if (providerId !== undefined) {
      const provider = catalog.get(providerId);
      const connection = provider && persisted.select.get(providerId);
      const line = provider?.outbound && activeLine(data, account, providerId, connection);
      if (!line) throw noLine();
      return { provider, connection, line };
    }
    const lines = activeLines(data, persisted, account);
    const preferred = lines.find(({ line }) => line.preferred);
    if (preferred) return preferred;
    if (exolveConnected()) return { mode: 'browser', provider: 'exolve', label: 'МТС Exolve' };
    if (lines.length === 1) return lines[0];
    if (lines.length > 1) throw new RequestError(409, 'Выберите основную исходящую линию в настройках телефонии.', 'TELEPHONY_LINE_REQUIRED');
    throw noLine();
  }

  function accepted(provider) {
    return { mode: 'provider', provider: provider.id, label: provider.label };
  }

  function alreadyRequested() {
    return new RequestError(409, 'Вызов уже запрошен. Проверьте рабочий телефон перед повтором.', 'TELEPHONY_CALL_UNCONFIRMED');
  }

  async function start(request, response, { authorize, authorizeStart, persisted, account, limit }) {
    const input = await requestBody(request, 2048);
    const { phone, provider: providerId, requestId } = input ?? {};
    if (typeof phone !== 'string' || !e164.test(phone) || typeof requestId !== 'string' || !uuid.test(requestId) ||
        (providerId !== undefined && (typeof providerId !== 'string' || !/^[a-z0-9-]{1,30}$/u.test(providerId)))) {
      throw new RequestError(400, 'Проверьте номер телефона и повторите вызов.');
    }
    authorize();
    authorizeStart();
    const data = getStorage();
    const now = clock();
    data.expire.run(now - requestLifetime);
    const fingerprint = createHash('sha256').update(JSON.stringify([phone, providerId])).digest('base64url');
    const previous = data.request.get(account, requestId);
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new RequestError(409, 'Этот запрос уже использован для другого звонка.');
      const provider = catalog.get(previous.provider);
      if (previous.accepted && provider) return sendJson(response, 200, accepted(provider));
      throw alreadyRequested();
    }
    const choice = resolveCall(data, persisted, account, providerId);
    limit();
    if (choice.mode === 'browser') return sendJson(response, 200, choice);
    const { provider, connection, line } = choice;
    const credentials = persisted.cipher.open(connection);
    const values = openLine(persisted, account, line);
    if (!data.reserve.run(account, requestId, fingerprint, provider.id, now).changes) throw alreadyRequested();
    let dispatched = false;
    function assertActive() {
      authorize();
      authorizeStart();
      if (persisted.select.get(provider.id)?.encrypted !== connection.encrypted ||
          data.select.get(account, provider.id)?.encrypted !== line.encrypted) {
        throw new RequestError(409, 'Настройки телефонии изменились. Повторите вызов.');
      }
      dispatched = true;
    }
    try {
      await provider.outbound.start(credentials, values, phone, { fetcher, signal: AbortSignal.timeout(12000), requestId, assertActive });
      if (!dispatched) throw new Error('Outbound provider did not dispatch the call.');
      data.accept.run(account, requestId);
    } catch (error) {
      if (!dispatched) data.discard.run(account, requestId);
      if (error instanceof RequestError && (!dispatched || error.status < 500)) throw error;
      throw new RequestError(502, dispatched
        ? 'Провайдер не подтвердил вызов. Проверьте рабочий телефон перед повтором.'
        : 'Не удалось подготовить вызов через провайдера.', 'TELEPHONY_CALL_UNCONFIRMED');
    }
    return sendJson(response, 200, accepted(provider));
  }

  return { settings, start, availableProviders };
}
