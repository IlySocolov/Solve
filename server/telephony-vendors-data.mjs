import { createHash, createHmac } from 'node:crypto';
import { vendorDate, vendorError, vendorJson, vendorResponse, vendorText } from './telephony-vendor-http.mjs';

const uisSites = { uis: 'https://dataapi.uiscom.ru/v2.0', comagic: 'https://dataapi.comagic.ru/v2.0' };
const uisCallSites = { uis: 'https://callapi.uiscom.ru/v4.0', comagic: 'https://callapi.comagic.ru/v4.0' };
const zadarmaOrigin = 'https://api.zadarma.com';
const telphinOrigin = 'https://apiproxy.telphin.ru';
const mcnJournal = 'https://integration.mcn.ru/api-proxy/protected/api/account/call_log/';
const mcnFiles = 'https://vpbx.mcn.ru/api/protected/files/call';
const mcnOutboundUrl = 'https://vpbx.mcn.ru/api/protected/calls/vpbx/outbound';
const numericId = /^[1-9]\d{0,19}$/u;
const uisFileId = /^[A-Za-z0-9][A-Za-z0-9._~+=-]{0,255}$/u;
const uisFullPath = /^\/[1-9]\d{0,19}\/[A-Za-z0-9][A-Za-z0-9._~+=-]{0,255}\/?$/u;
const uisLegPath = /^\/system\/media\/talk\/[1-9]\d{0,19}\/[A-Za-z0-9][A-Za-z0-9._~+=-]{0,255}\/$/u;
const zadarmaCallId = /^\d{1,20}(?:\.\d{1,20})?$/u;
const zadarmaDownloadPath = /^\/v1\/pbx\/record\/download\/[A-Za-z0-9][A-Za-z0-9._~+=-]+\/[A-Za-z0-9][A-Za-z0-9._~+=-]+\.mp3$/u;
const telphinRecordId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u;
const mcnCallId = /^\d{1,15}-\d{1,15}\.{1,2}\d{1,20}$/u;

function fileUrl(value, origin, path) {
  if (typeof value !== 'string' || value.length > 2048 || !value.startsWith('https://') || /[\s\p{Cc}\\]/u.test(value)) return null;
  const url = URL.parse(value);
  return url?.origin === origin && !url.username && !url.password && !url.hash && path.test(url.pathname) ? url.href : null;
}

async function recordingResponse(fetcher, url, init, signal) {
  const response = await vendorResponse(fetcher, url, init, signal, [404, 410]);
  if (response.ok) return response;
  await response.body?.cancel().catch(() => {});
  return null;
}

function parseDate(value, offsetMinutes) {
  if (typeof value !== 'string') return undefined;
  const date = value.replace(' ', 'T');
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(date);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(date)) return undefined;
  const utc = Date.parse(hasZone ? date : `${date}Z`);
  return Number.isFinite(utc) ? new Date(hasZone ? utc : utc - offsetMinutes * 60_000).toISOString() : undefined;
}

