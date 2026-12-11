import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { sendRequestError } from './http.mjs';
import { createTelephonyProviderRoute } from './telephony-provider-route.mjs';
import { beelineVendor } from './telephony-vendor-beeline.mjs';

const token = { token: 'fixture-beeline-api-token' };
const from = Date.parse('2026-12-03T21:00:00.000Z');
const to = Date.parse('2026-12-04T21:00:00.000Z');
const endpoint = 'https://cloudpbx.beeline.ru/apis/portal/v2/statistics';
const recordsEndpoint = 'https://cloudpbx.beeline.ru/apis/portal/records';
const officeUser = { userId: 'private-abonent@ims.example' };
const start = Date.parse('2026-12-04T12:45:32.000Z');
const officeCall = { startDate: start, direction: 'INBOUND', phone_from: '+79000000011',
  duration: 3660, status: 'RECIEVED', abonent: officeUser };
const officeRecord = { id: '618522', date: start + 1353, direction: 'INBOUND', phone: '9000000011',
  duration: 3660, fileSize: 1024, abonent: officeUser };
const options = { from, to, limit: 100, offset: 0 };

async function normalizeCalls(...rows) {
  const result = await beelineVendor.history(token, { ...options, fetcher: async () => Response.json(rows) });
  return result.rows;
}

test('Билайн запускает вызов от указанного абонента одним POST-запросом', async () => {
  const { start } = beelineVendor.outbound;
  const signal = new AbortController().signal;
  let authorized = false;
  let attempts = 0;
  const fetcher = async (target, call) => {
    attempts++;
    assert.ok(authorized);
    assert.equal(target, 'https://cloudpbx.beeline.ru/apis/portal/v2/abonents/employee%40ims.example/call?phoneNumber=%2B79000000011');
    assert.equal(call.method, 'POST');
    assert.equal(call.headers['X-MPBX-API-AUTH-TOKEN'], token.token);
    assert.equal(call.body, undefined);
    assert.equal(call.signal, signal);
    assert.equal(call.redirect, 'error');
    return Response.json({ callId: 'private-provider-call-id', externalTrackingId: 'private-tracking-id' });
  };
  await start(token, { subscriber: 'employee@ims.example' }, '+79000000011', { signal, fetcher, assertActive: () => { authorized = true; } });
  assert.equal(attempts, 1);
  await assert.rejects(start(token, { subscriber: 'employee@ims.example' }, '+79000000011', {
    signal, fetcher: assert.fail, assertActive: () => { throw new Error('plugin inactive'); },
  }), /plugin inactive/u);
});

test('Билайн скрывает детали отклонённого вызова и не принимает неполное подтверждение', async () => {
  const { start } = beelineVendor.outbound;
  const attempt = (fetcher) => start(token, { subscriber: '101' }, '+79000000011', { fetcher, assertActive() {} });
  await assert.rejects(attempt(async () => Response.json({ errorCode: token.token }, { status: 403 })),
    (error) => error.status === 422 && !error.message.includes(token.token));
  await assert.rejects(attempt(async () => Response.json({ externalTrackingId: 'fixture' })), { status: 502 });
});

test('Билайн проверяет доступ через защищённый запрос журнала первой страницы', async () => {
  const signal = new AbortController().signal;
  let calls = 0;
  const fetcher = async (target, options) => {
    calls++;
    const url = new URL(target);
    const headers = new Headers(options.headers);
    assert.equal(url.origin + url.pathname, endpoint);
    assert.equal(url.searchParams.get('page'), '0');
    assert.equal(url.searchParams.get('pageSize'), '10');
    assert.equal(Date.parse(url.searchParams.get('dateFrom')), from);
    assert.ok([to, to - 1].includes(Date.parse(url.searchParams.get('dateTo'))));
    assert.equal(headers.get('X-MPBX-API-AUTH-TOKEN'), token.token);
    assert.equal(options.method ?? 'GET', 'GET');
    assert.equal(options.signal, signal);
    assert.equal(options.redirect, 'error');
    assert.doesNotMatch(url.href, /fixture-beeline-api-token/u);
    return Response.json([]);
  };

  assert.equal(beelineVendor.id, 'beeline');
  assert.deepEqual(beelineVendor.credentials.map(({ name, type }) => [name, type]), [['token', 'password']]);
  const result = await beelineVendor.history(token, { from, to, limit: 1, offset: 0, checking: true, signal, fetcher });
  assert.deepEqual(result, { rows: [], more: false });
  assert.equal(calls, 1);
});

