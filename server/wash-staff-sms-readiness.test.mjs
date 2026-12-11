import assert from 'node:assert/strict';
import test from 'node:test';
import { createSms4bProvider, Sms4bError } from './sms4b-provider.mjs';
import { createWashStaffSms } from './wash-staff-sms-readiness.mjs';

const message = { branchId: 'wash-a', phone: '+79000000001', text: 'Тестовое сообщение' };

test('requires a configured provider and explicit branch allowance before checking or sending', async () => {
  let calls = 0;
  const provider = {
    configured: false,
    checkConnection: async () => { calls++; return { registered: true }; },
    sendSms: async () => { calls++; return { id: 'testing' }; },
  };
  const sms = createWashStaffSms({ provider, branchIds: ['wash-a'] });
  assert.equal(sms.enabled('wash-a'), false);
  assert.equal(await sms.ready('wash-a'), false);
  await assert.rejects(sms.sendSms(message), { status: 503, code: 'WASH_STAFF_SMS_UNAVAILABLE' });
  provider.configured = true;
  assert.equal(sms.enabled('wash-a'), true);
  assert.equal(sms.enabled('wash-b'), false);
  assert.equal(await sms.ready('wash-b'), false);
  await assert.rejects(sms.sendSms({ ...message, branchId: 'wash-b' }), { status: 503 });
  assert.equal(calls, 0);
});

test('checks approved sender with SMS4B without sending, then follows acceptance and revocation as cache expires', async () => {
  const calls = [];
  let now = 0;
  let senders = ['SMS4B-Test'];
  const provider = createSms4bProvider({ token: 'test-token', sender: 'Solve', async fetchImpl(url, request) {
    calls.push(`${request.method} ${url.pathname}`);
    if (url.pathname === '/v1/balance') return Response.json({ balance: '70.00' });
    return Response.json(request.method === 'POST' ? { id: 'test-receipt' } : { senders });
  } });
  const sms = createWashStaffSms({ provider, branchIds: ['wash-a'], clock: () => now });
  assert.equal(await sms.ready('wash-a'), false);
  assert.deepEqual(calls, ['GET /v1/sms/senders']);
  await assert.rejects(sms.sendSms(message), { status: 503 });
  senders = ['Solve'];
  now += 29_999;
  assert.equal(await sms.ready('wash-a'), false);
  assert.equal(calls.length, 1);
  now++;
  assert.equal(await sms.ready('wash-a'), true);
  assert.deepEqual(calls, ['GET /v1/sms/senders', 'GET /v1/sms/senders', 'GET /v1/balance']);
  assert.deepEqual(await sms.sendSms(message), { id: 'test-receipt' });
  assert.deepEqual(calls.slice(3), ['GET /v1/balance', 'POST /v1/sms']);
  senders = [];
  now += 59_999;
  assert.equal(await sms.ready('wash-a'), true);
  now++;
  assert.equal(await sms.ready('wash-a'), false);
  assert.equal(calls.at(-1), 'GET /v1/sms/senders');
});

test('shares an in-flight check across branches and fails closed on provider errors', async () => {
  const deferred = Promise.withResolvers();
  let checks = 0;
  let now = 0;
  const provider = {
    configured: true,
    checkConnection: () => { checks++; return deferred.promise; },
    getBalanceKopecks: async () => 7_000,
    sendSms: async () => assert.fail('Readiness checks must not send SMS'),
  };
  const sms = createWashStaffSms({ provider, branchIds: ['wash-a', 'wash-b'], clock: () => now });
  const result = Promise.all([sms.ready('wash-a'), sms.ready('wash-b'), sms.ready('wash-a')]);
  await Promise.resolve();
  assert.equal(checks, 1);
  deferred.reject(new Error('Sensitive upstream failure details'));
  assert.deepEqual(await result, [false, false, false]);
  await assert.rejects(sms.sendSms(message), { status: 503 });
  assert.equal(checks, 1);
  now += 30_000;
  provider.checkConnection = async () => ({ registered: true });
  assert.equal(await sms.ready('wash-b'), true);
});

