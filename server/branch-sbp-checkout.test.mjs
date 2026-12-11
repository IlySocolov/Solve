import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createBranchSbpCheckout } from './branch-sbp-checkout.mjs';

const terminal = { terminalKey: 'Branch42DEMO', password: 'provider-password', sellerInn: '1234567890' };
const expectedUpdatedAt = '2026-12-07T08:00:00.000Z';
const link = 'https://qr.nspk.ru/AD1000670LSS7DN18SJQDNP4B05KLJL2';
const actor = { id: 'manager-1', name: 'Кассир' };

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE ledger (id TEXT PRIMARY KEY, amount INTEGER NOT NULL)');
  const startTime = Date.parse(expectedUpdatedAt);
  const controls = { now: startTime, bankStatus: 'NEW', loseInitResponse: false, bankAmountDelta: 0,
    sendWrongQr: false, rejectLedger: false, sellerInn: terminal.sellerInn, total: 720 };
  const methods = [];
  const initiated = new Map();
  const findOrder = () => ({ id: 'order-1', updatedAt: expectedUpdatedAt, status: 'ready', enterprise: 'service',
    total: controls.total, paid: 120 + db.prepare('SELECT coalesce(sum(amount), 0) as paid FROM ledger').get().paid / 100 });
  const options = {
    secretKey: () => Buffer.alloc(32, 71), clock: () => controls.now,
    getOrder: findOrder, issuerInn: () => controls.sellerInn,
    transact(callback) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = callback();
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    recordPayment(operation) {
      if (controls.rejectLedger) throw new Error('test ledger rejects payment');
      assert.deepEqual(operation.actor, actor);
      assert.equal(operation.orderId, 'order-1');
      assert.ok(initiated.has(operation.id));
      db.prepare('INSERT INTO ledger VALUES (?, ?)').run(operation.id, operation.amountKopecks);
      return operation.id;
    },
    async fetcher(url, options) {
      if (new URL(url).origin !== 'https://securepay.tinkoff.ru' && controls.otherProvider) return controls.otherProvider(url, options);
      assert.equal(new URL(url).origin, 'https://securepay.tinkoff.ru');
      assert.equal(options.redirect, 'error');
      const method = new URL(url).pathname.split('/').at(-1);
      methods.push(method);
      const { Token, ...payload } = JSON.parse(options.body);
      const scalars = Object.entries({ ...payload, Password: terminal.password }).filter(([, value]) => typeof value !== 'object');
      const signatureInput = scalars.sort(([a], [b]) => a < b ? -1 : 1).map(([, value]) => value).join('');
      assert.equal(Token, createHash('sha256').update(signatureInput).digest('hex'));
      assert.equal(payload.TerminalKey, terminal.terminalKey);
      const defaults = { Success: true, ErrorCode: '0', TerminalKey: terminal.terminalKey };
      if (method === 'GetQrBankList') {
        assert.deepEqual(payload.Device, { Type: 'desktop' });
        assert.equal(payload.PaymentMethod, 'SBP');
        return Response.json({ ...defaults, BankList: [{ BankName: 'Т-Банк' }] });
      }
      if (method === 'Init') {
        assert.equal(payload.PayType, 'O');
        assert.match(payload.RedirectDueDate, /\+00:00$/);
        assert.equal(payload.Amount, 60_000);
        const payment = { OrderId: payload.OrderId, Amount: payload.Amount, PaymentId: String(100 + initiated.size) };
        initiated.set(payload.OrderId, payment);
        if (controls.loseInitResponse) throw new Error('connection reset after server accepted Init');
        return Response.json({ ...defaults, ...payment });
      }
      if (method === 'CheckOrder') {
        const row = initiated.get(payload.OrderId);
        return Response.json({ ...defaults, OrderId: payload.OrderId, Payments: row ? [{ PaymentId: row.PaymentId }] : [] });
      }
      const payment = [...initiated.values()].find(({ PaymentId }) => PaymentId === payload.PaymentId);
      assert.ok(payment);
      if (method === 'GetQr') {
        assert.equal(payload.PaymentMethod, 'SBP');
        assert.equal(payload.DataType, 'PAYLOAD');
        return Response.json({ ...defaults, ...payment, Data: controls.sendWrongQr ? 'https://example.com/payment' : link });
      }
      assert.equal(method, 'GetState');
      return Response.json({ ...defaults, ...payment, Amount: payment.Amount + controls.bankAmountDelta, Status: controls.bankStatus });
    },
  };
  const build = () => createBranchSbpCheckout(db, options);
  const checkout = build();
  const input = { orderId: 'order-1', actor, expectedUpdatedAt, requireEnabled: () => {} };
  const paid = () => db.prepare('SELECT count(*) as count FROM ledger').get().count;
  return { db, checkout, input, controls, methods, build, paid };
}

