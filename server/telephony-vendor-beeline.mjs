import { vendorError, vendorJson, vendorResponse, vendorText } from './telephony-vendor-http.mjs';

const endpoint = 'https://cloudpbx.beeline.ru/apis/portal';
const statusRank = { unknown: 0, 'no-answer': 1, missed: 1, answered: 2 };
const unexpectedHistory = 'Билайн вернул ответ в неподдерживаемом формате.';
const recordPageSize = 100;
const recordPageLimit = 4;
const recordDelayMs = 120_000;

function beelineId(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  return id && id !== '.' && id !== '..' && id.length <= 512 && id.isWellFormed() && !/\p{Cc}/u.test(id) ? id : null;
}

function beelineRecordId(value) {
  const id = Number.isSafeInteger(value) ? String(value) : value;
  return typeof id === 'string' && /^\d{1,20}$/u.test(id) ? id : null;
}

function matchPhone(phone) {
  if (typeof phone !== 'string' || !/^\+?[\d\s().-]{7,32}$/u.test(phone.trim())) return null;
  const digits = phone.replace(/\D/gu, '');
  if (!phone.trim().startsWith('+')) {
    if (/^8\d{10}$/u.test(digits)) return '7' + digits.slice(1);
    // The recording list can omit the country code supplied by the call journal.
    if (/^[1-9]\d{9}$/u.test(digits)) return '7' + digits;
  }
  return /^[1-9]\d{6,14}$/u.test(digits) ? digits : null;
}

function recordingKey(direction, phone, userId, duration) {
  const number = matchPhone(phone);
  if (!['INBOUND', 'OUTBOUND'].includes(direction) || !number || !userId || !Number.isSafeInteger(duration) || duration <= 0) return null;
  return JSON.stringify([direction, number, userId, duration]);
}

function beelineCall(row) {
  if (!['INBOUND', 'OUTBOUND'].includes(row?.direction) || !Number.isSafeInteger(row.startDate) ||
      row.startDate <= 0 || row.startDate >= Date.UTC(2100, 0, 1)) return null;
  const incoming = row.direction === 'INBOUND';
  const phone = incoming ? row.phone_from : row.phone_to;
  if (typeof phone !== 'string' || !/^\+?[\d\s().-]{7,32}$/.test(phone.trim()) || phone.replace(/\D/g, '').length < 7) return null;

  const trackingId = beelineId(row.externalTrackingId);
  const id = trackingId ?? `${row.direction}:${row.startDate}:${phone.replace(/\D/g, '')}`;
  // The v2 API spells the answered incoming state RECIEVED.
  const answered = incoming ? ['RECIEVED', 'RECEIVED'].includes(row.status) : row.status === 'PLACED';
  const status = answered ? 'answered' : row.status === 'MISSED' ? (incoming ? 'missed' : 'no-answer') : 'unknown';
  const talkSeconds = row.status === 'MISSED' ? 0
    : answered && Number.isSafeInteger(row.duration) && row.duration >= 0 ? Math.floor(row.duration / 1000) : undefined;
  const userId = beelineId(row.abonent?.userId);
  const matchKey = answered ? recordingKey(row.direction, phone, userId, row.duration) : null;
  const recordingMatch = matchKey ? { key: matchKey, userId, started: row.startDate } : undefined;
  // v2 CDR identifies a possible recording without confirming whether it exists.
  const recording = trackingId && userId && answered && (talkSeconds === undefined || row.duration > 0)
    ? { ref: { trackingId, userId } } : undefined;
  return { id, createdAt: new Date(row.startDate).toISOString(), phone: phone.trim(),
    direction: incoming ? 'incoming' : 'outgoing', status, talkSeconds,
    ...(recording && { recording }), ...(recordingMatch && { recordingMatch }) };
}

async function beelineList(token, path, parameters, { fetcher, signal }) {
  const response = await vendorResponse(fetcher, `${endpoint}${path}?${parameters}`, {
    headers: { Accept: 'application/json', 'X-MPBX-API-AUTH-TOKEN': token },
  }, signal);
  if (response.status === 204) return [];
  const body = await vendorText(response);
  let result;
  try { result = JSON.parse(body); } catch { throw vendorError(unexpectedHistory); }
  if (!Array.isArray(result)) throw vendorError(unexpectedHistory);
  return result;
}

async function beelineHistory({ token }, { from, to, limit, offset, fetcher, signal, checking }) {
  const pageSize = checking ? 10 : Math.max(10, Math.min(100, limit));
  const parameters = new URLSearchParams({ dateFrom: new Date(from).toISOString(), dateTo: new Date(to - 1).toISOString(),
    page: String(Math.floor(offset / pageSize)), pageSize: String(pageSize) });
  const result = await beelineList(token, '/v2/statistics', parameters, { fetcher, signal });
  if (checking) return { rows: [], more: false };
  return { rows: result.slice(0, pageSize).map(beelineCall).filter(Boolean), more: result.length >= pageSize };
}