test('Билайн приводит входящие, исходящие и пропущенные вызовы к формату журнала', async () => {
  const vendorCalls = [
    { externalTrackingId: 'incoming-received', startDate: from + 5_000, direction: 'INBOUND', phone_from: '+79000000001',
      phone_to: '100', duration: 12_500, status: 'RECIEVED', abonent: { firstName: 'Передавать в журнал не нужно' } },
    { externalTrackingId: 'outgoing-placed', startDate: from + 8_000, direction: 'OUTBOUND', phone_from: '101',
      phone_to: '+79000000002', duration: 45_000, status: 'PLACED', department: 'Отдел' },
    { externalTrackingId: 'incoming-missed', startDate: from + 12_000, direction: 'INBOUND', phone_from: '+79000000003',
      phone_to: '102', duration: 0, status: 'MISSED' },
    { externalTrackingId: 'unknown-direction', startDate: from + 30_000, direction: 'INTERNAL', phone_from: '103', phone_to: '104' },
    { startDate: from + 35_000, direction: 'INBOUND', phone_from: '+79000000004', status: 'RECIEVED' },
    { externalTrackingId: 'invalid-date', startDate: 'не дата', direction: 'INBOUND', phone_from: '+79000000005', status: 'RECIEVED' },
  ];
  const fetcher = async (target) => {
    const { searchParams } = new URL(target);
    assert.equal(searchParams.get('page'), '1');
    assert.equal(searchParams.get('pageSize'), '100');
    return Response.json(vendorCalls);
  };

  const load = () => beelineVendor.history(token, { from, to, limit: 100, offset: 100, fetcher });
  const { rows, more } = await load();
  assert.deepEqual(rows.slice(0, 3).map(({ id, createdAt, direction, status, phone, talkSeconds }) => [id, createdAt, direction, status, phone, talkSeconds]), [
    ['incoming-received', '2026-12-03T21:00:05.000Z', 'incoming', 'answered', '+79000000001', 12],
    ['outgoing-placed', '2026-12-03T21:00:08.000Z', 'outgoing', 'answered', '+79000000002', 45],
    ['incoming-missed', '2026-12-03T21:00:12.000Z', 'incoming', 'missed', '+79000000003', 0],
  ]);
  assert.equal(rows.length, 4);
  assert.match(rows[3].id, /\S/u);
  assert.equal(rows[3].id, (await load()).rows[3].id, 'a call without a vendor ID keeps the same generated ID');
  assert.equal(rows[3].phone, '+79000000004');
  assert.ok(rows.every(({ abonent, phone_from, phone_to, department, durationSeconds }) =>
    [abonent, phone_from, phone_to, department, durationSeconds].every(value => value === undefined)));
  assert.equal(more, false);
});

test('Билайн продолжает постраничную загрузку после полной страницы отфильтрованных строк', async () => {
  const fetcher = async () => Response.json(Array.from({ length: 100 }, (_, id) => ({
    externalTrackingId: `internal-${id}`, direction: 'INTERNAL', startDate: from + 1_000,
  })));
  const result = await beelineVendor.history(token, { from, to, limit: 100, offset: 0, fetcher });
  assert.deepEqual(result, { rows: [], more: true });
});

