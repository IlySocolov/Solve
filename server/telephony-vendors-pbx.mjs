import { createHash, createHmac } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { vendorDate, vendorError, vendorJson, vendorResponse, vendorText } from './telephony-vendor-http.mjs';

const mangoOrigin = 'https://app.mango-office.ru';
const novofonOrigin = 'https://api.novofon.com';
const novofonDataEndpoint = 'https://dataapi-jsonrpc.novofon.ru/v2.0';
const novofonCallEndpoint = 'https://callapi-jsonrpc.novofon.ru/v4.0';
const recordingAccept = 'audio/*, application/octet-stream';
const invalidResponse = () => vendorError('Оператор вернул неизвестный формат журнала.');

function fromWallTime(value, offsetMinutes) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}$/u.test(value)) return NaN;
  return Date.parse(`${value.replace(' ', 'T')}Z`) - offsetMinutes * 60_000;
}

function seconds(value) {
  return value == null || value === '' || !Number.isFinite(Number(value)) ? undefined : Math.max(0, Math.trunc(Number(value)));
}

function call({ id, started, durationSeconds, endedAt, talkSeconds, direction, status, phone, recording }) {
  if (!['number', 'string'].includes(typeof id) || !String(id).trim() || !Number.isFinite(started)
    || Math.abs(started) > 8.64e15 || !direction) return null;
  const end = Number.isFinite(endedAt) ? endedAt : started + (durationSeconds ?? NaN) * 1_000;
  return {
    id: String(id), createdAt: new Date(started).toISOString(),
    ...(Number.isFinite(end) && Math.abs(end) <= 8.64e15 && end >= started && { endedAt: new Date(end).toISOString() }),
    direction, status, phone: String(phone ?? '').trim(), talkSeconds, durationSeconds,
    ...(recording && { recording }),
  };
}

function recordingUrl(value) {
  if (typeof value !== 'string' || value.length > 4_096 || !/^https:\/\//iu.test(value) || /[\s\p{Cc}\p{Cf}\\]/u.test(value)) return null;
  const url = URL.parse(value);
  return url?.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash ? url : null;
}

function novofonMediaUrl(value) {
  const url = recordingUrl(value);
  if (!url) return null;
  if (url.hostname === 'media.novofon.ru' ||
    (url.hostname === 'app.novofon.ru' && /^\/system\/media\/(?:talk|wav)\//u.test(url.pathname)) ||
    (url.hostname === 'api.novofon.com' && url.pathname.startsWith('/v1/pbx/record/download/'))) return url;
  return null;
}

async function recordingResponse(fetcher, url, init, signal) {
  try { return await fetcher(url, { ...init, signal }); }
  catch { throw vendorError('Не удалось получить запись у провайдера телефонии.'); }
}

async function unavailableRecording(response) {
  await response.body?.cancel().catch(() => {});
  if (response.status === 404 || response.status === 410) return null;
  if (response.status === 401 || response.status === 403) throw vendorError('Провайдер отклонил доступ к записи.', 422);
  if (response.status === 429) throw vendorError('Провайдер ограничил частоту запросов. Повторите позже.', 429);
  throw vendorError('Провайдер не смог передать запись разговора.');
}

async function fetchRecording(fetcher, url, signal) {
  const response = await recordingResponse(fetcher, url.href, { headers: { Accept: recordingAccept }, redirect: 'error' }, signal);
  return response.ok ? response : unavailableRecording(response);
}

function mangoForm({ code, signingKey }, parameters) {
  const json = JSON.stringify(parameters);
  const sign = createHash('sha256').update(code + json + signingKey).digest('hex');
  return {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ vpbx_api_key: code, sign, json }),
  };
}

async function mangoOutbound(secret, line, phone, { fetcher, signal, requestId, assertActive }) {
  if (!/^\d{1,16}$/u.test(line?.extension ?? '')) throw vendorError('Укажите внутренний номер сотрудника MANGO OFFICE.', 422);
  const request = mangoForm(secret, { command_id: requestId, from: { extension: line.extension }, to_number: phone.slice(1) });
  assertActive();
  const response = await vendorResponse(fetcher, `${mangoOrigin}/vpbx/commands/callback`, request, signal);
  // MANGO sends the execution result separately to the configured callback receiver.
  await response.body?.cancel().catch(() => {});
}

