import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';
import { RequestError } from './orders.mjs';
import { createPlatformRouter } from './platform-router.mjs';
import { createRequestLimiter } from './request-limits.mjs';
import { staffSmsMessage } from './staff-sms-message.mjs';

const tenant = { id: 'wash-sms-test', slug: 'wash-sms-test', status: 'active' };
const branchId = '4eed84ef-0354-46e3-9fd9-9cda07015f66';
const disabledBranchId = 'aaaabbbb-cccc-4ddd-8eee-ffffffffff00';
const phone = '+79000000001';

function fixture(t, enterprise = 'wash') {
  const branch = { id: branchId, tenantId: tenant.id, enterprise, status: 'active' };
  const disabledBranch = { ...branch, id: disabledBranchId };
  const workspace = createWorkspace(':memory:', { branchEnterprise: enterprise });
  const db = new DatabaseSync(':memory:');
  t.after(() => { workspace.close(); db.close(); });
  const save = workspace.db.prepare(`INSERT INTO catalog (enterprise, type, id, document)
    VALUES (?, 'employees', ?, ?) ON CONFLICT(enterprise, type, id) DO UPDATE SET document = excluded.document`);
  const employee = (id, fields = {}) => save.run(enterprise === 'detailing' ? 'service' : enterprise,
    id, JSON.stringify({ id, name: id, phone, ...fields }));
  let now = Date.now();
  let role = 'owner';
  let ready = true;
  let accept = async () => ({ id: 'new-message' });
  const messages = [];
  const deliveryChecks = [];
  const deliveryResults = new Map();
  const router = createPlatformRouter({
    identity: {
      resolve: (_request, slug) => slug === tenant.slug ? { status: 'active', tenant, role } : { status: 'no_access' },
      session: () => ({ user: { id: 'staff-operator' } }),
    },
    billing: { access: () => ({ canRead: true, canWrite: true }) },
    workspaces: {
      forUser: (_tenantId, branchId) => [branch, disabledBranch].find(item => item.id === branchId),
      withWorkspace: (_branch, callback) => callback(workspace),
      staffSmsAlias: () => 'code42',
    },
    requestLimits: createRequestLimiter(db, { clock: () => now }),
    washStaffSms: {
      enabled: id => id === branch.id,
      ready: async id => ready && id === branch.id,
      sendSms({ beforeSend, ...input }) { beforeSend?.(); messages.push(input); return accept(input); },
      async deliveryStatus(branchId, campaignId) {
        assert.equal(branchId, branch.id);
        deliveryChecks.push(campaignId);
        return deliveryResults.get(campaignId) ?? null;
      },
    },
  });
  async function call(id, method = 'POST', body = {}, scope = branch, search = '') {
    const request = Object.assign(Readable.from(method === 'GET' ? [] : [Buffer.from(JSON.stringify(body))]), {
      method, headers: { 'content-type': 'application/json' },
    });
    const url = new URL(`/api/t/${tenant.slug}/b/${scope.id}/staff-access/${id}${search}`, 'http://localhost');
    let data;
    await router(request, { writeHead() {}, end(content) { data = JSON.parse(content); } }, url);
    return data;
  }
  return {
    workspace, call, employee, messages, disabledBranch, deliveryChecks, deliveryResults,
    status: id => call(id, 'GET', {}, branch, '?delivery=1'),
    afterCooldown: () => { now += 60_001; },
    setReady: value => { ready = value; },
    setRole: value => { role = value; },
    setGateway: value => { accept = value; },
  };
}