test('Билайн принимает пустой журнал с кодом 204 при подключении и обновлении', async () => {
  const fetcher = async () => new Response(null, { status: 204 });
  for (const checking of [true, false]) {
    const result = await beelineVendor.history(token, { from, to, limit: 100, offset: 0, fetcher, checking });
    assert.deepEqual(result, { rows: [], more: false });
  }
});

test('Билайн связывает возможную запись с отвеченным разговором и сохраняет запись абонента при дублях', async () => {
  const baseCall = { externalTrackingId: 'private-tracking-id', startDate: from + 5_000, direction: 'INBOUND',
    phone_from: '+79000000001', duration: 12_500, status: 'RECIEVED' };
  const subscriber = { userId: 'private@ims.example', firstName: 'internal name' };
  const fetcher = async (target) => {
    const url = new URL(target);
    assert.equal(url.origin + url.pathname, endpoint);
    return Response.json([
      { ...baseCall, abonent: subscriber },
      { ...baseCall, duration: 20_000, abonent: { userId: 'private@ip.beeline.ru' } },
      { ...baseCall, duration: 150_000 },
      { ...baseCall, status: 'MISSED', abonent: subscriber },
      { ...baseCall, duration: 0, abonent: subscriber },
      { ...baseCall, externalTrackingId: undefined, abonent: subscriber },
    ]);
  };
  const { rows } = await beelineVendor.history(token, { from, to, limit: 100, offset: 0, fetcher });
  assert.deepEqual(rows[0].recording, { ref: { trackingId: 'private-tracking-id', userId: subscriber.userId } });
  assert.ok(rows.slice(2).every(row => !row.recording));
  assert.equal(beelineVendor.preferCall(rows[2], rows[0]), true);
  assert.equal(beelineVendor.preferCall(rows[1], rows[0]), true);
  assert.equal(beelineVendor.preferCall(rows[0], rows[1]), false);
  assert.equal(beelineVendor.preferCall(rows[0], rows[2]), false);
  assert.equal(beelineVendor.preferCall(rows[0], rows[3]), false);
});

test('Билайн загружает аудио с фиксированного адреса и распознаёт отсутствующую запись', async () => {
  const ref = { trackingId: 'private:call/one', userId: 'agent+one@ims.example' };
  const signal = new AbortController().signal;
  const load = (response) => beelineVendor.recording(token, ref, { signal, fetcher: async (target, options) => {
    const url = new URL(target);
    assert.equal(url.origin, 'https://cloudpbx.beeline.ru');
    assert.equal(url.pathname, '/apis/portal/v2/records/private%3Acall%2Fone/agent%2Bone%40ims.example/download');
    assert.equal(url.search, '');
    assert.equal(options.signal, signal);
    assert.equal(options.redirect, 'error');
    assert.equal(new Headers(options.headers).get('X-MPBX-API-AUTH-TOKEN'), token.token);
    return response;
  } });
  const audio = new Response('ID3 example bytes', { headers: { 'Content-Type': 'audio/mpeg' } });
  assert.equal(await load(audio), audio);
  assert.equal(await load(Response.json({ exception: 'RecordNotFound' }, { status: 400 })), null);
  assert.equal(await load(new Response('RecordNotFound', { status: 400 })), null);
  assert.equal(await load(new Response(null, { status: 404 })), null);
  assert.equal(await load(new Response(null, { status: 204 })), null);
  await assert.rejects(load(Response.json({ exception: 'BadRequest', details: token.token }, { status: 400 })), (error) => {
    assert.equal(error.status, 502);
    assert.ok(!error.message.includes(token.token));
    return true;
  });
  await assert.rejects(load(new Response(null, { status: 403 })), { status: 422 });
  assert.equal(await beelineVendor.recording(token, { ...ref, trackingId: '..' }, { signal, fetcher: assert.fail }), null);
});

