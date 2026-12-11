import { randomBytes } from 'node:crypto';
import { sendJson } from './http.mjs';
import { wakeNotificationStreams } from './notification-stream.mjs';
import { RequestError } from './orders.mjs';

const webhookLimit = 8 * 1024;
const retryWindow = 30 * 60 * 1000;
const ringWindow = 2 * 60 * 1000;
const endedWindow = 5 * 60 * 1000;
const conversationWindow = 4 * 60 * 60 * 1000;
const callLimit = 64;
const maxUint64 = 18_446_744_073_709_551_615n;
const localAddresses = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const inboundServices = new Set(['redirect', 'ipcr', 'ipcr_redirect', 'sip_redirect', 'static_redirect']);
const lifecycle = new Set(['b', 's', 'e']);

export const exolveWebhookPath = /^\/api\/exolve-live\/([A-Za-z0-9_-]{43})$/;

function relayOrigin(value) {
  if (!value) return null;
  const parsed = URL.parse(value);
  const localHttp = parsed?.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if ((!localHttp && parsed?.protocol !== 'https:') || parsed.href !== parsed.origin + '/') {
    throw new Error('CRM_EXOLVE_CALLBACK_ORIGIN must be an HTTPS origin or a loopback test origin');
  }
  return parsed.origin;
}

function phone(value) {
  if (typeof value !== 'string' || !/^\+?[\d\s().-]+$/.test(value) || value.length > 40) return null;
  const digits = value.replace(/\D/g, '');
  if (/^8\d{10}$/.test(digits) && !value.startsWith('+')) return '+7' + digits.slice(1);
  return /^[1-9]\d{6,14}$/.test(digits) ? '+' + digits : null;
}

function identifier(value) {
  if (typeof value !== 'string' || !/^\d{1,20}$/.test(value)) return null;
  const parsed = BigInt(value);
  return parsed > 0n && parsed <= maxUint64 ? parsed.toString() : null;
}

async function webhookPayload(request) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestError(415, 'Ожидается событие МТС Exolve в JSON.');
  }
  if (Number(request.headers['content-length']) > webhookLimit) throw new RequestError(413, 'Слишком большой запрос.');
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > webhookLimit) throw new RequestError(413, 'Слишком большой запрос.');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks, size).toString('utf8'), (name, value, context) =>
      name === 'call_id' && typeof value === 'number' ? context.source : value);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new RequestError(400, 'Не удалось прочитать событие МТС Exolve.');
  }
}

function normalizedEvent(body, profile, now) {
  const { type, service, direction, application_uuid, call_id, date_time, from, to } = body;
  const serviceName = typeof service === 'string' ? service.toLowerCase() : '';
  const callDirection = typeof direction === 'string' ? direction.toLowerCase() : '';
  const incoming = ['inbound', 'incoming'].includes(callDirection) ||
    (inboundServices.has(serviceName) && !['outbound', 'outgoing'].includes(callDirection));
  if (!lifecycle.has(type) || body.black_list === true || !incoming) return null;
  const id = identifier(call_id);
  const caller = phone(from);
  const at = typeof date_time === 'string' && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(date_time)
    ? Date.parse(date_time) : NaN;
  if (!id || !caller || !Number.isFinite(at) || at < Date.parse(profile.connectedAt) ||
      at < now - retryWindow || at > now + 60_000) return null;
  const application = typeof application_uuid === 'string' && application_uuid.length <= 64
    ? application_uuid.toLowerCase() : null;
  const destination = type === 'b' ? phone(to) : null;
  if (profile.applicationIds.length && !profile.applicationIds.some((entry) => entry.toLowerCase() === application) ||
      type === 'b' && profile.numbers.length && (!destination || !profile.numbers.some((entry) => phone(entry) === destination))) return null;
  return { id, caller, at, type, application };
}

function reduceCall(previous, event) {
  if (previous && (previous.caller !== event.caller || previous.application !== event.application)) return previous;
  const earliest = (value) => value === undefined ? event.at : Math.min(value, event.at);
  const latest = (value) => value === undefined ? event.at : Math.max(value, event.at);
  const begun = event.type === 'b' ? earliest(previous?.begun) : previous?.begun;
  const answered = event.type === 's' ? earliest(previous?.answered) : previous?.answered;
  const ended = event.type === 'e' ? latest(previous?.ended) : previous?.ended;
  if (previous && begun === previous.begun && answered === previous.answered && ended === previous.ended) return previous;
  return { caller: event.caller, application: event.application, begun, answered, ended };
}

function callTimes(record) {
  const { begun, answered, ended } = record;
  const answer = answered !== undefined && (ended === undefined || answered <= ended) ? answered : null;
  const start = Math.min(begun ?? Infinity, answer ?? Infinity, ended ?? Infinity);
  const last = ended ?? answer ?? start;
  return { start, last, answer, ended };
}