test('reports sanitized provider failures and never retries a failed transmission', async () => {
  let sends = 0;
  const provider = {
    configured: true,
    checkConnection: async () => ({ registered: true }),
    getBalanceKopecks: async () => 7_000,
    async sendSms({ phone, text }) {
      assert.deepEqual({ phone, text }, { phone: message.phone, text: message.text });
      sends++;
      throw new Sms4bError(502, 'SMS4B не подтвердил приём SMS.', 'SMS4B_SEND_UNCERTAIN');
    },
  };
  const sms = createWashStaffSms({ provider, branchIds: ['wash-a'] });
  await assert.rejects(sms.sendSms(message), { status: 502, code: 'SMS4B_SEND_UNCERTAIN' });
  assert.equal(sends, 1);
  provider.sendSms = async () => { throw new Error('Sensitive upstream failure details'); };
  await assert.rejects(sms.sendSms(message), error => error.status === 502 && !error.message.includes('Sensitive'));
});

test('requires a new balance check for each SMS, fails closed below the reserve or on an unreadable balance', async () => {
  let balance = 7_000;
  let checks = 0;
  const provider = {
    configured: true,
    checkConnection: async () => ({ registered: true }),
    getBalanceKopecks: async () => { checks++; return balance; },
    sendSms: async () => assert.fail('A low or unreadable balance must block sending'),
  };
  const sms = createWashStaffSms({ provider, branchIds: ['wash-a'] });
  assert.equal(await sms.ready('wash-a'), true);
  balance--;
  await assert.rejects(sms.sendSms(message), { status: 503, code: 'WASH_STAFF_SMS_BALANCE_LOW' });
  assert.equal(checks, 2);
  assert.equal(await sms.ready('wash-a'), false);
  balance = NaN;
  await assert.rejects(sms.sendSms(message), { status: 503, code: 'WASH_STAFF_SMS_BALANCE_UNAVAILABLE' });
  provider.getBalanceKopecks = async () => { throw new Error('Untrusted upstream data'); };
  await assert.rejects(sms.sendSms(message), error => error.code === 'WASH_STAFF_SMS_BALANCE_UNAVAILABLE' && !error.message.includes('Untrusted'));
});

test('prevents concurrent spending against the same balance', async () => {
  const dispatched = Promise.withResolvers();
  const receipt = Promise.withResolvers();
  let balanceChecks = 0;
  const provider = {
    configured: true,
    checkConnection: async () => ({ registered: true }),
    getBalanceKopecks: async () => { balanceChecks++; return 7_000; },
    sendSms: () => { dispatched.resolve(); return receipt.promise; },
  };
  const sms = createWashStaffSms({ provider, branchIds: ['wash-a', 'wash-b'] });
  const first = sms.sendSms(message);
  await dispatched.promise;
  await assert.rejects(sms.sendSms({ ...message, branchId: 'wash-b' }), { status: 429, code: 'WASH_STAFF_SMS_BUSY' });
  assert.equal(balanceChecks, 1);
  receipt.resolve({ id: 'test-receipt' });
  assert.deepEqual(await first, { id: 'test-receipt' });
});

test('only reports an explicit terminal failure for a single SMS', async () => {
  const calls = [];
  let report = { status: 'new', totalMessages: 1, inProcess: 1, sent: 0, unsent: 0 };
  const sms = createWashStaffSms({
    branchIds: ['wash-a'],
    provider: {
      configured: true,
      async getStatus(id) { calls.push(id); return report; },
    },
  });
  assert.equal(await sms.deliveryStatus('wash-b', 'test-receipt'), 'unavailable');
  assert.deepEqual(calls, []);
  assert.equal(await sms.deliveryStatus('wash-a', 'test-receipt'), null);
  report = { status: 'submitted', totalMessages: 1, inProcess: 0, sent: 1, unsent: 0 };
  assert.equal(await sms.deliveryStatus('wash-a', 'test-receipt'), 'unavailable');
  report = { status: 'completed_with_errors', totalMessages: 1, inProcess: 0, sent: 0, unsent: 1 };
  assert.equal(await sms.deliveryStatus('wash-a', 'test-receipt'), 'undelivered');
  report = { ...report, totalMessages: 2 };
  assert.equal(await sms.deliveryStatus('wash-a', 'test-receipt'), 'unavailable');
});