async function checkPasswordManagement(t, enterprise) {
  const { workspace, call, employee, messages, disabledBranch, setRole, setGateway, setReady, afterCooldown } = fixture(t, enterprise);
  employee('performer', { phone: '8 (900) 000-00-01' });
  assert.deepEqual(await call('performer', 'GET'), { configured: false, smsAvailable: true });
  assert.deepEqual(await call('performer', 'GET', {}, disabledBranch), { configured: false });
  await assert.rejects(call('performer', 'POST', {}, disabledBranch), { code: 'WASH_STAFF_SMS_UNAVAILABLE' });
  await assert.rejects(call('performer', 'POST', { phone: '+79000000002' }), { status: 400 });
  await assert.rejects(call('performer', 'POST', { pin: '012345' }), { status: 400 });
  setRole('receptionist');
  await assert.rejects(call('performer'), { status: 403 });
  setRole('manager');
  assert.equal(messages.length, 0);

  const manualPin = '012345';
  const signIn = pin => workspace.loginWashStaff({ phone, pin, clientIp: '192.0.2.3' });
  assert.deepEqual(await call('performer', 'PATCH', { pin: manualPin }), { configured: true });
  assert.deepEqual(await call('performer', 'GET'), { configured: true, smsAvailable: true });
  const manual = await signIn(manualPin);

  const issued = await call('performer');
  assert.equal(issued.configured, true);
  assert.equal(issued.smsAvailable, true);
  assert.equal(issued.sent, true);
  assert.equal(issued.smsDeliveryPending, true);
  assert.equal(issued.smsDeliveryStatus, undefined);
  assert.equal(messages[0].phone, phone);
  const initialPin = /\nПароль: ([0-9]{6})\n/.exec(messages[0].text)?.[1];
  assert.equal(initialPin?.length, 6);
  assert.equal(messages[0].text, `Solve\nЛогин: ${phone}\nПароль: ${initialPin}\nhttps://solveerp.ru/~code42`);
  assert.ok(messages[0].text.length <= 70);
  assert.equal(workspace.resolveWashStaffSession(manual.token), null);
  const initial = await signIn(initialPin);

  await assert.rejects(call('performer'), { status: 429 });
  assert.equal((await call('performer', 'GET')).smsAvailable, true);
  employee('pending', { phone: '+79000000002' });
  await assert.rejects(call('pending'), { status: 429 });
  assert.equal(messages.length, 1);
  assert.equal(workspace.resolveWashStaffSession(initial.token).employeeId, 'performer');

  afterCooldown();
  setGateway(async () => { throw new RequestError(502, 'Нет подтверждения приёма SMS.', 'SMS4B_SEND_UNCERTAIN'); });
  await assert.rejects(call('performer'), { code: 'SMS4B_SEND_UNCERTAIN' });
  assert.equal(workspace.resolveWashStaffSession(initial.token).employeeId, 'performer');
  assert.equal((await signIn(initialPin)).employeeId, 'performer');
  assert.equal(messages.length, 2);

  afterCooldown();
  setGateway(async () => ({ id: 'resent-message' }));
  const resent = await call('performer');
  assert.equal(resent.sent, true);
  assert.equal(resent.smsDeliveryStatus, undefined);
  assert.equal(messages.length, 3);
  assert.equal(messages[2].phone, phone);
  const resentPin = /\nПароль: ([0-9]{6})\n/.exec(messages[2].text)?.[1];
  assert.match(resentPin, /^[0-9]{6}$/);
  assert.equal(workspace.resolveWashStaffSession(initial.token), null);
  const resentSession = await signIn(resentPin);

  afterCooldown();
  await assert.rejects(call('performer'), { status: 429 });
  assert.equal(messages.length, 3);
  assert.equal(workspace.resolveWashStaffSession(resentSession.token).employeeId, 'performer');
  const replacement = resentPin === manualPin ? '012346' : manualPin;
  assert.deepEqual(await call('performer', 'PATCH', { pin: replacement }), { configured: true });
  assert.equal(workspace.resolveWashStaffSession(resentSession.token), null);
  const session = await signIn(replacement);
  assert.deepEqual(await call('performer', 'PATCH', { pin: null }), { configured: false });
  assert.equal(workspace.resolveWashStaffSession(session.token), null);
  assert.equal(messages.length, 3);

  setGateway(async () => { throw new RequestError(502, 'Нет подтверждения приёма SMS.', 'SMS4B_SEND_UNCERTAIN'); });
  await assert.rejects(call('pending'), { code: 'SMS4B_SEND_UNCERTAIN' });
  assert.deepEqual(await call('pending', 'GET'), { configured: false, smsAvailable: true });
  setReady(false);
  assert.deepEqual(await call('pending', 'GET'), { configured: false });
  assert.deepEqual(await call('pending', 'PATCH', { pin: '093827' }), { configured: true });
}