test('Билайн находит запись без tracking ID и различает соседние звонки по длительности в миллисекундах', async () => {
  const raw = await normalizeCalls({ ...officeCall, startDate: start - 10000, duration: 3619 }, officeCall);
  const signal = new AbortController().signal;
  let requests = 0;
  const audio = new Response('ID3 example bytes', { headers: { 'Content-Type': 'audio/mpeg' } });
  const fetcher = async (target, call) => {
    requests++;
    const url = new URL(target);
    assert.equal(new Headers(call.headers).get('X-MPBX-API-AUTH-TOKEN'), token.token);
    assert.equal(call.signal, signal);
    assert.equal(call.redirect, 'error');
    if (url.origin + url.pathname === recordsEndpoint) {
      assert.equal(Date.parse(url.searchParams.get('dateFrom')), from);
      assert.ok(Date.parse(url.searchParams.get('dateTo')) >= to);
      assert.equal(url.searchParams.has('id'), false);
      return Response.json([officeRecord]);
    }
    assert.equal(url.href, `https://cloudpbx.beeline.ru/apis/portal/v2/records/${officeRecord.id}/download`);
    return audio;
  };
  const calls = await beelineVendor.enrichRecordings(token, raw, { ...options, signal, fetcher });
  assert.deepEqual(calls.map(({ id }) => id), raw.map(({ id }) => id));
  assert.deepEqual(calls.map(({ talkSeconds }) => talkSeconds), [3, 3]);
  assert.equal(calls[0].recording, undefined);
  assert.deepEqual(calls[1].recording, { ref: { recordId: officeRecord.id }, available: true });
  assert.equal(await beelineVendor.recording(token, calls[1].recording.ref, { signal, fetcher }), audio);
  assert.equal(requests, 2);
});

test('Билайн отклоняет неоднозначные и неполные совпадения с записью', async () => {
  const raw = await normalizeCalls(officeCall);
  const twoCalls = await normalizeCalls(officeCall, { ...officeCall, startDate: start - 10000 });
  const lookup = (calls, ...records) => beelineVendor.enrichRecordings(token, calls,
    { ...options, fetcher: async () => Response.json(records) });
  assert.deepEqual(await lookup(twoCalls, officeRecord), twoCalls);
  assert.deepEqual(await lookup(raw, officeRecord, { ...officeRecord, id: '618523', date: start + 2000 }), raw);
  const [domestic] = await lookup(raw, { ...officeRecord, phone: '8 (900) 000-00-11' });
  assert.equal(domestic.recording?.ref.recordId, officeRecord.id);
  assert.deepEqual(await lookup(raw,
    { ...officeRecord, id: '618524', phone: '+79000000012' },
    { ...officeRecord, id: '618525', direction: 'OUTBOUND' },
    { ...officeRecord, id: '618526', abonent: { userId: 'other-abonent@ims.example' } },
    { ...officeRecord, id: '618527', date: start - 1 },
    { ...officeRecord, id: '618528', date: start + 120001 },
    { ...officeRecord, id: '618529', fileSize: 0 },
    { ...officeRecord, id: '618530', phone: '+19000000011' },
    { ...officeRecord, id: '618531', phone: '+9000000011' }), raw);
  assert.deepEqual(await beelineVendor.enrichRecordings(token, raw,
    { ...options, fetcher: async () => new Response(null, { status: 204 }) }), raw);
  await assert.rejects(beelineVendor.enrichRecordings(token, raw,
    { ...options, fetcher: async () => new Response(null, { status: 403 }) }), { status: 422 });
});

test('Билайн загружает следующие страницы записей по ID и не связывает запись по неполной выгрузке', async () => {
  const raw = await normalizeCalls(officeCall);
  const fixturePage = (index) => Array.from({ length: 100 }, (_, id) => ({ id: String(index * 100 + id + 1) }));
  const cursors = [];
  const fetcher = async (target) => {
    cursors.push(new URL(target).searchParams.get('id'));
    return Response.json(cursors.length === 1 ? fixturePage(0) : [officeRecord]);
  };
  const [call] = await beelineVendor.enrichRecordings(token, raw, { ...options, fetcher });
  assert.deepEqual(cursors, [null, '100']);
  assert.equal(call.recording.ref.recordId, officeRecord.id);

  let pages = 0;
  await assert.rejects(beelineVendor.enrichRecordings(token, raw,
    { ...options, fetcher: async () => Response.json(fixturePage(pages++)) }), { status: 502 });
  assert.equal(pages, 4);
});

