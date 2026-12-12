import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { fileMasterKey, sendExolveRecording } from './exolve-connection.mjs';
import { exolveJournalDay, signedAudioMime } from './exolve-inspection.mjs';
import { requestBody, sendJson } from './http.mjs';
import { RequestError } from './orders.mjs';
import { pbxVendors } from './telephony-vendors-pbx.mjs';
import { dataVendors } from './telephony-vendors-data.mjs';
import { alloVendors } from './telephony-vendors-allo.mjs';
import { beelineVendor } from './telephony-vendor-beeline.mjs';
import { vendorBytes } from './telephony-vendor-http.mjs';
import { createTelephonyOutbound } from './telephony-outbound.mjs';

const vendors = [...pbxVendors, beelineVendor, ...dataVendors, ...alloVendors];
const basePath = '/api/telephony/providers';
const connectionPath = /^\/api\/telephony\/providers\/([a-z0-9-]+)\/connection$/;
const recordingPath = /^\/api\/telephony\/providers\/([a-z0-9-]+)\/recording\/([^/]{44,160})$/;
const outboundLinesPath = /^\/api\/telephony\/providers\/([a-z0-9-]+)\/outbound\/([\w-]{1,100})$/;
const journalCapability = { id: 'journal', label: 'Журнал звонков', status: 'available' };
const journalStatus = new Set(['answered', 'missed', 'no-answer', 'unknown']);
const checkFailed = 'Не удалось проверить подключение к провайдеру.';
const connectionChanged = () => new RequestError(409, 'Подключение было изменено. Откройте настройки заново.');
const unavailableRecording = () => new RequestError(404, 'Запись разговора недоступна.', 'TELEPHONY_RECORDING_UNAVAILABLE');
const maxRecordingBytes = 32 * 1024 * 1024;

function parseCredentials(fields, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new RequestError(400, 'Заполните реквизиты подключения.');
  }
  return Object.fromEntries(fields.flatMap(({ name, label, options, required = true, maxLength = 1024 }) => {
    const value = typeof input[name] === 'string' ? input[name].trim() : '';
    if (!value && !required) return [];
    if (!value || value.length > maxLength || /\p{Cc}/u.test(value) || (options && !options.some((option) => option.value === value))) {
      throw new RequestError(400, `Проверьте поле «${label}».`);
    }
    return [[name, value]];
  }));
}

function workspaceCipher(databasePath) {
  const database = databasePath === ':memory:' ? null : resolve(databasePath);
  const keyPath = database && join(dirname(database), `.${basename(database)}.solve-telephony.key`);
  const memoryKey = keyPath ? null : randomBytes(32);
  const key = (create = false) => memoryKey ?? fileMasterKey(keyPath, create);
  const associated = (id, connectedAt, checkedAt) => Buffer.from(JSON.stringify([database, id, connectedAt, checkedAt]));
  return {
    seal(secret, id, connectedAt, checkedAt) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key(true), iv);
      cipher.setAAD(associated(id, connectedAt, checkedAt));
      const encrypted = Buffer.concat([cipher.update(JSON.stringify(secret), 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
    },
    open(row) {
      try {
        const encrypted = Buffer.from(row.encrypted, 'base64');
        const decipher = createDecipheriv('aes-256-gcm', key(), encrypted.subarray(0, 12));
        decipher.setAuthTag(encrypted.subarray(12, 28));
        decipher.setAAD(associated(row.provider, row.connectedAt, row.checkedAt));
        return JSON.parse(Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]).toString('utf8'));
      } catch {
        throw new RequestError(503, 'Повторно подключите провайдера в настройках телефонии.');
      }
    },
  };
}

function metadata(row) {
  return row ? { configured: true, connectedAt: row.connectedAt, checkedAt: row.checkedAt, capabilities: [journalCapability] }
    : { configured: false };
}

function normalizedPhone(phone) {
  if (typeof phone !== 'string' || !/^\+?[\d\s().-]{7,32}$/.test(phone)) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('8') && !phone.startsWith('+')) return '+7' + digits.slice(1);
  return /^[1-9]\d{6,14}$/.test(digits) ? '+' + digits : null;
}

function timestamp(value) {
  if (!value) return null;
  const ms = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) && ms > 0 && ms < 4102444800000 ? new Date(ms).toISOString() : null;
}

const seconds = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 86400 ? value : null;

