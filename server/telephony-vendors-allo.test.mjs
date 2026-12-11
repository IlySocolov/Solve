import assert from 'node:assert/strict';
import test from 'node:test';
import { alloVendors } from './telephony-vendors-allo.mjs';

const [{ history, recording, outbound, preferCall }] = alloVendors;
const origin = 'https://webapi.alloincognito.ru:4431';
const authPath = '/api/v1/Auth/integrationapi/';
const callList = '/api/v1/Request/GetCallList';
const callRecord = '/api/v1/Request/GetCallRecordFile';
const fake = { authorizationToken: 'demo.master.signature', numbers: '+7 (999) 000-01-00; 9990000200, 89990000100' };
const from = Date.parse('2026-12-01T21:00:00Z');
const to = Date.parse('2026-12-02T21:00:00Z');
const options = { from, to, limit: 400, offset: 0 };
const baseRow = { abonentNum: '9990000100', extNum: '9990000102', callDate: '2026-12-02 09:00:01' };
const pair = (suffix) => ({ accessToken: `demo.access${suffix}.signature`, refreshToken: `demo.refresh${suffix}.signature` });
const result = (rowset) => Response.json({ error: { errorCode: 0 }, result: { code: 0, rowset } });

test('Allo uses a branch contract number and formats the destination in the provider dialing format', async () => {
  const steps = [];
  const fetcher = async (target, call) => {
    const url = new URL(target);
    assert.equal(url.origin, origin);
    assert.equal(call.redirect, 'error');
    assert.equal(call.method ?? 'GET', 'GET');
    if (url.pathname === authPath + 'create') {
      steps.push('token');
      assert.equal(call.headers.Authorization, 'Bearer ' + fake.authorizationToken);
      return Response.json(pair('first'));
    }
    steps.push('call');
    assert.equal(url.pathname, '/api/v1/Callback/Create');
    assert.equal(url.searchParams.get('PhoneFrom'), '9990000100');
    assert.equal(url.searchParams.get('PhoneTo'), '89000000011');
    assert.equal(call.headers.Authorization, 'Bearer ' + pair('first').accessToken);
    assert.equal(call.cache, 'no-store');
    return Response.json({ result: { code: 0 }, error: { errorCode: 0 } });
  };
  const assertActive = () => { steps.push('active'); };
  await outbound.start(fake, { from: '+7 (999) 000-01-00' }, '+79000000011', { fetcher, assertActive });
  assert.deepEqual(steps, ['token', 'active', 'call']);
  await assert.rejects(outbound.start(fake, { from: '9990000300' }, '+79000000011', { fetcher, assertActive }),
    error => error.status === 422);
  assert.deepEqual(steps, ['token', 'active', 'call']);
});

test('Allo uses the documented read-only journal and checks only the branch phone numbers', async () => {
  let issue = 0;
  const received = [];
  const fetcher = async (target, call) => {
    const url = new URL(target);
    assert.equal(url.origin, origin);
    assert.equal(url.search, '');
    assert.equal(call.redirect, 'error');
    if (url.pathname === authPath + 'create') {
      assert.equal(call.headers.Authorization, 'Bearer ' + fake.authorizationToken);
      assert.equal(call.method, undefined);
      issue++;
      return Response.json(pair('first'));
    }
    assert.equal(url.pathname, callList);
    assert.equal(call.headers.Authorization, 'Bearer ' + pair('first').accessToken);
    assert.equal(call.method, 'POST');
    received.push(JSON.parse(call.body));
    return result([
      { ...baseRow, dDirection: 2, callDuration: '00:00:49', callRecordDuration: '40', callRecordId: 'private-record' },
      { ...baseRow, dDirection: 1, callDate: '2026-12-02T10:01:02+03:00', callDuration: '0' },
      { ...baseRow, dDirection: 2, abonentNum: '9990000333', callDuration: '0', callRecordId: 'outside-branch' },
    ]);
  };
  const [verified, synced] = await Promise.all([
    history(fake, { ...options, fetcher, checking: true }), history(fake, { ...options, fetcher }),
  ]);
  assert.equal(issue, 1);
  assert.deepEqual(verified, { rows: [] });
  assert.deepEqual(received.map(({ nums }) => nums), [['9990000100', '9990000200'], ['9990000100', '9990000200']]);
  assert.deepEqual(received.map(({ periodStart }) => periodStart).sort(), ['2026-12-02 00:00:00', '2026-12-02 23:55:00']);
  assert.ok(received.every(({ periodEnd, isCallRecord }) => periodEnd === '2026-12-02 23:59:59' && isCallRecord === undefined));
  assert.equal(synced.more, false);
  assert.deepEqual(synced.rows.map(({ id, ...call }) => ({ ...call, validId: id.length === 43 })), [
    { createdAt: '2026-12-02T06:00:01.000Z', phone: '+79990000102', direction: 'incoming', status: 'answered', durationSeconds: 49,
      talkSeconds: 40, recording: { ref: { recordFileId: 'private-record' }, available: true }, validId: true },
    { createdAt: '2026-12-02T07:01:02.000Z', phone: '+79990000102', direction: 'outgoing', status: 'no-answer', durationSeconds: 0, talkSeconds: undefined, validId: true },
  ]);
});