async function beelineRecordIndex(token, { from, to, fetcher, signal }) {
  const parameters = new URLSearchParams({ dateFrom: new Date(from).toISOString(),
    dateTo: new Date(Math.min(to + recordDelayMs, Date.now())).toISOString() });
  const seen = new Set();
  const records = new Map();
  for (let page = 0; page < recordPageLimit; page++) {
    const batch = await beelineList(token, '/records', parameters, { fetcher, signal });
    if (batch.length > recordPageSize) throw vendorError(unexpectedHistory);
    for (const record of batch) {
      const id = beelineRecordId(record?.id);
      if (!id || seen.has(id)) throw vendorError(unexpectedHistory);
      seen.add(id);
      const key = recordingKey(record.direction, record.phone, beelineId(record.abonent?.userId), record.duration);
      if (!key || !Number.isSafeInteger(record.date) || !Number.isSafeInteger(record.fileSize) || record.fileSize <= 0) continue;
      if (!records.has(key)) records.set(key, []);
      records.get(key).push({ id, date: record.date });
    }
    if (batch.length < recordPageSize) return records;
    parameters.set('id', beelineRecordId(batch.at(-1).id));
  }
  // An incomplete list cannot establish that a match is unique.
  throw vendorError('Билайн ограничил выгрузку записей за выбранный день.');
}

async function enrichRecordings({ token }, calls, options) {
  if (!calls.some((call) => call.recordingMatch)) return calls;
  const records = await beelineRecordIndex(token, options);
  const counts = new Map();
  const candidates = calls.map(({ recordingMatch }) => {
    if (!recordingMatch) return [];
    const { key, started } = recordingMatch;
    const matching = (records.get(key) ?? []).filter(({ date }) => date >= started && date - started <= recordDelayMs);
    for (const { id } of matching) counts.set(id, (counts.get(id) ?? 0) + 1);
    return matching;
  });
  return calls.map((call, index) => {
    const [record] = candidates[index];
    if (candidates[index].length !== 1 || counts.get(record.id) !== 1) return call;
    return { ...call, recording: { ref: { recordId: record.id }, available: true } };
  });
}

async function beelineRecording({ token }, ref, { fetcher, signal }) {
  const recordId = beelineRecordId(ref?.recordId);
  const trackingId = beelineId(ref?.trackingId);
  const userId = beelineId(ref?.userId);
  if (!recordId && (!trackingId || !userId)) return null;

  const identifier = recordId ?? `${encodeURIComponent(trackingId)}/${encodeURIComponent(userId)}`;
  const url = `${endpoint}/v2/records/${identifier}/download`;
  const response = await vendorResponse(fetcher, url, {
    headers: { Accept: 'audio/mpeg, application/octet-stream', 'X-MPBX-API-AUTH-TOKEN': token },
  }, signal, [400, 404]);
  if (response.status === 204 || response.status === 404) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  if (response.status === 400) {
    const body = await vendorText(response, 4096);
    let error;
    try { error = JSON.parse(body); } catch { /* Treat other provider responses as errors. */ }
    if ([body.trim(), error, error?.errorCode, error?.exception, error?.error].includes('RecordNotFound')) return null;
    throw vendorError('Билайн не смог передать запись разговора.');
  }
  return response;
}

function recordingRank(call) {
  const userId = call.recording?.ref?.userId ?? call.recordingMatch?.userId;
  // The same CDR may appear on both an employee leg and the SIP trunk leg.
  if (!userId) return 0;
  return userId.toLowerCase().endsWith('@ip.beeline.ru') ? 1 : 2;
}

function preferCall(current, next) {
  const statusDifference = statusRank[next.status] - statusRank[current.status];
  if (statusDifference) return statusDifference > 0;
  const recordingDifference = recordingRank(next) - recordingRank(current);
  if (recordingDifference) return recordingDifference > 0;
  return (next.talkSeconds ?? 0) >= (current.talkSeconds ?? 0);
}

async function beelineOutbound({ token }, line, phone, { fetcher, signal, assertActive }) {
  const subscriber = beelineId(line?.subscriber);
  if (!subscriber || /[\s\p{Cf}]/u.test(subscriber)) throw vendorError('Укажите логин или добавочный номер сотрудника Билайна.', 422);
  if (!/^\+[1-9]\d{7,12}$/u.test(phone)) throw vendorError('Билайн принимает международный номер из 8–13 цифр.', 422);
  const query = new URLSearchParams({ phoneNumber: phone });
  const url = `${endpoint}/v2/abonents/${encodeURIComponent(subscriber)}/call?${query}`;
  assertActive();
  const result = await vendorJson(fetcher, url, {
    method: 'POST', headers: { Accept: 'application/json', 'X-MPBX-API-AUTH-TOKEN': token },
  }, signal);
  if (!beelineId(result?.callId)) throw vendorError('Билайн не подтвердил запуск звонка.');
}

export const beelineVendor = {
  id: 'beeline', label: 'Билайн',
  credentials: [{ name: 'token', label: 'Токен API Облачной АТС', type: 'password' }],
  help: 'В личном кабинете Облачной АТС Билайн откройте «Настройки» → «API» → «Интеграция по API» и создайте токен. Solve проверит доступ к журналу звонков.',
  docs: [{ label: 'Личный кабинет Облачной АТС', url: 'https://cloudpbx.beeline.ru/new/' },
    { label: 'Интеграция Облачной АТС с CRM', url: 'https://moskva.beeline.ru/business/telephony/cloud-ats/' }],
  intervalMs: 30_000,
  pageSize: 100,
  history: beelineHistory,
  enrichRecordings,
  recording: beelineRecording,
  preferCall,
  outbound: {
    fields: [{ name: 'subscriber', label: 'Логин или добавочный Билайна', type: 'text', maxLength: 512,
      hint: 'Укажите сотрудника из справочника Облачной АТС Билайн.' }],
    start: beelineOutbound,
  },
};
