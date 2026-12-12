import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tochkaSbpProvider } from './tochka-sbp-provider.mjs';

const credentials = { merchantId: 'MF0000000001', account: '12345810901234567890', bic: '044525104', accessToken: 'tochka.test.token' };
const legalId = 'LF0000000001';
const id = 'AS1000000TOCHKATEST0000000000000';
const now = Date.parse('2026-12-12T08:30:00Z');
const attempt = { id: '036d42d3-78c3-77a9-af76-49fa00a3e120', bankPaymentId: id,
  expiresAt: new Date(now + 950_000).toISOString(), amountKopecks: 60_001 };
const bareUrl = `https://qr.nspk.ru/${id}`;
const paymentUrl = `${bareUrl}?type=02&sum=60001&cur=RUB`;
const details = { qrcId: id, legalId, qrcType: '02', currency: 'RUB', amount: 60_001, merchantId: credentials.merchantId,
  accountId: `${credentials.account}/${credentials.bic}`, payload: bareUrl, createdAt: new Date(now + 2_000).toISOString(), ttl: '15',
  paymentPurpose: `Оплата заказа через Solve (${attempt.id})` };
const merchant = { merchantId: credentials.merchantId, legalId, status: 'Active' };
const paymentStatus = { qrcId: id, status: 'Accepted', trxId: 'A'.repeat(32) };

function client(response) {
  const calls = [];
  const provider = tochkaSbpProvider(credentials, async (url, init) => {
    calls.push({ url: new URL(url), ...init, fields: init.body ? JSON.parse(init.body).Data : undefined });
    const data = typeof response === 'function' ? response(calls.at(-1)) : response;
    return data instanceof Response ? data : Response.json({ Data: data });
  });
  return { calls, provider };
}

test('registers a single-use native QR with exact kopecks, literal account separator and bounded TTL', async () => {
  const { calls, provider } = client({ qrcId: id, payload: paymentUrl });
  assert.deepEqual(await provider.initialize(attempt, { now }), { bankPaymentId: id, url: paymentUrl });
  const [request] = calls;
  assert.equal(calls.length, 1);
  assert.equal(request.url.origin, 'https://enter.tochka.com');
  assert.equal(request.url.pathname, `/uapi/sbp/v1.0/qr-code/merchant/${credentials.merchantId}/${details.accountId}`);
  assert.equal(request.url.search, '');
  assert.equal(request.method, 'POST');
  assert.equal(request.redirect, 'error');
  assert.equal(request.headers.Authorization, 'Bearer tochka.test.token');
  assert.equal(request.headers['Content-Type'], 'application/json');
  assert.deepEqual(request.fields, { amount: 60_001, currency: 'RUB', paymentPurpose: details.paymentPurpose,
    qrcType: '02', ttl: 15, sourceName: 'Solve' });
  assert.equal(await provider.initialize(attempt, { now: now + 920_000 }), null);
  assert.equal(calls.length, 1);
});

test('checks the active registered SBP merchant and exact active settlement account without creating a QR', async () => {
  const check = (status) => client(({ url }) => url.pathname.includes('/merchant/') ? merchant
    : { AccountList: [{ legalId, status, accountId: details.accountId }] });
  const { calls, provider } = check('Active');
  await provider.check();
  assert.deepEqual(calls.map(({ method, url }) => [method, url.pathname]), [
    ['GET', `/uapi/sbp/v1.0/merchant/${credentials.merchantId}`], ['GET', `/uapi/sbp/v1.0/account/${legalId}`],
  ]);
  await assert.rejects(check('Suspended').provider.check(), { code: 'SBP_BANK_CHECK_FAILED' });
});

