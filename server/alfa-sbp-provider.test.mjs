import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alfaSbpProvider } from './alfa-sbp-provider.mjs';

const credentials = { username: 'customer-api', password: 'provider&password' };
const now = Date.parse('2026-12-07T08:30:00Z');
const attempt = {
  id: '036d42d3-78c3-77a9-af76-49fa00a3e120',
  bankPaymentId: '4e9cbe69-b6e2-768f-913a-031b013094a8',
  amountKopecks: 60_000,
  expiresAt: new Date(now + 900_000).toISOString(),
};
const orderNumber = '036d42d378c377a9af7649fa00a3e120';
const id = 'AD100026KQ0ESJBV8OFPCG0U9K1H52UM';
const paymentUrl = `https://qr.nspk.ru/${id}?type=02&sum=60000&cur=RUB`;
const statusResponse = {
  errorCode: '0', orderNumber, orderStatus: 2, amount: 60_000, currency: '643', actionCode: 0,
  paymentWay: 'SBP_C2B', attributes: [{ name: 'mdOrder', value: attempt.bankPaymentId }],
  paymentAmountInfo: { paymentState: 'DEPOSITED', depositedAmount: 60_000, refundedAmount: 0 },
};

function client(response) {
  const calls = [];
  const provider = alfaSbpProvider(credentials, async (url, init) => {
    calls.push({ url: new URL(url), ...init, fields: Object.fromEntries(new URLSearchParams(init.body)) });
    return Response.json(typeof response === 'function' ? response(calls.at(-1)) : response);
  });
  return { calls, provider };
}

test('registers the exact outstanding amount and generates the matching SBP QR URL', async () => {
  const { calls, provider } = client(({ url }) => url.pathname.endsWith('/register.do')
    ? { orderId: attempt.bankPaymentId, formUrl: 'https://pay.alfabank.ru/payment/merchants/store' }
    : { qrStatus: 'STARTED', qrId: id, payload: paymentUrl });
  assert.equal(await provider.initialize(attempt, { now }), attempt.bankPaymentId);
  assert.equal(await provider.qr(attempt), paymentUrl);
  for (const { url, method, headers, redirect, fields } of calls) {
    assert.equal(url.origin, 'https://pay.alfabank.ru');
    assert.equal(url.search, '');
    assert.equal(method, 'POST');
    assert.equal(headers['Content-Type'], 'application/x-www-form-urlencoded');
    assert.equal(redirect, 'error');
    assert.equal(fields.userName, credentials.username);
    assert.equal(fields.password, credentials.password);
  }
  assert.equal(calls[0].fields.amount, '60000');
  assert.equal(calls[0].fields.currency, '643');
  assert.equal(calls[0].fields.orderNumber, orderNumber);
  assert.equal(calls[0].fields.sessionTimeoutSecs, '900');
  assert.equal(calls[1].url.pathname, '/payment/rest/sbp/c2b/qr/dynamic/get.do');
  assert.equal(calls[1].fields.mdOrder, attempt.bankPaymentId);
});

test('checks credentials without creating a payment and locates accepted orders by stable number', async () => {
  const probe = client({ errorCode: 6 });
  await probe.provider.check();
  assert.equal(probe.calls.length, 1);
  assert.equal(probe.calls[0].url.pathname, '/payment/rest/getOrderStatusExtended.do');
  assert.match(probe.calls[0].fields.orderNumber, /^[a-f\d]{32}$/);
  await assert.rejects(client({ errorCode: 5 }).provider.check(), { code: 'SBP_BANK_CHECK_FAILED' });
  assert.equal(await probe.provider.findPayment(attempt), null);
  assert.equal(probe.calls[1].fields.orderNumber, orderNumber);
  const existing = client(statusResponse);
  assert.equal(await existing.provider.findPayment({ ...attempt, bankPaymentId: null }), attempt.bankPaymentId);
  assert.equal(existing.calls[0].fields.orderNumber, orderNumber);
});

test('records only the exact deposited SBP payment and reports an expired checkout', async () => {
  const paid = client(statusResponse);
  assert.equal(await paid.provider.status(attempt), 'CONFIRMED');
  assert.equal(paid.calls[0].fields.orderId, attempt.bankPaymentId);
  const pending = client({ ...statusResponse, orderStatus: 0 });
  assert.equal(await pending.provider.status(attempt), 'NEW');
  const expired = client({ ...statusResponse, orderStatus: 6, actionCode: -2007 });
  assert.equal(await expired.provider.status(attempt), 'DEADLINE_EXPIRED');
  for (const invalid of [
    { orderNumber: '10' }, { amount: 50_000 }, { currency: '840' }, { paymentWay: 'CARD' }, { actionCode: -1 }, { chargeback: true },
    { attributes: [{ name: 'mdOrder', value: '610cbe69-b6e2-768f-913a-031b013094a8' }] },
    { paymentAmountInfo: { ...statusResponse.paymentAmountInfo, depositedAmount: 59_999 } },
    { paymentAmountInfo: { ...statusResponse.paymentAmountInfo, refundedAmount: 50 } },
  ]) {
    await assert.rejects(client({ ...statusResponse, ...invalid }).provider.status(attempt), { code: 'SBP_BANK_RESULT_MISMATCH' });
  }
});

test('does not expose foreign, static or incorrectly sized bank QR links', async () => {
  const qr = { qrStatus: 'STARTED', qrId: id, payload: paymentUrl };
  for (const response of [
    { ...qr, payload: paymentUrl.replace('qr.nspk.ru', 'other.example') },
    { ...qr, payload: paymentUrl.replace('type=02', 'type=01') },
    { ...qr, payload: paymentUrl.replace('sum=60000', 'sum=600') },
    { ...qr, payload: paymentUrl.replace(id, 'DIFFERENT0123456') },
    { ...qr, qrStatus: 'ACCEPTED' },
  ]) {
    await assert.rejects(client(response).provider.qr(attempt), { code: 'SBP_BANK_URL_INVALID' });
  }
});
