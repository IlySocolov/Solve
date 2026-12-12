import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createBranchPlugins } from './branch-plugins.mjs';
import { createWorkspace } from './crm-workspace.mjs';
import { sendRequestError } from './http.mjs';
import { RequestError } from './orders.mjs';
import { createPlatformRouter } from './platform-router.mjs';
import { canUseBranch } from './workspaces.mjs';

const demoTenant = { id: '5df5e668-1b31-4b0c-81f0-29296724f15e', slug: 'solve-demo', status: 'active' };
const otherTenant = { id: randomUUID(), slug: 'other', status: 'active' };
const demoWash = { id: 'e449d04f-1f9d-43cc-8701-a549692f5ddf', enterprise: 'wash', status: 'active', tenantId: demoTenant.id };
const demoService = { id: 'c4cb8a65-37c4-4de3-ab90-011f3485cbe3', enterprise: 'service', status: 'active', tenantId: demoTenant.id };
const otherService = { ...demoService, id: randomUUID(), tenantId: otherTenant.id };
const unlistedService = { ...demoService, id: randomUUID() };
const tenants = [demoTenant, otherTenant];
const branches = [demoWash, demoService, otherService, unlistedService];
const updatedAt = '2026-01-01T10:00:00.000Z';

function seedOrder(workspace, enterprise, id, fields = {}) {
  const { number } = workspace.db.prepare('SELECT COALESCE(MAX(number), 41) + 1 AS number FROM orders WHERE enterprise = ?').get(enterprise);
  const order = {
    id, enterprise, number, status: 'ready', total: 1000, paid: 0, items: [], payments: [], refunds: [],
    clientName: 'Клиент теста', vehicle: 'Автомобиль', plate: 'А123ВС77', phone: '', updatedAt, createdAt: updatedAt,
    ...fields,
  };
  workspace.db.prepare('INSERT INTO orders VALUES (?, ?, ?, ?)').run(enterprise, id, order.number, JSON.stringify(order));
  return order;
}

