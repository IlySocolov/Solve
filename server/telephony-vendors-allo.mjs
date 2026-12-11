import { createHash } from 'node:crypto';
import { vendorDate, vendorError, vendorJson, vendorResponse, vendorText } from './telephony-vendor-http.mjs';

const origin = 'https://webapi.alloincognito.ru:4431';
const hour = 3600000;
const jwtPattern = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){2}$/u;
const pairsByFetcher = new WeakMap();
const invalidResponse = () => vendorError('Алло Инкогнито вернул ответ в неподдерживаемом формате.');
const maxRecordingBytes = 32 * 1024 * 1024;
const maxRecordingResponseBytes = Math.ceil(maxRecordingBytes / 3) * 4 + 65536;

function dateMillis(value) {
  if (typeof value !== 'string') return NaN;
  const date = value.trim().replace(' ', 'T');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/u.test(date)) return NaN;
  return Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/iu.test(date) ? date : `${date}+03:00`);
}

function expiration(token, field, now, lifetime) {
  const bound = now + lifetime;
  const date = dateMillis(field);
  let expiresAt;
  try { expiresAt = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).exp; } catch { /* Use the response time bounds. */ }
  return Math.min(bound, Number.isFinite(date) ? date : bound, Number.isSafeInteger(expiresAt) ? expiresAt * 1000 : bound);
}

const bearer = (token) => ({ Accept: 'application/json', Authorization: `Bearer ${token}` });

async function requestPair(fetcher, action, token, signal) {
  return vendorJson(fetcher, `${origin}/api/v1/Auth/integrationapi/${action}`, { headers: bearer(token) }, signal);
}

async function renewPair(fetcher, previous, authorizationToken, signal) {
  let pair;
  if (previous?.refreshUntil > Date.now()) {
    try { pair = await requestPair(fetcher, 'refresh', previous.refreshToken, signal); }
    catch (error) { if (error.status !== 422) throw error; }
  }
  pair ??= await requestPair(fetcher, 'create', authorizationToken, signal);
  const { accessToken, refreshToken, accessTokenExpiredIn, refreshTokenExpiredIn } = pair ?? {};
  if (![accessToken, refreshToken].every((token) => typeof token === 'string' && token.length < 4096 && jwtPattern.test(token))) {
    throw invalidResponse();
  }
  const now = Date.now();
  const accessUntil = expiration(accessToken, accessTokenExpiredIn, now, 24 * hour);
  const refreshUntil = expiration(refreshToken, refreshTokenExpiredIn, now, 25 * hour);
  if (accessUntil <= now || refreshUntil <= now) throw invalidResponse();
  return { accessToken, refreshToken, accessUntil, refreshUntil };
}

async function getAccessToken(fetcher, authorizationToken, signal) {
  const hash = createHash('sha256').update(authorizationToken).digest('base64url');
  let pairs = pairsByFetcher.get(fetcher);
  if (!pairs) pairsByFetcher.set(fetcher, pairs = new Map());
  const existing = pairs.get(hash);
  if (existing?.pending) return (await existing.pending).accessToken;
  if (existing?.pair.accessUntil > Date.now() + 15000) return existing.pair.accessToken;
  for (const [key, entry] of pairs) {
    if (!entry.pending && entry.pair.refreshUntil <= Date.now()) pairs.delete(key);
  }
  if (!pairs.has(hash) && pairs.size >= 256) {
    const removable = [...pairs].find(([, entry]) => !entry.pending);
    if (!removable) throw vendorError('Алло Инкогнито занят проверкой подключений. Повторите позже.', 429);
    pairs.delete(removable[0]);
  }
  const pending = renewPair(fetcher, existing?.pair, authorizationToken, signal);
  pairs.set(hash, { pending });
  try {
    const pair = await pending;
    pairs.set(hash, { pair });
    return pair.accessToken;
  } catch (error) {
    if (existing?.pair.refreshUntil > Date.now()) pairs.set(hash, existing);
    else pairs.delete(hash);
    throw error;
  }
}

