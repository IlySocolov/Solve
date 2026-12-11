import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';
import { createExolveLive, exolveWebhookPath } from './exolve-live.mjs';
import { sendRequestError } from './http.mjs';
import { RequestError } from './orders.mjs';

const relayOrigin = 'https://exolve-fixture.invalid';
const tenant = 'test-tenant';
const appA = 'c9c5031b-ad9b-4453-b6f8-bd1b14455791';
const appB = '178ec145-6898-4b06-a92a-75f63cb57046';
const numberA = '79991114455';
const numberB = '79991116677';
const caller = '79991112233';
const firstId = '7135909209505402880';
const secondId = '7135909209505402881';

function readEvents(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  return {
    async next() {
      for (;;) {
        const open = buffer.indexOf('\n\n');
        if (open !== -1) {
          const frame = buffer.slice(0, open);
          buffer = buffer.slice(open + 2);
          const data = frame.split('\n').find((line) => line.startsWith('data: '));
          if (data) {
            assert.match(frame, /event: call/);
            return JSON.parse(data.slice(6));
          }
        } else {
          const chunk = await reader.read();
          assert.equal(chunk.done, false);
          buffer += decoder.decode(chunk.value, { stream: true });
        }
      }
    },
    close() { return reader.cancel(); },
  };
}

test('Exolve webhook registration survives relay restart and rotates only with a new connection', () => {
  const db = new DatabaseSync(':memory:');
  try {
    assert.equal(createExolveLive(db), null);
    assert.throws(() => createExolveLive(db, { callbackOrigin: 'https://exolve-fixture.invalid/path' }));
    const connectedAt = '2026-03-26T14:00:00.000Z';
    const live = createExolveLive(db, { callbackOrigin: relayOrigin });
    const first = live.forScope(tenant, 'a');
    const detached = live.forScope(tenant, 'b');
    assert.deepEqual(first.snapshot(), { enabled: false, calls: [] });
    assert.deepEqual(first.settings(null), { callbackUrl: null });
    const url = new URL(first.settings(connectedAt).callbackUrl);
    assert.equal(url.origin, relayOrigin);
    assert.match(url.pathname, /^\/exolve\/events\/[A-Za-z0-9_-]{43}$/);
    assert.notEqual(detached.settings(connectedAt).callbackUrl, url.href);
    const restarted = createExolveLive(db, { callbackOrigin: 'https://other-exolve-fixture.invalid' });
    assert.equal(new URL(restarted.forScope(tenant, 'a').settings(connectedAt).callbackUrl).pathname, url.pathname);
    assert.deepEqual(first.snapshot(), { enabled: true, calls: [] });
    first.connectionChanged(connectedAt);
    assert.equal(first.settings(connectedAt).callbackUrl, url.href);
    first.connectionChanged('2026-03-26T15:00:00.000Z');
    assert.deepEqual(first.snapshot(), { enabled: false, calls: [] });
    assert.notEqual(first.settings('2026-03-26T15:00:00.000Z').callbackUrl, url.href);
  } finally {
    db.close();
  }
});

