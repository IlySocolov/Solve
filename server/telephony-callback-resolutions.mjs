import { exolveJournalDay } from './exolve-inspection.mjs';
import { requestBody, sendJson } from './http.mjs';
import { RequestError } from './orders.mjs';

export const telephonyCallbackResolutionPath = '/api/telephony/callback-resolutions';
const sourcePattern = /^[a-z0-9-]{1,30}$/u;
const providerCallPattern = /^[a-z0-9-]+:[A-Za-z0-9_-]{43}$/u;
const exolveCallPattern = /^\d{1,20}$/u;
const refreshJournal = () => new RequestError(409,
  'Не удалось подтвердить пропущенный звонок. Обновите журнал и повторите.', 'TELEPHONY_CALLBACK_REFRESH');

export function isSettledMissedCall(call) {
  return call?.direction === 'incoming' && call.status === 'missed' && Number.isFinite(Date.parse(call.endedAt));
}

export function createTelephonyCallbackResolutions(db, enterprise, { clock = Date.now } = {}) {
  let queries;
  function storage() {
    if (queries) return queries;
    db.exec(`CREATE TABLE IF NOT EXISTS service_telephony_callback_resolutions (
      source TEXT NOT NULL, connection_at TEXT NOT NULL, journal_day TEXT NOT NULL,
      call_id TEXT NOT NULL, called_back_at TEXT NOT NULL, marked_by TEXT NOT NULL,
      PRIMARY KEY (source, connection_at, journal_day, call_id)
    ) STRICT;`);
    queries = {
      list: db.prepare(`SELECT call_id AS id, called_back_at AS calledBackAt FROM service_telephony_callback_resolutions
        WHERE source = ? AND connection_at = ? AND journal_day = ?`),
      select: db.prepare(`SELECT call_id AS id, called_back_at AS calledBackAt FROM service_telephony_callback_resolutions
        WHERE source = ? AND connection_at = ? AND journal_day = ? AND call_id = ?`),
      save: db.prepare(`INSERT INTO service_telephony_callback_resolutions
        (source, connection_at, journal_day, call_id, called_back_at, marked_by) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (source, connection_at, journal_day, call_id) DO NOTHING`),
    };
    return queries;
  }

  function decorate(calls, source, connectionAt, day) {
    if (!connectionAt || !calls.some(isSettledMissedCall)) return calls;
    const marks = new Map(storage().list.all(source, connectionAt, day).map(({ id, calledBackAt }) => [id, calledBackAt]));
    if (!marks.size) return calls;
    return calls.map(call => isSettledMissedCall(call) && marks.has(call.id) ? { ...call, calledBackAt: marks.get(call.id) } : call);
  }

  async function handle(request, response, url, authContext, { connectionVersion, cachedCall }) {
    if (url.pathname !== telephonyCallbackResolutionPath) return false;
    if (authContext.tenant !== true || !enterprise || (url.searchParams.get('enterprise') ?? enterprise) !== enterprise) {
      throw new RequestError(404, 'Раздел недоступен.');
    }
    if (request.method !== 'POST') throw new RequestError(405, 'Действие недоступно.');

    const session = authContext.requireServiceSession(request);
    function authorize() {
      const current = authContext.requireServiceSession(request);
      if (session.account?.id !== current.account?.id || (session.editScope ? current.editScope !== session.editScope : current !== session)) {
        throw new RequestError(401, 'Войдите в сервис повторно.');
      }
      if (!current.account?.id || current.canUseTelephony !== true) throw new RequestError(403, 'Нет доступа к телефонии.');
      authContext.branchPlugins?.requireNewOperation('telephony');
    }

    authorize();
    const { id, day, source } = (await requestBody(request, 2048)) ?? {};
    if (typeof day !== 'string' || typeof source !== 'string' || !sourcePattern.test(source) || typeof id !== 'string' ||
        !(source === 'exolve' ? exolveCallPattern.test(id) : providerCallPattern.test(id) && id.startsWith(`${source}:`))) {
      throw new RequestError(400, 'Проверьте данные пропущенного звонка.');
    }
    const journalDay = exolveJournalDay(day);
    authorize();
    const connectionAt = connectionVersion(source);
    if (!connectionAt) throw refreshJournal();

    const key = [source, connectionAt, journalDay, id];
    const data = storage();
    const existing = data.select.get(...key);
    if (existing) {
      sendJson(response, 200, existing);
      return true;
    }

    const call = await cachedCall(source, journalDay, id);
    authorize();
    if (connectionVersion(source) !== connectionAt || !isSettledMissedCall(call)) throw refreshJournal();
    data.save.run(...key, new Date(clock()).toISOString(), session.account.id);
    sendJson(response, 200, data.select.get(...key));
    return true;
  }

  return { decorate, handle };
}
