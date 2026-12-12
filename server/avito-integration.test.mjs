import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createAvitoIntegration } from './avito-integration.mjs';
import { sendRequestError, verifyRequest } from './http.mjs';
import { RequestError } from './orders.mjs';
import { createPlatformRouter } from './platform-router.mjs';

const apex = 'https://solveerp.ru';
const crm = 'https://login.solveerp.ru';
const callbackPath = '/api/integrations/avito/oauth/callback';
const browserPath = '/api/integrations/avito/oauth/browser';

async function fixture(t, { configured = true, hasPluginGrant, messengerEnabled } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE platform_sessions (token_hash TEXT, user_id TEXT, realm TEXT, expires_at INTEGER)');
  let time = Date.now();
  const companyA = { id: 'company-a', slug: 'first', status: 'active' };
  const companyB = { id: 'company-b', slug: 'second', status: 'active' };
  const companies = [companyA, companyB];
  const branchA = { id: 'branch-a', tenantId: companyA.id, enterprise: 'service', status: 'active' };
  const sibling = { id: 'branch-sibling', tenantId: companyA.id, enterprise: 'service', status: 'active' };
  const branchB = { id: 'branch-b', tenantId: companyB.id, enterprise: 'service', status: 'active' };
  const wash = { id: 'wash', tenantId: companyA.id, enterprise: 'wash', status: 'active' };
  const detailing = { id: 'detailing', tenantId: companyA.id, enterprise: 'detailing', status: 'active' };
  const branches = [branchA, sibling, branchB, wash, detailing];
  const users = [
    { id: 'a', tenantId: companyA.id, role: 'owner', branchIds: [] },
    { id: 'b', tenantId: companyB.id, role: 'manager', branchIds: [branchB.id] },
    { id: 'manager-a', tenantId: companyA.id, role: 'manager', branchIds: [branchA.id] },
    { id: 'staff', tenantId: companyA.id, role: 'staff', branchIds: [branchA.id] },
    { id: 'unassigned', tenantId: companyA.id, role: 'manager', branchIds: [] },
  ];
  const fingerprint = (id) => createHash('sha256').update(id).digest('hex');
  for (const { id } of users) db.prepare('INSERT INTO platform_sessions VALUES (?, ?, ?, ?)').run(fingerprint(id), id, 'tenant', time + 60 * 60_000);
  const identity = {
    organizationById: (id) => companies.find((company) => company.id === id),
    members: (id) => users.filter(({ tenantId }) => tenantId === id).map((user) => ({ status: 'active', ...user })),
    session(req) {
      const user = users.find(({ id }) => req.headers.cookie === 'test=' + id);
      return user ? { user, sessionFingerprint: fingerprint(user.id) } : null;
    },
    resolve(req) {
      const current = this.session(req)?.user;
      return current ? { ...current, tenant: this.organizationById(current.tenantId), status: 'active' } : { status: 'signed_out' };
    },
  };
  const workspaces = {
    pathFor: () => null,
    branches: (tenantId) => branches.filter((branch) => branch.tenantId === tenantId),
    forUser(tenantId, branchId, membership) {
      const branch = this.branches(tenantId).find(({ id }) => id === branchId);
      if (!branch || membership.role !== 'owner' && !membership.branchIds.includes(branchId)) throw new RequestError(404, 'Филиал недоступен.');
      return branch;
    },
  };
  const billing = { access: () => ({ canRead: true, canWrite: true }) };
  const exchanges = [];
  const webhookUrls = new Map();
  const removedWebhooks = [];
  const provider = {
    configured,
    authorizationUrl: (state) => `https://avito.ru/oauth?state=${state}`,
    async exchangeCode(code) {
      exchanges.push(code);
      return { accessToken: `test-access-${code}`, refreshToken: `test-refresh-${code}`, expiresIn: 3600 };
    },
    async getProfile(accessToken) {
      const profiles = { first: '101', second: '202', third: '303', fourth: '404' };
      const accountId = profiles[accessToken.slice('test-access-'.length)];
      return { accountId, displayName: `Профиль ${accountId}` };
    },
    async registerWebhook(token, callback) {
      const url = new URL(callback);
      assert.equal(url.origin, apex);
      assert.equal((await http(url.pathname, { host: 'solveerp.ru', method: 'POST', body: {} })).status, 200);
      webhookUrls.set(token, url.pathname);
    },
    async unsubscribeWebhook(token, callback) { removedWebhooks.push([token, new URL(callback).pathname]); },
  };
  const avito = createAvitoIntegration({
    db, identity, workspaces, billing, provider, crmOrigin: crm, publicOrigin: apex,
    encryptionKey: randomBytes(32), clock: () => time, hasPluginGrant,
  });
  const branchPlugins = messengerEnabled && {
    list: () => ({ plugins: [{ key: 'messenger', available: true, enabled: messengerEnabled() }] }),
  };
  const platform = createPlatformRouter({ identity, workspaces, billing, avito, branchPlugins, requestLimits: { check() {} } });
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, apex);
    try {
      if (avito.handlesBrowserPath(url.pathname)) return await avito.publicRequest(req, res, url);
      const origin = verifyRequest(req, new URL(apex), new URL(crm));
      if (avito.handlesPublicPath(url.pathname)) return await avito.publicRequest(req, res, url, origin.origin);
      return await platform(req, res, url);
    } catch (error) {
      if (error instanceof RequestError) return sendRequestError(res, error);
      res.destroy(error);
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    db.close();
  });

  function http(path, { host = 'login.solveerp.ru', method = 'GET', body, cookie, origin, headers } = {}) {
    return new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: server.address().port, path, method, headers: {
        Host: host, ...(cookie && { Cookie: cookie }), ...(origin && { Origin: origin }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers,
      } }, (res) => {
        const chunks = [];
        res.on('data', (value) => chunks.push(value));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers,
          body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null }));
      });
      req.on('error', reject);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }

  const path = (company, branch, suffix = '') => `/api/t/${company.slug}/b/${branch.id}/integrations/avito${suffix}`;
  async function begin(company = companyA, branch = branchA, user = 'a', connectionId) {
    const result = await http(path(company, branch, '/connect'), {
      method: 'POST', origin: crm, cookie: 'test=' + user, ...(connectionId && { body: { connectionId } }),
    });
    assert.equal(result.status, 200);
    return result.body;
  }
  function bind({ state, proof }, origin = crm) {
    return http(browserPath, { host: 'solveerp.ru', method: 'POST', origin, body: { state, proof } });
  }
  async function finish(browserBinding, query, cookie) {
    if (cookie === undefined) {
      const bound = await bind(browserBinding);
      assert.equal(bound.status, 204);
      assert.equal(bound.headers['access-control-allow-origin'], crm);
      assert.match(bound.headers['set-cookie'][0], /HttpOnly; Secure; SameSite=Lax/);
      cookie = bound.headers['set-cookie'][0].split(';')[0];
    }
    const params = new URLSearchParams({ state: browserBinding.state, ...query });
    return http(callbackPath + '?' + params, { host: 'solveerp.ru', cookie });
  }
  return { db, begin, bind, finish, http, path, companyA, companyB, branchA, sibling, branchB, wash, detailing,
    exchanges, webhookUrls, removedWebhooks,
    expireState: () => { time += 10 * 60_000; }, endSession: (id) => db.prepare('DELETE FROM platform_sessions WHERE user_id = ?').run(id) };
}