function parsePhone(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function seconds(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined;
}

function directionFor(value) {
  if (value === 'in') return 'incoming';
  if (value === 'out') return 'outgoing';
  return undefined;
}

function unanswered(direction) {
  return direction === 'incoming' ? 'missed' : 'no-answer';
}

function completedCall(id, createdAt, direction, phone, properties) {
  if (!id || !createdAt || !direction) return null;
  return { id: String(id), createdAt, direction, phone, ...properties };
}

function receivedRows(rows, limit, project, more = Array.isArray(rows) && rows.length === limit) {
  if (!Array.isArray(rows)) throw vendorError('Провайдер вернул журнал в неподдерживаемом формате.');
  return { rows: rows.slice(0, limit).filter(row => row && typeof row === 'object').map(project).filter(Boolean), more };
}

function uisRecordingRef(row) {
  const full = fileUrl(row.full_record_file_link, 'https://media.comagic.ru', uisFullPath);
  if (full) return full;
  const communicationId = String(row.communication_id ?? '');
  const leg = Array.isArray(row.call_records) && row.call_records.find(id => typeof id === 'string' && uisFileId.test(id));
  return numericId.test(communicationId) && leg ? `https://app.comagic.ru/system/media/talk/${communicationId}/${leg}/` : null;
}

function uisCall(row) {
  const createdAt = parseDate(row.start_time, 180);
  const endedAt = parseDate(row.finish_time, 180);
  const direction = directionFor(row.direction);
  const talkSeconds = seconds(row.talk_duration);
  let status = 'unknown';
  if (row.is_lost === true) status = unanswered(direction);
  else if (talkSeconds > 0) status = 'answered';
  else if (endedAt && talkSeconds === 0) status = unanswered(direction);
  const ref = uisRecordingRef(row);
  return completedCall(row.id, createdAt, direction, parsePhone(row.contact_phone_number), {
    endedAt, status, talkSeconds, durationSeconds: seconds(row.total_duration), ...(ref && { recording: { ref, available: true } }),
  });
}

async function uisHistory(secret, { from, to, limit, offset = 0, fetcher, signal }) {
  const endpoint = Object.hasOwn(uisSites, secret.portal) && uisSites[secret.portal];
  if (!endpoint) throw vendorError('Выберите портал UIS или CoMagic.', 422);
  const data = await vendorJson(fetcher, endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'get.calls_report',
      params: {
        access_token: secret.accessToken, date_from: vendorDate(from), date_till: vendorDate(to), limit, offset,
        fields: ['id', 'start_time', 'finish_time', 'direction', 'contact_phone_number', 'is_lost', 'talk_duration', 'total_duration',
          'communication_id', 'call_records', 'full_record_file_link'],
        sort: [{ field: 'start_time', order: 'desc' }],
      },
    }),
  }, signal);
  if (data?.error) throw vendorError('UIS / CoMagic отклонил запрос. Проверьте портал, токен, доступ к отчёту по звонкам и ограничения по IP.', 422);
  const total = data?.result?.metadata?.total_items;
  return receivedRows(data?.result?.data, limit, uisCall, Number.isInteger(total) ? offset + limit < total : undefined);
}

function uisRecording(_secret, ref, { fetcher, signal }) {
  const url = fileUrl(ref, 'https://media.comagic.ru', uisFullPath) ?? fileUrl(ref, 'https://app.comagic.ru', uisLegPath);
  return url ? recordingResponse(fetcher, url, {}, signal) : null;
}

async function uisOutbound(secret, line, phone, { fetcher, signal, requestId, assertActive }) {
  const endpoint = Object.hasOwn(uisCallSites, secret.portal) && uisCallSites[secret.portal];
  if (!endpoint) throw vendorError('Выберите портал UIS или CoMagic.', 422);
  const employeeId = Number(line.employeeId);
  if (!numericId.test(line.employeeId) || !Number.isSafeInteger(employeeId)) {
    throw vendorError('Укажите числовой ID сотрудника в UIS / CoMagic.', 422);
  }
  const body = JSON.stringify({
    jsonrpc: '2.0', id: requestId, method: 'start.employee_call',
    params: {
      access_token: line.callApiToken || secret.accessToken, external_id: requestId, first_call: 'employee',
      direction: 'out', switch_at_once: true, use_employee_line_number: true,
      contact: phone.slice(1), employee: { id: employeeId },
    },
  });
  assertActive();
  const data = await vendorJson(fetcher, endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body,
  }, signal);
  if (data?.error) throw vendorError('UIS / CoMagic отклонил звонок. Проверьте права Call API и линию сотрудника.', 422);
  if (!Number.isSafeInteger(data?.result?.data?.call_session_id) || data.result.data.call_session_id < 1) {
    throw vendorError('UIS / CoMagic не подтвердил запуск звонка.');
  }
}

