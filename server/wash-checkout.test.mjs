import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { saveOrderFields } from './orders.mjs';
import { createWashCheckoutSettings } from './wash-checkout.mjs';
import { washVehiclePhotoMaxBase64, washVehiclePhotoMaxSide } from '../shared/wash-vehicle-photo.mjs';

const email = 'admin@wash-checkout.example';
const password = 'Local wash checkout fixture password';
const prefix = 'wash-checkout-test-';
const statePath = '/state?enterprise=wash';
const settingsPath = '/catalog/wash-checkout-settings';
const qrPath = '/catalog/wash-checkout-qr?enterprise=wash';
const emptySettings = {
  version: 0, discounts: [], washAutoPayrollPayout: false, payment: { transferNumber: '', transferBank: '', qrImageUrl: '' },
};

async function startServer(t, directory) {
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: {
      ...process.env,
      PORT: '0',
      CRM_MODE: 'local',
      CRM_PUBLIC_ORIGIN: '',
      CRM_DATA_DIR: directory,
      CRM_PLATFORM_DB_PATH: join(directory, 'platform.sqlite'),
      CRM_DB_PATH: join(directory, 'legacy.sqlite'),
      CRM_BACKUP_DIR: '',
      CRM_PLATFORM_ADMIN_EMAIL: email,
      CRM_PLATFORM_ADMIN_PASSWORD: password,
      CRM_PLATFORM_ADMIN_TOTP_SECRET: '',
      CRM_PLATFORM_TOTP_KEY: '',
      CRM_PLATFORM_REQUIRE_TOTP: '0',
      CRM_PUSH_VAPID_PUBLIC_KEY: '',
      CRM_PUSH_VAPID_PRIVATE_KEY: '',
      CRM_SMTP_HOST: '',
      CRM_PDF_FONT_PATH: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const closed = once(child, 'close').catch(() => {});
  async function stop() {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
  }
  t.after(stop);
  let diagnostics = '';
  child.stderr.setEncoding('utf8').on('data', (value) => { diagnostics += value; });
  const origin = await new Promise((ready, reject) => {
    let stdout = '';
    const timer = setTimeout(() => reject(new Error(`Server startup timed out. ${diagnostics}`)), 10_000);
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('close', (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited (${code}). ${diagnostics}`));
    });
    child.stdout.setEncoding('utf8').on('data', (value) => {
      stdout += value;
      const address = /http:\/\/127\.0\.0\.1:\d+/.exec(stdout)?.[0];
      if (address) { clearTimeout(timer); ready(address); }
    });
  });
  function as(cookie = '') {
    return async (path, status = 200, method = 'GET', body) => {
      const response = await fetch(origin + path, {
        method,
        headers: {
          ...(cookie ? { Cookie: cookie } : {}),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json', Origin: origin }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
      const type = response.headers.get('content-type');
      const data = method === 'HEAD' ? null : type?.includes('application/json')
        ? await response.json() : Buffer.from(await response.arrayBuffer());
      assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(data)}. ${diagnostics}`);
      return { data, headers: response.headers, cookie: response.headers.get('set-cookie')?.split(';')[0] };
    };
  }
  return { as, stop };
}

test('checkout preserves legacy transfer details and supports older server writes', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const oldInsert = "INSERT OR IGNORE INTO wash_checkout_settings VALUES (1, 0, '[]', '', NULL)";
    db.exec(`
      CREATE TABLE wash_checkout_settings (
        singleton INTEGER PRIMARY KEY,
        version INTEGER NOT NULL,
        discounts TEXT NOT NULL,
        transfer_number TEXT NOT NULL,
        qr_image BLOB
      );
      ${oldInsert};
      UPDATE wash_checkout_settings SET version = 4, transfer_number = '+79990000001';
    `);
    const checkout = createWashCheckoutSettings(db);
    assert.deepEqual(checkout.view(), { version: 4, discounts: [], washAutoPayrollPayout: false,
      payment: { transferNumber: '+79990000001', transferBank: '', hasQr: false } });

    checkout.apply({ expectedVersion: 4, payment: { transferBank: 'Альфа-Банк' } }, null);
    db.exec(`${oldInsert}; UPDATE wash_checkout_settings SET version = 6, transfer_number = '+79990000002';`);
    assert.deepEqual(checkout.view(), { version: 6, discounts: [], washAutoPayrollPayout: false,
      payment: { transferNumber: '+79990000002', transferBank: 'Альфа-Банк', hasQr: false } });
  } finally {
    db.close();
  }
});

test('checkout records when automatic payroll starts and keeps it through other settings writes', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const checkout = createWashCheckoutSettings(db);
    const started = '2026-12-11T09:00:00.000Z';
    const later = '2026-12-11T10:00:00.000Z';
    assert.equal(checkout.autoPayrollPayoutSince(), null);
    assert.throws(() => checkout.apply({ expectedVersion: 0, washAutoPayrollPayout: 'true' }, null), { status: 400 });
    assert.equal(checkout.apply({ expectedVersion: 0, washAutoPayrollPayout: true }, null, started).washAutoPayrollPayout, true);
    assert.equal(checkout.apply({ expectedVersion: 1, washAutoPayrollPayout: true }, null, later).version, 2);
    assert.equal(checkout.apply({ expectedVersion: 2, discounts: [] }, null, later).version, 3);
    assert.equal(createWashCheckoutSettings(db).autoPayrollPayoutSince(), started);
    assert.throws(() => checkout.apply({ expectedVersion: 1, washAutoPayrollPayout: false }, null), { status: 409 });
    assert.equal(checkout.apply({ expectedVersion: 3, washAutoPayrollPayout: false }, null, later).washAutoPayrollPayout, false);
    assert.equal(checkout.autoPayrollPayoutSince(), null);
    checkout.apply({ expectedVersion: 4, washAutoPayrollPayout: true }, null, later);
    assert.equal(checkout.autoPayrollPayoutSince(), later);
  } finally {
    db.close();
  }
});