test('a disabled Messenger blocks Avito settings and new pairings while an authorized pairing can finish', async (t) => {
  let enabled = true;
  const f = await fixture(t, { messengerEnabled: () => enabled });
  const path = suffix => f.path(f.companyA, f.branchA, suffix);
  const auth = { origin: crm, cookie: 'test=a' };
  const { browserBinding } = await f.begin();
  enabled = false;
  for (const result of await Promise.all([
    f.http(path(), auth),
    f.http(path('/events'), auth),
    f.http(path('/connect'), { ...auth, method: 'POST' }),
    f.http(path('/accounts/00000000-0000-0000-0000-000000000000'), { ...auth, method: 'DELETE' }),
  ])) {
    assert.equal(result.status, 403);
    assert.equal(result.body.code, 'BRANCH_PLUGIN_DISABLED');
  }
  assert.deepEqual(f.exchanges, []);
  const completed = await f.finish(browserBinding, { code: 'first' });
  assert.equal(completed.status, 303);
  assert.deepEqual(f.exchanges, ['first']);
  enabled = true;
  assert.deepEqual((await f.http(path(), auth)).body.connection, { profileId: '101' });
});

test('Avito OAuth requires a live user, authorized branch and initiating browser, returns to current slug, and consumes state once', async (t) => {
  const f = await fixture(t);
  const target = f.path(f.companyA, f.branchA, '/connect');
  assert.equal((await f.http(target, { method: 'POST' })).status, 401);
  assert.equal((await f.http(target, { method: 'POST', cookie: 'test=staff' })).status, 403);
  assert.equal((await f.http(target, { method: 'POST', cookie: 'test=unassigned' })).status, 404);
  assert.equal((await f.http(target, { method: 'POST', cookie: 'test=b' })).status, 403);
  assert.equal((await f.http(f.path(f.companyA, f.wash, '/connect'), { method: 'POST', cookie: 'test=manager-a' })).status, 404);
  const { browserBinding, authorizationUrl } = await f.begin();
  assert.equal(new URL(authorizationUrl).searchParams.get('state'), browserBinding.state);
  assert.equal((await f.bind(browserBinding, 'https://invalid.example')).status, 404);
  assert.equal((await f.finish(browserBinding, { code: 'first' }, '')).status, 400);
  const bound = await f.bind(browserBinding);
  assert.equal(bound.status, 204);
  assert.equal(bound.headers['access-control-allow-origin'], crm);
  assert.match(bound.headers['set-cookie'][0], /HttpOnly; Secure; SameSite=Lax/);
  const cookie = bound.headers['set-cookie'][0].split(';')[0];
  f.companyA.slug = 'renamed';
  const result = await f.finish(browserBinding, { code: 'first', returnTo: 'https://invalid.example/' }, cookie);
  assert.equal(result.status, 303);
  assert.equal(result.headers.location, `${crm}/t/renamed/b/branch-a?avito=connected#/service/settings-messengers`);
  assert.equal(result.headers['referrer-policy'], 'no-referrer');
  assert.match(result.headers['set-cookie'][0], /Max-Age=0/);
  assert.equal((await f.bind(browserBinding)).status, 400);
  assert.equal((await f.finish(browserBinding, { code: 'first' }, cookie)).status, 400);
  assert.deepEqual(f.exchanges, ['first']);
  const status = await f.http(f.path(f.companyA, f.branchA), { cookie: 'test=a' });
  assert.equal(status.body.enabled, true);
  assert.deepEqual(status.body.connection, { profileId: '101' });
  assert.deepEqual(status.body.connections, [{ id: f.webhookUrls.get('test-access-first').split('/').at(-2),
    profileId: '101', displayName: 'Профиль 101', connectedAt: status.body.connections[0].connectedAt }]);
  const stored = f.db.prepare('SELECT tokens, webhook_hash FROM platform_avito_connections').get();
  assert.ok(!JSON.stringify(stored).includes('test-access-first'));
  assert.notEqual(stored.webhook_hash, f.webhookUrls.get('test-access-first').split('/').at(-1));
});