function encodeForm(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*~]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`).replace(/%20/g, '+');
}

async function zadarmaRequest(secret, path, params, fetcher, signal, { lookupRecording = false, assertActive } = {}) {
  if (!/^[\w.-]+$/.test(secret.key)) throw vendorError('Введите Key из раздела API Zadarma.', 422);
  const query = Object.keys(params).sort().map(key => `${encodeForm(key)}=${encodeForm(params[key])}`).join('&');
  const digest = createHash('md5').update(query).digest('hex');
  const signature = createHmac('sha1', secret.secret).update(path + query + digest).digest('hex');
  const url = `${zadarmaOrigin}${path}${query ? `?${query}` : ''}`;
  const init = { headers: { Authorization: `${secret.key}:${Buffer.from(signature).toString('base64')}` } };
  if (assertActive) {
    init.cache = 'no-store';
    assertActive();
  }
  const response = lookupRecording ? await recordingResponse(fetcher, url, init, signal) : await vendorResponse(fetcher, url, init, signal);
  if (!response) return null;
  const body = await vendorText(response);
  let data;
  try {
    // The provider may serialize a decimal call_id as a JSON number. Keep its exact spelling for the recording API.
    data = JSON.parse(body, (key, value, context) => key === 'call_id' && typeof value === 'number' && context?.source
      ? { historyId: value, recordingId: context.source } : value);
  } catch {
    throw vendorError('Провайдер вернул ответ в неподдерживаемом формате.');
  }
  if (data?.status !== 'success') {
    throw vendorError(assertActive ? 'Zadarma отклонил звонок. Проверьте Key, Secret и номер сотрудника.' :
      'Zadarma отклонил запрос. Проверьте Key, Secret и доступ к статистике АТС.', 422);
  }
  return data;
}

function parseZadarmaOffset(value) {
  const match = /^UTC([+-])(\d{1,2})(?::(\d{2}))?$/.exec(value ?? '');
  if (!match || Number(match[2]) > 14 || Number(match[3] ?? 0) > 59) {
    throw vendorError('Zadarma вернул часовой пояс в неподдерживаемом формате.');
  }
  return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3] ?? 0));
}

function dateAtOffset(ms, offsetMinutes = 0) {
  return new Date(ms + offsetMinutes * 60_000).toISOString().slice(0, 19).replace('T', ' ');
}

function zadarmaCall(row, offsetMinutes, direction) {
  const createdAt = parseDate(row.callstart, offsetMinutes);
  const talkSeconds = seconds(row.seconds);
  const status = row.disposition === 'answered' ? 'answered' :
    ['busy', 'cancel', 'no answer'].includes(row.disposition) ? unanswered(direction) : 'unknown';
  const phone = parsePhone(direction === 'incoming' ? row.clid : row.destination);
  const id = row.call_id?.historyId ?? row.call_id;
  const ref = row.call_id?.recordingId ?? String(id ?? '');
  return completedCall(id, createdAt, direction, phone, {
    status, talkSeconds, ...(row.is_recorded === true && zadarmaCallId.test(ref) && { recording: { ref, available: true } }),
  });
}

async function zadarmaHistory(secret, { from, to, limit, offset = 0, fetcher, signal, checking }) {
  const time = await zadarmaRequest(secret, '/v1/info/timezone/', {}, fetcher, signal);
  const zone = parseZadarmaOffset(time.timezone);
  const params = {
    start: dateAtOffset(from, zone), end: dateAtOffset(to, zone), skip: offset, limit, version: 2,
  };
  if (checking) {
    const result = await zadarmaRequest(secret, '/v1/statistics/pbx/', params, fetcher, signal);
    if (!Array.isArray(result.stats)) throw vendorError('Zadarma вернул журнал в неподдерживаемом формате.');
    return { rows: [] };
  }
  const pages = await Promise.all(['in', 'out'].map(async callType => {
    const result = await zadarmaRequest(secret, '/v1/statistics/pbx/', { ...params, call_type: callType }, fetcher, signal);
    return receivedRows(result.stats, limit, row => zadarmaCall(row, zone, directionFor(callType)));
  }));
  return { rows: pages.flatMap(page => page.rows), more: pages.some(page => page.more) };
}

async function zadarmaRecording(secret, ref, { fetcher, signal }) {
  if (typeof ref !== 'string' || !zadarmaCallId.test(ref)) return null;
  const data = await zadarmaRequest(secret, '/v1/pbx/record/request/', { call_id: ref }, fetcher, signal, { lookupRecording: true });
  const url = fileUrl(data?.link, zadarmaOrigin, zadarmaDownloadPath);
  return url ? recordingResponse(fetcher, url, {}, signal) : null;
}

async function zadarmaOutbound(secret, line, phone, { fetcher, signal, assertActive }) {
  if (!/^\+?\d{1,15}$/u.test(line.from)) throw vendorError('Укажите внутренний, внешний или SIP-номер сотрудника Zadarma.', 422);
  if (line.sip && !/^\d{1,15}$/u.test(line.sip)) throw vendorError('Укажите внутренний или SIP-номер для исходящей линии Zadarma.', 422);
  const params = { from: line.from.replace(/^\+/u, ''), to: phone.slice(1), ...(line.sip && { sip: line.sip }) };
  await zadarmaRequest(secret, '/v1/request/callback/', params, fetcher, signal, { assertActive });
}

async function telphinToken(secret, fetcher, signal) {
  const token = await vendorJson(fetcher, `${telphinOrigin}/oauth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: secret.appId, client_secret: secret.appSecret }),
  }, signal);
  if (typeof token?.access_token !== 'string' || !/^[a-zA-Z0-9._~+\/-]+={0,2}$/.test(token.access_token)) {
    throw vendorError('Телфин не выдал токен. Проверьте App ID, App Secret и тип приложения.', 422);
  }
  return token.access_token;
}

