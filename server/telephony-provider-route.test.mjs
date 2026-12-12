import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { sendRequestError } from './http.mjs';
import { RequestError } from './orders.mjs';
import { createTelephonyProviderRoute } from './telephony-provider-route.mjs';

const secret = 'fixture-private-key-123456';
const id = 'example-vendor';
const branchA = 'service:branch-a';
const branchB = 'service:branch-b';
const branchRole = (editScope, manager) => ({ editScope, canManageTelephony: manager, canUseTelephony: true });
const start = Date.parse('2026-12-04T08:30:00+03:00');

function fixture(history) {
  return { id, label: 'Пример', credentials: [{ name: 'token', label: 'Ключ API', type: 'password' }], docs: [], history };
}

async function serve(context, handlers, actor, outboundAccess) {
  const listener = createServer(async (request, response) => {
    const handler = handlers[request.headers['x-test-branch'] ?? 'a'];
    const auth = { tenant: true, requireServiceSession: () => actor(request), ...outboundAccess };
    try { await handler.handle(request, response, new URL(request.url, 'http://localhost'), auth); }
    catch (error) { sendRequestError(response, error); }
  });
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  context.after(() => listener.close());
  const base = `http://127.0.0.1:${listener.address().port}/api/telephony/providers`;
  return (path = '', { branch = 'a', method = 'GET', body, headers = {} } = {}) => fetch(base + path, {
    method, headers: { ...headers, 'x-test-branch': branch, ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }),
  });
}

test('only registered providers can connect, a read-only check gates saving and the branch journal stays scoped', async (context) => {
  const first = new DatabaseSync(':memory:');
  const second = new DatabaseSync(':memory:');
  const wash = new DatabaseSync(':memory:');
  context.after(() => { first.close(); second.close(); wash.close(); });
  let time = start;
  let a = branchRole(branchA, true);
  let verificationCount = 0;
  let journalReads = 0;
  const options = { production: true, clock: () => time, providers: [fixture(async ({ token }, { checking, limit }) => {
    if (checking) {
      assert.equal(limit, 1);
      verificationCount++;
      if (token === 'invalid') throw new RequestError(422, 'Ключ отклонён.');
      if (token === 'revoked') a = branchRole(branchA, false);
      return { rows: [] };
    }
    assert.equal(token, secret);
    journalReads++;
    return { rows: [
      { id: 'private-vendor-id', createdAt: start + 5000, phone: '+79990000001', direction: 'incoming', status: 'missed', talkSeconds: 0 },
      { id: 'before', createdAt: start - 5000, phone: '+79990000002', direction: 'incoming' },
    ] };
  })] };
  const handlers = { a: createTelephonyProviderRoute(first, ':memory:', 'service', options),
    b: createTelephonyProviderRoute(second, ':memory:', 'service', options),
    wash: createTelephonyProviderRoute(wash, ':memory:', 'wash', options) };
  const request = await serve(context, handlers, (req) => req.headers['x-test-branch'] === 'b' ? branchRole(branchB, true) : a);
  const route = `/${id}/connection`;
  const connect = (token, branch) => request(route, { method: 'POST', branch, body: { credentials: { token } } });
  const journal = '/calls?day=2026-12-04';

  assert.equal((await request('', { branch: 'wash' })).status, 200);
  assert.equal((await request('/hidden/connection', { method: 'POST' })).status, 404);
  assert.equal((await connect('invalid')).status, 422);
  assert.equal((await connect('revoked')).status, 403);
  assert.equal((await request()).status, 403);
  assert.deepEqual(await (await request(journal)).json(), { configured: false, calls: [], outboundProviders: [] });
  a = branchRole(branchA, true);
  const saved = await (await connect(secret)).json();
  assert.equal(saved.configured, true);
  assert.ok(!JSON.stringify(saved).includes(secret));
  assert.ok(!JSON.stringify(first.prepare('SELECT * FROM service_telephony_providers').get()).includes(secret));
  const refreshed = await (await request(route, { method: 'POST', body: { refresh: true } })).json();
  assert.equal(refreshed.connectedAt, saved.connectedAt);
  assert.equal(verificationCount, 4);
  time += 10000;
  const [history, repeated] = await Promise.all([request(journal).then((result) => result.json()), request(journal).then((result) => result.json())]);
  assert.equal(journalReads, 1);
  assert.deepEqual(history, repeated);
  assert.equal(history.calls.length, 1);
  assert.match(history.calls[0].id, /^example-vendor:[A-Za-z0-9_-]{43}$/);
  assert.equal(history.calls[0].status, 'missed');
  assert.ok(!JSON.stringify(history).includes('private-vendor-id'));
  assert.deepEqual(await (await request(journal, { branch: 'b' })).json(), { configured: false, calls: [], outboundProviders: [] });
  assert.deepEqual(await (await request(journal, { branch: 'wash' })).json(), { configured: false, calls: [], outboundProviders: [] });
  assert.equal((await request(route, { method: 'DELETE' })).status, 200);
  assert.deepEqual(await (await request(journal)).json(), { configured: false, calls: [], outboundProviders: [] });
});

