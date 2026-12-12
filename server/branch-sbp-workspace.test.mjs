import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { BRANCH_PLUGINS } from '../shared/branch-plugins.mjs';
import { createWorkspace } from './crm-workspace.mjs';
import { recordPayment, RequestError } from './orders.mjs';

const sellerInn = '7701234567';
const link = 'https://qr.nspk.ru/AD1000670LSS7DN18SJQDNP4B05KLJL2';
const settingsRoute = '/branch-plugins/sbp/checkout';

for (const enterprise of ['service', 'wash']) {
  test(`dynamic SBP collects and records only the order balance in ${enterprise}`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-07T10:00:00Z') });
    let enabled = false;
    let orderSeller = sellerInn;
    let bankPayment;
    let initializationCount = 0;
    let confirmationChecks = 0;
    let managerCanConfigure = true;
    let revokeManagerOnCheck = false;
    const workspace = createWorkspace(':memory:', {
      branchEnterprise: enterprise,
      branchSellerInn: () => orderSeller,
      async sbpFetch(url, options) {
        const method = new URL(url).pathname.split('/').at(-1);
        const fields = JSON.parse(options.body);
        assert.equal(fields.TerminalKey, 'WorkspaceBankTerminal');
        assert.match(fields.Token, /^[a-f\d]{64}$/);
        const response = (data) => Response.json({ Success: true, ErrorCode: '0', ...data });
        if (method === 'GetQrBankList') {
          if (revokeManagerOnCheck) managerCanConfigure = false;
          return response({ BankList: [{ BankId: '100000000001', BankName: 'Банк' }] });
        }
        if (method === 'Init') {
          initializationCount++;
          assert.equal(fields.Amount, 60_000);
          bankPayment = { TerminalKey: fields.TerminalKey, OrderId: fields.OrderId, PaymentId: '123456', Amount: fields.Amount };
          return response(bankPayment);
        }
        assert.equal(fields.PaymentId, bankPayment.PaymentId);
        if (method === 'GetQr') {
          assert.equal(fields.PaymentMethod, 'SBP');
          return response({ ...bankPayment, Data: link });
        }
        if (method === 'GetState') {
          confirmationChecks++;
          return response({ ...bankPayment, Status: 'CONFIRMED' });
        }
        assert.fail(`Unexpected bank call ${method}`);
      },
    });
    const pluginList = () => ({ plugins: BRANCH_PLUGINS.map((plugin) => ({ ...plugin, available: plugin.key === 'sbp',
      enabled: plugin.key === 'sbp' && enabled, status: enabled ? 'needs_setup' : 'disabled' })) });
    const server = createServer((request, response) => {
      const owner = request.headers['x-fixture-role'] === 'owner';
      const mayPay = owner || request.headers['x-fixture-role'] === 'manager';
      const mayConfigure = () => owner || (mayPay && managerCanConfigure);
      const session = () => ({ account: { id: 'operator-test', name: 'Администратор' }, canEditClosedOrders: true });
      const scope = {
        get canConfigure() { return mayConfigure(); },
        list: pluginList,
        requireAvailable: () => ({ enabled }),
        authorizeConfiguration() {
          if (!mayConfigure()) throw new RequestError(403, 'Подключение доступно владельцу или управляющему.');
          return session();
        },
      };
      return workspace.handle(request, response, new URL(request.url, 'http://localhost'), {
        tenant: true, canViewFinancials: mayPay, requireServiceSession: session, branchPlugins: scope,
        terminalDeviceUrl: '/api/terminal-checkout/workspace/fixture/device',
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
      await new Promise((resolve) => server.close(resolve));
      workspace.close();
    });
    const base = `http://127.0.0.1:${server.address().port}/api`;
    async function call(path, { method = 'GET', body, status = 200, role = 'owner' } = {}) {
      const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Fixture-Role': role },
        body: body && JSON.stringify(body) });
      const payload = await response.json();
      assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(payload)}`);
      return payload;
    }
    const now = new Date().toISOString();
    let payrollEmployee;
    if (enterprise === 'wash') {
      const scheme = await call('/staff-groups', { method: 'POST', status: 201, body: { enterprise,
        kind: 'motivation', name: 'Фиксированная оплата', rules: [{ type: 'fixed', basis: 'work', trigger: 'delivered', amount: 12.34 }],
      } });
      payrollEmployee = await call('/catalog/employees', { method: 'POST', status: 201,
        body: { enterprise, name: 'Сотрудник для проверки СБП', motivationId: scheme.id } });
    }
    const initial = { id: 'sbp-fixture-order', number: 1, enterprise, total: 1000, paid: 0, status: 'ready', updatedAt: now,
      payments: [], refunds: [], items: [{ id: 'item-1', name: 'Услуга', price: 1000, quantity: 1, approval: 'approved',
        ...(payrollEmployee && { employeeId: payrollEmployee.id }) }] };
    const order = recordPayment(initial, { method: 'cash', amount: 400, requestId: 'prior-payment',
      ...(enterprise === 'wash' && { splitPart: 'first', expectedBalanceKopecks: 100_000 }) }, now);
    workspace.db.prepare('INSERT INTO orders (enterprise, id, number, document) VALUES (?, ?, ?, ?)')
      .run(enterprise, order.id, order.number, JSON.stringify(order));
    const staticOrder = { ...order, id: 'sbp-static-order', number: 2 };
    workspace.db.prepare('INSERT INTO orders (enterprise, id, number, document) VALUES (?, ?, ?, ?)')
      .run(enterprise, staticOrder.id, staticOrder.number, JSON.stringify(staticOrder));
    const loadOrder = () => JSON.parse(workspace.db.prepare('SELECT document FROM orders WHERE enterprise = ? AND id = ?')
      .get(enterprise, order.id).document);
    const orderRoute = `/orders/${order.id}`;
    const checkout = orderRoute + '/sbp-checkout';
    const form = { method: 'POST', body: { expectedUpdatedAt: order.updatedAt } };
    const manual = { method: 'POST', body: { enterprise, method: 'sbp', amount: 600, requestId: 'manual-sbp',
      ...(enterprise === 'wash' && { splitPart: 'remainder', splitFrom: order.payments[0].id, expectedBalanceKopecks: 60_000 }),
    } };

    const config = { method: 'PATCH', body: { terminalKey: 'WorkspaceBankTerminal', sellerInn, password: 'provider-password' } };
    await call(settingsRoute, { ...config, status: 403 });
    assert.equal((await call(checkout, { ...form, status: 403 })).code, 'BRANCH_PLUGIN_DISABLED');
    enabled = true;
    assert.equal((await call(orderRoute + '/payments', { ...manual, status: 409 })).code, 'SBP_NOT_READY');
    await call(settingsRoute, { ...config, role: 'administrator', status: 403 });
    const configured = await call(settingsRoute, { ...config, role: 'manager' });
    assert.equal(configured.plugins.sbp.dynamicCheckout.terminalKey, config.body.terminalKey);
    assert.equal(configured.plugins.sbp.dynamicCheckout.sellerInn, sellerInn);
    assert.equal(configured.plugins.sbp.dynamicCheckout.ready, false);
    assert.ok(!JSON.stringify(configured).includes(config.body.password));
    const operational = await call('/state', { role: 'administrator' });
    assert.ok(!JSON.stringify(operational.branchPlugins).includes(config.body.terminalKey));
    assert.ok(!JSON.stringify(operational.branchPlugins).includes(config.body.password));
    assert.equal((await call(checkout, { ...form, status: 409 })).code, 'SBP_BANK_NOT_READY');
    assert.equal((await call(orderRoute + '/payments', { ...manual, status: 409 })).code, 'SBP_NOT_READY');
    const { default: sharp } = await import('sharp');
    const qrImage = { mime: 'image/png', content: (await sharp({ create: { width: 16, height: 16, channels: 3,
      background: 'black' } }).png().toBuffer()).toString('base64') };
    if (enterprise === 'wash') {
      await call('/catalog/wash-checkout-settings', { method: 'PATCH', body: {
        enterprise, expectedVersion: 0, payment: { qrImage }, washAutoPayrollPayout: true,
      } });
    } else {
      await call('/branch-plugins/sbp', { method: 'PATCH', body: { config: { expectedVersion: 0, qrImage } } });
    }
    const manuallyPaid = await call(`/orders/${staticOrder.id}/payments`, { ...manual, status: 201 });
    assert.equal(manuallyPaid.paid, 1000);
    assert.equal(manuallyPaid.payments.at(-1).method, 'sbp');
    if (payrollEmployee) assert.equal((await call('/state')).employeePayouts.length, 1);
    const verify = { method: 'POST', body: {}, role: 'manager' };
    revokeManagerOnCheck = true;
    await call(`${settingsRoute}/check`, { ...verify, status: 403 });
    assert.equal((await call('/branch-plugins')).plugins.sbp.dynamicCheckout.ready, false);
    revokeManagerOnCheck = false;
    managerCanConfigure = true;
    const verified = await call(`${settingsRoute}/check`, verify);
    assert.equal(verified.plugins.sbp.dynamicCheckout.ready, true);
    orderSeller = '7701234568';
    assert.equal((await call(checkout, { ...form, status: 409 })).code, 'SBP_SELLER_MISMATCH');
    orderSeller = sellerInn;
    assert.equal((await call(orderRoute + '/payments', { ...manual, status: 409 })).code, 'SBP_CHECKOUT_REQUIRED');

    await call(checkout, { ...form, role: 'staff', status: 403 });
    const { operation } = await call(checkout, { ...form, role: 'manager', status: 202 });
    assert.equal(operation.url, link);
    assert.equal(operation.status, 'pending');
    assert.equal(operation.amountKopecks, 60_000);
    assert.deepEqual((await call(checkout, { ...form, status: 202 })).operation, operation);
    const pair = { method: 'PATCH', body: { action: 'pair' } };
    await call('/terminal-checkout/settings', { role: 'administrator', status: 403 });
    await call('/terminal-checkout/settings', { ...pair, role: 'administrator', status: 403 });
    const { token } = await call('/terminal-checkout/settings', { ...pair, role: 'manager' });
    workspace.terminalDevice(token, randomUUID(), { action: 'sync', ready: true, sellerInn });
    assert.equal((await call(orderRoute + '/terminal-checkout', { method: 'POST', status: 409,
      body: { requestId: 'parallel-card', expectedUpdatedAt: order.updatedAt, amountKopecks: operation.amountKopecks } })).code,
    'SBP_OPERATION_PENDING');
    assert.equal((await call(orderRoute + '/payments', { method: 'POST', status: 409, body: {
      enterprise, method: 'cash', amount: 600, requestId: 'parallel-cash',
      ...(enterprise === 'wash' && { splitPart: 'remainder', splitFrom: order.payments[0].id, expectedBalanceKopecks: 60_000 }),
    } })).code, 'SBP_OPERATION_PENDING');
    assert.equal((await call(orderRoute, { method: 'PATCH', status: 409,
      body: { enterprise, status: 'cancelled', expectedUpdatedAt: order.updatedAt } })).code, 'SBP_OPERATION_PENDING');
    assert.equal((await call(settingsRoute, { method: 'PATCH', status: 409,
      body: { disconnect: true } })).code, 'SBP_OPERATION_PENDING');
    assert.equal(loadOrder().paid, 400);

    enabled = false;
    const disabledSettings = [await call('/branch-plugins')];
    if (enterprise === 'service') disabledSettings.push(await call('/branch-plugins/sbp'));
    else await call('/branch-plugins/sbp', { status: 404 });
    for (const { plugins } of disabledSettings) {
      const { dynamicCheckout, status } = plugins.sbp;
      assert.equal(status, 'disabled');
      assert.equal(dynamicCheckout.configured, true);
      assert.equal(dynamicCheckout.provider, 'tbank');
      for (const field of ['terminalKey', 'shopId', 'username', 'sellerInn', 'password', 'secretKey']) {
        assert.equal(Object.hasOwn(dynamicCheckout, field), false);
      }
    }
    assert.equal((await call(checkout)).operation.url, link);
    t.mock.timers.tick(8_000);
    await workspace.reconcileSbp();
    await workspace.reconcileSbp();
    const { operation: paid } = await call(checkout);
    assert.equal(paid.status, 'paid');
    assert.equal(paid.url, null);
    const finalOrder = loadOrder();
    assert.equal(finalOrder.paid, 1000);
    assert.equal(finalOrder.status, enterprise === 'wash' ? 'delivered' : 'ready');
    assert.deepEqual(finalOrder.payments.map(({ method, amount }) => [method, amount]), [['cash', 400], ['sbp', 600]]);
    assert.equal(finalOrder.payments.at(-1).id, paid.paymentId);
    const managedPayment = enterprise === 'wash'
      ? { path: `${orderRoute}/payments/${paid.paymentId}`, method: 'PATCH', body: { method: 'transfer', expectedUpdatedAt: finalOrder.updatedAt } }
      : { path: `${orderRoute}/refunds`, method: 'POST', body: { paymentId: paid.paymentId, amount: 600, reason: 'Проверка', requestId: 'manual-refund' } };
    assert.equal((await call(managedPayment.path, { method: managedPayment.method, status: 409,
      body: { enterprise, ...managedPayment.body } })).code, 'SBP_PAYMENT_MANAGED');
    if (enterprise === 'wash') {
      assert.equal((await call(`${orderRoute}/payments/${finalOrder.payments[0].id}`, { method: 'PATCH', status: 403,
        body: { enterprise, method: 'sbp', expectedUpdatedAt: finalOrder.updatedAt } })).code, 'BRANCH_PLUGIN_DISABLED');
      const { employeePayouts } = await call('/state');
      assert.deepEqual(employeePayouts.map(({ employeeId, amount, paidOn, kind }) => [employeeId, amount, paidOn, kind]),
        [[payrollEmployee.id, 12.34, '2026-12-07', 'piecework'], [payrollEmployee.id, 12.34, '2026-12-07', 'piecework']]);
    }
    assert.equal(initializationCount, 1);
    assert.equal(confirmationChecks, 1);
  });
}