function telphinCall(row) {
  const direction = directionFor(row.flow);
  const createdAt = parseDate(row.init_time_gmt, 0);
  const endedAt = parseDate(row.hangup_time_gmt, 0);
  const talkSeconds = seconds(row.bridged_duration);
  let status = 'unknown';
  if (row.result === 'bridged' || talkSeconds > 0) status = 'answered';
  else if (['busy', 'not answered', 'rejected'].includes(row.result) || (endedAt && row.result === 'answered' && talkSeconds === 0)) {
    status = unanswered(direction);
  }
  const legs = Array.isArray(row.cdr) ? row.cdr : [];
  const record = [row, ...legs].find(leg => typeof leg?.record_uuid === 'string' && telphinRecordId.test(leg.record_uuid));
  const ownerId = String(record?.client_owner_id ?? row.client_owner_id ?? '');
  return completedCall(row.call_uuid, createdAt, direction,
    parsePhone(direction === 'incoming' ? row.from_username : row.to_username), {
      endedAt, status, talkSeconds, durationSeconds: seconds(row.duration),
      ...(record && { recording: { ref: { clientId: numericId.test(ownerId) ? ownerId : '@me', recordId: record.record_uuid }, available: true } }),
    });
}

async function telphinHistory(secret, { from, to, limit, offset = 0, fetcher, signal }) {
  const token = await telphinToken(secret, fetcher, signal);
  const query = new URLSearchParams({
    start_datetime: dateAtOffset(from), end_datetime: dateAtOffset(to),
    page: String(Math.floor(offset / limit) + 1), per_page: String(limit), order: 'desc',
  });
  const data = await vendorJson(fetcher, `${telphinOrigin}/api/ver1.0/client/@me/call_history/?${query}`, {
    headers: { Authorization: `Bearer ${token}` },
  }, signal);
  return receivedRows(data?.call_history, limit, telphinCall);
}