function mangoDate(ms) {
  return `${vendorDate(ms).replace(' ', 'T')}+03:00`;
}

function mangoCall(row) {
  const type = Number(row?.context_type);
  if (type !== 1 && type !== 2) return null;
  const incoming = type === 1;
  const result = row.context_status == null ? NaN : Number(row.context_status);
  const recordings = Array.isArray(row.context_calls) ? row.context_calls : [];
  const source = recordings.flatMap(leg => [leg, ...(Array.isArray(leg?.members) ? leg.members : [])])
    .flatMap(leg => Array.isArray(leg?.recording_id) ? leg.recording_id : [])
    .find(validMangoRecord);
  return call({
    id: row.entry_id, started: (seconds(row.context_start_time) ?? NaN) * 1_000,
    phone: incoming ? row.caller_number : row.called_number,
    direction: incoming ? 'incoming' : 'outgoing',
    status: result === 1 ? 'answered' : result === 0 ? (incoming ? 'missed' : 'no-answer') : 'unknown',
    talkSeconds: seconds(row.talk_duration), durationSeconds: seconds(row.duration),
    recording: result === 1 && source ? { ref: { id: source }, available: true } : undefined,
  });
}

function validMangoRecord(id) {
  return typeof id === 'string' && /^[a-z\d+:=./_-]{1,256}$/iu.test(id);
}

async function mangoRecording(secret, ref, { fetcher, signal }) {
  if (!validMangoRecord(ref?.id)) return null;
  const request = mangoForm(secret, { recording_id: ref.id, action: 'play' });
  const response = await recordingResponse(fetcher, `${mangoOrigin}/vpbx/queries/recording/post/`,
    { ...request, redirect: 'manual' }, signal);
  if (response.status !== 302) return unavailableRecording(response);
  const url = recordingUrl(response.headers.get('location'));
  await response.body?.cancel().catch(() => {});
  if (url?.hostname !== 'files.mango-office.ru') throw vendorError('MANGO OFFICE вернул неподдерживаемый адрес записи.');
  return fetchRecording(fetcher, url, signal);
}

async function mangoHistory(secret, { from, to, limit, offset, fetcher, signal, checking }) {
  const pageSize = checking ? 1 : [1, 5, 10, 20, 50, 100, 500, 1000, 2000, 5000].find(size => size >= limit) ?? 5000;
  const request = await vendorJson(fetcher, `${mangoOrigin}/vpbx/stats/calls/request/`, mangoForm(secret, {
    start_date: mangoDate(from), end_date: mangoDate(to - 1), limit: pageSize, offset, context_type: [1, 2],
  }), signal);
  if (typeof request?.key !== 'string' || !request.key || request.key.length > 256) throw invalidResponse();
  // The key confirms that the signed request was accepted by the same report API used for the journal.
  if (checking) return { rows: [] };

  const resultRequest = mangoForm(secret, { key: request.key });
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await wait(5_000, undefined, { signal });
    const response = await vendorResponse(fetcher, `${mangoOrigin}/vpbx/stats/calls/result/`, resultRequest, signal);
    if (response.status === 204) continue;
    let result;
    try { result = JSON.parse(await vendorText(response)); } catch { throw invalidResponse(); }
    if (result?.status === 'request' || result?.status === 'work') continue;
    if (result?.status !== 'complete' || !Array.isArray(result.data) || !result.data.every(day => Array.isArray(day?.list))) {
      throw invalidResponse();
    }
    const calls = result.data.flatMap(day => day.list);
    return { rows: calls.slice(0, limit).map(mangoCall).filter(Boolean), more: calls.length >= limit };
  }
  throw vendorError('MANGO OFFICE ещё формирует журнал. Повторите попытку позже.', 503);
}