function publicCall(row, provider, connectedAt, from, to) {
  const phone = normalizedPhone(row?.phone);
  const createdAt = timestamp(row?.createdAt);
  if (!phone || !createdAt || Date.parse(createdAt) < from || Date.parse(createdAt) >= to ||
      !['incoming', 'outgoing'].includes(row.direction) || row.id === null || row.id === undefined || String(row.id).length > 512) return null;
  const digest = createHash('sha256').update(`${connectedAt}\n${row.id}`).digest('base64url');
  const talkSeconds = seconds(row.talkSeconds);
  const durationSeconds = seconds(row.durationSeconds);
  const endedAt = timestamp(row.endedAt) ?? timestamp(Date.parse(createdAt) + (durationSeconds ?? talkSeconds ?? 0) * 1000);
  const canLoadRecording = Boolean(provider.recording && row.recording?.ref != null);
  const recordingAvailable = canLoadRecording && row.recording.available === true;
  return {
    id: `${provider.id}:${digest}`, source: provider.id, providerLabel: provider.label, phone, createdAt, startedAt: createdAt,
    endedAt, talkSeconds, durationSeconds, status: journalStatus.has(row.status) ? row.status : 'unknown',
    direction: row.direction, recordingAvailable,
    ...(canLoadRecording && !recordingAvailable && { recordingPossible: true }),
  };
}

function providerMessage(error, fallback) {
  return error instanceof RequestError ? error.message : fallback;
}

