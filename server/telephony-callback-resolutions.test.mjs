import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { sendRequestError } from './http.mjs';
import { RequestError } from './orders.mjs';
import { createExolveWorkspaceRoute } from './exolve-workspace-route.mjs';
import { createTelephonyProviderRoute } from './telephony-provider-route.mjs';
import { createTelephonyCallbackResolutions, telephonyCallbackResolutionPath } from './telephony-callback-resolutions.mjs';

const day = '2026-12-10';
const start = Date.parse(`${day}T08:30:00+03:00`);
const createAt = start + 3000;
const endAt = createAt + 5000;
const iso = value => new Date(value).toISOString();
const journalPath = `/api/telephony/providers/calls?day=${day}`;
const exolvePath = `/api/telephony/exolve/calls?day=${day}`;
const incoming = { phone: '+79000000011', direction: 'incoming', status: 'missed', createdAt: iso(createAt), endedAt: iso(endAt) };

test('callback resolution is branch shared, durable, idempotent and only changes missed inbound journal views', async (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'solve-callback-resolution-'));
  const file = join(directory, 'branch-a.sqlite');
  let branchDatabase = new DatabaseSync(file);
  const secondDatabase = new DatabaseSync(':memory:');
  let time = start;
  let operational = true;
  let journalReads = 0;
  let exolveReads = 0;
  const exolveMissed = { ...incoming, id: '472' };
  const exolvePending = { ...incoming, id: '473', endedAt: null };
  const vendor = { id: 'example-vendor', label: 'Пример', credentials: [{ name: 'token', label: 'Ключ' }], docs: [],
    history(_secret, { checking }) {
      if (checking) return { rows: [] };
      journalReads++;
      return { rows: [{ ...incoming, id: 'c1' }, { ...incoming, id: 'c2', status: 'answered' }] };
    } };

  function workspace(db, enterprise) {
    const resolutions = createTelephonyCallbackResolutions(db, enterprise, { clock: () => time });
    const vendorRoute = createTelephonyProviderRoute(db, file, enterprise, {
      providers: [vendor], production: true, callbackResolutions: resolutions, clock: () => time,
      fetcher: () => assert.fail('Manual callback resolution must not call a provider'),
    });
    let cached;
    const connectedAt = iso(start);
    const exolveRoute = createExolveWorkspaceRoute(db, file, enterprise, {
      production: true, callbackResolutions: resolutions,
      connectionFactory: () => ({
        connection: () => ({ connectedAt }),
        journal(requestedDay) {
          exolveReads++;
          cached = { day: requestedDay, calls: [exolveMissed, exolvePending] };
          return { configured: true, connectedAt, calls: cached.calls };
        },
        cachedJournal: requestedDay => cached?.day === requestedDay ? cached : null,
      }),
    });
    return async (request, response, url, auth) => {
      if (await resolutions.handle(request, response, url, auth, {
        connectionVersion: source => source === 'exolve' ? exolveRoute.profile()?.connectedAt : vendorRoute.connectionVersion(source),
        cachedCall: (source, requestedDay, id) => source === 'exolve' ? exolveRoute.cachedCall(requestedDay, id)
          : vendorRoute.cachedCall(source, requestedDay, id),
      })) return;
      if (await exolveRoute.handle(request, response, url, auth)) return;
      if (await vendorRoute.handle(request, response, url, auth)) return;
      response.writeHead(404).end();
    };
  }

  let first = workspace(branchDatabase, 'service');
  const second = workspace(secondDatabase, 'wash');
  const listener = createServer(async (request, response) => {
    const id = request.headers['x-test-user'];
    const actor = { editScope: id, account: { id }, canUseTelephony: id !== 'outside', canManageTelephony: id === 'owner' };
    const auth = { tenant: request.headers['x-test-tenant'] !== 'local', requireServiceSession: () => actor,
      branchPlugins: { requireAvailable: () => ({ status: operational ? 'ready' : 'disabled' }),
        requireEnabled() { if (!operational) throw new RequestError(403, 'Плагин выключен.'); },
        requireNewOperation() { if (!operational) throw new RequestError(403, 'Плагин выключен.'); } } };
    try { await (request.headers['x-test-branch'] === 'b' ? second : first)(request, response, new URL(request.url, 'http://localhost'), auth); }
    catch (error) { sendRequestError(response, error); }
  });
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  context.after(() => {
    listener.close();
    branchDatabase.close();
    secondDatabase.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const root = `http://127.0.0.1:${listener.address().port}`;
  const request = (path, body, { user = 'staff', branch = 'a', tenant = 'cloud' } = {}) => fetch(root + path, {
    headers: { 'x-test-user': user, 'x-test-branch': branch, 'x-test-tenant': tenant, ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
  });
  const mark = (id, source, options, requestedDay = day) => request(telephonyCallbackResolutionPath, { id, day: requestedDay, source }, options);

  assert.equal((await request('/api/telephony/providers/example-vendor/connection', { credentials: { token: 'test-token' } }, { user: 'owner' })).status, 200);
  time += 10000;
  assert.equal((await mark('472', 'exolve')).status, 409);
  const { calls: journal } = await (await request(journalPath)).json();
  const { calls: exolve } = await (await request(exolvePath)).json();
  assert.deepEqual(exolve, [exolveMissed, exolvePending]);
  const missed = journal.find(call => call.status === 'missed');
  const answered = journal.find(call => call.status === 'answered');
  assert.ok(missed && answered);
  assert.equal((await mark(missed.id, vendor.id, { user: 'outside' })).status, 403);
  assert.equal((await mark(missed.id, vendor.id, { tenant: 'local' })).status, 404);
  assert.equal((await mark(missed.id, vendor.id, { branch: 'b' })).status, 409);
  assert.equal((await mark(missed.id, vendor.id, {}, '2026-12-09')).status, 409);
  assert.equal((await mark(answered.id, vendor.id)).status, 409);
  assert.equal((await mark('473', 'exolve')).status, 409);
  operational = false;
  assert.equal((await mark(missed.id, vendor.id)).status, 403);
  operational = true;

  const stored = { id: missed.id, calledBackAt: iso(time) };
  const results = await Promise.all([mark(missed.id, vendor.id), mark(missed.id, vendor.id, { user: 'owner' })]);
  for (const result of results) assert.deepEqual(await result.json(), stored);
  const exolveMark = { id: exolveMissed.id, calledBackAt: iso(time) };
  assert.deepEqual(await (await mark(exolveMissed.id, 'exolve')).json(), exolveMark);
  assert.equal(journalReads, 1);
  assert.equal(exolveReads, 1);
  const reopened = await (await request(journalPath, undefined, { user: 'owner' })).json();
  assert.deepEqual(reopened.calls.find(call => call.id === missed.id), { ...missed, calledBackAt: stored.calledBackAt });
  assert.deepEqual(reopened.calls.find(call => call.id === answered.id), answered);
  const otherBranch = await (await request(exolvePath, undefined, { branch: 'b' })).json();
  assert.deepEqual(otherBranch.calls[0], exolveMissed);

  branchDatabase.close();
  branchDatabase = new DatabaseSync(file);
  first = workspace(branchDatabase, 'service');
  time += 30000;
  assert.deepEqual(await (await mark(missed.id, vendor.id)).json(), stored);
  const persistedVendor = await (await request(journalPath)).json();
  assert.equal(persistedVendor.calls.find(call => call.id === missed.id).calledBackAt, stored.calledBackAt);
  const persistedExolve = await (await request(exolvePath)).json();
  assert.deepEqual(persistedExolve.calls[0], { ...exolveMissed, calledBackAt: exolveMark.calledBackAt });
});
