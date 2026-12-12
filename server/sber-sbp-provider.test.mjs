import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sberSbpProvider } from './sber-sbp-provider.mjs';

const credentials = { username: 'merchant-api', password: 'a-test-secret' };
const now = Date.parse('2026-12-07T08:30:00Z');
const operationId = '036d42d3-78c3-77a9-af76-49fa00a3e120';
const bankPaymentId = '4e9cbe69-b6e2-768f-913a-031b013094a8';
const qrcId = 'AD10001RQ10OT70E8LEOT61G16J41I09';
const sbpPayload = `https://qr.nspk.ru/${qrcId}?type=02&bank=100000000111&sum=60000&cur=RUB&crc=62E3`;
const attempt = {
  id: operationId, amountKopecks: 60_000, expiresAt: new Date(now + 900_000).toISOString(),
};
const registered = {
  errorCode: '0',
  orderId: bankPaymentId,
  formUrl: 'https://payecom.ru/pay_ru?orderId=' + bankPaymentId,
  externalParams: { qrcId, sbpPayload },
};
const remoteOrder = {
  errorCode: '0', orderNumber: operationId, amount: 60_000, currency: '643',
  merchantOrderParams: [{ name: 'qrType', value: 'DYNAMIC_QR_SBP' }, { name: 'sbp.scenario', value: 'C2B' }],
  attributes: [{ name: 'mdOrder', value: bankPaymentId }, { name: 'qrcId', value: qrcId }],
};
const paid = {
  ...remoteOrder, orderStatus: 2, actionCode: 0,
  transactionAttributes: [{ name: 'extTransactionId', value: 'B4295080208872010000120011360501' }],
  paymentAmountInfo: { paymentState: 'DEPOSITED', depositedAmount: 60_000, refundedAmount: 0 },
};

function client(response) {
  const calls = [];
  const provider = sberSbpProvider(credentials, async (url, init) => {
    calls.push({ url: new URL(url), ...init, fields: JSON.parse(init.body) });
    const body = typeof response === 'function' ? response(calls.at(-1)) : response;
    return Response.json(body);
  });
  return { calls, provider };
}

test('registers a one-time SBP QR for the exact order balance and returns only the bank QR link', async () => {
  const { calls, provider } = client(registered);
  const created = await provider.initialize(attempt, { now });
  assert.deepEqual(created, { bankPaymentId, url: sbpPayload });
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.equal(call.url.href, 'https://ecommerce.sberbank.ru/ecomm/gw/partner/api/v1/register.do');
  assert.equal(call.method, 'POST');
  assert.equal(call.redirect, 'error');
  assert.ok(call.signal instanceof AbortSignal);
  assert.equal(call.headers['Content-Type'], 'application/json');
  assert.deepEqual(call.fields, {
    userName: credentials.username, password: credentials.password, language: 'ru',
    orderNumber: operationId, amount: 60_000, currency: '643', description: 'Оплата заказа через Solve',
    returnUrl: 'https://solveerp.ru/', sessionTimeoutSecs: 900,
    jsonParams: { qrType: 'DYNAMIC_QR_SBP', 'sbp.scenario': 'C2B' },
  });
  assert.equal(await provider.initialize(attempt, { now: now + 900_001 }), null);
  assert.equal(calls.length, 1);
});

test('checks access with a read-only request and distinguishes identical error codes', async () => {
  const missing = { errorCode: '5', errorMessage: 'Заказ не найден' };
  const probe = client(missing);
  await probe.provider.check();
  assert.equal(probe.calls.length, 1);
  assert.equal(probe.calls[0].url.pathname, '/ecomm/gw/partner/api/v1/getOrderStatusExtended.do');
  assert.match(probe.calls[0].fields.orderNumber, /^[\da-f-]{36}$/);
  assert.equal(await probe.provider.findPayment(attempt), null);
  assert.equal(probe.calls[1].fields.orderNumber, operationId);
  const rejected = client({ errorCode: '5', errorMessage: 'Доступ запрещен' }).provider;
  await assert.rejects(rejected.check(), { code: 'SBP_BANK_CHECK_FAILED' });
  await assert.rejects(rejected.findPayment(attempt), { code: 'SBP_BANK_UNAVAILABLE' });
});