test('recovers only one QR matching its unique purpose and leaves a missing or ambiguous registration under review', async () => {
  const recovery = (codes) => client(({ url }) => url.pathname.includes('/merchant/') ? merchant : { qrCodeList: codes });
  const found = recovery([{ ...details, paymentPurpose: 'Другой заказ' }, details]);
  assert.deepEqual(await found.provider.findPayment({ ...attempt, bankPaymentId: null }), { bankPaymentId: id, url: bareUrl });
  assert.deepEqual(found.calls.map(({ method, url }) => [method, url.pathname]), [
    ['GET', `/uapi/sbp/v1.0/merchant/${credentials.merchantId}`], ['GET', `/uapi/sbp/v1.0/qr-code/legal-entity/${legalId}`],
  ]);
  await assert.rejects(recovery([]).provider.findPayment(attempt), { code: 'SBP_BANK_UNAVAILABLE' });
  const partial = client(({ url }) => url.pathname.includes('/merchant/') ? merchant
    : Response.json({ Data: { qrCodeList: [details] }, Meta: { totalPages: 2 } }));
  await assert.rejects(partial.provider.findPayment(attempt), { code: 'SBP_BANK_UNAVAILABLE' });
  await assert.rejects(recovery([details, details]).provider.findPayment(attempt), { code: 'SBP_BANK_RESULT_MISMATCH' });
  await assert.rejects(recovery([{ ...details, amount: 60_000 }]).provider.findPayment(attempt), { code: 'SBP_BANK_RESULT_MISMATCH' });
  const badLink = recovery([{ ...details, payload: 'https://unrelated.example/' }]);
  assert.equal(await badLink.provider.findPayment(attempt), id);
});

test('binds the bank identifier before fetching details for a QR without visible amount parameters', async () => {
  const { provider } = client(({ method }) => method === 'POST' ? { qrcId: id, payload: bareUrl } : details);
  assert.equal(await provider.initialize(attempt, { now }), id);
  assert.equal(await provider.qr(attempt), bareUrl);
  for (const payload of [paymentUrl.replace('qr.nspk.ru', 'external.example'), `${paymentUrl}&sum=60001`,
    paymentUrl.replace('sum=60001', 'sum=60000'), paymentUrl.replace('type=02', 'type=01'),
    paymentUrl.replace(id, 'OTHERQR0000000000000000000123')]) {
    const unsafe = client(({ method }) => method === 'POST' ? { qrcId: id, payload } : { ...details, payload });
    assert.equal(await unsafe.provider.initialize(attempt, { now }), id);
    await assert.rejects(unsafe.provider.qr(attempt), { code: 'SBP_BANK_URL_INVALID' });
  }
});

test('confirms only the exact accepted SBP transaction with an authenticated QR amount and merchant', async () => {
  const settlement = (record = paymentStatus, qr = details) => client(({ url }) => url.pathname.endsWith('/payment-status')
    ? { paymentList: [record] } : qr);
  const paid = settlement(paymentStatus, { ...details, payload: 'https://unrelated.example/' });
  assert.equal(await paid.provider.status(attempt, { now }), 'CONFIRMED');
  assert.deepEqual(paid.calls.map(({ url }) => url.pathname), [
    `/uapi/sbp/v1.0/qr-codes/${id}/payment-status`, `/uapi/sbp/v1.0/qr-code/${id}`,
  ]);
  for (const record of [{ qrcId: 'WRONGQR01234567890' }, { trxId: '' }, { trxId: '036d42d3-78c3-77a9-af76-49fa00a3e120' }]) {
    await assert.rejects(settlement({ ...paymentStatus, ...record }).provider.status(attempt, { now }),
      { code: 'SBP_BANK_RESULT_MISMATCH' });
  }
  for (const qr of [{ amount: 60_000 }, { qrcType: '01' }, { merchantId: 'MF0000000002' },
    { accountId: '11111111111111111111/012345678' }, { currency: 'USD' }]) {
    await assert.rejects(settlement(paymentStatus, { ...details, ...qr }).provider.status(attempt, { now }),
      { code: 'SBP_BANK_RESULT_MISMATCH' });
  }
});

test('keeps processing payments and releases only a confirmed unused or rejected QR past the bank TTL', async () => {
  const late = now + 990_000;
  function state(status, qr = details) {
    return client(({ url }) => url.pathname.endsWith('/payment-status') ? { paymentList: [{ qrcId: id, status }] } : qr);
  }
  assert.equal(await state('InProgress').provider.status(attempt, { now: late }), 'PAY_CHECKING');
  assert.equal(await state('Rejected').provider.status(attempt, { now }), 'NEW');
  assert.equal(await state('NotStarted').provider.status(attempt, { now: late }), 'DEADLINE_EXPIRED');
  assert.equal(await state('Rejected', { ...details, ttl: '30' }).provider.status(attempt, { now: late }), 'NEW');
  assert.equal(await state('NotStarted', { ...details, ttl: undefined }).provider.status(attempt, { now: late }), 'NEW');
});
