import { RequestError } from './orders.mjs';

const origin = 'https://api.exolve.ru';
const endpoints = {
  numbers: '/number/customer/v1/GetList',
  calls: '/statistics/call-history/v2/GetList',
  call: '/statistics/call-history/v2/GetInfo',
  sip: '/number/customer/v1/GetSIPList',
  numberSettings: '/number/v1/GetAttributes',
};
const labels = {
  numbers: 'Подключённые номера',
  calls: 'История звонков',
  sip: 'SIP ID',
  numberSettings: 'Настройки номеров',
};
const limits = { numbers: 40, calls: 30, sip: 30, numberSettings: 4 };
const maxResponseBytes = 256 * 1024;
const maxFieldPaths = 100;
const inspectionTimeoutMs = 6_000;
const periodMs = 7 * 24 * 60 * 60 * 1000;
const journalPageLimit = 40;
const journalPages = 4;
const maxRecordingBytes = 16 * 1024 * 1024;
const missedStatuses = new Set(['busy', 'no_answer', 'canceled', 'rejected']);

export function inspectionKey(value) {
  const key = typeof value === 'string' ? value.trim() : '';
  if (!/^[\x21-\x7e]{1,2048}$/.test(key)) {
    throw new RequestError(400, 'Введите API-ключ приложения МТС Exolve.', 'EXOLVE_API_KEY_REQUIRED');
  }
  return key;
}

async function responseBuffer(response, limit) {
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    return null;
  }
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > limit) return null;
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  } catch {
    return null;
  }
}

