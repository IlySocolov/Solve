import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';
import { exolveJournalDay, inspectExolve, readExolveJournal } from './exolve-inspection.mjs';
import { RequestError } from './orders.mjs';

const fakeKey = 'fixture-exolve-key';
const official = 'https://api.exolve.ru';
const numbers = official + '/number/customer/v1/GetList';
const history = official + '/statistics/call-history/v2/GetList';
const callInfo = official + '/statistics/call-history/v2/GetInfo';
const sip = official + '/number/customer/v1/GetSIPList';
const attributes = official + '/number/v1/GetAttributes';

test('Exolve diagnostics use documented read methods and keep capability failures independent', async () => {
  const requests = [];
  const now = new Date('2026-12-03T11:00:00Z');
  const result = await inspectExolve(fakeKey, { now, fetcher: async (url, options) => {
    requests.push({ url, options });
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers.Authorization, 'Bearer ' + fakeKey);
    if (url === numbers) return Response.json({ total: 1, numbers: [{
      number_name: '79991112233', application_uuid: 'test-application', application_name: fakeKey, region_name: 'Москва',
      type_name: 'DEF', number_options: { incoming_calls: true, outgoing_calls: false },
      call_forwarding_ipcr: { url: 'https://callback.invalid/?secret=' + fakeKey },
    }] });
    if (url === history) return Response.json({ calls: [{
      call_id: '7285581555017551200', from: '79991114455', to: '79991112233',
      status: 'answered', direction: 'inbound', service: 'sip', duration: 40.1,
      legs: [{ talk_time: 28 }, { talk_time: 17 }], voice_record_exist: true,
      provider_custom: { label: 'custom private value', access_token: fakeKey, fixture_label: true },
    }] });
    if (url === sip) return Response.json({ error: fakeKey }, { status: 403 });
    if (url === attributes) return Response.json({ attributes: {
      call_record: true, call_forwarding_type: 3, call_transcribation: false, speech_analytics: true,
    } });
    assert.fail('Unexpected provider endpoint');
  } });
  assert.equal(result.authentication, 'verified');
  assert.deepEqual(result.period, { from: '2026-11-26T11:00:00.000Z', to: '2026-12-03T11:00:00.000Z' });
  assert.deepEqual(requests.map(({ url }) => url), [numbers, history, sip, attributes]);
  assert.deepEqual(JSON.parse(requests[0].options.body), { limit: 40, offset: 0 });
  assert.deepEqual(JSON.parse(requests[1].options.body), {
    date_from: result.period.from, date_to: result.period.to, limit: 30, offset: 0,
  });
  assert.deepEqual(JSON.parse(requests[3].options.body), { number_code: '79991112233' });
  assert.equal(result.numbers[0].number, '79991112233');
  assert.equal(result.numbers[0].incomingCalls, true);
  assert.equal(result.numbers[0].outgoingCalls, false);
  assert.equal(result.calls[0].id, '7285581555017551200');
  assert.equal(result.calls[0].recording, true);
  assert.equal(result.calls[0].talkSeconds, 28);
  assert.equal(result.numberSettings[0].forwardingType, 3);
  assert.deepEqual(result.capabilities.map(({ id, status }) => [id, status]), [
    ['numbers', 'available'], ['calls', 'available'], ['sip', 'forbidden'], ['numberSettings', 'available'],
  ]);
  const callFields = result.capabilities.find(({ id }) => id === 'calls').fields;
  assert.ok(callFields.includes('calls[].legs[].talk_time'));
  assert.ok(callFields.includes('calls[].provider_custom.label'));
  assert.ok(!callFields.some((name) => /access_token|fixture_label/.test(name)));
  assert.ok(!JSON.stringify(result).includes('custom private value'));
  assert.ok(!JSON.stringify(result).includes(fakeKey));
  assert.ok(!JSON.stringify(result).includes('callback.invalid'));
});