async function connect(checkout) {
  assert.equal(checkout.saveSettings(terminal).ready, false);
  const settings = await checkout.checkConnection();
  assert.equal(settings.ready, true);
  assert.equal(settings.sellerInn, terminal.sellerInn);
  assert.equal(Object.hasOwn(settings, 'password'), false);
}

test('one dynamic QR pays the outstanding balance and survives plugin disable', async (t) => {
  const { db, checkout, input, controls, methods, build, paid } = fixture(t);
  await assert.rejects(checkout.start(input), { code: 'SBP_BANK_NOT_READY' });
  await connect(checkout);
  const passwordBytes = Buffer.from(db.prepare('SELECT password FROM branch_sbp_checkout_settings').get().password);
  assert.equal(passwordBytes.includes(Buffer.from(terminal.password)), false);
  const { operation } = await checkout.start(input);
  assert.deepEqual(methods, ['GetQrBankList', 'Init', 'GetQr']);
  assert.equal(operation.url, link);
  assert.equal(operation.amountKopecks, 60_000);
  assert.equal(operation.status, 'pending');
  await assert.doesNotReject(checkout.start({ ...input, requireEnabled() { throw new Error('plugin disabled'); } }));
  assert.deepEqual(checkout.view(input.orderId), { operation });
  assert.throws(() => checkout.guard(input.orderId), { code: 'SBP_OPERATION_PENDING' });
  assert.throws(() => checkout.saveSettings({ disconnect: true }), { code: 'SBP_OPERATION_PENDING' });
  const worker = build();
  controls.now += 8_000;
  controls.bankStatus = 'CONFIRMED';
  await Promise.all([worker.tick(), checkout.tick()]);
  assert.equal(paid(), 1);
  const closed = checkout.view(input.orderId).operation;
  assert.equal(closed.status, 'paid');
  assert.equal(closed.url, null);
  assert.equal(closed.paymentId, operation.id);
  assert.equal(methods.filter((method) => method === 'GetState').length, 1);
  assert.equal(checkout.hasPending(), false);
  assert.throws(() => checkout.guard(input.orderId, closed.paymentId), { code: 'SBP_PAYMENT_MANAGED' });
  await assert.rejects(checkout.start(input), { code: 'SBP_AMOUNT_INVALID' });
  assert.equal(checkout.saveSettings({ disconnect: true }).configured, false);
});

test('recover an accepted Init with no response by its stable bank order id', async (t) => {
  const { checkout, input, controls, methods, build, paid } = fixture(t);
  await connect(checkout);
  controls.loseInitResponse = true;
  const { operation } = await checkout.start(input);
  assert.equal(operation.status, 'creating');
  assert.equal(operation.url, null);
  controls.now += 8_000;
  const worker = build();
  await worker.tick();
  assert.deepEqual(methods, ['GetQrBankList', 'Init', 'CheckOrder', 'GetState', 'GetQr']);
  assert.equal(worker.view(input.orderId).operation.id, operation.id);
  assert.equal(worker.view(input.orderId).operation.url, link);
  controls.now += 8_000;
  controls.bankStatus = 'CONFIRMED';
  await worker.tick();
  assert.equal(paid(), 1);
});

test('request settlement from the bank after the QR deadline before releasing the order', async (t) => {
  const { checkout, input, controls, paid } = fixture(t);
  await connect(checkout);
  const { operation } = await checkout.start(input);
  controls.now = Date.parse(operation.expiresAt) + 1;
  assert.equal(checkout.view(input.orderId).operation.url, null);
  await checkout.tick();
  assert.equal(checkout.view(input.orderId).operation.status, 'review');
  assert.throws(() => checkout.guard(input.orderId), { code: 'SBP_OPERATION_PENDING' });
  controls.now += 61_000;
  controls.bankStatus = 'DEADLINE_EXPIRED';
  await checkout.tick();
  assert.equal(checkout.view(input.orderId).operation.status, 'expired');
  assert.equal(checkout.hasPending(), false);
  assert.equal(paid(), 0);
});