test('Avito returns to the wash and detailing settings and checks authorization again after OAuth', async (t) => {
  const blocked = new Set();
  const f = await fixture(t, { hasPluginGrant: ({ branchId }) => !blocked.has(branchId) });
  const skipped = await f.begin(f.companyA, f.wash);
  blocked.add(f.wash.id);
  const denied = await f.finish(skipped.browserBinding, { code: 'first' });
  assert.equal(denied.headers.location, `${crm}/t/first/b/wash?avito=failed#/wash/settings-messengers`);
  assert.deepEqual(f.exchanges, []);

  blocked.clear();
  const wash = await f.begin(f.companyA, f.wash);
  const washResult = await f.finish(wash.browserBinding, { code: 'first' });
  assert.equal(washResult.headers.location, `${crm}/t/first/b/wash?avito=connected#/wash/settings-messengers`);
  const detailing = await f.begin(f.companyA, f.detailing);
  const detailingResult = await f.finish(detailing.browserBinding, { code: 'third' });
  assert.equal(detailingResult.headers.location, `${crm}/t/first/b/detailing?avito=connected#/service/settings-messengers`);
  assert.deepEqual((await f.http(f.path(f.companyA, f.wash), { cookie: 'test=a' })).body.connection, { profileId: '101' });
  assert.deepEqual((await f.http(f.path(f.companyA, f.detailing), { cookie: 'test=a' })).body.connection, { profileId: '303' });
  assert.equal((await f.http(f.path(f.companyA, f.branchA), { cookie: 'test=a' })).body.connection, null);
  const event = { payload: { type: 'message', value: {
    id: 'wash-event', chat_id: 'wash-chat', user_id: 101, content: { text: 'Заявка на мойку' },
  } } };
  assert.equal((await f.http(f.webhookUrls.get('test-access-first'), { host: 'solveerp.ru', method: 'POST', body: event })).status, 200);
  const events = (branch) => f.http(f.path(f.companyA, branch, '/events'), { cookie: 'test=a' });
  assert.equal((await events(f.wash)).body.events[0].payload.content.text, 'Заявка на мойку');
  assert.deepEqual((await events(f.detailing)).body.events, []);
});