function nationalNumber(value) {
  if (typeof value !== 'string' || !/^\+?[\d\s().-]+$/u.test(value.trim())) return undefined;
  const digits = value.replace(/\D/gu, '');
  if (/^[78]\d{10}$/u.test(digits)) return digits.slice(1);
  return /^[1-9]\d{9}$/u.test(digits) ? digits : undefined;
}

function subscriberNumbers(value) {
  const numbers = value.split(/[,;]/u).map(nationalNumber);
  if (numbers.length > 30 || numbers.some((number) => !number)) {
    throw vendorError('Введите номера договора из личного кабинета через запятую.', 422);
  }
  return [...new Set(numbers)];
}

function callSeconds(value) {
  const input = typeof value === 'string' ? value.trim() : '';
  if (/^\d{1,5}$/u.test(input)) return Number(input);
  const parts = /^(?:(\d{1,2}):)?([0-5]?\d):([0-5]\d)$/u.exec(input);
  return parts ? Number(parts[1] ?? 0) * 3600 + Number(parts[2]) * 60 + Number(parts[3]) : undefined;
}

function alloRecordingId(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  return id && id.length <= 512 && id.isWellFormed() && !/\p{Cc}/u.test(id) ? id : null;
}

function journalRow(row, numbers) {
  if (!numbers.has(nationalNumber(row?.abonentNum)) || ![1, 2].includes(row?.dDirection)) return null;
  const started = dateMillis(row.callDate);
  if (!Number.isFinite(started) || typeof row.extNum !== 'string') return null;
  const countryNumber = nationalNumber(row.extNum);
  const phone = countryNumber && !row.extNum.startsWith('+') ? `+7${countryNumber}` : row.extNum.trim();
  const direction = row.dDirection === 2 ? 'incoming' : 'outgoing';
  const durationSeconds = callSeconds(row.callDuration);
  const talkSeconds = callSeconds(row.callRecordDuration);
  const status = durationSeconds === 0 ? (direction === 'incoming' ? 'missed' : 'no-answer')
    : durationSeconds > 0 || talkSeconds > 0 ? 'answered' : 'unknown';
  const id = createHash('sha256').update(JSON.stringify([started, direction, phone, row.abonentNum, row.redirectNum, row.service])).digest('base64url');
  const recordFileId = alloRecordingId(row.callRecordId);
  const recording = recordFileId ? { ref: { recordFileId }, available: true } : undefined;
  return { id, createdAt: new Date(started).toISOString(), phone, direction, status, durationSeconds, talkSeconds,
    ...(recording && { recording }) };
}

async function alloHistory({ authorizationToken, numbers }, { from, to, limit, offset = 0, fetcher, signal, checking }) {
  if (!jwtPattern.test(authorizationToken)) throw vendorError('Скопируйте authorization token из кабинета Алло Инкогнито.', 422);
  const nums = subscriberNumbers(numbers);
  const accessToken = await getAccessToken(fetcher, authorizationToken, signal);
  const start = checking ? Math.max(from, to - 300000) : from;
  const data = await vendorJson(fetcher, `${origin}/api/v1/Request/GetCallList`, {
    method: 'POST', headers: { ...bearer(accessToken), 'Content-Type': 'application/json' },
    body: JSON.stringify({ nums, periodStart: vendorDate(start), periodEnd: vendorDate(Math.max(start, to - 1)), direction: 0 }),
  }, signal);
  if (data?.error?.errorCode || data?.result?.code) {
    throw vendorError('Алло Инкогнито отклонил выгрузку. Проверьте подключение интеграционного API и номера договора.', 422);
  }
  const rowset = data?.result?.rowset;
  if (!Array.isArray(rowset) && !(rowset === null && data.result.code === 0)) throw invalidResponse();
  if (checking) return { rows: [] };
  const limitToNumbers = new Set(nums);
  const rows = (rowset ?? []).map((row) => journalRow(row, limitToNumbers)).filter(Boolean);
  return { rows: rows.slice(offset, offset + limit), more: rows.length > offset + limit };
}

