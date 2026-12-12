import assert from 'node:assert/strict';
import test from 'node:test';
import { vtbSbpProvider } from './vtb-sbp-provider.mjs';

const accessEndpoint = 'https://open.api.vtb.ru/passport/oauth2/token';
const gatewayEndpoint = 'https://gw.api.vtb.ru/openapi/smb/efcp/sbp-gateway/v1/qr';
const credentials = {
  clientId: 'EXT.Solve.Test@ext.vtb.ru',
  clientSecret: 'fake/secret+&=',
  merchantId: '11111111-2222-4333-8444-555555555555',
};
const requestId = 'c9a6f898-8103-4452-b9f0-81d4932ac60e';
const qrcId = 'BD10007I8E2MOU7K8AABQ8EA2T2MCPO1';
const qrUrl = `https://qr.nspk.ru/${qrcId}?type=02&sum=100035&cur=RUB`;
const attempt = {
  id: requestId, amountKopecks: 100_035, expiresAt: '2026-12-12T10:20:00.000Z',
};
const identified = { ...attempt, bankPaymentId: qrcId, url: qrUrl };
const now = Date.parse('2026-12-12T10:00:00.000Z');
const registration = { code: 'RQ00000', requestId, data: { qrcId, payload: qrUrl, status: 'CREATED' } };
const confirmation = {
  type: 'PAYMENT', qrcId, requestId, amount: 1000.35, currency: 'RUB', state: 'ACWP',
  transactionId: '6a8c634a-1e1c-4c69-a57e-ae58795bd535', paymentServiceId: 'PS0000000001', paymentService: 'FPS',
};

function mockedBank(routes, expectedCredentials = credentials) {
  const calls = [];
  let tokenCounter = 0;
  const fetcher = async (url, options) => {
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    if (url === accessEndpoint) {
      assert.deepEqual(options.headers, { 'Content-Type': 'application/x-www-form-urlencoded' });
      assert.deepEqual(Object.fromEntries(new URLSearchParams(options.body)), {
        grant_type: 'client_credentials', client_id: expectedCredentials.clientId, client_secret: expectedCredentials.clientSecret,
      });
      calls.push({ endpoint: 'oauth' });
      return Response.json({ access_token: `test-token-${++tokenCounter}.*`, token_type: 'Bearer', expires_in: 179 });
    }
    assert.ok(url.startsWith(`${gatewayEndpoint}/`));
    const endpoint = url.slice(gatewayEndpoint.length + 1);
    assert.equal(options.headers['Content-Type'], 'application/json');
    assert.equal(options.headers['X-IBM-Client-Id'], 'ext.solve.test');
    assert.equal(options.headers['Merchant-Authorization'], expectedCredentials.merchantId);
    assert.equal(options.headers.Authorization, `Bearer test-token-${tokenCounter}.*`);
    const body = JSON.parse(options.body);
    calls.push({ endpoint, body });
    assert.ok(Object.hasOwn(routes, endpoint), `Unexpected endpoint: ${endpoint}`);
    return typeof routes[endpoint] === 'function' ? routes[endpoint](body) : Response.json(routes[endpoint]);
  };
  return { calls, fetcher, provider: vtbSbpProvider(expectedCredentials, fetcher) };
}

test('VTB SBP checks merchant access without creating a QR, then creates and recovers one exact order link', async () => {
  let registrations = 0;
  const { calls, fetcher, provider } = mockedBank({
    'static/list': { legalId: 'LB0000004357', merchantId: 'MB0000006636', data: [] },
    dynamics: () => Response.json({
      ...registration, code: registrations++ ? 'SBP00000' : 'RQ00000',
    }),
    'dynamics/info': confirmation,
  });
  await provider.check();
  assert.deepEqual(calls, [{ endpoint: 'oauth' }, { endpoint: 'static/list', body: { page: 0, size: 1 } }]);
  const result = await provider.initialize(attempt, { now });
  assert.deepEqual(result, { bankPaymentId: qrcId, url: qrUrl });
  const otherProviderInstance = vtbSbpProvider(credentials, fetcher);
  assert.deepEqual(await otherProviderInstance.findPayment(attempt, { now: now + 10_000 }), result);
  assert.equal(await provider.qr({ ...attempt, ...result }), qrUrl);
  assert.equal(await otherProviderInstance.status(identified), 'CONFIRMED');
  assert.equal(calls.filter(({ endpoint }) => endpoint === 'oauth').length, 1);
  const create = calls.filter(({ endpoint }) => endpoint === 'dynamics');
  assert.deepEqual(create[0].body, {
    requestId, amount: 1000.35, currency: 'RUB', qrTtl: '20',
    purpose: 'Оплата заказа через Solve', qrUniverseCategory: 'UNI_ONE_TIME_USE',
  });
  assert.deepEqual(create[0], create[1]);
  assert.deepEqual(calls.at(-1), { endpoint: 'dynamics/info', body: { qrcId } });
  assert.equal(await provider.initialize(attempt, { now: now + 1_200_000 }), null);
  await assert.rejects(provider.findPayment(attempt, { now: now + 1_200_000 }), { code: 'SBP_BANK_UNAVAILABLE' });
  assert.equal(calls.length, 5);
});