test('service and wash SSE and scoped Exolve webhooks preserve call progression, isolation and expiry', async (t) => {
  const db = new DatabaseSync(':memory:');
  const branches = { a: createWorkspace(':memory:', { branchEnterprise: 'service' }),
    b: createWorkspace(':memory:', { branchEnterprise: 'wash' }) };
  const actualFetch = fetch;
  const productionMode = process.env.CRM_MODE;
  delete process.env.CRM_MODE;
  let now = Date.now();
  let telephonyStatus = 'ready';
  const live = createExolveLive(db, { callbackOrigin: relayOrigin, now: () => now });
  const authorization = {
    owner: { canEditClosedOrders: true, editScope: 'owner-scope' },
    manager: { canEditClosedOrders: true, editScope: 'manager-scope' },
    reception: { canEditClosedOrders: false, editScope: 'reception-scope' },
  };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const isA = options.headers.Authorization === 'Bearer fixture-a';
    if (url.endsWith('GetAttributes')) return Response.json({ attributes: { call_record: true } });
    if (url === 'https://api.exolve.ru/number/customer/v1/GetList') {
      return Response.json({ numbers: [{ number_name: isA ? numberA : numberB, application_uuid: isA ? appA : appB }] });
    }
    return Response.json({});
  });
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const webhook = exolveWebhookPath.exec(url.pathname);
    try {
      if (webhook) return await live.receive(req, res, webhook[1], ({ branchId }) => {
        const profile = branches[branchId]?.exolveLiveProfile();
        return profile && { ...profile, acceptNewCalls: branchId !== 'a' || telephonyStatus === 'ready' };
      });
      const branchId = url.pathname[1];
      url.pathname = url.pathname.slice(2);
      const branchPlugins = req.headers['x-fixture-plugin'] === '1' ? {
        requireAvailable(key) {
          assert.equal(key, 'telephony');
          return { status: telephonyStatus };
        },
      } : undefined;
      return await branches[branchId].handle(req, res, url, {
        branchPlugins,
        exolveLive: live.forScope(tenant, branchId),
        requireServiceSession() {
          const session = authorization[req.headers['x-fixture-role']];
          if (!session) throw new RequestError(401, 'Войдите в CRM.');
          return session;
        },
      });
    } catch (error) {
      if (error instanceof RequestError) return sendRequestError(res, error);
      res.writeHead(500);
      res.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    if (productionMode === undefined) delete process.env.CRM_MODE;
    else process.env.CRM_MODE = productionMode;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    for (const workspace of Object.values(branches)) workspace.close();
    db.close();
  });
  const read = (scope, action, role = 'owner', usePlugin = false) => actualFetch(base + '/' + scope + '/api/telephony/exolve/' + action, {
    headers: { 'X-Fixture-Role': role, ...(usePlugin && { 'X-Fixture-Plugin': '1' }) }, signal: AbortSignal.timeout(8000),
  });
  const inspect = (scope) => actualFetch(base + '/' + scope + '/api/telephony/exolve/inspect', {
    method: 'POST', headers: { 'X-Fixture-Role': 'owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey: 'fixture-' + scope }),
  });
  assert.equal((await read('a', 'events', 'guest')).status, 401);
  assert.equal((await read('a', 'events/settings', 'reception')).status, 403);
  assert.deepEqual(await (await read('a', 'events/settings')).json(), { callbackUrl: null });

  const firstStream = readEvents(await read('a', 'events', 'reception'));
  assert.deepEqual(await firstStream.next(), { enabled: false, calls: [] });
  const firstConnection = await (await inspect('a')).json();
  assert.equal(firstConnection.configured, true);
  assert.equal((await inspect('b')).status, 200);
  const firstPath = new URL((await (await read('a', 'events/settings', 'manager')).json()).callbackUrl).pathname;
  const secondPath = new URL((await (await read('b', 'events/settings')).json()).callbackUrl).pathname;
  assert.deepEqual(await firstStream.next(), { enabled: true, calls: [] });
  const refreshed = await actualFetch(base + '/a/api/telephony/exolve/connection/refresh', {
    method: 'POST', headers: { 'X-Fixture-Role': 'manager' },
  });
  assert.equal((await refreshed.json()).connectedAt, firstConnection.connectedAt);
  assert.equal(new URL((await (await read('a', 'events/settings')).json()).callbackUrl).pathname, firstPath);
  const second = live.forScope(tenant, 'b');
  const hookRoute = firstPath.replace('/exolve/events/', '/api/exolve-live/');
  const hookRouteB = secondPath.replace('/exolve/events/', '/api/exolve-live/');
  const post = (body, path = hookRoute, options = {}) => actualFetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...options }, body,
  });
  now = Date.parse(firstConnection.connectedAt) + 10_000;
  const at = (offset) => new Date(now + offset).toISOString();
  const event = (type, options = {}) => JSON.stringify({
    type, date_time: at(0), from: caller, to: numberA, call_id: firstId, application_uuid: appA, service: 'redirect', ...options,
  });
  assert.equal((await post(event('b'), '/api/exolve-live/' + 'a'.repeat(43))).status, 404);
  assert.equal((await post(event('b'), hookRoute, { Origin: 'https://fixture.invalid' })).status, 404);
  assert.equal((await post('x'.repeat(8250))).status, 413);
  assert.equal((await post('[]')).status, 400);
  assert.equal((await post(event('b'), hookRouteB)).status, 200);
  assert.deepEqual(second.snapshot().calls, []);
  const washStream = readEvents(await read('b', 'events?enterprise=wash'));
  assert.deepEqual(await washStream.next(), { enabled: true, calls: [] });
  assert.equal((await post(event('b', { to: numberB, application_uuid: appB, call_id: secondId }), hookRouteB)).status, 200);
  assert.equal((await washStream.next()).calls[0].id, secondId);
  assert.deepEqual(live.forScope(tenant, 'a').snapshot().calls, []);
  await washStream.close();

  const receptionStream = readEvents(await read('a', 'events', 'reception', true));
  const managerStream = readEvents(await read('a', 'events', 'manager', true));
  assert.deepEqual(await receptionStream.next(), { enabled: true, calls: [] });
  assert.deepEqual(await managerStream.next(), { enabled: true, calls: [] });
  assert.equal((await post(event('b').replace('"' + firstId + '"', firstId))).status, 200);
  const begin = (await firstStream.next()).calls[0];
  assert.equal(begin.id, firstId);
  assert.equal(begin.phone, '+79991112233');
  assert.equal(begin.status, 'incoming');
  assert.equal(begin.answeredAt, null);
  assert.equal(begin.endedAt, null);
  assert.equal(JSON.stringify(begin).includes(appA), false);
  assert.deepEqual((await receptionStream.next()).calls, [begin]);
  assert.deepEqual((await managerStream.next()).calls, [begin]);
  await post(event('b'));
  await post(event('s', { date_time: at(1000), to: '79991119999' }));
  const answer = (await firstStream.next()).calls[0];
  assert.equal(answer.status, 'answered');
  assert.equal(answer.createdAt, begin.createdAt);
  assert.equal(answer.answeredAt, at(1000));
  assert.deepEqual((await receptionStream.next()).calls, [answer]);
  assert.deepEqual((await managerStream.next()).calls, [answer]);

  const reconnected = readEvents(await read('a', 'events', 'reception'));
  assert.deepEqual((await reconnected.next()).calls, [answer]);
  await reconnected.close();
  telephonyStatus = 'disabled';
  assert.equal((await post(event('b', { call_id: secondId, date_time: at(2000) }))).status, 200);
  assert.deepEqual(live.forScope(tenant, 'a').snapshot().calls.map(({ id }) => id), [firstId]);
  await post(event('h', { date_time: at(2000) }));
  await post(event('e', { date_time: at(3000), to: undefined }));
  const ended = (await firstStream.next()).calls[0];
  assert.equal(ended.status, 'ended');
  assert.deepEqual(await receptionStream.next(), { enabled: false, calls: [ended] });
  assert.deepEqual(await managerStream.next(), { enabled: false, calls: [ended] });
  await receptionStream.close();
  await managerStream.close();
  telephonyStatus = 'ready';
  await post(event('b', { call_id: secondId, date_time: at(4000) }));
  assert.equal((await firstStream.next()).calls[0].id, secondId);
  await post(event('e', { call_id: secondId, date_time: at(5000) }));
  assert.equal((await firstStream.next()).calls[0].status, 'missed');
  await post(event('s', { call_id: secondId, date_time: at(4500) }));
  const reordered = (await firstStream.next()).calls[0];
  assert.equal(reordered.status, 'ended');
  assert.equal(reordered.endedAt, at(5000));
  assert.equal(reordered.answeredAt, at(4500));
  await firstStream.close();
  now += 6 * 60 * 1000;
  assert.deepEqual(live.forScope(tenant, 'a').snapshot(), { enabled: true, calls: [] });
  process.env.CRM_MODE = 'saas';
  assert.equal((await read('a', 'events')).status, 404);
  assert.equal((await read('a', 'events/settings')).status, 404);
});