export function createTelephonyProviderRoute(db, databasePath, branchEnterprise, {
  providers = vendors, fetcher = fetch, clock = Date.now, production, exolveConnected = () => false,
  callbackResolutions,
} = {}) {
  const catalog = new Map(providers.map((entry) => [entry.id, entry]));
  const outbound = createTelephonyOutbound(db, catalog, { fetcher, clock, exolveConnected });
  const publicCatalog = providers.map(({ id, label, credentials, docs, help, recording, outbound }) => ({
    id, label, credentials, docs, help, ...(recording && { supportsRecordings: true }),
    ...(outbound && { outboundFields: outbound.fields }),
  }));
  let storage;
  const cache = new Map();
  const activeByProvider = new Map();

  function getStorage() {
    if (storage) return storage;
    db.exec(`CREATE TABLE IF NOT EXISTS service_telephony_providers (
      provider TEXT PRIMARY KEY, encrypted TEXT NOT NULL, connected_at TEXT NOT NULL, checked_at TEXT NOT NULL
    )`);
    const all = db.prepare(`SELECT provider, encrypted, connected_at AS connectedAt, checked_at AS checkedAt
      FROM service_telephony_providers`);
    const select = db.prepare(`SELECT provider, encrypted, connected_at AS connectedAt, checked_at AS checkedAt
      FROM service_telephony_providers WHERE provider = ?`);
    const upsert = db.prepare(`INSERT INTO service_telephony_providers (provider, encrypted, connected_at, checked_at)
      VALUES (?, ?, ?, ?) ON CONFLICT(provider) DO UPDATE SET
      encrypted = excluded.encrypted, connected_at = excluded.connected_at, checked_at = excluded.checked_at`);
    const remove = db.prepare('DELETE FROM service_telephony_providers WHERE provider = ?');
    storage = { all, select, upsert, remove, cipher: workspaceCipher(databasePath) };
    return storage;
  }

  async function getJournal(provider, row, day, persisted) {
    const windowStart = Date.parse(day + 'T00:00:00+03:00');
    const from = Math.max(windowStart, Date.parse(row.connectedAt));
    const to = Math.min(windowStart + 86400000, clock());
    if (from >= to) return { calls: [] };
    const key = `${provider.id}:${day}`;
    const saved = cache.get(key);
    if (saved?.revision === row.encrypted && saved.until > clock()) return saved.result;
    const pending = activeByProvider.get(provider.id);
    if (pending) {
      await pending;
      if (persisted.select.get(provider.id)?.encrypted !== row.encrypted) return { calls: [] };
      return getJournal(provider, row, day, persisted);
    }
    const entry = { revision: row.encrypted, until: Infinity };
    const result = (async () => {
      const entries = new Map();
      const snapshot = () => ({ calls: [...entries.values()].map(({ call }) => call), entries });
      try {
        const secret = persisted.cipher.open(row);
        const signal = AbortSignal.timeout(provider.requestTimeoutMs ?? 10500);
        const limit = provider.pageSize ?? 100;
        const maxPages = provider.maxPages ?? 4;
        let more = false;
        for (let page = 0; page < maxPages; page++) {
          const batch = await provider.history(secret, { from, to, limit, offset: page * limit, fetcher, signal, checking: false });
          for (const raw of batch.rows) {
            const call = publicCall(raw, provider, row.connectedAt, from, to);
            if (!call) continue;
            const current = entries.get(call.id);
            if (!current || provider.preferCall?.(current.raw, raw) !== false) entries.set(call.id, { call, raw });
          }
          more = Boolean(batch.more);
          if (!more) break;
        }
        if (provider.enrichRecordings && entries.size && !more) {
          const batch = [...entries.values()];
          try {
            const enriched = await provider.enrichRecordings(secret, batch.map(({ raw }) => raw), { from, to, fetcher, signal });
            for (const [index, raw] of enriched.entries()) {
              const call = publicCall(raw, provider, row.connectedAt, from, to);
              if (call && call.id === batch[index]?.call.id) entries.set(call.id, { call, raw });
            }
          } catch { /* The archive response does not determine whether the call journal is available. */ }
        }
        return { ...snapshot(), ...(more && { syncError: 'Провайдер ограничивает размер выгрузки за день.' }) };
      } catch (error) {
        const previous = saved?.revision === row.encrypted ? (await saved.result).entries : [];
        for (const [id, entry] of previous) if (!entries.has(id)) entries.set(id, entry);
        return { ...snapshot(), syncError: providerMessage(error, 'Не удалось обновить журнал звонков.') };
      }
    })().finally(() => {
      activeByProvider.delete(provider.id);
      entry.until = clock() + (provider.intervalMs ?? 30000);
    });
    entry.result = result;
    activeByProvider.set(provider.id, result);
    cache.delete(key);
    cache.set(key, entry);
    if (cache.size > providers.length * 8) cache.delete(cache.keys().next().value);
    return result;
  }

  function connectionVersion(source) {
    return catalog.has(source) ? getStorage().select.get(source)?.connectedAt : undefined;
  }

  async function cachedCall(source, day, id) {
    if (!catalog.has(source)) return undefined;
    const { select } = getStorage();
    const row = select.get(source);
    const entry = cache.get(`${source}:${day}`);
    if (!row || entry?.revision !== row.encrypted) return undefined;
    const { entries } = await entry.result;
    return select.get(source)?.encrypted === row.encrypted ? entries.get(id)?.call : undefined;
  }

  async function getRecording(provider, callId, day, persisted, authorize) {
    if (!provider?.recording || !callId.startsWith(provider.id + ':') || !/^[a-z0-9-]+:[A-Za-z0-9_-]{43}$/u.test(callId)) {
      throw unavailableRecording();
    }
    const row = persisted.select.get(provider.id);
    if (!row) throw unavailableRecording();
    const assertConnection = () => {
      authorize();
      if (persisted.select.get(provider.id)?.encrypted !== row.encrypted) throw connectionChanged();
    };
    const { entries } = await getJournal(provider, row, day, persisted);
    assertConnection();
    const ref = entries?.get(callId)?.raw.recording?.ref;
    if (ref == null) throw unavailableRecording();
    const signal = AbortSignal.timeout(15_000);
    const result = await provider.recording(persisted.cipher.open(row), ref, { fetcher, signal });
    if (!result) throw unavailableRecording();
    try { assertConnection(); }
    catch (error) {
      await result.body?.cancel().catch(() => {});
      throw error;
    }
    const declared = result.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (!result.ok || (declared && !declared.startsWith('audio/') && declared !== 'application/octet-stream')) {
      await result.body?.cancel().catch(() => {});
      throw unavailableRecording();
    }
    const data = await vendorBytes(result, maxRecordingBytes);
    assertConnection();
    const mime = signedAudioMime(data);
    if (!mime) throw unavailableRecording();
    return { data, mime };
  }

  async function handle(request, response, url, authContext) {
    const listing = url.pathname === basePath;
    const calls = url.pathname === `${basePath}/calls`;
    const dialing = url.pathname === `${basePath}/outbound`;
    const line = outboundLinesPath.exec(url.pathname);
    const path = connectionPath.exec(url.pathname);
    const playback = recordingPath.exec(url.pathname);
    if (!listing && !calls && !path && !playback && !dialing && !line) return false;
    const saas = production ?? process.env.CRM_MODE === 'saas';
    const enterprise = branchEnterprise ?? 'service';
    if ((saas && !authContext.tenant) || ((saas || authContext.tenant) && !branchEnterprise) ||
        (url.searchParams.get('enterprise') ?? enterprise) !== enterprise) throw new RequestError(404, 'Раздел недоступен.');
    const { method } = request;
    const methods = line ? ['GET', 'PUT', 'DELETE'] : dialing ? ['POST'] : path ? ['POST', 'DELETE'] : playback ? ['GET', 'HEAD'] : ['GET'];
    if (!methods.includes(method)) {
      throw new RequestError(405, 'Действие недоступно.');
    }
    const management = listing || path || line;
    if ((line || dialing) && !authContext.tenant) throw new RequestError(404, 'Раздел недоступен.');
    const session = authContext.requireServiceSession(request);
    function authorize() {
      const current = authContext.requireServiceSession(request);
      if (session.editScope ? current.editScope !== session.editScope : current !== session) {
        throw new RequestError(401, 'Войдите в сервис повторно.');
      }
      if (management && !(authContext.tenant ? current.canManageTelephony : current.canEditClosedOrders)) {
        throw new RequestError(403, 'Настройки телефонии доступны владельцу или управляющему.');
      }
      if (!management && authContext.tenant && !current.canUseTelephony) throw new RequestError(403, 'Нет доступа к телефонии.');
      if (management) return authContext.branchPlugins?.requireEnabled('telephony');
      return authContext.branchPlugins?.requireAvailable('telephony');
    }
    authorize();
    const persisted = getStorage();
    const rows = () => persisted.all.all().filter((row) => catalog.has(row.provider));
    const provider = catalog.get((path ?? playback)?.[1]);
    const accounts = () => authContext.telephonyOutboundAccounts?.() ?? [];
    if (line) {
      await outbound.settings(request, response, { account: line[2], providerId: line[1], persisted, authorize, accounts });
    } else if (dialing) {
      await outbound.start(request, response, { account: session.account.id, persisted, authorize,
        authorizeStart: () => authContext.branchPlugins?.requireNewOperation('telephony'),
        limit: () => authContext.limitTelephonyCall?.() });
    } else if (listing) {
      sendJson(response, 200, { providers: publicCatalog, connections: Object.fromEntries(rows().map((row) => [row.provider, metadata(row)])),
        ...(authContext.tenant && { outboundAccounts: accounts() }),
      });
    } else if (playback) {
      let callId;
      try { callId = decodeURIComponent(playback[2]); } catch { throw unavailableRecording(); }
      const day = exolveJournalDay(url.searchParams.get('day'), new Date(clock()));
      sendExolveRecording(request, response, await getRecording(provider, callId, day, persisted, authorize));
    } else if (calls) {
      const day = exolveJournalDay(url.searchParams.get('day'), new Date(clock()));
      const currentRows = rows();
      const results = await Promise.all(currentRows.map(async (row) => ({
        row, result: await getJournal(catalog.get(row.provider), row, day, persisted),
      })));
      const plugin = authorize();
      const latestRows = rows();
      const revisions = new Map(latestRows.map((row) => [row.provider, row.encrypted]));
      const visible = results.filter(({ row }) => revisions.get(row.provider) === row.encrypted);
      const syncError = visible.filter(({ result }) => result.syncError)
        .map(({ result, row }) => `${catalog.get(row.provider).label}. ${result.syncError}`).join(' ');
      const journalCalls = visible.flatMap(({ row, result }) => authContext.tenant && callbackResolutions
        ? callbackResolutions.decorate(result.calls, row.provider, row.connectedAt, day) : result.calls);
      sendJson(response, 200, { configured: latestRows.length > 0,
        ...(plugin && { receivesNotifications: plugin.status === 'ready' }),
        ...(authContext.tenant && { outboundProviders: !plugin || plugin.status === 'ready'
          ? outbound.availableProviders(persisted, session.account?.id) : [] }),
        calls: journalCalls.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        ...(syncError && { syncError }),
      });
    } else if (!provider) {
      throw new RequestError(404, 'Подключение этого провайдера недоступно.');
    } else if (method === 'DELETE') {
      persisted.remove.run(provider.id);
      sendJson(response, 200, metadata());
    } else {
      const input = await requestBody(request, 16384);
      authorize();
      authContext.limitTelephonyAction?.();
      const current = persisted.select.get(provider.id);
      const refresh = input?.refresh === true;
      if (refresh && !current) throw new RequestError(409, 'Сначала подключите провайдера.');
      const secret = refresh ? persisted.cipher.open(current) : parseCredentials(provider.credentials, input?.credentials);
      const to = clock();
      try {
        await provider.history(secret, { from: to - 86400000, to, limit: 1, offset: 0, checking: true,
          fetcher, signal: AbortSignal.timeout(14000) });
      } catch (error) {
        throw error instanceof RequestError ? error : new RequestError(502, checkFailed);
      }
      authorize();
      if (persisted.select.get(provider.id)?.encrypted !== current?.encrypted) throw connectionChanged();
      const checkedAt = new Date(clock()).toISOString();
      let same = false;
      if (current && !refresh) {
        try { same = JSON.stringify(persisted.cipher.open(current)) === JSON.stringify(secret); } catch { /* Replace unusable credentials. */ }
      }
      const connectedAt = refresh || same ? current.connectedAt : checkedAt;
      persisted.upsert.run(provider.id, persisted.cipher.seal(secret, provider.id, connectedAt, checkedAt), connectedAt, checkedAt);
      sendJson(response, 200, metadata({ connectedAt, checkedAt }));
    }
    return true;
  }

  return { handle, connectionVersion, cachedCall };
}