async function setup(t, { withPlugins = false } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'solve-demo-payments-routing-'));
  const pools = new Map(branches.map(branch => [branch.id, createWorkspace(join(directory, `${branch.id}.sqlite`),
    { branchEnterprise: branch.enterprise })]));
  const identity = {
    audit() {},
    members() { return []; },
    resolve(request, slug) {
      if (!request.headers.authorization) return { status: 'signed_out' };
      return {
        status: 'active', tenant: tenants.find(tenant => tenant.slug === slug), role: request.headers.authorization,
        branchIds: branches.map(branch => branch.id), employeeLinks: {},
      };
    },
    session(request) {
      const role = request.headers.authorization;
      return role ? { user: { id: role, name: role }, sessionFingerprint: role, expiresAt: '2099-01-01T00:00:00Z' } : null;
    },
    async verifyPassword() { return true; },
  };
  const platform = withPlugins ? new DatabaseSync(':memory:') : null;
  let branchPlugins;
  if (platform) {
    platform.exec(`CREATE TABLE platform_organizations (id TEXT PRIMARY KEY, status TEXT);
      CREATE TABLE platform_users (id TEXT PRIMARY KEY);
      CREATE TABLE platform_branch_modes (branch_id TEXT PRIMARY KEY, enterprise TEXT);
      CREATE TABLE platform_branch_types (branch_id TEXT PRIMARY KEY, enterprise TEXT);
      CREATE TABLE platform_branches (id TEXT PRIMARY KEY, tenant_id TEXT, status TEXT);`);
    for (const tenant of tenants) platform.prepare('INSERT INTO platform_organizations VALUES (?, ?)').run(tenant.id, tenant.status);
    for (const branch of branches) platform.prepare('INSERT INTO platform_branches VALUES (?, ?, ?)').run(branch.id, branch.tenantId, branch.status);
    branchPlugins = createBranchPlugins(platform, { identity });
  }
  const router = { identity, billing: { access: () => ({ canRead: true, canWrite: true }) },
    branchPlugins,
    requestLimits: { check() {} }, workspaces: {
      pathFor(branch) { return join(directory, `${branch.id}.sqlite`); },
      forUser(tenantId, id, context) {
        const branch = branches.find(value => value.id === id && value.tenantId === tenantId);
        if (!branch || !canUseBranch(branch, context)) throw new RequestError(404, 'Филиал недоступен.');
        return branch;
      },
      withWorkspace(branch, callback) { return callback(pools.get(branch.id)); },
    } };
  let route = createPlatformRouter(router);
  const server = createServer(async (request, response) => {
    try { await route(request, response, new URL(request.url, 'http://localhost')); }
    catch (error) {
      if (error instanceof RequestError) return sendRequestError(response, error);
      throw error;
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    for (const workspace of pools.values()) workspace.close();
    platform?.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function request(branch, suffix, { role = 'owner', expected = 200, method = 'GET', body, slug } = {}) {
    const company = slug ?? tenants.find(tenant => tenant.id === branch.tenantId).slug;
    const response = await fetch(`${origin}/api/t/${company}/b/${branch.id}${suffix}`, { method, headers: {
      ...(role && { Authorization: role }),
      ...(body && { 'Content-Type': 'application/json' }),
    }, body: body && JSON.stringify(body) });
    const data = await response.json();
    assert.equal(response.status, expected, `${method} ${branch.enterprise} ${suffix}: ${JSON.stringify(data)}`);
    return data;
  }
  return { request, workspace: branch => pools.get(branch.id), branchPlugins,
    enterProduction() { route = createPlatformRouter({ ...router, production: true }); } };
}

async function configure(request, branch, credential) {
  const settings = await request(branch, '/demo-payments', { method: 'PATCH', body: {
    seller: { name: 'Тестовый продавец', inn: '1234567890' },
    providers: { kkt: { enabled: true, ...(credential && { credential }) }, sbp: { enabled: true }, card: { enabled: true } },
  } });
  for (const provider of ['kkt', 'sbp', 'card']) {
    const checked = await request(branch, '/demo-payments/check', { method: 'POST', body: { provider } });
    assert.equal(checked.providers[provider].status, 'ready');
  }
  await request(branch, '/demo-payments/shift', { method: 'POST', body: { action: 'open' } });
  return settings;
}

test('only the two authorized demo branches expose payment routes and capability', async (t) => {
  const { request, workspace } = await setup(t);
  for (const branch of [demoWash, demoService]) {
    assert.deepEqual((await request(branch, '/state')).demoPayments, { enabled: true, canConfigure: true });
    assert.deepEqual((await request(branch, '/state', { role: 'manager' })).demoPayments, { enabled: true, canConfigure: false });
    await request(branch, '/demo-payments', { role: '', expected: 401 });
    await request(branch, '/demo-payments', { role: 'manager', method: 'PATCH', body: {}, expected: 403 });
    await request(branch, '/demo-payments/check', { role: 'manager', method: 'POST', body: {}, expected: 403 });
    await request(branch, '/demo-payments/shift', { role: 'manager', method: 'POST', body: {}, expected: 403 });
  }
  assert.equal((await request(demoService, '/state', { role: 'staff' })).demoPayments, undefined);
  await request(demoService, '/demo-payments', { role: 'staff', expected: 403 });
  await request(demoService, '/demo-payments', { slug: otherTenant.slug, expected: 404 });
  for (const branch of [otherService, unlistedService]) {
    assert.equal((await request(branch, '/state')).demoPayments, undefined);
    await request(branch, '/demo-payments', { expected: 404 });
    await request(branch, '/demo-payments', { method: 'PATCH', body: {}, expected: 404 });
    assert.equal(workspace(branch).db.prepare("SELECT count(*) AS count FROM sqlite_schema WHERE name LIKE 'demo_tender_%'").get().count, 0);
  }
  const credential = 'emulator-credential-fixture';
  const settings = await configure(request, demoWash, credential);
  assert.ok(settings.providers.kkt.secretMask);
  assert.doesNotMatch(JSON.stringify(settings), /encryptedCredential|emulator-credential-fixture/);
  const saved = workspace(demoWash).db.prepare('SELECT document FROM demo_tender_settings').get().document;
  assert.doesNotMatch(saved, /emulator-credential-fixture/);
  assert.equal((await request(demoService, '/demo-payments')).providers.kkt.enabled, false);
});

test('production retires simulated payments and keeps previously started operations recoverable', async (t) => {
  const { request, workspace, enterProduction } = await setup(t, { withPlugins: true });
  const branch = demoService;
  await configure(request, branch);
  const order = seedOrder(workspace(branch), 'service', randomUUID());
  const requestId = randomUUID();
  const operationPath = '/demo-payments/operations';
  const body = { orderId: order.id, requestId, method: 'sbp', amount: 100 };
  const simulated = await request(branch, operationPath, { method: 'POST', body });
  assert.equal(simulated.operation.bankStatus, 'waiting');

  enterProduction();
  const state = await request(branch, '/state');
  assert.equal(state.demoPayments.enabled, false);
  const overview = await request(branch, '/branch-plugins');
  assert.equal(overview.emulator, false);
  assert.equal(overview.archivedPayments, true);
  await request(branch, '/demo-payments', { method: 'PATCH', body: {}, expected: 409 });
  await request(branch, '/demo-payments/shift', { method: 'POST', body: { action: 'open' }, expected: 409 });
  await request(branch, operationPath, { method: 'POST', body: { ...body, requestId: randomUUID() }, expected: 409 });
  const replay = await request(branch, operationPath, { method: 'POST', body });
  assert.equal(replay.operation.id, simulated.operation.id);
  const recovered = await request(branch, `${operationPath}/${simulated.operation.id}`, {
    method: 'POST', body: { action: 'confirm' },
  });
  assert.equal(recovered.operation.status, 'confirmed');
  assert.equal(recovered.order.paid, 100);
  const reconciled = await request(branch, '/demo-payments/shift', { method: 'POST', body: { action: 'close' } });
  assert.equal(reconciled.shift.open, false);
});

test('both demo checkout routes close prepaid orders once and preserve the original payments through receipt retry', async (t) => {
  const { request, workspace } = await setup(t);
  for (const branch of [demoWash, demoService]) {
    await configure(request, branch);
    const seed = () => seedOrder(workspace(branch), branch.enterprise, randomUUID(), {
      items: [{ id: randomUUID(), name: 'Тестовая услуга', kind: 'service', quantity: 1, price: 1000, approval: 'approved' }],
      vin: '',
    });
    const operate = (orderId, input, expected = 200) => request(branch, '/demo-payments/operations', {
      method: 'POST', role: 'manager', expected, body: { orderId, requestId: randomUUID(), ...input },
    });
    const advance = (operationId, action) => request(branch, `/demo-payments/operations/${operationId}`, {
      method: 'POST', role: 'manager', body: { action },
    });
    const getState = (id) => request(branch, `/demo-payments?orderId=${id}`);

    const partial = seed();
    const first = await operate(partial.id, { kind: 'prepayment', amount: 250.25, method: 'cash', expectedUpdatedAt: partial.updatedAt });
    assert.equal(first.order.paid, 250.25);
    assert.equal(first.order.status, 'ready');
    assert.equal(first.receipt.calculationMethodCode, 2);
    const before = (await getState(partial.id)).settlement;
    assert.equal(before.prepaidKopecks, 25_025);
    assert.equal(before.balanceKopecks, 74_975);
    assert.equal(before.finalReceipt, null);
    const legacy = await request(branch, `/orders/${partial.id}/payments`, { method: 'POST', expected: 409, body: {
      enterprise: branch.enterprise, method: 'cash', amount: 749.75, requestId: randomUUID(),
    } });
    assert.equal(legacy.code, 'DEMO_SETTLEMENT_REQUIRED');
    const legacyClose = await request(branch, `/orders/${partial.id}`, { method: 'PATCH', expected: 409, body: {
      enterprise: branch.enterprise, status: 'delivered', expectedUpdatedAt: first.order.updatedAt,
    } });
    assert.equal(legacyClose.code, 'DEMO_SETTLEMENT_REQUIRED');
    const finalInput = { kind: 'settlement', amount: 749.75, method: 'sbp', fault: 'kkt-offline',
      requestId: randomUUID(), expectedUpdatedAt: first.order.updatedAt };
    const queued = await operate(partial.id, finalInput);
    assert.equal(queued.operation.bankStatus, 'waiting');
    assert.equal((await operate(partial.id, finalInput)).operation.id, queued.operation.id);
    const settled = await advance(queued.operation.id, 'confirm');
    assert.equal(settled.order.status, 'delivered');
    assert.equal(settled.order.paid, 1000);
    assert.equal(settled.order.payments.length, 2);
    assert.equal(settled.receipt.status, 'pending');
    assert.equal(settled.receipt.amountKopecks, 100_000);
    assert.equal(settled.receipt.prepaidKopecks, 25_025);
    assert.equal(settled.receipt.paymentKopecks, 74_975);
    assert.equal(settled.receipt.calculationMethodCode, 4);
    const issued = await advance(queued.operation.id, 'retryReceipt');
    assert.equal(issued.receipt.id, settled.receipt.id);
    assert.equal(issued.receipt.status, 'issued');
    assert.equal(issued.order.payments.length, 2);
    assert.equal((await operate(partial.id, finalInput)).receipt.id, issued.receipt.id);
    const partialState = await getState(partial.id);
    assert.equal(partialState.reconciliation.ledgerKopecks, 100_000);
    assert.equal(partialState.reconciliation.fiscalKopecks, 100_000);
    assert.equal(partialState.reconciliation.ledgerMismatches, 0);

    const full = seed();
    const paid = await operate(full.id, { kind: 'prepayment', method: 'card', amount: 1000 });
    assert.equal(paid.order.status, 'ready');
    assert.equal(paid.receipt.calculationMethodCode, 1);
    const closed = await operate(full.id, { kind: 'settlement', amount: 0, expectedUpdatedAt: paid.order.updatedAt });
    assert.equal(closed.order.status, 'delivered');
    assert.equal(closed.order.payments.length, 1);
    assert.equal(closed.receipt.prepaidKopecks, 100_000);
    assert.equal(closed.receipt.paymentKopecks, 0);
    assert.equal(closed.receipt.status, 'issued');
    assert.equal((await getState(full.id)).reconciliation.fiscalKopecks, 100_000);
  }
});

test('demo payments follow native lifecycle, isolate ledger and reject competing payment changes', async (t) => {
  const { request, workspace } = await setup(t);
  const orderId = randomUUID();
  seedOrder(workspace(demoWash), 'wash', orderId);
  seedOrder(workspace(demoService), 'service', orderId);
  await configure(request, demoWash);
  await configure(request, demoService);
  async function operate(branch, body, expected) {
    return request(branch, '/demo-payments/operations', { role: 'manager', method: 'POST',
      body: { orderId, requestId: randomUUID(), ...body }, expected });
  }
  const cash = await operate(demoWash, { method: 'cash', amount: 300, expectedUpdatedAt: updatedAt,
    splitPart: 'first', expectedBalanceKopecks: 100_000 });
  assert.equal(cash.order.paid, 300);
  assert.equal(cash.order.status, 'ready');
  const second = { method: 'sbp', amount: 700, requestId: randomUUID(), expectedUpdatedAt: cash.order.updatedAt,
    splitPart: 'remainder', splitFrom: cash.operation.nativeLedgerId, expectedBalanceKopecks: 70_000 };
  const sbp = await operate(demoWash, second);
  assert.equal(sbp.operation.bankStatus, 'waiting');
  assert.equal((await operate(demoWash, second)).operation.id, sbp.operation.id);
  await request(demoWash, `/orders/${orderId}/payments`, { method: 'POST', expected: 409, body: {
    enterprise: 'wash', method: 'cash', amount: 700, requestId: randomUUID(),
  } });
  const completed = await request(demoWash, `/demo-payments/operations/${sbp.operation.id}`, {
    role: 'manager', method: 'POST', body: { action: 'confirm' },
  });
  assert.equal(completed.order.paid, 1000);
  assert.equal(completed.order.status, 'delivered');
  assert.equal(completed.order.payments.length, 2);
  const washCorrection = await request(demoWash, `/orders/${orderId}/payments/${cash.operation.nativeLedgerId}`, {
    method: 'PATCH', expected: 409, body: { enterprise: 'wash', method: 'card', expectedUpdatedAt: completed.order.updatedAt },
  });
  assert.equal(washCorrection.code, 'DEMO_PAYMENT_MANAGED');
  const refund = await operate(demoWash, { kind: 'refund', amount: 100, method: 'cash', originalPaymentId: cash.operation.nativeLedgerId });
  assert.equal(refund.order.paid, 900);
  assert.equal(refund.order.status, 'delivered');
  assert.equal(refund.order.refunds[0].paymentId, cash.operation.nativeLedgerId);
  assert.equal(refund.receipt.status, 'issued');
  assert.equal((await request(demoService, `/demo-payments?orderId=${orderId}`)).operations.length, 0);
  await request(demoService, `/demo-payments/operations/${sbp.operation.id}`, {
    method: 'POST', body: { action: 'check' }, expected: 404,
  });
  const card = await operate(demoService, { method: 'card', amount: 1000, fault: 'kkt-offline', expectedUpdatedAt: updatedAt });
  assert.equal(card.order.status, 'ready');
  assert.equal(card.order.paid, 1000);
  assert.equal(card.receipt.status, 'pending');
  const manualRefund = await request(demoService, `/orders/${orderId}/refunds`, {
    method: 'POST', expected: 409, body: { enterprise: 'service', amount: 5, paymentId: card.operation.nativeLedgerId,
      requestId: randomUUID(), reason: 'Проверка' },
  });
  assert.equal(manualRefund.code, 'DEMO_PAYMENT_MANAGED');
  await request(demoService, '/demo-payments/shift', { method: 'POST', body: { action: 'close' }, expected: 409 });
  const retry = await request(demoService, `/demo-payments/operations/${card.operation.id}`, {
    method: 'POST', body: { action: 'retryReceipt' },
  });
  assert.equal(retry.receipt.status, 'issued');
  assert.equal(retry.order.payments.length, 1);
  const settled = await request(demoService, '/demo-payments/shift', { method: 'POST', body: { action: 'close' } });
  assert.equal(settled.shift.open, false);
  assert.equal(settled.reconciliation.ledgerKopecks, 100_000);
  assert.equal(settled.reconciliation.fiscalKopecks, 100_000);
});

test('branch plugins toggle independently and recover existing operations in both demo branches', async (t) => {
  const { request, workspace, branchPlugins } = await setup(t, { withPlugins: true });
  const allKeys = ['camera_monitoring', 'fiscal_receipts', 'sbp'];
  const ownerPost = (branch, path, body, expected = 200) => request(branch, path, { method: 'POST', body, expected });
  const toggle = (branch, key, enabled, expected = 200, role = 'owner') => expected === 200
    ? branchPlugins.setEnabled({ tenantId: branch.tenantId, branchId: branch.id }, key, enabled, 'platform-owner',
      workspace(branch).branchPluginProviderStates({ emulator: branch === demoWash || branch === demoService }))
    : request(branch, `/plugins/${key}`, { method: 'PATCH', body: { enabled }, expected, role });
  const list = async (branch) => Object.fromEntries((await request(branch, '/plugins')).plugins.map((plugin) => [plugin.key, plugin]));
  const muted = await list(otherService);
  assert.ok(allKeys.every((key) => muted[key].status === 'unavailable'));
  await toggle(otherService, 'camera_monitoring', true, 403);
  const realScope = { tenantId: otherService.tenantId, branchId: otherService.id };
  branchPlugins.setAvailability(realScope, 'fiscal_receipts', true, 'platform-owner');
  await toggle(otherService, 'fiscal_receipts', true);
  const manual = await ownerPost(otherService, '/branch-plugins/fiscal_receipts/check', {});
  assert.equal(manual.emulator, false);
  assert.equal(manual.plugins.fiscal_receipts.status, 'needs_setup');
  assert.ok(manual.plugins.fiscal_receipts.lastCheckedAt);
  const real = seedOrder(workspace(otherService), 'service', randomUUID());
  const booked = await ownerPost(otherService, `/orders/${real.id}/payments`, { enterprise: 'service',
    method: 'cash', amount: 10, requestId: randomUUID() }, 201);
  assert.equal(booked.paid, 10);

  for (const branch of [demoWash, demoService]) {
    const neighbor = branch === demoWash ? demoService : demoWash;
    const previousNeighbor = await list(neighbor);
    const scope = { tenantId: branch.tenantId, branchId: branch.id };
    await configure(request, branch);
    await toggle(branch, 'camera_monitoring', false, 403, 'manager');
    assert.equal((await request(branch, '/branch-plugins', { role: 'manager' })).canConfigure, true);
    const current = workspace(branch);
    const entry = { name: `Тестовый пост ${randomUUID()}` };
    if (branch.enterprise === 'wash') current.saveWashBoxes({ boxes: [...current.washBoxes(), entry] }, 'platform-owner');
    else {
      const { revision, posts } = current.servicePosts();
      current.saveServicePosts({ revision, posts: [...posts, entry] }, 'platform-owner');
    }
    const { bays } = await request(branch, '/state');
    const bayId = bays.find(({ name }) => name === entry.name).id;
    const cameraConfig = { teamId: 'SOLVE-DEMO', region: 'europe', gateChannelId: 'gate-anpr',
      mappings: [{ bayId, channelId: 'cam-1', plateSource: 'gate-anpr' }] };
    const camera = '/branch-plugins/camera_monitoring';
    await request(branch, camera, { method: 'PATCH', body: { config: cameraConfig } });
    await ownerPost(branch, `${camera}/check`, {});
    const initial = await list(branch);
    assert.ok(allKeys.every((key) => initial[key].status === 'ready'), JSON.stringify(initial));
    assert.equal(Object.hasOwn(initial, 'marketing'), false);
    await request(branch, '/branch-plugins/marketing', { expected: 404 });
    for (const key of allKeys) {
      await toggle(branch, key, false);
      const after = await list(branch);
      assert.equal(after[key].status, 'disabled');
      assert.ok(allKeys.filter((item) => item !== key).every((item) => after[item].status === 'ready'));
      await toggle(branch, key, true);
      assert.equal((await list(branch))[key].status, 'ready');
    }
    const active = seedOrder(workspace(branch), branch.enterprise, randomUUID(), { bayId, status: 'in_progress', plate: 'О777ОО 77' });
    const seen = (type, extra = {}) => ownerPost(branch, `${camera}/events`, { eventId: randomUUID(), bayId, type, ...extra });
    await seen('entry');
    await seen('plate', { plate: 'А123ВС 77' });
    const cameraShift = await request(branch, `${camera}?view=shift`, { role: 'manager' });
    assert.equal(cameraShift.facts[0].comparison, 'plate_mismatch');
    assert.equal(cameraShift.facts[0].orders[0].id, active.id);
    assert.equal(cameraShift.config, undefined);
    assert.equal((await seen('video-lost')).facts[0].occupancy, 'unknown');
    await seen('video-restored');
    assert.equal((await seen('exit')).facts[0].occupancy, 'free');
    await toggle(branch, 'camera_monitoring', false);
    await request(branch, `${camera}?view=shift`, { role: 'manager', expected: 403 });
    const noEvent = await ownerPost(branch, `${camera}/events`, { eventId: randomUUID(), bayId, type: 'entry' }, 403);
    assert.equal(noEvent.code, 'BRANCH_PLUGIN_DISABLED');
    await toggle(branch, 'camera_monitoring', true);
    assert.equal((await request(branch, camera)).config.teamId, 'SOLVE-DEMO');

    const order = seedOrder(workspace(branch), branch.enterprise, randomUUID());
    const newOrder = seedOrder(workspace(branch), branch.enterprise, randomUUID());
    const begin = (method, fault = '', expected = 200, orderId = order.id) => ownerPost(branch, '/demo-payments/operations', {
      orderId, method, amount: 100, fault, requestId: randomUUID(),
    }, expected);
    const advance = (operationId, action) => ownerPost(branch, `/demo-payments/operations/${operationId}`, { action });
    const sbp = await begin('sbp', 'kkt-offline');
    await toggle(branch, 'sbp', false);
    const denied = await begin('sbp', '', 403, newOrder.id);
    assert.match(denied.code, /(?:DEMO_PAYMENT_METHOD_DISABLED|BRANCH_PLUGIN_DISABLED)/);
    const paid = await advance(sbp.operation.id, 'confirm');
    assert.equal(paid.receipt.status, 'pending');
    await toggle(branch, 'fiscal_receipts', false);
    branchPlugins.setAvailability(scope, 'fiscal_receipts', false, 'platform-owner');
    assert.equal((await list(branch)).fiscal_receipts.status, 'unavailable');
    assert.equal((await request(branch, '/branch-plugins')).fiscalRecovery, true);
    await ownerPost(branch, '/demo-payments/check', { provider: 'kkt' });
    const restored = await advance(sbp.operation.id, 'retryReceipt');
    assert.equal(restored.receipt.status, 'issued');
    assert.equal(restored.receipt.id, paid.receipt.id);
    assert.equal(restored.order.payments.length, 1);
    const disabledCard = await begin('card', '', 403, newOrder.id);
    assert.match(disabledCard.code, /(?:DEMO_PAYMENT_PLUGIN_DISABLED|BRANCH_PLUGIN_UNAVAILABLE)/);
    await toggle(branch, 'sbp', true);
    branchPlugins.setAvailability(scope, 'fiscal_receipts', true, 'platform-owner');
    await toggle(branch, 'fiscal_receipts', true);
    assert.deepEqual(await list(neighbor), previousNeighbor);
  }
});
