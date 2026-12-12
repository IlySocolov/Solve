import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createExolveConnection } from './exolve-connection.mjs';
import { createExolveWorkspaceRoute } from './exolve-workspace-route.mjs';
import { sendRequestError } from './http.mjs';
import { RequestError } from './orders.mjs';

const testKey = 'abcdefghijklmn_fixture_exolve';
const result = { authentication: 'verified', capabilities: [], numbers: [] };

test('production Exolve route keeps management separate and reauthorizes before saving', async (context) => {
  const db = new DatabaseSync(':memory:');
  const washDb = new DatabaseSync(':memory:');
  let actor = { editScope: 'branch-a:tenant-user', canUseTelephony: true, canManageTelephony: false };
  let verifiedKey;
  let revoke = false;
  let enabled = true;
  const branchPlugins = {
    requireAvailable: () => ({ status: enabled ? 'needs_setup' : 'disabled' }),
    requireEnabled() { if (!enabled) throw new RequestError(403, 'Плагин выключен.', 'BRANCH_PLUGIN_DISABLED'); },
  };
  const route = createExolveWorkspaceRoute(db, ':memory:', 'service', {
    production: true,
    async inspect(key) {
      verifiedKey = key;
      if (revoke) actor = { ...actor, canManageTelephony: false };
      return result;
    },
  });
  const wash = createExolveWorkspaceRoute(washDb, ':memory:', 'wash', { production: true });
  const listener = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const handler = request.headers['x-test-enterprise'] === 'wash' ? wash : route;
    const auth = { tenant: request.headers['x-test-legacy'] !== '1', requireServiceSession: () => actor, branchPlugins };
    try { await handler.handle(request, response, url, auth); }
    catch (error) { sendRequestError(response, error); }
  });
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  context.after(() => { listener.close(); db.close(); washDb.close(); });
  const base = `http://127.0.0.1:${listener.address().port}/api/telephony/exolve`;
  const inspect = () => fetch(`${base}/inspect`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey: testKey }),
  });

  assert.equal((await fetch(`${base}/connection`)).status, 403);
  assert.equal((await inspect()).status, 403);
  assert.equal(verifiedKey, undefined);
  assert.deepEqual(await (await fetch(`${base}/calls`)).json(), { configured: false, connectedAt: null, calls: [], liveEnabled: false, receivesNotifications: false });
  const washRequest = (path) => fetch(`${base}/${path}`, { headers: { 'x-test-enterprise': 'wash' } });
  assert.equal((await washRequest('connection')).status, 403);
  assert.deepEqual(await (await washRequest('calls')).json(), { configured: false, connectedAt: null, calls: [], liveEnabled: false, receivesNotifications: false });
  assert.equal((await fetch(`${base}/calls`, { headers: { 'x-test-legacy': '1' } })).status, 404);

  actor = { ...actor, canManageTelephony: true };
  enabled = false;
  for (const response of await Promise.all([inspect(), fetch(`${base}/connection`), fetch(`${base}/events/settings`),
    fetch(`${base}/connection/refresh`, { method: 'POST' })])) {
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, 'BRANCH_PLUGIN_DISABLED');
  }
  assert.equal(verifiedKey, undefined);
  assert.equal((await fetch(`${base}/calls`)).status, 200);
  enabled = true;
  revoke = true;
  assert.equal((await inspect()).status, 403);
  assert.equal(verifiedKey, testKey);
  assert.equal(route.profile().connectedAt, null);
  actor = { ...actor, canManageTelephony: true };
  revoke = false;
  const saved = await (await inspect()).json();
  assert.equal(saved.configured, true);
  assert.ok(!JSON.stringify(saved).includes(testKey));
  assert.equal((await (await washRequest('connection')).json()).configured, false);
  assert.deepEqual(await (await fetch(`${base}/events/settings`)).json(), { callbackUrl: null });
});

test('an encrypted Exolve key cannot follow a copied workspace file into another branch', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'solve-exolve-scope-'));
  const first = join(directory, 'branch-a');
  const second = join(directory, 'branch-b');
  mkdirSync(first);
  mkdirSync(second);
  const original = join(first, 'workspace.sqlite');
  const copied = join(second, 'workspace.sqlite');
  const source = new DatabaseSync(original);
  try {
    createExolveConnection(source, original, { bindToWorkspace: true }).save(testKey, result);
  } finally { source.close(); }
  let destination;
  const network = globalThis.fetch;
  let networkUsed = false;
  globalThis.fetch = async () => { networkUsed = true; throw new Error('test fixture must not call Exolve'); };
  try {
    copyFileSync(original, copied);
    copyFileSync(join(first, '.workspace.sqlite.solve-exolve.key'), join(second, '.workspace.sqlite.solve-exolve.key'));
    destination = new DatabaseSync(copied);
    const service = createExolveConnection(destination, copied, { bindToWorkspace: true });
    const ignored = await service.journal('2026-12-04');
    assert.deepEqual(ignored.calls, []);
    assert.match(ignored.syncError, /сохранённый ключ/);
    assert.equal(networkUsed, false);
  } finally {
    globalThis.fetch = network;
    destination?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