test('wash checkout preserves scoped settings, price and discount snapshots, and paid order transitions', { timeout: 45_000 }, async (t) => {
  const temp = resolve(tmpdir());
  const directory = await mkdtemp(join(temp, prefix));
  const initialServer = await startServer(t, directory);
  let server = initialServer;
  t.after(async () => {
    await server.stop();
    assert.equal(dirname(directory), temp);
    assert.ok(basename(directory).startsWith(prefix));
    await rm(directory, { recursive: true, force: true });
  });
  const publicApi = server.as();
  const adminCookie = (await publicApi('/api/platform/login', 200, 'POST', { email, password })).cookie;
  const admin = (...args) => server.as(adminCookie)(...args);
  const company = (await admin('/api/platform/companies', 201, 'POST', {
    name: 'Wash Checkout QA', slug: 'wash-checkout-qa', firstBranchEnterprise: 'wash',
  })).data;
  const companyPath = '/api/platform/companies/' + company.id;
  const [branch] = (await admin(companyPath + '/branches')).data;
  const { boxes: [checkoutBay, motivationBay, assignmentBay] } = (await admin(
    companyPath + '/branches/' + branch.id + '/boxes', 200, 'PUT',
    { boxes: [{ name: 'Бокс оплаты' }, { name: 'Бокс начислений' }, { name: 'Бокс назначения' }] },
  )).data;
  const neighbor = (await admin(companyPath + '/branches', 200, 'POST', { name: 'Другая мойка', enterprise: 'wash' })).data;
  const service = (await admin(companyPath + '/branches', 200, 'POST', { name: 'Автосервис', enterprise: 'service' })).data;
  const { plan } = (await admin('/api/platform/plans', 200, 'POST', {
    code: 'wash-checkout', name: 'Тест тарифа', amountKopecks: 10_000,
  })).data;
  await admin('/api/platform/subscriptions', 200, 'POST', { tenantId: company.id, planId: plan.id, trialDays: 14 });

  async function invite(role, branchIds, nickname = role) {
    const invitation = (await admin(companyPath + '/invitations', 201, 'POST', {
      email: `${nickname}@wash-checkout.example`, role: role === 'staff' ? 'manager' : role, branchIds,
    })).data;
    const accepted = await publicApi('/api/tenant/invitations/accept', 200, 'POST', {
      token: invitation.link.split('#')[1], email: invitation.email, password,
    });
    if (role === 'staff') {
      const fixture = new DatabaseSync(join(directory, 'platform.sqlite'));
      try {
        assert.equal(fixture.prepare("UPDATE platform_memberships SET role = 'staff' WHERE tenant_id = ? AND user_id = ?")
          .run(company.id, accepted.data.user.id).changes, 1);
      } finally {
        fixture.close();
      }
    }
    return accepted.cookie;
  }
  const ownerCookie = await invite('owner');
  const managerCookie = await invite('manager', [branch.id]);
  const staffCookie = await invite('staff', [branch.id]);
  const payerCookie = await invite('manager', [branch.id, neighbor.id, service.id], 'split-payer');
  const splitManagerCookie = await invite('manager', [branch.id], 'split-manager');
  const administratorCookie = await invite('administrator', [branch.id], 'retail-administrator');
  const manager = server.as(managerCookie);
  const staff = server.as(staffCookie);
  const scope = (item) => `/api/t/${company.slug}/b/${item.id}`;
  const base = scope(branch);
  let owner = server.as(ownerCookie);
  const write = (api, path, body, status = 200, method = 'PATCH') => api(base + path, status, method, { enterprise: 'wash', ...body });
  const state = async () => (await owner(base + statePath)).data;
  const switchSbp = (enabled) => admin(`${companyPath}/branches/${branch.id}/plugins/sbp`, 200, 'PATCH', { enabled });
  await write(owner, '/catalog/wash-setup', { action: 'class-add', version: 0, name: 'Легковой' });
  const saveSettings = async (discounts) => (await write(owner, settingsPath, {
    expectedVersion: (await state()).washCheckoutSettings.version, discounts,
  })).data.washCheckoutSettings;

  await t.test('retail checkout reserves and issues stock once without a vehicle or customer', async () => {
    const operator = server.as(administratorCookie);
    const create = (path, fields, status = 201) => write(operator, path, fields, status, 'POST').then(({ data }) => data);
    const name = 'Полироль для розничной продажи';
    const { defaultWarehouseId, products } = await create('/inventory/products', {
      name, kind: 'part', unit: 'шт.', price: 37.25, costPrice: 15,
    });
    const product = products.find((entry) => entry.name === name);
    const stock = { stockProductId: product.id, stockWarehouseId: defaultWarehouseId, quantity: 2 };
    await create('/inventory/movements', {
      type: 'receipt', warehouseId: defaultWarehouseId, productId: product.id, quantity: 3, operationId: 'wash-retail-stock',
    });
    const available = async () => {
      const { quantity, reservedQuantity, availableQuantity } = (await state()).inventory.balances
        .find(({ productId, warehouseId }) => productId === product.id && warehouseId === defaultWarehouseId);
      return [quantity, reservedQuantity, availableQuantity];
    };
    const clients = (await state()).clients;
    const fields = { washRetailSale: true, requestId: randomUUID(), items: [stock] };
    await create('/orders', { items: [stock] }, 400);
    await create('/orders', { ...fields, items: [{ ...stock, price: 0 }] }, 400);
    await create('/orders', { ...fields, items: [stock, stock] }, 400);
    await create('/orders', { ...fields, bayId: checkoutBay.id }, 400);
    assert.deepEqual(await available(), [3, 0, 3]);

    const [sale, retry] = await Promise.all([create('/orders', fields), create('/orders', fields)]);
    assert.deepEqual(retry, sale);
    assert.equal(sale.washRetailSale, true);
    assert.deepEqual([sale.plate, sale.vehicle, sale.clientName, sale.phone, sale.bayId, sale.employeeId], ['', '', '', '', null, null]);
    assert.equal(sale.status, 'ready');
    assert.equal(sale.startedAt, null);
    assert.equal(sale.completedAt, null);
    assert.equal(sale.total, 74.5);
    assert.deepEqual([sale.items[0].stockReservedQuantity, sale.items[0].stockIssuedQuantity], [2, 0]);
    assert.deepEqual(await available(), [3, 2, 1]);
    assert.deepEqual((await state()).clients, clients);
    await create('/orders', { ...fields, items: [{ ...stock, quantity: 1 }] }, 409);
    await create('/orders', { ...fields, requestId: randomUUID() }, 409);
    await write(operator, '/orders/' + sale.id, { status: 'in_progress' }, 400);
    await write(operator, '/orders/' + sale.id, { status: 'delivered' }, 409);

    const cancelFields = { ...fields, requestId: randomUUID(), items: [{ ...stock, quantity: 1 }] };
    const pending = await create('/orders', cancelFields);
    assert.deepEqual(await available(), [3, 3, 0]);
    const cancelled = (await write(operator, '/orders/' + pending.id, { status: 'cancelled' })).data;
    assert.equal(cancelled.status, 'cancelled');
    assert.deepEqual(await create('/orders', cancelFields), cancelled);
    assert.deepEqual(await available(), [3, 2, 1]);

    const paymentPath = '/orders/' + sale.id + '/payments';
    await create(paymentPath, { amount: 10, method: 'cash', requestId: 'wash-retail-partial' });
    assert.deepEqual(await available(), [3, 2, 1]);
    const payment = { amount: 64.5, method: 'cash', requestId: 'wash-retail-balance' };
    const paid = await create(paymentPath, payment);
    assert.equal(paid.status, 'delivered');
    assert.equal(paid.paid, sale.total);
    assert.deepEqual([paid.items[0].stockReservedQuantity, paid.items[0].stockIssuedQuantity], [0, 2]);
    assert.deepEqual(await create(paymentPath, payment), paid);
    assert.deepEqual(await create('/orders', fields), paid);
    assert.deepEqual(await available(), [1, 0, 1]);
    const final = await state();
    assert.deepEqual(final.clients, clients);
    assert.equal(final.inventory.movements.filter(({ orderId, type }) => orderId === sale.id && type === 'order_issue').length, 1);
    assert.ok(!final.inventory.movements.some(({ orderId, type }) => orderId === cancelled.id && type === 'order_issue'));
    await write(operator, '/orders/' + sale.id + '/services', { expectedUpdatedAt: paid.updatedAt, items: [] }, 409);
  });

  await t.test('settings persist per branch with optimistic updates and authenticated raster QR access', async () => {
    const sbpSettings = `${base}/branch-plugins`;
    await switchSbp(true);
    const sbp = async () => {
      const { status, staticQr } = (await owner(sbpSettings)).data.plugins.sbp;
      return { status, staticQr };
    };
    assert.deepEqual(await sbp(), { status: 'needs_setup', staticQr: false });
    assert.deepEqual((await state()).washCheckoutSettings, emptySettings);
    assert.deepEqual((await owner(scope(neighbor) + statePath)).data.washCheckoutSettings, emptySettings);
    const invalid = { expectedVersion: 0, discounts: [{ name: 'Проверка', percent: 101 }] };
    await write(publicApi, settingsPath, invalid, 401);
    await write(staff, settingsPath, invalid, 404);
    await manager(scope(neighbor) + statePath, 404);
    await owner(scope(service) + '/state?enterprise=service');
    await owner(scope(service) + settingsPath, 404, 'PATCH', { enterprise: 'wash', ...invalid });
    await write(manager, settingsPath, invalid, 400);
    await write(owner, settingsPath, { expectedVersion: 0, payment: { transferNumber: 'в URL' } }, 400);
    await write(owner, settingsPath, { expectedVersion: 0, payment: { transferBank: 42 } }, 400);
    await write(owner, settingsPath, { expectedVersion: 0, payment: { transferBank: 'Б'.repeat(121) } }, 400);
    await write(owner, settingsPath, { expectedVersion: 0, payment: { qrImage: { mime: 'image/svg+xml', content: 'PHN2Zz4=' } } }, 400);
    await write(owner, settingsPath, { expectedVersion: 0, payment: { qrImage: { mime: 'image/png', content: 'PHN2Zz4=' } } }, 400);
    assert.deepEqual((await state()).washCheckoutSettings, emptySettings);

    const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#ffffff' } }).png().toBuffer();
    const transferNumber = '+7 (999) 001-00-42';
    const transferBank = 'Банк для переводов';
    const input = {
      expectedVersion: 0,
      discounts: [{ name: 'Постоянный клиент', percent: 12.5 }],
      payment: { transferNumber, transferBank: `  ${transferBank}  `, qrImage: { mime: 'image/png', content: png.toString('base64') } },
    };
    const { washCheckoutSettings: saved } = (await write(manager, settingsPath, input)).data;
    assert.equal(saved.version, 1);
    assert.equal(saved.discounts[0].name, 'Постоянный клиент');
    assert.equal(saved.discounts[0].percent, 12.5);
    assert.ok(saved.discounts[0].id);
    assert.equal(saved.payment.transferNumber, transferNumber);
    assert.equal(saved.payment.transferBank, transferBank);
    assert.equal(saved.payment.qrImageUrl, base + qrPath + '&v=1');
    assert.deepEqual(await sbp(), { status: 'ready', staticQr: true });
    assert.equal((await write(owner, settingsPath, input, 409)).data.code, 'WASH_CHECKOUT_VERSION_CHANGED');
    assert.deepEqual((await state()).washCheckoutSettings, saved);
    assert.deepEqual((await owner(scope(neighbor) + statePath)).data.washCheckoutSettings, emptySettings);
    await publicApi(saved.payment.qrImageUrl, 401);
    await staff(saved.payment.qrImageUrl, 404);
    await owner(scope(neighbor) + qrPath, 403);
    const qr = await owner(saved.payment.qrImageUrl);
    assert.equal(qr.headers.get('content-type'), 'image/png');
    assert.equal(qr.headers.get('x-content-type-options'), 'nosniff');
    assert.match(qr.headers.get('cache-control'), /no-store/);
    assert.equal((await sharp(qr.data).metadata()).width, 40);
    assert.equal((await owner(saved.payment.qrImageUrl, 200, 'HEAD')).headers.get('content-length'), String(qr.data.length));
    await switchSbp(false);
    assert.deepEqual((await state()).washCheckoutSettings, {
      ...saved, payment: { ...saved.payment, qrImageUrl: '' },
    });
    assert.equal((await owner(saved.payment.qrImageUrl, 403)).data.code, 'BRANCH_PLUGIN_DISABLED');
    await owner(saved.payment.qrImageUrl, 403, 'HEAD');
    assert.equal((await write(manager, settingsPath, { expectedVersion: 1, payment: { removeQr: true } }, 403)).data.code,
      'BRANCH_PLUGIN_DISABLED');
    assert.equal((await write(manager, settingsPath, { ...input, expectedVersion: 1 }, 403)).data.code,
      'BRANCH_PLUGIN_DISABLED');
    await switchSbp(true);

    await initialServer.stop();
    server = await startServer(t, directory);
    owner = server.as(ownerCookie);
    assert.deepEqual((await state()).washCheckoutSettings, saved);
    assert.deepEqual((await owner(saved.payment.qrImageUrl)).data, qr.data);
    const removed = (await write(owner, settingsPath, { expectedVersion: 1, payment: { removeQr: true } })).data.washCheckoutSettings;
    assert.equal(removed.version, 2);
    assert.deepEqual(removed.discounts, saved.discounts);
    assert.deepEqual(removed.payment, { transferNumber, transferBank, qrImageUrl: '' });
    assert.deepEqual(await sbp(), { status: 'needs_setup', staticQr: false });
    await owner(saved.payment.qrImageUrl, 404);
    await switchSbp(false);
    const cleared = (await write(owner, settingsPath, {
      expectedVersion: removed.version, payment: { transferBank: '' },
    })).data.washCheckoutSettings;
    assert.deepEqual(cleared.payment, { transferNumber, transferBank: '', qrImageUrl: '' });
    assert.deepEqual((await state()).washCheckoutSettings, cleared);
    const payroll = { expectedVersion: cleared.version, washAutoPayrollPayout: true };
    await write(server.as(), settingsPath, payroll, 401);
    await write(server.as(staffCookie), settingsPath, payroll, 404);
    const checkoutStatus = await sbp();
    const payrollManager = server.as(managerCookie);
    const automatic = (await write(payrollManager, settingsPath, payroll)).data.washCheckoutSettings;
    assert.equal(automatic.washAutoPayrollPayout, true);
    assert.deepEqual(await sbp(), checkoutStatus);
    assert.deepEqual(automatic.payment, cleared.payment);
    assert.equal((await owner(scope(neighbor) + statePath)).data.washCheckoutSettings.washAutoPayrollPayout, false);
    await write(payrollManager, settingsPath, { expectedVersion: automatic.version, washAutoPayrollPayout: false });
  });

  await t.test('per-service and order discounts use catalog snapshots and reconcile assignees', async () => {
    const { discounts: [serviceDiscount, orderDiscount] } = await saveSettings([
      { name: 'Скидка на услугу', percent: 12.5 }, { name: 'Скидка на заказ', percent: 17.75 },
    ]);
    const { vehicleCategories: [category] } = await state();
    const vehicleCategoryId = category.id;
    const create = (path, body) => write(owner, path, body, 201, 'POST').then(({ data }) => data);
    const wash = await create('/catalog/services', { vehicleCategoryId, name: 'Мойка', price: 499.99, duration: 35, repeatable: true });
    const mats = await create('/catalog/services', { vehicleCategoryId, name: 'Коврики', price: 200.08, duration: 15 });
    const first = await create('/catalog/employees', { name: 'Первый исполнитель' });
    const second = await create('/catalog/employees', { name: 'Второй исполнитель' });
    const plate = 'Е432АМ 77';
    const items = [
      { serviceId: wash.id, quantity: 2, employeeId: first.id, washDiscountId: serviceDiscount.id },
      { serviceId: mats.id, employeeId: second.id },
    ];
    const input = { plate, vehicleCategoryId, status: 'queued', items };
    await write(owner, '/orders', { ...input, discount: 1 }, 400, 'POST');
    await write(owner, '/orders', { ...input, washDiscountId: orderDiscount.id }, 400, 'POST');
    await write(owner, '/orders', { ...input, washDiscountId: 'unknown', items: [{ serviceId: wash.id }] }, 400, 'POST');
    await write(owner, '/orders', { ...input, items: [{ ...items[0], employeeId: 'unknown' }, items[1]] }, 400, 'POST');
    assert.equal((await state()).orders.some(entry => entry.plate === plate), false);
    const created = await create('/orders', { ...input, items: [{ ...items[0], price: 1, duration: 1 }, items[1]] });
    assert.deepEqual(created.items.map(({ employeeId }) => employeeId), [first.id, second.id]);
    assert.equal(created.employeeId, null);
    assert.deepEqual(created.items[0].washDiscount, serviceDiscount);
    assert.equal(created.items[0].price, wash.price);
    assert.equal(created.items[0].duration, wash.duration);
    assert.equal(created.discount, 125);
    assert.equal(created.total, 1075.06);

    const path = '/orders/' + created.id;
    const patchOrder = async (previous, fields) => (await write(owner, path, { expectedUpdatedAt: previous.updatedAt, ...fields })).data;
    await saveSettings([{ ...serviceDiscount, name: 'Обновлённая скидка', percent: 25 }, orderDiscount]);
    await write(owner, '/catalog/services/' + wash.id, { vehicleCategoryId, name: wash.name, price: 650, duration: 45, repeatable: true });
    const refreshed = (await state()).orders.find(({ id }) => id === created.id);
    const lineSnapshot = await patchOrder(refreshed, { items: refreshed.items.map(({ id, serviceId, employeeId }) => ({
      id, serviceId, employeeId, ...(serviceId === wash.id ? { washDiscountId: serviceDiscount.id } : {}),
    })) });
    assert.deepEqual(lineSnapshot.items[0].washDiscount, serviceDiscount);
    assert.equal(lineSnapshot.items[0].price, 499.99);
    assert.equal(lineSnapshot.items[0].duration, 45);
    assert.equal(lineSnapshot.total, created.total);

    const assigned = await patchOrder(lineSnapshot, { employeeId: second.id });
    assert.deepEqual(assigned.items.map(({ employeeId }) => employeeId), [second.id, second.id]);
    assert.equal(assigned.employeeId, second.id);
    const wholeOrder = await patchOrder(assigned, {
      washDiscountId: orderDiscount.id,
      items: assigned.items.map(({ id, serviceId }) => ({ id, serviceId, washDiscountId: null })),
    });
    assert.deepEqual(wholeOrder.washDiscount, orderDiscount);
    assert.ok(wholeOrder.items.every(({ washDiscount }) => washDiscount == null));
    assert.equal(wholeOrder.discount, 213.01);
    assert.equal(wholeOrder.total, 987.05);

    await saveSettings([]);
    const retained = await patchOrder(wholeOrder, { washDiscountId: orderDiscount.id, notes: 'Скидка сохранена в заказе.' });
    assert.deepEqual(retained.washDiscount, orderDiscount);
    assert.equal(retained.total, wholeOrder.total);
    const cleared = await patchOrder(retained, { washDiscountId: null });
    assert.equal(cleared.washDiscount, null);
    assert.equal(cleared.discount, 0);
    assert.equal(cleared.total, 1200.06);
    await write(owner, path, { expectedUpdatedAt: cleared.updatedAt, washDiscountId: orderDiscount.id }, 400);
  });

  await t.test('unpaid orders may reopen and full payment closes ready orders in the same transaction', async () => {
    const { vehicleCategories: [category], services: [service] } = await state();
    const { data: employee } = await write(owner, '/catalog/employees', { name: 'Исполнитель проверки оплаты' }, 201, 'POST');
    const createOrder = async (plate) => (await write(owner, '/orders', {
      plate, vehicleCategoryId: category.id, status: 'queued', bayId: checkoutBay.id,
      items: [{ serviceId: service.id, employeeId: employee.id }],
    }, 201, 'POST')).data;
    const patchStatus = (previous, status, code = 200, fields = {}) => write(owner, '/orders/' + previous.id, {
      status, expectedUpdatedAt: previous.updatedAt, ...fields,
    }, code).then(({ data }) => data);
    const queued = await createOrder('Х671ОМ 77');
    const started = await patchStatus(queued, 'in_progress');
    assert.ok(started.startedAt);
    await patchStatus(started, 'waiting', 400);
    const waiting = await patchStatus(started, 'waiting', 200, { waitReason: 'Задержка с расходными материалами' });
    assert.equal((await patchStatus(waiting, 'in_progress', 400, { bayId: null })).code, 'WASH_BAY_REQUIRED');
    assert.equal((await patchStatus(waiting, 'in_progress', 400, { employeeId: null })).code, 'WASH_SERVICE_ASSIGNEE_REQUIRED');
    const continued = await patchStatus(waiting, 'in_progress');
    const ready = await patchStatus(continued, 'ready');
    assert.ok(ready.completedAt);
    assert.equal((await patchStatus(ready, 'in_progress', 400, { bayId: null })).code, 'WASH_BAY_REQUIRED');
    assert.equal((await patchStatus(ready, 'in_progress', 400, { employeeId: null })).code, 'WASH_SERVICE_ASSIGNEE_REQUIRED');
    const reopened = await patchStatus(ready, 'in_progress');
    assert.equal(reopened.completedAt, null);
    assert.equal(reopened.startedAt, started.startedAt);
    const finished = await patchStatus(reopened, 'ready');
    const pay = (api, amount, requestId, method) =>
      write(api, '/orders/' + finished.id + '/payments', { amount, requestId, method }, 201, 'POST').then(({ data }) => data);
    const partial = await pay(owner, 1, 'partial', 'cash');
    assert.equal(partial.paid, 1);
    assert.equal(partial.status, 'ready');
    assert.equal((await patchStatus(partial, 'in_progress', 409)).code, 'WASH_ORDER_ALREADY_PAID');
    await patchStatus(partial, 'cancelled', 409);
    const paid = await pay(server.as(managerCookie), finished.total - 1, 'remaining', 'transfer');
    assert.equal(paid.paid, paid.total);
    assert.equal(paid.status, 'delivered');
    assert.deepEqual(paid.payments.map(({ method }) => method), ['cash', 'transfer']);
    const [cash, transfer] = paid.payments;
    assert.equal(paid.deliveredAt, transfer.createdAt);
    assert.ok(cash.actor.id);
    assert.ok(transfer.actor.id);
    assert.notEqual(cash.actor.id, transfer.actor.id);
    await patchStatus(paid, 'in_progress', 409);
    assert.deepEqual(await pay(owner, finished.total - 1, 'remaining', 'transfer'), paid);
    const prepaid = await patchStatus(await createOrder('Х672ОМ 77'), 'in_progress');
    const prepayment = (await write(owner, '/orders/' + prepaid.id + '/payments', {
      amount: prepaid.total, requestId: 'prepayment', method: 'cash',
    }, 201, 'POST')).data;
    assert.equal(prepayment.status, 'in_progress');
    assert.equal(prepayment.deliveredAt, null);
    const cancelled = await patchStatus(await createOrder('А281КТ 77'), 'cancelled');
    assert.equal(cancelled.status, 'cancelled');
  });

  await t.test('split wash payments survive reloads, close at full settlement and allow a method-only correction', async () => {
    const payer = server.as(payerCookie);
    const manager = server.as(splitManagerCookie);
    const staff = server.as(staffCookie);
    const { vehicleCategories: [category], services: [wash] } = await state();
    const { data: employee } = await write(payer, '/catalog/employees', { name: 'Исполнитель смежной оплаты' }, 201, 'POST');
    const { data: queued } = await write(payer, '/orders', {
      plate: 'Х673ОМ 77', vehicleCategoryId: category.id, status: 'queued', bayId: assignmentBay.id,
      items: [{ serviceId: wash.id, employeeId: employee.id }],
    }, 201, 'POST');
    const path = '/orders/' + queued.id;
    await write(payer, path, { status: 'in_progress' });
    const { data: ready } = await write(payer, path, { status: 'ready' });
    const accept = (api, input, status = 201) => write(api, path + '/payments', input, status, 'POST').then(({ data }) => data);
    const prepayment = { requestId: 'wash-split-prior', amount: 10.37, method: 'cash' };
    const prepaid = await accept(payer, prepayment);
    const balance = Math.round(prepaid.total * 100) - Math.round(prepaid.paid * 100);
    const first = { requestId: 'wash-split-first', amount: 11.23, method: 'cash', splitPart: 'first', expectedBalanceKopecks: balance };
    assert.equal((await accept(payer, { ...first, method: 'card' }, 403)).code, 'CARD_TERMINAL_REQUIRED');
    assert.equal((await accept(payer, { ...first, expectedBalanceKopecks: balance - 1 }, 409)).code, 'WASH_PAYMENT_BALANCE_CHANGED');
    await accept(payer, { ...first, amount: balance / 100 }, 400);
    const partial = await accept(payer, first);
    const [priorReceipt, firstReceipt] = partial.payments;
    assert.equal(partial.paid, 21.60);
    assert.equal(partial.status, ready.status);
    assert.equal(firstReceipt.splitPart, 'first');
    assert.deepEqual((await state()).orders.find(({ id }) => id === queued.id), partial);
    assert.deepEqual(await accept(payer, first), partial);
    assert.equal((await accept(payer, { ...prepayment, requestId: 'wash-split-obsolete' }, 409)).code, 'WASH_PAYMENT_SPLIT_PENDING');
    const target = path + '/payments/' + firstReceipt.id;
    const correction = { method: 'transfer', expectedUpdatedAt: partial.updatedAt };
    await write(payer, target, correction, 409);

    const remaining = balance - Math.round(first.amount * 100);
    const remainder = {
      requestId: 'wash-split-rest', amount: remaining / 100, method: 'sbp', splitPart: 'remainder',
      splitFrom: firstReceipt.id, expectedBalanceKopecks: remaining,
    };
    assert.equal((await accept(payer, { ...remainder, splitFrom: priorReceipt.id }, 409)).code, 'WASH_PAYMENT_SPLIT_CHANGED');
    await accept(payer, { ...remainder, amount: (remaining - 1) / 100 }, 400);
    assert.equal((await accept(manager, remainder, 403)).code, 'BRANCH_PLUGIN_DISABLED');
    await switchSbp(true);
    const qr = await sharp({ create: { width: 16, height: 16, channels: 3, background: 'black' } }).png().toBuffer();
    const setup = new DatabaseSync(join(directory, 'workspaces', company.id, branch.id + '.sqlite'));
    try { setup.prepare('UPDATE wash_checkout_settings SET qr_image = ?, version = version + 1 WHERE singleton = 1').run(qr); }
    finally { setup.close(); }
    const closed = await accept(manager, remainder);
    const restReceipt = closed.payments.at(-1);
    assert.equal(closed.paid, closed.total);
    assert.equal(closed.status, 'delivered');
    assert.equal(restReceipt.splitPart, 'remainder');
    assert.equal(restReceipt.splitFrom, firstReceipt.id);
    await switchSbp(false);
    assert.deepEqual(await accept(manager, remainder), closed);
    assert.deepEqual(await accept(payer, first), closed);

    const change = { ...correction, expectedUpdatedAt: closed.updatedAt };
    await write(staff, target, change, 404);
    await write(server.as(), target, change, 401);
    await payer(scope(neighbor) + target, 404, 'PATCH', { enterprise: 'wash', ...change });
    await payer(scope(service) + target, 404, 'PATCH', { enterprise: 'service', ...change });
    await write(payer, target, { ...change, method: 'unsupported' }, 400);
    assert.equal((await write(payer, target, correction, 409)).data.code, 'ORDER_VERSION_CHANGED');
    assert.equal((await write(manager, target, { ...change, method: 'card' }, 403)).data.code, 'CARD_TERMINAL_REQUIRED');
    const { data: corrected } = await write(manager, target, { ...change, amount: 1, status: 'queued' });
    assert.notEqual(corrected.updatedAt, closed.updatedAt);
    assert.deepEqual(corrected, {
      ...closed, updatedAt: corrected.updatedAt, postDeliveryEditedAt: corrected.updatedAt,
      payments: [priorReceipt, { ...firstReceipt, recordedMethod: 'cash', method: 'transfer' }, restReceipt],
    });
    assert.deepEqual(await accept(payer, first), corrected);
    assert.equal((await accept(payer, { ...first, method: 'transfer' }, 409)).code, 'PAYMENT_REQUEST_CONFLICT');
    assert.deepEqual((await state()).orders.find(({ id }) => id === queued.id), corrected);
    assert.deepEqual((await write(manager, target, { ...change, expectedUpdatedAt: corrected.updatedAt })).data, corrected);
    const servicesTarget = path + '/services';
    const servicesChange = { items: [], expectedUpdatedAt: corrected.updatedAt };
    const historyPath = path + '/corrections?enterprise=wash';
    await write(staff, servicesTarget, servicesChange, 404);
    await write(server.as(), servicesTarget, servicesChange, 401);
    await payer(scope(neighbor) + servicesTarget, 404, 'PATCH', { enterprise: 'wash', ...servicesChange });
    await payer(scope(service) + servicesTarget, 404, 'PATCH', { enterprise: 'wash', ...servicesChange });
    await staff(scope(branch) + historyPath, 404);
    await payer(scope(neighbor) + historyPath, 404);
    const { data: history } = await manager(scope(branch) + historyPath);
    assert.deepEqual(history.map(({ event, createdAt }) => ({ event, createdAt })), [
      { event: 'payment.method_changed', createdAt: corrected.postDeliveryEditedAt },
    ]);
    const db = new DatabaseSync(join(directory, 'workspaces', company.id, branch.id + '.sqlite'), { readOnly: true });
    try {
      const events = db.prepare("SELECT details FROM audit_log WHERE entity_id = ? AND event = 'payment.method_changed'").all(queued.id);
      assert.equal(events.length, 1);
      assert.deepEqual(JSON.parse(events[0].details), {
        paymentId: firstReceipt.id, previousMethod: 'cash', method: 'transfer', amount: firstReceipt.amount,
        actor: restReceipt.actor,
      });
    } finally { db.close(); }
  });

  await t.test('wash employee records are scoped and wages use the assigned prices before a discount', async () => {
    const create = (path, body) => write(owner, path, body, 201, 'POST').then(({ data }) => data);
    const administrator = server.as(administratorCookie);
    const readAdministratorState = async () => (await administrator(base + statePath)).data;
    const aggregateAmount = (snapshot) => snapshot.payrollTotalsByDay.reduce((total, { amount }) => total + amount, 0);
    const previousPayrollTotal = aggregateAmount(await readAdministratorState());
    const motivation = await create('/staff-groups', {
      kind: 'motivation', name: 'Процент за работу',
      rules: [
        { type: 'percent', amount: 10, basis: 'work', trigger: 'ready', discountBasis: 'before' },
        { type: 'percent', amount: 5, basis: 'order', trigger: 'paid', discountBasis: 'before' },
        { type: 'fixed', amount: 12, basis: 'work', trigger: 'delivered' },
      ],
    });
    const first = await create('/catalog/employees', {
      name: 'Елена Тестова', phone: '+79000000042', motivationId: motivation.id, workdays: [1, 3, 5],
    });
    const second = await create('/catalog/employees', { name: 'Иван Тестов', motivationId: motivation.id });
    assert.equal(first.phone, '+79000000042');
    assert.deepEqual(first.workdays, [1, 3, 5]);
    assert.equal(first.dismissed, false);
    assert.equal((await state()).employees.find(({ id }) => id === first.id).motivationId, motivation.id);
    assert.ok(!(await owner(scope(neighbor) + statePath)).data.staffGroups.some(({ id }) => id === motivation.id));
    assert.ok(!(await owner(scope(service) + '/state?enterprise=service')).data.staffGroups.some(({ id }) => id === motivation.id));
    await write(server.as(staffCookie), '/staff-groups', { kind: 'motivation', name: 'Недоступно' }, 404, 'POST');

    const documents = '/employees/' + first.id + '/documents';
    const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');
    const document = await create(documents, { name: 'Договор.pdf', base64: pdf.toString('base64') });
    const downloadPath = documents + '/' + document.id;
    assert.deepEqual((await owner(base + documents)).data, [document]);
    assert.deepEqual((await owner(base + downloadPath)).data, pdf);
    assert.equal((await owner(base + downloadPath)).headers.get('cache-control'), 'no-store');
    await owner(scope(neighbor) + downloadPath, 404);
    await owner(scope(service) + downloadPath, 404);
    await server.as(staffCookie)(base + downloadPath, 404);

    const today = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Europe/Moscow' }).format(new Date());
    const dismissed = (await write(owner, '/catalog/employees/' + first.id, { dismissedAt: today })).data;
    assert.equal(dismissed.dismissed, true);
    assert.equal(dismissed.dismissedAt, today);
    assert.equal((await write(owner, '/catalog/employees/' + first.id, { dismissedAt: null })).data.dismissed, false);

    const { vehicleCategories: [category] } = await state();
    const vehicleCategoryId = category.id;
    const body = await create('/catalog/services', { vehicleCategoryId, name: 'Кузов для оплаты труда', price: 1000, duration: 35 });
    const mats = await create('/catalog/services', { vehicleCategoryId, name: 'Коврики для оплаты труда', price: 300, duration: 15 });
    const { discounts: [discount] } = await saveSettings([{ name: 'Скидка для расчёта оплаты труда', percent: 10 }]);
    const queued = await create('/orders', { plate: 'Е633АМ 77', vehicleCategoryId, status: 'queued',
      bayId: motivationBay.id, washDiscountId: discount.id,
      items: [{ serviceId: body.id, employeeId: first.id }, { serviceId: mats.id, employeeId: second.id }],
    });
    assert.equal(queued.total, 1170);
    const path = '/orders/' + queued.id;
    const status = (previous, next) => write(owner, path, { status: next, expectedUpdatedAt: previous.updatedAt }).then(({ data }) => data);
    const ready = await status(await status(queued, 'in_progress'), 'ready');
    const amounts = (order, trigger) => order.motivationAccruals.filter((entry) => entry.trigger === trigger)
      .reduce((byEmployee, entry) => ({ ...byEmployee, [entry.employeeId]: (byEmployee[entry.employeeId] ?? 0) + entry.amount }), {});
    assert.deepEqual(amounts(ready, 'ready'), { [first.id]: 100, [second.id]: 30 });
    assert.deepEqual(ready.motivationAccruals.find(({ employeeId }) => employeeId === first.id).sourceLines,
      [{ lineId: ready.items[0].id, name: body.name, netAmount: 1000 }]);
    assert.ok(ready.motivationAccruals.every(({ stamp }) => Number.isFinite(Date.parse(stamp))));
    const reopened = await status(ready, 'in_progress');
    assert.deepEqual(amounts(reopened, 'ready'), { [first.id]: 0, [second.id]: 0 });
    await write(owner, '/staff-groups/' + motivation.id, {
      rules: motivation.rules.map((rule) => rule.trigger === 'ready' ? { ...rule, amount: 20 } : rule),
    });
    const finished = await status(reopened, 'ready');
    assert.deepEqual(amounts(finished, 'ready'), { [first.id]: 100, [second.id]: 30 });
    const pay = (amount, requestId) => create(path + '/payments', { amount, requestId, method: 'cash' });
    const partial = await pay(100, 'staff-partial');
    assert.deepEqual(amounts(partial, 'paid'), {});
    const paid = await pay(1070, 'staff-remaining');
    assert.equal(paid.status, 'delivered');
    assert.deepEqual(amounts(paid, 'paid'), { [first.id]: 50, [second.id]: 15 });
    assert.deepEqual(amounts(paid, 'delivered'), { [first.id]: 12, [second.id]: 12 });
    assert.deepEqual(await pay(1070, 'staff-remaining'), paid);
    assert.deepEqual((await state()).orders.find(({ id }) => id === paid.id).motivationAccruals, paid.motivationAccruals);
    const coordinatorState = await readAdministratorState();
    assert.equal(aggregateAmount(coordinatorState) - previousPayrollTotal, 219);
    assert.ok(coordinatorState.payrollTotalsByDay.every((row) => Object.keys(row).sort().join(',') === 'amount,date'));
    assert.deepEqual(coordinatorState.employeePayouts, []);
    assert.equal(coordinatorState.employees.find(({ id }) => id === first.id).motivationId, undefined);
    const coordinatorOrder = coordinatorState.orders.find(({ id }) => id === paid.id);
    assert.deepEqual(coordinatorOrder.payments, paid.payments);
    assert.equal(coordinatorOrder.motivationAccruals, undefined);
    await owner(base + downloadPath, 200, 'DELETE');
    assert.deepEqual((await owner(base + documents)).data, []);
  });

  await t.test('wash intake allows later assignment while work and service edits require every service assignee', async () => {
    const snapshot = await state();
    const [{ id: vehicleCategoryId }] = snapshot.vehicleCategories;
    const [wash, mats] = snapshot.services.filter((entry) => entry.vehicleCategoryId === vehicleCategoryId);
    const [employee] = snapshot.employees;
    const create = (path, fields, status = 201) => write(owner, path, fields, status, 'POST').then(({ data }) => data);
    const { defaultWarehouseId, products: [product] } = await create('/inventory/products', {
      name: 'Средство для проверки назначений', kind: 'part', unit: 'шт.', price: 37, costPrice: 15,
    });
    await create('/inventory/movements', {
      warehouseId: defaultWarehouseId, productId: product.id, quantity: 3, type: 'receipt', operationId: 'wash-assignees-stock',
    });
    const first = { serviceId: wash.id, employeeId: employee.id };
    const second = { serviceId: mats.id, employeeId: null };
    const stock = { stockProductId: product.id, stockWarehouseId: defaultWarehouseId, employeeId: null };
    const fields = { plate: 'Е634АМ 77', vehicleCategoryId, status: 'queued', items: [first, second, stock] };
    const unassigned = await create('/orders', {
      ...fields, plate: 'Е635АМ 77', items: [{ ...first, employeeId: null }, second, stock],
    });
    assert.equal(unassigned.status, 'queued');
    assert.equal(unassigned.bayId, null);
    assert.ok(unassigned.items.every(({ employeeId }) => employeeId === null));
    assert.equal((await create('/orders', { ...fields, status: 'in_progress' }, 400)).code, 'WASH_BAY_REQUIRED');
    assert.equal((await create('/orders', {
      ...fields, status: 'in_progress', bayId: assignmentBay.id,
    }, 400)).code, 'WASH_SERVICE_ASSIGNEE_REQUIRED');
    const order = await create('/orders', { ...fields, requireWashAssignees: true });
    const path = '/orders/' + order.id;
    assert.equal(order.items.find(({ serviceId }) => serviceId === wash.id).employeeId, employee.id);
    assert.equal(order.items.find(({ serviceId }) => serviceId === mats.id).employeeId, null);
    assert.equal((await write(owner, path, { status: 'in_progress' }, 400)).data.code, 'WASH_BAY_REQUIRED');
    assert.equal((await write(owner, path, {
      status: 'in_progress', bayId: assignmentBay.id,
    }, 400)).data.code, 'WASH_SERVICE_ASSIGNEE_REQUIRED');
    const unchanged = (await state()).orders.find(({ id }) => id === order.id);
    assert.equal(unchanged.status, 'queued');
    assert.equal(unchanged.startedAt, null);
    const items = order.items.map((item) => item.serviceId === mats.id
      ? { ...second, id: item.id, employeeId: employee.id } : { id: item.id });
    const assigned = (await write(owner, path, { items })).data;
    assert.equal(assigned.items.find(({ stockProductId }) => stockProductId).employeeId, null);
    const started = (await write(owner, path, {
      status: 'in_progress', bayId: assignmentBay.id, expectedUpdatedAt: assigned.updatedAt,
    })).data;
    assert.equal(started.status, 'in_progress');
    assert.equal(started.startedAt, started.updatedAt);
    assert.equal((await state()).orders.find(({ id }) => id === order.id).startedAt, started.startedAt);

    const editor = server.as(splitManagerCookie);
    const createForEdit = (path, fields) => write(editor, path, fields, 201, 'POST').then(({ data }) => data);
    const additional = await createForEdit('/catalog/services', { vehicleCategoryId, name: 'Дополнительная работа', price: 250, duration: 5 });
    const retained = started.items.map(({ id }) => ({ id }));
    const withoutAssignee = { serviceId: additional.id, employeeId: null };
    const unassignedEdit = await write(editor, path, { items: [...retained, withoutAssignee] }, 400);
    assert.equal(unassignedEdit.data.code, 'WASH_SERVICE_ASSIGNEE_REQUIRED');
    assert.deepEqual((await state()).orders.find(({ id }) => id === order.id), started);

    const oneWorker = { ...started, employeeId: employee.id, items: started.items.filter(item => item.serviceId) };
    const catalogWithAdditional = { ...snapshot, services: [...snapshot.services, additional] };
    const omittedAssignment = { items: [...oneWorker.items.map(({ id }) => ({ id })), { serviceId: additional.id }] };
    const saveSingleWorkerEdit = (input) => saveOrderFields(oneWorker, input, 'wash', catalogWithAdditional, started.updatedAt);
    assert.throws(() => saveSingleWorkerEdit(omittedAssignment), { code: 'WASH_SERVICE_ASSIGNEE_REQUIRED' });
    const withExplicitAssignee = saveSingleWorkerEdit({ ...omittedAssignment, employeeId: employee.id });
    assert.equal(withExplicitAssignee.items.find(({ serviceId }) => serviceId === additional.id).employeeId, employee.id);

    const motivation = await createForEdit('/staff-groups', { kind: 'motivation', name: 'Дополнительные работы',
      rules: [{ type: 'percent', amount: 30, basis: 'work', trigger: 'ready', discountBasis: 'before' }] });
    const additionalEmployee = await createForEdit('/catalog/employees', { name: 'Исполнитель дополнительной работы', motivationId: motivation.id });
    const { data: edited } = await write(editor, path, { items: [...retained, { ...withoutAssignee, employeeId: additionalEmployee.id }] });
    const addedLine = edited.items.find(({ serviceId }) => serviceId === additional.id);
    assert.equal(addedLine.employeeId, additionalEmployee.id);
    const clearedItems = edited.items.map(({ id }) => id === addedLine.id ? { id, employeeId: null } : { id });
    const { data: waiting } = await write(editor, path, { status: 'waiting', waitReason: 'Пауза' });
    assert.equal((await write(editor, path, { items: clearedItems, expectedUpdatedAt: waiting.updatedAt }, 400)).data.code,
      'WASH_SERVICE_ASSIGNEE_REQUIRED');
    const { data: ready } = await write(editor, path, { status: 'ready', expectedUpdatedAt: waiting.updatedAt });
    assert.equal((await write(editor, path, { items: clearedItems, expectedUpdatedAt: ready.updatedAt }, 400)).data.code,
      'WASH_SERVICE_ASSIGNEE_REQUIRED');
    const accrual = ready.motivationAccruals.find(({ employeeId }) => employeeId === additionalEmployee.id);
    assert.equal(accrual.amount, 75);
    assert.deepEqual(accrual.sourceLines, [{ lineId: addedLine.id, name: additional.name, netAmount: 250 }]);
    const { data: delivered } = await write(editor, path + '/payments', {
      amount: ready.total, method: 'cash', requestId: 'wash-assignees-payment',
    }, 201, 'POST');
    assert.equal(delivered.status, 'delivered');

    // Older orders could enter work with an assigned service and subsequently lose the assignee.
    const legacy = { ...started, items: started.items.map(item => item.serviceId === mats.id ? { ...item, employeeId: null } : item) };
    assert.throws(() => saveOrderFields(legacy, { status: 'ready' }, 'wash', snapshot, started.updatedAt),
      { code: 'WASH_SERVICE_ASSIGNEE_REQUIRED' });
    assert.equal(saveOrderFields(legacy, { notes: 'Дополнен комментарий' }, 'wash', snapshot, started.updatedAt).notes, 'Дополнен комментарий');
  });

  await t.test('the service workspace retains its existing paid reopen path', async () => {
    const workshop = scope(service);
    const orders = workshop + '/orders';
    const { data: { bays: [bay] } } = await owner(workshop + '/state?enterprise=service');
    const { data: assignee } = await owner(workshop + '/catalog/employees', 201, 'POST', {
      enterprise: 'service', name: 'Мастер автосервиса',
    });
    const { data: created } = await owner(orders, 201, 'POST', {
      enterprise: 'service', plate: 'О653АМ 77', status: 'queued', bayId: bay.id, employeeId: assignee.id,
      items: [{ name: 'Диагностика', price: 600 }],
    });
    const path = orders + '/' + created.id;
    await owner(path, 200, 'PATCH', { enterprise: 'service', status: 'in_progress' });
    await owner(path, 200, 'PATCH', { enterprise: 'service', status: 'ready' });
    await owner(path + '/payments', 201, 'POST', { enterprise: 'service', amount: 100, method: 'cash', requestId: 'service-partial' });
    const { data: reopened } = await owner(path, 200, 'PATCH', { enterprise: 'service', status: 'in_progress' });
    assert.equal(reopened.status, 'in_progress');
    assert.equal(reopened.completedAt, null);
    assert.equal(reopened.paid, 100);
  });
  await t.test('one normalized vehicle thumbnail follows its wash order without exposing its bytes or crossing scopes', async () => {
    const publicApi = server.as();
    const manager = server.as(managerCookie);
    const staff = server.as(staffCookie);
    const clean = await state();
    const [category] = clean.vehicleCategories;
    const washService = clean.services.find(({ vehicleCategoryId }) => vehicleCategoryId === category.id);
    const phone = '+79000000028';
    const { data: employee } = await write(manager, '/catalog/employees', {
      name: 'Исполнитель проверки фотографии', phone,
    }, 201, 'POST');
    const orderFields = {
      vehicleCategoryId: category.id, status: 'queued', items: [{ serviceId: washService.id, employeeId: employee.id }],
    };

    const width = 315;
    const height = 315;
    const png = await sharp(randomBytes(width * height * 3), { raw: { width, height, channels: 3 } })
      .png({ compressionLevel: 0 }).toBuffer();
    const uploaded = png.toString('base64');
    assert.ok(uploaded.length > 256 * 1024);
    const webp = await sharp({ create: { width: 140, height: 85, channels: 3, background: '#403040' } }).webp().toBuffer();
    const jpeg = await sharp({ create: { width: 180, height: 100, channels: 3, background: '#654321' } }).jpeg().toBuffer();
    const bad = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64');
    const overSize = 'A'.repeat(washVehiclePhotoMaxBase64 + 36);
    const overDimension = await sharp({ create: { width: washVehiclePhotoMaxSide + 1, height: 16, channels: 3, background: '#bbbbbb' } })
      .jpeg().toBuffer();
    const branchDbPath = join(directory, 'workspaces', company.id, branch.id + '.sqlite');

    function stored() {
      const db = new DatabaseSync(branchDbPath, { readOnly: true });
      try {
        return db.prepare("SELECT order_id AS bucket, id FROM service_order_photos WHERE order_id LIKE 'wash:%' ORDER BY order_id").all();
      } finally { db.close(); }
    }

    const noPhotos = stored();
    const failed = { ...orderFields, plate: 'Е681АМ 77' };
    assert.equal((await write(manager, '/orders', { ...failed, washVehiclePhoto: bad }, 400, 'POST')).data.code, 'WASH_VEHICLE_PHOTO_INVALID');
    assert.equal((await write(manager, '/orders', { ...failed, washVehiclePhoto: overSize }, 413, 'POST')).data.code, 'WASH_VEHICLE_PHOTO_TOO_LARGE');
    assert.equal((await write(manager, '/orders', { ...failed, washVehiclePhoto: overDimension.toString('base64') }, 413, 'POST')).data.code,
      'WASH_VEHICLE_PHOTO_TOO_LARGE');
    await write(manager, '/orders', { ...failed, plate: '?', washVehiclePhoto: uploaded }, 400, 'POST');
    assert.deepEqual(stored(), noPhotos);
    assert.ok(!(await state()).orders.some(({ plate }) => plate === failed.plate));

    const { data: first } = await write(manager, '/orders', {
      ...orderFields, plate: 'Е682АМ 77', washVehiclePhoto: uploaded,
    }, 201, 'POST');
    assert.match(first.washVehiclePhotoId, /^[\da-f-]{36}$/u);
    assert.equal(Object.hasOwn(first, 'washVehiclePhoto'), false);
    assert.equal((await state()).orders.find(({ id }) => id === first.id).washVehiclePhotoId, first.washVehiclePhotoId);
    assert.deepEqual(stored().map(({ bucket, id }) => [bucket, id]), [['wash:' + first.id, first.washVehiclePhotoId]]);
    const orderPath = '/orders/' + first.id;
    const photoPath = orderPath + '/vehicle-photo';
    const photoUrl = (marker, location = base) => location + photoPath + '?v=' + marker;
    const firstUrl = photoUrl(first.washVehiclePhotoId);
    await publicApi(firstUrl, 401);
    await staff(firstUrl, 404);
    await owner(photoUrl(first.washVehiclePhotoId, scope(neighbor)), 404);
    await owner(photoUrl(first.washVehiclePhotoId, scope(service)), 404);
    await owner(base + photoPath, 404);
    await owner(photoUrl('wrong-id'), 404);
    const firstBinary = await manager(firstUrl);
    assert.equal(firstBinary.headers.get('content-type'), 'image/jpeg');
    assert.equal(firstBinary.headers.get('cache-control'), 'private, no-store');
    assert.equal(firstBinary.headers.get('x-content-type-options'), 'nosniff');
    assert.equal((await sharp(firstBinary.data).metadata()).width, width);
    assert.equal((await owner(firstUrl, 200, 'HEAD')).headers.get('content-length'), String(firstBinary.data.length));

    const staffPhotoPath = '/staff/orders/' + encodeURIComponent(first.id) + '/vehicle-photo';
    const tenantPhoto = (id, location = base) => location + staffPhotoPath + '?v=' + id;
    const pinPhoto = (id, branchId = branch.id) =>
      '/api/wash-staff/' + branchId + '/orders/' + encodeURIComponent(first.id) + '/vehicle-photo?v=' + id;
    await publicApi(tenantPhoto(first.washVehiclePhotoId), 401);
    await publicApi(pinPhoto(first.washVehiclePhotoId), 401);
    await staff(tenantPhoto(first.washVehiclePhotoId), 404);
    await manager(tenantPhoto(first.washVehiclePhotoId), 404);

    const teamPath = '/api/t/' + company.slug + '/members';
    const { data: members } = await owner(teamPath);
    const staffMember = members.find(({ role }) => role === 'staff');
    await owner(teamPath + '/' + staffMember.id, 200, 'PATCH', { employeeLinks: { [branch.id]: employee.id } });
    const tenantTask = (await staff(base + '/staff')).data.orders.find(({ id }) => id === first.id);
    assert.equal(tenantTask.washVehiclePhotoId, first.washVehiclePhotoId);
    assert.equal(Object.hasOwn(tenantTask, 'washVehiclePhoto'), false);
    assert.deepEqual((await staff(tenantPhoto(first.washVehiclePhotoId))).data, firstBinary.data);
    await staff(tenantPhoto(first.washVehiclePhotoId, scope(neighbor)), 404);
    await staff(tenantPhoto(first.washVehiclePhotoId, scope(service)), 404);
    await staff(tenantPhoto('wrong-marker'), 404);
    await staff(tenantPhoto(first.washVehiclePhotoId), 405, 'POST', {});
    await staff(firstUrl, 404);

    await manager(base + '/staff-access/' + employee.id, 200, 'PATCH', { pin: '123456' });
    const standalone = await publicApi('/api/wash-staff/' + branch.id + '/login', 200, 'POST', { phone, pin: '123456' });
    const pinUser = server.as(standalone.cookie);
    const task = standalone.data.orders.find(({ id }) => id === first.id);
    assert.equal(task.washVehiclePhotoId, first.washVehiclePhotoId);
    assert.equal(Object.hasOwn(task, 'washVehiclePhoto'), false);
    await pinUser(firstUrl, 401);
    await pinUser(pinPhoto(first.washVehiclePhotoId, neighbor.id), 401);
    await pinUser(pinPhoto(first.washVehiclePhotoId, service.id), 404);
    await pinUser(pinPhoto('wrong-marker'), 404);
    await pinUser(pinPhoto(first.washVehiclePhotoId), 405, 'POST', {});
    const staffBinary = await pinUser(pinPhoto(first.washVehiclePhotoId));
    assert.deepEqual(staffBinary.data, firstBinary.data);
    assert.equal(staffBinary.headers.get('cache-control'), 'private, no-store');
    assert.equal(staffBinary.headers.get('x-content-type-options'), 'nosniff');

    const { data: replaced } = await write(manager, orderPath, {
      washVehiclePhoto: 'data:image/webp;base64,' + webp.toString('base64'), expectedUpdatedAt: first.updatedAt,
    });
    assert.notEqual(replaced.washVehiclePhotoId, first.washVehiclePhotoId);
    assert.deepEqual(stored().map(({ id }) => id), [replaced.washVehiclePhotoId]);
    await owner(firstUrl, 404);
    const replacementUrl = photoUrl(replaced.washVehiclePhotoId);
    assert.equal((await sharp((await owner(replacementUrl)).data).metadata()).width, 140);
    await pinUser(pinPhoto(first.washVehiclePhotoId), 404);
    await staff(tenantPhoto(first.washVehiclePhotoId), 404);
    assert.deepEqual((await pinUser(pinPhoto(replaced.washVehiclePhotoId))).data, (await owner(replacementUrl)).data);
    await write(manager, orderPath, { washVehiclePhoto: jpeg.toString('base64'), expectedUpdatedAt: first.updatedAt }, 409);
    assert.equal((await write(manager, orderPath, { status: 'cancelled', washVehiclePhoto: jpeg.toString('base64') }, 409)).data.code,
      'WASH_VEHICLE_PHOTO_ORDER_CLOSED');
    await owner(replacementUrl);

    const fault = new DatabaseSync(branchDbPath);
    try {
      fault.exec("CREATE TRIGGER reject_test_thumbnail_update BEFORE UPDATE OF document ON orders BEGIN SELECT RAISE(ABORT,'Photo update test'); END");
      await write(manager, orderPath, { washVehiclePhoto: jpeg.toString('base64'), expectedUpdatedAt: replaced.updatedAt }, 500);
    } finally {
      fault.exec('DROP TRIGGER reject_test_thumbnail_update');
      fault.close();
    }
    assert.deepEqual(stored().map(({ id }) => id), [replaced.washVehiclePhotoId]);
    await owner(replacementUrl);

    const peerPhone = '+79000000029';
    const { data: peer } = await write(manager, '/catalog/employees', {
      name: 'Другой исполнитель фотографии', phone: peerPhone,
    }, 201, 'POST');
    await manager(base + '/staff-access/' + peer.id, 200, 'PATCH', { pin: '123456' });
    const otherStandalone = await publicApi('/api/wash-staff/' + branch.id + '/login', 200, 'POST', { phone: peerPhone, pin: '123456' });
    const otherPin = server.as(otherStandalone.cookie);
    await otherPin(pinPhoto(replaced.washVehiclePhotoId), 404);
    assert.ok(otherStandalone.data.orders.every(({ id }) => id !== first.id));
    await write(manager, orderPath, { employeeId: peer.id });
    await pinUser(pinPhoto(replaced.washVehiclePhotoId), 404);
    await staff(tenantPhoto(replaced.washVehiclePhotoId), 404);
    const session = (await pinUser('/api/wash-staff/' + branch.id + '/session')).data;
    assert.ok(session.orders.every(({ id }) => id !== first.id));
    assert.deepEqual((await otherPin(pinPhoto(replaced.washVehiclePhotoId))).data, (await owner(replacementUrl)).data);
    await owner(teamPath + '/' + staffMember.id, 200, 'PATCH', { employeeLinks: { [branch.id]: peer.id } });
    await staff(tenantPhoto(replaced.washVehiclePhotoId));
    const { data: cancelled } = await write(manager, orderPath, { status: 'cancelled' });
    await otherPin(pinPhoto(replaced.washVehiclePhotoId), 404);
    await staff(tenantPhoto(replaced.washVehiclePhotoId), 404);
    assert.equal(cancelled.washVehiclePhotoId, replaced.washVehiclePhotoId);
    await write(manager, orderPath, { washVehiclePhoto: jpeg.toString('base64') }, 409);
    await owner(replacementUrl);
    const historical = new DatabaseSync(branchDbPath);
    try {
      historical.prepare("UPDATE orders SET document = ? WHERE enterprise = 'wash' AND id = ?").run(
        JSON.stringify({ ...cancelled, status: 'delivered', deliveredAt: '2025-01-01T10:00:00.000Z' }), first.id,
      );
    } finally { historical.close(); }
    const staffOrder = '/api/wash-staff/' + branch.id + '/session?order=' + encodeURIComponent(first.id);
    const { data: { order: historicalOrder } } = await otherPin(staffOrder);
    assert.equal(historicalOrder.status, 'delivered');
    assert.equal(historicalOrder.washVehiclePhotoId, replaced.washVehiclePhotoId);
    await otherPin(pinPhoto(replaced.washVehiclePhotoId));
    await pinUser(staffOrder, 404);
    await pinUser(pinPhoto(replaced.washVehiclePhotoId), 404);
    await owner(scope(service) + '/orders', 400, 'POST', {
      enterprise: 'service', plate: 'Е683АМ 77', items: [{ name: 'Диагностика', price: 600 }], washVehiclePhoto: jpeg.toString('base64'),
    });
    assert.deepEqual(stored().map(({ id }) => id), [replaced.washVehiclePhotoId]);

    const db = new DatabaseSync(branchDbPath, { readOnly: true });
    try {
      assert.equal(db.prepare("SELECT count(*) AS total FROM orders WHERE document LIKE '%washVehiclePhoto\"%'").get().total, 0);
      assert.equal(db.prepare("SELECT count(*) AS total FROM audit_log WHERE length(details) > ?").get(uploaded.length).total, 0);
    } finally { db.close(); }
  });

});