for (const enterprise of ['wash', 'detailing']) {
  test(`${enterprise}: manager manually sets and resends a password within limits, then disables access`,
    (t) => checkPasswordManagement(t, enterprise));
}

test('only a terminal SMS failure has a delivery badge and the badge belongs to the current PIN', async (t) => {
  const { call, employee, status, deliveryResults, deliveryChecks, afterCooldown, setGateway } = fixture(t);
  employee('performer');
  assert.deepEqual(await status('performer'), {});

  const first = await call('performer');
  assert.deepEqual(first, { configured: true, smsAvailable: true, sent: true, smsDeliveryPending: true });
  deliveryResults.set('new-message', 'unavailable');
  assert.deepEqual(await status('performer'), {});
  assert.deepEqual(await call('performer', 'GET'), { configured: true, smsAvailable: true });
  assert.deepEqual(deliveryChecks, ['new-message']);

  afterCooldown();
  setGateway(async () => ({ id: 'failed-message' }));
  assert.equal((await call('performer')).smsDeliveryPending, true);
  deliveryResults.set('failed-message', 'undelivered');
  assert.deepEqual(await status('performer'), { smsDeliveryStatus: 'undelivered' });
  assert.deepEqual(await status('performer'), { smsDeliveryStatus: 'undelivered' });
  assert.deepEqual(await call('performer', 'GET'), {
    configured: true, smsAvailable: true, smsDeliveryStatus: 'undelivered',
  });
  assert.deepEqual(deliveryChecks, ['new-message', 'failed-message']);

  await call('performer', 'PATCH', { pin: '012345' });
  assert.deepEqual(await status('performer'), {});
  assert.deepEqual(await call('performer', 'GET'), { configured: true, smsAvailable: true });
});

test('Russian login SMS fits a single Unicode segment and preserves a maximum-length international login', () => {
  const intl = '+123456789012345';
  const message = staffSmsMessage('code42', intl, '123456');
  assert.equal(message, `Solve\nЛогин:${intl}\nПароль:123456\nhttps://solveerp.ru/~code42`);
  assert.equal(message.length, 70);
});

test('SMS password checks current role, eligibility and employee data before activation', async (t) => {
  const { workspace, call, employee, messages, setRole, setGateway, afterCooldown } = fixture(t);
  employee('performer');
  employee('duplicate');
  employee('dismissed', { dismissedAt: '2025-01-01' });
  employee('missing-phone', { phone: '' });
  await assert.rejects(call('performer'), { code: 'WASH_STAFF_PHONE_DUPLICATE' });
  await assert.rejects(call('dismissed'), { code: 'WASH_STAFF_PHONE_REQUIRED' });
  await assert.rejects(call('missing-phone'), { code: 'WASH_STAFF_PHONE_REQUIRED' });
  assert.equal(messages.length, 0);
  employee('duplicate', { phone: '+79000000002' });
  setGateway(async () => {
    setRole('receptionist');
    return { id: 'revoked-manager' };
  });
  await assert.rejects(call('performer'), { status: 403 });
  assert.equal(workspace.washStaffAccess('performer').configured, false);

  afterCooldown();
  setRole('owner');
  const newPhone = '+79000000003';
  setGateway(async () => {
    employee('performer', { phone: newPhone });
    await workspace.setWashStaffPin('performer', '123456');
    return { id: 'changed-employee' };
  });
  await assert.rejects(call('performer'), { code: 'WASH_STAFF_ACCESS_CHANGED' });
  assert.equal(messages[1].phone, phone);
  assert.equal((await workspace.loginWashStaff({ phone: newPhone, pin: '123456', clientIp: '192.0.2.3' })).employeeId, 'performer');
});
