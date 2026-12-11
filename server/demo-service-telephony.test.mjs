import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { detailingDemoCalls, handleDetailingDemoTelephony } from './demo-service-telephony.mjs';
import { isDetailingDemoBranch } from './detailing-demo.mjs';
import { sendRequestError } from './http.mjs';

const tenant = { slug: 'solve-demo', id: '5df5e668-1b31-4b0c-81f0-29296724f15e' };
const branch = { id: '471ad4b3-cd0a-4eeb-b711-d679b3035776', tenantId: tenant.id, name: 'Детейлинг Демо', enterprise: 'service', status: 'active' };
const now = new Date('2026-12-04T14:00:00+03:00');

test('the Detailing demo requires the exact tenant and active service or detailing branch', () => {
  assert.equal(isDetailingDemoBranch(tenant, branch), true);
  assert.equal(isDetailingDemoBranch(tenant, { ...branch, enterprise: 'detailing' }), true);
  assert.equal(isDetailingDemoBranch({ ...tenant, slug: 'other' }, branch), false);
  assert.equal(isDetailingDemoBranch({ ...tenant, id: 'other' }, branch), false);
  assert.equal(isDetailingDemoBranch(tenant, { ...branch, tenantId: 'other' }), false);
  assert.equal(isDetailingDemoBranch(tenant, { ...branch, id: 'other' }), false);
  assert.equal(isDetailingDemoBranch(tenant, { ...branch, name: 'Другой филиал' }), false);
  assert.equal(isDetailingDemoBranch(tenant, { ...branch, status: 'archived' }), false);
  assert.equal(isDetailingDemoBranch(tenant, { ...branch, enterprise: 'wash' }), false);
});

test('the demo journal covers relevant directions, statuses and recording examples with stable IDs', () => {
  const calls = detailingDemoCalls('2026-12-04', now);
  assert.deepEqual(calls, detailingDemoCalls('2026-12-04', new Date(now.getTime() + 1_000)));
  assert.equal(calls.length, 5);
  assert.ok(calls.every(({ id, phone, source }) => /^demo:[\w-]{43}$/.test(id) && /^\+70000000\d{3}$/.test(phone) && source === 'demo'));
  assert.ok(calls.some(({ status }) => status === 'missed'));
  assert.ok(calls.some(({ direction }) => direction === 'outgoing'));
  assert.ok(calls.some(({ recordingAvailable, processedAt }) => recordingAvailable && processedAt));
  assert.deepEqual(detailingDemoCalls('2026-12-05', now), []);
  assert.deepEqual(detailingDemoCalls('2026-11-27', now), []);
});

test('the demo API keeps credentials unconfigured and protects journal and range-enabled audio', async () => {
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const authContext = {
      demoDetailing: request.headers['x-test-fixture'] === '1',
      tenant: true,
      requireServiceSession: () => ({ canUseTelephony: request.headers['x-test-permit'] === '1' }),
    };
    try {
      if (!handleDetailingDemoTelephony(request, response, url, authContext, 'service', now)) response.writeHead(404).end();
    } catch (error) { sendRequestError(response, error); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const origin = `http://127.0.0.1:${server.address().port}/api/telephony`;
    const journal = `${origin}/providers/calls?day=2026-12-04`;
    const recording = `${origin}/providers/demo-recording`;
    const denied = { 'x-test-fixture': '1' };
    const authorized = { ...denied, 'x-test-permit': '1' };
    assert.equal((await fetch(journal)).status, 404);
    assert.equal((await fetch(journal, { headers: denied })).status, 403);
    assert.equal((await fetch(recording)).status, 404);
    assert.equal((await fetch(recording, { headers: denied })).status, 403);
    const result = await (await fetch(journal, { headers: authorized })).json();
    assert.equal(result.demo, true);
    assert.equal(result.configured, false);
    assert.deepEqual(result.calls, detailingDemoCalls('2026-12-04', now));
    assert.deepEqual(await (await fetch(`${origin}/exolve/calls`, { headers: authorized })).json(),
      { configured: false, connectedAt: null, calls: [], liveEnabled: false });
    const audio = await fetch(recording, { headers: { ...authorized, Range: 'bytes=0-43' } });
    assert.equal(audio.status, 206);
    assert.equal(audio.headers.get('Content-Type'), 'audio/wav');
    assert.equal(audio.headers.get('Cache-Control'), 'private, no-store');
    const header = Buffer.from(await audio.arrayBuffer());
    assert.equal(header.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(header.subarray(8, 12).toString('ascii'), 'WAVE');
  } finally { await new Promise((resolve) => server.close(resolve)); }
});