test('denied, expired and signed-out OAuth flows do not exchange a code', async (t) => {
  const f = await fixture(t);
  const denied = await f.begin();
  const result = await f.finish(denied.browserBinding, { error: 'access_denied', error_description: 'private' });
  assert.equal(result.status, 303);
  assert.match(result.headers.location, /\?avito=denied#/);
  assert.ok(!result.headers.location.includes('private'));
  const expired = (await f.begin()).browserBinding;
  const bound = await f.bind(expired);
  const proofCookie = bound.headers['set-cookie'][0].split(';')[0];
  f.expireState();
  assert.equal((await f.finish(expired, { code: 'first' }, proofCookie)).status, 400);
  const revoked = (await f.begin()).browserBinding;
  f.endSession('a');
  assert.equal((await f.finish(revoked, { code: 'first' })).headers.location, `${crm}/login?avito=failed`);
  assert.deepEqual(f.exchanges, []);
});

test('Messenger accepts its probe and isolates, authenticates and deduplicates messages by branch', async (t) => {
  const f = await fixture(t);
  const a = await f.begin();
  await f.finish(a.browserBinding, { code: 'first' });
  const b = await f.begin(f.companyB, f.branchB, 'b');
  assert.match((await f.finish(b.browserBinding, { code: 'first' })).headers.location, /\?avito=conflict#/);
  const bSecond = await f.begin(f.companyB, f.branchB, 'b');
  await f.finish(bSecond.browserBinding, { code: 'second' });
  const urlA = f.webhookUrls.get('test-access-first');
  const urlB = f.webhookUrls.get('test-access-second');
  const delivery = (url, body, host = 'solveerp.ru') => f.http(url, { host, method: 'POST', body });
  const envelope = (id, accountId) => ({ id, payload: { type: 'message', value: {
    id: 'message-id', chat_id: 'chat-id', user_id: accountId, type: 'text', content: { text: 'Пример сообщения' },
  } } });
  assert.equal((await delivery(urlA, envelope('one', 101))).status, 200);
  assert.equal((await delivery(urlA, envelope('retry', 101))).status, 200);
  assert.equal((await delivery(urlA, envelope('other-customer', 202))).status, 404);
  assert.equal((await delivery(urlA.replace(/[a-f\d]{64}$/, '0'.repeat(64)), {})).status, 404);
  assert.equal((await delivery(urlB, envelope('two', 202), 'login.solveerp.ru')).status, 404);
  assert.equal((await delivery(urlB, envelope('two', 202))).status, 200);
  const eventsA = await f.http(f.path(f.companyA, f.branchA, '/events'), { cookie: 'test=a' });
  const eventsB = await f.http(f.path(f.companyB, f.branchB, '/events'), { cookie: 'test=b' });
  assert.deepEqual(eventsA.body.events.map((event) => event.payload.profileId), ['101']);
  assert.deepEqual(eventsB.body.events.map((event) => event.payload.profileId), ['202']);
  assert.equal((await f.http(f.path(f.companyA, f.branchA, '/events'), { cookie: 'test=b' })).status, 403);
});

test('sibling branches independently receive messages while a branch manager has access only to their own inbox', async (t) => {
  const f = await fixture(t);
  const first = await f.begin(f.companyA, f.branchA, 'manager-a');
  assert.match((await f.finish(first.browserBinding, { code: 'first' })).headers.location, /\?avito=connected#/);
  const sibling = await f.begin(f.companyA, f.sibling);
  assert.match((await f.finish(sibling.browserBinding, { code: 'third' })).headers.location, /\?avito=connected#/);
  const pathA = f.webhookUrls.get('test-access-first');
  const pathSibling = f.webhookUrls.get('test-access-third');
  const deliver = (url, body) => f.http(url, { host: 'solveerp.ru', method: 'POST', body });
  const message = (profileId, text) => ({
    tenantId: f.companyB.id, branchId: f.sibling.id,
    payload: { type: 'message', value: { id: 'same-message', chat_id: 'same-chat', user_id: profileId, content: { text } } },
  });
  assert.equal((await deliver(pathA, message(101, 'Сообщение филиала A'))).status, 200);
  assert.equal((await deliver(pathSibling, message(303, 'Сообщение соседнего филиала'))).status, 200);
  assert.equal((await deliver(pathA, message(303, 'Чужой профиль в URL филиала A'))).status, 404);
  const siblingSecret = pathSibling.split('/').at(-1);
  const mismatchedUrl = pathA.replace(/[^/]+$/, siblingSecret);
  assert.equal((await deliver(mismatchedUrl, message(101, 'Чужой секрет'))).status, 404);
  const read = (branch, cookie) => f.http(f.path(f.companyA, branch, '/events'), { cookie });
  const ownerA = await read(f.branchA, 'test=a');
  const ownerSibling = await read(f.sibling, 'test=a');
  assert.deepEqual(ownerA.body.events.map((event) => event.payload.content.text), ['Сообщение филиала A']);
  assert.deepEqual(ownerSibling.body.events.map((event) => event.payload.content.text), ['Сообщение соседнего филиала']);
  assert.equal((await read(f.branchA, 'test=manager-a')).status, 200);
  assert.equal((await read(f.sibling, 'test=manager-a')).status, 404);
  assert.equal((await read(f.branchA)).status, 401);
  assert.equal((await read(f.branchB, 'test=a')).status, 404);
  assert.equal((await f.http(f.path(f.companyA, f.sibling, '/connect'), { cookie: 'test=manager-a', method: 'POST' })).status, 404);
});

test('a second Avito profile preserves the first and reconnecting or disconnecting acts on the selected profile only', async (t) => {
  const f = await fixture(t);
  const connect = async (company, branch, user, code, connectionId) => {
    const { browserBinding } = await f.begin(company, branch, user, connectionId);
    return f.finish(browserBinding, { code });
  };
  const first = await connect(f.companyA, f.branchA, 'a', 'first');
  assert.match(first.headers.location, /\?avito=connected#/);
  const oldWebhook = f.webhookUrls.get('test-access-first');
  const firstId = oldWebhook.split('/').at(-2);
  const oldMessage = { payload: { type: 'message', value: { id: 'previous', chat_id: 'chat', user_id: 101, content: { text: 'Previous profile' } } } };
  const deliver = () => f.http(oldWebhook, { host: 'solveerp.ru', method: 'POST', body: oldMessage });
  assert.equal((await deliver()).status, 200);
  assert.match((await connect(f.companyA, f.branchA, 'a', 'fourth')).headers.location, /\?avito=connected#/);
  const fourthWebhook = f.webhookUrls.get('test-access-fourth');
  const fourthId = fourthWebhook.split('/').at(-2);
  const profiles = async () => (await f.http(f.path(f.companyA, f.branchA), { cookie: 'test=a' })).body.connections;
  assert.deepEqual((await profiles()).map(({ profileId }) => profileId).sort(), ['101', '404']);
  assert.equal((await deliver()).status, 200);
  assert.match((await connect(f.companyA, f.branchA, 'a', 'fourth', firstId)).headers.location, /\?avito=different-account#/);
  assert.match((await connect(f.companyA, f.branchA, 'a', 'first', firstId)).headers.location, /\?avito=connected#/);
  assert.equal(f.webhookUrls.get('test-access-first'), oldWebhook);
  assert.deepEqual((await profiles()).map(({ id }) => id).sort(), [firstId, fourthId].sort());
  const disconnect = (branch, id, user = 'a') => f.http(f.path(f.companyA, branch, '/accounts/' + id), {
    method: 'DELETE', origin: crm, cookie: 'test=' + user,
  });
  assert.equal((await disconnect(f.sibling, firstId)).status, 404);
  assert.equal((await disconnect(f.branchA, firstId, 'staff')).status, 403);
  const disconnected = await disconnect(f.branchA, firstId, 'manager-a');
  assert.equal(disconnected.status, 200);
  assert.deepEqual(disconnected.body.connections.map(({ id }) => id), [fourthId]);
  assert.deepEqual(f.removedWebhooks, [['test-access-first', oldWebhook]]);
  assert.equal((await deliver()).status, 404);
  assert.equal(f.db.prepare('SELECT count(*) AS total FROM platform_avito_messenger_events').get().total, 1);
  assert.equal((await f.http(fourthWebhook, { host: 'solveerp.ru', method: 'POST', body: {} })).status, 200);
  assert.match((await connect(f.companyA, f.sibling, 'a', 'first')).headers.location, /\?avito=conflict#/);
  assert.match((await connect(f.companyB, f.branchB, 'b', 'first')).headers.location, /\?avito=conflict#/);
  assert.match((await connect(f.companyA, f.branchA, 'a', 'first')).headers.location, /\?avito=connected#/);
  assert.equal((await f.http(f.path(f.companyA, f.branchA, '/events'), { cookie: 'test=a' })).body.events.length, 1);
});

test('one company can claim an Avito profile when two callbacks compete for it', async (t) => {
  const f = await fixture(t);
  const a = await f.begin();
  const b = await f.begin(f.companyB, f.branchB, 'b');
  const results = await Promise.all([f.finish(a.browserBinding, { code: 'first' }), f.finish(b.browserBinding, { code: 'first' })]);
  const outcomes = results.map((response) => new URL(response.headers.location).searchParams.get('avito')).sort();
  assert.deepEqual(outcomes, ['conflict', 'connected']);
  const owners = f.db.prepare('SELECT tenant_id, branch_id FROM platform_avito_profile_owners WHERE profile_id = ?').all('101');
  assert.equal(owners.length, 1);
  const active = f.db.prepare("SELECT tenant_id, branch_id FROM platform_avito_connections WHERE profile_id = ? AND status = 'active'").all('101');
  assert.deepEqual(active, owners);
});

test('public callback recognizes the route before Avito credentials are configured', async (t) => {
  const f = await fixture(t, { configured: false });
  const callback = await f.http(callbackPath, { host: 'solveerp.ru' });
  assert.equal(callback.status, 400);
  assert.equal(callback.headers['cache-control'], 'no-store');
  assert.equal(callback.headers['referrer-policy'], 'no-referrer');
  const initiated = await f.http(f.path(f.companyA, f.branchA, '/connect'), { cookie: 'test=a', method: 'POST' });
  assert.equal(initiated.status, 503);
  assert.deepEqual(f.exchanges, []);
});