async function novofonV1(fetcher, signal, { key, secret }, path, params = {}, assertActive) {
  const query = new URLSearchParams(Object.entries(params).sort(([first], [second]) => first.localeCompare(second))).toString();
  const digest = createHash('md5').update(query).digest('hex');
  const hmacHex = createHmac('sha1', secret).update(path + query + digest).digest('hex');
  const signature = Buffer.from(hmacHex).toString('base64');
  assertActive?.();
  const result = await vendorJson(fetcher, `${novofonOrigin}${path}${query ? `?${query}` : ''}`, {
    headers: { Authorization: `${key}:${signature}` },
  }, signal);
  if (result?.status === 'error') throw vendorError('Новофон отклонил запрос. Проверьте Key, Secret и доступ к API.', 422);
  if (result?.status !== 'success') throw invalidResponse();
  return result;
}

async function novofonOutbound(secret, line, phone, { fetcher, signal, assertActive }) {
  if (!/^[a-z\d][a-z\d_.-]{0,63}$/iu.test(line?.subscriber ?? '')) {
    throw vendorError('Укажите внутренний номер или SIP-логин сотрудника Новофон.', 422);
  }
  await novofonV1(fetcher, signal, secret, '/v1/request/callback/', {
    from: line.subscriber, sip: line.subscriber, to: phone.slice(1),
  }, assertActive);
}

async function novofonDataOutbound(secret, line, phone, { fetcher, signal, requestId, assertActive }) {
  if (!/^[1-9]\d{0,14}$/u.test(line?.employeeId ?? '') || !/^\+?[1-9]\d{6,14}$/u.test(line?.callerId ?? '')) {
    throw vendorError('Укажите ID сотрудника и виртуальный номер Новофон 2.0.', 422);
  }
  const options = {
    method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ jsonrpc: '2.0', id: requestId, method: 'start.employee_call', params: {
      access_token: line.callToken || secret.accessToken, first_call: 'employee', switch_at_once: true,
      virtual_phone_number: line.callerId.replace(/^\+/u, ''), contact: phone.slice(1), direction: 'out',
      employee: { id: Number(line.employeeId) }, external_id: requestId,
    } }),
  };
  assertActive();
  const reply = await vendorJson(fetcher, novofonCallEndpoint, options, signal);
  const code = reply?.error?.code;
  if (code === -32029) throw vendorError('Новофон 2.0 ограничил частоту вызовов.', 429);
  if ([-32001, -32002, -32003, -32007, -32008, -32602].includes(code)) {
    throw vendorError('Новофон 2.0 отклонил звонок. Проверьте права Call API, сотрудника и виртуальный номер.', 422);
  }
  const id = reply?.result?.data?.call_session_id;
  if (reply?.error || reply?.jsonrpc !== '2.0' || reply.id !== requestId || !Number.isSafeInteger(id) || id < 1) {
    throw vendorError('Новофон 2.0 не подтвердил запуск звонка.');
  }
}

function novofonOffset(value) {
  const match = /^UTC(?:([+-])(\d{1,2})(?::(\d{2})|\.(\d{1,2}))?)?$/iu.exec(value ?? '');
  if (!match) throw invalidResponse();
  const [, sign, hour, minute, fractional] = match;
  const offset = (Number(hour || 0) * 60 + (fractional ? Number(`0.${fractional}`) * 60 : Number(minute || 0))) * (sign === '-' ? -1 : 1);
  if (Math.abs(offset) > 14 * 60 || Number(minute || 0) > 59) throw invalidResponse();
  return offset;
}

function novofonCall(row, direction, offsetMinutes) {
  const answer = row?.disposition === 'answered';
  const id = String(row?.call_id ?? '');
  return call({
    id: row?.call_id, started: fromWallTime(row?.callstart, offsetMinutes), direction,
    phone: direction === 'incoming' ? row?.clid : row?.destination,
    status: answer ? 'answered' : typeof row?.disposition !== 'string' ? 'unknown'
      : direction === 'incoming' ? 'missed' : 'no-answer',
    talkSeconds: answer ? seconds(row?.seconds) : 0,
    recording: answer && row?.is_recorded === true && validNovofonCallId(id) ? { ref: { id }, available: true } : undefined,
  });
}

function validNovofonCallId(id) {
  return typeof id === 'string' && /^[a-z\d][a-z\d_.:-]{0,255}$/iu.test(id);
}