test('bank gateway authorization is renewed once and supports a single merchant resource with no extra header', async () => {
  let requests = 0;
  const { calls, provider } = mockedBank({
    'static/list': () => ++requests === 1
      ? new Response(null, { status: 401 })
      : Response.json({ legalId: 'LB0000004357', merchantId: 'MB0000006636', data: [] }),
  }, { clientId: credentials.clientId, clientSecret: credentials.clientSecret });
  await provider.check();
  assert.deepEqual(calls.map(({ endpoint }) => endpoint), ['oauth', 'static/list', 'oauth', 'static/list']);

  const forbidden = mockedBank({ 'static/list': () => new Response(null, { status: 403 }) });
  await assert.rejects(forbidden.provider.check(), { code: 'SBP_BANK_CHECK_FAILED' });
});

test('VTB SBP rejects a QR URL with a different QR, host or amount', async () => {
  for (const [payload, code] of [
    [`https://cbrpay.ru/${qrcId}`, null],
    [`https://qr.nspk.ru.evil.invalid/${qrcId}`, 'SBP_BANK_URL_INVALID'],
    [`https://evil.invalid@qr.nspk.ru/${qrcId}`, 'SBP_BANK_URL_INVALID'],
    [`https://qr.nspk.ru:8080/${qrcId}`, 'SBP_BANK_URL_INVALID'],
    [`https://qr.nspk.ru/${'A'.repeat(32)}`, 'SBP_BANK_URL_INVALID'],
    [`https://qr.nspk.ru/${qrcId}?sum=100000`, 'SBP_BANK_RESULT_MISMATCH'],
    [`https://qr.nspk.ru/${qrcId}?sum=100035&sum=100000`, 'SBP_BANK_RESULT_MISMATCH'],
    [`https://qr.nspk.ru/${qrcId}?type=01&cur=USD`, 'SBP_BANK_RESULT_MISMATCH'],
  ]) {
    const { provider } = mockedBank({ dynamics: { ...registration, data: { ...registration.data, payload } } });
    if (code) await assert.rejects(provider.initialize(attempt, { now }), { code });
    else assert.deepEqual(await provider.initialize(attempt, { now }), { bankPaymentId: qrcId, url: payload });
  }
  const wrongRequest = mockedBank({ dynamics: { ...registration, requestId: 'different-request' } });
  await assert.rejects(wrongRequest.provider.findPayment(attempt, { now }), { code: 'SBP_BANK_RESULT_MISMATCH' });
});

test('only matched, non-refunded SBP success can settle a VTB checkout', async () => {
  for (const [changes, status] of [
    [{ state: 'OK' }, 'CONFIRMED'],
    [{ paymentServiceId: undefined }, 'CONFIRMED'],
    [{ paymentService: undefined }, 'CONFIRMED'],
    [{ state: 'NTST', transactionId: undefined, paymentServiceId: undefined, paymentService: undefined }, 'NEW'],
    [{ state: 'InProgress' }, 'PAY_CHECKING'],
    [{ state: 'CANCELED' }, 'CANCELED'],
    [{ state: 'RJCT' }, null],
    [{ state: 'REFUNDED' }, null],
    [{ state: 'PARTIALLY_REFUNDED' }, null],
    [{ state: 'ENDD' }, null],
    [{ state: 'Unknown' }, null],
    [{ paymentService: 'CBDC', paymentServiceId: 'PS0000000002' }, null],
    [{ paymentService: 'CBDC' }, null],
    [{ paymentService: undefined, paymentServiceId: undefined }, null],
    [{ refunds: [{ state: 'RJCT' }] }, 'CONFIRMED'],
    [{ refunds: [{ state: 'RCVD' }] }, null],
    [{ refunds: [{ state: 'ACWP' }] }, null],
    [{ transactionId: undefined }, null],
    [{ amount: 1000.36 }, null],
    [{ amount: 1000.351 }, null],
    [{ currency: 'USD' }, null],
    [{ qrcId: 'A'.repeat(32) }, null],
    [{ requestId: 'different-request' }, null],
  ]) {
    const { provider } = mockedBank({ 'dynamics/info': { ...confirmation, ...changes } });
    if (status) assert.equal(await provider.status(identified), status);
    else await assert.rejects(provider.status(identified), { code: 'SBP_BANK_RESULT_MISMATCH' });
  }
});