test('outgoing calls use the signed-in employee line, require active access and reserve each call once', async (context) => {
  const first = new DatabaseSync(':memory:');
  const second = new DatabaseSync(':memory:');
  context.after(() => { first.close(); second.close(); });
  const manager = randomUUID();
  const employee = randomUUID();
  const unassigned = randomUUID();
  let time = start;
  let operational = true;
  let revoked = false;
  let checkedCalls = 0;
  let releaseCall;
  let dispatched;
  const callArrived = new Promise(resolve => { dispatched = resolve; });
  const callFinished = new Promise(resolve => { releaseCall = resolve; });
  const vendor = { ...fixture(async () => ({ rows: [] })), outbound: {
    fields: [{ name: 'extension', label: 'Линия', type: 'text' }, { name: 'callToken', label: 'Токен', type: 'password' }],
    async start(credentials, line, phone, { assertActive }) {
      if (revoked) operational = false;
      assertActive();
      assert.equal(credentials.token, secret);
      assert.deepEqual(line, { extension: '143', callToken: 'secret-for-outbound' });
      assert.equal(phone, '+79990000001');
      checkedCalls++;
      dispatched();
      await callFinished;
    },
  } };
  const options = { production: true, clock: () => time, providers: [vendor], exolveConnected: () => true };
  const request = await serve(context, { a: createTelephonyProviderRoute(first, ':memory:', 'service', options),
    b: createTelephonyProviderRoute(second, ':memory:', 'wash', options) }, req => {
    const id = req.headers['x-test-user'] ?? manager;
    return { ...branchRole(`session:${id}`, id === manager), account: { id }, canUseTelephony: id !== unassigned };
  }, {
    branchPlugins: {
      requireAvailable() { return { status: operational ? 'ready' : 'disabled' }; },
      requireEnabled() { if (!operational) throw new RequestError(403, 'Плагин выключен.', 'BRANCH_PLUGIN_DISABLED'); },
      requireNewOperation() { if (!operational) throw new RequestError(403, 'Плагин выключен.'); },
    },
    telephonyOutboundAccounts: () => [{ id: manager, name: 'Владелец' }, { id: employee, name: 'Сотрудник' }],
  });
  const callBody = { phone: '+79990000001', requestId: randomUUID() };
  const call = (body = callBody, { user = employee, branch } = {}) => request('/outbound', {
    method: 'POST', branch, headers: { 'x-test-user': user }, body,
  });
  const setup = (account, fields, headers) => request(`/${id}/outbound/${account}`, {
    method: 'PUT', body: { fields, preferred: true }, headers,
  });
  const connect = (token, branch) => request(`/${id}/connection`, { method: 'POST', branch, body: { credentials: { token } } });
  const journal = (user, branch) => request('/calls?day=2026-12-04', { branch, headers: { 'x-test-user': user } });

  assert.equal((await connect(secret)).status, 200);
  assert.equal((await connect(secret, 'b')).status, 200);
  assert.equal((await request()).status, 200);
  assert.equal((await setup(unassigned, { extension: '143', callToken: 'secret-for-outbound' })).status, 404);
  assert.equal((await setup(employee, { extension: '143', callToken: 'secret-for-outbound' }, { 'x-test-user': employee })).status, 403);
  const saved = await setup(employee, { extension: '143', callToken: 'secret-for-outbound' });
  assert.deepEqual(await saved.json(), { configured: true, fields: { extension: '143' }, preferred: true, savedSecrets: ['callToken'] });
  assert.equal((await setup(employee, { extension: '143', callToken: '' })).status, 200);
  assert.doesNotMatch(JSON.stringify(first.prepare('SELECT * FROM service_telephony_outbound_lines').get()), /secret-for-outbound/);
  assert.deepEqual(await (await journal(employee)).json(), { configured: true, receivesNotifications: true, calls: [], outboundProviders: [id] });
  assert.deepEqual((await (await journal(manager)).json()).outboundProviders, []);
  assert.deepEqual((await (await journal(employee, 'b')).json()).outboundProviders, []);
  assert.equal((await journal(unassigned)).status, 403);
  operational = false;
  assert.deepEqual((await (await journal(employee)).json()).outboundProviders, []);
  for (const response of await Promise.all([
    request(), connect('disabled-replacement'), request(`/${id}/connection`, { method: 'DELETE' }),
    request(`/${id}/outbound/${employee}`), setup(employee, { extension: '200', callToken: 'disabled-replacement' }),
    request(`/${id}/outbound/${employee}`, { method: 'DELETE' }),
  ])) {
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, 'BRANCH_PLUGIN_DISABLED');
  }
  operational = true;
  assert.deepEqual(await (await request(`/${id}/outbound/${employee}`)).json(),
    { configured: true, fields: { extension: '143' }, preferred: true, savedSecrets: ['callToken'] });
  assert.equal(checkedCalls, 0);
  assert.equal((await call({ ...callBody, provider: id }, { branch: 'b' })).status, 409);
  assert.equal((await call({ ...callBody, provider: id }, { user: manager })).status, 409);
  assert.equal((await call(callBody, { user: unassigned })).status, 403);
  assert.equal((await call({ ...callBody, phone: '+7;999' })).status, 400);
  assert.deepEqual(await (await call(callBody, { user: manager })).json(), { mode: 'browser', provider: 'exolve', label: 'МТС Exolve' });

  const pending = call();
  await callArrived;
  assert.equal((await call()).status, 409);
  releaseCall();
  const expected = { mode: 'provider', provider: id, label: 'Пример' };
  assert.deepEqual(await (await pending).json(), expected);
  assert.deepEqual(await (await call()).json(), expected);
  assert.equal((await call({ ...callBody, phone: '+79990000002' })).status, 409);
  assert.equal(checkedCalls, 1);
  revoked = true;
  assert.equal((await call({ ...callBody, requestId: randomUUID() })).status, 403);
  assert.equal(checkedCalls, 1);
  revoked = false;
  operational = true;
  time += 1000;
  assert.equal((await connect('replacement')).status, 200);
  assert.deepEqual((await (await journal(employee)).json()).outboundProviders, []);
  assert.equal((await call({ ...callBody, requestId: randomUUID(), provider: id })).status, 409);
  assert.equal(checkedCalls, 1);
});

