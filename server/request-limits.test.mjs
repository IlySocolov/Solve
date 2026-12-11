import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createOrganizations } from './organizations.mjs';
import { createRequestLimiter, rateLimitIp } from './request-limits.mjs';

test('SQLite quotas are shared between instances and denied budgets do not spend a provider call', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'solve-request-limits-'));
  const path = join(directory, 'limits.sqlite');
  const firstDb = new DatabaseSync(path);
  const secondDb = new DatabaseSync(path);
  t.after(() => {
    firstDb.close();
    secondDb.close();
    unlinkSync(path);
    rmdirSync(directory);
  });
  let now = 100_000;
  const clock = () => now;
  const first = createRequestLimiter(firstDb, { clock });
  const second = createRequestLimiter(secondDb, { clock });
  const keys = { user: 'user-1', company: 'company', global: 'all' };
  for (let count = 0; count < 15; count++) {
    const limiter = count % 2 ? first : second;
    limiter.check('dadata', keys);
  }
  now += 58_000;
  assert.throws(() => second.check('dadata', keys), { status: 429, code: 'RATE_LIMITED', retryAfter: 542 });
  assert.deepEqual(firstDb.prepare('SELECT attempted FROM platform_login_attempts ORDER BY attempted').all().map(({ attempted }) => attempted), [15, 15, 15]);
  first.check('dadata', { ...keys, user: 'user-2' });
  now += 542_000;
  second.check('dadata', keys);
});

test('IP keys group IPv6 clients by /64 and normalize mapped IPv4 clients', () => {
  assert.equal(rateLimitIp('2001:0db8:0:1:0:0:12:34'), rateLimitIp('2001:db8:0:1::5678'));
  assert.notEqual(rateLimitIp('2001:db8:0:1::5678'), rateLimitIp('2001:db8:0:2::5678'));
  assert.equal(rateLimitIp('::ffff:192.0.2.31'), '192.0.2.31');
});

test('staff SMS shares cooldown and daily budgets across the gateway account', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let now = 100_000;
  const limiter = createRequestLimiter(db, { clock: () => now });
  const request = (branch, id) => limiter.check('wash_staff_sms', {
    employeeCooldown: `${branch}:${id}`, accountCooldown: 'sms4b', employee: `${branch}:${id}`, branch, global: 'sms4b',
  });
  request('wash', 'first');
  assert.throws(() => request('service', 'other'), { status: 429, retryAfter: 30 });
  now += 30_000;
  assert.throws(() => request('wash', 'first'), { status: 429, retryAfter: 30 });
  now += 30_000;
  request('wash', 'first');
  now += 60_000;
  request('wash', 'first');
  now += 60_000;
  assert.throws(() => request('wash', 'first'), { status: 429 });
  for (let count = 0; count < 5; count++) {
    request('wash', `other-${count}`);
    now += 30_000;
  }
  assert.throws(() => request('wash', 'ninth'), { status: 429 });
  request('service', 'first');
  now += 30_000;
  request('detailing', 'first');
  now += 30_000;
  assert.throws(() => request('other', 'first'), { status: 429 });
  now += 86_400_000;
  request('wash', 'first');
});

test('staff SMS budgets use the preceding 24 hours across limiter instances', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const day = 86_400_000;
  const start = 100_000;
  let now = start;
  const first = createRequestLimiter(db, { clock: () => now });
  const second = createRequestLimiter(db, { clock: () => now });
  const account = { global: 'sms4b' };
  first.check('wash_staff_sms', account);
  now += day - 9 * 60_000;
  for (let count = 0; count < 9; count++) {
    (count % 2 ? first : second).check('wash_staff_sms', account);
    now += 60_000;
  }
  assert.equal(now, start + day);
  first.check('wash_staff_sms', account);
  assert.throws(() => second.check('wash_staff_sms', account), { status: 429, retryAfter: 85_860 });
  now += day - 9 * 60_000;
  second.check('wash_staff_sms', account);
});

test('staff SMS still counts an unexpired quota from the preceding release', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let now = 100_000;
  const limiter = createRequestLimiter(db, { clock: () => now });
  const key = createHash('sha256').update('wash_staff_sms:global:sms4b').digest('hex');
  db.prepare('INSERT INTO platform_login_attempts (bucket, attempted, expires_at) VALUES (?, ?, ?)').run(key, 9, now + 1000);
  limiter.check('wash_staff_sms', { global: 'sms4b' });
  assert.throws(() => limiter.check('wash_staff_sms', { global: 'sms4b' }), { status: 429, retryAfter: 1 });
  now += 1000;
  limiter.check('wash_staff_sms', { global: 'sms4b' });
});

test('the DaData budget applies only to actual external requests', async (t) => {
  const db = new DatabaseSync(':memory:');
  const oldToken = process.env.CRM_DADATA_TOKEN;
  t.after(() => {
    db.close();
    if (oldToken === undefined) delete process.env.CRM_DADATA_TOKEN;
    else process.env.CRM_DADATA_TOKEN = oldToken;
  });
  const organizations = createOrganizations(db);
  const localInn = '1234567890';
  const externalInn = '1357924680';
  organizations.saveParty({ name: 'Локальная компания', inn: localInn });
  const request = t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ suggestions: [] }) }));
  delete process.env.CRM_DADATA_TOKEN;
  const limiter = createRequestLimiter(db);
  const quota = t.mock.fn(() => limiter.check('dadata', { user: 'user' }));
  assert.equal((await organizations.lookup(localInn, quota)).length, 1);
  await assert.rejects(organizations.lookup(externalInn, quota), { status: 503 });
  await assert.rejects(organizations.lookup('invalid', quota), { status: 400 });
  assert.equal(quota.mock.callCount(), 0);
  process.env.CRM_DADATA_TOKEN = 'fixture-token';
  for (let count = 0; count < 15; count++) await organizations.lookup(externalInn, quota);
  await assert.rejects(organizations.lookup(externalInn, quota), { status: 429, code: 'RATE_LIMITED' });
  assert.equal(request.mock.callCount(), 15);
  assert.equal((await organizations.lookup(localInn, quota)).length, 1);
});