async function telphinRecording(secret, ref, { fetcher, signal }) {
  if (typeof ref?.recordId !== 'string' || !telphinRecordId.test(ref.recordId) ||
      (ref.clientId !== '@me' && !numericId.test(ref.clientId))) return null;
  const token = await telphinToken(secret, fetcher, signal);
  return recordingResponse(fetcher, `${telphinOrigin}/api/ver1.0/client/${ref.clientId}/record/${ref.recordId}`, {
    headers: { Authorization: `Bearer ${token}` },
  }, signal);
}

async function telphinOutbound(secret, line, phone, { fetcher, signal, assertActive }) {
  if (!numericId.test(line.extensionId)) throw vendorError('Укажите ID добавочного номера сотрудника в Телфин.', 422);
  const token = await telphinToken(secret, fetcher, signal);
  const endpoint = `${telphinOrigin}/api/ver1.0/extension/${line.extensionId}`;
  const headers = { Authorization: `Bearer ${token}` };
  const extension = await vendorJson(fetcher, `${endpoint}/extension/`, { headers }, signal);
  if (String(extension?.id) !== line.extensionId || extension.type !== 'phone' || extension.status === 'blocked' ||
      !/^\d{1,20}(?:\*\d{1,20})?$/u.test(extension.name)) {
    throw vendorError('Укажите ID действующего внутреннего телефона в Телфин.', 422);
  }
  const body = JSON.stringify({ src_num: [extension.name], dst_num: phone.slice(1) });
  assertActive();
  const data = await vendorJson(fetcher, `${endpoint}/callback/`, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body,
  }, signal);
  if (typeof data?.call_api_id !== 'string' || !data.call_api_id || typeof data?.call_id !== 'string' || !data.call_id) {
    throw vendorError('Телфин не подтвердил запуск звонка. Проверьте права Call API и добавочный номер сотрудника.');
  }
}

function mcnCall(row) {
  const providerType = typeof row.type === 'string' ? row.type.toLowerCase() : '';
  const direction = { inb: 'incoming', inbound: 'incoming', out: 'outgoing', outb: 'outgoing', outbound: 'outgoing' }[providerType];
  const createdAt = parseDate(row.date, 180);
  const endedAt = parseDate(row.end_date, 180);
  const durationSeconds = createdAt && endedAt ? seconds((Date.parse(endedAt) - Date.parse(createdAt)) / 1000) : undefined;
  const talkSeconds = seconds(row.talktime);
  const result = typeof row.status === 'string' ? row.status.toUpperCase() : '';
  let status = 'unknown';
  if (talkSeconds > 0 || ['ANSWER', 'ANSWERED'].includes(result)) status = 'answered';
  else if (['NOANSWER', 'NO ANSWER', 'BUSY', 'CANCEL', 'CANCELLED'].includes(result)) status = unanswered(direction);
  const ref = typeof row.callid === 'string' && status === 'answered' && endedAt && mcnCallId.test(row.callid) ? row.callid : null;
  return completedCall(row.callid, createdAt, direction, parsePhone(direction === 'incoming' ? row.src_num : row.dst_num), {
    endedAt, status, talkSeconds, durationSeconds, ...(ref && { recording: { ref, available: false } }),
  });
}