test('recovers the registered order after a lost response without registering or making a QR up', async () => {
  const found = client({ ...remoteOrder, orderStatus: 0 });
  assert.equal(await found.provider.findPayment(attempt), bankPaymentId);
  assert.equal(found.calls[0].fields.orderNumber, operationId);
  assert.ok(found.calls[0].url.pathname.endsWith('/getOrderStatusExtended.do'));
  await assert.rejects(found.provider.qr({ ...attempt, bankPaymentId }), { code: 'SBP_BANK_URL_INVALID' });
  const withPayload = client({ ...remoteOrder, externalParams: registered.externalParams });
  assert.deepEqual(await withPayload.provider.findPayment(attempt), { bankPaymentId, url: sbpPayload });
  assert.equal(await withPayload.provider.qr({ ...attempt, bankPaymentId }), sbpPayload);
});

test('does not present a foreign, reusable, mismatched or incorrectly priced QR', async () => {
  const invalid = [
    { qrcId, sbpPayload: sbpPayload.replace('qr.nspk.ru', 'other.example') },
    { qrcId, sbpPayload: sbpPayload.replace('type=02', 'type=01') },
    { qrcId, sbpPayload: sbpPayload.replace('sum=60000', 'sum=61000') },
    { qrcId, sbpPayload: sbpPayload + '&sum=60000' },
    { qrcId, sbpPayload: sbpPayload.replace(qrcId, 'AD10001RQ10OT70E8LEOT61G16J41I08') },
    { qrcId },
  ];
  for (const externalParams of invalid) {
    await assert.rejects(client({ ...registered, externalParams }).provider.initialize(attempt, { now }),
      { code: 'SBP_BANK_URL_INVALID' });
  }
});

test('confirms only the fully deposited and matching one-time SBP transaction', async () => {
  const selected = { ...attempt, bankPaymentId, url: sbpPayload };
  for (const paymentWay of [undefined, 'SBERPAY_SBP_C2B_DYN']) {
    const confirmed = client({ ...paid, paymentWay });
    assert.equal(await confirmed.provider.status(selected), 'CONFIRMED');
    assert.equal(confirmed.calls[0].fields.orderId, bankPaymentId);
    assert.equal(confirmed.calls[0].fields.orderNumber, undefined);
  }
  const anotherQr = 'AD10001RQ10OT70E8LEOT61G16J41I08';
  for (const changes of [
    { amount: 61000 },
    { currency: '840' },
    { orderNumber: 'some-other-order' },
    { paymentWay: 'CARD' },
    { chargeback: true },
    { actionCode: -99 },
    { paymentAmountInfo: { ...paid.paymentAmountInfo, depositedAmount: 59_999 } },
    { paymentAmountInfo: { ...paid.paymentAmountInfo, refundedAmount: 1 } },
    { transactionAttributes: [] },
    { merchantOrderParams: [{ name: 'qrType', value: 'DYNAMIC_QR_SBP' }] },
    { attributes: [{ name: 'mdOrder', value: bankPaymentId }, { name: 'qrcId', value: anotherQr }] },
    { attributes: [{ name: 'mdOrder', value: operationId }, { name: 'qrcId', value: qrcId }] },
    { attributes: [...remoteOrder.attributes, { name: 'qrcId', value: qrcId }] },
  ]) {
    await assert.rejects(client({ ...paid, ...changes }).provider.status(selected), { code: 'SBP_BANK_RESULT_MISMATCH' });
  }
});

test('keeps processing and unclear authorization distinct from bank-reported expiry', async () => {
  const selected = { ...attempt, bankPaymentId, url: sbpPayload };
  assert.equal(await client({ ...remoteOrder, orderStatus: 0 }).provider.status(selected), 'NEW');
  assert.equal(await client({ ...remoteOrder, orderStatus: 1 }).provider.status(selected), 'AUTHORIZED');
  assert.equal(await client({ ...remoteOrder, orderStatus: 6, actionCode: -2007 }).provider.status(selected), 'DEADLINE_EXPIRED');
  assert.equal(await client({ ...remoteOrder, orderStatus: 6, actionCode: -1 }).provider.status(selected), 'AUTH_FAIL_RETRYABLE');
});