test('Exolve diagnostics separate credentials, empty data, partial settings, redirects and response limits', async () => {
  const invalid = await inspectExolve(fakeKey, { fetcher: async () => Response.json({ error: fakeKey }, { status: 401 }) });
  assert.equal(invalid.authentication, 'invalid');
  assert.ok(invalid.capabilities.slice(0, 3).every(({ status }) => status === 'unauthorized'));
  const empty = await inspectExolve(fakeKey, { fetcher: async () => Response.json({}) });
  assert.equal(empty.authentication, 'verified');
  assert.deepEqual(empty.calls, []);
  const mappedNumbers = Array.from({ length: 60 }, (_, index) => ({ number_name: String(79991110000 + index) }));
  const calls = [];
  const limited = await inspectExolve(fakeKey, { fetcher: async (url, options) => {
    calls.push(url);
    if (url === numbers) return Response.json({ numbers: mappedNumbers,
      extra: Object.fromEntries(Array.from({ length: 200 }, (_, index) => ['custom_' + index, true])),
    });
    if (url === history) return new Response('x'.repeat(260 * 1024));
    if (url === sip) return Response.redirect('https://unrelated.invalid/');
    const number = JSON.parse(options.body).number_code;
    return number.endsWith('000') ? Response.json({ attributes: { call_record: false } })
      : Response.json({ error: fakeKey }, { status: 403 });
  } });
  assert.equal(limited.numbers.length, 40);
  assert.equal(calls.filter((url) => url === attributes).length, 4);
  assert.ok(calls.every((url) => url.startsWith(official + '/')));
  assert.deepEqual(limited.capabilities.map(({ status }) => status), ['available', 'error', 'error', 'partial']);
  assert.equal(limited.capabilities[0].fields.length, 100);
  assert.equal(limited.capabilities[1].fields, undefined);
  assert.equal(limited.numberSettings[0].recordingEnabled, false);
  assert.ok(!JSON.stringify(limited).includes(fakeKey));
  await assert.rejects(inspectExolve('invalid\r\nheader'), { code: 'EXOLVE_API_KEY_REQUIRED' });
});

function callFixture(id, at, fields = {}) {
  return {
    call_id: id, start_time: at, end_time: at, from: '7 (999) 111-44-55', to: '79991112233',
    status: 'answered', direction: 'inbound', duration: 40.1, legs: [{ talk_time: 28 }, { talk_time: 17 }],
    voice_record_exist: true, ...fields,
  };
}

test('Exolve journal applies Moscow day boundaries, connection cutoff, pagination and unique safe call rows', async () => {
  const day = '2026-12-05';
  const connectedAt = '2026-12-04T20:56:00.000Z';
  const now = new Date('2026-12-06T00:00:00Z');
  const mid = '2026-12-05T07:00:00.000Z';
  const requests = [];
  const fetcher = async (url, options) => {
    assert.equal(url, history);
    const body = JSON.parse(options.body);
    requests.push(body);
    const rows = [
      callFixture('1', '2026-12-04T20:59:59.999Z'),
      callFixture('2', '2026-12-04T21:00:00.000Z'),
      callFixture('3', mid, { status: 'NO_ANSWER', direction: 'INBOUND', voice_record_exist: false }),
      callFixture('4', mid, { status: 'busy', direction: 'OUTBOUND', to: '8 (999) 111-66-77' }),
      callFixture('5', mid, { status: 'error' }),
      callFixture('6', '2026-12-05T21:00:00.000Z'),
      callFixture('7', mid, { from: fakeKey }),
      callFixture('8', mid, { direction: 'unknown' }),
      callFixture('9', mid, { to: '79991112233', direction: 'outbound', status: 'ANSWERED' }),
    ];
    return Response.json(body.offset === 0
      ? { calls: [...rows, ...Array.from({ length: 31 }, () => rows[1])] }
      : { calls: [rows[1], callFixture('10', mid)] });
  };
  assert.equal(exolveJournalDay(null, new Date('2026-12-04T21:00:00Z')), day);
  assert.throws(() => exolveJournalDay('2026-11-31'), { code: 'EXOLVE_INVALID_DAY' });
  assert.throws(() => exolveJournalDay('2026-1-01'), { code: 'EXOLVE_INVALID_DAY' });
  const { calls } = await readExolveJournal(fakeKey, { day, connectedAt, now, fetcher });
  assert.deepEqual(requests.map(({ limit, offset }) => [limit, offset]), [[40, 0], [40, 40]]);
  assert.equal(requests[0].date_from, '2026-12-04T21:00:00.000Z');
  assert.equal(requests[0].date_to, '2026-12-05T21:00:00.000Z');
  assert.deepEqual(calls.map(({ id, status }) => [id, status]), [
    ['3', 'missed'], ['4', 'no-answer'], ['5', 'unknown'], ['9', 'answered'], ['10', 'answered'], ['2', 'answered'],
  ]);
  assert.equal(calls.find(({ id }) => id === '4').phone, '+79991116677');
  assert.equal(calls[0].recordingAvailable, false);
  assert.equal(calls[2].talkSeconds, 28);
  assert.equal(calls[2].durationSeconds, 40.1);
  assert.equal(calls[2].createdAt, mid);
  const cutoff = '2026-12-05T07:01:00.000Z';
  assert.deepEqual(await readExolveJournal(fakeKey, { day, connectedAt: cutoff, now, fetcher }), { calls: [] });
  assert.equal(requests[2].date_from, cutoff);
  assert.deepEqual(await readExolveJournal(fakeKey, { day: '2026-12-01', connectedAt, now, fetcher }), { calls: [] });
  assert.equal(requests.length, 4);
});