async function novofonRecording(secret, ref, { fetcher, signal }) {
  if (!validNovofonCallId(ref?.id)) return null;
  const result = await novofonV1(fetcher, signal, secret, '/v1/pbx/record/request/', { call_id: ref.id, lifetime: 180 });
  const links = Array.isArray(result.links) ? result.links.slice(0, 10) : [];
  const url = [result.link, ...links].map(novofonMediaUrl).find(Boolean);
  if (!url && (result.link || links.length)) throw vendorError('Новофон вернул неподдерживаемый адрес записи.');
  return url ? fetchRecording(fetcher, url, signal) : null;
}

async function novofonHistory(secret, { from, to, limit, offset, fetcher, signal }) {
  const timezone = await novofonV1(fetcher, signal, secret, '/v1/info/timezone/');
  const offsetMinutes = novofonOffset(timezone.timezone);
  const localDate = ms => new Date(ms + offsetMinutes * 60_000).toISOString().slice(0, 19).replace('T', ' ');
  const page = await Promise.all(['in', 'out'].map(async type => {
    const result = await novofonV1(fetcher, signal, secret, '/v1/statistics/pbx/', {
      start: localDate(from), end: localDate(to - 1), version: 2, limit, skip: offset, call_type: type,
    });
    if (!Array.isArray(result.stats)) throw invalidResponse();
    return {
      rows: result.stats.map(row => novofonCall(row, type === 'in' ? 'incoming' : 'outgoing', offsetMinutes)).filter(Boolean),
      more: result.stats.length >= limit,
    };
  }));
  return { rows: page.flatMap(result => result.rows), more: page.some(result => result.more) };
}

async function novofonData(fetcher, signal, accessToken, method, params = {}) {
  const reply = await vendorJson(fetcher, novofonDataEndpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, access_token: accessToken } }),
  }, signal);
  if (reply?.error?.code === -32001) throw vendorError('Новофон 2.0 отклонил ключ Data API.', 422);
  if (reply?.error?.code === -32003) throw vendorError('Проверьте права ключа Data API и разрешённые IP-адреса в Новофон 2.0.', 422);
  if (reply?.error?.code === -32029) throw vendorError('Новофон 2.0 ограничил частоту запросов. Повторите позже.', 429);
  if (reply?.jsonrpc !== '2.0' || reply.id !== 1 || !Array.isArray(reply.result?.data)) throw invalidResponse();
  return reply.result;
}

function novofonDataClock(zone) {
  if (typeof zone !== 'string' || !zone) throw invalidResponse();
  let dateFormat;
  try {
    dateFormat = new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
  } catch { throw invalidResponse(); }
  return {
    format: ms => dateFormat.format(ms),
    parse: value => {
      const wall = fromWallTime(value, 0);
      if (!Number.isFinite(wall)) return NaN;
      const nearby = wall - (fromWallTime(dateFormat.format(wall), 0) - wall);
      return wall - (fromWallTime(dateFormat.format(nearby), 0) - nearby);
    },
  };
}

function novofonDataCall(row, clock) {
  if (!['in', 'out'].includes(row?.direction)) return null;
  const incoming = row.direction === 'in';
  const talkSeconds = seconds(row.clean_talk_duration ?? row.talk_duration);
  const status = row.is_lost === true ? (incoming ? 'missed' : 'no-answer')
    : row.is_lost === false || talkSeconds > 0 ? 'answered' : 'unknown';
  return call({
    id: row.id, direction: incoming ? 'incoming' : 'outgoing', status,
    started: clock.parse(row.start_time), endedAt: clock.parse(row.finish_time), phone: row.contact_phone_number,
    talkSeconds, durationSeconds: seconds(row.total_duration), recording: status === 'answered' ? novofonDataRecord(row) : undefined,
  });
}

function novofonDataRecord(row) {
  const full = novofonMediaUrl(row.full_record_file_link);
  if (full) return { ref: { url: full.href }, available: true };
  const recordings = Array.isArray(row.call_records) ? row.call_records : [];
  const recordingId = recordings.find(id => typeof id === 'string' && /^[a-z\d][a-z\d._~-]{0,255}$/iu.test(id));
  const communicationId = String(row.communication_id ?? '');
  if (recordingId && /^[1-9]\d{0,31}$/u.test(communicationId)) {
    return { ref: { url: `https://app.novofon.ru/system/media/talk/${communicationId}/${recordingId}/` }, available: true };
  }
  return undefined;
}