test('hold a mismatched settlement and retry a confirmed payment when its ledger is unavailable', async (t) => {
  const { checkout, input, controls, paid } = fixture(t);
  await connect(checkout);
  await checkout.start(input);
  controls.now += 8_000;
  controls.bankStatus = 'CONFIRMED';
  controls.bankAmountDelta = 1;
  await checkout.tick();
  assert.equal(checkout.view(input.orderId).operation.status, 'review');
  assert.equal(paid(), 0);
  controls.now += 61_000;
  controls.bankAmountDelta = 0;
  controls.rejectLedger = true;
  await checkout.tick();
  assert.equal(checkout.view(input.orderId).operation.status, 'review');
  assert.equal(paid(), 0);
  controls.now += 61_000;
  controls.rejectLedger = false;
  await checkout.tick();
  await checkout.tick();
  assert.equal(checkout.view(input.orderId).operation.status, 'paid');
  assert.equal(paid(), 1);
});

test('check eligibility before Init and never share a QR from a different host', async (t) => {
  const { checkout, input, controls, methods } = fixture(t);
  await connect(checkout);
  controls.sellerInn = '1111111111';
  await assert.rejects(checkout.start(input), { code: 'SBP_SELLER_MISMATCH' });
  controls.sellerInn = terminal.sellerInn;
  controls.total = 125;
  await assert.rejects(checkout.start(input), { code: 'SBP_BALANCE_TOO_SMALL' });
  assert.deepEqual(methods, ['GetQrBankList']);
  controls.total = 720;
  controls.sendWrongQr = true;
  const { operation } = await checkout.start(input);
  assert.equal(operation.url, null);
  assert.equal(operation.status, 'creating');
});

test('preserve the encrypted T-Bank settings and pending checkout from the old schema', async (t) => {
  const { db, checkout, input, controls, build, paid } = fixture(t);
  await connect(checkout);
  const { operation } = await checkout.start(input);
  db.exec(`
    ALTER TABLE branch_sbp_checkout_settings DROP COLUMN provider;
    ALTER TABLE branch_sbp_checkout_settings DROP COLUMN merchant_id;
    ALTER TABLE branch_sbp_checkout_operations DROP COLUMN provider;
  `);
  const migrated = build();
  assert.equal(migrated.settings().terminalKey, terminal.terminalKey);
  assert.equal(migrated.settings().ready, true);
  assert.equal(migrated.settings().provider, 'tbank');
  assert.deepEqual(migrated.view(input.orderId), { operation });
  controls.now += 8_000;
  controls.bankStatus = 'CONFIRMED';
  await migrated.tick();
  assert.equal(paid(), 1);
});

test('switch a resolved branch from T-Bank to ЮKassa and apply the new provider limits', async (t) => {
  const { db, checkout, input, controls } = fixture(t);
  await connect(checkout);
  await checkout.start(input);
  const shop = { provider: 'yookassa', shopId: '12345', secretKey: 'merchant-secret', sellerInn: terminal.sellerInn };
  assert.throws(() => checkout.saveSettings(shop), { code: 'SBP_OPERATION_PENDING' });
  controls.now += 8_000;
  controls.bankStatus = 'DEADLINE_EXPIRED';
  await checkout.tick();
  const configured = checkout.saveSettings(shop);
  assert.equal(configured.provider, 'yookassa');
  assert.equal(configured.shopId, shop.shopId);
  assert.equal(configured.terminalKey, undefined);
  assert.equal(configured.secretKey, undefined);
  assert.equal(configured.minimumKopecks, 100);
  assert.equal(configured.maximumKopecks, 70_000_000);
  assert.equal(db.prepare('SELECT terminal_key FROM branch_sbp_checkout_settings').get().terminal_key, null);
  assert.equal(checkout.view(input.orderId).operation.provider, 'tbank');
  const alternateLink = 'https://yoomoney.ru/checkout/payments/sbp?order=fixture';
  const providerId = 'c56a4180-65aa-42ec-a945-5fd21dec0538';
  let payment;
  controls.otherProvider = (url, options) => {
    assert.equal(options.headers.Authorization, `Basic ${Buffer.from(`${shop.shopId}:${shop.secretKey}`).toString('base64')}`);
    if (url.endsWith('?limit=1')) return Response.json({ type: 'list', items: [] });
    if (options.method === 'POST') {
      const { amount, metadata } = JSON.parse(options.body);
      assert.deepEqual(amount, { value: '5.00', currency: 'RUB' });
      assert.equal(metadata.solve_operation_id, options.headers['Idempotence-Key']);
      payment = { id: providerId, amount, metadata, test: false, paid: false, status: 'pending',
        recipient: { account_id: shop.shopId }, confirmation: { type: 'redirect', confirmation_url: alternateLink } };
    }
    return Response.json(payment);
  };
  await checkout.checkConnection();
  controls.total = 125;
  const { operation } = await checkout.start(input);
  assert.equal(operation.provider, 'yookassa');
  assert.equal(operation.url, alternateLink);
  assert.equal(Date.parse(operation.expiresAt) - controls.now, 60 * 60_000);
});
