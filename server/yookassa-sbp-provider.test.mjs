import assert from 'node:assert/strict';
import test from 'node:test';
import { yookassaSbpProvider } from './yookassa-sbp-provider.mjs';

const shop = { shopId: '100500', secretKey: 'fixture-secret' };
const base = 'https://api.yookassa.ru/v3';
const attempt = {
  id: 'b3c05dfd-b070-4dcf-b24a-c24c84e2a264',
  bankPaymentId: '264e0b53-000f-5000-8000-17409ff6554a',
  amountKopecks: 60123,
  expiresAt: '2026-03-20T12:00:00.000Z',
};
const paymentUrl = 'https://yoomoney.ru/checkout/payments/sbp?orderId=272b3eb5-000f-5000-9000-1766dbc50f19';

function payment(overrides = {}) {
  return {
    id: attempt.bankPaymentId, status: 'pending', paid: false, test: false,
    amount: { value: '601.23', currency: 'RUB' },
    metadata: { solve_operation_id: attempt.id },
    recipient: { account_id: shop.shopId, gateway_id: '100700' },
    payment_method: { type: 'sbp' },
    confirmation: { type: 'redirect', confirmation_url: paymentUrl },
    ...overrides,
  };
}

function fixture(handler) {
  const calls = [];
  const provider = yookassaSbpProvider(shop, (url, options) => {
    calls.push({ url, options });
    return handler({ url, options, call: calls.length });
  });
  return { provider, calls };
}

test('ЮKassa credentials are verified with a read-only authenticated request', async () => {
  const { provider, calls } = fixture(() => Response.json({ type: 'list', items: [] }));
  await provider.check();
  const [{ url, options }] = calls;
  assert.equal(url, `${base}/payments?limit=1`);
  assert.equal(options.method, 'GET');
  assert.equal(options.headers.Authorization, `Basic ${Buffer.from('100500:fixture-secret').toString('base64')}`);
  assert.equal(options.redirect, 'error');
  assert.equal(options.body, undefined);

  const forbidden = fixture(() => Response.json({ type: 'error', code: 'forbidden' }, { status: 403 }));
  await assert.rejects(forbidden.provider.check(), { status: 422, code: 'SBP_BANK_CHECK_FAILED' });
});

test('ЮKassa checkout requests exact kopecks, one-stage SBP, and a stable Solve operation ID', async () => {
  const { provider, calls } = fixture(() => Response.json(payment()));
  assert.equal(await provider.initialize(attempt), attempt.bankPaymentId);
  const [{ url, options }] = calls;
  assert.equal(url, `${base}/payments`);
  assert.equal(options.method, 'POST');
  assert.equal(options.headers['Idempotence-Key'], attempt.id);
  assert.deepEqual(JSON.parse(options.body), {
    amount: { value: '601.23', currency: 'RUB' },
    payment_method_data: { type: 'sbp' },
    confirmation: { type: 'redirect', return_url: 'https://solveerp.ru/' },
    capture: true,
    description: 'Оплата заказа через Solve',
    metadata: { solve_operation_id: attempt.id },
  });
  assert.equal(await provider.qr(attempt), paymentUrl);
  assert.equal(calls[1].url, `${base}/payments/${attempt.bankPaymentId}`);
  assert.equal(await provider.status(attempt), 'NEW');
});

test('ЮKassa recovers an ambiguous creation with the same key and payload only before expiration', async () => {
  const { provider, calls } = fixture(({ call }) => call === 1
    ? Promise.reject(new Error('Lost provider response')) : Response.json(payment()));
  await assert.rejects(provider.initialize(attempt), { code: 'SBP_BANK_UNAVAILABLE' });
  assert.equal(await provider.findPayment(attempt, { now: Date.parse(attempt.expiresAt) - 1 }), attempt.bankPaymentId);
  assert.equal(calls[0].options.body, calls[1].options.body);
  assert.equal(calls[0].options.headers['Idempotence-Key'], calls[1].options.headers['Idempotence-Key']);
  assert.equal(await provider.findPayment(attempt, { now: Date.parse(attempt.expiresAt) }), null);
  assert.equal(calls.length, 2);

  const rejected = fixture(() => Response.json({ type: 'error', code: 'invalid_request' }, { status: 400 }));
  assert.equal(await rejected.provider.initialize(attempt), null);
  const rateLimited = fixture(() => Response.json({ type: 'error', code: 'too_many_requests' }, { status: 429 }));
  await assert.rejects(rateLimited.provider.initialize(attempt), { code: 'SBP_BANK_UNAVAILABLE' });
});

test('ЮKassa payable status requires the matching live SBP payment and does not rely on redirect', async () => {
  for (const [result, expected] of [
    [payment({ status: 'succeeded', paid: true, confirmation: undefined }), 'CONFIRMED'],
    [payment({ status: 'canceled', cancellation_details: { reason: 'expired_on_confirmation' } }), 'DEADLINE_EXPIRED'],
    [payment({ status: 'canceled' }), 'CANCELED'],
  ]) {
    const { provider } = fixture(() => Response.json(result));
    assert.equal(await provider.status(attempt), expected);
  }

  for (const overrides of [
    { id: '264e0bc0-000f-5000-a000-109b22344b4c' }, { recipient: { account_id: '100501' } },
    { amount: { value: '601.24', currency: 'RUB' } }, { amount: { value: '601.23', currency: 'USD' } },
    { metadata: { solve_operation_id: 'another-order' } }, { test: true },
    { payment_method: { type: 'bank_card' } }, { payment_method: undefined }, { paid: false },
  ]) {
    const { provider } = fixture(() => Response.json(payment({ status: 'succeeded', paid: true, ...overrides })));
    await assert.rejects(provider.status(attempt), { code: 'SBP_BANK_RESULT_MISMATCH' });
  }
});

test('ЮKassa only returns links to the documented hosted SBP checkout', async () => {
  for (const unsafeUrl of [
    'https://example.test/checkout/payments/sbp', 'http://yoomoney.ru/checkout/payments/sbp',
    'https://yoomoney.ru.example.test/checkout/payments/sbp', 'https://yoomoney.ru/other',
    'https://test@yoomoney.ru/checkout/payments/sbp', 'https://yoomoney.ru:8443/checkout/payments/sbp',
  ]) {
    const { provider } = fixture(() => Response.json(payment({ confirmation: { type: 'redirect', confirmation_url: unsafeUrl } })));
    await assert.rejects(provider.qr(attempt), { code: 'SBP_BANK_URL_INVALID' });
  }
});