async function alloRecording({ authorizationToken }, ref, { fetcher, signal }) {
  const recordFileId = alloRecordingId(ref?.recordFileId);
  if (!recordFileId) return null;
  const accessToken = await getAccessToken(fetcher, authorizationToken, signal);
  const query = new URLSearchParams({ recordFileId });
  const response = await vendorResponse(fetcher, `${origin}/api/v1/Request/GetCallRecordFile?${query}`, {
    headers: bearer(accessToken),
  }, signal, [404]);
  if (response.status === 204 || response.status === 404) {
    await response.body?.cancel().catch(() => {});
    return null;
  }

  const body = await vendorText(response, maxRecordingResponseBytes);
  let payload;
  try { payload = JSON.parse(body); } catch { throw invalidResponse(); }
  if (payload?.error?.errorCode || payload?.result?.code) throw vendorError('Алло Инкогнито не смог передать запись разговора.');
  const encoded = payload?.result?.fileContent;
  if (encoded === null || encoded === '') return null;
  if (typeof encoded !== 'string' || encoded.length % 4 !== 0) throw invalidResponse();
  const padding = encoded.endsWith('==') ? 2 : Number(encoded.endsWith('='));
  if (encoded.length / 4 * 3 - padding > maxRecordingBytes) {
    throw vendorError('Запись разговора превышает допустимый размер.');
  }
  if (/[^A-Za-z0-9+/]/u.test(encoded.slice(0, encoded.length - padding))) throw invalidResponse();
  const audio = Buffer.from(encoded, 'base64');
  return new Response(audio, { headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': String(audio.length) } });
}

async function alloOutbound({ authorizationToken, numbers }, line, phone, { fetcher, signal, assertActive }) {
  if (!jwtPattern.test(authorizationToken)) throw vendorError('Скопируйте authorization token из кабинета Алло Инкогнито.', 422);
  const from = nationalNumber(line.from);
  if (!from || !subscriberNumbers(numbers).includes(from)) {
    throw vendorError('Укажите для сотрудника один из номеров договора Алло Инкогнито, настроенных в филиале.', 422);
  }
  const to = /^\+7\d{10}$/u.test(phone) ? `8${phone.slice(2)}` : `810${phone.slice(1)}`;
  const query = new URLSearchParams({ PhoneFrom: from, PhoneTo: to });
  const accessToken = await getAccessToken(fetcher, authorizationToken, signal);
  assertActive();
  const payload = await vendorJson(fetcher, `${origin}/api/v1/Callback/Create?${query}`, {
    headers: bearer(accessToken), cache: 'no-store',
  }, signal);
  if (payload?.error?.errorCode || payload?.result?.code) {
    throw vendorError('Алло Инкогнито отклонил звонок. Проверьте права интеграционного API и номер договора.', 422);
  }
  if (payload?.result?.code !== 0) throw invalidResponse();
}

export const alloVendors = [{
  id: 'allo-incognito', label: 'Алло Инкогнито',
  credentials: [
    { name: 'authorizationToken', label: 'Authorization token', type: 'password' },
    { name: 'numbers', label: 'Номера договора через запятую', type: 'text' },
  ],
  help: 'В кабинете откройте «Виртуальная АТС» → «Интеграционные API», включите доступ и скопируйте authorization token. Используйте этот токен только для SOLVE. Выпуск новой пары токенов может отозвать предыдущую.',
  docs: [{ label: 'Настройка интеграционного API', url: 'https://www.alloincognito.ru/files/api-alloincognito.pdf' },
    { label: 'Документация API', url: `${origin}/docs` }],
  intervalMs: 120000, pageSize: 400, maxPages: 1, history: alloHistory,
  recording: alloRecording,
  outbound: {
    fields: [{ name: 'from', label: 'Номер сотрудника', type: 'text', required: true, maxLength: 32,
      hint: 'Один из номеров договора в настройках филиала, на который оператор примет звонок.' }],
    start: alloOutbound,
  },
  preferCall: (current, next) => Boolean(next.recording) || !current.recording,
}];