test('Билайн не принимает неожиданный ответ за пустой журнал и скрывает детали отказа API', async () => {
  const details = { errorCode: 'NotAuthorized', description: token.token };
  const call = (fetcher) => beelineVendor.history(token, { from, to, limit: 1, offset: 0, checking: true, fetcher });
  await assert.rejects(call(async () => Response.json(details, { status: 401 })), (error) => {
    assert.equal(error.status, 422);
    assert.doesNotMatch(error.message, /fixture-beeline-api-token/u);
    return true;
  });
  await assert.rejects(call(async () => Response.json({ unexpected: [] })), { status: 502 });
});

test('Билайн доступен в штатном каталоге и проверенный токен открывает общий журнал звонков', async (context) => {
  const db = new DatabaseSync(':memory:');
  const account = { editScope: 'service:branch-beeline', canManageTelephony: true, canUseTelephony: true };
  const auth = { tenant: true, requireServiceSession: () => account };
  const providerCallId = 'private-beeline-call-id';
  let now = from + 5_000;
  const fetcher = async (target, options) => {
    const url = new URL(target);
    assert.equal(url.origin + url.pathname, endpoint);
    assert.equal(new Headers(options.headers).get('X-MPBX-API-AUTH-TOKEN'), token.token);
    if (url.searchParams.get('pageSize') === '10') return Response.json([]);
    assert.equal(url.searchParams.get('pageSize'), '100');
    return Response.json([
      { externalTrackingId: providerCallId, startDate: from + 10_000, direction: 'INBOUND',
        phone_from: '+79000000001', duration: 0, status: 'MISSED' },
      { externalTrackingId: 'duplicate-leg', startDate: from + 11_000, direction: 'INBOUND',
        phone_from: '+79000000002', duration: 20_000, status: 'RECIEVED' },
      { externalTrackingId: 'duplicate-leg', startDate: from + 12_000, direction: 'INBOUND',
        phone_from: '+79000000002', duration: 0, status: 'MISSED' },
    ]);
  };
  const handler = createTelephonyProviderRoute(db, ':memory:', 'service', { clock: () => now, fetcher, production: true });
  const server = createServer(async (request, response) => {
    try { await handler.handle(request, response, new URL(request.url, 'http://localhost'), auth); }
    catch (error) { sendRequestError(response, error); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(async () => {
    await new Promise(resolve => server.close(resolve));
    db.close();
  });
  const base = `http://127.0.0.1:${server.address().port}/api/telephony/providers`;

  const listing = await (await fetch(base)).json();
  assert.equal(listing.providers.filter(({ id }) => id === beelineVendor.id).length, 1);
  const saved = await fetch(`${base}/beeline/connection`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credentials: token }) });
  assert.equal(saved.status, 200);
  const connection = await saved.json();
  assert.equal(connection.configured, true);
  assert.doesNotMatch(JSON.stringify(connection), /fixture-beeline-api-token/u);

  now += 60_000;
  const history = await (await fetch(`${base}/calls?day=2026-12-04`)).json();
  assert.equal(history.calls.length, 2);
  const call = history.calls.find(({ phone }) => phone === '+79000000001');
  assert.match(call.id, /^beeline:[A-Za-z0-9_-]{43}$/u);
  assert.deepEqual([call.source, call.phone, call.status, call.direction], ['beeline', '+79000000001', 'missed', 'incoming']);
  assert.equal(history.calls.find(({ phone }) => phone === '+79000000002').status, 'answered');
  assert.ok(!JSON.stringify(history).includes(providerCallId));
});