async function mcnHistory(secret, { from, to, limit, offset = 0, fetcher, signal }) {
  if (!/^\d{1,15}$/.test(secret.accountId) || !/^\d{1,15}$/.test(secret.vpbxId)) {
    throw vendorError('Номер лицевого счёта и ID ВАТС MCN Telecom должны состоять из цифр.', 422);
  }
  const query = new URLSearchParams({
    account_id: secret.accountId, vpbx_id: secret.vpbxId,
    date_from: vendorDate(from).slice(0, 10), date_to: vendorDate(to - 1).slice(0, 10),
    request_detailed: '0', limit: String(limit), offset: String(offset),
  });
  const data = await vendorJson(fetcher, `${mcnJournal}?${query}`, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${secret.token}`, 'x-account-id': secret.accountId },
  }, signal);
  if (data?.success !== 1 && data?.success !== true) {
    throw vendorError('MCN Telecom не предоставил журнал. Проверьте токен, лицевой счёт и ID ВАТС.', 422);
  }
  return receivedRows(data.records, limit, mcnCall);
}

function mcnRecording(secret, ref, { fetcher, signal }) {
  if (typeof ref !== 'string' || !mcnCallId.test(ref) || !/^\d{1,15}$/u.test(secret.accountId) || !/^\d{1,15}$/u.test(secret.vpbxId)) return null;
  const query = new URLSearchParams({ callId: ref, vpbxId: secret.vpbxId, accountId: secret.accountId });
  return recordingResponse(fetcher, `${mcnFiles}?${query}`, {
    headers: { Authorization: `Bearer ${secret.token}`, 'x-account-id': secret.accountId },
  }, signal);
}

async function mcnOutbound(secret, line, phone, { fetcher, signal, assertActive }) {
  if (!/^\d{1,15}$/u.test(secret.accountId) || !/^[1-9]\d{0,14}$/u.test(secret.vpbxId)) {
    throw vendorError('Проверьте номер лицевого счёта и ID ВАТС MCN Telecom.', 422);
  }
  if (!/^\d{1,15}$/u.test(line.fromNumber)) throw vendorError('Укажите внутренний номер сотрудника в ВАТС MCN Telecom.', 422);
  const body = JSON.stringify({ timeoutFrom: 30, vpbxId: Number(secret.vpbxId), fromNumber: line.fromNumber, toNumber: phone.slice(1) });
  assertActive();
  const response = await vendorResponse(fetcher, mcnOutboundUrl, {
    method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json',
      Authorization: `Bearer ${secret.token}`, 'x-account-id': secret.accountId }, body,
  }, signal, [400, 404]);
  await response.body?.cancel().catch(() => {});
  if (!response.ok) throw vendorError('MCN Telecom отклонил звонок. Проверьте ID ВАТС и внутренний номер сотрудника.', 422);
}

export const dataVendors = [
  {
    id: 'uis', label: 'UIS / CoMagic',
    credentials: [
      { name: 'portal', label: 'Портал', type: 'text', options: [{ value: 'uis', label: 'UIS' }, { value: 'comagic', label: 'CoMagic' }] },
      { name: 'accessToken', label: 'Постоянный токен API', type: 'password' },
    ],
    help: 'В кабинете откройте «Аккаунт → Управление пользователями» и выпустите постоянный токен для пользователя с доступом к отчёту по звонкам в Data API. Если задан список разрешённых IP, добавьте адрес сервера SOLVE.',
    docs: [
      { label: 'Как получить токен', url: 'https://www.uiscom.ru/academiya/spravochnyj-centr/integratsiya-s-samopisnymi-crm/kak-poluchit-postoyannyy-klyuch-api/' },
      { label: 'Отчёт по звонкам', url: 'https://www.uiscom.ru/academiya/spravochnyj-centr/dokumentatsiya-api/data_api/report/get_calls_report/' },
      { label: 'Исходящие звонки Call API', url: 'https://www.uiscom.ru/academiya/spravochnyj-centr/dokumentatsiya-api/call_api/create_call/start_employee_call/' },
    ],
    history: uisHistory,
    recording: uisRecording,
    outbound: {
      fields: [
        { name: 'employeeId', label: 'ID сотрудника в UIS / CoMagic', type: 'text', required: true, maxLength: 16,
          hint: 'У сотрудника должна быть доступная линия с виртуальным номером.' },
        { name: 'callApiToken', label: 'Отдельный токен Call API', type: 'password', required: false, maxLength: 512,
          hint: 'Заполните, если токен из настроек интеграции не имеет прав Call API.' },
      ],
      start: uisOutbound,
    },
  },
  {
    id: 'telphin', label: 'Телфин',
    credentials: [{ name: 'appId', label: 'App ID', type: 'text' }, { name: 'appSecret', label: 'App Secret', type: 'password' }],
    help: 'Создайте доверенное приложение «Телфин.Офис» с правом читать историю звонков и скопируйте App ID и App Secret.',
    docs: [
      { label: 'Создание приложения', url: 'https://www.telphin.ru/static/docs/telphin_authorization_manual.pdf' },
      { label: 'Авторизация приложения', url: 'https://www.telphin.ru/subscribers/support/instructions/application-authorization-and-integration-launch' },
      { label: 'Исходящие звонки Call API', url: 'https://ringme-confluence.atlassian.net/wiki/spaces/Ringme/pages/1901921362' },
    ],
    history: telphinHistory,
    recording: telphinRecording,
    outbound: {
      fields: [{ name: 'extensionId', label: 'ID добавочного номера', type: 'text', required: true, maxLength: 20,
        hint: 'ID внутреннего номера типа phone. Приложению нужно право Call API.' }],
      start: telphinOutbound,
    },
  },
  {
    id: 'mcn', label: 'MCN Telecom',
    credentials: [
      { name: 'token', label: 'API-токен', type: 'password' },
      { name: 'accountId', label: 'Номер лицевого счёта', type: 'text' },
      { name: 'vpbxId', label: 'ID виртуальной АТС', type: 'text' },
    ],
    help: 'Скопируйте токен в разделе «Интеграции → Токены». Номер лицевого счёта указан в шапке кабинета. ID ВАТС доступен в разделе «ВАТС → Настройки SIP» или в методе API из инструкции.',
    docs: [
      { label: 'Токен и лицевой счёт', url: 'https://handbook.mcn.ru/ru/integratsii/integratoram/struktura-integratsii-mc-ntelecom--a57d7a01-3b38-4ec4-8d5d-fe8332b0311f/' },
      { label: 'Как получить ID ВАТС', url: 'https://handbook.mcn.ru/ru/integratsii/metody-api/poluchenie-vpbx-id-id-virtualnoy-ats-cherez-metod-api--01e913ac-5ed8-44ae-b856-4d0c5f2c823c/' },
      { label: 'Журнал звонков', url: 'https://help.mcn.ru/ru-RU/support/solutions/articles/43000709517' },
      { label: 'Исходящие с внутреннего номера', url: 'https://handbook.mcn.ru/ru/integratsii/metody-api/vyzov-iskhodyaschego-zvonka-s-vnutrennego-nomera-vats-cherez-api--284de780-5e40-4396-8969-cac1a9f034b1/' },
    ],
    history: mcnHistory,
    recording: mcnRecording,
    outbound: {
      fields: [{ name: 'fromNumber', label: 'Внутренний номер сотрудника', type: 'text', required: true, maxLength: 15,
        hint: 'Укажите внутренний номер в выбранной ВАТС MCN Telecom.' }],
      start: mcnOutbound,
    },
  },
  {
    id: 'zadarma', label: 'Zadarma',
    credentials: [{ name: 'key', label: 'Key', type: 'text' }, { name: 'secret', label: 'Secret', type: 'password' }],
    help: 'Выпустите Key и Secret в личном кабинете Zadarma, в разделе API. Для журнала должна быть настроена виртуальная АТС.',
    docs: [{ label: 'Авторизация и статистика АТС', url: 'https://zadarma.com/ru/support/api/' },
      { label: 'Исходящие звонки', url: 'https://zadarma.com/ru/support/api/#request-callback' }],
    intervalMs: 65_000,
    pageSize: 1000,
    maxPages: 1,
    history: zadarmaHistory,
    recording: zadarmaRecording,
    outbound: {
      fields: [
        { name: 'from', label: 'Номер сотрудника', type: 'text', required: true, maxLength: 16,
          hint: 'Внутренний, внешний или числовой SIP-номер Zadarma.' },
        { name: 'sip', label: 'Исходящая линия АТС', type: 'text', required: false, maxLength: 15,
          hint: 'SIP или внутренний номер, настройки которого определяют Caller ID и запись разговора.' },
      ],
      start: zadarmaOutbound,
    },
  },
];