test('recording playback uses only scoped journal references and supports byte ranges without exposing provider credentials', async (context) => {
  const first = new DatabaseSync(':memory:');
  const second = new DatabaseSync(':memory:');
  context.after(() => { first.close(); second.close(); });
  let time = start;
  let viewer = branchRole(branchA, true);
  let loads = 0;
  let revokeOnLoad = false;
  const audio = Buffer.from('ID3 test recording frame');
  const vendor = fixture(async (_, { checking }) => ({ rows: checking ? [] : ['confirmed', 'unknown', 'absent', 'no-ref', 'invalid-audio'].map((state, index) => ({
    id: 'private-' + state, phone: '+7999000000' + index, direction: 'incoming', status: 'answered',
    createdAt: start + 5000 + index * 1000, talkSeconds: 1,
    ...(state !== 'no-ref' && { recording: { ref: { providerAudioId: 'private-audio-' + state }, available: state === 'confirmed' } }),
  })) }));
  vendor.recording = async ({ token }, { providerAudioId }) => {
    assert.equal(token, secret);
    loads++;
    if (revokeOnLoad) viewer = { ...viewer, canUseTelephony: false };
    if (providerAudioId === 'private-audio-absent') return null;
    if (providerAudioId === 'private-audio-invalid-audio') return new Response('This is not an audio file', { headers: { 'Content-Type': 'audio/mpeg' } });
    return new Response(audio, { headers: { 'Content-Type': 'application/octet-stream' } });
  };
  // A past day still works after its cached journal expires.
  const day = '2026-12-04';
  const options = { production: true, clock: () => time, providers: [vendor] };
  const handlers = { a: createTelephonyProviderRoute(first, ':memory:', 'service', options),
    b: createTelephonyProviderRoute(second, ':memory:', 'service', options) };
  const request = await serve(context, handlers, (req) => req.headers['x-test-branch'] === 'b' ? branchRole(branchB, false) : viewer);
  const connected = await request(`/${id}/connection`, { method: 'POST', body: { credentials: { token: secret } } });
  assert.equal(connected.status, 200);
  time += 86400000;
  const journal = await (await request(`/calls?day=${day}`)).json();
  assert.doesNotMatch(JSON.stringify(journal), /private-audio|private-confirmed|fixture-private-key/);
  assert.equal(journal.calls.length, 5);
  const [confirmed, possible, absent, noRef, invalid] = [...journal.calls].reverse();
  assert.equal(confirmed.recordingAvailable, true);
  assert.equal(possible.recordingPossible, true);
  assert.equal(noRef.recordingPossible, undefined);
  assert.equal(loads, 0, 'loading the journal must not load audio');
  const playback = (call) => `/${id}/recording/${encodeURIComponent(call.id)}?day=${day}`;
  time += 31_000;

  viewer = branchRole(branchA, false);
  assert.equal((await request(playback(noRef))).status, 404);
  assert.equal((await request(playback(confirmed), { branch: 'b' })).status, 404);
  const range = await request(playback(confirmed), { headers: { Range: 'bytes=0-5' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('Content-Range'), `bytes 0-5/${audio.length}`);
  assert.equal(range.headers.get('Content-Type'), 'audio/mpeg');
  assert.equal(range.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await range.arrayBuffer()), audio.subarray(0, 6));
  assert.equal((await request(playback(possible))).status, 200);
  assert.equal((await request(playback(absent))).status, 404);
  assert.equal((await request(playback(invalid))).status, 404);
  revokeOnLoad = true;
  assert.equal((await request(playback(confirmed))).status, 403);
  assert.equal((await request(playback(confirmed))).status, 403);
});

test('credentials are unusable when both settings and the encryption key are copied to a different workspace', async (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'solve-phone-providers-'));
  const original = join(directory, 'office.sqlite');
  const clone = join(directory, 'copy.sqlite');
  const first = new DatabaseSync(original);
  let second;
  context.after(() => { first.close(); second?.close(); rmSync(directory, { recursive: true, force: true }); });
  let time = start;
  const options = { production: true, clock: () => time, providers: [fixture(async (_, { checking }) => {
    assert.equal(checking, true, 'cloned credentials must never be sent to a provider');
    return { rows: [] };
  })] };
  const handlers = { a: createTelephonyProviderRoute(first, original, 'service', options) };
  const request = await serve(context, handlers, () => branchRole(branchA, true));
  await request(`/${id}/connection`, { method: 'POST', body: { credentials: { token: secret } } });
  copyFileSync(original, clone);
  copyFileSync(join(directory, '.office.sqlite.solve-telephony.key'), join(directory, '.copy.sqlite.solve-telephony.key'));
  second = new DatabaseSync(clone);
  handlers.b = createTelephonyProviderRoute(second, clone, 'service', options);
  time += 10000;
  const copied = await (await request('/calls?day=2026-12-04', { branch: 'b' })).json();
  assert.deepEqual(copied.calls, []);
  assert.match(copied.syncError, /Повторно подключите/);
});