function presentedCall(id, record, now) {
  const { start, last, answer, ended } = callTimes(record);
  if (ended !== undefined && record.begun === undefined && answer === null) return null;
  const expired = ended !== undefined ? now - ended > endedWindow
    : answer !== null ? now - answer > conversationWindow : now - start > ringWindow;
  if (expired) return null;
  const iso = (value) => new Date(value).toISOString();
  return {
    id, phone: record.caller, direction: 'incoming', source: 'exolve',
    status: ended !== undefined ? (answer === null ? 'missed' : 'ended') : (answer === null ? 'incoming' : 'answered'),
    createdAt: iso(start), updatedAt: iso(last), answeredAt: answer === null ? null : iso(answer),
    endedAt: ended === undefined ? null : iso(ended),
  };
}

export function createExolveLive(db, { callbackOrigin, now = Date.now } = {}) {
  const origin = relayOrigin(callbackOrigin);
  if (!origin) return null;
  db.exec(`
    CREATE TABLE IF NOT EXISTS local_exolve_routes (
      scope TEXT PRIMARY KEY, tenant_id TEXT, branch_id TEXT, connected_at TEXT NOT NULL, token TEXT NOT NULL UNIQUE
    )
  `);
  const fields = 'scope, tenant_id AS tenantId, branch_id AS branchId, connected_at AS connectedAt, token';
  const byScope = db.prepare(`SELECT ${fields} FROM local_exolve_routes WHERE scope = ?`);
  const byToken = db.prepare(`SELECT ${fields} FROM local_exolve_routes WHERE token = ?`);
  const write = db.prepare(`
    INSERT INTO local_exolve_routes (scope, tenant_id, branch_id, connected_at, token) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(scope) DO UPDATE SET connected_at = excluded.connected_at, token = excluded.token
    WHERE local_exolve_routes.connected_at <> excluded.connected_at
  `);
  const removeOld = db.prepare('DELETE FROM local_exolve_routes WHERE scope = ? AND connected_at <> ?');
  const liveCalls = new Map();

  function prune(active, moment) {
    for (const [id, call] of active.calls) {
      const { last, ended, answer } = callTimes(call);
      const lifetime = ended !== undefined || answer === null ? retryWindow : conversationWindow;
      if (moment - last > lifetime) active.calls.delete(id);
    }
  }

  const cleanup = setInterval(() => {
    const moment = now();
    for (const [scope, active] of liveCalls) {
      prune(active, moment);
      if (!active.calls.size) liveCalls.delete(scope);
    }
  }, 60_000);
  cleanup.unref();

  function recordsFor(scope, moment) {
    const registered = byScope.get(scope);
    if (!registered) {
      liveCalls.delete(scope);
      return null;
    }
    let active = liveCalls.get(scope);
    if (active?.token !== registered.token) {
      active = { token: registered.token, calls: new Map() };
      liveCalls.delete(scope);
    }
    prune(active, moment);
    if (!active.calls.size) liveCalls.delete(scope);
    return active;
  }

  function forScope(tenantId = null, branchId = null) {
    const scope = branchId ? tenantId + ':' + branchId : 'local';
    return {
      settings(connectedAt) {
        if (!connectedAt) return { callbackUrl: null };
        if (byScope.get(scope)?.connectedAt !== connectedAt) {
          write.run(scope, tenantId, branchId, connectedAt, randomBytes(32).toString('base64url'));
          liveCalls.delete(scope);
          wakeNotificationStreams();
        }
        return { callbackUrl: origin + '/exolve/events/' + byScope.get(scope).token };
      },
      connectionChanged(connectedAt) {
        if (removeOld.run(scope, connectedAt).changes) {
          liveCalls.delete(scope);
          wakeNotificationStreams();
        }
      },
      snapshot() {
        const moment = now();
        const active = recordsFor(scope, moment);
        const calls = active ? [...active.calls].flatMap(([id, record]) => {
          const call = presentedCall(id, record, moment);
          return call ? [call] : [];
        }) : [];
        calls.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
        return { enabled: Boolean(active), calls };
      },
    };
  }

  async function receive(request, response, token, loadProfile) {
    const missing = () => new RequestError(404, 'Запрос не найден.');
    if (request.method !== 'POST' || !localAddresses.has(request.socket.remoteAddress) || request.headers.origin) throw missing();
    const route = byToken.get(token);
    if (!route) throw missing();
    const payload = await webhookPayload(request);
    const profile = await loadProfile(route);
    const moment = now();
    const active = recordsFor(route.scope, moment);
    if (!profile || profile.connectedAt !== route.connectedAt || active?.token !== token) throw missing();
    const event = normalizedEvent(payload, profile, moment);
    if (event) {
      const previous = active.calls.get(event.id);
      if (!previous && profile.acceptNewCalls === false) return sendJson(response, 200, { ok: true });
      const next = reduceCall(previous, event);
      if (previous !== next) {
        if (active.calls.size >= callLimit && !previous) {
          const oldest = [...active.calls].sort((a, b) => Number(a[1].ended === undefined) - Number(b[1].ended === undefined) ||
            callTimes(a[1]).last - callTimes(b[1]).last)[0];
          active.calls.delete(oldest[0]);
        }
        active.calls.set(event.id, next);
        liveCalls.set(route.scope, active);
        wakeNotificationStreams();
      }
    }
    return sendJson(response, 200, { ok: true });
  }

  return { forScope, receive, close: () => clearInterval(cleanup) };
}