test('the local Exolve routes save only verified connections, persist safely, and return scoped live data', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'solve-exolve-test-'));
  const database = join(directory, 'fixture.sqlite');
  let workspace = createWorkspace(database, { branchEnterprise: 'service' });
  const actualFetch = fetch;
  const environment = process.env.CRM_MODE;
  const recorded = '7185581555017551200';
  const beforeConnection = '7185581555017551201';
  const badAudio = '7185581555017551202';
  const unavailableAudio = '7185581555017551203';
  const replacementKey = 'verified-new-test-key';
  const rejectedKey = 'invalid-replacement';
  const upstreamRequests = [];
  let connectedAt;
  let newSipName, denySavedKey, sipGate;
  const wav = Buffer.alloc(46);
  wav.write('RIFF');
  wav.write('WAVE', 8);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    upstreamRequests.push({ url, options });
    assert.equal(options.redirect, 'manual');
    const key = options.headers.Authorization.slice('Bearer '.length);
    if (key === rejectedKey || (denySavedKey && key === fakeKey)) return Response.json({ error: key }, { status: 401 });
    assert.ok([fakeKey, replacementKey].includes(key));
    if (url === sip) {
      if (key === fakeKey && sipGate) {
        sipGate.started.resolve();
        await sipGate.release.promise;
      }
      if (newSipName) return Response.json({ sips: [{ sip_resource_id: '13', sip_name: newSipName }] });
    }
    if (url === history) {
      const { limit, date_to } = JSON.parse(options.body);
      if (limit === 30) return Response.json({ calls: [callFixture('900127', '2026-09-10T10:00:00Z')] });
      return Response.json({ calls: [
        callFixture(recorded, date_to),
        callFixture(beforeConnection, '2010-01-01T10:00:00Z'),
      ] });
    }
    if (url === callInfo) {
      const [id] = JSON.parse(options.body).call_id;
      return Response.json(callFixture(id, id === beforeConnection ? '2010-01-01T10:00:00Z' : connectedAt, {
        voice_record_exist: id !== unavailableAudio,
      }));
    }
    if (url === official + '/statistics/download/' + recorded) return new Response(wav, { headers: { 'Content-Type': 'audio/wav' } });
    if (url === official + '/statistics/download/' + badAudio) return new Response(fakeKey, { headers: { 'Content-Type': 'text/html' } });
    assert.ok([numbers, sip].includes(url), url);
    return Response.json({});
  });
  const owner = { canEditClosedOrders: true, editScope: 'owner-scope' };
  const manager = { canEditClosedOrders: true, editScope: 'manager-scope' };
  const receptionist = { canEditClosedOrders: false, editScope: 'reception-scope' };
  const server = createServer((request, response) => {
    const session = { owner, manager, receptionist }[request.headers['x-fixture-role']];
    workspace.handle(request, response, new URL(request.url, 'http://localhost'), {
      requireServiceSession() {
        if (!session) throw new RequestError(401, 'Войдите в CRM.');
        return session;
      },
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    if (environment === undefined) delete process.env.CRM_MODE;
    else process.env.CRM_MODE = environment;
    await new Promise((resolve) => server.close(resolve));
    workspace.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const endpoint = `http://127.0.0.1:${server.address().port}/api/telephony/exolve/`;
  const inspect = (role, query = '', apiKey = fakeKey) => actualFetch(endpoint + 'inspect' + query, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Fixture-Role': role }, body: JSON.stringify({ apiKey }),
  });
  const get = (role, path, headers) => actualFetch(endpoint + path, {
    headers: { 'X-Fixture-Role': role, ...headers },
  });
  const refresh = (role) => actualFetch(endpoint + 'connection/refresh', {
    method: 'POST', headers: { 'X-Fixture-Role': role },
  });

  delete process.env.CRM_MODE;
  assert.equal((await inspect('guest')).status, 401);
  assert.equal((await inspect('receptionist')).status, 403);
  assert.equal((await inspect('owner', '?enterprise=wash')).status, 404);
  assert.equal((await get('guest', 'calls')).status, 401);
  assert.equal((await get('receptionist', 'connection')).status, 403);
  assert.equal((await refresh('guest')).status, 401);
  assert.equal((await refresh('receptionist')).status, 403);
  const disconnected = await refresh('owner');
  assert.equal(disconnected.status, 409);
  assert.equal((await disconnected.json()).code, 'EXOLVE_NOT_CONFIGURED');
  assert.equal((await get('owner', 'calls?day=invalid')).status, 400);
  assert.deepEqual(await (await get('receptionist', 'calls')).json(), { configured: false, connectedAt: null, calls: [] });
  assert.equal(upstreamRequests.length, 0);

  const first = await (await inspect('owner')).json();
  assert.equal(first.configured, true);
  assert.equal(first.inspection.authentication, 'verified');
  assert.equal(first.inspection.calls[0].id, '900127');
  assert.ok(!JSON.stringify(first).includes(fakeKey));
  connectedAt = first.connectedAt;
  const keyFile = readdirSync(directory).find((name) => name.endsWith('.solve-exolve.key'));
  assert.ok(keyFile);
  if (process.platform !== 'win32') assert.equal(statSync(join(directory, keyFile)).mode & 0o777, 0o600);
  const initialMasterKey = readFileSync(join(directory, keyFile));
  assert.equal(initialMasterKey.length, 32);
  const row = workspace.db.prepare('SELECT * FROM service_exolve_connection').get();
  assert.ok(Buffer.from(row.encrypted_key, 'base64').length > fakeKey.length);
  for (const file of readdirSync(directory).filter(name => name.startsWith('fixture.sqlite'))) {
    assert.ok(!readFileSync(join(directory, file)).includes(Buffer.from(fakeKey)));
  }
  assert.ok(!JSON.stringify(row).includes('900127'));
  workspace.close();
  workspace = createWorkspace(database, { branchEnterprise: 'service' });
  const saved = await (await get('manager', 'connection')).json();
  assert.equal(saved.connectedAt, connectedAt);
  assert.deepEqual(saved.inspection.calls, []);
  assert.ok(!JSON.stringify(saved).includes(fakeKey));
  assert.ok(!JSON.stringify(saved).includes(row.encrypted_key));

  newSipName = 'Новая линия';
  const refreshed = await (await refresh('manager')).json();
  assert.equal(refreshed.refreshed, true);
  assert.equal(refreshed.connectedAt, connectedAt);
  assert.equal(refreshed.inspection.sips[0].name, newSipName);
  assert.deepEqual(readFileSync(join(directory, keyFile)), initialMasterKey);
  assert.ok(!JSON.stringify(refreshed).includes(fakeKey));
  assert.deepEqual((await (await get('owner', 'connection')).json()).inspection.sips, refreshed.inspection.sips);
  denySavedKey = true;
  const failedRefresh = await (await refresh('owner')).json();
  assert.equal(failedRefresh.refreshed, false);
  assert.equal(failedRefresh.configured, true);
  assert.equal(failedRefresh.connectedAt, connectedAt);
  assert.equal(failedRefresh.inspection.authentication, 'invalid');
  const savedAfterFailure = await (await get('owner', 'connection')).json();
  assert.equal(savedAfterFailure.inspection.authentication, 'verified');
  assert.equal(savedAfterFailure.inspection.sips[0].name, newSipName);
  denySavedKey = false;

  const beforeJournal = upstreamRequests.length;
  const results = await Promise.all([get('receptionist', 'calls'), get('manager', 'calls')]);
  const [firstJournal, secondJournal] = await Promise.all(results.map((result) => result.json()));
  assert.deepEqual(firstJournal, secondJournal);
  assert.equal(firstJournal.calls[0].id, recorded);
  assert.equal(firstJournal.calls[0].phone, '+79991114455');
  assert.equal(firstJournal.calls.length, 1);
  assert.equal(upstreamRequests.length, beforeJournal + 1);
  assert.deepEqual((await (await get('manager', 'calls?day=2010-01-01')).json()).calls, []);
  assert.equal(upstreamRequests.length, beforeJournal + 1);

  const beforeRecordings = upstreamRequests.length;
  assert.equal((await get('guest', 'recording/' + recorded)).status, 401);
  assert.equal(upstreamRequests.length, beforeRecordings);
  assert.equal((await get('receptionist', 'recording/' + beforeConnection)).status, 404);
  assert.equal((await get('receptionist', 'recording/' + unavailableAudio)).status, 404);
  assert.equal(upstreamRequests.length, beforeRecordings + 2);
  const audio = await get('receptionist', 'recording/' + recorded, { Range: 'bytes=8-11' });
  assert.equal(audio.status, 206);
  assert.equal(audio.headers.get('content-type'), 'audio/wav');
  assert.equal(audio.headers.get('content-range'), 'bytes 8-11/46');
  assert.equal(await audio.text(), 'WAVE');
  const unexpectedAudio = await get('receptionist', 'recording/' + badAudio);
  assert.equal(unexpectedAudio.status, 404);
  assert.ok(!(await unexpectedAudio.text()).includes(fakeKey));

  const rejected = await (await inspect('owner', '', rejectedKey)).json();
  assert.equal(rejected.configured, true);
  assert.equal(rejected.connectedAt, connectedAt);
  assert.equal(rejected.inspection.authentication, 'invalid');
  assert.ok(!JSON.stringify(rejected).includes(rejectedKey));
  assert.equal((await (await inspect('manager')).json()).connectedAt, connectedAt);
  sipGate = { started: Promise.withResolvers(), release: Promise.withResolvers() };
  const oldRefresh = refresh('owner');
  let replaced;
  try {
    await sipGate.started.promise;
    replaced = await (await inspect('manager', '', replacementKey)).json();
  } finally {
    sipGate.release.resolve();
  }
  const staleRefresh = await oldRefresh;
  assert.equal(staleRefresh.status, 409);
  assert.equal((await staleRefresh.json()).code, 'EXOLVE_CONNECTION_CHANGED');
  assert.ok(replaced.connectedAt > connectedAt);
  assert.equal((await (await get('owner', 'connection')).json()).connectedAt, replaced.connectedAt);
  assert.equal((await (await get('receptionist', 'calls')).json()).configured, true);
  assert.equal(upstreamRequests.at(-1).options.headers.Authorization, 'Bearer ' + replacementKey);

  const beforeSaas = upstreamRequests.length;
  process.env.CRM_MODE = 'saas';
  assert.equal((await inspect('owner')).status, 404);
  assert.equal((await get('owner', 'connection')).status, 404);
  assert.equal((await refresh('owner')).status, 404);
  assert.equal((await get('receptionist', 'calls')).status, 404);
  assert.equal((await get('receptionist', 'recording/' + recorded)).status, 404);
  assert.equal(upstreamRequests.length, beforeSaas);

  delete process.env.CRM_MODE;
  unlinkSync(join(directory, keyFile));
  const missingKey = await (await get('receptionist', 'calls')).json();
  // The ten-second cache may already contain the last fetch. A different day forces a key read.
  const missingAcrossDays = await (await get('receptionist', 'calls?day=2080-01-01')).json();
  assert.equal(missingKey.configured, true);
  assert.match(missingAcrossDays.syncError, /сохранённый ключ/);
  const recovered = await (await inspect('owner', '', replacementKey)).json();
  assert.ok(recovered.connectedAt > replaced.connectedAt);
  assert.equal((await (await get('receptionist', 'calls')).json()).calls[0].id, recorded);
});
