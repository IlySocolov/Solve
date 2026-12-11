import assert from 'node:assert/strict';
import test from 'node:test';
import { createSms4bProvider } from './sms4b-provider.mjs';

test('reads the documented decimal ruble balance as exact integer kopecks', async () => {
  for (const [balance, kopecks] of [['4561.65', 456_165], ['70.00', 7_000], ['70.5', 7_050], ['-1.10', -110], ['0', 0], ['-0', 0]]) {
    const provider = createSms4bProvider({ token: 'fixture-token', sender: 'Solve', async fetchImpl(url, request) {
      assert.equal(url.href, 'https://api.sms4b.ru/v1/balance');
      assert.equal(request.method, 'GET');
      assert.equal(request.headers.Authorization, 'fixture-token');
      return Response.json({ balance });
    } });
    assert.equal(await provider.getBalanceKopecks(), kopecks);
  }
  for (const balance of [70, '1.001', '5,10', '1e3', '70\n', '', '99999999999999.99', undefined]) {
    const provider = createSms4bProvider({ token: 'fixture-token', sender: 'Solve', fetchImpl: async () => Response.json({ balance }) });
    await assert.rejects(provider.getBalanceKopecks(), { status: 502, code: 'SMS4B_INVALID_RESPONSE' });
  }
});

const options = { token: 'test-token', sender: 'Solve-Test' };
const id = '20221011123511452243';
const message = { phone: '+79000000001', text: 'Тестовое сообщение' };

test('checks whether the approved sender is registered without exposing the sender list', async () => {
  const provider = createSms4bProvider({ ...options, fetchImpl: async (url, request) => {
    assert.equal(url.href, 'https://api.sms4b.ru/v1/sms/senders');
    assert.equal(request.method, 'GET');
    assert.deepEqual(request.headers, { Accept: 'application/json', Authorization: options.token });
    assert.equal(request.redirect, 'error');
    assert.ok(request.signal instanceof AbortSignal);
    return Response.json({ senders: [options.sender, 'Another-Sender'] });
  } });
  assert.equal(provider.configured, true);
  assert.deepEqual(await provider.checkConnection(), { registered: true });

  const unmatched = createSms4bProvider({ ...options, fetchImpl: async () => Response.json({ senders: ['Another-Sender'] }) });
  assert.deepEqual(await unmatched.checkConnection(), { registered: false });
});

test('submits one message with a digits-only recipient and returns the campaign ID', async () => {
  const provider = createSms4bProvider({ ...options, fetchImpl: async (url, request) => {
    assert.equal(url.href, 'https://api.sms4b.ru/v1/sms');
    assert.equal(request.method, 'POST');
    assert.deepEqual(request.headers, {
      Accept: 'application/json', Authorization: options.token, 'Content-Type': 'application/json',
    });
    assert.deepEqual(JSON.parse(request.body), {
      sender: options.sender, messages: [{ number: '79000000001', text: message.text }],
    });
    return Response.json({ id });
  } });
  assert.deepEqual(await provider.sendSms(message), { id });
});

test('returns a campaign status without claiming that the message was delivered', async () => {
  const counts = { totalMessages: 1, inProcess: 0, sent: 1, unsent: 0 };
  const provider = createSms4bProvider({ ...options, fetchImpl: async (url, request) => {
    assert.equal(url.href, `https://api.sms4b.ru/v1/sms/${id}/status`);
    assert.equal(request.method, 'GET');
    return Response.json({ id, status: 'Завершена', ...counts });
  } });
  assert.deepEqual(await provider.getStatus(id), { id, status: 'submitted', ...counts });
});

test('validates input and configuration before contacting the provider', async () => {
  const fetchImpl = async () => assert.fail('Unexpected outbound request');
  const invalidConfiguration = createSms4bProvider({ ...options, token: 'broken\nheader', fetchImpl });
  assert.equal(invalidConfiguration.configured, false);
  await assert.rejects(invalidConfiguration.checkConnection(), { status: 503, code: 'SMS4B_NOT_CONFIGURED' });
  const provider = createSms4bProvider({ ...options, fetchImpl });
  for (const fields of [{ phone: '8 (900) 000-00-01' }, { text: '' }, { text: ' '.repeat(1_001) }, { text: '   ' }]) {
    await assert.rejects(provider.sendSms({ ...message, ...fields }), { status: 400, code: 'SMS4B_INVALID_MESSAGE' });
  }
  await assert.rejects(provider.getStatus('../sms'), { status: 400, code: 'SMS4B_INVALID_CAMPAIGN' });
});

test('reports provider rejection with fixed errors and omits the raw response', async () => {
  const details = `${options.token} ${message.phone} ${message.text}`;
  for (const [status, code] of [[401, 'SMS4B_AUTH_REJECTED'], [409, 'SMS4B_REQUEST_REJECTED'], [429, 'SMS4B_RATE_LIMITED']]) {
    const provider = createSms4bProvider({ ...options, fetchImpl: async () => Response.json({ detail: details }, { status }) });
    await assert.rejects(provider.sendSms(message), (error) => {
      assert.equal(error.code, code);
      assert.equal(error.status, 502);
      assert.equal(error.cause, undefined);
      assert.ok(!error.message.includes(details));
      return true;
    });
  }
});

test('never retries a submission after a timeout, upstream outage, or unconfirmed campaign creation', async () => {
  const outcomes = [
    () => { throw new DOMException('Timed out', 'TimeoutError'); },
    () => new Response(null, { status: 503 }),
    () => Response.json({ id: 2022101112351145 }),
    () => new Response('not json'),
    () => new Response('x'.repeat(65_537)),
  ];
  for (const outcome of outcomes) {
    let calls = 0;
    const provider = createSms4bProvider({ ...options, fetchImpl: async () => { calls++; return outcome(); } });
    await assert.rejects(provider.sendSms(message), { status: 502, code: 'SMS4B_SEND_UNCERTAIN' });
    assert.equal(calls, 1);
  }
});

test('distinguishes an unreadable sender list from a valid account with no registered senders', async () => {
  const empty = createSms4bProvider({ ...options, fetchImpl: async () => Response.json({ senders: [] }) });
  assert.deepEqual(await empty.checkConnection(), { registered: false });
  const invalid = createSms4bProvider({ ...options, fetchImpl: async () => Response.json({ senders: [123] }) });
  await assert.rejects(invalid.checkConnection(), { status: 502, code: 'SMS4B_INVALID_RESPONSE' });
});