async function responseJson(response) {
  const buffer = await responseBuffer(response, maxResponseBytes);
  if (!buffer) return null;
  try {
    const value = JSON.parse(buffer.toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function unavailable(status, error) {
  return { status, error };
}

function discoveredFields(data, apiKey) {
  const paths = new Set();
  const key = apiKey.toLowerCase();
  let inspected = 0;
  function safeName(name) {
    if (!/^[a-z][a-z0-9_-]{0,47}$/i.test(name) || /bearer|auth|token|key|secret|password|passwd|passphrase|credential|cookie/i.test(name)) return false;
    const lower = name.toLowerCase();
    if (lower.includes(key)) return false;
    for (let index = 0; index + 6 <= lower.length; index++) {
      if (key.includes(lower.slice(index, index + 6))) return false;
    }
    return true;
  }
  function walk(value, prefix, depth) {
    if (!value || typeof value !== 'object' || depth > 6 || inspected++ >= 1500 || paths.size >= maxFieldPaths) return;
    if (Array.isArray(value)) {
      for (const child of value.slice(0, 12)) walk(child, prefix + '[]', depth + 1);
      return;
    }
    for (const [name, child] of Object.entries(value)) {
      if (!safeName(name)) continue;
      const path = prefix ? prefix + '.' + name : name;
      paths.add(path);
      if (paths.size >= maxFieldPaths) break;
      walk(child, path, depth + 1);
      if (paths.size >= maxFieldPaths) break;
    }
  }
  walk(data, '', 0);
  return [...paths].sort();
}

async function readExolve(fetcher, id, key, body, signal, discover = true) {
  try {
    const response = await fetcher(origin + endpoints[id], {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal,
    });
    if (!response.ok) {
      const errorBody = response.status === 400 ? await responseJson(response) : null;
      if (response.status !== 400) await response.body?.cancel();
      const tokenError = [errorBody?.error, errorBody?.message].some((value) =>
        typeof value === 'string' && /malformed token|failed to parse token|invalid api[- ]?key|unauthorized/i.test(value));
      if (response.status === 401 || tokenError) {
        return unavailable('unauthorized', 'МТС Exolve отклонил API-ключ.');
      }
      if (response.status === 403) return unavailable('forbidden', 'У API-ключа нет доступа к этим данным.');
      if (response.status === 429) return unavailable('error', 'МТС Exolve временно ограничил число запросов.');
      return unavailable('error', 'МТС Exolve не вернул данные для этой проверки.');
    }
    const data = await responseJson(response);
    if (!data) return unavailable('error', signal.aborted ? 'МТС Exolve не ответил вовремя.' : 'Не удалось прочитать ответ МТС Exolve.');
    return { status: 'available', data, ...(discover && { fields: discoveredFields(data, key) }) };
  } catch {
    return unavailable('error', signal.aborted ? 'МТС Exolve не ответил вовремя.' : 'Не удалось связаться с МТС Exolve.');
  }
}

function measurement(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function boolean(value) {
  return typeof value === 'boolean' ? value : null;
}

function timestamp(value) {
  const moment = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(moment) ? new Date(moment).toISOString() : null;
}

function visibleText(key, value) {
  return typeof value === 'string' && !value.includes(key) ? value.slice(0, 120) : null;
}

function numericValue(key, value) {
  const digits = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  return typeof digits === 'string' && /^\+?\d{1,20}$/.test(digits) ? visibleText(key, digits) : null;
}

function projectCall(row, key) {
  const talkTimes = Array.isArray(row.legs)
    ? row.legs.slice(0, 32).map((leg) => measurement(leg?.talk_time)).filter((value) => value !== null) : [];
  return {
    id: numericValue(key, row.call_id),
    from: visibleText(key, row.from),
    to: visibleText(key, row.to),
    startedAt: timestamp(row.start_time),
    endedAt: timestamp(row.end_time),
    direction: visibleText(key, row.direction),
    status: visibleText(key, row.status),
    service: visibleText(key, row.service),
    durationSeconds: measurement(row.duration),
    talkSeconds: talkTimes.length ? Math.max(...talkTimes) : null,
    recording: boolean(row.voice_record_exist),
  };
}

function limitedList(result, field, project, limit) {
  if (result.status !== 'available') return result;
  const rows = result.data[field];
  const total = measurement(result.data.total);
  if (rows == null && (!Object.keys(result.data).length || total === 0)) {
    return { status: 'available', rows: [], fields: result.fields, ...(total === 0 && { total }) };
  }
  if (!Array.isArray(rows)) return unavailable('error', 'Ответ МТС Exolve не содержит ожидаемый список.');
  const items = rows.slice(0, limit).flatMap((row) => row && typeof row === 'object' && !Array.isArray(row) ? [project(row)] : []);
  return { status: 'available', rows: items, fields: result.fields, ...(total !== null && { total }) };
}

export async function inspectExolve(apiKey, { fetcher = fetch, now = new Date() } = {}) {
  const key = inspectionKey(apiKey);
  const signal = AbortSignal.timeout(inspectionTimeoutMs);
  const text = (value) => visibleText(key, value);
  const numericId = (value) => numericValue(key, value);
  const setup = (id, body) => readExolve(fetcher, id, key, body, signal);
  const to = now.toISOString();
  const from = new Date(now.getTime() - periodMs).toISOString();
  const numbers = setup('numbers', { limit: limits.numbers, offset: 0 }).then((result) =>
    limitedList(result, 'numbers', (row) => {
      const options = Array.isArray(row.number_options) ? row.number_options[0] : row.number_options;
      return {
        number: numericId(row.number_name),
        applicationId: text(row.application_uuid),
        applicationName: text(row.application_name),
        type: text(row.type_name),
        region: text(row.region_name),
        incomingCalls: boolean(options?.incoming_calls),
        outgoingCalls: boolean(options?.outgoing_calls),
      };
    }, limits.numbers));
  const calls = setup('calls', { date_from: from, date_to: to, limit: limits.calls, offset: 0 }).then((result) =>
    limitedList(result, 'calls', (row) => projectCall(row, key), limits.calls));
  const sip = setup('sip', { limit: limits.sip, offset: 0 }).then((result) =>
    limitedList(result, 'sips', (row) => ({
      id: numericId(row.sip_resource_id),
      name: text(row.sip_name),
      username: text(row.user_name),
      displayNumber: numericId(row.cli),
    }), limits.sip));
  const numberSettings = numbers.then(async (result) => {
    const samples = [...new Set((result.rows ?? []).map(({ number }) => number?.replace(/^\+/, '')).filter(Boolean))]
      .slice(0, limits.numberSettings);
    if (!samples.length) return unavailable('skipped', 'Для проверки настроек нужен хотя бы один подключённый номер.');
    const checked = await Promise.all(samples.map(async (number) => {
      const detail = await setup('numberSettings', { number_code: number });
      if (detail.status !== 'available') return { row: { number, status: detail.status, error: detail.error } };
      const fields = detail.data.attributes;
      if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
        return { row: { number, ...unavailable('error', 'Ответ МТС Exolve не содержит настроек номера.') } };
      }
      const forwardingType = typeof fields.call_forwarding_type === 'string'
        ? text(fields.call_forwarding_type) : measurement(fields.call_forwarding_type);
      return {
        fields: detail.fields,
        row: {
          number, status: 'available', recordingEnabled: boolean(fields.call_record), forwardingType,
          transcriptionEnabled: boolean(fields.call_transcribation), speechAnalyticsEnabled: boolean(fields.speech_analytics),
        },
      };
    }));
    const rows = checked.map(({ row }) => row);
    const fields = [...new Set(checked.flatMap((entry) => entry.fields ?? []))].sort().slice(0, maxFieldPaths);
    const count = rows.filter(({ status }) => status === 'available').length;
    if (count === rows.length) return { status: 'available', rows, count, fields };
    const status = count ? 'partial' : rows.every(({ status }) => status === rows[0].status) ? rows[0].status : 'error';
    return { status, rows, count, ...(count && { fields }), error: 'Не удалось получить настройки всех проверенных номеров.' };
  });
  const checks = await Promise.all([numbers, calls, sip, numberSettings]);
  const ids = ['numbers', 'calls', 'sip', 'numberSettings'];
  const capabilities = checks.map(({ status, error, rows, count, total, fields }, index) => {
    const id = ids[index];
    return { id, label: labels[id], status, limit: limits[id], ...(rows && { count: count ?? rows.length }),
      ...(total !== undefined && { total }), ...(fields && { fields }), ...(error && { error }) };
  });
  const available = capabilities.some(({ status }) => status === 'available' || status === 'partial');
  const attempted = capabilities.filter(({ status }) => status !== 'skipped');
  const authentication = available ? 'verified' : attempted.every(({ status }) => status === 'unauthorized') ? 'invalid' : 'unverified';
  return {
    provider: 'exolve', authentication, checkedAt: to, period: { from, to }, capabilities,
    numbers: checks[0].rows ?? [], calls: checks[1].rows ?? [], sips: checks[2].rows ?? [], numberSettings: checks[3].rows ?? [],
  };
}

const moscowDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' });

export function exolveJournalDay(value, now = new Date()) {
  if (value === null) return moscowDay.format(now);
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? timestamp(value + 'T00:00:00Z') : null;
  if (!parsed || parsed.slice(0, 10) !== value) {
    throw new RequestError(400, 'Укажите дату журнала звонков.', 'EXOLVE_INVALID_DAY');
  }
  return value;
}

function normalizedPhone(value) {
  if (!value || !/^\+?[\d\s().-]+$/.test(value)) return null;
  const digits = value.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('8') && !value.startsWith('+')) return '+7' + digits.slice(1);
  return /^[1-9]\d{6,14}$/.test(digits) ? '+' + digits : null;
}

function journalCall(row) {
  const providerDirection = row.direction?.toLowerCase();
  const providerStatus = row.status?.toLowerCase();
  const direction = providerDirection === 'inbound' ? 'incoming' : providerDirection === 'outbound' ? 'outgoing' : null;
  const phone = normalizedPhone(direction === 'incoming' ? row.from : row.to);
  if (!row.id || !/^\d{1,20}$/.test(row.id) || !direction || !phone || !row.startedAt) return null;
  return {
    id: row.id,
    phone,
    direction,
    status: providerStatus === 'answered' ? 'answered' :
      missedStatuses.has(providerStatus) ? (direction === 'incoming' ? 'missed' : 'no-answer') : 'unknown',
    createdAt: row.startedAt,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    durationSeconds: row.durationSeconds,
    talkSeconds: row.talkSeconds,
    recordingAvailable: row.recording === true,
  };
}

export async function readExolveJournal(key, { day, connectedAt, fetcher = fetch, now = new Date() }) {
  const start = Date.parse(day + 'T00:00:00+03:00');
  const end = start + 24 * 60 * 60 * 1000;
  const from = Math.max(start, Date.parse(connectedAt));
  const to = Math.min(end, now.getTime());
  if (from >= to) return { calls: [] };
  const date_from = new Date(from).toISOString();
  const date_to = new Date(to).toISOString();
  const signal = AbortSignal.timeout(inspectionTimeoutMs);
  const calls = new Map();
  let truncated = false;
  let syncError;
  for (let pageNumber = 0; pageNumber < journalPages; pageNumber++) {
    const offset = pageNumber * journalPageLimit;
    const result = await readExolve(fetcher, 'calls', key, { date_from, date_to, limit: journalPageLimit, offset }, signal, false);
    const page = limitedList(result, 'calls', (row) => projectCall(row, key), journalPageLimit);
    if (page.status !== 'available') {
      syncError = page.error;
      break;
    }
    for (const row of page.rows) {
      if (!row.startedAt || row.startedAt < date_from || row.startedAt > date_to || Date.parse(row.startedAt) >= end) continue;
      const call = journalCall(row);
      if (call) calls.set(call.id, call);
    }
    const rawCount = result.data.calls?.length ?? 0;
    if (rawCount < journalPageLimit || (page.total !== undefined && offset + journalPageLimit >= page.total)) break;
    truncated = pageNumber === journalPages - 1;
  }
  return {
    calls: [...calls.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
    ...(truncated && { truncated }),
    ...(syncError && { syncError }),
  };
}

export function signedAudioMime(buffer) {
  if (buffer.length < 12) return null;
  const first = buffer.toString('ascii', 0, 4);
  if (first === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WAVE') return 'audio/wav';
  if (first === 'OggS') return 'audio/ogg';
  if (first.startsWith('ID3') || (buffer[0] === 255 && (buffer[1] & 224) === 224)) return 'audio/mpeg';
  return null;
}

export async function readExolveRecording(key, { id, connectedAt, authorize, fetcher = fetch }) {
  const unavailableError = () => new RequestError(404, 'Запись разговора недоступна.', 'EXOLVE_RECORDING_UNAVAILABLE');
  if (!/^\d{1,20}$/.test(id)) throw unavailableError();
  const info = await readExolve(fetcher, 'call', key, { call_id: [id] }, AbortSignal.timeout(inspectionTimeoutMs), false);
  if (info.status !== 'available') {
    throw new RequestError(502, info.error, 'EXOLVE_RECORDING_CHECK_FAILED');
  }
  const call = projectCall(info.data, key);
  if (call.id !== id || !call.startedAt || call.startedAt < connectedAt || !call.recording) throw unavailableError();
  authorize();
  try {
    const response = await fetcher(origin + '/statistics/download/' + id, {
      method: 'GET', headers: { Authorization: 'Bearer ' + key, Accept: 'audio/*, application/octet-stream' },
      redirect: 'manual', signal: AbortSignal.timeout(15_000),
    });
    const declared = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (!response.ok || (declared && !declared.startsWith('audio/') && declared !== 'application/octet-stream')) {
      await response.body?.cancel();
      throw unavailableError();
    }
    const data = await responseBuffer(response, maxRecordingBytes);
    const mime = data && signedAudioMime(data);
    if (!mime) throw unavailableError();
    return { data, mime };
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(502, 'МТС Exolve не передал запись разговора.', 'EXOLVE_RECORDING_DOWNLOAD_FAILED');
  }
}