test('recording archive enrichment uses the complete journal and keeps the original calls when unavailable', async (context) => {
  const db = new DatabaseSync(':memory:');
  context.after(() => db.close());
  let time = start;
  let archiveReads = 0;
  let archiveUnavailable = false;
  const provider = fixture(async (_, { checking, offset }) => ({
    rows: checking ? [] : [{ id: `vendor-${offset}`, phone: '+79990000001', direction: 'outgoing', status: 'answered',
      createdAt: start + 5000 + offset * 1000, talkSeconds: 1 }],
    more: !checking && offset === 0,
  }));
  provider.pageSize = 1;
  provider.recording = async (_, ref) => {
    assert.equal(ref.id, 'private-archive-id');
    return new Response('ID3 test recording frame', { headers: { 'Content-Type': 'audio/mpeg' } });
  };
  provider.enrichRecordings = async ({ token }, rows) => {
    assert.equal(token, secret);
    assert.deepEqual(rows.map(({ id }) => id), ['vendor-0', 'vendor-1']);
    archiveReads++;
    if (archiveUnavailable) throw new RequestError(502, 'Archive unavailable');
    return [rows[0], { ...rows[1], recording: { available: true, ref: { id: 'private-archive-id' } } }];
  };
  const route = createTelephonyProviderRoute(db, ':memory:', 'service', { clock: () => time, production: true, providers: [provider] });
  const request = await serve(context, { a: route }, () => branchRole(branchA, true));
  assert.equal((await request(`/${id}/connection`, { method: 'POST', body: { credentials: { token: secret } } })).status, 200);
  time += 10_000;
  const journal = '/calls?day=2026-12-04';
  const enriched = await (await request(journal)).json();
  assert.equal(archiveReads, 1);
  assert.deepEqual(enriched.calls.map(({ recordingAvailable }) => recordingAvailable), [true, false]);
  assert.doesNotMatch(JSON.stringify(enriched), /private-archive-id|vendor-1/);
  const result = await request(`/${id}/recording/${encodeURIComponent(enriched.calls[0].id)}?day=2026-12-04`);
  assert.equal(result.status, 200);
  assert.equal(archiveReads, 1, 'playback reuses the already hydrated call');
  assert.match(await result.text(), /^ID3/);
  archiveUnavailable = true;
  time += 31_000;
  const plain = await (await request(journal)).json();
  assert.deepEqual(plain.calls.map(({ id: callId }) => callId), enriched.calls.map(({ id: callId }) => callId));
  assert.deepEqual(plain.calls.map(({ recordingAvailable }) => recordingAvailable), [false, false]);
  assert.equal(plain.syncError, undefined);
});