test('Allo refreshes cached tokens and creates again only after refresh is rejected', async () => {
  const requests = [];
  const soon = new Date(Date.now() + 10000).toISOString();
  const fetcher = async (target, { headers }) => {
    const path = new URL(target).pathname;
    requests.push([path, headers.Authorization]);
    if (path === callList) return result([]);
    if (path === authPath + 'refresh') return new Response(null, { status: 401 });
    assert.equal(path, authPath + 'create');
    if (requests.length === 1) return Response.json({ ...pair('first'), accessTokenExpiredIn: soon });
    return Response.json(pair('second'));
  };
  for (let times = 0; times < 3; times++) await history(fake, { ...options, fetcher });
  assert.deepEqual(requests, [
    [authPath + 'create', 'Bearer ' + fake.authorizationToken], [callList, 'Bearer ' + pair('first').accessToken],
    [authPath + 'refresh', 'Bearer ' + pair('first').refreshToken], [authPath + 'create', 'Bearer ' + fake.authorizationToken],
    [callList, 'Bearer ' + pair('second').accessToken], [callList, 'Bearer ' + pair('second').accessToken],
  ]);
});

test('Allo uses the journal recording ID and downloads Base64 MP3 with a cached access token', async () => {
  const recordFileId = 'private+record&extra=option';
  const audio = Buffer.from('ID3 fixture audio bytes');
  const signal = new AbortController().signal;
  const requests = [];
  const fetcher = async (target, call) => {
    const url = new URL(target);
    requests.push(url.pathname);
    assert.equal(url.origin, origin);
    assert.equal(call.redirect, 'error');
    assert.equal(call.signal, signal);
    if (url.pathname === authPath + 'create') return Response.json(pair('first'));
    assert.equal(call.headers.Authorization, 'Bearer ' + pair('first').accessToken);
    if (url.pathname === callList) return result([{ ...baseRow, dDirection: 2, callDuration: '20', callRecordId: recordFileId }]);
    assert.equal(url.pathname, callRecord);
    assert.equal(call.method ?? 'GET', 'GET');
    assert.deepEqual([...url.searchParams], [['recordFileId', recordFileId]]);
    assert.ok(!url.href.includes(fake.authorizationToken));
    return Response.json({ error: { errorCode: 0 }, result: { code: 0, filE_NAME: 'private.mp3', fileContent: audio.toString('base64') } });
  };
  const { rows: [call] } = await history(fake, { ...options, fetcher, signal });
  assert.equal(preferCall(call, {}), false);
  assert.equal(preferCall({}, call), true);
  const response = await recording(fake, call.recording.ref, { fetcher, signal });
  assert.deepEqual(requests, [authPath + 'create', callList, callRecord]);
  assert.equal(response.headers.get('Content-Type'), 'audio/mpeg');
  assert.equal(response.headers.get('Content-Length'), String(audio.length));
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), audio);
});

test('Allo rejects malformed and oversized recording replies and sanitizes provider errors', async () => {
  const ref = { recordFileId: 'private-record' };
  const load = (response) => recording(fake, ref, { fetcher: async (target) => new URL(target).pathname === callRecord
    ? response : Response.json(pair('first')) });
  assert.equal(await recording(fake, { recordFileId: '' }, { fetcher: assert.fail }), null);
  assert.equal(await load(new Response(null, { status: 404 })), null);
  assert.equal(await load(Response.json({ result: { code: 0, fileContent: null } })), null);
  await assert.rejects(load(Response.json({ result: { code: 0, fileContent: '!!==' } })), { status: 502 });
  await assert.rejects(load(new Response('{}', { headers: { 'Content-Length': String(50 * 1024 * 1024) } })), { status: 502 });
  await assert.rejects(load(Response.json({ error: { errorCode: 12, errorMessage: fake.authorizationToken }, result: null })),
    (error) => error.status === 502 && !error.message.includes(fake.authorizationToken));
});

test('Allo rejects incomplete configuration and sanitizes denied provider responses', async () => {
  let requests = 0;
  const fetcher = async (target) => {
    requests++;
    if (new URL(target).pathname === authPath + 'create') return Response.json(pair('first'));
    return Response.json({ error: { errorCode: 12, errorMessage: fake.authorizationToken }, result: null });
  };
  await assert.rejects(history({ ...fake, authorizationToken: 'other-api-key' }, { ...options, fetcher }), { status: 422 });
  await assert.rejects(history({ ...fake, numbers: 'https://example.invalid' }, { ...options, fetcher }), { status: 422 });
  assert.equal(requests, 0);
  await assert.rejects(history(fake, { ...options, fetcher }), (error) => error.status === 422 && !error.message.includes(fake.authorizationToken));
});