async function novofonDataRecording(_secret, ref, { fetcher, signal }) {
  const url = novofonMediaUrl(ref?.url);
  return url ? fetchRecording(fetcher, url, signal) : null;
}

async function novofonDataHistory({ accessToken }, { from, to, limit, offset, fetcher, signal }) {
  const account = await novofonData(fetcher, signal, accessToken, 'get.account');
  const clock = novofonDataClock(account.data[0]?.timezone);
  const result = await novofonData(fetcher, signal, accessToken, 'get.calls_report', {
    date_from: clock.format(from), date_till: clock.format(to - 1), limit, offset,
    sort: [{ field: 'start_time', order: 'desc' }],
    fields: ['id', 'start_time', 'finish_time', 'direction', 'is_lost', 'contact_phone_number', 'talk_duration', 'clean_talk_duration',
      'total_duration', 'full_record_file_link', 'communication_id', 'call_records'],
  });
  const total = result.metadata?.total_items;
  return {
    rows: result.data.map(row => novofonDataCall(row, clock)).filter(Boolean),
    more: Number.isSafeInteger(total) ? offset + result.data.length < total : result.data.length >= limit,
  };
}

export const pbxVendors = [
  {
    id: 'mango', label: 'MANGO OFFICE',
    credentials: [{ name: 'code', label: 'Уникальный код ВАТС', type: 'text' }, { name: 'signingKey', label: 'Ключ для создания подписи', type: 'password' }],
    help: 'В личном кабинете Виртуальной АТС откройте «Интеграции» → «API-коннектор» и скопируйте код ВАТС и ключ подписи.',
    docs: [{ label: 'Где найти код ВАТС и ключ подписи', url: 'https://developers.mango-office.ru/support/3_produkty-i-prilozheniya/1_virtualnaya-ats-i-lichnyi-kabinet/3_6_nastroyka_ats/2_6_7_integratsii/4_6_7_3_api_konnektor/' }],
    intervalMs: 120_000, requestTimeoutMs: 20_000, history: mangoHistory, recording: mangoRecording,
    outbound: {
      fields: [{ name: 'extension', label: 'Внутренний номер MANGO OFFICE', type: 'text', maxLength: 16 }],
      start: mangoOutbound,
    },
  },
  {
    id: 'novofon', label: 'Новофон',
    credentials: [{ name: 'key', label: 'Key', type: 'text' }, { name: 'secret', label: 'Secret', type: 'password' }],
    help: 'В кабинете Новофон откройте «Пользователи АТС» → «Администратор» → «API». Включите «Использовать ключ API» и скопируйте Key и Secret.',
    docs: [{ label: 'Получение ключей', url: 'https://novofon.com/instructions/integration/Api-Monster/' }, { label: 'Интерфейс API', url: 'https://novofon.com/instructions/api/' }],
    intervalMs: 120_000, history: novofonHistory, recording: novofonRecording,
    outbound: {
      fields: [{ name: 'subscriber', label: 'Внутренний номер или SIP-логин Новофон', type: 'text', maxLength: 64 }],
      start: novofonOutbound,
    },
  },
  {
    id: 'novofon-data', label: 'Новофон 2.0',
    credentials: [{ name: 'accessToken', label: 'Ключ Data API', type: 'password' }],
    help: 'Включите доступ по ключу на вкладке API в карточке администратора АТС. Добавьте IP-адрес сервера SOLVE в список разрешённых IP для API.',
    docs: [{ label: 'Data API 2.0', url: 'https://novofon.github.io/data_api/' }],
    intervalMs: 120_000, history: novofonDataHistory, recording: novofonDataRecording,
    outbound: {
      fields: [
        { name: 'employeeId', label: 'ID сотрудника Новофон 2.0', type: 'text', maxLength: 15 },
        { name: 'callerId', label: 'Виртуальный номер Новофон 2.0', type: 'text', maxLength: 16 },
        { name: 'callToken', label: 'Ключ Call API', type: 'password', required: false,
          hint: 'Заполните, если для вызовов используется отдельный ключ.' },
      ],
      start: novofonDataOutbound,
    },
  },
];
