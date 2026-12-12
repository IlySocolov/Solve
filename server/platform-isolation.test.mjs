import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const email = 'admin@integration.example';
const password = 'Local integration fixture passphrase';
const localPin = '1593';
const tempPrefix = 'carwash-isolation-';
const branchPluginKeys = ['camera_monitoring', 'fiscal_receipts', 'sbp', 'telephony', 'messenger', 'website_leads', 'dashboard'];

async function startServer(t, sharedDirectory, environment = {}) {
  const tempRoot = resolve(tmpdir());
  const dataDirectory = sharedDirectory ?? await mkdtemp(join(tempRoot, tempPrefix));
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: {
      ...process.env,
      PORT: '0',
      CRM_MODE: 'local',
      CRM_PUBLIC_ORIGIN: '',
      CRM_DATA_DIR: dataDirectory,
      CRM_PLATFORM_DB_PATH: join(dataDirectory, 'platform.sqlite'),
      CRM_DB_PATH: join(dataDirectory, 'legacy.sqlite'),
      CRM_BACKUP_DIR: '',
      CRM_PLATFORM_ADMIN_EMAIL: email,
      CRM_PLATFORM_ADMIN_PASSWORD: password,
      CRM_PLATFORM_ADMIN_TOTP_SECRET: '',
      CRM_PLATFORM_TOTP_KEY: '',
      CRM_PLATFORM_REQUIRE_TOTP: '0',
      CRM_PUSH_VAPID_PUBLIC_KEY: '',
      CRM_PUSH_VAPID_PRIVATE_KEY: '',
      CRM_SERVICE_LOGIN: 'integration-local',
      CRM_SERVICE_PASSWORD: password,
      CRM_SERVICE_PIN: localPin,
      CRM_SMTP_HOST: '',
      CRM_PDF_FONT_PATH: '',
      CRM_WASH_AUTOMATIC_PAYROLL_ONLY_BRANCH_IDS: '',
      ...environment,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = once(child, 'close').catch(() => {});
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
    if (sharedDirectory) return;
    const target = resolve(dataDirectory);
    assert.equal(dirname(target), tempRoot);
    assert.ok(basename(target).startsWith(tempPrefix));
    await rm(target, { recursive: true, force: true });
  });

  let diagnostics = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { diagnostics += chunk; });
  const origin = await new Promise((ready, reject) => {
    let stdout = '';
    const timeout = setTimeout(() => reject(new Error(`Server startup timed out. ${diagnostics}`)), 10_000);
    child.on('close', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Server exited (${code}). ${diagnostics}`));
    });
    child.once('error', reject);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      const address = /http:\/\/127\.0\.0\.1:\d+/.exec(stdout)?.[0];
      if (!address) return;
      clearTimeout(timeout);
      ready(address);
    });
  });

  function as(cookie = '') {
    return async (path, { method = 'GET', body, form, status = 200, stream = false, headers } = {}) => {
      const response = await fetch(origin + path, {
        method,
        headers: {
          ...(cookie ? { Cookie: cookie } : {}),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json', Origin: origin }),
          ...(form === undefined ? {} : { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin }),
          ...headers,
        },
        body: form === undefined ? body === undefined ? undefined : JSON.stringify(body) : new URLSearchParams(form),
        signal: AbortSignal.timeout(10_000),
      });
      const type = response.headers.get('content-type');
      if (stream) {
        assert.equal(response.status, status);
        assert.match(type, /^text\/event-stream/);
        return response.body.pipeThrough(new TextDecoderStream()).getReader();
      }
      const data = type?.includes('application/json') ? await response.json() : Buffer.from(await response.arrayBuffer());
      const result = Buffer.isBuffer(data) ? type : JSON.stringify(data);
      assert.equal(response.status, status, `${method} ${path}: ${result}. ${diagnostics}`);
      return { data, cookie: response.headers.get('set-cookie')?.split(';')[0], type, headers: response.headers };
    };
  }
  as.startPeer = (peerTest, environment) => startServer(peerTest, dataDirectory, environment);
  as.dataDirectory = dataDirectory;
  return as;
}

function restoreLegacyMembership(as, tenantId, userId, role) {
  const fixture = new DatabaseSync(join(as.dataDirectory, 'platform.sqlite'));
  try {
    assert.equal(fixture.prepare('UPDATE platform_memberships SET role = ? WHERE tenant_id = ? AND user_id = ?')
      .run(role, tenantId, userId).changes, 1);
  } finally {
    fixture.close();
  }
}

async function readFeed(reader, type = 'notices') {
  let event = '';
  while (!event.includes('\n\n')) {
    const { value, done } = await reader.read();
    assert.equal(done, false, 'The notification stream closed before sending a feed.');
    event += value;
  }
  assert.ok(event.split('\n').includes(`event: ${type}`));
  return JSON.parse(event.split('\n').find((line) => line.startsWith('data: ')).slice(6));
}

async function createWashClass(api, base) {
  const { data: initial } = await api(base + '/state');
  assert.deepEqual(initial.vehicleCategories, []);
  const { data: { vehicleCategories: [category] } } = await api(base + '/catalog/wash-setup', {
    method: 'PATCH', body: { enterprise: 'wash', action: 'class-add', version: initial.washSetup.version, name: 'Легковой' },
  });
  return category;
}

test('public auth and authenticated forms return timed rate errors over HTTP', { timeout: 20_000 }, async (t) => {
  const start = await startServer(t);
  const publicApi = start();
  const expectLimit = async (api, path, body, message, maximum) => {
    const { data, headers } = await api(path, { method: 'POST', body, status: 429 });
    assert.equal(data.code, 'RATE_LIMITED');
    assert.match(data.error, message);
    assert.equal(headers.get('retry-after'), String(data.retryAfter));
    assert.ok(data.retryAfter > 0 && data.retryAfter <= maximum);
  };

  const reset = '/api/tenant/password/start';
  const resetBody = { email: 'unknown@integration.example', realm: 'tenant' };
  for (let count = 0; count < 3; count++) {
    assert.deepEqual((await publicApi(reset, { method: 'POST', body: resetBody })).data, { ok: true });
  }
  await expectLimit(publicApi, reset, resetBody, /восстановление пароля/, 3600);

  const login = '/api/platform/login';
  const failedAccount = { email: 'unknown@integration.example', password };
  for (let count = 0; count < 8; count++) {
    await publicApi(login, { method: 'POST', body: failedAccount, status: 401 });
  }
  await expectLimit(publicApi, login, failedAccount, /попыток входа/, 900);
  const { cookie } = await publicApi(login, { method: 'POST', body: { email, password } });
  const admin = start(cookie);
  const invites = '/api/platform/team/invitations';
  const { data: invite } = await admin(invites, { method: 'POST', body: { email: 'new@integration.example', role: 'support' }, status: 201 });
  const accept = '/api/tenant/invitations/accept';
  const wrongInviteEmail = { token: invite.link.split('#')[1], email: 'another@integration.example', password };
  for (let count = 0; count < 8; count++) {
    await publicApi(accept, { method: 'POST', body: wrongInviteEmail, status: 400 });
  }
  await expectLimit(publicApi, accept, wrongInviteEmail, /принять приглашение/, 900);
  const companies = '/api/platform/companies';
  const { data: company } = await admin(companies, { method: 'POST', body: { name: 'Проверка', slug: 'verify-fields', status: 'suspended' }, status: 201 });
  const companyPath = `${companies}/${company.id}`;
  await admin(companyPath, { method: 'PATCH', body: { status: null }, status: 400 });
  await admin(companyPath, { method: 'PATCH', body: { billingEmail: false }, status: 400 });
  const { data: edited } = await admin(companyPath, { method: 'PATCH', body: { name: 'Новая карточка' } });
  assert.equal(edited.status, 'suspended');
  for (let count = 0; count < 85; count++) await admin(companies, { method: 'POST', body: {}, status: 400 });
  await expectLimit(admin, companies, {}, /действий подряд/, 60);
  assert.equal((await admin(companies)).data.length, 1);
  assert.deepEqual((await publicApi('/api/health')).data, { ok: true });
});

test('only the company owner can manage senior payroll in all branch types', { timeout: 20_000 }, async (t) => {
  const as = await startServer(t);
  const guest = as();
  const platform = as((await guest('/api/platform/login', { method: 'POST', body: { email, password } })).cookie);
  const slug = 'payroll-hierarchy';
  const { data: company } = await platform('/api/platform/companies', { method: 'POST', status: 201,
    body: { name: 'Иерархия', slug } });
  const platformPath = '/api/platform/companies/' + company.id;
  const { data: [service] } = await platform(platformPath + '/branches');
  const branch = async (enterprise) => (await platform(platformPath + '/branches', {
    method: 'POST', body: { name: enterprise, enterprise },
  })).data;
  const wash = await branch('wash');
  const detailing = await branch('detailing');
  const unassigned = await branch('service');
  const { data: { plan } } = await platform('/api/platform/plans', {
    method: 'POST', body: { code: slug, name: 'Тариф для проверки', amountKopecks: 25000, includedLocations: 5, includedUsers: 5 },
  });
  await platform('/api/platform/subscriptions', {
    method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 },
  });
  async function account(role, emailPrefix = role) {
    const { data: invite } = await platform(platformPath + '/invitations', { method: 'POST', status: 201,
      body: { role, email: `${emailPrefix}@payroll.example`,
        branchIds: role === 'owner' ? [] : ['administrator', 'receptionist'].includes(role) ? [service.id] : [service.id, wash.id, detailing.id] } });
    const { data: { user }, cookie } = await guest('/api/tenant/invitations/accept', { method: 'POST',
      body: { token: invite.link.split('#')[1], email: invite.email, password } });
    return { id: user.id, request: as(cookie) };
  }
  const owner = await account('owner');
  const manager = await account('manager');
  const administrator = await account('administrator');
  const branchApi = (target) => `/api/t/${slug}/b/${target.id}`;
  const calendarDay = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Europe/Moscow' }).format(new Date());
  const links = {};
  const fixtures = [];
  for (const target of [service, wash, detailing]) {
    const enterprise = target.enterprise === 'wash' ? 'wash' : 'service';
    const request = (account, path, method = 'GET', body, status = 200) =>
      account.request(branchApi(target) + path, { method, body: body && { enterprise, ...body }, status });
    const addScheme = async (name) => (await request(owner, '/staff-groups', 'POST', {
      kind: 'motivation', name, rules: [{ type: 'fixed', basis: 'bonus', trigger: 'confirmed', amount: 800 }],
    }, 201)).data;
    const seniorScheme = await addScheme('Общая схема');
    const juniorScheme = await addScheme('Схема мастера');
    const addEmployee = async (name, position, motivationId) => (await request(owner, '/catalog/employees', 'POST', {
      name, position, motivationId, compensation: { type: 'salary', amount: 10000 },
    }, 201)).data;
    const linked = await addEmployee('Управляющий на смене', 'Администратор', seniorScheme.id);
    const titled = await addEmployee('Второй руководитель', 'Управляющий', seniorScheme.id);
    const junior = await addEmployee('Мастер участка', 'Мастер', juniorScheme.id);
    links[target.id] = linked.id;
    fixtures.push({ request, linked, titled, junior, seniorScheme, juniorScheme, target });
  }

  const memberPath = `/api/t/${slug}/members/${manager.id}`;
  const teamPayrollPath = `/api/t/${slug}/staff-payroll`;
  const teamSchedulePath = `/api/t/${slug}/staff-schedule`;
  await guest(teamPayrollPath, { status: 401 });
  const { data: provisional } = await manager.request(teamPayrollPath);
  assert.ok(provisional.managers.every(({ name }) => name !== 'Второй руководитель'));
  const unlinked = provisional.managers.find(({ memberId }) => memberId === administrator.id);
  assert.equal(unlinked.role, 'administrator');
  assert.deepEqual(unlinked.branches.map(({ branchId, employeeId }) => [branchId, employeeId]), [[service.id, null]]);
  await administrator.request(teamPayrollPath, { status: 403 });
  const { data: beforeLink } = await owner.request(teamPayrollPath);
  assert.equal(beforeLink.canRecord, true);
  assert.deepEqual(beforeLink.managers.map(({ memberId }) => memberId), [manager.id]);
  assert.deepEqual(beforeLink.managers[0].branches.map(({ employeeId }) => employeeId), [null, null, null]);
  await manager.request(memberPath, { method: 'PATCH', body: { employeeLinks: {} }, status: 403 });
  await owner.request(memberPath, { method: 'PATCH', body: { employeeLinks: links } });
  await manager.request(branchApi(unassigned) + '/state', { status: 404 });

  for (const { request, linked, titled, junior, seniorScheme, juniorScheme, target } of fixtures) {
    const blocked = async (path, method, body) => {
      const { data } = await request(manager, path, method, body, 403);
      assert.equal(data.code, 'STAFF_SENIOR_PAYROLL_FORBIDDEN');
    };
    const { data: state } = await request(manager, '/state');
    assert.equal(state.canManageSeniorPayroll, false);
    assert.equal(state.employees.find(({ id }) => id === linked.id).payrollRestricted, true);
    assert.equal(state.employees.find(({ id }) => id === titled.id).payrollRestricted, true);
    assert.equal(state.employees.find(({ id }) => id === junior.id).payrollRestricted, undefined);
    assert.equal(state.staffGroups.find(({ id }) => id === seniorScheme.id).payrollRestricted, true);
    assert.deepEqual(state.staffGroups.find(({ id }) => id === seniorScheme.id).rules, []);
    assert.equal(state.employees.find(({ id }) => id === linked.id).compensation, undefined);

    const employeePath = '/catalog/employees/' + linked.id;
    const comp = { compensation: { type: 'salary', amount: 15000 } };
    await blocked(employeePath, 'PATCH', comp);
    await blocked(employeePath, 'PATCH', { motivationId: juniorScheme.id });
    await blocked(employeePath, 'PATCH', { position: 'Мастер' });
    await blocked(employeePath, 'PATCH', { dismissedAt: calendarDay });
    await blocked('/catalog/employees/' + titled.id, 'PATCH', { position: 'Администратор', ...comp });
    await blocked('/catalog/employees', 'POST', { name: 'Новый руководитель', position: 'Управляющий' });
    await blocked('/staff-groups/' + seniorScheme.id, 'PATCH', { name: 'Изменённая схема' });
    await blocked('/staff-groups/' + seniorScheme.id, 'DELETE');
    const accrued = { employeeId: linked.id, quantity: 1, rate: 800, ruleId: seniorScheme.rules[0].id, requestId: randomUUID() };
    await blocked('/employee-payouts/accruals', 'POST', accrued);
    const payout = { employeeId: linked.id, kind: 'salary', paidOn: calendarDay, amount: 800, requestId: randomUUID() };
    await blocked('/employee-payouts', 'POST', payout);
    await blocked('/employee-payouts/settle', 'POST', { employeeId: linked.id, expectedKopecks: 80000, requestId: randomUUID() });
    const inTeam = { memberId: manager.id, branchId: target.id, employeeId: linked.id };
    const firstTeamPayment = { ...inTeam, expectedKopecks: 80000, amountKopecks: 80000, requestId: randomUUID() };
    const recordAccrual = (requestId) => owner.request(teamSchedulePath, {
      method: 'POST', body: { ...accrued, ...inTeam, requestId, action: 'accrual' },
    });
    const directAccrual = await request(owner, '/employee-payouts/accruals', 'POST', accrued, 403);
    assert.equal(directAccrual.data.code, 'STAFF_MANAGER_TEAM_ONLY');
    await request(owner, '/employee-payouts', 'POST', payout, 403);
    await recordAccrual(accrued.requestId);
    const { data: recorded } = await owner.request(teamPayrollPath, { method: 'POST', body: firstTeamPayment, status: 201 });
    await blocked('/employee-payouts/' + recorded.id, 'PATCH', { void: true });
    await recordAccrual(randomUUID());
    async function teamBalance() {
      const { data: team } = await owner.request(teamPayrollPath);
      assert.equal(team.managers.length, 1);
      assert.equal(team.managers[0].branches.length, 3);
      return team.managers[0].branches.find(({ branchId }) => branchId === target.id);
    }
    const balanceBefore = await teamBalance();
    assert.deepEqual(balanceBefore, { branchId: target.id, branchName: target.name, employeeId: linked.id,
      accruedKopecks: 160000, paidKopecks: 80000, amountKopecks: 80000 });
    const ownerSettlement = { memberId: manager.id, branchId: target.id, employeeId: linked.id,
      expectedKopecks: 80000, amountKopecks: 30000, requestId: randomUUID() };
    const recordFromTeam = (account, body, status) => account.request(teamPayrollPath, { method: 'POST', body, status });
    await recordFromTeam(manager, { ...ownerSettlement, employeeKey: `member:${manager.id}` }, 404);
    await recordFromTeam(administrator, ownerSettlement, 403);
    await recordFromTeam(owner, { ...ownerSettlement, branchId: unassigned.id }, 404);
    await recordFromTeam(owner, { ...ownerSettlement, employeeId: junior.id }, 404);
    await recordFromTeam(owner, { ...ownerSettlement, amountKopecks: 80001 }, 400);
    const { data: outdated } = await recordFromTeam(owner, { ...ownerSettlement, expectedKopecks: 35000 }, 409);
    assert.equal(outdated.code, 'STAFF_PAYROLL_BALANCE_CHANGED');
    const [{ data: paymentFromTeam }, { data: retriedPayment }] = await Promise.all([
      recordFromTeam(owner, ownerSettlement, 201),
      recordFromTeam(owner, ownerSettlement, 201),
    ]);
    assert.equal(paymentFromTeam.amount, 300);
    assert.equal(retriedPayment.id, paymentFromTeam.id);
    assert.deepEqual(await teamBalance(), { ...balanceBefore, paidKopecks: 110000, amountKopecks: 50000 });
    await recordFromTeam(owner, { ...ownerSettlement, amountKopecks: 20000 }, 409);
    const { data: remainder } = await recordFromTeam(owner, {
      ...ownerSettlement, expectedKopecks: 50000, amountKopecks: 50000, requestId: randomUUID(),
    }, 201);
    assert.equal(remainder.amount, 500);
    assert.deepEqual(await teamBalance(), { ...balanceBefore, paidKopecks: 160000, amountKopecks: 0 });
    const { data: settledFromTeam } = await request(owner, '/state');
    assert.equal(settledFromTeam.employeePayouts.filter(({ id }) => id === paymentFromTeam.id).length, 1);

    await request(owner, employeePath, 'PATCH', comp, 403);
    await request(owner, '/staff-groups/' + seniorScheme.id, 'PATCH', { name: 'Схема руководителя' }, 403);
    await request(manager, '/staff-groups/' + juniorScheme.id, 'PATCH', { name: 'Схема мастера уточнена' });
    await request(manager, '/catalog/employees/' + junior.id, 'PATCH', comp);
    await request(manager, employeePath, 'PATCH', { name: 'Управляющий смены' });
    await request(manager, '/employee-payouts/accruals', 'POST', {
      ...accrued, employeeId: junior.id, ruleId: juniorScheme.rules[0].id, requestId: randomUUID(),
    }, 201);
    await request(manager, '/employee-payouts', 'POST', {
      ...payout, employeeId: junior.id, amount: 250, requestId: randomUUID(),
    }, 201);
    const balance = (await request(manager, '/state')).data.employeePayrollBalances.find(({ employeeId }) => employeeId === junior.id);
    assert.deepEqual(balance, { employeeId: junior.id, accruedKopecks: 80000, paidKopecks: 25000, amountKopecks: 55000 });
    const settlement = { employeeId: junior.id, expectedKopecks: balance.amountKopecks, requestId: randomUUID() };
    const stale = await request(manager, '/employee-payouts/settle', 'POST', { ...settlement, expectedKopecks: 80000 }, 409);
    assert.equal(stale.data.code, 'STAFF_PAYROLL_BALANCE_CHANGED');
    const employeeKey = `card:${target.id}:${junior.id}`;
    const subordinateSettlement = { ...settlement, branchId: target.id, employeeKey };
    const teamPayout = (body, status) => manager.request(teamPayrollPath, { method: 'POST', body, status });
    await teamPayout({ ...subordinateSettlement, branchId: unassigned.id }, 404);
    await teamPayout({ ...subordinateSettlement, employeeId: linked.id, employeeKey: `member:${manager.id}` }, 404);
    const first = await teamPayout(subordinateSettlement, 201);
    const repeated = await teamPayout(subordinateSettlement, 201);
    assert.equal(first.data.id, repeated.data.id);
    assert.equal(first.data.amount, 550);
    const settled = (await request(manager, '/state')).data.employeePayrollBalances.find(({ employeeId }) => employeeId === junior.id);
    assert.deepEqual(settled, { employeeId: junior.id, accruedKopecks: 80000, paidKopecks: 80000, amountKopecks: 0 });
    const managerState = (await request(manager, '/state')).data;
    for (const ledger of [managerState.employeePayouts, managerState.employeeMotivationAccruals, managerState.employeePayrollBalances]) {
      assert.ok(ledger.every(({ employeeId }) => employeeId === junior.id));
    }
    await request(administrator, '/catalog/employees/' + junior.id, 'PATCH', comp, target.id === service.id ? 403 : 404);
    if (target.enterprise === 'service') {
      await blocked('/orders', 'POST', { plate: 'А212ММ777', clientName: 'Клиент',
        items: [{ name: 'Работа', price: 1000, employeeId: linked.id, pieceworkAccrued: 200 }] });
      await request(manager, '/orders', 'POST', { plate: 'А213ММ777', clientName: 'Клиент',
        items: [{ name: 'Работа', price: 1000, employeeId: linked.id }] }, 201);
    }
  }
  const firstBranch = fixtures[0];
  const payoutHistory = `/api/t/${slug}/finance/payouts`;
  const historyQuery = new URLSearchParams({ from: calendarDay, to: calendarDay });
  const historyDay = payoutHistory + '?' + historyQuery;
  await guest(historyDay, { status: 401 });
  const { data: managerPayoutScope } = await manager.request(historyDay);
  assert.deepEqual(managerPayoutScope.totals, { count: 6, amountKopecks: 240000 });
  assert.ok(managerPayoutScope.rows.every(({ employeeName }) => employeeName === 'Мастер участка'));
  await administrator.request(historyDay, { status: 403 });
  const { data: voidedRecord } = await firstBranch.request(owner, '/employee-payouts', 'POST', {
    employeeId: firstBranch.junior.id, kind: 'advance', paidOn: calendarDay, amount: 10, requestId: randomUUID(),
  }, 201);
  await firstBranch.request(owner, '/employee-payouts/' + voidedRecord.id, 'PATCH', { void: true });
  const { data: allPayouts, headers } = await owner.request(historyDay);
  assert.equal(headers.get('cache-control'), 'no-store');
  assert.deepEqual(allPayouts.totals, { count: 15, amountKopecks: 720000 });
  assert.equal(allPayouts.rows.some(({ id }) => id === voidedRecord.id), false);
  const managerKey = `member:${manager.id}`;
  const managerPayouts = (await owner.request(historyDay + '&employee=' + encodeURIComponent(managerKey))).data;
  assert.deepEqual(managerPayouts.totals, { count: 9, amountKopecks: 480000 });
  assert.deepEqual(new Set(managerPayouts.rows.map(({ branchId }) => branchId)), new Set([service.id, wash.id, detailing.id]));
  assert.equal(managerPayouts.rows.every(({ employeeKey }) => employeeKey === managerKey), true);
  const accrualFilters = new URLSearchParams({ from: calendarDay, to: calendarDay, employee: managerKey });
  const accrualPath = `/api/t/${slug}/finance/accruals?${accrualFilters}`;
  const { data: accrualJournal, headers: accrualHeaders } = await owner.request(accrualPath);
  assert.equal(accrualHeaders.get('cache-control'), 'no-store');
  assert.equal(accrualJournal.employee.id, managerKey);
  assert.deepEqual(accrualJournal.totals, { count: 6, amountKopecks: 480000 });
  assert.deepEqual(new Set(accrualJournal.rows.map(({ branchId }) => branchId)), new Set([service.id, wash.id, detailing.id]));
  for (const row of accrualJournal.rows) {
    assert.match(row.reason, /Разовая премия/);
    assert.deepEqual([row.rateType, row.rateValue, row.quantity, row.amountKopecks], ['fixed', 800, 1, 80000]);
  }
  const selectedAccruals = (await owner.request(accrualPath + '&branch=' + detailing.id)).data;
  assert.deepEqual(selectedAccruals.totals, { count: 2, amountKopecks: 160000 });
  await guest(accrualPath, { status: 401 });
  const { data: hiddenManagerAccruals } = await manager.request(accrualPath);
  assert.deepEqual(hiddenManagerAccruals.totals, { count: 0, amountKopecks: 0 });
  const personal = `/api/t/${slug}/finance/personal?${historyQuery}`;
  const { data: personalAccruals } = await manager.request(personal);
  assert.deepEqual(personalAccruals.totals, { count: 6, amountKopecks: 480000 });
  assert.equal(personalAccruals.employee.id, managerKey);
  assert.deepEqual(personalAccruals.balance, { accruedKopecks: 480000, paidKopecks: 480000, amountKopecks: 0 });
  const { data: ownPayouts } = await manager.request(personal + '&kind=payouts&branch=' + wash.id);
  assert.deepEqual(ownPayouts.totals, { count: 3, amountKopecks: 160000 });
  assert.ok(ownPayouts.rows.every(({ employeeKey }) => employeeKey === managerKey));
  await manager.request(personal + '&branch=' + unassigned.id, { status: 404 });
  await manager.request(personal + '&employee=' + encodeURIComponent(managerKey), { status: 400 });
  await guest(personal, { status: 401 });
  assert.deepEqual((await administrator.request(personal)).data.totals, { count: 0, amountKopecks: 0 });
  await administrator.request(accrualPath, { status: 403 });
  const technicianKey = `card:${service.id}:${firstBranch.junior.id}`;
  const technicianPayouts = (await owner.request(historyDay + '&employee=' + encodeURIComponent(technicianKey))).data;
  assert.deepEqual(technicianPayouts.totals, { count: 2, amountKopecks: 80000 });
  assert.equal(technicianPayouts.rows.every(({ branchId, employeeName }) => branchId === service.id && employeeName === 'Мастер участка'), true);
  const washPayouts = (await owner.request(historyDay + '&branch=' + wash.id)).data;
  assert.deepEqual(washPayouts.totals, { count: 5, amountKopecks: 240000 });
  const expensesPath = `/api/t/${slug}/finance/expenses?${historyQuery}`;
  const { data: expenses, headers: expenseHeaders } = await owner.request(expensesPath);
  assert.equal(expenseHeaders.get('cache-control'), 'no-store');
  assert.deepEqual(expenses.categoryTotals.payroll, allPayouts.totals);
  const { data: finance } = await owner.request(`/api/t/${slug}/finance?${historyQuery}`);
  assert.equal(expenses.totals.amountKopecks, finance.totals.expensesKopecks + finance.totals.payrollPayoutsKopecks);
  const payrollExpenses = expenses.rows.filter(({ category }) => category === 'payroll');
  assert.deepEqual(payrollExpenses.map(({ branchId, payoutId }) => `${branchId}:${payoutId}`).sort(),
    allPayouts.rows.map(({ branchId, id }) => `${branchId}:${id}`).sort());
  assert.equal(payrollExpenses.filter(({ employeeKey }) => employeeKey === managerKey).length, 9);
  const { data: washOtherExpenses } = await owner.request(expensesPath + '&branch=' + wash.id + '&category=other');
  assert.deepEqual(washOtherExpenses.categoryTotals.payroll, washPayouts.totals);
  assert.ok(washOtherExpenses.rows.every(({ category }) => category === 'other'));
  await owner.request(expensesPath + '&category=payroll', { status: 400 });
  const { data: managerExpenses } = await manager.request(expensesPath);
  assert.deepEqual(managerExpenses.categoryTotals.payroll, managerPayoutScope.totals);
  assert.equal((await manager.request(`/api/t/${slug}/finance?${historyQuery}`)).data.totals.payrollPayoutsKopecks, 720000);
  const receptionist = await account('receptionist');
  for (const [member, position, amountKopecks] of [[administrator, 'Администратор', 15000], [receptionist, 'Мастер-приёмщик', 22000]]) {
    const { data: card } = await firstBranch.request(owner, '/catalog/employees', 'POST', {
      name: position, position, motivationId: firstBranch.juniorScheme.id,
    }, 201);
    await owner.request(`/api/t/${slug}/members/${member.id}`, { method: 'PATCH', body: { employeeLinks: { [service.id]: card.id } } });
    await firstBranch.request(manager, '/employee-payouts/accruals', 'POST', {
      employeeId: card.id, quantity: 1, rate: 800, ruleId: firstBranch.juniorScheme.rules[0].id, requestId: randomUUID(),
    }, 201);
    const employeeKey = `member:${member.id}`;
    await manager.request(teamPayrollPath, { method: 'POST', status: 201, body: {
      employeeKey, branchId: service.id, employeeId: card.id, expectedKopecks: 80000, amountKopecks, requestId: randomUUID(),
    } });
    const { data: ownAccruals } = await member.request(personal);
    assert.deepEqual(ownAccruals.totals, { count: 1, amountKopecks: 80000 });
    assert.deepEqual(ownAccruals.balance, { accruedKopecks: 80000, paidKopecks: amountKopecks, amountKopecks: 80000 - amountKopecks });
    const { data: ownLedger } = await member.request(personal + '&kind=payouts');
    assert.equal(ownLedger.rows.length, 1);
    assert.equal(ownLedger.rows[0].employeeKey, employeeKey);
    assert.equal(ownLedger.rows[0].amountKopecks, amountKopecks);
    await member.request(personal + '&branch=' + wash.id, { status: 404 });
    await member.request(historyDay, { status: 403 });
  }
  await owner.request(payoutHistory, { method: 'POST', body: {}, status: 405 });
  const staleAssignment = { memberId: manager.id, branchId: service.id, employeeId: firstBranch.linked.id,
    expectedKopecks: 80000, requestId: randomUUID() };
  const secondManager = await account('manager', 'second-manager');
  const secondMemberPath = `/api/t/${slug}/members/${secondManager.id}`;
  await owner.request(secondMemberPath, { method: 'PATCH', body: { employeeLinks: { [service.id]: firstBranch.linked.id } } });
  const { data: ambiguous } = await owner.request(teamPayrollPath);
  assert.equal(ambiguous.managers.length, 2);
  for (const { branches } of ambiguous.managers) {
    assert.equal(branches.find(({ branchId }) => branchId === service.id).employeeId, null);
  }
  await owner.request(teamPayrollPath, { method: 'POST', body: staleAssignment, status: 409 });
  await owner.request(secondMemberPath, { method: 'PATCH', body: { status: 'revoked' } });
  await owner.request(memberPath, { method: 'PATCH', body: { status: 'revoked' } });
  assert.deepEqual((await owner.request(teamPayrollPath)).data.managers, []);
  await owner.request(teamPayrollPath, { method: 'POST', body: staleAssignment, status: 404 });
});

test('company owner can assign motivation from the team only through current branch links', { timeout: 20_000 }, async (t) => {
  const as = await startServer(t);
  const guest = as();
  const admin = as((await guest('/api/platform/login', { method: 'POST', body: { email, password } })).cookie);
  const { data: company } = await admin('/api/platform/companies', { method: 'POST', status: 201,
    body: { name: 'Назначение мотивации', slug: 'team-motivation-test', firstBranchEnterprise: 'service' } });
  const { data: otherCompany } = await admin('/api/platform/companies', { method: 'POST', status: 201,
    body: { name: 'Другая компания', slug: 'team-motivation-other', firstBranchEnterprise: 'service' } });
  const adminPath = `/api/platform/companies/${company.id}`;
  const { data: [service] } = await admin(adminPath + '/branches');
  const { data: wash } = await admin(adminPath + '/branches', { method: 'POST', body: { name: 'Мойка', enterprise: 'wash' } });
  const { data: detailing } = await admin(adminPath + '/branches', { method: 'POST', body: { name: 'Детейлинг', enterprise: 'detailing' } });
  const { data: [foreign] } = await admin(`/api/platform/companies/${otherCompany.id}/branches`);
  const { data: { plan } } = await admin('/api/platform/plans', { method: 'POST',
    body: { code: 'team-motivation-test', name: 'Команда', amountKopecks: 25000, includedUsers: 5, vatLabel: 'НДС' } });
  await admin('/api/platform/subscriptions', { method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 } });
  async function account(role, branchIds, nickname = role) {
    const { data: invite } = await admin(adminPath + '/invitations', { method: 'POST', status: 201,
      body: { email: `${nickname}@team-motivation.example`, role, branchIds } });
    const { cookie, data: { user } } = await guest('/api/tenant/invitations/accept', { method: 'POST',
      body: { token: invite.link.split('#')[1], email: invite.email, password } });
    return { api: as(cookie), memberId: user.id };
  }
  const { api: owner } = await account('owner', []);
  const { api: manager, memberId } = await account('manager', [service.id, wash.id, detailing.id]);
  const { api: employee, memberId: administratorId } = await account('administrator', [service.id]);
  const base = `/api/t/${company.slug}`;
  const serviceApi = base + '/b/' + service.id;
  const washApi = base + '/b/' + wash.id;
  const path = base + '/staff-motivation';
  const url = path + '?memberId=' + memberId;
  const recordFor = async (branchApi, branch, name = 'Существующая карточка') => (await owner(branchApi + '/catalog/employees', {
    method: 'POST', status: 201, body: { enterprise: branch.enterprise, name },
  })).data;
  const createScheme = async (branchApi, branch, name, amount) => (await owner(branchApi + '/staff-groups', {
    method: 'POST', status: 201, body: { enterprise: branch.enterprise, kind: 'motivation', name,
      rules: [{ basis: 'month', type: 'fixed', trigger: 'month_end', amount }] },
  })).data;
  const card = await recordFor(serviceApi, service);
  const washCard = await recordFor(washApi, wash);
  const first = await createScheme(serviceApi, service, 'Старая ставка', 1500);
  const next = await createScheme(serviceApi, service, 'Новая ставка', 2000);
  const washScheme = await createScheme(washApi, wash, 'Ставка мойки', 3000);
  const apply = (body, status = 200, api = owner) => api(path, { method: 'PATCH', body, status });
  const fields = { memberId, branchId: service.id, employeeId: card.id, motivationId: next.id, expectedMotivationId: first.id };

  assert.deepEqual((await owner(url)).data, { branches: [] });
  await apply(fields, 404);
  await guest(url, { status: 401 });
  await manager(url, { status: 403 });
  await employee(url, { status: 403 });
  await apply(fields, 403, manager);
  await owner(path + '?memberId=' + randomUUID(), { status: 404 });
  await owner(base + '/members/' + memberId, { method: 'PATCH',
    body: { employeeLinks: { [service.id]: card.id, [wash.id]: washCard.id } } });
  const { data: team } = await owner(url);
  assert.deepEqual(team.branches.map(({ branchId, employeeId, schemes }) => [branchId, employeeId, schemes.map(({ id }) => id).sort()]).sort(),
    [[service.id, card.id, [first.id, next.id].sort()], [wash.id, washCard.id, [washScheme.id]]].sort());
  await apply({ ...fields, employeeId: washCard.id }, 404);
  await apply({ ...fields, branchId: foreign.id }, 404);
  await apply({ ...fields, motivationId: washScheme.id, expectedMotivationId: null }, 400);
  await apply({ ...fields, motivationId: first.id, expectedMotivationId: null });
  const currentMonth = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Europe/Moscow' })
    .format(new Date()).slice(0, 7);
  const earlier = new Date(currentMonth + '-01T00:00:00Z');
  earlier.setUTCMonth(earlier.getUTCMonth() - 2);
  const fixture = new DatabaseSync(join(as.dataDirectory, 'workspaces', company.id, service.id + '.sqlite'));
  try {
    fixture.prepare('UPDATE service_motivation_month_cursor SET settled_through = ? WHERE id = 1')
      .run(earlier.toISOString().slice(0, 7));
  } finally { fixture.close(); }
  assert.equal((await apply(fields)).data.motivationId, next.id);
  assert.equal((await apply(fields, 409)).data.code, 'STAFF_MOTIVATION_CHANGED');
  const { data: state } = await owner(serviceApi + '/state');
  assert.deepEqual(state.employees.map(({ id, motivationId }) => [id, motivationId]), [[card.id, next.id]]);
  assert.deepEqual(state.employeeMotivationAccruals.map(({ employeeId, schemeId, amount }) => [employeeId, schemeId, amount]),
    [[card.id, first.id, 1500]]);
  assert.equal((await apply({ ...fields, expectedMotivationId: next.id, motivationId: null })).data.motivationId, null);
  assert.equal((await owner(washApi + '/state')).data.employees[0].motivationId, null);
  await owner(base + '/members/' + memberId, { method: 'PATCH', body: { employeeLinks: { [wash.id]: washCard.id } } });
  await apply({ ...fields, expectedMotivationId: null }, 404);

  const post = (body, status = 201, api = owner) => api(path, { method: 'POST', body, status });
  const detailApi = base + '/b/' + detailing.id;
  const detailCard = await recordFor(detailApi, detailing);
  const administratorCard = await recordFor(serviceApi, service, 'Карточка администратора');
  const link = (member, links) => owner(base + '/members/' + member, { method: 'PATCH', body: { employeeLinks: links } });
  await link(memberId, { [wash.id]: washCard.id, [detailing.id]: detailCard.id });
  await link(administratorId, { [service.id]: administratorCard.id });
  const washInput = { memberId, branchId: wash.id, employeeId: washCard.id, expectedMotivationId: null,
    schemeId: null, expectedSchemeRevision: null, name: 'Часы мойки', rules: [{ basis: 'hour', type: 'fixed', trigger: 'confirmed', amount: 450 }] };
  await post(washInput, 401, guest);
  await post(washInput, 403, manager);
  await post(washInput, 403, employee);
  await post({ ...washInput, branchId: foreign.id }, 404);
  await post({ ...washInput, branchId: detailing.id }, 404);
  const { data: washAssigned } = await post(washInput);
  assert.deepEqual([washAssigned.enterprise, washAssigned.canEdit, washAssigned.canAssign], ['wash', true, true]);
  assert.equal(washAssigned.schemes.find(({ id }) => id === washAssigned.motivationId).rules[0].amount, 450);
  await post(washInput, 409);

  const detailInput = { ...washInput, branchId: detailing.id, employeeId: detailCard.id,
    name: 'Старая ставка детейлинга', compensation: { type: 'percent', amount: 15 } };
  delete detailInput.rules;
  const { data: detailAssigned } = await post(detailInput);
  assert.equal(detailAssigned.enterprise, 'detailing');
  const legacyScheme = detailAssigned.schemes.find(({ id }) => id === detailAssigned.motivationId);
  assert.deepEqual([legacyScheme.rules, legacyScheme.compensation], [[], detailInput.compensation]);
  const { data: detailEdited } = await post({ ...detailInput, expectedMotivationId: legacyScheme.id,
    schemeId: legacyScheme.id, expectedSchemeRevision: legacyScheme.revision, compensation: { type: 'percent', amount: 17 } }, 200);
  assert.equal(detailEdited.schemes.find(({ id }) => id === legacyScheme.id).compensation.amount, 17);
  assert.equal((await owner(washApi + '/state')).data.employees[0].motivationId, washAssigned.motivationId);

  const adminFields = { memberId: administratorId, branchId: service.id, employeeId: administratorCard.id };
  const adminView = (await owner(path + '?memberId=' + administratorId)).data.branches[0];
  assert.deepEqual([adminView.canAssign, adminView.canEdit], [false, false]);
  await apply({ ...adminFields, motivationId: first.id, expectedMotivationId: null }, 403);
  await post({ ...washInput, ...adminFields }, 403);
  const managerView = (await manager(path + '?memberId=' + administratorId)).data.branches[0];
  assert.deepEqual([managerView.canAssign, managerView.canEdit], [true, true]);
  const { data: administratorMotivation } = await post({ ...washInput, ...adminFields, name: 'Часы администратора' }, 201, manager);
  assert.ok(administratorMotivation.motivationId);
  const schedulePath = base + '/staff-schedule';
  await manager(`${schedulePath}?memberId=${administratorId}&branchId=${service.id}`);
  const { data: scheduled } = await manager(schedulePath + '?from=2026-03-01&to=2026-03-31', { method: 'POST', body: {
    ...adminFields, action: 'schedule', startsAt: '2026-03-05T09:00', endsAt: '2026-03-05T12:00',
  } });
  assert.equal(scheduled.employeeId, administratorCard.id);
  assert.equal(scheduled.shifts.length, 1);
  await manager(`${schedulePath}?memberId=${memberId}&branchId=${wash.id}`, { status: 404 });
  await employee(`${schedulePath}?memberId=${administratorId}&branchId=${service.id}`, { status: 403 });
  await apply({ ...adminFields, motivationId: null, expectedMotivationId: administratorMotivation.motivationId }, 200, manager);

  await link(administratorId, {});
  const { memberId: secondManager } = await account('manager', [service.id], 'scheme-manager');
  const managerFields = { ...adminFields, memberId: secondManager };
  await link(secondManager, { [service.id]: administratorCard.id });
  await owner(serviceApi + '/catalog/employees/' + card.id, { method: 'PATCH', body: { enterprise: 'service', motivationId: first.id } });
  const { data: adminAssignment } = await apply({ ...managerFields, motivationId: first.id, expectedMotivationId: null });
  const shared = adminAssignment.schemes.find(({ id }) => id === first.id);
  assert.equal(shared.usedByOthers, 1);
  assert.match(shared.revision, /^[a-f\d]{64}$/);
  const edit = { ...managerFields, expectedMotivationId: shared.id, schemeId: shared.id, expectedSchemeRevision: shared.revision,
    name: shared.name, rules: [{ ...shared.rules[0], amount: 1700 }] };
  const { data: adminCopied } = await post(edit);
  const privateScheme = adminCopied.schemes.find(({ id }) => id === adminCopied.motivationId);
  assert.equal(adminCopied.copied, true);
  assert.notEqual(privateScheme.id, shared.id);
  assert.notEqual(privateScheme.name, shared.name);
  assert.deepEqual(privateScheme.rules, edit.rules);
  assert.equal(privateScheme.usedByOthers, 0);
  const afterCopy = (await owner(serviceApi + '/state')).data;
  assert.equal(afterCopy.staffGroups.find(({ id }) => id === shared.id).rules[0].amount, 1500);
  assert.equal(afterCopy.employees.find(({ id }) => id === card.id).motivationId, first.id);
  assert.ok(afterCopy.employeeMotivationAccruals.some(({ employeeId, schemeId, amount }) => employeeId === card.id && schemeId === first.id && amount === 1500));

  const privateEdit = { ...edit, expectedMotivationId: privateScheme.id, schemeId: privateScheme.id,
    expectedSchemeRevision: privateScheme.revision, name: privateScheme.name };
  const pendingMonth = new DatabaseSync(join(as.dataDirectory, 'workspaces', company.id, service.id + '.sqlite'));
  try {
    pendingMonth.prepare('UPDATE service_motivation_month_cursor SET settled_through = ? WHERE id = 1')
      .run(earlier.toISOString().slice(0, 7));
  } finally { pendingMonth.close(); }
  const outcomes = await Promise.allSettled([1701, 1702].map((amount) =>
    post({ ...privateEdit, rules: [{ ...privateScheme.rules[0], amount }] }, 200)));
  assert.equal(outcomes.filter(({ status }) => status === 'fulfilled').length, 1);
  assert.equal(outcomes.find(({ status }) => status === 'rejected').reason.actual, 409);
  const stillPrivate = (await owner(path + '?memberId=' + secondManager)).data.branches.find(({ branchId }) => branchId === service.id);
  assert.equal(stillPrivate.motivationId, privateScheme.id);
  assert.notEqual(stillPrivate.schemes.find(({ id }) => id === privateScheme.id).revision, privateScheme.revision);
  const settledBeforeEdit = (await owner(serviceApi + '/state')).data.employeeMotivationAccruals;
  assert.ok(settledBeforeEdit.some(({ employeeId, schemeId, amount }) => employeeId === administratorCard.id &&
    schemeId === privateScheme.id && amount === 1700));
  await post({ ...privateEdit, schemeId: washAssigned.motivationId }, 400);

  await link(memberId, { [service.id]: administratorCard.id, [wash.id]: washCard.id, [detailing.id]: detailCard.id });
  const conflicted = (await owner(path + '?memberId=' + secondManager)).data.branches.find(({ branchId }) => branchId === service.id);
  assert.deepEqual([conflicted.canAssign, conflicted.canEdit], [false, false]);
  const conflict = await post(privateEdit, 409);
  assert.equal(conflict.data.code, 'STAFF_MOTIVATION_LINK_CONFLICT');
  assert.equal((await apply({ ...managerFields, expectedMotivationId: privateScheme.id, motivationId: null }, 409)).data.code,
    'STAFF_MOTIVATION_LINK_CONFLICT');
  await link(memberId, { [wash.id]: washCard.id, [detailing.id]: detailCard.id });

  const rollbackDb = new DatabaseSync(join(as.dataDirectory, 'workspaces', company.id, service.id + '.sqlite'));
  try {
    rollbackDb.exec(`CREATE TRIGGER fixture_fail_team_motivation BEFORE UPDATE OF document ON catalog
      WHEN OLD.type = 'employees' AND json_extract(OLD.document, '$.name') = 'Карточка администратора'
      BEGIN SELECT RAISE(ABORT, 'fixture failed assignment'); END`);
    const failure = await post({ ...privateEdit, schemeId: null, expectedSchemeRevision: null, name: 'Схема для отката',
      rules: [{ basis: 'month', type: 'fixed', trigger: 'month_end', amount: 1800 }] }, 500);
    assert.equal(JSON.stringify(failure.data).includes('fixture failed assignment'), false);
    const { data: rolledBack } = await owner(serviceApi + '/state');
    assert.ok(!rolledBack.staffGroups.some(({ name }) => name === 'Схема для отката'));
    assert.equal(rolledBack.employees.find(({ id }) => id === administratorCard.id).motivationId, privateScheme.id);
  } finally { rollbackDb.close(); }

  const { memberId: legacyMember } = await account('manager', [service.id], 'legacy');
  restoreLegacyMembership(as, company.id, legacyMember, 'staff');
  await link(legacyMember, { [service.id]: card.id });
  const { data: legacyView } = await owner(path + '?memberId=' + legacyMember);
  assert.deepEqual([legacyView.branches[0].canAssign, legacyView.branches[0].canEdit], [false, false]);
  const legacyFields = { memberId: legacyMember, branchId: service.id, employeeId: card.id, expectedMotivationId: first.id };
  await post({ ...privateEdit, ...legacyFields }, 403);
  await apply({ ...legacyFields, motivationId: null }, 403);
});

test('company finance is read-only and managers see only their assigned branches', { timeout: 20_000 }, async (t) => {
  const as = await startServer(t);
  const guest = as();
  const admin = as((await guest('/api/platform/login', { method: 'POST', body: { email, password } })).cookie);
  const { data: { plan } } = await admin('/api/platform/plans', { method: 'POST',
    body: { code: 'finance-test', name: 'Финансовая сводка', amountKopecks: 25000, includedUsers: 5, vatLabel: 'НДС' } });
  async function createCompany(slug) {
    const { data: company } = await admin('/api/platform/companies', { method: 'POST', status: 201,
      body: { name: slug, slug, firstBranchEnterprise: 'service' } });
    const path = `/api/platform/companies/${company.id}`;
    const { data: [branch] } = await admin(path + '/branches');
    await admin('/api/platform/subscriptions', { method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 } });
    return { company, branch, path };
  }
  async function account({ company, path, branch }, role) {
    const { data: invite } = await admin(path + '/invitations', { method: 'POST', status: 201,
      body: { email: `${company.slug}-${role}@finance.example`, role, branchIds: role === 'owner' ? [] : [branch.id] } });
    const { cookie } = await guest('/api/tenant/invitations/accept', { method: 'POST',
      body: { token: invite.link.split('#')[1], email: invite.email, password } });
    return as(cookie);
  }
  const main = await createCompany('finance-owner-test');
  const other = await createCompany('finance-other-test');
  const { data: secondBranch } = await admin(main.path + '/branches', { method: 'POST',
    body: { enterprise: 'detailing', name: 'Филиал вне доступа управляющего' } });
  const owner = await account(main, 'owner');
  const otherOwner = await account(other, 'owner');
  const path = `/api/t/${main.company.slug}/finance`;
  const payoutsPath = path + '/payouts';
  const teamPayroll = `/api/t/${main.company.slug}/staff-payroll`;
  await guest(path, { status: 401 });
  await admin(path, { status: 401 });
  await otherOwner(path, { status: 403 });
  await otherOwner(path + '/payroll/stream', { status: 403 });
  await otherOwner(payoutsPath, { status: 403 });
  await owner(payoutsPath + '?branch=' + other.branch.id, { status: 404 });
  for (const journal of ['income', 'expenses']) {
    await otherOwner(path + '/' + journal, { status: 403 });
    await owner(path + '/' + journal + '?branch=' + other.branch.id, { status: 404 });
  }
  await owner(path + '/order-detail?' + new URLSearchParams({ branch: other.branch.id, order: randomUUID() }), { status: 404 });
  await owner(path + '/expense-detail?' + new URLSearchParams({ branch: other.branch.id, expense: randomUUID() }), { status: 404 });
  await otherOwner(teamPayroll, { status: 403 });
  await otherOwner(teamPayroll, { method: 'POST', body: {}, status: 403 });
  for (const role of ['administrator', 'receptionist']) {
    const employee = await account(main, role);
    await employee(path, { status: 403 });
  }
  const manager = await account(main, 'manager');
  const { data: managerFinance, headers: managerHeaders } = await manager(path);
  assert.equal(managerHeaders.get('cache-control'), 'no-store');
  assert.deepEqual(managerFinance.branches.map(({ id }) => id), [main.branch.id]);
  assert.deepEqual(managerFinance.byBranch.map(({ branchId }) => branchId), [main.branch.id]);
  assert.deepEqual(managerFinance.employees, []);
  assert.deepEqual(managerFinance.multiBranchManagers, []);
  await manager(path + '?branch=' + main.branch.id);
  await manager(path + '?branch=' + secondBranch.id, { status: 404 });
  await manager(path + '?branch=' + other.branch.id, { status: 404 });
  for (const detail of ['income', 'expenses', 'refunds', 'payouts']) {
    await manager(path + '/' + detail);
    await manager(path + '/' + detail + '?branch=' + secondBranch.id, { status: 404 });
  }
  await manager(path + '/accruals', { status: 400 });
  await manager(path + '/order-detail?branch=' + secondBranch.id + '&order=order', { status: 404 });
  await manager(path + '/expense-detail?branch=' + secondBranch.id + '&expense=expense', { status: 404 });
  await manager(path, { method: 'POST', body: {}, status: 405 });
  await owner(path + '?branch=' + other.branch.id, { status: 404 });
  await owner(path, { method: 'POST', body: {}, status: 405 });
  const { data, headers } = await owner(path + '?from=2026-12-01&to=2026-12-31');
  assert.equal(headers.get('cache-control'), 'no-store');
  assert.deepEqual(data.branches.map(({ id }) => id).sort(), [main.branch.id, secondBranch.id].sort());
  assert.equal(data.totals.operatingResultKopecks, 0);
  assert.equal(data.totals.cashResultKopecks, 0);
  assert.deepEqual(data.range, { from: '2026-12-01', to: '2026-12-31' });
});

test('company payroll stream is scoped and announces a recorded wash payout after commit', { timeout: 20_000 }, async (t) => {
  const as = await startServer(t);
  const guest = as();
  const admin = as((await guest('/api/platform/login', { method: 'POST', body: { email, password } })).cookie);
  const slug = 'wash-payroll-stream';
  const { data: company } = await admin('/api/platform/companies', { method: 'POST', status: 201,
    body: { name: 'Проверка обновлений выплат', slug, firstBranchEnterprise: 'wash' } });
  const platformPath = `/api/platform/companies/${company.id}`;
  const { data: [assigned] } = await admin(platformPath + '/branches');
  const { data: sibling } = await admin(platformPath + '/branches', { method: 'POST', body: { name: 'Вторая мойка', enterprise: 'wash' } });
  const { data: { plan } } = await admin('/api/platform/plans', { method: 'POST', body: {
    code: slug, name: 'Проверка выплат', amountKopecks: 25000, includedLocations: 2, includedUsers: 4,
  } });
  await admin('/api/platform/subscriptions', { method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 } });
  async function account(role) {
    const { data: invite } = await admin(platformPath + '/invitations', { method: 'POST', status: 201,
      body: { email: `${role}@payroll-stream.example`, role, branchIds: role === 'owner' ? [] : [assigned.id] } });
    const { data: { user }, cookie } = await guest('/api/tenant/invitations/accept', { method: 'POST',
      body: { token: invite.link.split('#')[1], email: invite.email, password } });
    return { user, request: as(cookie) };
  }
  const { request: owner } = await account('owner');
  const { request: manager, user } = await account('manager');
  const { request: administrator } = await account('administrator');
  const companyPath = `/api/t/${slug}`;
  const streamPath = companyPath + '/finance/payroll/stream';
  await guest(streamPath, { status: 401 });
  await administrator(streamPath, { status: 403 });
  await owner(streamPath, { method: 'POST', body: {}, status: 405 });

  async function prepare(branch, plate) {
    const { data: { boxes: [bay] } } = await admin(`${platformPath}/branches/${branch.id}/boxes`, {
      method: 'PUT', body: { boxes: [{ name: 'Бокс для проверки' }] },
    });
    const base = `${companyPath}/b/${branch.id}`;
    const { id: vehicleCategoryId } = await createWashClass(owner, base);
    const { data: initial } = await owner(base + '/state');
    await owner(base + '/catalog/wash-checkout-settings', { method: 'PATCH', body: { enterprise: 'wash',
      expectedVersion: initial.washCheckoutSettings.version, washAutoPayrollPayout: true } });
    const post = (path, body) => owner(base + path, { method: 'POST', status: 201, body: { ...body, enterprise: 'wash' } });
    const { data: service } = await post('/catalog/services', { name: 'Работа', price: 300, duration: 30, vehicleCategoryId });
    const { data: scheme } = await post('/staff-groups', { kind: 'motivation', name: 'Сдельная работа',
      rules: [{ type: 'fixed', amount: 25, basis: 'work', trigger: 'delivered' }] });
    const { data: employee } = await post('/catalog/employees', { name: 'Сотрудник проверки', motivationId: scheme.id });
    const { data: order } = await post('/orders', { plate, vehicleCategoryId, bayId: bay.id, status: 'queued',
      items: [{ serviceId: service.id, employeeId: employee.id }] });
    const orderPath = `${base}/orders/${order.id}`;
    for (const status of ['in_progress', 'ready']) {
      await owner(orderPath, { method: 'PATCH', body: { enterprise: 'wash', status } });
    }
    return () => post(`/orders/${order.id}/payments`, { method: 'cash', requestId: randomUUID(), amount: 300 });
  }
  const mainOrder = await prepare(assigned, 'А991АА777');
  const siblingOrder = await prepare(sibling, 'А992АА777');
  const ownerStream = await owner(streamPath, { stream: true });
  const managerStream = await manager(streamPath, { stream: true });
  const readRevision = async (reader) => {
    const event = await readFeed(reader, 'payroll');
    assert.deepEqual(Object.keys(event), ['revision']);
    assert.match(event.revision, /^[\w-]{43}$/);
    return event.revision;
  };
  try {
    const ownerBefore = await readRevision(ownerStream);
    const managerBefore = await readRevision(managerStream);
    assert.equal(ownerBefore, managerBefore);
    await siblingOrder();
    const ownerAfterSibling = await readRevision(ownerStream);
    assert.notEqual(ownerAfterSibling, ownerBefore);
    const reviewManager = await manager(streamPath, { stream: true });
    try { assert.equal(await readRevision(reviewManager), managerBefore); } finally { await reviewManager.cancel(); }

    await mainOrder();
    assert.notEqual(await readRevision(ownerStream), ownerAfterSibling);
    assert.notEqual(await readRevision(managerStream), managerBefore);
    const finance = (await owner(companyPath + '/finance')).data;
    assert.equal(finance.totals.payrollPayoutsKopecks, 5000);
    const journal = (await owner(companyPath + '/finance/payouts')).data;
    assert.deepEqual(journal.totals, { count: 2, amountKopecks: 5000 });
    await owner(companyPath + '/members/' + user.id, { method: 'PATCH', body: { status: 'revoked' } });
    assert.equal((await managerStream.read()).done, true);
  } finally { await Promise.allSettled([ownerStream.cancel(), managerStream.cancel()]); }
});

test('automatic-only wash payroll keeps history and accruals and blocks manual payouts for just one branch', { timeout: 20_000 }, async (t) => {
  const as = await startServer(t);
  const guest = as();
  const admin = as((await guest('/api/platform/login', { method: 'POST', body: { email, password } })).cookie);
  const slug = 'wash-automatic-only';
  const { data: company } = await admin('/api/platform/companies', { method: 'POST', status: 201,
    body: { name: 'Проверка ручных выплат', slug, firstBranchEnterprise: 'wash' } });
  const platformPath = `/api/platform/companies/${company.id}`;
  const { data: [target] } = await admin(platformPath + '/branches');
  const { data: sibling } = await admin(platformPath + '/branches', { method: 'POST',
    body: { name: 'Соседняя автомойка', enterprise: 'wash' } });
  const { data: { plan } } = await admin('/api/platform/plans', { method: 'POST',
    body: { code: slug, name: 'Проверка выплат', amountKopecks: 25000, includedLocations: 2 } });
  await admin('/api/platform/subscriptions', { method: 'POST',
    body: { tenantId: company.id, planId: plan.id, trialDays: 14 } });
  const { data: invite } = await admin(platformPath + '/invitations', { method: 'POST', status: 201,
    body: { email: 'owner@wash-automatic-only.example', role: 'owner', branchIds: [] } });
  const { cookie } = await guest('/api/tenant/invitations/accept', { method: 'POST',
    body: { token: invite.link.split('#')[1], email: invite.email, password } });
  const owner = as(cookie);
  const { data: managerInvite } = await admin(platformPath + '/invitations', { method: 'POST', status: 201,
    body: { email: 'manager@wash-automatic-only.example', role: 'manager', branchIds: [target.id, sibling.id] } });
  const { cookie: managerCookie } = await guest('/api/tenant/invitations/accept', { method: 'POST',
    body: { token: managerInvite.link.split('#')[1], email: managerInvite.email, password } });
  const companyPath = `/api/t/${slug}`;
  const base = (branch) => `${companyPath}/b/${branch.id}`;
  const write = (api, path, body, status = 201, method = 'POST') =>
    api(path, { method, status, body: { ...body, enterprise: 'wash' } });
  const calendarDay = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Europe/Moscow' }).format(new Date());
  const { data: { boxes: [bay] } } = await admin(`${platformPath}/branches/${target.id}/boxes`, {
    method: 'PUT', body: { boxes: [{ name: 'Бокс' }] },
  });
  const { id: vehicleCategoryId } = await createWashClass(owner, base(target));
  const { data: initial } = await owner(base(target) + '/state');
  await write(owner, base(target) + '/catalog/wash-checkout-settings',
    { expectedVersion: initial.washCheckoutSettings.version, washAutoPayrollPayout: true }, 200, 'PATCH');
  const { data: service } = await write(owner, base(target) + '/catalog/services',
    { name: 'Мойка', price: 300, duration: 30, vehicleCategoryId });
  const { data: scheme } = await write(owner, base(target) + '/staff-groups', { kind: 'motivation', name: 'Сдельная работа',
    rules: [{ type: 'fixed', amount: 25, basis: 'work', trigger: 'delivered' }] });
  const addEmployee = (branch, motivationId) => write(owner, base(branch) + '/catalog/employees',
    { name: 'Сотрудник проверки', motivationId });
  const { data: employee } = await addEmployee(target, scheme.id);
  const { data: neighbor } = await addEmployee(sibling);
  const manualPayout = { employeeId: employee.id, kind: 'salary', paidOn: calendarDay, amount: 10, requestId: randomUUID() };
  const { data: historical } = await write(owner, base(target) + '/employee-payouts', manualPayout);

  await t.test('an existing tenant on a peer with only the target branch configured', async (peerTest) => {
    const asPeer = await as.startPeer(peerTest, { CRM_WASH_AUTOMATIC_PAYROLL_ONLY_BRANCH_IDS: ` ${target.id} , ` });
    const peerOwner = asPeer(cookie);
    const peerManager = asPeer(managerCookie);
    const { data: targetBefore } = await peerOwner(base(target) + '/state');
    assert.equal(targetBefore.manualWashPayrollDisabled, true);
    assert.equal(targetBefore.washCheckoutSettings.washAutoPayrollPayout, true);
    assert.deepEqual(targetBefore.employeePayouts.map(({ id }) => id), [historical.id]);
    const { data: siblingState } = await peerOwner(base(sibling) + '/state');
    assert.notEqual(siblingState.manualWashPayrollDisabled, true);

    for (const [path, body] of [
      ['/employee-payouts', { ...manualPayout, requestId: randomUUID() }],
      ['/employee-payouts/settle', { employeeId: employee.id, expectedKopecks: 2500, requestId: randomUUID() }],
    ]) {
      const { data } = await write(peerOwner, base(target) + path, body, 403);
      assert.equal(data.code, 'WASH_MANUAL_PAYROLL_DISABLED');
    }
    const teamPath = companyPath + '/staff-payroll';
    const employeeKey = `card:${target.id}:${employee.id}`;
    const { data: team } = await peerManager(teamPath);
    const employeeBranch = (key) => team.managers.find(({ employeeKey }) => employeeKey === key)?.branches[0];
    assert.equal(employeeBranch(employeeKey)?.manualWashPayrollDisabled, true);
    const siblingRow = employeeBranch(`card:${sibling.id}:${neighbor.id}`);
    assert.equal(siblingRow?.branchId, sibling.id);
    assert.notEqual(siblingRow.manualWashPayrollDisabled, true);
    const { data: blockedTeam } = await peerManager(teamPath, { method: 'POST', status: 403,
      body: { employeeKey, branchId: target.id, employeeId: employee.id, expectedKopecks: 2500, requestId: randomUUID() } });
    assert.equal(blockedTeam.code, 'WASH_MANUAL_PAYROLL_DISABLED');
    await write(peerOwner, base(sibling) + '/employee-payouts',
      { ...manualPayout, employeeId: neighbor.id, requestId: randomUUID() });

    const { data: order } = await write(peerOwner, base(target) + '/orders', {
      plate: 'А993АА777', vehicleCategoryId, bayId: bay.id, status: 'queued',
      items: [{ serviceId: service.id, employeeId: employee.id }],
    });
    const orderPath = `${base(target)}/orders/${order.id}`;
    for (const status of ['in_progress', 'ready']) {
      await write(peerOwner, orderPath, { status }, 200, 'PATCH');
    }
    await write(peerOwner, orderPath + '/payments', { method: 'cash', requestId: randomUUID(), amount: 300 });
    const { data: targetAfter } = await peerOwner(base(target) + '/state');
    const [closedOrder] = targetAfter.orders;
    assert.equal(closedOrder.status, 'delivered');
    assert.equal(closedOrder.motivationAccruals.find(({ employeeId }) => employeeId === employee.id).amount, 25);
    assert.deepEqual(targetAfter.employeePayouts.map(({ kind, amount }) => [kind, amount]).sort(),
      [['piecework', 25], ['salary', 10]]);
    const { data: history } = await peerOwner(companyPath + '/finance/payouts');
    assert.deepEqual(history.totals, { count: 3, amountKopecks: 4500 });
  });
});

test('branch plugin registry and website notices respect the branch and authorized accounts', { timeout: 20_000 }, async (t) => {
  const as = await startServer(t);
  const guest = as();
  const admin = as((await guest('/api/platform/login', { method: 'POST', body: { email, password } })).cookie);
  const { data: company } = await admin('/api/platform/companies', { method: 'POST', status: 201,
    body: { name: 'Проверка плагинов', slug: 'plugins-http', firstBranchEnterprise: 'service' } });
  const adminBase = `/api/platform/companies/${company.id}`;
  const { data: [service] } = await admin(`${adminBase}/branches`);
  const createBranch = async (enterprise, name) => (await admin(`${adminBase}/branches`, { method: 'POST', body: { enterprise, name } })).data;
  const wash = await createBranch('wash', 'Мойка');
  const detailing = await createBranch('detailing', 'Студия');
  const { data: { plan } } = await admin('/api/platform/plans', { method: 'POST',
    body: { code: 'plugin-test', name: 'Проверка', amountKopecks: 25000, includedUsers: 6, vatLabel: 'НДС' } });
  await admin('/api/platform/subscriptions', { method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 } });

  async function account(name, role, branchIds) {
    const { data: invite } = await admin(`${adminBase}/invitations`, { method: 'POST', status: 201,
      body: { email: `${name}@plugins-http.example`, role, branchIds } });
    const { data: { user }, cookie } = await guest('/api/tenant/invitations/accept', { method: 'POST',
      body: { token: invite.link.split('#')[1], email: invite.email, password } });
    return { id: user.id, request: as(cookie) };
  }

  const owner = await account('owner', 'owner', []);
  const assigned = await account('assigned', 'manager', [service.id]);
  const coworker = await account('coworker', 'manager', [service.id]);
  const offBranch = await account('elsewhere', 'manager', [wash.id, detailing.id]);
  const companyAdministrator = await account('administrator', 'administrator', [service.id]);
  const washAdministrator = await account('wash-administrator', 'administrator', [wash.id]);
  const { data: supportInvite } = await admin('/api/platform/team/invitations', { method: 'POST', status: 201,
    body: { email: 'support@plugins-http.example', role: 'support' } });
  const support = as((await guest('/api/tenant/invitations/accept', { method: 'POST',
    body: { token: supportInvite.link.split('#')[1], email: supportInvite.email, password } })).cookie);
  const crm = ({ id }) => `/api/t/${company.slug}/b/${id}`;
  const branchPlugins = `${crm(service)}/plugins`;
  const adminPlugins = `${adminBase}/branches/${service.id}/plugins`;
  const item = (registry, key) => registry.plugins.find((plugin) => plugin.key === key);
  const communications = ['telephony', 'messenger', 'website_leads'];
  const readRegistry = async (request, path = branchPlugins) => (await request(path)).data;
  const activate = (key, enabled) => admin(`${adminPlugins}/${key}`, { method: 'PATCH', body: { enabled } });
  const change = (key, body, status = 200) => owner.request(`${branchPlugins}/${key}`, { method: 'PATCH', body, status });
  function setLegacyFixtureRole({ id }, role) {
    const database = new DatabaseSync(join(as.dataDirectory, 'platform.sqlite'));
    try {
      database.prepare('UPDATE platform_memberships SET role = ? WHERE tenant_id = ? AND user_id = ?').run(role, company.id, id);
    } finally {
      database.close();
    }
  }

  assert.deepEqual([service.enterprise, wash.enterprise, detailing.enterprise], ['service', 'wash', 'detailing']);
  for (const [branch, manager] of [[service, assigned], [wash, offBranch], [detailing, offBranch]]) {
    const path = `${crm(branch)}/plugins`;
    const ownerRegistry = await readRegistry(owner.request, path);
    const managerRegistry = await readRegistry(manager.request, path);
    assert.deepEqual(ownerRegistry.plugins.map(({ key }) => key), branchPluginKeys);
    assert.deepEqual(managerRegistry.plugins.map(({ key }) => key), branchPluginKeys);
    assert.ok(ownerRegistry.plugins.every(({ status }) => status === 'unavailable'));
    assert.equal(managerRegistry.canManage, true);
    assert.equal(Object.hasOwn(managerRegistry, 'recipients'), false);
  }
  assert.equal((await readRegistry(companyAdministrator.request)).canManage, false);
  await offBranch.request(branchPlugins, { status: 404 });
  assert.deepEqual((await readRegistry(support, adminPlugins)).plugins.map(({ key }) => key), branchPluginKeys);
  for (const body of [{ enabled: true }, { available: true }]) {
    await support(`${adminPlugins}/telephony`, { method: 'PATCH', body, status: 403 });
  }
  const bypass = await change('website_leads', { enabled: true, notificationUserId: assigned.id }, 403);
  assert.equal(bypass.data.code, 'BRANCH_PLUGIN_PLATFORM_ONLY');
  await assigned.request(`${branchPlugins}/messenger`, { method: 'PATCH', body: { enabled: true }, status: 403 });
  await assigned.request(`${adminPlugins}/messenger`, { method: 'PATCH', body: { available: true }, status: 401 });

  for (const key of communications) {
    const { data } = await activate(key, true);
    const { available, enabled, status } = item(data, key);
    assert.deepEqual([available, enabled, status], [true, true, 'needs_setup']);
  }
  for (const [configuration, operation] of [
    ['/messengers/max-connection', '/messengers'],
    ['/telephony/providers', '/telephony/providers/calls'],
  ]) {
    await assigned.request(crm(service) + configuration);
    await offBranch.request(crm(service) + configuration, { status: 404 });
    await companyAdministrator.request(crm(service) + configuration, { status: 403 });
    await companyAdministrator.request(crm(service) + operation);
  }
  const outboundRequest = { method: 'POST', body: { phone: '+79990000001', provider: 'beeline', requestId: randomUUID() } };
  const outbound = (branch) => crm(branch) + '/telephony/providers/outbound';
  const { data: catalog } = await assigned.request(crm(service) + '/telephony/providers');
  assert.ok(catalog.providers.length > 0 && catalog.providers.every(({ outboundFields }) => outboundFields?.length));
  assert.deepEqual(new Set(catalog.outboundAccounts.map(({ id }) => id)), new Set([owner.id, assigned.id, coworker.id, companyAdministrator.id]));
  await offBranch.request(outbound(service), { ...outboundRequest, status: 404 });
  assert.equal((await assigned.request(outbound(service), { ...outboundRequest, status: 409 })).data.code, 'BRANCH_PLUGIN_NOT_READY');
  for (const branch of [wash, detailing]) {
    await admin(`${adminBase}/branches/${branch.id}/plugins/telephony`, { method: 'PATCH', body: { enabled: true } });
    const { data } = await offBranch.request(outbound(branch), { ...outboundRequest, status: 409 });
    assert.equal(data.code, 'BRANCH_PLUGIN_NOT_READY');
  }
  await activate('telephony', false);
  assert.equal((await assigned.request(outbound(service), { ...outboundRequest, status: 403 })).data.code, 'BRANCH_PLUGIN_DISABLED');
  const registry = await readRegistry(owner.request);
  assert.deepEqual(communications.map((key) => item(registry, key).status),
    ['disabled', 'needs_setup', 'needs_setup']);

  await t.test('the branch registry no longer exposes or accepts notification assignments', async () => {
    const assertNoAssignment = (view) => {
      assert.equal(Object.hasOwn(view, 'recipients'), false);
      for (const key of communications) {
        const plugin = item(view, key);
        assert.equal(Object.hasOwn(plugin, 'notificationUserId'), false);
        assert.equal(Object.hasOwn(plugin, 'receivesNotifications'), false);
      }
    };
    assertNoAssignment(registry);
    assertNoAssignment(await readRegistry(assigned.request));
    assertNoAssignment(await readRegistry(admin, adminPlugins));
    const stream = await owner.request(`${branchPlugins}/stream`, { stream: true });
    try {
      assertNoAssignment(await readFeed(stream, 'plugins'));
    } finally {
      await stream.cancel();
    }
    for (const key of communications) await change(key, { notificationUserId: assigned.id }, 405);
    await coworker.request(`${branchPlugins}/website_leads`, { method: 'PATCH', status: 403, body: { notificationUserId: coworker.id } });
  });

  const leadPath = `${crm(service)}/website-leads`;
  await offBranch.request(`${leadPath}/settings`, { status: 404 });
  await companyAdministrator.request(`${leadPath}/settings`, { status: 403 });
  await companyAdministrator.request(`${leadPath}/settings/form-key`, { method: 'POST', body: {}, status: 403 });
  assert.equal((await owner.request(`${leadPath}/settings`)).data.configured, false);
  assert.equal((await companyAdministrator.request(leadPath)).data.leads.length, 0);
  const { data: settings } = await coworker.request(`${leadPath}/settings`, { method: 'PATCH', body: { sourceName: 'Официальный сайт' } });
  assert.deepEqual((await owner.request(`${leadPath}/settings`)).data, settings);
  assert.match(settings.formPath, /^\/api\/website-leads\/[\w-]{43}$/);
  const { data: formHtml, type } = await guest(settings.formPath);
  assert.match(type, /^text\/html/);
  assert.match(formHtml.toString(), /Официальный сайт/);
  assert.equal(item(await readRegistry(owner.request), 'website_leads').status, 'ready');

  const noticesPath = (branch) => `${crm(branch)}/notifications`;
  const websiteNotices = (feed) => feed.notices.filter(({ kind }) => kind === 'website_leads');
  const notices = async (request, branch = service) => websiteNotices((await request(noticesPath(branch))).data);
  const submission = (name) => ({ requestId: randomUUID(), name, phone: '+79000000011', message: 'Запись на услугу',
    consentVersion: settings.consentVersion });
  const form = { ...submission('Первый визит'), branchId: wash.id, recipientId: coworker.id };
  const authorized = [owner.request, assigned.request, coworker.request];
  const streams = await Promise.all(authorized.map((request) => request(noticesPath(service) + '/stream', { stream: true })));
  try {
    assert.ok((await Promise.all(streams.map((stream) => readFeed(stream)))).every((feed) => !websiteNotices(feed).length));
    const { data: accepted, type: acceptedType } = await guest(settings.formPath, { method: 'POST', form });
    assert.match(acceptedType, /^text\/html/);
    assert.match(accepted.toString(), /заявка отправлена/i);
    const feeds = (await Promise.all(streams.map((stream) => readFeed(stream)))).map(websiteNotices);
    assert.ok(feeds.every((feed) => feed.length === 1 && feed[0].readAt === null));
    assert.deepEqual(feeds[0], feeds[1]);
    assert.deepEqual(feeds[0], feeds[2]);
    assert.deepEqual(feeds[0], await notices(owner.request));
    const noticeId = feeds[0][0].id;
    const { data: read } = await owner.request(noticesPath(service) + '/' + noticeId, { method: 'PATCH', body: {} });
    const [openedNotice] = websiteNotices(read);
    assert.ok(openedNotice.readAt);
    const liveRead = await Promise.all(streams.map((stream) => readFeed(stream)));
    assert.ok(liveRead.every((feed) => feed.unreadCount === 0));
    for (const feed of liveRead) assert.deepEqual(websiteNotices(feed), [openedNotice]);
    assert.deepEqual(await notices(assigned.request), [openedNotice]);
    assert.deepEqual(await notices(coworker.request), [openedNotice]);
    assert.deepEqual(await notices(offBranch.request, wash), []);
    await offBranch.request(noticesPath(wash) + '/' + noticeId, { method: 'PATCH', body: {}, status: 404 });
  } finally {
    await Promise.all(streams.map((stream) => stream.cancel()));
  }

  setLegacyFixtureRole(assigned, 'staff');
  assert.deepEqual((await guest(settings.formPath, { method: 'POST', body: submission('Роль изменилась') })).data, { accepted: true });
  assert.deepEqual(await notices(assigned.request), []);
  setLegacyFixtureRole(assigned, 'manager');
  assert.equal((await notices(assigned.request)).length, 2);
  assert.equal((await notices(coworker.request)).length, 2);
  await offBranch.request(`${crm(wash)}/website-leads`, { status: 403 });

  await t.test('Dashboard annotations stay in their branch and do not change the source lead', async () => {
    const boardPath = `${crm(service)}/dashboard`;
    assert.equal((await assigned.request(boardPath, { status: 403 })).data.code, 'BRANCH_PLUGIN_UNAVAILABLE');
    assert.equal((await change('dashboard', { enabled: true }, 403)).data.code, 'BRANCH_PLUGIN_PLATFORM_ONLY');
    assert.equal(item((await activate('dashboard', true)).data, 'dashboard').status, 'ready');
    assert.deepEqual((await assigned.request(boardPath)).data, { items: [] });
    await offBranch.request(boardPath, { status: 404 });
    const sourcePath = `${crm(service)}/website-leads`;
    const lead = (await assigned.request(sourcePath)).data.leads[0];
    const patch = (body, status) => assigned.request(boardPath, { method: 'PATCH', body, status });
    await patch({ source: 'website_leads', itemId: randomUUID(), status: 'new' }, 404);
    const card = { source: 'website_leads', itemId: lead.id, status: 'in_progress', title: lead.name };
    const { data: { item: created } } = await patch(card);
    assert.deepEqual(created, { ...card, detail: lead.message || lead.sourceName, sourceCreatedAt: lead.createdAt, updatedAt: created.updatedAt });
    assert.deepEqual((await coworker.request(boardPath)).data.items, [created]);
    assert.deepEqual((await companyAdministrator.request(boardPath)).data.items, [created]);
    assert.equal((await assigned.request(`${sourcePath}/${lead.id}`)).data.status, 'new');
    assert.deepEqual((await patch(card)).data.item, created);

    await activate('website_leads', false);
    assert.deepEqual((await coworker.request(boardPath)).data.items, []);
    assert.equal((await patch({ ...card, status: 'in_progress' }, 403)).data.code, 'DASHBOARD_SOURCE_DISABLED');
    await activate('website_leads', true);
    await activate('dashboard', false);
    assert.equal((await assigned.request(boardPath, { status: 403 })).data.code, 'BRANCH_PLUGIN_DISABLED');
    await activate('dashboard', true);
    assert.deepEqual((await coworker.request(boardPath)).data.items, [created]);
    const { data: { item: moved } } = await patch({ source: card.source, itemId: card.itemId, status: 'closed' });
    assert.deepEqual(moved, { ...created, status: 'closed', updatedAt: moved.updatedAt });
    await admin(`${adminBase}/branches/${wash.id}/plugins/dashboard`, { method: 'PATCH', body: { enabled: true } });
    assert.deepEqual((await offBranch.request(`${crm(wash)}/dashboard`)).data.items, []);
    assert.deepEqual((await patch({ source: card.source, itemId: card.itemId, status: null })).data, { item: null });
    assert.deepEqual((await coworker.request(boardPath)).data, { items: [] });
  });

  await t.test('Dashboard broadcasts board edits to three authorized sessions and rechecks access', async () => {
    const boardPath = `${crm(service)}/dashboard`;
    const streamPath = `${boardPath}/stream`;
    const isolatedPath = `${crm(wash)}/dashboard/stream`;
    const lead = (await assigned.request(`${crm(service)}/website-leads`)).data.leads[0];
    const card = { source: 'website_leads', itemId: lead.id };
    const patch = async (request, status) => (await request(boardPath, { method: 'PATCH', body: { ...card, status } })).data.item;
    const stream = (request) => request(streamPath, { stream: true });
    const readers = [];
    const readBoard = (reader) => readFeed(reader, 'dashboard');
    const expectBoards = async (expected, active = readers) => {
      assert.deepEqual(await Promise.all(active.map(readBoard)), active.map(() => ({ items: expected })));
    };

    await guest(streamPath, { status: 401 });
    await offBranch.request(streamPath, { status: 404 });
    await owner.request(streamPath, { method: 'POST', status: 405 });
    try {
      readers.push(...await Promise.all(authorized.map(stream)));
      await expectBoards([]);
      const created = await patch(assigned.request, 'new');
      await expectBoards([created]);
      const postponed = await patch(coworker.request, 'postponed');
      assert.equal(postponed.status, 'postponed');
      await expectBoards([postponed]);
      const realized = await patch(owner.request, 'realized');
      assert.equal(realized.status, 'realized');
      await expectBoards([realized]);
      assert.deepEqual((await assigned.request(boardPath)).data, { items: [realized] });

      const sibling = await offBranch.request(isolatedPath, { stream: true });
      try {
        assert.deepEqual(await readBoard(sibling), { items: [] });
      } finally {
        await sibling.cancel();
      }

      await activate('website_leads', false);
      await expectBoards([]);
      await activate('website_leads', true);
      await expectBoards([realized]);

      setLegacyFixtureRole(coworker, 'staff');
      try {
        await coworker.request(streamPath, { status: 403 });
        await patch(owner.request, null);
        await expectBoards([], readers.slice(0, 2));
        assert.equal((await readers[2].read()).done, true);
      } finally {
        setLegacyFixtureRole(coworker, 'manager');
      }

      await activate('dashboard', false);
      assert.ok((await Promise.all(readers.slice(0, 2).map(reader => reader.read()))).every(({ done }) => done));
      assert.equal((await owner.request(streamPath, { status: 403 })).data.code, 'BRANCH_PLUGIN_DISABLED');
      await activate('dashboard', true);
    } finally {
      await Promise.all(readers.map(reader => reader.cancel()));
    }
  });

  await activate('messenger', false);
  assert.equal(item(await readRegistry(owner.request), 'website_leads').status, 'ready');
  const noticeStream = await assigned.request(noticesPath(service) + '/stream', { stream: true });
  let preservedNotices;
  try {
    preservedNotices = websiteNotices(await readFeed(noticeStream));
    assert.equal(preservedNotices.length, 2);
    const { data: disabled } = await activate('website_leads', false);
    assert.deepEqual([item(disabled, 'website_leads').available, item(disabled, 'website_leads').status], [true, 'disabled']);
    assert.deepEqual(websiteNotices(await readFeed(noticeStream)), []);
  } finally {
    await noticeStream.cancel();
  }
  assert.deepEqual(await notices(assigned.request), []);
  await assigned.request(noticesPath(service) + '/' + preservedNotices[0].id, { method: 'PATCH', body: {}, status: 404 });
  const hidden = await assigned.request(noticesPath(service), { method: 'PATCH', body: {} });
  assert.deepEqual(websiteNotices(hidden.data), []);
  assert.deepEqual((await guest(settings.formPath, { method: 'POST', body: form })).data, { accepted: true });
  const blocked = await guest(settings.formPath, { method: 'POST', body: submission('После отключения'), status: 403 });
  assert.equal(blocked.data.code, 'BRANCH_PLUGIN_DISABLED');
  assert.equal((await owner.request(leadPath)).data.leads.length, 2);
  await admin(`${adminPlugins}/website_leads`, { method: 'PATCH', body: { available: false } });
  assert.deepEqual(await notices(assigned.request), []);
  await activate('website_leads', true);
  assert.deepEqual(await notices(assigned.request), preservedNotices);
  await activate('website_leads', false);

  await t.test('the wash website lead inbox omits company announcements across reads, live updates and marking', async () => {
    await admin(`${adminBase}/branches/${wash.id}/plugins/website_leads`, { method: 'PATCH', body: { enabled: true } });
    const { data: washForm } = await offBranch.request(`${crm(wash)}/website-leads/settings`, {
      method: 'PATCH', body: { sourceName: 'Форма записи на мойку' },
    });
    const { data: { announcement } } = await admin('/api/platform/announcements', {
      method: 'POST', status: 201,
      body: { title: 'Объявление компании', message: 'Уведомление только для общего списка', tenantId: company.id },
    });
    const announcementId = `announcement-${announcement.id}`;
    const inbox = noticesPath(wash);
    const onlyLeads = (path) => `${path}?kind=website_leads`;
    const generalInbox = `/api/t/${company.slug}/notifications`;
    const mark = { method: 'PATCH', body: {} };
    const findAnnouncement = async (path) => (await offBranch.request(path)).data.notices.find(({ id }) => id === announcementId);
    assert.equal((await findAnnouncement(inbox)).readAt, null);
    assert.deepEqual((await offBranch.request(onlyLeads(inbox))).data.notices, []);
    await offBranch.request(onlyLeads(`${inbox}/${announcementId}`), { ...mark, status: 404 });

    const stream = await offBranch.request(onlyLeads(`${inbox}/stream`), { stream: true });
    try {
      assert.deepEqual((await readFeed(stream)).notices, []);
      const { data: accepted } = await guest(washForm.formPath, { method: 'POST', body: {
        ...submission('Клиент автомойки'), consentVersion: washForm.consentVersion,
      } });
      assert.deepEqual(accepted, { accepted: true });
      const received = await readFeed(stream);
      assert.equal(received.unreadCount, 1);
      const [lead] = received.notices;
      assert.equal(lead.kind, 'website_leads');
      assert.equal(lead.readAt, null);
      assert.deepEqual((await offBranch.request(onlyLeads(inbox))).data.notices, [lead]);

      const { data: afterMark } = await offBranch.request(onlyLeads(inbox), mark);
      assert.equal(afterMark.unreadCount, 0);
      assert.equal(afterMark.notices.length, 1);
      assert.equal(afterMark.notices[0].id, lead.id);
      assert.ok(afterMark.notices[0].readAt);
      assert.deepEqual(await readFeed(stream), afterMark);
      assert.deepEqual((await owner.request(onlyLeads(inbox))).data, afterMark);
      assert.equal((await findAnnouncement(inbox)).readAt, null);
      assert.equal((await findAnnouncement(generalInbox)).readAt, null);
    } finally {
      await stream.cancel();
    }
  });

  await t.test('Tilda confirms its webhook and sends one lead and notice even if delivery is retried', async () => {
    await activate('website_leads', true);
    try {
      const settingsPath = leadPath + '/settings/webhooks';
      const create = { method: 'POST', body: { name: 'Форма Тильды', provider: 'tilda' } };
      await companyAdministrator.request(settingsPath, { ...create, status: 403 });
      const { data: { webhook, secret } } = await coworker.request(settingsPath, { ...create, status: 201 });
      const before = (await owner.request(leadPath)).data.leads.length;
      const beforeNotices = (await notices(owner.request)).length;
      const method = { method: 'POST' };
      assert.deepEqual((await guest(webhook.path, { ...method, form: { test: 'test' } })).data, { accepted: true });
      assert.deepEqual((await guest(webhook.path, {
        ...method, form: { test: 'test', 'X-Solve-Webhook-Key': secret },
      })).data, { accepted: true });
      assert.equal((await owner.request(leadPath)).data.leads.length, before);
      assert.equal((await notices(owner.request)).length, beforeNotices);

      const delivery = { Name: 'Клиент сайта', Email: 'visitor@integration.example', tranid: 'form-demo-1',
        Марка: 'Volvo', formid: 'form123', COOKIES: 'cookie-value' };
      await guest(webhook.path, { ...method, form: delivery, status: 401 });
      const input = { ...method, form: [...Object.entries(delivery), ['Услуги', 'Мойка'], ['Услуги', 'Полировка']],
        headers: { 'X-Solve-Webhook-Key': secret } };
      assert.deepEqual((await guest(webhook.path, input)).data, { accepted: true });
      assert.deepEqual((await guest(webhook.path, input)).data, { accepted: true });

      const { data: { leads } } = await owner.request(leadPath);
      assert.equal(leads.length, before + 1);
      const external = leads.find(({ sourceName }) => sourceName === 'Форма Тильды');
      assert.equal(external.email, 'visitor@integration.example');
      assert.equal(external.name, 'Клиент сайта');
      assert.equal(Object.hasOwn(external, 'fields'), false);
      const detailsPath = `${leadPath}/${external.id}`;
      const { data: { lead: details, ...legacyResponse } } = await companyAdministrator.request(detailsPath);
      assert.deepEqual(legacyResponse, external);
      assert.deepEqual(details.fields, [{ name: 'Марка', value: 'Volvo' }, { name: 'Услуги', value: 'Мойка\nПолировка' }]);
      await offBranch.request(detailsPath, { status: 404 });
      setLegacyFixtureRole(assigned, 'staff');
      try {
        await assigned.request(detailsPath, { status: 403 });
      } finally {
        setLegacyFixtureRole(assigned, 'manager');
      }
      const feed = await notices(companyAdministrator.request);
      assert.equal(feed.length, beforeNotices + 1);
      assert.equal(feed.find(({ leadId }) => leadId === external.id)?.message, 'Форма Тильды');
      assert.equal(JSON.stringify(feed).includes('Volvo'), false);
      const { data: { webhooks } } = await owner.request(leadPath + '/settings');
      assert.ok(webhooks.find(({ id }) => id === webhook.id).lastReceivedAt);
      assert.equal(JSON.stringify(webhooks).includes(secret), false);

      const { data: generic } = await owner.request(settingsPath, { method: 'POST', status: 201, body: {
        name: 'Форма другого сайта', provider: 'webhook',
        fields: { name: 'contact.name', phone: 'contact.phone', message: 'comment', eventId: 'submission' },
      } });
      assert.deepEqual((await guest(generic.webhook.path, {
        ...method, headers: { Authorization: `Bearer ${generic.secret}` }, body: {
          contact: { name: 'Второй клиент', phone: '+79000000011' }, comment: 'Вопрос с сайта', submission: 'fixture-2',
        },
      })).data, { accepted: true });
      assert.ok((await owner.request(leadPath)).data.leads.some(({ sourceName, phone, message }) =>
        sourceName === 'Форма другого сайта' && phone === '+79000000011' && message === 'Вопрос с сайта'));

      await activate('website_leads', false);
      for (const [path, request] of [
        [leadPath + '/settings', {}],
        [leadPath + '/settings', { method: 'PATCH', body: { sourceName: 'Изменение после отключения' } }],
        [leadPath + '/settings/form-key', { method: 'POST', body: {} }],
        [settingsPath, create],
        [`${settingsPath}/${webhook.id}`, { method: 'PATCH', body: { active: false } }],
        [`${settingsPath}/${webhook.id}/rotate-key`, { method: 'POST', body: {} }],
      ]) {
        const { data: denied } = await coworker.request(path, { ...request, status: 403 });
        assert.equal(denied.code, 'BRANCH_PLUGIN_DISABLED');
      }
      const { data: blocked } = await guest(webhook.path, {
        ...input, form: { ...delivery, tranid: 'form-demo-2' }, status: 403,
      });
      assert.equal(blocked.code, 'BRANCH_PLUGIN_DISABLED');
      assert.deepEqual((await guest(webhook.path, input)).data, { accepted: true });
      assert.deepEqual((await owner.request(detailsPath)).data.lead, details);
      await activate('website_leads', true);
      const { data: retained } = await owner.request(leadPath + '/settings');
      assert.deepEqual(new Set(retained.webhooks.map(({ id }) => id)), new Set([generic.webhook, ...webhooks].map(({ id }) => id)));
      assert.deepEqual(retained.webhooks.find(({ id }) => id === webhook.id), webhooks.find(({ id }) => id === webhook.id));
    } finally {
      await activate('website_leads', false);
    }
  });

  await t.test('marketing plugin is retired while cameras and independent contact plugins remain available', async () => {
    await admin(`${adminPlugins}/marketing`, { method: 'PATCH', body: { enabled: true }, status: 404 });
    const marketingPath = `${crm(service)}/branch-plugins/marketing`;
    await owner.request(marketingPath, { status: 404 });
    await owner.request(marketingPath, { method: 'PATCH', body: { config: {} }, status: 404 });
    for (const action of ['check', 'verify', 'test']) {
      await owner.request(`${marketingPath}/${action}`, { method: 'POST', body: {}, status: 404 });
    }
    const { data: publicState } = await coworker.request(`${crm(service)}/state?enterprise=service`);
    assert.equal(Object.hasOwn(publicState.branchPlugins.plugins, 'marketing'), false);
    await activate('telephony', true);
    assert.equal(item(await readRegistry(owner.request), 'telephony').enabled, true);

    const cameras = `${adminBase}/branches/${wash.id}/plugins/camera_monitoring`;
    const cameraSettings = `${crm(wash)}/branch-plugins/camera_monitoring`;
    await admin(cameras, { method: 'PATCH', body: { enabled: true } });
    const { data: initial } = await owner.request(cameraSettings);
    const source = { id: randomUUID(), name: 'Камера въезда', liveUrl: 'https://video.example.invalid/live',
      archiveUrl: 'https://video.example.invalid/archive' };
    const { data: on } = await offBranch.request(cameraSettings, { method: 'PATCH', body: { config: {
      revision: initial.config.revision, sources: [source],
    } } });
    assert.deepEqual(on.config.sources, [source]);
    await assigned.request(cameraSettings, { status: 404 });
    await washAdministrator.request(cameraSettings, { status: 403 });
    const { data: activeShift } = await washAdministrator.request(`${cameraSettings}?view=shift`);
    assert.equal(Object.hasOwn(activeShift, 'config'), false);
    assert.equal(JSON.stringify(activeShift).includes('video.example.invalid'), false);
    const cameraDescriptor = async () => (await owner.request(`${crm(wash)}/branch-plugins`)).data.plugins.camera_monitoring;
    const enabledDescriptor = await cameraDescriptor();
    assert.equal(enabledDescriptor.enabled, true);
    assert.equal(Object.hasOwn(enabledDescriptor, 'config'), false);
    assert.equal(JSON.stringify(enabledDescriptor).includes('video.example.invalid'), false);
    await admin(cameras, { method: 'PATCH', body: { enabled: false } });
    for (const [path, request] of [
      [cameraSettings, {}],
      [cameraSettings, { method: 'PATCH', body: { config: { revision: on.config.revision, sources: [] } } }],
      [`${cameraSettings}?view=shift`, {}],
      [`${cameraSettings}/check`, { method: 'POST', body: {} }],
      [`${cameraSettings}/events`, { method: 'POST', body: {} }],
    ]) {
      const { data: denied } = await owner.request(path, { ...request, status: 403 });
      assert.equal(denied.code, 'BRANCH_PLUGIN_DISABLED');
    }
    const disabledDescriptor = await cameraDescriptor();
    assert.equal(disabledDescriptor.enabled, false);
    assert.equal(Object.hasOwn(disabledDescriptor, 'config'), false);
    assert.equal(JSON.stringify(disabledDescriptor).includes('video.example.invalid'), false);
    await admin(cameras, { method: 'PATCH', body: { enabled: true } });
    assert.deepEqual((await owner.request(cameraSettings)).data.config, on.config);
    await admin(cameras, { method: 'PATCH', body: { enabled: false } });
  });

  await t.test('service and detailing keep distinct versioned merchant QR codes behind branch permissions', async () => {
    const { default: sharp } = await import('sharp');
    const image = async (background) => ({
      mime: 'image/png',
      content: (await sharp({ create: { width: 16, height: 16, channels: 3, background } }).png().toBuffer()).toString('base64'),
    });
    const [serviceQr, detailingQr] = await Promise.all([image('black'), image('white')]);
    const configPath = (branch) => `${crm(branch)}/branch-plugins/sbp`;
    const qrPath = (branch, version) => `${configPath(branch)}/qr?v=${version}`;
    const switchSbp = (branch, enabled) => admin(`${adminBase}/branches/${branch.id}/plugins/sbp`, { method: 'PATCH', body: { enabled } });
    const check = (status = 200) => owner.request(`${configPath(service)}/check`, { method: 'POST', body: {}, status });
    const save = (branch, config, status = 200, request = owner.request) => request(configPath(branch), {
      method: 'PATCH', body: { config }, status,
    });

    await save(service, { expectedVersion: 0, qrImage: serviceQr }, 403);
    await switchSbp(service, true);
    await switchSbp(detailing, true);
    const initial = (await owner.request(configPath(service))).data.plugins.sbp;
    assert.deepEqual([initial.status, initial.staticQr, initial.staticQrVersion], ['needs_setup', false, 0]);
    const checked = (await check()).data.plugins.sbp;
    assert.equal(checked.status, 'needs_setup');
    assert.ok(checked.lastCheckedAt);
    assert.equal((await assigned.request(configPath(service))).data.canConfigure, true);
    await offBranch.request(configPath(service), { status: 404 });
    await companyAdministrator.request(configPath(service), { status: 403 });
    await save(service, { expectedVersion: 0, qrImage: serviceQr }, 403, companyAdministrator.request);
    await save(service, { expectedVersion: 0, qrImage: serviceQr, removeQr: true }, 400);
    await save(service, { expectedVersion: 0, qrImage: { mime: 'image/png', content: 'dGVzdA==' } }, 400);
    const savedService = (await save(service, { expectedVersion: 0, qrImage: serviceQr }, 200, assigned.request)).data.plugins.sbp;
    assert.deepEqual([savedService.status, savedService.staticQr, savedService.staticQrVersion], ['ready', true, 1]);
    const registryEntry = item(await readRegistry(owner.request), 'sbp');
    assert.deepEqual([registryEntry.status, registryEntry.staticQr, registryEntry.staticQrVersion], ['ready', true, 1]);
    const { data: orderState } = await assigned.request(crm(service) + '/state');
    assert.equal(orderState.branchPlugins.plugins.sbp.staticQrVersion, 1);
    assert.equal(Object.hasOwn(orderState.branchPlugins.plugins.sbp, 'qrImage'), false);

    const stale = await save(service, { expectedVersion: 0, qrImage: detailingQr }, 409);
    assert.equal(stale.data.code, 'SBP_QR_VERSION_CHANGED');
    await guest(qrPath(service, 1), { status: 401 });
    await offBranch.request(qrPath(service, 1), { status: 404 });
    await assigned.request(qrPath(detailing, 1), { status: 404 });
    await assigned.request(qrPath(service, 0), { status: 404 });
    const serviceImage = await assigned.request(qrPath(service, 1));
    assert.equal(serviceImage.type, 'image/png');
    assert.equal(serviceImage.headers.get('cache-control'), 'private, no-store');
    assert.equal(serviceImage.headers.get('cross-origin-resource-policy'), 'same-origin');
    setLegacyFixtureRole(coworker, 'receptionist');
    await coworker.request(qrPath(service, 1), { status: 403 });
    setLegacyFixtureRole(coworker, 'manager');

    const savedDetailing = (await save(detailing, { expectedVersion: 0, qrImage: detailingQr })).data.plugins.sbp;
    assert.deepEqual([savedDetailing.status, savedDetailing.staticQrVersion], ['ready', 1]);
    const detailingImage = await offBranch.request(qrPath(detailing, 1));
    assert.notDeepEqual(serviceImage.data, detailingImage.data);

    const stream = await assigned.request(`${branchPlugins}/stream`, { stream: true });
    try {
      assert.equal(item(await readFeed(stream, 'plugins'), 'sbp').staticQrVersion, 1);
      const replacement = (await save(service, { expectedVersion: 1, qrImage: detailingQr })).data.plugins.sbp;
      assert.equal(replacement.staticQrVersion, 2);
      assert.equal(item(await readFeed(stream, 'plugins'), 'sbp').staticQrVersion, 2);
    } finally {
      await stream.cancel();
    }
    await assigned.request(qrPath(service, 1), { status: 404 });
    assert.deepEqual((await assigned.request(qrPath(service, 2))).data, detailingImage.data);

    await switchSbp(service, false);
    assert.equal((await check(403)).data.code, 'BRANCH_PLUGIN_DISABLED');
    await owner.request(qrPath(service, 2), { status: 403 });
    const refusedRemoval = await save(service, { expectedVersion: 2, removeQr: true }, 403);
    assert.equal(refusedRemoval.data.code, 'BRANCH_PLUGIN_DISABLED');
    const disabled = (await owner.request(configPath(service))).data.plugins.sbp;
    assert.deepEqual([disabled.status, disabled.staticQr, disabled.staticQrVersion], ['disabled', true, 2]);
    await switchSbp(service, true);
    assert.deepEqual((await assigned.request(qrPath(service, 2))).data, detailingImage.data);
    const removed = (await save(service, { expectedVersion: 2, removeQr: true })).data.plugins.sbp;
    assert.deepEqual([removed.status, removed.staticQr, removed.staticQrVersion], ['needs_setup', false, 3]);
    assert.deepEqual((await offBranch.request(qrPath(detailing, 1))).data, detailingImage.data);
  });

  await t.test('new native SBP records require activation and a QR setup, and can be replayed after disable', async () => {
    for (const [branch, plate] of [[service, 'А495АА777'], [detailing, 'А496АА777']]) {
      const base = crm(branch);
      const scope = `${adminBase}/branches/${branch.id}/plugins/sbp`;
      const switchSbp = (enabled) => admin(scope, { method: 'PATCH', body: { enabled } });
      await switchSbp(false);
      const { data: staff } = await owner.request(`${base}/catalog/employees`, {
        method: 'POST', status: 201, body: { enterprise: 'service', name: 'Исполнитель СБП' },
      });
      const { data: state } = await owner.request(`${base}/state?enterprise=service`);
      const { data: order } = await owner.request(`${base}/orders`, { method: 'POST', status: 201, body: {
        enterprise: 'service', plate, bayId: state.bays[0].id, employeeId: staff.id, status: 'in_progress',
        items: [{ name: 'Работа', price: 250 }],
      } });
      const orderPath = `${base}/orders/${order.id}`;
      const { data: ready } = await owner.request(orderPath, { method: 'PATCH', body: { enterprise: 'service', status: 'ready' } });
      const payment = { method: 'sbp', amount: 250, requestId: randomUUID() };
      const delivery = branch === detailing;
      const pay = (status, fields = payment) => delivery
        ? owner.request(orderPath, { method: 'PATCH', status, body: {
          enterprise: 'service', status: 'delivered', expectedUpdatedAt: ready.updatedAt, payment: fields,
        } })
        : owner.request(`${orderPath}/payments`, { method: 'POST', status, body: { enterprise: 'service', ...fields } });
      assert.equal((await pay(403, { ...payment, method: 'card' })).data.code, 'CARD_TERMINAL_REQUIRED');
      assert.equal((await pay(403)).data.code, 'BRANCH_PLUGIN_DISABLED');
      assert.deepEqual((await owner.request(orderPath + '/current')).data.payments, []);
      await switchSbp(true);
      const settingsPath = `${base}/branch-plugins/sbp`;
      const { staticQr, staticQrVersion } = (await owner.request(settingsPath)).data.plugins.sbp;
      if (!staticQr) {
        assert.equal((await pay(409)).data.code, 'SBP_NOT_READY');
        const { default: sharp } = await import('sharp');
        const content = (await sharp({ create: { width: 16, height: 16, channels: 3, background: 'black' } })
          .png().toBuffer()).toString('base64');
        await owner.request(settingsPath, { method: 'PATCH', body: { config: {
          expectedVersion: staticQrVersion, qrImage: { mime: 'image/png', content },
        } } });
      }
      const { data: paid } = await pay(delivery ? 200 : 201);
      assert.equal(paid.payments[0].method, 'sbp');
      await switchSbp(false);
      assert.deepEqual((await pay(delivery ? 200 : 201)).data, paid);
    }
  });

  await t.test('the paired workstation charges once and attaches the confirmed printed receipt to the native payment', async () => {
    const inn = '771234567890';
    await admin(adminBase, { method: 'PATCH', body: { inn, shareRequisites: true } });
    const base = crm(service);
    const settings = `${base}/terminal-checkout/settings`;
    const check = (status = 200) => owner.request(`${base}/branch-plugins/fiscal_receipts/check`, { method: 'POST', body: {}, status });
    const pair = { method: 'PATCH', body: { action: 'pair' } };
    await owner.request(settings, { ...pair, status: 403 });
    await admin(`${adminPlugins}/payment_terminal`, { method: 'PATCH', body: { enabled: true }, status: 404 });
    await owner.request(`${branchPlugins}/payment_terminal`, { method: 'PATCH', body: { enabled: true }, status: 404 });
    await owner.request(`${base}/branch-plugins/payment_terminal`, { status: 404 });

    const { data: staff } = await owner.request(`${base}/catalog/employees`, {
      method: 'POST', status: 201, body: { enterprise: 'service', name: 'Исполнитель' },
    });
    const { data: state } = await owner.request(`${base}/state?enterprise=service`);
    const { data: created } = await owner.request(`${base}/orders`, { method: 'POST', status: 201, body: {
      enterprise: 'service', plate: 'А498АА777', bayId: state.bays[0].id, employeeId: staff.id, status: 'in_progress',
      items: [{ name: 'Работа', price: 250 }, { name: 'Деталь', kind: 'part', price: 100 }], discount: 10,
    } });
    const orderPath = `${base}/orders/${created.id}`;
    const { data: ready } = await owner.request(orderPath, { method: 'PATCH', body: { enterprise: 'service', status: 'ready' } });
    const terminal = `${orderPath}/terminal-checkout`;
    const input = { requestId: randomUUID(), expectedUpdatedAt: ready.updatedAt, amountKopecks: 34_000 };
    const start = (body, status = 202) => assigned.request(terminal, { method: 'POST', body, status });
    const manualCard = (status) => owner.request(`${orderPath}/payments`, { method: 'POST', status, body: {
      enterprise: 'service', method: 'card', amount: 340, requestId: randomUUID(),
    } });
    assert.equal((await start(input, 403)).data.code, 'BRANCH_PLUGIN_UNAVAILABLE');
    assert.equal((await manualCard(403)).data.code, 'CARD_TERMINAL_REQUIRED');

    await activate('fiscal_receipts', true);
    const checked = (await check()).data.plugins.fiscal_receipts;
    assert.equal(checked.status, 'needs_setup');
    assert.ok(checked.lastCheckedAt);
    assert.equal((await start(input, 409)).data.code, 'TERMINAL_NOT_READY');
    assert.equal((await manualCard(403)).data.code, 'CARD_TERMINAL_REQUIRED');
    await companyAdministrator.request(settings, { ...pair, status: 403 });
    await offBranch.request(settings, { ...pair, status: 404 });
    const { data: connection } = await assigned.request(settings, pair);
    assert.equal(connection.configured, true);
    assert.equal(connection.ready, false);
    assert.match(connection.token, /^[\w-]{43}$/);
    assert.equal((await owner.request(settings)).data.token, undefined);
    assert.deepEqual(item(await readRegistry(owner.request), 'fiscal_receipts').terminalCheckout, { configured: true, ready: false });

    const id = randomUUID();
    const device = (body, status = 200, deviceId = id) => guest(connection.connectorUrl, {
      method: 'POST', status, body, headers: { Authorization: `Bearer ${connection.token}`, 'X-Solve-Terminal-Device': deviceId },
    });
    const sync = { action: 'sync', sellerInn: inn, ready: true };
    await guest(connection.connectorUrl, { method: 'POST', body: sync, status: 401 });
    assert.equal((await device(sync)).data.command, null);
    assert.equal((await device(sync, 401, randomUUID())).data.code, 'TERMINAL_DEVICE_CHANGED');
    assert.equal((await owner.request(settings)).data.ready, true);
    const registry = await readRegistry(assigned.request);
    assert.deepEqual(item(registry, 'fiscal_receipts').terminalCheckout, { configured: true, ready: true });
    assert.equal(item(registry, 'fiscal_receipts').status, 'ready');

    assert.equal((await manualCard(403)).data.code, 'CARD_TERMINAL_REQUIRED');
    assert.equal((await start({ ...input, amountKopecks: 1 }, 409)).data.code, 'TERMINAL_AMOUNT_CHANGED');
    const { data: { operation } } = await start(input);
    assert.equal(operation.bankStatus, 'queued');
    assert.equal(operation.paymentId, null);
    assert.equal((await start(input)).data.operation.id, operation.id);
    await start({ ...input, requestId: randomUUID() }, 409);
    await owner.request(settings, { ...pair, status: 409 });
    await guest(terminal, { status: 401 });
    await offBranch.request(terminal, { status: 404 });
    assert.equal((await manualCard(409)).data.code, 'TERMINAL_OPERATION_PENDING');

    const report = (result, status) => device({ action: 'report', commandId: operation.id, result }, status);
    const bank = { type: 'approved', amountKopecks: 34_000, bankReference: 'test-acquirer/one-sale' };
    await report(bank, 409);
    const { data: { command } } = await device(sync);
    assert.equal(command.dispatch, 'execute');
    assert.equal(command.amountKopecks, 34_000);
    assert.equal(command.receipt.seller.inn, inn);
    assert.deepEqual(command.receipt.items.map(({ kind }) => kind), ['service', 'product']);
    assert.equal(command.receipt.items.reduce((sum, item) => sum + item.amountKopecks, 0), 34_000);
    await report({ type: 'bank_unknown' });
    assert.equal((await device(sync)).data.command.dispatch, 'reconcile');
    await activate('fiscal_receipts', false);
    assert.equal((await check(403)).data.code, 'BRANCH_PLUGIN_DISABLED');
    assert.equal(item(await readRegistry(assigned.request), 'fiscal_receipts').status, 'disabled');
    assert.equal((await start({ ...input, requestId: randomUUID() }, 403)).data.code, 'TERMINAL_PLUGINS_DISABLED');
    const { data: { operation: authorized } } = await report(bank);
    assert.equal(authorized.receiptStatus, 'pending');
    assert.ok(authorized.paymentId);
    assert.equal((await report(bank)).data.operation.paymentId, authorized.paymentId);

    const receipt = { type: 'receipt_issued', amountKopecks: 34_000, sellerInn: inn, printed: true,
      fn: '9282440300680225', fd: '823', fp: '3571628031', issuedAt: new Date().toISOString(), url: 'https://receipts.example/823' };
    await report({ ...receipt, sellerInn: '771234567891' }, 409);
    await report({ type: 'receipt_failed' });
    assert.equal((await device(sync)).data.command.dispatch, 'reconcile');
    const { data: { operation: completed } } = await report(receipt);
    assert.equal(completed.receiptStatus, 'issued');
    assert.equal(completed.receipt.url, receipt.url);
    assert.equal(completed.paymentId, authorized.paymentId);
    assert.equal((await device(sync)).data.command, null);
    assert.deepEqual((await assigned.request(terminal)).data.operations, [completed]);
    assert.equal((await start(input)).data.operation.id, operation.id);

    const { data: hydrated } = await owner.request(`${base}/state?enterprise=service`);
    const paid = hydrated.orders.find(({ id }) => id === ready.id);
    assert.equal(paid.paid, 340);
    assert.equal(paid.payments.length, 1);
    assert.equal(paid.payments[0].id, completed.paymentId);
    await activate('fiscal_receipts', true);
    assert.equal((await owner.request(settings)).data.configured, true);
    assert.equal((await owner.request(settings, { method: 'PATCH', body: { action: 'disconnect' } })).data.configured, false);
    await device(sync, 401);
    assert.equal((await assigned.request(terminal)).data.operations[0].receipt.fp, receipt.fp);
  });
});

test('company links, branch grants and financial records preserve company scope', { timeout: 30_000 }, async (t) => {
  const as = await startServer(t);
  const publicApi = as();
  const admin = as((await publicApi('/api/platform/login', { method: 'POST', body: { email, password } })).cookie);
  const createCompany = async (slug, inn) => {
    const { data: company } = await admin('/api/platform/companies', {
      method: 'POST', body: { name: slug, slug, inn }, status: 201,
    });
    const path = `/api/platform/companies/${company.id}`;
    const { data: [branch] } = await admin(`${path}/branches`);
    return { ...company, path, branch };
  };
  const a = await createCompany('test-a', '1234567890');
  const b = await createCompany('test-b', '1234567891');
  const { data: branchA2 } = await admin(`${a.path}/branches`, { method: 'POST', body: { name: 'Second branch' } });
  const { data: { plan } } = await admin('/api/platform/plans', {
    method: 'POST',
    body: { code: 'test-plan', name: 'Test plan', amountKopecks: 25_000, includedUsers: 5, vatLabel: 'Test tax label' },
  });
  await admin('/api/platform/subscriptions', { method: 'POST', body: { tenantId: a.id, planId: plan.id, trialDays: 14 } });
  await admin('/api/platform/subscriptions', { method: 'POST', body: { tenantId: b.id, planId: plan.id } });

  const addMember = async (company, role, branchIds = []) => {
    const formerRole = ['staff', 'accountant'].includes(role);
    const { data: invite } = await admin(`${company.path}/invitations`, {
      method: 'POST', body: { email: `${role}-${company.slug}@integration.example`, role: formerRole ? 'manager' : role, branchIds }, status: 201,
    });
    const { data: { user }, cookie } = await publicApi('/api/tenant/invitations/accept', {
      method: 'POST', body: { token: invite.link.split('#')[1], email: invite.email, password },
    });
    if (formerRole) restoreLegacyMembership(as, company.id, user.id, role);
    return { id: user.id, cookie, request: as(cookie) };
  };
  const staff = await addMember(a, 'staff', [a.branch.id]);
  const ownerA = await addMember(a, 'owner');
  const ownerB = await addMember(b, 'owner');
  const accountant = await addMember(b, 'accountant');
  const sessionStream = (company) => `/api/tenant/session/stream?slug=${company.slug}`;
  const guest = await publicApi(sessionStream(a), { stream: true });
  assert.deepEqual(await readFeed(guest, 'session'), { status: 'signed_out' });
  assert.equal((await guest.read()).done, true);
  const { data: trialSession } = await ownerA.request(`/api/tenant/session?slug=${a.slug}`);
  const { data: staffSession } = await staff.request(`/api/tenant/session?slug=${a.slug}`);
  assert.equal(trialSession.access.status, 'trial');
  assert.equal(trialSession.access.canWrite, true);
  assert.equal(typeof trialSession.billingRevision, 'number');
  assert.equal(typeof trialSession.teamRevision, 'string');
  assert.equal(Object.hasOwn(staffSession, 'billingRevision'), false);
  assert.equal(Object.hasOwn(staffSession, 'teamRevision'), false);
  const workspace = (company, branch) => `/api/t/${company.slug}/b/${branch.id}/state?enterprise=service`;
  const orderInB = `/api/t/${b.slug}/b/${b.branch.id}/orders`;
  const restrictedSession = await ownerB.request(`/api/tenant/session?slug=${b.slug}`);
  assert.equal(restrictedSession.data.access.status, 'restricted');
  assert.ok(restrictedSession.data.access.canRead && !restrictedSession.data.access.canWrite);
  await ownerB.request(workspace(b, b.branch));
  const newOrder = { enterprise: 'service', plate: 'А514АА777', clientName: 'Проверка подписки' };
  await ownerB.request(orderInB, { method: 'POST', body: newOrder, status: 403 });
  const notices = (company) => `/api/t/${company.slug}/b/${company.branch.id}/notifications`;
  const portalNotices = (company) => `/api/t/${company.slug}/notifications`;

  await t.test('platform plugin activation and legacy grants are independently authorized and isolated', async () => {
    const adminPath = (company, branch) => `${company.path}/branches/${branch.id}/plugins`;
    const crmPath = (company, branch) => `/api/t/${company.slug}/b/${branch.id}/plugins`;
    const shape = ({ data }, key) => {
      const { available, enabled, status } = data.plugins.find((plugin) => plugin.key === key);
      return [available, enabled, status];
    };
    const key = 'camera_monitoring';
    const platformPath = adminPath(a, a.branch);
    const tenantPath = crmPath(a, a.branch);
    const grant = (available) => admin(`${platformPath}/${key}`, { method: 'PATCH', body: { available } });
    const activate = (enabled) => admin(`${platformPath}/${key}`, { method: 'PATCH', body: { enabled } });
    assert.deepEqual((await admin(platformPath)).data.plugins.map(({ key }) => key), branchPluginKeys);
    await publicApi(tenantPath, { status: 401 });
    await ownerA.request(platformPath, { status: 401 });
    await ownerA.request(crmPath(a, b.branch), { status: 404 });
    await admin(adminPath(a, b.branch), { status: 404 });
    await ownerB.request(tenantPath, { status: 403 });
    await staff.request(`${tenantPath}/${key}`, { method: 'PATCH', body: { enabled: true }, status: 403 });
    const denied = await ownerA.request(`${tenantPath}/${key}`, { method: 'PATCH', body: { enabled: true }, status: 403 });
    assert.equal(denied.data.code, 'BRANCH_PLUGIN_PLATFORM_ONLY');
    assert.deepEqual(shape(await activate(false), key), [false, false, 'unavailable']);
    assert.deepEqual(shape(await grant(true), key), [true, false, 'disabled']);
    assert.deepEqual(shape(await activate(true), key), [true, true, 'needs_setup']);
    assert.deepEqual(shape(await ownerA.request(tenantPath), key), [true, true, 'needs_setup']);
    assert.deepEqual(shape(await ownerA.request(tenantPath), 'fiscal_receipts'), [false, false, 'unavailable']);
    assert.deepEqual(shape(await ownerA.request(crmPath(a, branchA2)), key), [false, false, 'unavailable']);
    assert.deepEqual(shape(await ownerB.request(crmPath(b, b.branch)), key), [false, false, 'unavailable']);
    assert.deepEqual(shape(await grant(false), key), [false, false, 'unavailable']);
    assert.deepEqual(shape(await grant(true), key), [true, true, 'needs_setup']);
    assert.deepEqual(shape(await activate(false), key), [true, false, 'disabled']);
  });

  await t.test('closed-order edit survives a handover with both servers running', async (peerTest) => {
    const oldOwner = ownerA.request;
    const branchPath = `/api/t/${a.slug}/b/${branchA2.id}`;
    const orders = branchPath + '/orders';
    const { data: { bays: [bay] } } = await oldOwner(branchPath + '/state?enterprise=service');
    const { data: assignee } = await oldOwner(branchPath + '/catalog/employees', {
      method: 'POST', status: 201, body: { enterprise: 'service', name: 'Мастер филиала' },
    });
    const { data: record } = await oldOwner(orders, { method: 'POST', status: 201, body: {
      ...newOrder, bayId: bay.id, employeeId: assignee.id, items: [{ name: 'Работа для проверки редактирования', price: 100 }],
    } });
    const path = `${orders}/${record.id}`;
    let closed = record;
    for (const status of ['in_progress', 'ready', 'delivered']) {
      ({ data: closed } = await oldOwner(path, { method: 'PATCH', body: { enterprise: 'service', status } }));
    }
    const access = async (actor, expectedUpdatedAt) => {
      const { data } = await actor(path + '/edit-access', { method: 'POST', body: { confirmed: true, expectedUpdatedAt } });
      assert.equal(data.updatedAt, expectedUpdatedAt);
      return data.editToken;
    };
    const edit = (actor, editToken, fields, status = 200) =>
      actor(path, { method: 'PATCH', body: { enterprise: 'service', editToken, ...fields }, status });
    await oldOwner(path + '/edit-access', { method: 'POST', body: { password: 'Invalid legacy password' }, status: 403 });
    const { data: legacyGrant } = await oldOwner(path + '/edit-access', { method: 'POST', body: { password } });
    assert.equal(legacyGrant.updatedAt, closed.updatedAt);
    assert.match(legacyGrant.editToken, /^[\da-f]{64}$/);
    const token = await access(oldOwner, closed.updatedAt);

    const asPeer = await as.startPeer(peerTest);
    const newOwner = asPeer(ownerA.cookie);
    const { cookie: otherSession } = await asPeer()('/api/tenant/login', { method: 'POST', body: {
      email: `owner-${a.slug}@integration.example`, password,
    } });
    assert.notEqual(otherSession, ownerA.cookie);
    assert.equal((await edit(asPeer(otherSession), token, { notes: 'Чужая сессия' }, 403)).data.code, 'ORDER_CLOSED_EDIT_REQUIRED');
    await edit(newOwner, token, { mileage: -1 }, 400);
    const { data: edited } = await edit(newOwner, token, { notes: 'Сохранено после переключения' });
    assert.equal(edited.notes, 'Сохранено после переключения');
    assert.equal((await edit(oldOwner, token, { notes: 'Повтор' }, 403)).data.code, 'ORDER_CLOSED_EDIT_REQUIRED');

    const unchangedToken = await access(newOwner, edited.updatedAt);
    const { data: unchanged } = await edit(oldOwner, unchangedToken, { notes: edited.notes });
    assert.equal(unchanged.updatedAt, edited.updatedAt);
    assert.equal((await edit(newOwner, unchangedToken, { notes: 'Повтор' }, 403)).data.code, 'ORDER_CLOSED_EDIT_REQUIRED');
  });

  await publicApi('/api/platform/announcements/stream', { status: 401 });
  const announcementStream = await admin('/api/platform/announcements/stream', { stream: true });
  let global;
  try {
    await readFeed(announcementStream, 'announcements');
    ({ data: { announcement: global } } = await admin('/api/platform/announcements', {
      method: 'POST', body: { title: 'Общее сообщение', message: 'Новая возможность CRM' }, status: 201,
    }));
    assert.equal((await readFeed(announcementStream, 'announcements')).revision, global.id);
  } finally {
    await announcementStream.cancel();
  }
  const reader = await ownerA.request(notices(a) + '/stream', { stream: true });
  try {
    const firstFeed = await readFeed(reader);
    assert.ok(firstFeed.notices.some(({ id }) => id === `announcement-${global.id}`));
    const { data: { announcement: targeted } } = await admin('/api/platform/announcements', {
      method: 'POST', body: { title: 'Только для первого сервиса', message: 'Уведомление компании', tenantId: a.id }, status: 201,
    });
    const targetedId = `announcement-${targeted.id}`;
    assert.ok((await readFeed(reader)).notices.some(({ id, readAt }) => id === targetedId && !readAt));
    await ownerB.request(notices(b) + '/' + targetedId, { method: 'PATCH', body: {}, status: 404 });
    assert.equal((await ownerB.request(notices(b))).data.notices.some(({ id }) => id === targetedId), false);
    await staff.request(portalNotices(a), { method: 'PATCH', body: {} });
    assert.equal((await staff.request(notices(a))).data.unreadCount, 0);
    assert.ok((await ownerA.request(notices(a))).data.notices.some(({ id, readAt }) => id === targetedId && !readAt));

    const aSupport = `/api/t/${a.slug}/support`;
    const adminUnread = '/api/platform/support/unread';
    const adminUpdates = '/api/platform/updates';
    const push = '/api/platform/push';
    async function platformMember(role) {
      const { data: invitation } = await admin('/api/platform/team/invitations', { method: 'POST', status: 201, body: {
        email: `${role}@integration.example`, role,
      } });
      const { cookie } = await publicApi('/api/tenant/invitations/accept', { method: 'POST', body: {
        token: invitation.link.split('#')[1], email: invitation.email, password,
      } });
      return as(cookie);
    }
    const viewer = await platformMember('viewer');
    const finance = await platformMember('finance');
    const unread = async (account) => (await account(adminUnread)).data.supportUnread;
    await publicApi(adminUnread, { status: 401 });
    await finance(adminUnread, { status: 403 });
    await finance(push, { status: 403 });
    assert.deepEqual((await admin(push)).data, { publicKey: null });
    await admin(push, { method: 'POST', body: { subscription: {} }, status: 503 });
    assert.equal(await unread(admin), 0);

    const supportFile = (name, type, content) => ({ name, type, base64: Buffer.from(content).toString('base64') });
    const firstFile = supportFile('Скриншот CRM.png', 'image/png', 'Содержимое тестового файла');
    const open = { topic: 'Проверка поддержки', message: '', chat: true, requestId: 'initial-support', attachments: [firstFile] };
    const arrival = await admin(adminUpdates, { stream: true });
    const portalReader = await staff.request(portalNotices(a) + '/stream', { stream: true });
    let ticket;
    try {
      const portalBefore = await readFeed(portalReader);
      assert.equal((await readFeed(arrival, 'platform')).supportUnread, 0);
      ({ data: { case: ticket } } = await staff.request(aSupport, { method: 'POST', body: open }));
      assert.equal((await readFeed(arrival, 'platform')).supportUnread, 1);
      assert.notEqual((await readFeed(portalReader)).supportRevision, portalBefore.supportRevision);
    } finally {
      await Promise.all([arrival.cancel(), portalReader.cancel()]);
    }
    assert.equal((await staff.request(notices(a))).data.supportRevision, null);
    assert.ok(!(await staff.request(portalNotices(a))).data.notices.some(({ kind }) => kind === 'support'));
    const { data: retried } = await staff.request(aSupport, { method: 'POST', body: open });
    assert.deepEqual([retried.reused, retried.case.id], [false, ticket.id]);
    await staff.request(aSupport, { method: 'POST', body: { ...open, attachments: [] }, status: 400 });
    await staff.request(aSupport, { method: 'POST', body: {
      ...open, attachments: [supportFile(firstFile.name, firstFile.type, 'Другое содержимое')],
    }, status: 409 });
    const { data: existing } = await staff.request(aSupport, { method: 'POST', body: { ...open, requestId: 'next-support' } });
    assert.deepEqual([existing.reused, existing.case.id], [true, ticket.id]);
    await ownerB.request(`/api/t/${b.slug}/support/${ticket.id}/messages`, { status: 404 });
    await staff.request(`${aSupport}/${ticket.id}`, { method: 'PATCH', body: { status: 'closed' }, status: 404 });

    const adminTicket = '/api/platform/support/' + ticket.id;
    const tenantTicket = aSupport + '/' + ticket.id;
    const { data: { messages: [initialMessage] } } = await admin(adminTicket + '/messages');
    assert.deepEqual((await staff.request(tenantTicket + '/messages', { method: 'POST', body: open })).data.message, initialMessage);
    const markRead = async (account, messageId, status = 200) => (await account(adminTicket + '/read', {
      method: 'PATCH', body: { messageId }, status,
    })).data.supportUnread;
    assert.equal(await unread(admin), 1);
    assert.equal(await unread(viewer), 1);
    await markRead(finance, initialMessage.id, 403);
    await markRead(staff.request, initialMessage.id, 401);
    const financeUpdates = await finance(adminUpdates, { stream: true });
    try {
      assert.equal(Object.hasOwn(await readFeed(financeUpdates, 'platform'), 'supportUnread'), false);
    } finally {
      await financeUpdates.cancel();
    }
    const reading = await admin(adminUpdates, { stream: true });
    try {
      assert.equal((await readFeed(reading, 'platform')).supportUnread, 1);
      assert.equal(await markRead(admin, initialMessage.id), 0);
      assert.equal((await readFeed(reading, 'platform')).supportUnread, 0);
    } finally {
      await reading.cancel();
    }
    assert.equal(await unread(viewer), 1);
    assert.equal(await markRead(viewer, initialMessage.id), 0);
    const [initialFile] = initialMessage.attachments;
    assert.deepEqual(initialFile, { id: initialFile.id, name: firstFile.name, type: firstFile.type, size: Buffer.from(firstFile.base64, 'base64').length });
    const initialDownload = '/attachments/' + initialFile.id;
    const download = await admin(adminTicket + initialDownload);
    assert.deepEqual(download.data, Buffer.from(firstFile.base64, 'base64'));
    assert.equal(download.type, 'application/octet-stream');
    assert.match(download.headers.get('content-disposition'), /^attachment;.*filename\*=UTF-8''/);
    assert.ok(download.headers.get('content-disposition').endsWith(encodeURIComponent(firstFile.name)));
    assert.equal(download.headers.get('cache-control'), 'private, no-store');
    assert.equal(download.headers.get('x-content-type-options'), 'nosniff');
    assert.match(download.headers.get('content-security-policy'), /sandbox/);
    const otherStaff = await addMember(a, 'manager', [a.branch.id]);
    await otherStaff.request(tenantTicket + initialDownload, { status: 404 });
    await ownerB.request(`/api/t/${b.slug}/support/${ticket.id}` + initialDownload, { status: 404 });
    await staff.request(adminTicket + initialDownload, { status: 401 });
    await publicApi(tenantTicket + initialDownload, { status: 401 });
    assert.deepEqual((await ownerA.request(tenantTicket + initialDownload)).data, download.data);
    const replyFile = supportFile('Инструкция.html', 'text/html', '<h1>Пример вложения</h1>');
    const reply = { message: '', requestId: 'reliable-response-1', attachments: [replyFile] };
    const invalid = (attachments, status) => staff.request(tenantTicket + '/messages', { method: 'POST', body: { message: '', attachments }, status });
    await invalid([], 400);
    await invalid([firstFile, firstFile, firstFile, firstFile], 400);
    await invalid([{ ...firstFile, base64: '$$$=' }], 400);
    await invalid([supportFile('Большой.bin', '', Buffer.alloc(5 * 1024 * 1024 + 1))], 413);
    await publicApi('/api/platform/support/stream', { status: 401 });
    const adminSupportStream = await admin('/api/platform/support/stream', { stream: true });
    let message;
    try {
      const initial = await readFeed(adminSupportStream, 'support');
      ({ data: { message } } = await admin(adminTicket + '/messages', { method: 'POST', body: reply }));
      assert.notEqual((await readFeed(adminSupportStream, 'support')).revision, initial.revision);
    } finally {
      await adminSupportStream.cancel();
    }
    assert.deepEqual((await admin(adminTicket + '/messages', { method: 'POST', body: reply })).data.message, message);
    const replyDownload = '/attachments/' + message.attachments[0].id;
    const downloadedReply = await staff.request(tenantTicket + replyDownload);
    assert.deepEqual(downloadedReply.data, Buffer.from(replyFile.base64, 'base64'));
    assert.equal(downloadedReply.type, 'application/octet-stream');
    assert.match(downloadedReply.headers.get('content-disposition'), /^attachment;/);
    await admin(adminTicket + replyDownload, { method: 'PATCH', body: { status: 'closed' }, status: 404 });
    const responseNotice = (await staff.request(portalNotices(a))).data.notices.find(({ kind }) => kind === 'support');
    assert.deepEqual([responseNotice.caseId, responseNotice.supportMessageId, responseNotice.readAt], [ticket.id, message.id, null]);
    assert.equal(responseNotice.message, 'Ответ доступен в чате поддержки.');
    assert.ok(!responseNotice.message.includes(replyFile.name));
    assert.ok(!(await ownerA.request(portalNotices(a))).data.notices.some(({ id }) => id === responseNotice.id));
    await ownerB.request(portalNotices(b) + '/' + responseNotice.id, { method: 'PATCH', body: {}, status: 404 });
    await staff.request(portalNotices(a) + '/' + responseNotice.id, { method: 'PATCH', body: {} });
    assert.ok((await staff.request(portalNotices(a))).data.notices.find(({ id }) => id === responseNotice.id).readAt);
    assert.ok(!(await staff.request(notices(a))).data.notices.some(({ id }) => id === responseNotice.id));
    assert.equal(await unread(admin), 0);
    const followup = { message: 'Уточнение от клиента', requestId: 'customer-followup' };
    const sendFollowup = () => staff.request(tenantTicket + '/messages', { method: 'POST', body: followup });
    const { data: { message: customerMessage } } = await sendFollowup();
    assert.deepEqual((await sendFollowup()).data.message, customerMessage);
    assert.equal(await unread(admin), 1);
    assert.equal(await unread(viewer), 1);
    assert.equal(await markRead(admin, customerMessage.id), 0);
    assert.equal(await markRead(admin, initialMessage.id), 0);
    assert.equal(await unread(viewer), 1);
    await admin(adminTicket, { method: 'PATCH', body: { status: 'closed' } });
    assert.equal(await unread(viewer), 0);
    const closureNotices = (await staff.request(portalNotices(a))).data.notices.filter(({ kind }) => kind === 'support');
    assert.deepEqual(closureNotices.map(({ caseId, supportMessageId, readAt }) => [caseId, supportMessageId, readAt]), [[ticket.id, null, null]]);
    await staff.request(`${aSupport}/${ticket.id}/messages`, { method: 'POST', body: { message: 'Уже закрыто' }, status: 409 });
    assert.deepEqual((await staff.request(tenantTicket + '/messages')).data.messages, [initialMessage, message, customerMessage]);
    assert.deepEqual((await staff.request(tenantTicket + replyDownload)).data, downloadedReply.data);
    assert.equal((await staff.request(aSupport)).data.cases[0].status, 'closed');

    const standalone = as((await publicApi('/api/service-auth/login', { method: 'POST', body: { login: 'integration-local', password } })).cookie);
    const legacyFeed = (await standalone('/api/notifications')).data;
    assert.deepEqual(legacyFeed.notices.map(({ id }) => id), [`announcement-${global.id}`]);
    const localTicket = (await standalone('/api/service/support', { method: 'POST', body: open })).data.case;
    assert.equal(localTicket.local, true);
    assert.ok((await admin('/api/platform/support')).data.cases.some(({ id }) => id === localTicket.id));
    await staff.request(`${aSupport}/${localTicket.id}/messages`, { status: 404 });
    await standalone(`/api/service/support/${ticket.id}/messages`, { status: 404 });
    const legacyTicket = `/api/service/support/${localTicket.id}`;
    const localHistory = (await standalone(legacyTicket + '/messages')).data;
    const localFile = localHistory.messages[0].attachments[0];
    await standalone(legacyTicket + initialDownload, { status: 404 });
    assert.deepEqual((await standalone(legacyTicket + '/attachments/' + localFile.id)).data, download.data);
    await admin(`/api/platform/support/${localTicket.id}`, { method: 'PATCH', body: { status: 'closed' } });
    assert.ok(!(await standalone('/api/notifications')).data.notices.some(({ caseId }) => caseId === localTicket.id));
    assert.equal((await standalone('/api/service/support')).data.cases.find(({ id }) => id === localTicket.id).status, 'closed');
    assert.deepEqual((await standalone(legacyTicket + '/attachments/' + localFile.id)).data, download.data);
    assert.ok(!(await staff.request(portalNotices(a))).data.notices.some(({ caseId }) => caseId === localTicket.id));
  } finally {
    await reader.cancel();
  }

  const { data: routing } = await staff.request(`/api/tenant/session?slug=${b.slug}`);
  assert.equal(routing.status, 'redirect');
  assert.equal(routing.path, `/t/${a.slug}`);
  assert.deepEqual(routing.choices.map(({ id }) => id), [a.id]);
  await staff.request(workspace(b, b.branch), { status: 403 });
  await staff.request(workspace(a, b.branch), { status: 404 });
  assert.deepEqual((await staff.request(workspace(a, a.branch))).data.orders, []);
  await staff.request(workspace(a, branchA2), { status: 404 });
  const memberPath = `${a.path}/members/${staff.id}`;
  const team = await ownerA.request(sessionStream(a), { stream: true });
  try {
    const before = (await readFeed(team, 'session')).teamRevision;
    await admin(memberPath, { method: 'PATCH', body: { branchIds: [branchA2.id] } });
    const changed = (await readFeed(team, 'session')).teamRevision;
    assert.notEqual(changed, before);
    const { data: temporaryInvite } = await admin(`${a.path}/invitations`, {
      method: 'POST', body: { email: 'temporary-invite@integration.example', role: 'manager', branchIds: [branchA2.id] }, status: 201,
    });
    const issued = (await readFeed(team, 'session')).teamRevision;
    assert.notEqual(issued, changed);
    await admin(`${a.path}/invitations/${temporaryInvite.id}`, { method: 'DELETE' });
    assert.notEqual((await readFeed(team, 'session')).teamRevision, issued);
    const { data: otherCompany } = await ownerB.request(`/api/tenant/session?slug=${b.slug}`);
    assert.equal(otherCompany.teamRevision, restrictedSession.data.teamRevision);
  } finally {
    await team.cancel();
  }
  await staff.request(workspace(a, a.branch), { status: 404 });
  await staff.request(workspace(a, branchA2));
  await admin(memberPath, { method: 'PATCH', body: { status: 'revoked' } });
  await staff.request(workspace(a, branchA2), { status: 403 });

  const { data: pending } = await admin(`${a.path}/invitations`, {
    method: 'POST', body: { email: 'pending-branch@integration.example', role: 'manager', branchIds: [branchA2.id] }, status: 201,
  });
  const acceptPending = (status) => publicApi('/api/tenant/invitations/accept', {
    method: 'POST', body: { token: pending.link.split('#')[1], email: pending.email, password }, status,
  });
  await admin(`${a.path}/branches/${branchA2.id}`, { method: 'PATCH', body: { status: 'archived' } });
  assert.equal((await acceptPending(400)).data.code, 'INVITE_ASSIGNMENT_UNAVAILABLE');
  await admin(memberPath, { method: 'PATCH', body: { status: 'active' }, status: 400 });
  await admin(`${a.path}/branches/${branchA2.id}`, { method: 'PATCH', body: { status: 'active' } });
  const { cookie: pendingAccess } = await acceptPending(200);
  await as(pendingAccess)(workspace(a, branchA2));

  await admin('/api/platform/settings', {
    method: 'PUT', body: { seller: { legalName: 'Test seller', inn: '1234567890', bankName: 'Test bank', bik: '012345678', account: '01234567890123456789' } },
  });
  const issueInvoice = async ({ id }) => (await admin('/api/platform/invoices', { method: 'POST', body: { tenantId: id } })).data.invoice;
  const invoiceA = await issueInvoice(a);
  const invoiceB = await issueInvoice(b);
  const { data: { notifications: delivery } } = await admin('/api/platform/notifications');
  assert.equal(delivery.find(({ invoiceId, kind }) => invoiceId === invoiceB.id && kind === 'invoice_issued').status, 'skipped');
  const { data: accountantNotices } = await accountant.request(portalNotices(b));
  const invoiceNotice = accountantNotices.notices.find(({ kind, title }) => kind === 'billing' && title.includes(invoiceB.reference));
  assert.equal(invoiceNotice?.invoiceId, invoiceB.id);
  assert.equal(invoiceNotice.documentId, null);
  await accountant.request(notices(b), { status: 403 });
  const invoicePath = (company, invoice) => `/api/t/${company.slug}/billing/invoices/${invoice.id}/pdf`;
  const pdf = await ownerA.request(invoicePath(a, invoiceA));
  assert.equal(pdf.type, 'application/pdf');
  assert.equal(pdf.data.subarray(0, 5).toString(), '%PDF-');
  await ownerA.request(invoicePath(a, invoiceB), { status: 404 });
  await ownerB.request(invoicePath(a, invoiceA), { status: 403 });
  const { data: { document } } = await admin('/api/platform/documents', { method: 'POST', body: {
    tenantId: a.id, invoiceId: invoiceA.id, kind: 'act', number: 'ACT-TEST-1', documentDate: '2025-01-10',
    fileName: 'service-act.pdf', contentBase64: pdf.data.toString('base64'),
  } });
  const { data: payerInbox } = await ownerA.request(notices(a));
  assert.ok(payerInbox.notices.some(({ kind, invoiceId, documentId }) => kind === 'billing' && invoiceId === invoiceA.id && documentId === document.id));
  assert.ok(payerInbox.notices.every(({ invoiceId }) => invoiceId !== invoiceB.id));
  const { data: staffInbox } = await as(pendingAccess)(portalNotices(a));
  assert.ok(staffInbox.notices.every(({ kind }) => kind !== 'billing'));

  const payment = {
    externalId: 'test-bank-operation', occurredAt: new Date(Date.now() - 60_000).toISOString(),
    amountKopecks: invoiceB.amountKopecks, invoiceId: invoiceB.id, reason: 'Verified fixture',
  };
  const settle = () => admin('/api/platform/payments', { method: 'POST', body: payment }).then(({ data }) => data);
  const paidSession = await ownerB.request(sessionStream(b), { stream: true });
  const waitingForPayment = await readFeed(paidSession, 'session');
  assert.equal(waitingForPayment.access.canWrite, false);
  const first = await settle();
  const activatedSession = await readFeed(paidSession, 'session');
  assert.equal(activatedSession.access.canWrite, true);
  assert.ok(activatedSession.billingRevision > waitingForPayment.billingRevision);
  await paidSession.cancel();
  const retry = await settle();
  assert.equal(retry.payment.id, first.payment.id);
  assert.equal(retry.invoice.status, 'paid');
  assert.equal(retry.invoice.paidKopecks, invoiceB.amountKopecks);
  assert.equal((await admin('/api/platform/payments')).data.payments.length, 1);
  const activeSession = await ownerB.request(`/api/tenant/session?slug=${b.slug}`);
  assert.equal(activeSession.data.access.status, 'active');
  assert.equal(activeSession.data.access.canWrite, true);
  assert.ok(activeSession.data.billingRevision > restrictedSession.data.billingRevision);
  const { data: tenantBilling } = await ownerB.request(`/api/t/${b.slug}/billing`);
  assert.equal(tenantBilling.invoices.find(({ id }) => id === invoiceB.id).status, 'paid');
  assert.equal(tenantBilling.subscription.paidThrough, invoiceB.periodEnd);
  await ownerB.request(orderInB, { method: 'POST', body: newOrder, status: 201 });

  await t.test('public approval links keep their original branch after a company slug changes', async () => {
    const { data: order } = await ownerB.request(orderInB, { method: 'POST', status: 201, body: {
      ...newOrder, plate: 'А515АА777', items: [
        { id: 'repair', name: 'Дополнительный ремонт', price: 900, approval: 'pending', approvalReason: 'Обнаружен дефект' },
      ],
    } });
    const { data: { token } } = await ownerB.request(`${orderInB}/${order.id}/approval-link`, { method: 'POST', body: {}, status: 201 });
    const originalBranchPath = `/t/${b.slug}/b/${b.branch.id}`;
    const viewApproval = (branchPath, status = 200) => publicApi('/api/customer-approval/view', {
      method: 'POST', body: { token, branchPath }, status,
    });
    const { data: original } = await viewApproval(originalBranchPath);
    assert.equal(original.orderNumber, order.number);
    assert.equal(original.items[0].status, 'pending');

    const slug = 'renamed-test-b';
    await admin(b.path, { method: 'PATCH', body: { slug } });
    const { data: alias } = await ownerB.request(`/api/tenant/session?slug=${b.slug}`);
    assert.equal(alias.status, 'redirect');
    assert.equal(alias.path, `/t/${slug}`);
    assert.deepEqual((await viewApproval(originalBranchPath)).data, original);
    assert.deepEqual((await viewApproval(`/t/${slug}/b/${b.branch.id}`)).data, original);
    await viewApproval(`/t/${b.slug}/b/${a.branch.id}`, 404);
    await viewApproval(`/t/${a.slug}/b/${a.branch.id}`, 404);

    const { data: response } = await publicApi('/api/customer-approval/respond', {
      method: 'POST', body: { token, branchPath: originalBranchPath, itemId: 'repair', decision: 'approved' },
    });
    assert.equal(response.items[0].status, 'approved');
    const { data: saved } = await ownerB.request(`/api/t/${slug}/b/${b.branch.id}/orders/${order.id}/current`);
    assert.equal(saved.items[0].approval, 'approved');
  });
});

test('platform owners can reset an eligible client password across existing tenant sessions', { timeout: 20_000 }, async (t) => {
  const as = await startServer(t);
  const publicApi = as();
  const { data: { user: adminUser }, cookie: adminCookie } = await publicApi('/api/platform/login', {
    method: 'POST', body: { email, password },
  });
  const admin = as(adminCookie);
  const access = '/api/platform/client-access';
  const clientEmail = 'shared-client@integration.example';
  const newPassword = 'A new integration-only password';

  async function company(slug) {
    const { data } = await admin('/api/platform/companies', { method: 'POST', status: 201, body: { name: slug, slug } });
    return { ...data, path: `/api/platform/companies/${data.id}` };
  }

  async function invitation(path, address, role) {
    return (await admin(`${path}/invitations`, { method: 'POST', status: 201, body: { email: address, role } })).data;
  }

  function accept(invite) {
    return publicApi('/api/tenant/invitations/accept', { method: 'POST', body: { token: invite.link.split('#')[1], email: invite.email, password } });
  }

  function reset(request, organization, userId, candidate, status = 200) {
    return request(`${access}/${organization.id}/${userId}/password`, { method: 'POST', body: { password: candidate }, status });
  }

  function signIn(candidate, status = 200) {
    return publicApi('/api/tenant/login', { method: 'POST', body: { email: clientEmail, password: candidate }, status });
  }

  async function members(request, organization) {
    return (await request(`${organization.path}/members`)).data;
  }

  const first = await company('password-fixture-first');
  const second = await company('password-fixture-second');
  const archived = await company('password-fixture-archived');
  const { data: { user: client }, cookie: firstSession } = await accept(await invitation(first.path, clientEmail, 'owner'));
  const { data: { user: shared }, cookie: secondSession } = await accept(await invitation(second.path, clientEmail, 'manager'));
  assert.equal(shared.id, client.id);
  const pending = await invitation(first.path, 'unaccepted-client@integration.example', 'manager');
  const support = as((await accept(await invitation('/api/platform/team', 'password-support@integration.example', 'support'))).cookie);
  const { data: { user: protectedUser } } = await accept(await invitation(first.path, email, 'manager'));
  assert.equal(protectedUser.id, adminUser.id);

  const { data: { accounts } } = await admin(access);
  const account = (organization, id) => accounts.find((row) => row.companyId === organization.id && row.id === id);
  assert.equal(account(first, client.id).canResetPassword, true);
  assert.equal(account(second, client.id).canResetPassword, true);
  assert.equal(account(first, pending.id).canResetPassword, false);
  assert.equal(account(first, protectedUser.id).canResetPassword, false);
  const firstMembers = await members(admin, first);
  assert.deepEqual(new Map(firstMembers.map(({ userId, canResetPassword }) => [userId, canResetPassword])), new Map([
    [client.id, true], [protectedUser.id, false],
  ]));
  const secondMembers = await members(admin, second);
  assert.deepEqual(secondMembers.map(({ userId, role, canResetPassword }) => [userId, role, canResetPassword]), [[client.id, 'manager', true]]);
  const supportMembers = await members(support, first);
  const tenantMembers = (await as(firstSession)(`/api/t/${first.slug}/members`)).data;
  for (const list of [supportMembers, tenantMembers]) {
    assert.ok(list.every((member) => !Object.hasOwn(member, 'canResetPassword')));
    assert.deepEqual(list, firstMembers.map(({ canResetPassword: _flag, ...member }) => member));
  }
  await as(firstSession)(`/api/t/${second.slug}/members`, { status: 403 });
  await support(access, { status: 403 });
  await reset(publicApi, first, client.id, newPassword, 401);
  await reset(as(firstSession), first, client.id, newPassword, 401);
  await reset(support, first, client.id, newPassword, 403);
  await reset(admin, archived, client.id, newPassword, 404);
  await reset(admin, first, pending.id, newPassword, 404);
  await reset(admin, first, protectedUser.id, newPassword, 404);
  await reset(admin, first, client.id, 'short12', 400);
  await reset(admin, first, client.id, 'a'.repeat(257), 400);

  await accept(await invitation(archived.path, clientEmail, 'manager'));
  await admin(archived.path, { method: 'PATCH', body: { status: 'archived' } });
  assert.deepEqual((await members(admin, archived)).map(({ userId, canResetPassword }) => [userId, canResetPassword]), [[client.id, false]]);
  await reset(admin, archived, client.id, newPassword, 404);

  const session = (organization) => `/api/tenant/session?slug=${organization.slug}`;
  assert.equal((await as(firstSession)(session(first))).data.status, 'active');
  assert.equal((await as(secondSession)(session(second))).data.status, 'active');
  assert.deepEqual((await reset(admin, first, client.id, newPassword)).data, { ok: true });
  assert.equal((await as(firstSession)(session(first))).data.status, 'signed_out');
  assert.equal((await as(secondSession)(session(second))).data.status, 'signed_out');
  await signIn(password, 401);
  const customer = as((await signIn(newPassword)).cookie);
  assert.equal((await customer(session(first))).data.status, 'active');
  assert.equal((await customer(session(second))).data.status, 'active');

  await admin(`${second.path}/members/${client.id}`, { method: 'PATCH', body: { status: 'revoked' } });
  await reset(admin, second, client.id, 'Another integration password', 404);
  const updatedAccounts = (await admin(access)).data.accounts;
  assert.equal(updatedAccounts.find((row) => row.companyId === second.id && row.id === client.id).canResetPassword, false);
  assert.deepEqual((await members(admin, second)).map(({ userId, status, canResetPassword }) => [userId, status, canResetPassword]),
    [[client.id, 'revoked', false]]);
  assert.equal((await customer(session(first))).data.status, 'active');

  const events = (await admin('/api/platform/audit')).data.filter(({ action }) => action === 'account.client_password_reset');
  assert.equal(events.length, 1);
  assert.equal(events[0].actorId, adminUser.id);
  assert.equal(events[0].tenantId, first.id);
  assert.deepEqual(events[0].details, { userId: client.id });
});

test('company requisites reach branches only when shared and leave issued documents unchanged', { timeout: 20_000 }, async (t) => {
  const as = await startServer(t);
  const publicApi = as();
  const admin = as((await publicApi('/api/platform/login', { method: 'POST', body: { email, password } })).cookie);
  const { data: { plan } } = await admin('/api/platform/plans', { method: 'POST', body: {
    code: 'requisites-plan', name: 'Тариф для реквизитов', amountKopecks: 100_000, includedUsers: 5,
  } });

  async function createCompany(name, slug, inn, address, shareRequisites) {
    const { data: company } = await admin('/api/platform/companies', {
      method: 'POST', status: 201, body: { name, slug, inn, shareRequisites },
    });
    const path = `/api/platform/companies/${company.id}`;
    const { data: [branch] } = await admin(`${path}/branches`);
    await admin(`${path}/branches/${branch.id}`, { method: 'PATCH', body: { address } });
    await admin('/api/platform/subscriptions', { method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 } });
    return { ...company, path, branch, crm: `/api/t/${slug}/b/${branch.id}`, session: `/api/tenant/session/stream?slug=${slug}` };
  }

  async function signIn(company, role) {
    const { data: invitation } = await admin(`${company.path}/invitations`, { method: 'POST', status: 201, body: {
      email: `${role}@${company.slug}.integration.example`, role, ...(role !== 'owner' && { branchIds: [company.branch.id] }),
    } });
    const { cookie } = await publicApi('/api/tenant/invitations/accept', { method: 'POST', body: {
      token: invitation.link.split('#')[1], email: invitation.email, password,
    } });
    return as(cookie);
  }

  async function profile(request, company) {
    return (await request(`${company.crm}/state?enterprise=service`)).data.enterpriseProfile;
  }

  const company = await createCompany('Первая мастерская', 'requisites-first', '7701234560', 'Филиал, дом 1');
  const otherCompany = await createCompany('Вторая мастерская', 'requisites-second', '7701234561', 'Филиал, дом 2', true);
  const owner = await signIn(company, 'owner');
  const otherOwner = await signIn(otherCompany, 'owner');
  const staff = await signIn(company, 'administrator');
  const profilePath = `${company.crm}/enterprise-profile`;
  const initial = await profile(owner, company);
  const unrelated = await profile(otherOwner, otherCompany);
  assert.equal(company.shareRequisites, false);
  assert.equal(otherCompany.shareRequisites, true);
  assert.deepEqual([initial.name, initial.inn, initial.address], ['Автосервис', '', '']);
  assert.equal(unrelated.name, otherCompany.name);
  assert.equal(unrelated.inn, otherCompany.inn);
  assert.equal(unrelated.address, 'Филиал, дом 2');

  const changed = {
    legalName: 'ООО «Первая мастерская»', inn: '7701234562', kpp: '770101001', ogrn: '1237700123456',
    legalAddress: 'Юридический адрес, дом 3', phone: '+7 495 111-22-33',
  };
  await admin(company.path, { method: 'PATCH', body: changed });
  assert.deepEqual(await profile(owner, company), initial);
  const session = await owner(company.session, { stream: true });
  try {
    const before = (await readFeed(session, 'session')).companyRevision;
    assert.ok(before);
    const { data: sharingEnabled } = await admin(company.path, { method: 'PATCH', body: { shareRequisites: true } });
    assert.equal(sharingEnabled.shareRequisites, true);
    const after = (await readFeed(session, 'session')).companyRevision;
    assert.ok(after);
    assert.notEqual(after, before);
  } finally {
    await session.cancel();
  }

  const inherited = await profile(owner, company);
  assert.deepEqual(
    [inherited.name, inherited.inn, inherited.kpp, inherited.ogrn, inherited.address, inherited.phone],
    [changed.legalName, changed.inn, changed.kpp, changed.ogrn, changed.legalAddress, changed.phone],
  );
  assert.deepEqual(await profile(otherOwner, otherCompany), unrelated);
  await otherOwner(`${company.crm}/state?enterprise=service`, { status: 403 });
  await owner(`/api/t/${company.slug}/b/${otherCompany.branch.id}/state?enterprise=service`, { status: 404 });
  await staff(profilePath, { method: 'PATCH', body: { opensAt: '06:00' }, status: 403 });

  const branchPhone = '+7 495 444-55-66';
  await owner(profilePath, { method: 'PATCH', body: { opensAt: '08:00', phone: branchPhone, bankName: 'Банк филиала' } });
  const { data: order } = await owner(`${company.crm}/orders`, { method: 'POST', status: 201, body: {
    enterprise: 'service', plate: 'А500АА777', clientName: 'Заказчик испытаний',
  } });
  assert.equal(order.issuerCompanyId, 'primary');
  const documents = `${company.crm}/orders/${order.id}/documents`;
  const issueDocument = () => owner(documents, { method: 'POST', status: 201, body: { type: 'handover' } });
  const { data: original } = await issueDocument();
  assert.equal(original.profile.address, changed.legalAddress);

  const revisedAddress = 'Юридический адрес, дом 4';
  await admin(company.path, { method: 'PATCH', body: { legalAddress: revisedAddress, phone: '+7 495 333-44-55' } });
  const current = await profile(owner, company);
  assert.equal(current.address, revisedAddress);
  assert.equal(current.opensAt, '08:00');
  assert.equal(current.phone, branchPhone);
  assert.equal(current.bankName, 'Банк филиала');
  const { data: revised } = await issueDocument();
  assert.equal(revised.profile.address, revisedAddress);
  const { data: sharingDisabled } = await admin(company.path, { method: 'PATCH', body: { shareRequisites: false } });
  assert.equal(sharingDisabled.shareRequisites, false);
  const disabled = await profile(owner, company);
  assert.deepEqual([disabled.name, disabled.inn, disabled.kpp, disabled.ogrn, disabled.address], ['Автосервис', '', '', '', '']);
  assert.equal(disabled.opensAt, '08:00');
  assert.equal(disabled.phone, branchPhone);
  assert.equal(disabled.bankName, 'Банк филиала');
  assert.deepEqual((await owner(documents)).data, [revised, original]);
  const { data: refused } = await owner(documents, { method: 'POST', status: 409, body: { type: 'handover' } });
  assert.equal(refused.code, 'SERVICE_DOCUMENT_PROFILE_REQUIRED');
  assert.deepEqual(await profile(otherOwner, otherCompany), unrelated);

  const companyPath = `${profilePath}/companies`;
  const companyFields = { name: 'ООО Второй исполнитель', inn: '7701234568', address: 'Адрес второго исполнителя, дом 1' };
  await staff(companyPath, { method: 'POST', body: companyFields, status: 403 });
  const { data: issuer } = await owner(companyPath, { method: 'POST', body: companyFields, status: 201 });
  assert.ok(issuer.id);
  assert.deepEqual((await owner(`${company.crm}/state?enterprise=service`)).data.enterpriseCompanies, [issuer]);
  const { data: onlyCompanyOrder } = await owner(`${company.crm}/orders`, { method: 'POST', status: 201, body: {
    enterprise: 'service', plate: 'А501АА777', clientName: 'Клиент с одной компанией',
  } });
  assert.equal(onlyCompanyOrder.issuerCompanyId, issuer.id);
  await otherOwner(`${otherCompany.crm}/orders`, { method: 'POST', status: 400, body: {
    enterprise: 'service', plate: 'А501АА777', issuerCompanyId: issuer.id,
  } });
  const { data: secondBranch } = await admin(`${company.path}/branches`, { method: 'POST', body: { name: 'Другой филиал' } });
  const secondBranchPath = `/api/t/${company.slug}/b/${secondBranch.id}`;
  assert.deepEqual((await owner(`${secondBranchPath}/state?enterprise=service`)).data.enterpriseCompanies, []);
  await owner(`${secondBranchPath}/enterprise-profile/companies/${issuer.id}`, { method: 'PATCH', status: 404, body: { name: 'Чужая компания' } });
  const { data: unusedIssuer } = await owner(companyPath, { method: 'POST', status: 201,
    body: { ...companyFields, name: 'Компания для проверки удаления' } });
  const unusedCompanyPath = `${companyPath}/${unusedIssuer.id}`;
  await staff(unusedCompanyPath, { method: 'DELETE', status: 403 });
  await owner(`${secondBranchPath}/enterprise-profile/companies/${unusedIssuer.id}`, { method: 'DELETE', status: 404 });
  await owner(`${companyPath}/primary`, { method: 'DELETE', status: 409 });
  const { data: linkedIssuer } = await owner(`${companyPath}/${issuer.id}`, { method: 'DELETE', status: 409 });
  assert.equal(linkedIssuer.code, 'ISSUER_COMPANY_IN_USE');
  assert.deepEqual((await owner(unusedCompanyPath, { method: 'DELETE' })).data, { id: unusedIssuer.id });
  await owner(unusedCompanyPath, { method: 'DELETE', status: 404 });
  assert.deepEqual((await owner(`${company.crm}/state?enterprise=service`)).data.enterpriseCompanies, [issuer]);

  await admin(company.path, { method: 'PATCH', body: { shareRequisites: true } });
  const enabledAgain = await profile(owner, company);
  assert.equal(enabledAgain.address, revisedAddress);
  assert.equal(enabledAgain.phone, branchPhone);
  await owner(profilePath, { method: 'PATCH', body: { inn: '7801234560' } });
  const separateEntity = await profile(owner, company);
  assert.equal(separateEntity.inn, '7801234560');
  assert.equal(separateEntity.kpp, '');
  assert.equal(separateEntity.ogrn, '');

  const { data: { bays } } = await owner(`${company.crm}/state?enterprise=service`);
  const nextDate = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const scheduledAt = new Date(`${nextDate}T11:00:00+03:00`).toISOString();
  const { data: booking } = await owner(`${company.crm}/orders`, { method: 'POST', status: 201, body: {
    enterprise: 'service', plate: 'А502АА777', quickBooking: true, status: 'scheduled', scheduledAt, bayId: bays[0].id,
  } });
  assert.equal(booking.issuerCompanyId, null);
  const bookingPath = `${company.crm}/orders/${booking.id}`;
  await owner(bookingPath, { method: 'PATCH', body: { enterprise: 'service', status: 'queued' }, status: 400 });
  const { data: noIssuer } = await owner(`${bookingPath}/documents`, { method: 'POST', status: 409, body: { type: 'handover' } });
  assert.equal(noIssuer.code, 'SERVICE_DOCUMENT_COMPANY_REQUIRED');
  const { data: received } = await owner(bookingPath, { method: 'PATCH', body: {
    enterprise: 'service', status: 'queued', issuerCompanyId: issuer.id,
  } });
  assert.equal(received.issuerCompanyId, issuer.id);
  assert.equal(received.status, 'queued');

  await owner(`${company.crm}/orders/${order.id}`, { method: 'PATCH', body: { enterprise: 'service', issuerCompanyId: issuer.id } });
  const { data: secondCompanyDocument } = await issueDocument();
  assert.deepEqual(secondCompanyDocument.profile, issuer);
  await owner(`${companyPath}/${issuer.id}`, { method: 'PATCH', body: { address: 'Новый адрес второго исполнителя' } });
  const { data: latestCompanyDocument } = await issueDocument();
  assert.equal(latestCompanyDocument.profile.address, 'Новый адрес второго исполнителя');
  assert.deepEqual((await owner(documents)).data, [latestCompanyDocument, secondCompanyDocument, revised, original]);
});

test('service photo and reception accounts use branch assignments, role bounds and named uploads', { timeout: 30_000 }, async (t) => {
  const as = await startServer(t);
  const publicApi = as();
  const admin = as((await publicApi('/api/platform/login', { method: 'POST', body: { email, password } })).cookie);
  const { data: company } = await admin('/api/platform/companies', {
    method: 'POST', body: { name: 'Photo tenancy', slug: 'photo-company' }, status: 201,
  });
  const companyAdmin = '/api/platform/companies/' + company.id;
  const { data: [branch] } = await admin(companyAdmin + '/branches');
  const { data: otherBranch } = await admin(companyAdmin + '/branches', { method: 'POST', body: { name: 'Другой филиал' } });
  const { data: { plan } } = await admin('/api/platform/plans', {
    method: 'POST', body: { code: 'photo-trial', name: 'Photo trial', amountKopecks: 100_000, includedUsers: 3 },
  });
  await admin('/api/platform/subscriptions', {
    method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 },
  });
  async function accept({ link, email }, name) {
    const { data: { user }, cookie } = await publicApi('/api/tenant/invitations/accept', {
      method: 'POST', body: { token: link.split('#')[1], email, name, password },
    });
    return { user, request: as(cookie) };
  }
  const { data: ownerInvite } = await admin(companyAdmin + '/invitations', {
    method: 'POST', body: { email: 'photo-owner@example.test', role: 'owner' }, status: 201,
  });
  const { request: owner } = await accept(ownerInvite, 'Владелец');
  const companyPath = '/api/t/' + company.slug;
  const branchPath = companyPath + '/b/' + branch.id;
  const { data: serviceAtStart } = await owner(branchPath + '/state?enterprise=service');
  assert.deepEqual(serviceAtStart.bodyParts, []);
  assert.deepEqual(serviceAtStart.services, []);
  await owner(branchPath + '/state?enterprise=wash', { status: 404 });
  const addEmployee = (name) => owner(branchPath + '/catalog/employees', {
    method: 'POST', body: { name, enterprise: 'service', position: 'Мастер' }, status: 201,
  });
  const { data: employee } = await addEmployee('Мастер ремонта');
  const { data: otherEmployee } = await addEmployee('Второй мастер');
  const { data: roster } = await owner(companyPath + '/team-roster');
  assert.deepEqual(roster[branch.id].map(({ id }) => id), [employee.id, otherEmployee.id]);
  assert.deepEqual((await admin(companyAdmin + '/team-roster')).data, roster);
  await owner(companyAdmin + '/team-roster', { status: 401 });
  const sendInvite = (role, fields, status = 201) => owner(companyPath + '/invitations', {
    method: 'POST', body: { email: `${role}@example.test`, role, branchIds: [branch.id], ...fields }, status,
  });
  await sendInvite('photo_staff', {}, 400);
  await sendInvite('photo_staff', { employeeLinks: { [branch.id]: 'does-not-exist' } }, 400);
  const photoLink = { [branch.id]: employee.id };
  await sendInvite('photo_staff', { employeeLinks: photoLink }, 400);
  const { data: photoInvite } = await admin(companyAdmin + '/invitations', {
    method: 'POST', status: 201, body: {
      role: 'receptionist', email: 'legacy-photo@example.test', branchIds: [branch.id], employeeLinks: photoLink,
    },
  });
  const employeePath = branchPath + '/catalog/employees/' + employee.id;
  await owner(employeePath, { method: 'PATCH', body: { enterprise: 'service', dismissedAt: '2020-01-01' } });
  await publicApi('/api/tenant/invitations/accept', {
    method: 'POST', body: { token: photoInvite.link.split('#')[1], email: photoInvite.email, password }, status: 400,
  });
  await owner(employeePath, { method: 'PATCH', body: { enterprise: 'service', dismissedAt: null } });
  const photoAccount = await accept(photoInvite, 'Автор фото');
  restoreLegacyMembership(as, company.id, photoAccount.user.id, 'photo_staff');
  const { data: linkedReceptionInvite } = await admin(companyAdmin + '/invitations', {
    method: 'POST', status: 201, body: {
      role: 'receptionist', email: 'receptionist@example.test', branchIds: [branch.id], employeeLinks: { [branch.id]: otherEmployee.id },
    },
  });
  const reception = await accept(linkedReceptionInvite, 'Приёмщик');
  await sendInvite('staff', {}, 400);

  const makeOrder = (plate, assignment) => owner(branchPath + '/orders', {
    method: 'POST', body: {
      enterprise: 'service', plate, clientName: 'Тестовый клиент', pieceworkCost: 33,
      items: [{ name: 'Полировка', price: 1000, costPrice: 81, employeeId: assignment === 'line' ? employee.id : null }],
      employeeId: assignment === 'line' ? null : assignment,
    }, status: 201,
  });
  const { data: assigned } = await makeOrder('А100АА777', employee.id);
  const { data: byLine } = await makeOrder('А101АА777', 'line');
  const { data: unrelated } = await makeOrder('А102АА777', otherEmployee.id);

  const { request: camera } = photoAccount;
  const active = await camera(branchPath + '/photo-orders');
  assert.deepEqual(new Set(active.data.orders.map(({ id }) => id)), new Set([assigned.id, byLine.id]));
  assert.ok(active.data.orders.every((view) => !Object.hasOwn(view, 'clientName') && !Object.hasOwn(view, 'total')));
  const { data: notifications } = await camera(branchPath + '/assignment-notices');
  assert.deepEqual(new Set(notifications.map(({ orderId }) => orderId)), new Set([assigned.id, byLine.id]));
  const noticePath = branchPath + '/assignment-notices/' + notifications[0].id;
  const { data: readNotices } = await camera(noticePath, { method: 'PATCH', body: {} });
  assert.ok(readNotices.find(({ id }) => id === notifications[0].id).readAt);
  const inboxPath = branchPath + '/notifications';
  assert.ok((await camera(inboxPath)).data.notices.find(({ id }) => id === `assignment-${notifications[0].id}`).readAt);
  await camera(branchPath + '/state?enterprise=service', { status: 403 });
  await camera(branchPath + '/clients/lookup?kind=plate&q=A100AA777', { status: 403 });
  await camera(companyPath + '/b/' + otherBranch.id + '/photo-orders', { status: 404 });
  await camera(companyPath + '/team-roster', { status: 403 });
  const orderPath = branchPath + '/orders/' + assigned.id;
  await camera(orderPath, { method: 'PATCH', body: { enterprise: 'service', notes: 'Forbidden' }, status: 403 });
  await camera(branchPath + '/orders/' + unrelated.id + '/photos', { status: 404 });
  const base64 = 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAAAZ0lEQVR4nM3OQQEAIBCAMCSIYUxlfP9XQJZga59LicRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjL8D0wMkSgE4qqniegAAAABJRU5ErkJggg==';
  const previewBase64 = 'UklGRkIAAABXRUJQVlA4IDYAAAAQAwCdASoYABgAPm0ylUekIqIhKAgAgA2JZQB2AACAoKAA/vNpl//cGZ9XY4f/oUbKJfMAAAA=';
  const { data: photo } = await camera(orderPath + '/photos', {
    method: 'POST', body: {
      stage: 'repair', name: 'Тест.png', base64, previewBase64, uploadedById: 'forged', uploadedByName: 'Подмена',
    }, status: 201,
  });
  assert.equal(photo.uploadedById, photoAccount.user.id);
  assert.equal(photo.uploadedByName, 'Автор фото');
  assert.equal(photo.hasPreview, true);
  assert.equal((await camera(orderPath + '/photos')).data.find(({ id }) => id === photo.id).hasPreview, true);
  const original = await owner(orderPath + '/photos/' + photo.id);
  assert.equal(original.type, 'image/png');
  assert.equal(original.data.toString('base64'), base64);
  const photoPreviewPath = orderPath + '/photos/' + photo.id + '?preview=1';
  const preview = await camera(photoPreviewPath);
  assert.equal(preview.type, 'image/webp');
  assert.equal(preview.data.toString('base64'), previewBase64);

  const receptionist = reception.request;
  const { data: receivedNotices } = await receptionist(branchPath + '/assignment-notices');
  assert.deepEqual(receivedNotices.map(({ orderId }) => orderId), [unrelated.id]);
  const sharedEmployeeNotice = `assignment-${receivedNotices[0].id}`;
  assert.equal((await receptionist(inboxPath + '/' + sharedEmployeeNotice, { method: 'PATCH', body: {} })).data.unreadCount, 0);
  const { data: before } = await receptionist(branchPath + '/state?enterprise=service');
  const lookupQuery = '/clients/lookup?kind=plate&q=A100AA777';
  const { data: suggestions } = await receptionist(branchPath + lookupQuery);
  assert.equal(suggestions[0].plate, assigned.plate);
  assert.equal(suggestions[0].name, assigned.clientName);
  assert.deepEqual((await owner(companyPath + '/b/' + otherBranch.id + lookupQuery)).data, []);
  const visible = before.orders.find(({ id }) => id === assigned.id);
  assert.equal(visible.total, 1000);
  assert.ok(!Object.hasOwn(visible, 'payments'));
  assert.ok(!Object.hasOwn(visible, 'pieceworkCost'));
  assert.ok(!Object.hasOwn(visible.items[0], 'costPrice'));
  await receptionist(branchPath + '/state?enterprise=wash', { status: 403 });
  await receptionist(orderPath + '/payments', { method: 'POST', body: { enterprise: 'service', method: 'cash', amount: 100 }, status: 403 });
  await receptionist(branchPath + '/inventory/products', { method: 'POST', body: { name: 'Restricted' }, status: 403 });
  const { data: catalogFolder } = await owner(branchPath + '/catalog/body-parts', {
    method: 'POST', body: { enterprise: 'service', name: 'Проверка доступа к каталогу' }, status: 201,
  });
  const folderPath = '/catalog/body-parts/' + catalogFolder.id;
  await receptionist(branchPath + folderPath, { method: 'DELETE', status: 403 });
  await owner(companyPath + '/b/' + otherBranch.id + folderPath, { method: 'DELETE', status: 404 });
  const { data: catalog } = await owner(branchPath + folderPath, { method: 'DELETE' });
  assert.ok(!catalog.bodyParts.some(({ id }) => id === catalogFolder.id));
  const { data: catalogPosition } = await owner(branchPath + '/catalog/services', {
    method: 'POST', body: { enterprise: 'service', name: 'Расходник', kind: 'consumable', price: 100 }, status: 201,
  });
  await receptionist(branchPath + '/catalog/reorder', {
    method: 'POST', body: { kind: 'positions', parentId: null, ids: [catalogPosition.id] }, status: 403,
  });
  await receptionist(branchPath + '/catalog/duplicate', {
    method: 'POST', body: { kind: 'positions', id: catalogPosition.id, parentId: null, name: 'Копия' }, status: 403,
  });
  const positionPath = '/catalog/services/' + catalogPosition.id;
  await receptionist(branchPath + positionPath, { method: 'DELETE', status: 403 });
  await owner(companyPath + '/b/' + otherBranch.id + positionPath, { method: 'DELETE', status: 404 });
  const { data: catalogAfter } = await owner(branchPath + positionPath, { method: 'DELETE' });
  assert.deepEqual(catalogAfter.services, []);
  const today = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Europe/Moscow' }).format(new Date());
  const motivationFields = { kind: 'motivation', name: 'Оплата по работам', compensation: { type: 'percent', amount: 20 },
    rules: [{ basis: 'bonus', type: 'fixed', trigger: 'confirmed', amount: 800 }] };
  await receptionist(branchPath + '/staff-groups', { method: 'POST', body: motivationFields, status: 403 });
  const { data: motivation } = await owner(branchPath + '/staff-groups', { method: 'POST', body: motivationFields, status: 201 });
  await owner(branchPath + '/catalog/employees/' + employee.id, { method: 'PATCH',
    body: { enterprise: 'service', motivationId: motivation.id, compensation: { type: 'salary', amount: 10000 } } });
  const accrualPath = '/employee-payouts/accruals';
  const accrualInput = { employeeId: employee.id, ruleId: motivation.rules[0].id, quantity: 1, rate: 800, requestId: randomUUID() };
  await receptionist(branchPath + accrualPath, { method: 'POST', body: accrualInput, status: 403 });
  await publicApi(branchPath + accrualPath, { method: 'POST', body: accrualInput, status: 401 });
  await owner(companyPath + '/b/' + otherBranch.id + accrualPath, { method: 'POST', body: accrualInput, status: 404 });
  const { data: accrual } = await owner(branchPath + accrualPath, { method: 'POST', body: accrualInput, status: 201 });
  assert.equal(accrual.amount, 800);
  const payoutInput = { employeeId: employee.id, kind: 'piecework', paidOn: today, amount: 400.1,
    requestId: '97d2c75e-ff68-4976-80a6-20d1d8379291', note: 'Кадровая выплата' };
  await receptionist(branchPath + '/employee-payouts', { method: 'POST', body: payoutInput, status: 403 });
  const { data: payout } = await owner(branchPath + '/employee-payouts', { method: 'POST', body: payoutInput, status: 201 });
  const { data: retryPayout } = await owner(branchPath + '/employee-payouts', { method: 'POST', body: payoutInput, status: 201 });
  assert.equal(retryPayout.id, payout.id);
  await receptionist(branchPath + '/employee-payouts/' + payout.id, { method: 'PATCH', body: { void: true }, status: 403 });
  const { data: privateState } = await receptionist(branchPath + '/state?enterprise=service');
  assert.deepEqual(privateState.staffGroups, []);
  assert.deepEqual(privateState.employeePayouts, []);
  assert.equal(Object.hasOwn(privateState, 'employeeMotivationAccruals'), false);
  const managedEmployee = privateState.employees.find(({ id }) => id === employee.id);
  assert.ok(!Object.hasOwn(managedEmployee, 'compensation') && !Object.hasOwn(managedEmployee, 'motivationId'));
  const { data: recordedPayout } = await owner(branchPath + '/employee-payouts/' + payout.id, { method: 'PATCH', body: { void: true } });
  assert.ok(recordedPayout.voidedAt);
  assert.equal(recordedPayout.voidedBy, 'Владелец');
  const { data: change } = await receptionist(orderPath, { method: 'PATCH', body: {
    enterprise: 'service', pieceworkCost: 0, notes: 'Проверено приёмщиком', items: [{ ...visible.items[0], costPrice: 0 }],
  } });
  assert.ok(!Object.hasOwn(change.items[0], 'costPrice'));
  const { data: retained } = await owner(branchPath + '/state?enterprise=service');
  const saved = retained.orders.find(({ id }) => id === assigned.id);
  assert.equal(saved.pieceworkCost, 33);
  assert.equal(saved.items[0].costPrice, 81);
  assert.equal(saved.notes, 'Проверено приёмщиком');
  assert.deepEqual(retained.employeePayouts.map(({ id }) => id), [payout.id]);
  assert.deepEqual(retained.employeeMotivationAccruals, [accrual]);
  assert.equal(retained.employees.find(({ id }) => id === employee.id).compensation.amount, 20);
  assert.equal(retained.employees.find(({ id }) => id === employee.id).manualCompensation.amount, 10000);
  const { data: empty } = await owner(companyPath + '/b/' + otherBranch.id + '/state?enterprise=service');
  assert.deepEqual(empty.staffGroups, []);
  assert.deepEqual(empty.employeePayouts, []);
  assert.deepEqual(empty.employeeMotivationAccruals, []);

  const { data: approvalOrder } = await owner(branchPath + '/orders', { method: 'POST', status: 201, body: {
    enterprise: 'service', plate: 'А106АА777', clientName: 'Клиент допработ',
    items: [
      { id: 'base', name: 'Осмотр', price: 500 },
      { id: 'remote', name: 'Скрытый дефект', price: 900, approval: 'pending', approvalReason: 'Обнаружен при осмотре' },
      { id: 'manual', name: 'Подкраска', price: 400, approval: 'pending', approvalReason: 'Скол' },
    ],
  } });
  const approvalOrderPath = branchPath + '/orders/' + approvalOrder.id;
  const { data: { token } } = await owner(approvalOrderPath + '/approval-link', { method: 'POST', status: 201, body: {} });
  const approvalStream = await owner(inboxPath + '/stream', { stream: true });
  const approvalNotices = ({ notices }) => notices.filter(({ kind }) => kind === 'approval');
  try {
    assert.deepEqual(approvalNotices(await readFeed(approvalStream)), []);
    const decideByLink = () => publicApi('/api/customer-approval/respond', {
      method: 'POST', body: { branchPath: branchPath.slice('/api'.length), token, itemId: 'remote', decision: 'approved' },
    });
    await Promise.all([decideByLink(), decideByLink()]);
    const [customerNotice] = approvalNotices(await readFeed(approvalStream));
    const { data: approved } = await receptionist(approvalOrderPath + '/current');
    assert.deepEqual({
      orderId: customerNotice.orderId, orderNumber: customerNotice.orderNumber, itemId: customerNotice.itemId,
      decision: customerNotice.decision, decisionSource: customerNotice.decisionSource, createdAt: customerNotice.createdAt,
    }, {
      orderId: approved.id, orderNumber: approved.number, itemId: 'remote',
      decision: 'approved', decisionSource: 'client', createdAt: approved.updatedAt,
    });
    assert.match(customerNotice.message, /Скрытый дефект/);
    const declineManually = () => receptionist(approvalOrderPath, { method: 'PATCH', body: {
      enterprise: 'service', items: approved.items.map((line) => line.id === 'manual' ? { ...line, approval: 'declined' } : line),
    } });
    const { data: declined } = await declineManually();
    const updated = approvalNotices(await readFeed(approvalStream));
    assert.equal(updated.length, 2);
    const [staffNotice] = updated;
    assert.equal(staffNotice.itemId, 'manual');
    assert.equal(staffNotice.decision, 'declined');
    assert.equal(staffNotice.decisionSource, 'staff');
    assert.equal(staffNotice.decisionBy, 'Приёмщик');
    assert.equal(staffNotice.createdAt, declined.updatedAt);
    await declineManually();
    assert.deepEqual(approvalNotices((await receptionist(inboxPath)).data).map(({ id }) => id), [staffNotice.id, customerNotice.id]);
    const mark = { method: 'PATCH', body: {} };
    const afterRead = approvalNotices((await receptionist(inboxPath + '/' + staffNotice.id, mark)).data);
    assert.ok(afterRead[0].readAt);
    assert.equal(afterRead[1].readAt, null);
    assert.deepEqual(approvalNotices(await readFeed(approvalStream)), afterRead);
    assert.deepEqual(approvalNotices((await owner(inboxPath + '/' + staffNotice.id, mark)).data), afterRead);
    const afterReadAll = approvalNotices((await receptionist(inboxPath, mark)).data);
    assert.ok(afterReadAll.every(({ readAt }) => readAt));
    assert.deepEqual(approvalNotices((await owner(inboxPath)).data), afterReadAll);
    assert.deepEqual(approvalNotices((await camera(inboxPath)).data), []);
    await camera(inboxPath + '/' + staffNotice.id, { ...mark, status: 404 });
    const otherInbox = companyPath + '/b/' + otherBranch.id + '/notifications';
    assert.deepEqual(approvalNotices((await owner(otherInbox)).data), []);
    await owner(otherInbox + '/' + staffNotice.id, { ...mark, status: 404 });
  } finally {
    await approvalStream.cancel();
  }

  const setDismissed = (dismissedAt) => owner(branchPath + '/catalog/employees/' + employee.id, {
    method: 'PATCH', body: { enterprise: 'service', dismissedAt },
  });
  assert.equal((await setDismissed(today)).data.dismissed, true);
  assert.deepEqual((await camera(branchPath + '/photo-orders')).data.orders, []);
  await owner(branchPath + '/orders', { method: 'POST', body: {
    enterprise: 'service', plate: 'А105АА777', clientName: 'Тестовый клиент', employeeId: employee.id,
  }, status: 400 });
  const { data: existingAssignment } = await owner(orderPath, {
    method: 'PATCH', body: { enterprise: 'service', notes: 'Старое назначение сохранено' },
  });
  assert.equal(existingAssignment.employeeId, employee.id);
  assert.equal((await setDismissed(null)).data.dismissed, false);

  const memberPath = companyPath + '/members/' + photoAccount.user.id;
  await owner(memberPath, { method: 'PATCH', body: { employeeLinks: { [branch.id]: otherEmployee.id } } });
  await camera(orderPath + '/photos/' + photo.id, { status: 404 });
  await camera(photoPreviewPath, { status: 404 });
  const reassigned = await camera(branchPath + '/photo-orders');
  assert.deepEqual(reassigned.data.orders.map(({ id }) => id), [unrelated.id]);
  const { data: remappedNotices } = await camera(branchPath + '/assignment-notices');
  assert.deepEqual(remappedNotices.map(({ orderId }) => orderId), [unrelated.id]);
  assert.equal(remappedNotices[0].readAt, null);
  const stream = await camera(inboxPath + '/stream', { stream: true });
  try {
    assert.deepEqual((await readFeed(stream)).notices.map(({ id }) => id), [sharedEmployeeNotice]);
    await owner(memberPath, { method: 'PATCH', body: { status: 'revoked' } });
    assert.equal((await stream.read()).done, true);
  } finally {
    await stream.cancel();
  }
  await camera(branchPath + '/photo-orders', { status: 403 });
});

test('inspection device sessions see and edit only their current detailing handoff', { timeout: 20_000 }, async (t) => {
  const as = await startServer(t);
  const guest = as();
  const admin = as((await guest('/api/platform/login', { method: 'POST', body: { email, password } })).cookie);
  const { data: company } = await admin('/api/platform/companies', { method: 'POST', status: 201,
    body: { name: 'Inspection device', slug: 'inspection-device', firstBranchEnterprise: 'detailing' } });
  const platformPath = '/api/platform/companies/' + company.id;
  const { data: [branch] } = await admin(platformPath + '/branches');
  const { data: sibling } = await admin(platformPath + '/branches', { method: 'POST', body: { name: 'Другая студия', enterprise: 'detailing' } });
  const { data: repair } = await admin(platformPath + '/branches', { method: 'POST', body: { name: 'Автосервис', enterprise: 'service' } });
  const staffPage = '/wash-staff/' + branch.id;
  const staffApi = '/api' + staffPage;
  await guest(staffApi + '/access', { status: 404 });
  await guest(staffApi + '/manifest.webmanifest', { status: 404 });
  const { data: { plan } } = await admin('/api/platform/plans', {
    method: 'POST', body: { code: 'inspection-device', name: 'Inspection device plan', amountKopecks: 10_000, includedUsers: 7 },
  });
  await admin('/api/platform/subscriptions', { method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 } });
  const branchPath = (target = branch) => '/api/t/' + company.slug + '/b/' + target.id;
  const access = await guest(staffApi + '/access');
  assert.deepEqual(access.data, { enterprise: 'detailing', apiBase: branchPath() });
  assert.equal(access.cookie, undefined);
  assert.equal(access.headers.get('cache-control'), 'no-store');
  const accessWrite = await guest(staffApi + '/access', { method: 'POST', body: {}, status: 405 });
  assert.equal(accessWrite.headers.get('allow'), 'GET');
  await guest('/api/wash-staff/' + randomUUID() + '/access', { status: 404 });
  assert.deepEqual((await guest('/api/wash-staff/' + repair.id + '/access')).data, {
    enterprise: 'service', apiBase: branchPath(repair),
  });
  await guest(staffApi + '/login', { method: 'POST', status: 401, body: { phone: '+79995559966', pin: '123456' } });
  const manifest = await guest(staffApi + '/manifest.webmanifest');
  assert.match(manifest.type, /^application\/manifest\+json/);
  assert.equal(manifest.headers.get('cache-control'), 'no-store');
  const manifestData = JSON.parse(manifest.data.toString('utf8'));
  assert.deepEqual([manifestData.id, manifestData.start_url, manifestData.scope], [staffPage, staffPage, staffPage]);
  assert.equal(manifestData.short_name, 'SOLVE Сотрудник');
  assert.equal(manifestData.display, 'standalone');
  const manifestHead = await guest(staffApi + '/manifest.webmanifest', { method: 'HEAD' });
  assert.equal(manifestHead.data.length, 0);
  assert.equal(Number(manifestHead.headers.get('content-length')), manifest.data.length);
  const scope = branchPath() + '/inspection-device';
  const path = (action) => scope + '/' + action;
  const account = async (role) => {
    const userEmail = role + '@inspection-device.example';
    const { data: invite } = await admin(platformPath + '/invitations', {
      method: 'POST', status: 201, body: { email: userEmail, role, ...(role !== 'owner' && { branchIds: [branch.id] }) },
    });
    const { cookie } = await guest('/api/tenant/invitations/accept', {
      method: 'POST', body: { token: invite.link.split('#')[1], email: userEmail, password },
    });
    return as(cookie);
  };
  const owner = await account('owner');
  const receptionist = await account('receptionist');
  const phone = '+79995559966';
  const inspectorPassword = 'Fixture-only inspection passphrase';
  const credentials = { phone, password: inspectorPassword };
  const photoBytes = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCuoAAAAASUVORK5CYII=';
  const orders = branchPath() + '/orders';
  const emptyHandoff = { enterprise: 'service', status: 'queued', partialDetailingIntake: true, inspectionHandoff: true };

  assert.deepEqual((await owner(path('account'))).data, { phone: null });
  await receptionist(path('account'), { status: 403 });
  assert.deepEqual((await receptionist(path('handoff'))).data, {
    configured: false, orderId: null, orderNumber: null, assignmentId: null, lastCompleted: null,
  });
  await owner(path('account'), { method: 'PUT', body: { phone }, status: 400 });
  const setupRequired = await receptionist(orders, { method: 'POST', body: emptyHandoff, status: 409 });
  assert.equal(setupRequired.data.code, 'DETAILING_INSPECTION_ACCOUNT_REQUIRED');
  assert.deepEqual((await owner(path('account'), { method: 'PUT', body: credentials })).data, { phone });
  await guest(path('login'), { method: 'POST', body: { phone, password: 'wrong-password' }, status: 401 });
  const login = await guest(path('login'), { method: 'POST', body: credentials });
  assert.deepEqual(login.data, { orderId: null, assignmentId: null });
  assert.ok(login.cookie.startsWith('solve-detailing-inspection-' + branch.id + '='));
  assert.match(login.headers.get('set-cookie'), /HttpOnly; SameSite=Strict; Max-Age=43200/);
  const inspector = as(login.cookie);
  await inspector(staffApi + '/session', { status: 401 });
  await inspector(branchPath() + '/state?enterprise=detailing', { status: 401 });
  await inspector(path('account'), { status: 401 });
  await inspector(branchPath(sibling) + '/inspection-device/current', { status: 401 });
  await guest(branchPath(sibling) + '/inspection-device/login', { method: 'POST', body: credentials, status: 401 });

  await t.test('a new empty intake can be handed off without weakening the usual order validation', async () => {
    const partial = { enterprise: 'service', status: 'queued', partialDetailingIntake: true };
    const regularOrder = await receptionist(orders, { method: 'POST', body: { enterprise: 'service', status: 'queued' }, status: 400 });
    assert.equal(regularOrder.data.action.field, 'plate');
    const regular = await receptionist(orders, { method: 'POST', body: partial, status: 400 });
    assert.equal(regular.data.action.field, 'clientName');
    const directStart = await receptionist(orders, { method: 'POST', body: { ...emptyHandoff, status: 'in_progress' }, status: 400 });
    assert.equal(directStart.data.code, 'DETAILING_INSPECTION_HANDOFF_INVALID');
    const differentEnterprise = await owner(branchPath(repair) + '/orders', { method: 'POST', body: emptyHandoff, status: 409 });
    assert.equal(differentEnterprise.data.code, 'DETAILING_INSPECTION_ACCOUNT_REQUIRED');
    const otherStudio = await owner(branchPath(sibling) + '/orders', { method: 'POST', body: emptyHandoff, status: 409 });
    assert.equal(otherStudio.data.code, 'DETAILING_INSPECTION_ACCOUNT_REQUIRED');
    await inspector(orders, { method: 'POST', body: emptyHandoff, status: 401 });

    const { data: pending } = await receptionist(orders, { method: 'POST', body: emptyHandoff, status: 201 });
    assert.ok(pending.number > 0);
    assert.equal(pending.status, 'queued');
    assert.equal(pending.detailIntakePending, true);
    for (const field of ['clientName', 'phone', 'plate', 'vehicle']) assert.equal(pending[field], '');
    assert.equal(pending.inspectionHandoff, undefined);
    const pendingPath = orders + '/' + pending.id;
    await receptionist(pendingPath, { method: 'PATCH', body: emptyHandoff, status: 400 });
    const start = await receptionist(pendingPath, { method: 'PATCH', body: { enterprise: 'service', status: 'in_progress' }, status: 409 });
    assert.equal(start.data.code, 'DETAILING_INTAKE_INCOMPLETE');
    assert.equal(start.data.action.field, 'plate');
    const complete = await receptionist(pendingPath, {
      method: 'PATCH', body: { enterprise: 'service', completeDetailingIntake: true }, status: 409,
    });
    assert.equal(complete.data.code, 'DETAILING_INTAKE_INCOMPLETE');
    const { data: emptyAssignment } = await receptionist(path('handoff'), { method: 'POST', body: { orderId: pending.id } });
    assert.deepEqual((await inspector(path('current'))).data, {
      orderId: pending.id, orderNumber: pending.number, assignmentId: emptyAssignment.assignmentId,
      plate: '', model: '', expectedUpdatedAt: pending.updatedAt, inspection: '', detailDefects: [], inspectionPhotos: [],
    });

    const draftPath = branchPath() + '/order-drafts';
    const plate = 'А120АА777';
    const form = { enterprise: 'service', plate, clientName: 'Неполный контакт' };
    const { data: draft } = await receptionist(draftPath, {
      method: 'POST', body: { id: randomUUID(), savedAt: new Date().toISOString(), form },
    });
    const { data: draftPhoto } = await receptionist(draftPath + '/' + draft.id + '/photos', {
      method: 'POST', body: { name: 'Спереди — vehicle.png', stage: 'intake', base64: photoBytes }, status: 201,
    });
    const { data: fromDraft } = await receptionist(orders, {
      method: 'POST', body: { ...form, ...emptyHandoff, sourceDraftId: draft.id }, status: 201,
    });
    assert.equal(fromDraft.plate, plate);
    assert.deepEqual((await owner(branchPath() + '/state?enterprise=detailing')).data.clients, []);
    assert.deepEqual((await receptionist(draftPath)).data, []);

    const { data: assigned } = await receptionist(path('handoff'), { method: 'POST', body: { orderId: fromDraft.id } });
    const { data: active } = await inspector(path('current'));
    assert.equal(active.orderId, fromDraft.id);
    assert.equal(active.assignmentId, assigned.assignmentId);
    assert.deepEqual(active.inspectionPhotos.map(({ id }) => id), [draftPhoto.id]);
    await receptionist(path('handoff'), { method: 'POST', body: { orderId: null } });

    await receptionist(orders + '/' + fromDraft.id, {
      method: 'PATCH', body: { ...partial, clientName: 'Клиент после осмотра', phone: '+79991234567' },
    });
    const { data: state } = await owner(branchPath() + '/state?enterprise=detailing');
    assert.deepEqual(state.clients.map(({ name, plate }) => ({ name, plate })), [{ name: 'Клиент после осмотра', plate }]);
  });

  await t.test('employee live updates follow assignment and end on access removal', async () => {
    const workerPhone = '+79995559912';
    const pin = '123456';
    const { data: worker } = await owner(branchPath() + '/catalog/employees', {
      method: 'POST', status: 201, body: { enterprise: 'service', name: 'Исполнитель', phone: workerPhone },
    });
    const workerAccess = branchPath() + '/staff-access/' + worker.id;
    await receptionist(workerAccess, { method: 'PATCH', body: { pin }, status: 403 });
    await owner(workerAccess, { method: 'PATCH', body: { pin } });
    const workerLogin = await guest(staffApi + '/login', { method: 'POST', body: { phone: workerPhone, pin } });
    const workerApi = as(workerLogin.cookie);
    const workerStream = await workerApi(staffApi + '/stream', { stream: true });
    try {
      assert.deepEqual((await readFeed(workerStream, 'workspace')).orders, []);
      const { data: order } = await owner(orders, { method: 'POST', status: 201, body: {
        enterprise: 'service', plate: 'А118АА777', vehicle: 'BMW X5', employeeId: worker.id,
      } });
      assert.deepEqual((await readFeed(workerStream, 'workspace')).orders.map(({ id }) => id), [order.id]);
      await owner(orders + '/' + order.id, { method: 'PATCH', body: { enterprise: 'service', employeeId: null } });
      assert.deepEqual((await readFeed(workerStream, 'workspace')).orders, []);
      await owner(workerAccess, { method: 'PATCH', body: { pin: null } });
      assert.equal((await workerStream.read()).done, true);
    } finally {
      await workerStream.cancel();
    }
    await workerApi(staffApi + '/session', { status: 401 });
    await workerApi(staffApi + '/logout', { method: 'POST', body: {} });
  });

  const stream = await inspector(path('stream'), { stream: true });
  const desktopStream = await owner(branchPath() + '/updates/stream', { stream: true });
  t.after(() => Promise.allSettled([stream.cancel(), desktopStream.cancel()]));
  const next = () => readFeed(stream, 'inspection');
  assert.deepEqual(await next(), { orderId: null, assignmentId: null });
  await readFeed(desktopStream, 'workspace');

  const createOrder = (plate, target = branch) => owner(branchPath(target) + '/orders', {
    method: 'POST', status: 201, body: { enterprise: 'service', plate, vehicle: 'BMW X5',
      phone: '+79991234567', clientName: 'Частное имя', notes: 'Частный комментарий',
      items: [{ id: 'wash-body', kind: 'service', name: 'Уход за кузовом', price: 450, costPrice: 55 }] },
  });
  const { data: first } = await createOrder('А123АА777');
  await readFeed(desktopStream, 'workspace');
  const { data: foreign } = await createOrder('А124АА777', sibling);
  await receptionist(path('handoff'), { method: 'POST', body: { orderId: foreign.id }, status: 404 });
  const { data: assignment } = await receptionist(path('handoff'), { method: 'POST', body: { orderId: first.id } });
  assert.equal(assignment.orderId, first.id);
  assert.ok(assignment.assignmentId);
  assert.deepEqual((await owner(path('handoff'))).data, assignment);
  const firstView = await next();
  assert.deepEqual(firstView, {
    orderId: first.id, assignmentId: assignment.assignmentId, orderNumber: first.number,
    plate: first.plate, model: first.vehicle, expectedUpdatedAt: first.updatedAt, inspection: '', detailDefects: [], inspectionPhotos: [],
  });
  await inspector(branchPath() + '/orders/' + first.id + '/current', { status: 401 });
  await readFeed(desktopStream, 'workspace');

  const photos = 'orders/' + first.id + '/photos';
  const upload = { assignmentId: assignment.assignmentId, stage: 'intake', name: 'Дефект — Скол.png', base64: photoBytes };
  await inspector(path('orders/' + foreign.id + '/photos'), { method: 'POST', body: upload, status: 404 });
  await inspector(path(photos), { method: 'POST', body: { ...upload, stage: 'repair' }, status: 400 });
  const { data: photo } = await inspector(path(photos), { method: 'POST', body: upload, status: 201 });
  const image = path(photos + '/' + photo.id);
  await inspector(image, { status: 404 });
  const photoReply = await inspector(image + '?assignmentId=' + assignment.assignmentId);
  assert.equal(photoReply.type, 'image/png');
  assert.deepEqual(photoReply.data, Buffer.from(photoBytes, 'base64'));
  const photoView = await next();
  assert.deepEqual(photoView.inspectionPhotos, [photo]);
  assert.equal(photoView.expectedUpdatedAt, first.updatedAt);
  await readFeed(desktopStream, 'workspace');

  const patch = { orderId: first.id, assignmentId: assignment.assignmentId, expectedUpdatedAt: first.updatedAt };
  await inspector(path('current'), { method: 'PATCH', body: { ...patch, inspection: 'Осмотр', clientName: 'Подмена' }, status: 400 });
  const mark = { id: 'chip', zone: 'top', x: 43.5, y: 29, type: 'chip', note: '', photoIds: [photo.id] };
  const { data: saved } = await inspector(path('current'), { method: 'PATCH', body: { ...patch, inspection: 'Осмотрено', detailDefects: [mark] } });
  assert.deepEqual(saved.detailDefects, [mark]);
  assert.deepEqual(await next(), saved);
  await readFeed(desktopStream, 'workspace');
  const { data: order } = await owner(branchPath() + '/orders/' + first.id + '/current');
  assert.equal(order.clientName, first.clientName);
  assert.equal(order.total, first.total);
  assert.deepEqual(order.detailDefects, [mark]);
  const stale = await inspector(path('current'), { method: 'PATCH', body: { ...patch, inspection: 'Устаревшая заметка' }, status: 409 });
  assert.equal(stale.data.code, 'ORDER_VERSION_CHANGED');
  const deletion = await inspector(image, { method: 'DELETE', body: {
    assignmentId: assignment.assignmentId, expectedUpdatedAt: saved.expectedUpdatedAt,
  } });
  assert.equal(deletion.data.photoId, photo.id);
  assert.deepEqual(deletion.data.order.detailDefects[0].photoIds, []);
  await next();

  const repeated = await owner(path('handoff'), { method: 'POST', body: { orderId: first.id } });
  assert.notEqual(repeated.data.assignmentId, assignment.assignmentId);
  await inspector(path(photos), { method: 'POST', body: upload, status: 404 });
  await inspector(path('current'), { method: 'PATCH', body: { ...patch, inspection: 'Старая передача' }, status: 404 });
  const openAgain = await next();
  assert.equal(openAgain.assignmentId, repeated.data.assignmentId);

  await owner(path('account'), { method: 'PUT', body: { phone, password: '' } });
  assert.deepEqual((await inspector(path('current'))).data, openAgain);
  const finish = (body, status = 200) => inspector(path('complete'), { method: 'POST', body, status });
  const completeBody = { ...patch, assignmentId: openAgain.assignmentId, expectedUpdatedAt: openAgain.expectedUpdatedAt };
  await owner(path('complete'), { method: 'POST', body: completeBody, status: 401 });
  assert.equal((await finish({ ...completeBody, expectedUpdatedAt: first.updatedAt }, 409)).data.code, 'ORDER_VERSION_CHANGED');
  assert.equal((await finish({ ...completeBody, assignmentId: assignment.assignmentId }, 404)).data.code, 'DETAILING_INSPECTION_ORDER_UNAVAILABLE');
  const completionStream = await owner(branchPath() + '/updates/stream', { stream: true });
  t.after(() => completionStream.cancel());
  const initialCompletionRevision = await readFeed(completionStream, 'workspace');
  const { data: completion } = await finish(completeBody);
  assert.deepEqual(completion, { orderId: first.id, assignmentId: openAgain.assignmentId, completedAt: completion.completedAt });
  assert.ok(Number.isFinite(Date.parse(completion.completedAt)));
  assert.deepEqual(await next(), { orderId: null, assignmentId: null });
  assert.notDeepEqual(await readFeed(completionStream, 'workspace'), initialCompletionRevision);
  assert.deepEqual((await receptionist(path('handoff'))).data, {
    configured: true, orderId: null, orderNumber: null, assignmentId: null, lastCompleted: completion,
  });
  const afterCompletion = (await owner(branchPath() + '/orders/' + first.id + '/current')).data;
  assert.equal(afterCompletion.status, first.status);
  assert.equal(afterCompletion.updatedAt, openAgain.expectedUpdatedAt);
  const newHandoff = (await owner(path('handoff'), { method: 'POST', body: { orderId: first.id } })).data;
  await next();
  assert.notEqual(newHandoff.assignmentId, completion.assignmentId);
  assert.deepEqual((await finish(completeBody)).data, completion);
  assert.equal((await inspector(path('current'))).data.assignmentId, newHandoff.assignmentId);
  await owner(path('handoff'), { method: 'POST', body: { orderId: null } });
  assert.deepEqual(await next(), { orderId: null, assignmentId: null });
  await owner(path('handoff'), { method: 'POST', body: { orderId: first.id } });
  await next();
  await owner(branchPath() + '/orders/' + first.id, { method: 'PATCH', body: { enterprise: 'service', status: 'cancelled' } });
  assert.deepEqual(await next(), { orderId: null, assignmentId: null });
  await owner(path('handoff'), { method: 'POST', body: { orderId: first.id }, status: 404 });

  const exported = await owner(branchPath() + '/export');
  assert.match(exported.type, /sqlite/);
  assert.equal(exported.data.includes(Buffer.from(phone)), false);
  assert.equal(exported.data.includes(Buffer.from('detailing_inspection_account')), false);
  await owner(path('account'), { method: 'PUT', body: { phone, password: 'New inspection password for tests' } });
  assert.equal((await stream.read()).done, true);
  await inspector(path('current'), { status: 401 });
  await guest(path('login'), { method: 'POST', body: credentials, status: 401 });

  await admin(platformPath, { method: 'PATCH', body: { slug: 'inspection-renamed' } });
  assert.deepEqual((await guest(staffApi + '/access')).data, {
    enterprise: 'detailing', apiBase: '/api/t/inspection-renamed/b/' + branch.id,
  });
  await admin(platformPath + '/branches/' + sibling.id, { method: 'PATCH', body: { status: 'archived' } });
  await guest('/api/wash-staff/' + sibling.id + '/access', { status: 404 });
});

test('detailing revisions update two sessions while drafts stay private and branch access is enforced', { timeout: 20_000 }, async (t) => {
  const as = await startServer(t);
  const guest = as();
  const admin = as((await guest('/api/platform/login', { method: 'POST', body: { email, password } })).cookie);
  const { data: company } = await admin('/api/platform/companies', { method: 'POST', status: 201,
    body: { name: 'Detailing live', slug: 'detailing-live', firstBranchEnterprise: 'detailing' } });
  const platformPath = '/api/platform/companies/' + company.id;
  const { data: [branch] } = await admin(platformPath + '/branches');
  const { data: sibling } = await admin(platformPath + '/branches', { method: 'POST', body: { name: 'Студия 2', enterprise: 'detailing' } });
  const { data: service } = await admin(platformPath + '/branches', { method: 'POST', body: { name: 'Автосервис' } });
  const { data: { plan } } = await admin('/api/platform/plans', {
    method: 'POST', body: { code: 'detailing-live', name: 'Detailing live plan', amountKopecks: 10_000, includedUsers: 7 },
  });
  await admin('/api/platform/subscriptions', { method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 } });
  const companyApi = '/api/t/' + company.slug;
  const branchApi = (target) => companyApi + '/b/' + target.id;
  const streamPath = (target) => branchApi(target) + '/updates/stream';
  const orders = branchApi(branch) + '/orders';
  const draftPath = branchApi(branch) + '/order-drafts';
  const { data: otherCompany } = await admin('/api/platform/companies', { method: 'POST', status: 201,
    body: { name: 'Other detailing', slug: 'other-detailing-live', firstBranchEnterprise: 'detailing' } });
  const { data: [otherBranch] } = await admin('/api/platform/companies/' + otherCompany.id + '/branches');

  async function tenant(name, role, fields = {}) {
    const userEmail = name + '@detailing-live.example';
    const { data: invitation } = await admin(platformPath + '/invitations', {
      method: 'POST', status: 201, body: { email: userEmail, role, ...fields },
    });
    const { data: { user }, cookie } = await guest('/api/tenant/invitations/accept', {
      method: 'POST', body: { token: invitation.link.split('#')[1], email: userEmail, password },
    });
    return { user, request: as(cookie), email: userEmail };
  }
  const owner = await tenant('owner', 'owner');
  const receptionist = await tenant('receptionist', 'receptionist', { branchIds: [branch.id] });
  const accountant = await tenant('accountant', 'manager');
  restoreLegacyMembership(as, company.id, accountant.user.id, 'accountant');
  const { data: employee } = await owner.request(branchApi(branch) + '/catalog/employees', {
    method: 'POST', status: 201, body: { enterprise: 'service', name: 'Фотограф' },
  });
  const department = { kind: 'department', name: 'Осмотр' };
  const brigade = { kind: 'brigade', name: 'Бригада детейлинга' };
  const createGroup = async (target, group) => (await owner.request(branchApi(target) + '/staff-groups', {
    method: 'POST', body: group, status: 201,
  })).data;
  const departmentRecord = await createGroup(branch, department);
  const brigadeRecord = await createGroup(branch, brigade);
  const employeePath = branchApi(branch) + '/catalog/employees/' + employee.id;
  await owner.request(employeePath, { method: 'PATCH', body: { enterprise: 'service',
    departmentId: departmentRecord.id, brigadeId: brigadeRecord.id } });
  const brigadePath = '/staff-groups/' + brigadeRecord.id + '?enterprise=detailing';
  await receptionist.request(branchApi(branch) + brigadePath, { method: 'DELETE', status: 403 });
  await owner.request(branchApi(sibling) + brigadePath, { method: 'DELETE', status: 404 });
  assert.deepEqual((await owner.request(branchApi(branch) + brigadePath, { method: 'DELETE' })).data,
    { id: brigadeRecord.id, kind: 'brigade' });
  const { data: afterBrigadeRemoval } = await owner.request(branchApi(branch) + '/state?enterprise=detailing');
  assert.ok(!afterBrigadeRemoval.staffGroups.some(({ id }) => id === brigadeRecord.id));
  const employeeAfterBrigadeRemoval = afterBrigadeRemoval.employees.find(({ id }) => id === employee.id);
  assert.equal(employeeAfterBrigadeRemoval.brigadeId, null);
  assert.equal(employeeAfterBrigadeRemoval.departmentId, departmentRecord.id);
  assert.notEqual((await createGroup(branch, brigade)).id, brigadeRecord.id);
  assert.deepEqual((await owner.request(branchApi(branch) + '/staff-groups/' + departmentRecord.id, { method: 'DELETE' })).data,
    { id: departmentRecord.id, kind: 'department' });
  const { data: employeeAfterDepartmentRemoval } = await owner.request(employeePath, { method: 'PATCH',
    body: { enterprise: 'service', name: employee.name } });
  assert.equal(employeeAfterDepartmentRemoval.departmentId, null);
  const serviceBrigade = await createGroup(service, brigade);
  assert.deepEqual((await owner.request(branchApi(service) + '/staff-groups/' + serviceBrigade.id + '?enterprise=service', { method: 'DELETE' })).data,
    { id: serviceBrigade.id, kind: 'brigade' });
  const { data: unusedClient } = await owner.request(branchApi(branch) + '/clients', {
    method: 'POST', status: 201, body: { enterprise: 'service', name: 'Пробный клиент', plate: 'Х322ХХ777' },
  });
  const clientPath = '/clients/' + unusedClient.id + '?enterprise=detailing';
  await receptionist.request(branchApi(branch) + clientPath, { method: 'DELETE', status: 403 });
  await owner.request(branchApi(sibling) + clientPath, { method: 'DELETE', status: 404 });
  assert.deepEqual((await owner.request(branchApi(branch) + clientPath, { method: 'DELETE' })).data, { id: unusedClient.id });
  const photoStaff = await tenant('photo', 'receptionist', {
    branchIds: [branch.id], employeeLinks: { [branch.id]: employee.id },
  });
  const fixture = new DatabaseSync(join(as.dataDirectory, 'platform.sqlite'));
  try {
    fixture.prepare("UPDATE platform_memberships SET role = 'photo_staff' WHERE tenant_id = ? AND user_id = ?")
      .run(company.id, photoStaff.user.id);
  } finally { fixture.close(); }
  const secondSession = as((await guest('/api/tenant/login', {
    method: 'POST', body: { email: owner.email, password, slug: company.slug },
  })).cookie);
  await guest(streamPath(branch), { status: 401 });
  await accountant.request(streamPath(branch), { status: 403 });
  await photoStaff.request(streamPath(branch), { status: 403 });
  await receptionist.request(streamPath(sibling), { status: 404 });
  const serviceStream = await owner.request(streamPath(service), { stream: true });
  try {
    assert.equal(typeof (await readFeed(serviceStream, 'workspace')).revision, 'string');
  } finally { await serviceStream.cancel(); }
  await owner.request(`/api/t/${otherCompany.slug}/b/${otherBranch.id}/updates/stream`, { status: 403 });
  await owner.request(streamPath(branch), { method: 'POST', body: {}, status: 405 });

  const streams = await Promise.all([
    secondSession(streamPath(branch), { stream: true }),
    receptionist.request(streamPath(branch), { stream: true }),
    owner.request(streamPath(sibling), { stream: true }),
  ]);
  t.after(() => Promise.allSettled(streams.map((stream) => stream.cancel())));
  async function revision(stream) {
    const event = await readFeed(stream, 'workspace');
    assert.deepEqual(Object.keys(event), ['revision']);
    assert.match(event.revision, /^[\w-]{43}$/);
    return event.revision;
  }
  const [initial, receptionistInitial, siblingInitial] = await Promise.all(streams.map(revision));
  assert.equal(initial, receptionistInitial);
  assert.notEqual(initial, siblingInitial);
  let latest = initial;
  async function changed() {
    const [next, otherSession] = await Promise.all(streams.slice(0, 2).map(revision));
    assert.equal(next, otherSession);
    assert.notEqual(next, latest);
    latest = next;
  }

  const siblingEvent = revision(streams[2]);
  const { data: saved } = await owner.request(orders, { method: 'POST', status: 201, body: {
    enterprise: 'service', plate: 'А123АА777', vehicle: 'BMW X5', clientName: 'Клиент студии',
    phone: '+79991234567', items: [{ id: 'wash-body', kind: 'service', name: 'Уход за кузовом', price: 450, costPrice: 55 }],
  } });
  await changed();
  assert.equal(await Promise.race([siblingEvent.then(() => false), new Promise((resolve) => setTimeout(resolve, 120, true))]), true);
  const mark = { id: 'chip', zone: 'top', x: 43.5, y: 29, type: 'chip', note: '', photoIds: [] };
  await receptionist.request(orders + '/' + saved.id, { method: 'PATCH', body: {
    enterprise: 'service', expectedUpdatedAt: saved.updatedAt, detailDefects: [mark],
  } });
  await changed();
  const { data: reloaded } = await secondSession(orders + '/' + saved.id + '/current');
  assert.deepEqual(reloaded.detailDefects, [mark]);
  const visible = (await receptionist.request(orders + '/' + saved.id + '/current')).data;
  assert.equal(visible.items[0].costPrice, undefined);
  assert.deepEqual(visible.detailDefects, [mark]);

  const draftId = randomUUID();
  await owner.request(draftPath, { method: 'POST', body: {
    id: draftId, savedAt: new Date().toISOString(), form: { vehicle: 'BMW X3', clientName: 'Личный черновик' },
  } });
  await changed();
  assert.deepEqual((await secondSession(draftPath)).data.map(({ id }) => id), [draftId]);
  assert.deepEqual((await receptionist.request(draftPath)).data, []);
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCuoAAAAASUVORK5CYII=';
  const draftPhotos = draftPath + '/' + draftId + '/photos';
  await secondSession(draftPhotos, { method: 'POST', body: { stage: 'intake', name: 'Фото черновика', base64: png }, status: 201 });
  await changed();
  await receptionist.request(draftPhotos, { status: 404 });
  assert.equal((await owner.request(draftPhotos)).data.length, 1);
  await secondSession(draftPath + '/' + draftId, { method: 'DELETE' });
  await changed();
  assert.deepEqual((await owner.request(draftPath)).data, []);

  await owner.request(branchApi(sibling) + '/orders', { method: 'POST', status: 201, body: { enterprise: 'service', plate: 'А124АА777' } });
  assert.notEqual(await siblingEvent, siblingInitial);
  await admin(platformPath + '/members/' + receptionist.user.id, { method: 'PATCH', body: { status: 'revoked' } });
  assert.equal((await streams[1].read()).done, true);
});

test('wash manager and staff streams follow one branch and staff see only their own work and accruals', { timeout: 20_000 }, async (t) => {
  const as = await startServer(t);
  const publicApi = as();
  const admin = as((await publicApi('/api/platform/login', { method: 'POST', body: { email, password } })).cookie);
  const { data: company } = await admin('/api/platform/companies', {
    method: 'POST', body: { name: 'Wash live', slug: 'wash-live', firstBranchEnterprise: 'wash' }, status: 201,
  });
  const platformPath = '/api/platform/companies/' + company.id;
  const { data: [branch] } = await admin(platformPath + '/branches');
  const { data: serviceBranch } = await admin(platformPath + '/branches', { method: 'POST', body: { name: 'Автосервис' } });
  const { data: { plan } } = await admin('/api/platform/plans', {
    method: 'POST', body: { code: 'wash-live', name: 'Wash live plan', amountKopecks: 10_000, includedUsers: 7 },
  });
  await admin('/api/platform/subscriptions', { method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 } });
  const companyApi = '/api/t/' + company.slug;
  const base = companyApi + '/b/' + branch.id;

  async function tenant(name, role, employeeId) {
    const { data: invitation } = await admin(platformPath + '/invitations', {
      method: 'POST', status: 201, body: {
        email: name + '@wash-live.example', role: role === 'staff' ? 'manager' : role, branchIds: role === 'owner' ? [] : [branch.id],
        ...(employeeId && { employeeLinks: { [branch.id]: employeeId } }),
      },
    });
    const { data: { user }, cookie } = await publicApi('/api/tenant/invitations/accept', {
      method: 'POST', body: { token: invitation.link.split('#')[1], email: invitation.email, name, password },
    });
    if (role === 'staff') restoreLegacyMembership(as, company.id, user.id, role);
    return as(cookie);
  }

  const owner = await tenant('owner', 'owner');
  const manager = await tenant('manager', 'manager');
  const { data: { boxes: [bay] } } = await admin(platformPath + '/branches/' + branch.id + '/boxes', {
    method: 'PUT', body: { boxes: [{ name: 'Бокс 1' }] },
  });
  const { id: vehicleCategoryId } = await createWashClass(manager, base);
  const { data: scheme } = await manager(base + '/staff-groups', { method: 'POST', status: 201, body: {
    enterprise: 'wash', kind: 'motivation', name: 'Оплата по услугам',
    rules: [{ type: 'percent', amount: 20, basis: 'work', trigger: 'ready', discountBasis: 'before' },
      { type: 'fixed', amount: 475, basis: 'hour', trigger: 'confirmed' }],
  } });
  const { data: unusedScheme } = await manager(base + '/staff-groups', { method: 'POST', status: 201, body: {
    enterprise: 'wash', kind: 'motivation', name: 'Резервная схема',
    rules: [{ type: 'fixed', amount: 30_000, basis: 'month', trigger: 'month_end' }],
  } });
  const unusedSchemePath = '/staff-groups/' + unusedScheme.id;
  await owner(companyApi + '/b/' + serviceBranch.id + unusedSchemePath, { method: 'DELETE', status: 404 });
  assert.deepEqual((await manager(base + unusedSchemePath + '?enterprise=wash', { method: 'DELETE' })).data,
    { id: unusedScheme.id, kind: 'motivation' });
  assert.ok(!(await manager(base + '/state?enterprise=wash')).data.staffGroups.some(({ id }) => id === unusedScheme.id));
  const employee = async (name) => (await manager(base + '/catalog/employees', {
    method: 'POST', status: 201, body: { enterprise: 'wash', name, position: 'Мастер', motivationId: scheme.id, phone: '+79990008877' },
  })).data;
  const ivanEmployee = await employee('Иван');
  const anna = await employee('Анна');
  const ivan = await tenant('ivan', 'staff', ivanEmployee.id);
  const colleague = await tenant('anna', 'staff', anna.id);
  const unlinked = await tenant('unlinked', 'staff');
  const accrualPath = '/employee-payouts/accruals';
  const accrualInput = {
    enterprise: 'wash', employeeId: anna.id, ruleId: scheme.rules[1].id, quantity: 2.5, rate: 475, requestId: randomUUID(),
  };
  await manager(companyApi + '/b/' + serviceBranch.id + accrualPath, { method: 'POST', body: accrualInput, status: 404 });
  const { data: accrual } = await manager(base + accrualPath, { method: 'POST', body: accrualInput, status: 201 });
  assert.equal(accrual.amount, 1_187.5);
  assert.deepEqual((await owner(base + '/state?enterprise=wash')).data.employeeMotivationAccruals, [accrual]);
  const item = async (name, price, duration) => (await manager(base + '/catalog/services', {
    method: 'POST', status: 201, body: { enterprise: 'wash', name, vehicleCategoryId, price, duration },
  })).data;
  const bodyWash = await item('Мойка кузова', 600, 20);
  const interior = await item('Уборка салона', 1100, 30);

  await publicApi(base + '/staff', { status: 401 });
  await manager(base + '/staff', { status: 404 });
  await unlinked(base + '/staff', { status: 404 });
  await ivan(base + '/state', { status: 404 });
  await ivan(base + '/updates/stream', { status: 404 });
  await ivan(base + '/staff', { method: 'POST', body: {}, status: 405 });
  await ivan(base + '/orders', { method: 'POST', body: { enterprise: 'wash' }, status: 404 });
  const serviceUpdates = await owner(companyApi + '/b/' + serviceBranch.id + '/updates/stream', { stream: true });
  try {
    assert.equal(typeof (await readFeed(serviceUpdates, 'workspace')).revision, 'string');
  } finally { await serviceUpdates.cancel(); }
  assert.deepEqual((await ivan('/api/tenant/session?slug=' + company.slug)).data.branches.map(({ id }) => id), [branch.id]);

  const streams = await Promise.all([
    manager(base + '/updates/stream', { stream: true }),
    ivan(base + '/staff/stream', { stream: true }),
    colleague(base + '/staff/stream', { stream: true }),
  ]);
  t.after(() => Promise.allSettled(streams.map((stream) => stream.cancel())));
  const next = () => Promise.all(streams.map((stream) => readFeed(stream, 'workspace')));
  const [revisionBefore, staffBefore, colleagueBefore] = await next();
  assert.deepEqual(Object.keys(revisionBefore), ['revision']);
  assert.equal(typeof revisionBefore.revision, 'string');
  assert.deepEqual(staffBefore, { employee: { id: ivanEmployee.id, name: ivanEmployee.name, position: 'Мастер' }, orders: [], accruals: [] });
  assert.deepEqual(colleagueBefore, (await colleague(base + '/staff')).data);

  const { data: saved } = await manager(base + '/orders', {
    method: 'POST', status: 201, body: {
      enterprise: 'wash', plate: 'А123ВС 77', vehicle: 'Toyota Camry', vehicleCategoryId, bayId: bay.id, status: 'queued',
      clientName: 'Частное имя', phone: '+79997776655', notes: 'Частный комментарий',
      items: [{ serviceId: bodyWash.id, employeeId: ivanEmployee.id }, { serviceId: interior.id, employeeId: anna.id }],
    },
  });
  const [revisionQueued, ownQueued, otherQueued] = await next();
  assert.notEqual(revisionQueued.revision, revisionBefore.revision);
  assert.deepEqual(ownQueued.orders, [{
    id: saved.id, number: saved.number, plate: saved.plate, vehicle: saved.vehicle, bay: bay.name, status: 'queued',
    scheduledAt: null, startedAt: null, completedAt: null, minutes: 50,
    items: [{ id: saved.items[0].id, name: bodyWash.name, quantity: 1, minutes: 20 }], earningsAmount: 120, earningsExpected: true,
  }]);
  assert.deepEqual(otherQueued.orders[0].items, [{ id: saved.items[1].id, name: interior.name, quantity: 1, minutes: 30 }]);
  assert.doesNotMatch(JSON.stringify(ownQueued), /Частн|7999777|Уборка салона|"(?:price|payments|paid|notes|clientName|phone)"/);
  assert.deepEqual((await ivan(base + '/staff?employeeId=' + anna.id)).data, ownQueued);

  const path = base + '/orders/' + saved.id;
  await ivan(path, { method: 'PATCH', status: 404, body: { enterprise: 'wash', status: 'in_progress' } });
  const patchStatus = (status) => manager(path, { method: 'PATCH', body: { enterprise: 'wash', status } });
  const { data: started } = await patchStatus('in_progress');
  const [revisionStarted, ownStarted, otherStarted] = await next();
  assert.notEqual(revisionStarted.revision, revisionQueued.revision);
  assert.equal(ownStarted.orders[0].startedAt, started.startedAt);
  assert.equal(otherStarted.orders[0].status, 'in_progress');
  const { data: finished } = await patchStatus('ready');
  const [revisionReady, ownReady, otherReady] = await next();
  assert.notEqual(revisionReady.revision, revisionStarted.revision);
  assert.equal(ownReady.orders[0].completedAt, finished.completedAt);
  assert.deepEqual(ownReady.accruals.map(({ amount }) => amount), [120]);
  assert.deepEqual(otherReady.accruals.map(({ amount }) => amount), [220]);
  assert.deepEqual(Object.keys(ownReady.accruals[0]), ['id', 'date', 'time', 'name', 'plate', 'amount', 'orderId']);
  assert.equal(ownReady.accruals[0].orderId, saved.id);
  assert.equal(ownReady.orders[0].earningsAmount, 120);
  assert.equal(ownReady.orders[0].earningsExpected, undefined);
  assert.match(ownReady.accruals[0].date, /^\d{4}-\d{2}-\d{2}$/);
  await manager(path + '/payments', { method: 'POST', status: 201, body: {
    enterprise: 'wash', method: 'cash', amount: 1700, requestId: 'wash-live-payment',
  } });
  const [, ownPaid, otherPaid] = await next();
  assert.equal(ownPaid.orders[0].status, 'delivered');
  assert.equal(otherPaid.orders[0].status, 'delivered');
  assert.equal(ownPaid.orders[0].earningsAmount, 120);
  assert.equal(otherPaid.orders[0].earningsAmount, 220);
  assert.deepEqual((await ivan(base + '/staff?order=' + saved.id)).data, { order: ownPaid.orders[0] });
  await ivan(base + '/staff?order=unknown', { status: 404 });
  assert.deepEqual(ownPaid.accruals, ownReady.accruals);
  assert.deepEqual(otherPaid.accruals, otherReady.accruals);
  await manager(base + '/catalog/employees/' + ivanEmployee.id, {
    method: 'PATCH', body: { enterprise: 'wash', dismissedAt: '2020-01-01' },
  });
  assert.equal((await streams[1].read()).done, true);
  await ivan(base + '/staff', { status: 403 });
});

test('wash plate recognition requires an authorized wash workspace and validates the JPEG before inference', { timeout: 15_000 }, async (t) => {
  const as = await startServer(t);
  const publicApi = as();
  const admin = as((await publicApi('/api/platform/login', { method: 'POST', body: { email, password } })).cookie);
  const { data: company } = await admin('/api/platform/companies', {
    method: 'POST', body: { name: 'Wash OCR', slug: 'wash-ocr', firstBranchEnterprise: 'wash' }, status: 201,
  });
  const platformPath = '/api/platform/companies/' + company.id;
  const { data: [wash] } = await admin(platformPath + '/branches');
  const { data: service } = await admin(platformPath + '/branches', {
    method: 'POST', body: { name: 'Service', enterprise: 'service' },
  });
  const { data: { plan } } = await admin('/api/platform/plans', {
    method: 'POST', body: { code: 'wash-ocr', name: 'OCR test plan', amountKopecks: 10_000 },
  });
  await admin('/api/platform/subscriptions', { method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 } });
  async function tenant(role, branchIds) {
    const { data: invite } = await admin(platformPath + '/invitations', {
      method: 'POST', body: { email: `${role}@wash-ocr.example`, role, branchIds }, status: 201,
    });
    const { cookie } = await publicApi('/api/tenant/invitations/accept', {
      method: 'POST', body: { token: invite.link.split('#')[1], email: invite.email, password },
    });
    return as(cookie);
  }
  const owner = await tenant('owner');
  const manager = await tenant('manager', [service.id]);
  const path = (branch) => `/api/t/${company.slug}/b/${branch.id}/plate-recognition?enterprise=wash`;
  const invalid = { method: 'POST', body: { data: 'AB==' } };
  await publicApi(path(wash), { ...invalid, status: 401 });
  await publicApi('/api/plate-recognition?enterprise=wash', { ...invalid, status: 401 });
  await owner(path(service), { ...invalid, status: 404 });
  await manager(path(wash), { ...invalid, status: 404 });
  await owner(path(wash), { ...invalid, headers: { Origin: 'https://unrelated.example' }, status: 403 });
  await owner(path(wash), { status: 405 });
  const malformed = await owner(path(wash), { ...invalid, status: 400 });
  assert.equal(malformed.data.code, 'WASH_PLATE_IMAGE_INVALID');
  assert.equal(malformed.headers.get('cache-control'), 'no-store');
  const oversized = await owner(path(wash), {
    method: 'POST', body: { data: 'A'.repeat(Math.ceil(1024 * 1024 / 3) * 4) }, status: 413,
  });
  assert.equal(oversized.data.code, 'WASH_PLATE_IMAGE_TOO_LARGE');
  const blankJpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/wAALCAAQABABAREA/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAA/AKUA/9k=', 'base64');
  const frame = blankJpeg.indexOf(Buffer.from([0xff, 0xc0]));
  blankJpeg.writeUInt16BE(1921, frame + 7);
  const oversizedFrame = await owner(path(wash), {
    method: 'POST', body: { data: blankJpeg.toString('base64') }, status: 413,
  });
  assert.equal(oversizedFrame.data.code, 'WASH_PLATE_IMAGE_TOO_LARGE');
  assert.equal((await owner(`/api/t/${company.slug}/b/${wash.id}/state?enterprise=wash`)).data.orders.length, 0);

  await t.test('the wash administrator starts and finishes orders and acts on payments', async () => {
    const administrator = await tenant('administrator', [wash.id]);
    const base = `/api/t/${company.slug}/b/${wash.id}`;
    const { data: { boxes: [bay] } } = await admin(platformPath + '/branches/' + wash.id + '/boxes', {
      method: 'PUT', body: { boxes: [{ name: 'Бокс проверки ролей' }] },
    });
    const { id: vehicleCategoryId } = await createWashClass(owner, base);
    const { data: serviceItem } = await owner(base + '/catalog/services', { method: 'POST', status: 201,
      body: { enterprise: 'wash', name: 'Мойка кузова', vehicleCategoryId, price: 600, duration: 20 },
    });
    const { data: employee } = await owner(base + '/catalog/employees', { method: 'POST', status: 201,
      body: { enterprise: 'wash', name: 'Исполнитель проверки прав' },
    });
    const { data: order } = await owner(base + '/orders', { method: 'POST', status: 201,
      body: { enterprise: 'wash', status: 'queued', plate: 'А123ВС 77', vehicleCategoryId, bayId: bay.id,
        items: [{ serviceId: serviceItem.id, employeeId: employee.id }] },
    });
    const path = base + '/orders/' + order.id;
    const saveStatus = (status) => administrator(path, { method: 'PATCH', body: { status, enterprise: 'wash' } });
    await saveStatus('in_progress');
    await saveStatus('ready');
    const payment = { method: 'POST', body: { enterprise: 'wash', method: 'cash', amount: 600, requestId: 'wash-test-payment' } };
    const paid = (await administrator(path + '/payments', { ...payment, status: 201 })).data;
    assert.equal(paid.status, 'delivered');
    assert.equal(paid.deliveredAt, paid.payments[0].createdAt);
    assert.deepEqual((await administrator(path + '/payments', { ...payment, status: 201 })).data, paid);
  });
});

test('local wash and service workspaces require an active session', { timeout: 15_000 }, async (t) => {
  const as = await startServer(t);
  const publicApi = as();
  const wash = '/api/state?enterprise=wash';
  const service = '/api/state?enterprise=service';
  const noticeStream = '/api/notifications/stream';
  const expense = { enterprise: 'wash', name: 'Тестовый расход', amount: 100 };
  const serviceAuth = '/api/service-auth/';
  assert.equal((await publicApi(serviceAuth + 'session')).data.status, 'signed_out');
  await publicApi(wash, { status: 401 });
  await publicApi(service, { status: 401 });
  await publicApi(noticeStream, { status: 401 });
  await publicApi('/api/expenses', { method: 'POST', body: expense, status: 401 });

  const signedIn = await publicApi(serviceAuth + 'login', { method: 'POST', body: { login: 'integration-local', password } });
  assert.equal(signedIn.data.status, 'active');
  const local = as(signedIn.cookie);
  assert.equal((await local(wash)).data.enterprise, 'wash');
  const { data: localState } = await local(service);
  assert.equal(localState.enterprise, 'service');
  const [legacyOrder] = localState.orders;
  assert.equal(legacyOrder.issuerCompanyId, undefined);
  const localProfile = { name: 'Действующий автосервис', inn: '7701234567', address: 'Тестовый адрес, 10' };
  await local('/api/enterprise-profile', { method: 'PATCH', body: localProfile });
  await local('/api/enterprise-profile/companies', { method: 'POST', status: 201,
    body: { name: 'Вторая компания', inn: '7701234568', address: 'Тестовый адрес, 20' } });
  const { data: legacyDocument } = await local(`/api/orders/${legacyOrder.id}/documents`, {
    method: 'POST', status: 201, body: { type: 'handover' },
  });
  assert.deepEqual(Object.fromEntries(Object.keys(localProfile).map((field) => [field, legacyDocument.profile[field]])), localProfile);
  const saved = await local('/api/expenses', { method: 'POST', body: expense, status: 201 });
  assert.equal(saved.data.amount, expense.amount);

  const stream = await local(noticeStream, { stream: true });
  try {
    await readFeed(stream);
    assert.equal((await local(serviceAuth + 'lock', { method: 'POST', body: {} })).data.status, 'locked');
    assert.equal((await stream.read()).done, true);
  } finally {
    await stream.cancel();
  }
  await local(wash, { status: 401 });
  await local(service, { status: 401 });
  await local('/api/expenses', { method: 'POST', body: expense, status: 401 });
  assert.equal((await local(serviceAuth + 'unlock', { method: 'POST', body: { pin: localPin } })).data.status, 'active');
  await local(wash);
  await local(service);

  assert.equal((await local(serviceAuth + 'logout', { method: 'POST', body: {} })).data.status, 'signed_out');
  await local(wash, { status: 401 });
});

test('wash employee QR links survive rename and PIN sessions stay inside their branch', { timeout: 25_000 }, async (t) => {
  const as = await startServer(t);
  const publicApi = as();
  const platformLogin = await publicApi('/api/platform/login', { method: 'POST', body: { email, password } });
  const admin = as(platformLogin.cookie);
  const { data: { plan } } = await admin('/api/platform/plans', {
    method: 'POST', body: { code: 'pin-fixture', name: 'Проверка ПИН', amountKopecks: 10_000, includedUsers: 5 },
  });

  async function createCompany(slug) {
    const { data: company } = await admin('/api/platform/companies', { method: 'POST', status: 201,
      body: { name: slug, slug, firstBranchEnterprise: 'wash' } });
    const path = '/api/platform/companies/' + company.id;
    const { data: [branch] } = await admin(path + '/branches');
    await admin('/api/platform/subscriptions', {
      method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 },
    });
    const { data: invite } = await admin(path + '/invitations', { method: 'POST', status: 201,
      body: { email: slug + '@integration.example', role: 'owner' } });
    const { cookie } = await publicApi('/api/tenant/invitations/accept', { method: 'POST',
      body: { token: invite.link.split('#')[1], email: invite.email, name: slug, password } });
    return { company, path, branch, owner: as(cookie), base: '/api/t/' + slug + '/b/' + branch.id };
  }

  const a = await createCompany('wash-pin-a');
  const b = await createCompany('wash-pin-b');
  const staffBase = '/api/wash-staff/' + a.branch.id;
  const otherBase = '/api/wash-staff/' + b.branch.id;
  const discovery = await publicApi(staffBase + '/access');
  assert.deepEqual(discovery.data, { enterprise: 'wash' });
  assert.equal(discovery.cookie, undefined);
  assert.equal(discovery.headers.get('cache-control'), 'no-store');
  const { data: employee } = await a.owner(a.base + '/catalog/employees', {
    method: 'POST', status: 201, body: { enterprise: 'wash', name: 'Сотрудник А', phone: '+79991234567' },
  });
  const access = a.base + '/staff-access/' + employee.id;
  const login = (api, path, pin = '731405', status = 200) =>
    api(path + '/login', { method: 'POST', body: { phone: '8 (999) 123-45-67', pin }, status });

  const manifestResponse = await publicApi(staffBase + '/manifest.webmanifest');
  assert.match(manifestResponse.type, /^application\/manifest\+json/);
  const manifest = JSON.parse(manifestResponse.data.toString('utf8'));
  const page = '/wash-staff/' + a.branch.id;
  assert.equal(manifest.id, page);
  assert.equal(manifest.start_url, page);
  assert.equal(manifest.scope, page);
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifestResponse.headers.get('cache-control'), 'no-store');

  await publicApi(access, { status: 401 });
  await b.owner(access, { status: 403 });
  assert.deepEqual((await a.owner(access)).data, { configured: false });
  await login(publicApi, staffBase, '731405', 401);
  assert.deepEqual((await a.owner(access, { method: 'PATCH', body: { pin: '731405' } })).data, { configured: true });

  const { cookie, data: snapshot, headers } = await login(publicApi, staffBase);
  assert.ok(cookie.startsWith('solve-wash-staff-' + a.branch.id + '='));
  assert.deepEqual(snapshot.employee, { id: employee.id, name: 'Сотрудник А', position: '' });
  assert.deepEqual(snapshot.orders, []);
  assert.ok(!JSON.stringify(snapshot).includes('731405'));
  assert.ok(!JSON.stringify(snapshot).includes('79991234567'));
  assert.match(headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);
  assert.equal(headers.get('cache-control'), 'no-store');
  const staff = as(cookie);
  await staff(a.base + '/inspection-device/current', { status: 401 });
  await staff(a.base + '/inspection-device/login', { method: 'POST', body: { phone: '+79991234567', password }, status: 404 });
  await staff(a.base + '/state', { status: 401 });
  await staff(access, { status: 401 });
  await staff(otherBase + '/session', { status: 401 });
  const transplanted = cookie.replace(a.branch.id, b.branch.id);
  await as(transplanted)(otherBase + '/session', { status: 401 });

  const { id: vehicleCategoryId } = await createWashClass(a.owner, a.base);
  const { data: service } = await a.owner(a.base + '/catalog/services', { method: 'POST', status: 201,
    body: { enterprise: 'wash', name: 'Мойка ПИН', vehicleCategoryId, price: 600, duration: 20 } });
  const stream = await staff(staffBase + '/stream', { stream: true });
  try {
    assert.deepEqual((await readFeed(stream, 'workspace')).orders, []);
    const { data: order } = await a.owner(a.base + '/orders', { method: 'POST', status: 201,
      body: { enterprise: 'wash', status: 'queued', plate: 'А123ВС 77', clientName: 'Клиент из теста',
        phone: '+79997770000', vehicleCategoryId, items: [{ serviceId: service.id, employeeId: employee.id }] } });
    const current = await readFeed(stream, 'workspace');
    assert.deepEqual(current.orders.map(item => item.id), [order.id]);
    assert.ok(!JSON.stringify(current).includes('79997770000'));
    assert.ok(!JSON.stringify(current).includes('Клиент из теста'));

    await admin(a.path, { method: 'PATCH', body: { slug: 'wash-pin-renamed' } });
    const legacy = '/api/tenant/session?slug=wash-pin-a&branch=' + a.branch.id;
    assert.equal((await a.owner(legacy)).data.path, '/t/wash-pin-renamed/b/' + a.branch.id);
    assert.equal((await b.owner(legacy)).data.path, '/t/wash-pin-b');
    assert.equal((await staff(staffBase + '/session')).data.employee.id, employee.id);
    assert.deepEqual((await publicApi(staffBase + '/access')).data, discovery.data);
    assert.deepEqual((await publicApi(staffBase + '/manifest.webmanifest')).data, manifestResponse.data);
    const newBase = '/api/t/wash-pin-renamed/b/' + a.branch.id;
    await a.owner(newBase + '/staff-access/' + employee.id, { method: 'PATCH', body: { pin: '852716' } });
    assert.equal((await stream.read()).done, true);
    await staff(staffBase + '/session', { status: 401 });
    await login(publicApi, staffBase, '731405', 401);
    const { cookie: changed } = await login(publicApi, staffBase, '852716');
    const changedStaff = as(changed);
    const logout = await changedStaff(staffBase + '/logout', { method: 'POST', body: {} });
    assert.deepEqual(logout.data, { ok: true });
    assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
    await changedStaff(staffBase + '/session', { status: 401 });
  } finally {
    await stream.cancel();
  }
});

test('only the platform owner manages service posts and historical orders retain archived posts', { timeout: 20_000 }, async (t) => {
  const as = await startServer(t);
  const publicApi = as();
  const admin = as((await publicApi('/api/platform/login', { method: 'POST', body: { email, password } })).cookie);
  const { data: company } = await admin('/api/platform/companies', { method: 'POST', status: 201,
    body: { name: 'Service posts fixture', slug: 'service-posts-fixture', inn: '7701000100' } });
  const companyPath = '/api/platform/companies/' + company.id;
  const { data: [branch] } = await admin(companyPath + '/branches');
  const { data: { plan } } = await admin('/api/platform/plans', {
    method: 'POST', body: { code: 'service-posts-fixture', name: 'Fixture', amountKopecks: 25000, includedUsers: 4 },
  });
  await admin('/api/platform/subscriptions', {
    method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 },
  });
  async function invite(path, role, accountEmail) {
    const { data: invitation } = await admin(path, { method: 'POST', status: 201, body: { email: accountEmail, role } });
    const { cookie } = await publicApi('/api/tenant/invitations/accept', { method: 'POST',
      body: { token: invitation.link.split('#')[1], email: accountEmail, password, name: role } });
    return as(cookie);
  }
  const owner = await invite(companyPath + '/invitations', 'owner', 'service-posts-owner@integration.example');
  const support = await invite('/api/platform/team/invitations', 'support', 'service-posts-support@integration.example');
  const platformPosts = companyPath + '/branches/' + branch.id + '/posts';
  const workspace = '/api/t/' + company.slug + '/b/' + branch.id;
  const state = async () => (await owner(workspace + '/state?enterprise=service')).data;
  const original = await state();
  const { data: initial } = await admin(platformPosts);
  assert.deepEqual(initial.posts, original.bays.map(({ id, name }) => ({ id, name, active: true })));
  const [bookedPost, activePost, historicalPost] = initial.posts;
  await support(platformPosts, { status: 403 });
  await support(platformPosts, { method: 'PUT', body: initial, status: 403 });
  for (const [method, suffix] of [['POST', ''], ['PATCH', '/' + bookedPost.id]]) {
    const { data } = await owner(workspace + '/catalog/bays' + suffix, {
      method, body: { enterprise: 'service', name: 'Изменение из CRM' }, status: 403,
    });
    assert.equal(data.code, 'SERVICE_POSTS_PLATFORM_ONLY');
  }

  const save = ({ posts, revision }, status = 200) =>
    admin(platformPosts, { method: 'PUT', body: { posts, revision }, status });
  const disabled = (configuration, target) => ({ ...configuration,
    posts: configuration.posts.map((post) => post.id === target.id ? { ...post, active: false } : post),
  });
  const { data: configured } = await save({ ...initial, posts: [...initial.posts, { name: 'Детейлинг' }] });
  assert.deepEqual(configured.posts.slice(0, -1), initial.posts);
  const added = configured.posts.at(-1);
  const { data: stale } = await save(initial, 409);
  assert.equal(stale.code, 'SERVICE_POSTS_CHANGED');
  const renamed = { ...configured, posts: configured.posts.map((post) => post.id === added.id ? { ...post, name: 'Детейлинг 1' } : post) };
  const { data: currentPosts } = await save(renamed);
  assert.deepEqual(currentPosts.posts.at(-1), { ...added, name: 'Детейлинг 1' });

  const { data: assignee } = await owner(workspace + '/catalog/employees', {
    method: 'POST', status: 201, body: { enterprise: 'service', name: 'Исполнитель работ' },
  });
  const create = (plate, bayId, fields, status = 201) => owner(workspace + '/orders', {
    method: 'POST', status, body: { enterprise: 'service', plate, bayId, employeeId: assignee.id,
      items: [{ name: 'Осмотр', price: 250 }], ...fields },
  });
  const change = (order, fields, status = 200) => owner(workspace + '/orders/' + order.id, {
    method: 'PATCH', status, body: { enterprise: 'service', ...fields },
  });
  const { data: booked } = await create('А401АА777', bookedPost.id, {
    status: 'scheduled', scheduledAt: '2090-06-03T10:00:00+03:00', promisedAt: '2090-06-03T11:00:00+03:00',
  });
  const { data: active } = await create('А402АА777', activePost.id, { status: 'in_progress' });
  for (const [post, order] of [[bookedPost, booked], [activePost, active]]) {
    const { data: blocked } = await save(disabled(currentPosts, post), 409);
    assert.equal(blocked.code, 'SERVICE_POST_HAS_BOOKINGS');
    assert.deepEqual(blocked.action, { field: 'bayId', orderId: order.id, orderNumber: order.number });
  }
  const { data: pastWork } = await create('А403АА777', historicalPost.id, { status: 'in_progress' });
  const { data: ready } = await change(pastWork, { status: 'ready' });
  const { data: archived } = await save(disabled(currentPosts, historicalPost));
  assert.deepEqual(archived.posts.find(({ id }) => id === historicalPost.id), { ...historicalPost, active: false });
  const data = await state();
  assert.ok(!data.bays.some(({ id }) => id === historicalPost.id));
  assert.deepEqual(data.archivedBays, [{ ...historicalPost, active: false }]);
  assert.deepEqual(data.orders.find(({ id }) => id === ready.id), ready);

  const { data: settings } = await owner(workspace + '/workplaces');
  const { data: removed } = await owner(workspace + '/workplaces', { method: 'PUT', body: {
    revision: settings.revision,
    workplaces: settings.workplaces.filter(({ id }) => id !== historicalPost.id),
    removedIds: [historicalPost.id],
  } });
  assert.ok(!removed.workplaces.some(({ id }) => id === historicalPost.id));
  const afterRemoval = await state();
  assert.ok(!afterRemoval.bays.some(({ id }) => id === historicalPost.id));
  assert.deepEqual(afterRemoval.archivedBays, [{ ...historicalPost, active: false }]);
  assert.deepEqual(afterRemoval.orders.find(({ id }) => id === ready.id), ready);

  const { data: changed } = await change(ready, { notes: 'Пост остаётся в истории' });
  assert.equal(changed.bayId, historicalPost.id);
  assert.equal((await change(changed, { status: 'in_progress' }, 409)).data.code, 'SERVICE_POST_INACTIVE');
  const { data: differentBay } = await change(changed, { status: 'in_progress', bayId: added.id });
  assert.equal(differentBay.bayId, added.id);
  assert.equal((await create('А404АА777', historicalPost.id, {}, 409)).data.code, 'SERVICE_POST_INACTIVE');
});

test('supplier returns record stock and money once and preserve branch permissions', { timeout: 20_000 }, async (t) => {
  const as = await startServer(t);
  const guest = as();
  const admin = as((await guest('/api/platform/login', { method: 'POST', body: { email, password } })).cookie);
  const slug = 'supplier-returns';
  const tenantPath = `/api/t/${slug}`;
  const { data: company } = await admin('/api/platform/companies', { method: 'POST', status: 201,
    body: { name: 'Возвраты поставщику', slug } });
  const platformPath = `/api/platform/companies/${company.id}`;
  const { data: [service] } = await admin(platformPath + '/branches');
  const branch = async (enterprise) => (await admin(platformPath + '/branches', { method: 'POST',
    body: { name: enterprise, enterprise } })).data;
  const detailing = await branch('detailing');
  const wash = await branch('wash');
  const { data: { plan } } = await admin('/api/platform/plans', { method: 'POST',
    body: { code: slug, name: 'Проверка', amountKopecks: 25000, includedLocations: 4, includedUsers: 5 } });
  const subscribe = (tenantId) => admin('/api/platform/subscriptions', { method: 'POST', body: { tenantId, planId: plan.id, trialDays: 14 } });
  await subscribe(company.id);
  const account = async (tenant, localPart, role, branchIds) => {
    const { data: invitation } = await admin(`/api/platform/companies/${tenant.id}/invitations`, { method: 'POST', status: 201,
      body: { email: `${localPart}@inventory.example`, branchIds, role: role === 'staff' ? 'manager' : role } });
    const { cookie, data: { user } } = await guest('/api/tenant/invitations/accept', { method: 'POST', body: {
      token: invitation.link.split('#')[1], email: invitation.email, name: localPart, password,
    } });
    if (role === 'staff') restoreLegacyMembership(as, tenant.id, user.id, role);
    return as(cookie);
  };
  const owner = await account(company, 'owner', 'owner', []);
  const manager = await account(company, 'manager', 'manager', [service.id]);
  const staff = await account(company, 'staff', 'staff', [service.id]);
  const administrator = await account(company, 'admin', 'administrator', [service.id]);
  const { data: foreign } = await admin('/api/platform/companies', { method: 'POST', status: 201,
    body: { name: 'Другая компания', slug: 'supplier-foreign' } });
  await subscribe(foreign.id);
  const { data: [foreignBranch] } = await admin(`/api/platform/companies/${foreign.id}/branches`);
  const foreignOwner = await account(foreign, 'foreign-owner', 'owner', []);

  const serviceBase = `${tenantPath}/b/${service.id}`;
  const detailingBase = `${tenantPath}/b/${detailing.id}`;
  const suffix = '/inventory/supplier-returns';
  const open = async (actor, base) => (await actor(base + '/state')).data;
  const post = async (actor, path, body, status = 201) => (await actor(path, { method: 'POST', body, status })).data;
  const stock = async (base, name) => {
    const { inventory: { defaultWarehouseId: warehouseId } } = await open(owner, base);
    const { products: [product] } = await post(owner, `${base}/inventory/products`, { name, price: 500 });
    const receipt = async (costPrice) => {
      const receiptId = randomUUID();
      const inventory = await post(owner, `${base}/inventory/movements`, {
        type: 'receipt', operationId: receiptId, warehouseId, productId: product.id, quantity: 1, costPrice, supplier: 'Тестовый поставщик',
      });
      assert.ok(inventory.movements.some(({ id, type }) => id === receiptId && type === 'receipt'));
      return receiptId;
    };
    await receipt(100);
    return { product, receiptId: await receipt(150) };
  };
  const { product, receiptId } = await stock(serviceBase, 'Материал для возврата');
  const input = { receiptId, quantity: 1, note: 'Излишек', operationId: randomUUID() };
  await post(guest, serviceBase + suffix, input, 401);
  await post(staff, serviceBase + suffix, input, 403);
  await post(manager, detailingBase + suffix, input, 404);
  await post(administrator, detailingBase + suffix, input, 404);
  await post(owner, `${tenantPath}/b/${wash.id}${suffix}`, input, 404);
  await post(owner, detailingBase + suffix, input, 404);
  await post(foreignOwner, serviceBase + suffix, input, 403);
  await post(foreignOwner, `/api/t/${foreign.slug}/b/${foreignBranch.id}${suffix}`, input, 404);
  const before = await open(owner, serviceBase);
  assert.equal(before.inventory.movements.find(({ id }) => id === receiptId).purchasePriceKopecks, 15000);
  assert.equal(before.expenses.reduce((sum, { amountKopecks }) => sum + amountKopecks, 0), 25000);
  const branchDatabase = new DatabaseSync(join(as.dataDirectory, 'workspaces', company.id, `${service.id}.sqlite`));
  try {
    branchDatabase.exec(`CREATE TRIGGER fixture_fail_supplier_refund BEFORE INSERT ON expenses
      WHEN NEW.id = 'stock-return:fixture-return-unwritable' BEGIN SELECT RAISE(ABORT, 'fixture expense failure'); END`);
  } finally { branchDatabase.close(); }
  const error = await post(owner, serviceBase + suffix, { ...input, operationId: 'fixture-return-unwritable' }, 500);
  assert.equal(JSON.stringify(error).includes('fixture expense failure'), false);
  const rolledBack = await open(owner, serviceBase);
  assert.deepEqual(rolledBack.inventory, before.inventory);
  assert.deepEqual(rolledBack.expenses, before.expenses);

  const [created, retry] = await Promise.all([
    post(administrator, serviceBase + suffix, input), post(manager, serviceBase + suffix, input),
  ]);
  const [returned] = created.supplierReturns;
  assert.deepEqual([returned.receiptId, returned.quantity, returned.stockCostKopecks, returned.refundKopecks], [receiptId, 1, 12500, 15000]);
  const serviceBalance = created.balances.find(({ productId }) => productId === product.id);
  assert.deepEqual([serviceBalance.quantity, serviceBalance.costTotal], [1, 125]);
  assert.equal(created.movements.filter(({ type }) => type === 'supplier_return').length, 1);
  assert.deepEqual(retry, created);
  await post(owner, serviceBase + suffix, { ...input, quantity: 0.5 }, 409);
  await post(owner, serviceBase + suffix, { ...input, quantity: 1, operationId: randomUUID() }, 409);
  const restricted = await open(staff, serviceBase);
  assert.deepEqual(restricted.inventory.supplierReturns, []);
  assert.deepEqual(restricted.expenses, []);
  assert.equal(JSON.stringify(restricted.inventory).includes('refundKopecks'), false);
  const receipt = restricted.inventory.movements.find(({ id }) => id === receiptId);
  assert.ok(receipt && !Object.hasOwn(receipt, 'purchasePriceKopecks'));
  const finalExpenses = (await open(owner, serviceBase)).expenses;
  const operationalView = await open(administrator, serviceBase);
  assert.deepEqual(operationalView.inventory.supplierReturns, [returned]);
  assert.deepEqual(operationalView.expenses, finalExpenses);
  assert.deepEqual(finalExpenses.map(({ amountKopecks }) => amountKopecks).sort((a, b) => a - b), [-15000, 10000, 15000]);
  const [negative] = finalExpenses.filter(({ source }) => source === 'inventory_supplier_return');
  assert.deepEqual([negative.id, negative.amount, negative.supplierReturnId, negative.receiptId, negative.stockMovementId],
    [`stock-return:${returned.id}`, -150, returned.id, receiptId, undefined]);
  assert.equal(finalExpenses.reduce((sum, { amountKopecks }) => sum + amountKopecks, 0), 10000);
  const date = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Europe/Moscow' });
  const period = new URLSearchParams({ branch: service.id,
    from: date.format(new Date(before.expenses.at(-1).createdAt)), to: date.format(new Date(negative.createdAt)) });
  const finance = (await owner(`${tenantPath}/finance?${period}`)).data;
  assert.equal(finance.totals.expensesKopecks, 10000);

  const detail = await stock(detailingBase, 'Средство для детейлинга');
  const detailReturn = await post(owner, detailingBase + suffix, { receiptId: detail.receiptId, quantity: 0.5, operationId: randomUUID() });
  const [detailRow] = detailReturn.supplierReturns;
  assert.equal(detailRow.refundKopecks, 7500);
  assert.equal((await open(owner, detailingBase)).expenses.filter(({ source }) => source === 'inventory_supplier_return').length, 1);
  assert.equal((await open(owner, serviceBase)).inventory.supplierReturns.length, 1);
});

test('inventory counts preserve historical cost without new expenses and reject stale or unauthorized writes', { timeout: 20_000 }, async (t) => {
  const as = await startServer(t);
  const guest = as();
  const admin = as((await guest('/api/platform/login', { method: 'POST', body: { email, password } })).cookie);
  const slug = 'inventory-counts';
  const tenantPath = `/api/t/${slug}`;
  const { data: company } = await admin('/api/platform/companies', { method: 'POST', status: 201,
    body: { name: 'Инвентаризация', slug } });
  const platformPath = `/api/platform/companies/${company.id}`;
  const { data: [service] } = await admin(platformPath + '/branches');
  const branch = async (enterprise) => (await admin(platformPath + '/branches', { method: 'POST',
    body: { name: enterprise, enterprise } })).data;
  const detailing = await branch('detailing');
  const wash = await branch('wash');
  const { data: { plan } } = await admin('/api/platform/plans', { method: 'POST',
    body: { code: slug, name: 'Проверка', amountKopecks: 25000, includedLocations: 3, includedUsers: 4 } });
  await admin('/api/platform/subscriptions', { method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 } });
  const account = async (role) => {
    const { data: invitation } = await admin(platformPath + '/invitations', { method: 'POST', status: 201,
      body: { email: `${role}@inventory-counts.example`, branchIds: role === 'owner' ? [] : [service.id], role } });
    const { cookie } = await guest('/api/tenant/invitations/accept', { method: 'POST', body: {
      token: invitation.link.split('#')[1], email: invitation.email, name: role, password,
    } });
    return as(cookie);
  };
  const owner = await account('owner');
  const manager = await account('manager');
  const administrator = await account('administrator');
  const receptionist = await account('receptionist');
  const serviceBase = `${tenantPath}/b/${service.id}`;
  const detailBase = `${tenantPath}/b/${detailing.id}`;
  const route = '/inventory/counts';
  const read = async (base) => (await owner(base + '/state')).data;
  const submit = async (actor, base, body, status = 201) => (await actor(base + route, { method: 'POST', body, status })).data;
  const createProduct = async (base, name) => {
    const { data: { products } } = await owner(`${base}/inventory/products`, { method: 'POST', status: 201, body: { name, price: 500 } });
    return products.find((item) => item.name === name).id;
  };

  const { inventory: { defaultWarehouseId: warehouseId } } = await read(serviceBase);
  const productId = await createProduct(serviceBase, 'Ранее купленный материал');
  const initialId = randomUUID();
  const initial = { warehouseId, operationId: initialId, note: 'Ранее оплачено',
    lines: [{ productId, expectedQuantity: 0, quantity: 2, unitCost: 125.25 }] };
  await submit(guest, serviceBase, initial, 401);
  await submit(receptionist, serviceBase, initial, 403);
  await submit(manager, detailBase, initial, 404);
  await submit(administrator, detailBase, initial, 404);
  await submit(owner, detailBase, initial, 404);
  await submit(owner, `${tenantPath}/b/${wash.id}`, initial, 404);
  const missingCost = await submit(owner, serviceBase, { ...initial, lines: [{ productId, expectedQuantity: 0, quantity: 2 }] }, 400);
  assert.equal(missingCost.code, 'STOCK_COUNT_COST_REQUIRED');

  const [counted, replay] = await Promise.all([submit(administrator, serviceBase, initial), submit(manager, serviceBase, initial)]);
  assert.deepEqual(replay, counted);
  const ledger = (inventory) => inventory.movements.filter(({ type }) => type === 'inventory_count');
  const balance = (inventory) => inventory.balances.find(({ productId: id }) => id === productId);
  assert.deepEqual([balance(counted).quantity, balance(counted).costPrice, balance(counted).costTotal], [2, 125.25, 250.5]);
  assert.deepEqual(ledger(counted).map(({ countId, quantityDelta }) => [countId, quantityDelta]), [[initialId, 2]]);

  const stale = await submit(manager, serviceBase, { ...initial, operationId: randomUUID() }, 409);
  assert.deepEqual([stale.code, stale.action?.currentQuantity], ['STOCK_COUNT_STALE', 2]);
  const conflict = await submit(owner, serviceBase, { ...initial, lines: [{ ...initial.lines[0], quantity: 3 }] }, 409);
  assert.equal(conflict.code, 'STOCK_OPERATION_ID_CONFLICT');
  const anotherId = await createProduct(serviceBase, 'Вторая позиция');
  const rejected = await read(serviceBase);
  await submit(owner, serviceBase, { warehouseId, operationId: randomUUID(), lines: [
    { productId, expectedQuantity: 2, quantity: 1 }, { productId: anotherId, expectedQuantity: 1, quantity: 2, unitCost: 50 },
  ] }, 409);
  assert.deepEqual((await read(serviceBase)).inventory, rejected.inventory);

  const reduceId = randomUUID();
  const reduced = await submit(owner, serviceBase, { warehouseId, operationId: reduceId,
    lines: [{ productId, expectedQuantity: 2, quantity: 1 }] });
  assert.deepEqual([balance(reduced).quantity, balance(reduced).costPrice, balance(reduced).costTotal], [1, 125.25, 125.25]);
  assert.equal(ledger(reduced).find(({ countId }) => countId === reduceId).quantityDelta, -1);
  const zeroId = randomUUID();
  const zero = await submit(owner, serviceBase, { warehouseId, operationId: zeroId,
    lines: [{ productId, expectedQuantity: 1, quantity: 0 }] });
  assert.equal(balance(zero)?.quantity ?? 0, 0);
  assert.equal(ledger(zero).find(({ countId }) => countId === zeroId).quantityDelta, -1);

  const detail = await read(detailBase);
  const detailProduct = await createProduct(detailBase, 'Материал детейлинга');
  const detailed = await submit(owner, detailBase, { warehouseId: detail.inventory.defaultWarehouseId,
    operationId: randomUUID(), lines: [{ productId: detailProduct, expectedQuantity: 0, quantity: 0.5, unitCost: 40 }] });
  assert.equal(detailed.balances.find(({ productId }) => productId === detailProduct).costTotal, 20);
  assert.deepEqual((await read(serviceBase)).expenses, []);
  assert.deepEqual((await read(detailBase)).expenses, []);
  assert.equal((await owner(`${tenantPath}/finance`)).data.totals.expensesKopecks, 0);

  const branchDb = new DatabaseSync(join(as.dataDirectory, 'workspaces', company.id, `${service.id}.sqlite`), { readOnly: true });
  try {
    const events = branchDb.prepare("SELECT entity_id AS id, details FROM audit_log WHERE enterprise = 'service' AND event = 'inventory.count_recorded'").all();
    assert.deepEqual(events.map(({ id }) => id).sort(), [initialId, reduceId, zeroId].sort());
    assert.ok(events.every(({ details }) => {
      const event = JSON.parse(details);
      return event.warehouseId === warehouseId && event.changedCount === 1 && event.actor.id;
    }));
  } finally { branchDb.close(); }
});

test('confirmed order deletion and payment cancellation preserve account permissions and warehouse and finance records', { timeout: 20_000 }, async (t) => {
  const as = await startServer(t);
  const publicApi = as();
  const admin = as((await publicApi('/api/platform/login', { method: 'POST', body: { email, password } })).cookie);
  const { data: company } = await admin('/api/platform/companies', {
    method: 'POST', status: 201, body: { name: 'Order actions fixture', slug: 'order-actions-fixture', inn: '7701000100' },
  });
  const companyAdmin = `/api/platform/companies/${company.id}`;
  const { data: [branch] } = await admin(companyAdmin + '/branches');
  const { data: { plan } } = await admin('/api/platform/plans', {
    method: 'POST', body: { code: 'order-actions-fixture', name: 'Fixture', amountKopecks: 25000, includedUsers: 4 },
  });
  await admin('/api/platform/subscriptions', {
    method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 },
  });
  async function member(role, accountPassword, branchIds) {
    const accountEmail = `${role}@order-actions.example`;
    const { data: invite } = await admin(companyAdmin + '/invitations', {
      method: 'POST', status: 201, body: { email: accountEmail, role, branchIds },
    });
    const { cookie, data: { user } } = await publicApi('/api/tenant/invitations/accept', {
      method: 'POST', body: { token: invite.link.split('#')[1], email: accountEmail, name: role, password: accountPassword },
    });
    return { request: as(cookie), user };
  }
  const managerPassword = 'Manager order actions passphrase';
  const receptionPassword = 'Reception order actions passphrase';
  const { request: owner } = await member('owner', password, []);
  const { request: manager, user } = await member('manager', managerPassword, [branch.id]);
  const { request: reception } = await member('receptionist', receptionPassword, [branch.id]);
  const workspace = `/api/t/${company.slug}/b/${branch.id}`;
  const getState = async () => (await owner(workspace + '/state?enterprise=service')).data;
  const { bays: [bay] } = await getState();
  const { data: assignee } = await owner(workspace + '/catalog/employees', {
    method: 'POST', status: 201, body: { enterprise: 'service', name: 'Мастер филиала' },
  });
  const startWork = { enterprise: 'service', status: 'in_progress', bayId: bay.id, employeeId: assignee.id };
  const createOrder = async (plate, items = [{ name: 'Диагностика', quantity: 1, price: 1000 }]) =>
    (await owner(workspace + '/orders', {
      method: 'POST', status: 201, body: { enterprise: 'service', clientName: 'Клиент для проверки', plate, items },
    })).data;
  const deleteOrder = (actor, path, record, status = 200, confirmation = { confirmed: true }) =>
    actor(path, { method: 'DELETE', body: { ...confirmation, expectedUpdatedAt: record.updatedAt }, status });
  const voidReceipt = (actor, path, id, record, status = 200, confirmation = { confirmed: true }) =>
    actor(`${path}/payments/${id}/void`, { method: 'POST', body: { ...confirmation, expectedUpdatedAt: record.updatedAt }, status });
  const order = await createOrder('А330АА777');
  const path = workspace + '/orders/' + order.id;
  const receipt = { enterprise: 'service', amount: 1000, method: 'cash', requestId: 'original-receipt' };
  const { data: paid } = await owner(path + '/payments', { method: 'POST', body: receipt, status: 201 });
  const [payment] = paid.payments;

  assert.equal((await deleteOrder(owner, path, paid, 403, {})).data.code, 'ORDER_CONFIRMATION_REQUIRED');
  assert.equal((await voidReceipt(manager, path, payment.id, paid, 403, { confirmed: false, password: managerPassword }))
    .data.code, 'ORDER_CONFIRMATION_REQUIRED');
  await owner(path, { method: 'DELETE', body: { confirmed: true }, status: 400 });
  await deleteOrder(publicApi, path, paid, 401);
  await deleteOrder(reception, path, paid, 403);
  await voidReceipt(reception, path, payment.id, paid, 403);
  await deleteOrder(manager, path, paid, 403, { password });
  await voidReceipt(manager, path, payment.id, paid, 403, { password });
  assert.equal((await deleteOrder(manager, path, paid, 409, { password: managerPassword })).data.code, 'ORDER_DELETE_PAYMENTS_EXIST');
  assert.equal((await deleteOrder(manager, path, paid, 409)).data.code, 'ORDER_DELETE_PAYMENTS_EXIST');
  assert.equal((await voidReceipt(manager, path, payment.id, order, 409)).data.code, 'ORDER_VERSION_CHANGED');
  const { data: cleared } = await voidReceipt(manager, path, payment.id, paid);
  assert.equal(cleared.status, order.status);
  assert.equal(cleared.total, 1000);
  assert.equal(cleared.paid, 0);
  assert.deepEqual(cleared.payments, []);
  assert.deepEqual(cleared.refunds, []);
  assert.deepEqual(cleared.voidedPayments.map(({ amount, id, voidedBy }) => [amount, id, voidedBy.id]), [[1000, payment.id, user.id]]);
  assert.deepEqual((await voidReceipt(manager, path, payment.id, cleared)).data, cleared);
  assert.equal((await owner(path + '/payments', { method: 'POST', body: receipt, status: 409 })).data.code, 'PAYMENT_VOIDED');
  const { data: receivedHistory } = await manager(path + '/history');
  assert.deepEqual(receivedHistory.filter(({ event }) => event === 'payment.voided').map(({ details }) => details.actor.id), [user.id]);
  const { data: receptionView } = await reception(path + '/current');
  assert.equal(Object.hasOwn(receptionView, 'voidedPayments'), false);
  assert.ok((await reception(path + '/history')).data.every(({ event }) => event !== 'payment.voided'));
  assert.equal((await deleteOrder(manager, path, paid, 409)).data.code, 'ORDER_VERSION_CHANGED');
  assert.equal((await deleteOrder(manager, path, cleared)).data.id, order.id);
  await owner(path + '/current', { status: 404 });
  const afterDelete = await getState();
  assert.ok(!afterDelete.orders.some(({ id }) => id === order.id));
  assert.ok(afterDelete.clients.some(({ plate }) => plate === order.plate));

  const refunded = await createOrder('А331АА777');
  const refundedPath = workspace + '/orders/' + refunded.id;
  const { data: secondPaid } = await owner(refundedPath + '/payments', { method: 'POST', body: receipt, status: 201 });
  const secondId = secondPaid.payments[0].id;
  const { data: refund } = await owner(refundedPath + '/refunds', {
    method: 'POST', status: 201, body: { enterprise: 'service', paymentId: secondId, amount: 250, reason: 'Корректировка', requestId: 'fixture-refund' },
  });
  const companyFinance = `/api/t/${company.slug}/finance`;
  const refundHistory = companyFinance + '/refunds';
  const incomeHistory = companyFinance + '/income';
  const expenseHistory = companyFinance + '/expenses';
  const orderDetailPath = companyFinance + '/order-detail?' + new URLSearchParams({ branch: branch.id, order: refunded.id });
  const refundAt = refund.refunds[0].createdAt;
  const reportDay = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Europe/Moscow' });
  const range = '?' + new URLSearchParams({ from: reportDay.format(new Date(secondPaid.payments[0].createdAt)),
    to: reportDay.format(new Date(refundAt)), branch: branch.id });
  const { data: beforeClosing } = await owner(companyFinance + range);
  assert.equal(beforeClosing.totals.paymentsKopecks, 0);
  assert.equal(beforeClosing.totals.refundsKopecks, 25000);
  assert.equal(beforeClosing.totals.recognizedRefundsKopecks, 0);
  assert.equal(beforeClosing.totals.netPaymentsKopecks, 0);
  assert.equal(beforeClosing.totals.cashResultKopecks, 0);
  assert.deepEqual((await owner(incomeHistory + range)).data.totals, { count: 0, amountKopecks: 0 });
  assert.deepEqual((await owner(refundHistory + range)).data.totals, { count: 1, amountKopecks: 25000 });
  assert.equal((await voidReceipt(manager, refundedPath, secondId, refund, 409)).data.code, 'PAYMENT_HAS_REFUNDS');
  assert.equal((await deleteOrder(manager, refundedPath, refund, 409)).data.code, 'ORDER_DELETE_PAYMENTS_EXIST');

  await owner(refundedPath, { method: 'PATCH', body: startWork });
  await owner(refundedPath, { method: 'PATCH', body: { enterprise: 'service', status: 'ready' } });
  const { data: closedRefunded } = await owner(refundedPath, { method: 'PATCH', body: { enterprise: 'service', status: 'delivered' } });
  assert.equal(closedRefunded.status, 'delivered');
  const { data: branchFinance } = await owner(companyFinance + range);
  assert.equal(branchFinance.totals.recognizedRefundsKopecks, 25000);
  assert.equal(branchFinance.totals.netPaymentsKopecks, 75000);
  assert.equal(branchFinance.totals.cashResultKopecks, 75000);
  const { data: income, headers: incomeHeaders } = await owner(incomeHistory + range);
  assert.equal(incomeHeaders.get('cache-control'), 'no-store');
  assert.deepEqual(income.totals, { count: 1, amountKopecks: branchFinance.totals.paymentsKopecks });
  assert.equal(income.rows[0].orderId, refunded.id);
  assert.deepEqual(income.rows.map(({ clientName, orderNumber, occurredAt, amountKopecks, method }) =>
    [clientName, orderNumber, occurredAt, amountKopecks, method]),
  [['Клиент для проверки', refunded.number, secondPaid.payments[0].createdAt, 100000, 'cash']]);
  assert.equal(JSON.stringify(income).includes('А331АА777'), false);
  await publicApi(incomeHistory + range, { status: 401 });
  assert.deepEqual((await manager(incomeHistory + range)).data, income);
  await reception(incomeHistory + range, { status: 403 });
  const { data: refundDetails, headers: refundHeaders } = await owner(refundHistory + range);
  assert.equal(refundHeaders.get('cache-control'), 'no-store');
  assert.deepEqual(refundDetails.totals, { count: 1, amountKopecks: branchFinance.totals.refundsKopecks });
  assert.equal(refundDetails.rows[0].orderId, refunded.id);
  assert.equal(refundDetails.rows[0].method, 'cash');
  assert.deepEqual(refundDetails.rows.map(({ branchId, clientName, orderNumber, occurredAt, amountKopecks, reason }) =>
    [branchId, clientName, orderNumber, occurredAt, amountKopecks, reason]),
  [[branch.id, 'Клиент для проверки', refunded.number, refundAt, 25000, 'Корректировка']]);
  assert.equal(JSON.stringify(refundDetails).includes('А331АА777'), false);
  const { data: orderDetail, headers: orderDetailHeaders } = await owner(orderDetailPath);
  assert.equal(orderDetailHeaders.get('cache-control'), 'no-store');
  assert.equal(orderDetail.branch.id, branch.id);
  assert.deepEqual(Object.keys(orderDetail.order).sort(), ['id', 'lines', 'number']);
  assert.deepEqual([orderDetail.order.id, orderDetail.order.number], [refunded.id, refunded.number]);
  assert.deepEqual(orderDetail.order.lines.map(({ name, quantity, unitPriceKopecks }) => [name, quantity, unitPriceKopecks]),
    [['Диагностика', 1, 100000]]);
  assert.equal(JSON.stringify(orderDetail).includes('А331АА777'), false);
  await publicApi(orderDetailPath, { status: 401 });
  assert.deepEqual((await manager(orderDetailPath)).data, orderDetail);
  await publicApi(refundHistory + range, { status: 401 });
  assert.deepEqual((await manager(refundHistory + range)).data, refundDetails);
  await reception(refundHistory + range, { status: 403 });

  const warehouseId = afterDelete.inventory.defaultWarehouseId;
  const { data: { products: [product] } } = await owner(workspace + '/inventory/products', {
    method: 'POST', status: 201, body: { name: 'Склад для проверки', sku: 'A-330', price: 1000 },
  });
  const purchase = { type: 'receipt', warehouseId, productId: product.id, quantity: 2, costPrice: 300,
    operationId: 'fixture-stock-receipt' };
  const { data: stocked } = await owner(workspace + '/inventory/movements', { method: 'POST', status: 201, body: purchase });
  await owner(workspace + '/inventory/movements', { method: 'POST', status: 201, body: purchase });
  const purchasedAt = stocked.movements.find(({ id }) => id === purchase.operationId).createdAt;
  const { data: branchExpense } = await owner(workspace + '/expenses', {
    method: 'POST', status: 201, body: { enterprise: 'service', name: 'Доставка материалов', amount: 100 },
  });
  const expenseDate = reportDay.format(new Date(branchExpense.createdAt));
  const expenseRange = '?' + new URLSearchParams({ from: reportDay.format(new Date(purchasedAt)), to: expenseDate, branch: branch.id });
  const { data: expenses, headers: expenseHeaders } = await owner(expenseHistory + expenseRange);
  const { data: summaryWithExpense } = await owner(companyFinance + expenseRange);
  assert.equal(expenseHeaders.get('cache-control'), 'no-store');
  assert.equal(summaryWithExpense.totals.expensesKopecks, 70000);
  assert.deepEqual(expenses.totals, { count: 2, amountKopecks: 70000 });
  assert.deepEqual(expenses.categoryTotals, {
    purchases: { count: 1, amountKopecks: 60000 }, other: { count: 1, amountKopecks: 10000 },
    payroll: { count: 0, amountKopecks: 0 },
  });
  assert.deepEqual(expenses.rows.map(({ branchId, name, occurredAt, amountKopecks }) =>
    [branchId, name, occurredAt, amountKopecks]).sort(),
  [[branch.id, branchExpense.name, branchExpense.createdAt, 10000],
    [branch.id, 'Закупка · ' + product.name, purchasedAt, 60000]].sort());
  const purchaseRow = expenses.rows.find(({ name }) => name === 'Закупка · ' + product.name);
  const expensePath = (expenseId) => companyFinance + '/expense-detail?' + new URLSearchParams({ branch: branch.id, expense: expenseId });
  const { data: expenseDetail, headers: expenseDetailHeaders } = await owner(expensePath(purchaseRow.expenseId));
  assert.equal(expenseDetailHeaders.get('cache-control'), 'no-store');
  assert.equal(expenseDetail.expense.source, 'inventory_receipt');
  assert.equal(purchaseRow.category, 'purchases');
  assert.deepEqual(purchaseRow.purchase, expenseDetail.expense.purchase);
  assert.deepEqual([expenseDetail.expense.purchase.productName, expenseDetail.expense.purchase.quantity,
    expenseDetail.expense.purchase.unitPriceKopecks, expenseDetail.expense.amountKopecks], [product.name, 2, 30000, 60000]);
  assert.equal((await owner(expensePath(branchExpense.id))).data.expense.purchase, null);
  const { data: purchasesOnly } = await owner(expenseHistory + expenseRange + '&category=purchases');
  assert.deepEqual(purchasesOnly.categoryTotals, expenses.categoryTotals);
  assert.deepEqual(purchasesOnly.totals, expenses.categoryTotals.purchases);
  assert.deepEqual(purchasesOnly.rows, [purchaseRow]);
  const { data: otherExpenses } = await owner(expenseHistory + expenseRange + '&category=other');
  assert.deepEqual(otherExpenses.totals, expenses.categoryTotals.other);
  assert.deepEqual(otherExpenses.rows.map(({ expenseId, category, purchase }) => [expenseId, category, purchase]),
    [[branchExpense.id, 'other', null]]);
  await owner(expenseHistory + expenseRange + '&category=salary', { status: 400 });
  assert.deepEqual((await manager(expensePath(purchaseRow.expenseId))).data, expenseDetail);
  await owner(expensePath(randomUUID()), { status: 404 });
  await publicApi(expenseHistory + expenseRange, { status: 401 });
  assert.deepEqual((await manager(expenseHistory + expenseRange)).data, expenses);
  await reception(expenseHistory + expenseRange, { status: 403 });
  await owner(expenseHistory, { method: 'POST', body: {}, status: 405 });
  const item = { name: product.name, kind: 'part', price: 1000, quantity: 1, stockWarehouseId: warehouseId, stockProductId: product.id };
  const reserved = await createOrder('А332АА777', [item]);
  assert.equal((await getState()).inventory.balances[0].reservedQuantity, 1);
  await deleteOrder(manager, workspace + '/orders/' + reserved.id, reserved);
  assert.equal((await getState()).inventory.balances[0].reservedQuantity, 0);
  const inWork = await createOrder('А333АА777', [item]);
  const inWorkPath = workspace + '/orders/' + inWork.id;
  await owner(inWorkPath, { method: 'PATCH', body: startWork });
  const { data: issued } = await owner(inWorkPath + '/stock-issue', { method: 'PATCH', body: { itemId: inWork.items[0].id } });
  const issuedDelete = (await deleteOrder(manager, inWorkPath, issued, 409)).data;
  assert.equal(issuedDelete.code, 'ORDER_DELETE_STOCK_ISSUED');
  assert.equal(issuedDelete.error, 'По наряду уже выданы материалы. Если они фактически вернулись на склад, отмените заказ перед удалением.');
  assert.deepEqual(issuedDelete.action, {
    field: 'stock', itemIds: [inWork.items[0].id],
    stockItems: [{ id: inWork.items[0].id, name: item.name, quantity: 1, unit: 'шт.',
      warehouseName: afterDelete.inventory.warehouses.find(({ id }) => id === warehouseId).name }],
  });
  await owner(inWorkPath, { method: 'PATCH', body: { enterprise: 'service', status: 'ready' } });
  const { data: deliveredWithStock } = await owner(inWorkPath, { method: 'PATCH', body: { enterprise: 'service', status: 'delivered' } });
  const staleDelete = (await deleteOrder(manager, inWorkPath, issued, 409)).data;
  assert.equal(staleDelete.code, 'ORDER_VERSION_CHANGED');
  assert.equal(staleDelete.action?.editAccess, undefined);
  const wrongPassword = (await deleteOrder(manager, inWorkPath, deliveredWithStock, 403, { password })).data;
  assert.equal(wrongPassword.action?.editAccess, undefined);
  const noPermission = (await deleteOrder(reception, inWorkPath, deliveredWithStock, 403)).data;
  assert.equal(noPermission.action?.editAccess, undefined);
  await reception(inWorkPath + '/edit-access', { method: 'POST', status: 403,
    body: { confirmed: true, expectedUpdatedAt: deliveredWithStock.updatedAt } });
  const closedDelete = (await deleteOrder(manager, inWorkPath, deliveredWithStock, 409)).data;
  assert.equal(closedDelete.code, 'ORDER_DELETE_STOCK_ISSUED');
  assert.match(closedDelete.error, /В сохранённой версии наряда/);
  const { editAccess, ...issuedAction } = closedDelete.action;
  assert.deepEqual(issuedAction, issuedDelete.action);
  assert.match(editAccess.editToken, /^[\da-f]{64}$/);
  assert.equal(editAccess.updatedAt, deliveredWithStock.updatedAt);
  const blockedState = await getState();
  assert.deepEqual(blockedState.orders.find(({ id }) => id === deliveredWithStock.id), deliveredWithStock);
  assert.deepEqual([blockedState.inventory.balances[0].quantity, blockedState.inventory.balances[0].reservedQuantity], [1, 0]);
  const correction = { enterprise: 'service', editToken: editAccess.editToken, expectedUpdatedAt: editAccess.updatedAt, items: [] };
  await owner(inWorkPath, { method: 'PATCH', body: correction, status: 403 });
  const { data: corrected } = await manager(inWorkPath, { method: 'PATCH', body: correction });
  assert.equal(corrected.status, 'delivered');
  assert.deepEqual(corrected.items, []);
  const finalState = await getState();
  assert.deepEqual([finalState.inventory.balances[0].quantity, finalState.inventory.balances[0].reservedQuantity], [2, 0]);
  assert.ok(finalState.inventory.movements.some(({ orderId, type }) => orderId === corrected.id && type === 'order_return'));

  const purchasedPart = { id: 'supplier-part', kind: 'part', name: 'Запчасть поставщика', price: 600, quantity: 1,
    procurementStatus: 'received', supplier: 'Внешний склад', costPrice: 300 };
  const received = await createOrder('А334АА777', [purchasedPart]);
  const receivedPath = workspace + '/orders/' + received.id;
  const receivedBlocked = (await deleteOrder(manager, receivedPath, received, 409)).data;
  assert.equal(receivedBlocked.code, 'ORDER_DELETE_PROCUREMENT_RECEIVED');
  assert.match(receivedBlocked.error, /фактически вернули поставщику.*статус закупки «Отменено»/);
  assert.deepEqual(receivedBlocked.action, { field: 'procurement', itemIds: [purchasedPart.id] });
  assert.deepEqual((await owner(receivedPath + '/current')).data, received);

  await owner(receivedPath, { method: 'PATCH', body: startWork });
  await owner(receivedPath, { method: 'PATCH', body: { enterprise: 'service', items: [{ ...purchasedPart, procurementStatus: 'issued' }] } });
  await owner(receivedPath, { method: 'PATCH', body: { enterprise: 'service', status: 'ready' } });
  const { data: deliveredPurchase } = await owner(receivedPath, { method: 'PATCH', body: { enterprise: 'service', status: 'delivered' } });
  const badPassword = (await deleteOrder(manager, receivedPath, deliveredPurchase, 403, { password })).data;
  assert.equal(badPassword.action?.editAccess, undefined);
  const deliveredBlocked = (await deleteOrder(manager, receivedPath, deliveredPurchase, 409)).data;
  assert.equal(deliveredBlocked.code, 'ORDER_DELETE_PROCUREMENT_RECEIVED');
  assert.equal(deliveredBlocked.error, receivedBlocked.error);
  assert.equal(deliveredBlocked.action.field, 'procurement');
  assert.deepEqual(deliveredBlocked.action.itemIds, [purchasedPart.id]);
  assert.equal(deliveredBlocked.action.editAccess.updatedAt, deliveredPurchase.updatedAt);
  assert.deepEqual((await owner(receivedPath + '/current')).data, deliveredPurchase);

  const adjustment = { enterprise: 'service', editToken: deliveredBlocked.action.editAccess.editToken,
    expectedUpdatedAt: deliveredBlocked.action.editAccess.updatedAt, items: [{ ...purchasedPart, procurementStatus: 'cancelled' }] };
  await owner(receivedPath, { method: 'PATCH', body: adjustment, status: 403 });
  const { data: cancelledPurchase } = await manager(receivedPath, { method: 'PATCH', body: adjustment });
  assert.equal(cancelledPurchase.status, 'delivered');
  assert.equal(cancelledPurchase.items[0].procurementStatus, 'cancelled');
  await deleteOrder(manager, receivedPath, cancelledPurchase);
  await owner(receivedPath + '/current', { status: 404 });
  const entries = (await getState()).inventory.procurements.filter(({ orderId }) => orderId === received.id);
  assert.deepEqual(entries.map(({ status }) => status), ['cancelled', 'issued', 'received']);
});

test('company owner alone records manager schedules and confirmed payroll in Team', { timeout: 20_000 }, async (t) => {
  const as = await startServer(t);
  const guest = as();
  const platform = as((await guest('/api/platform/login', { method: 'POST', body: { email, password } })).cookie);
  const { data: company } = await platform('/api/platform/companies', { method: 'POST', status: 201,
    body: { name: 'График управляющего', slug: 'team-schedule' } });
  const adminPath = `/api/platform/companies/${company.id}`;
  const base = `/api/t/${company.slug}`;
  const { data: [service] } = await platform(adminPath + '/branches');
  const makeBranch = async (enterprise) => (await platform(adminPath + '/branches', { method: 'POST', body: { name: enterprise, enterprise } })).data;
  const wash = await makeBranch('wash');
  const detail = await makeBranch('detailing');
  const { data: { plan } } = await platform('/api/platform/plans', { method: 'POST', body: {
    code: 'team-schedule', name: 'График', amountKopecks: 25000, includedLocations: 3, includedUsers: 4,
  } });
  await platform('/api/platform/subscriptions', { method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 } });
  async function account(role, branchIds) {
    const { data: invite } = await platform(adminPath + '/invitations', { method: 'POST', status: 201,
      body: { email: `${role}@team-schedule.example`, role, branchIds } });
    const { cookie, data: { user } } = await guest('/api/tenant/invitations/accept', { method: 'POST',
      body: { token: invite.link.split('#')[1], email: invite.email, password } });
    return { api: as(cookie), memberId: user.id };
  }
  const { api: owner } = await account('owner', []);
  const { api: manager, memberId } = await account('manager', [service.id, wash.id, detail.id]);
  const { api: admin, memberId: adminId } = await account('administrator', [service.id]);
  const branchPath = (branch) => `${base}/b/${branch.id}`;
  const makeCard = async (branch, name) => (await owner(branchPath(branch) + '/catalog/employees', { method: 'POST', status: 201,
    body: { enterprise: branch.enterprise, name } })).data;
  const serviceCard = await makeCard(service, 'Первый управляющий');
  const washCard = await makeCard(wash, 'Управляющий мойки');
  const detailCard = await makeCard(detail, 'Управляющий детейлинга');
  const adminCard = await makeCard(service, 'Администратор');
  const raw = branchPath(service) + '/employee-shifts';
  const { data: oldShift } = await owner(raw, { method: 'POST', status: 201, body: { employeeId: serviceCard.id,
    startsAt: '2026-01-05T22:00:00+03:00', endsAt: '2026-01-06T00:30:00+03:00', note: 'Существующая смена' } });
  const link = (member, links) => owner(base + '/members/' + member, { method: 'PATCH', body: { employeeLinks: links } });
  await link(memberId, { [service.id]: serviceCard.id, [wash.id]: washCard.id, [detail.id]: detailCard.id });
  await link(adminId, { [service.id]: adminCard.id });
  const month = { from: '2026-01-01', to: '2026-01-31' };
  const route = base + '/staff-schedule';
  const form = (branch, employee) => ({ memberId, branchId: branch.id, employeeId: employee.id });
  const serviceForm = form(service, serviceCard);
  const washForm = form(wash, washCard);
  const detailForm = form(detail, detailCard);
  const url = (selection, period = month) => route + '?' + new URLSearchParams({ memberId: selection.memberId, branchId: selection.branchId, ...period });
  const read = async (selection, period = month) => (await owner(url(selection, period))).data;
  const submit = async (selection, fields, status = 200, period = month) => (await owner(route + '?' + new URLSearchParams(period), {
    method: 'POST', body: { ...selection, ...fields }, status,
  })).data;
  const version = (shift) => ({ shiftId: shift.id, expectedStartsAt: shift.startsAt, expectedEndsAt: shift.endsAt });
  await guest(url(serviceForm), { status: 401 });
  await manager(url(serviceForm), { status: 404 });
  await admin(url(serviceForm), { status: 403 });
  await owner(url({ ...serviceForm, memberId: adminId }), { status: 404 });
  await submit({ ...washForm, employeeId: serviceCard.id }, { action: 'confirm', ...version(oldShift) }, 404);
  assert.deepEqual((await read(serviceForm)).shifts, [{ id: oldShift.id, startsAt: oldShift.startsAt, endsAt: oldShift.endsAt,
    note: oldShift.note, status: 'scheduled' }]);
  await manager(raw, { method: 'POST', status: 403, body: { employeeId: serviceCard.id,
    startsAt: '2026-01-07T09:00+03:00', endsAt: '2026-01-07T12:00+03:00' } });
  await owner(`${raw}/${oldShift.id}`, { method: 'DELETE', status: 403 });
  await manager(raw, { method: 'POST', status: 201, body: { employeeId: adminCard.id,
    startsAt: '2026-01-07T09:00+03:00', endsAt: '2026-01-07T12:00+03:00' } });

  const setRules = async (selection, name, rules) => (await owner(base + '/staff-motivation', { method: 'POST', status: 201,
    body: { ...selection, expectedMotivationId: null, schemeId: null, expectedSchemeRevision: null, name, rules } })).data;
  await setRules(serviceForm, 'Часы и премии', [
    { type: 'fixed', basis: 'hour', trigger: 'confirmed', amount: 400 },
    { type: 'fixed', basis: 'bonus', trigger: 'confirmed', amount: 500 },
  ]);
  const rules = (await read(serviceForm)).rules;
  const hour = rules.find(({ basis }) => basis === 'hour');
  const bonus = rules.find(({ basis }) => basis === 'bonus');
  const confirm = { action: 'confirm', ...version(oldShift), ruleId: hour.id, rate: hour.amount };
  await submit(serviceForm, { ...confirm, rate: 401 }, 409);
  const [worked, retry] = await Promise.all([submit(serviceForm, confirm), submit(serviceForm, confirm)]);
  assert.deepEqual(worked, retry);
  const [confirmed] = worked.shifts;
  assert.equal(confirmed.status, 'worked');
  assert.deepEqual([confirmed.accrual.quantity, confirmed.accrual.amount, confirmed.accrual.stamp], [2.5, 1000, oldShift.startsAt]);
  await submit(serviceForm, { ...confirm, ruleId: bonus.id, rate: bonus.amount }, 409);
  assert.equal((await submit(serviceForm, { action: 'cancel', ...version(oldShift) }, 409)).code, 'STAFF_SHIFT_ALREADY_WORKED');
  const award = { action: 'accrual', ruleId: bonus.id, rate: bonus.amount, quantity: 1, requestId: randomUUID() };
  await submit(serviceForm, award);
  await submit(serviceForm, award);
  const { data: serviceState } = await owner(branchPath(service) + '/state');
  assert.deepEqual(serviceState.employeeMotivationAccruals.map(({ amount }) => amount).sort((a, b) => a - b), [500, 1000]);
  assert.deepEqual(serviceState.employeePayouts, []);
  const { data: finance } = await owner(base + '/finance?' + new URLSearchParams({ ...month, branch: service.id }));
  assert.equal(finance.totals.payrollAccrualsKopecks, 100000);

  const minuteDay = { from: '2026-01-08', to: '2026-01-08' };
  const [minuteShift] = (await submit(serviceForm, { action: 'schedule', startsAt: '2026-01-08T09:00',
    endsAt: '2026-01-08T09:01' }, 200, minuteDay)).shifts;
  const minuteConfirmation = { action: 'confirm', ...version(minuteShift), ruleId: hour.id, rate: hour.amount };
  const { shifts: [minuteWork] } = await submit(serviceForm, minuteConfirmation, 200, minuteDay);
  assert.equal(minuteWork.accrual.amount, 6.67);
  assert.match(minuteWork.accrual.note, /Фактическая длительность: 1 мин$/);
  assert.deepEqual((await submit(serviceForm, minuteConfirmation, 200, minuteDay)).shifts, [minuteWork]);
  const minuteFilters = new URLSearchParams({ ...minuteDay, branch: service.id, employee: `member:${memberId}` });
  const { data: minuteJournal } = await owner(base + '/finance/accruals?' + minuteFilters);
  assert.deepEqual(minuteJournal.totals, { count: 1, amountKopecks: 667 });
  assert.equal(minuteJournal.rows[0].note, minuteWork.accrual.note);
  const { data: minuteFinance } = await owner(base + '/finance?' + minuteFilters);
  assert.equal(minuteFinance.totals.payrollAccrualsKopecks, 667);
  assert.equal(minuteFinance.totals.payrollPayoutsKopecks, 0);

  await setRules(washForm, 'За смену на мойке', [{ type: 'fixed', basis: 'shift', trigger: 'confirmed', amount: 2000 }]);
  const washShift = (await submit(washForm, { action: 'schedule', startsAt: '2026-01-07T09:00', endsAt: '2026-01-07T18:00' })).shifts[0];
  const washRule = (await read(washForm)).rules[0];
  const washConfirm = { action: 'confirm', ...version(washShift), ruleId: washRule.id, rate: washRule.amount };
  const db = new DatabaseSync(join(as.dataDirectory, 'workspaces', company.id, `${wash.id}.sqlite`));
  try {
    db.exec(`CREATE TRIGGER fixture_fail_team_schedule BEFORE INSERT ON service_team_shift_records
      BEGIN SELECT RAISE(ABORT, 'fixture confirmation failure'); END`);
    await submit(washForm, washConfirm, 500);
    assert.equal((await read(washForm)).shifts[0].status, 'scheduled');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM wash_staff_accruals').get().count, 0);
    db.exec('DROP TRIGGER fixture_fail_team_schedule');
  } finally { db.close(); }
  const confirmedWash = (await submit(washForm, washConfirm)).shifts[0];
  assert.deepEqual([confirmedWash.accrual.quantity, confirmedWash.accrual.amount], [1, 2000]);

  const future = { from: '2099-12-01', to: '2099-12-31' };
  const range = { action: 'schedule-range', startDate: '2099-12-07', endDate: '2099-12-08', weekdays: [1, 2, 3, 4, 5, 6, 7],
    startTime: '22:00', endTime: '06:00' };
  const created = await submit(detailForm, range, 200, future);
  assert.deepEqual((await submit(detailForm, range, 200, future)).shifts, created.shifts);
  const [planned] = created.shifts;
  assert.deepEqual([planned.startsAt, planned.endsAt], ['2099-12-07T19:00:00.000Z', '2099-12-08T03:00:00.000Z']);
  assert.equal((await submit(detailForm, { action: 'confirm', ...version(planned) }, 409, future)).code, 'STAFF_SHIFT_NOT_FINISHED');
  const updated = (await submit(detailForm, { action: 'update', ...version(planned), startsAt: '2099-12-07T21:00', endsAt: '2099-12-08T06:00' }, 200, future)).shifts[0];
  assert.equal((await submit(detailForm, { action: 'cancel', ...version(planned) }, 409, future)).code, 'STAFF_SHIFT_CHANGED');
  const cancellation = { action: 'cancel', ...version(updated) };
  await submit(detailForm, cancellation, 200, future);
  assert.equal((await submit(detailForm, cancellation, 200, future)).shifts.length, 1);

  await link(adminId, { [service.id]: serviceCard.id });
  await owner(url(serviceForm), { status: 409 });
  await submit(serviceForm, confirm, 409);
});

test('branch motivation grants managers their subordinates and keeps administrators read-only across all branch types', { timeout: 20_000 }, async (t) => {
  const as = await startServer(t);
  const guest = as();
  const platform = as((await guest('/api/platform/login', { method: 'POST', body: { email, password } })).cookie);
  const { data: company } = await platform('/api/platform/companies', { method: 'POST', status: 201,
    body: { name: 'Мотивация филиала', slug: 'branch-motivation' } });
  const companyApi = `/api/platform/companies/${company.id}`;
  const base = `/api/t/${company.slug}`;
  const { data: [service] } = await platform(companyApi + '/branches');
  const branch = async (enterprise) => (await platform(companyApi + '/branches', { method: 'POST',
    body: { enterprise, name: enterprise } })).data;
  const wash = await branch('wash');
  const detailing = await branch('detailing');
  const branches = [service, wash, detailing];
  const { data: { plan } } = await platform('/api/platform/plans', { method: 'POST', body: {
    code: company.slug, name: 'Мотивация', amountKopecks: 25000, includedLocations: 3, includedUsers: 10,
  } });
  await platform('/api/platform/subscriptions', { method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 } });

  async function account(role, suffix, branchIds) {
    const { data: invite } = await platform(companyApi + '/invitations', { method: 'POST', status: 201,
      body: { email: `${role}-${suffix}@branch-motivation.example`, role, branchIds } });
    const { cookie, data: { user } } = await guest('/api/tenant/invitations/accept', { method: 'POST',
      body: { token: invite.link.split('#')[1], email: invite.email, password } });
    return { api: as(cookie), memberId: user.id };
  }
  const { api: owner } = await account('owner', 'all', []);
  const { api: manager, memberId: managerId } = await account('manager', 'all', branches.map(({ id }) => id));
  const { api: receptionist } = await account('receptionist', 'single', [service.id]);
  const assignCard = (memberId, links) => owner(`${base}/members/${memberId}`, { method: 'PATCH', body: { employeeLinks: links } });
  const rule = { type: 'fixed', basis: 'bonus', trigger: 'confirmed', amount: 800 };
  const managers = {};
  const fixtures = [];

  for (const target of branches) {
    const prefix = `${base}/b/${target.id}`;
    const path = prefix + '/staff-motivation';
    const enterprise = target.enterprise === 'wash' ? 'wash' : 'service';
    const { api: admin, memberId } = await account('administrator', target.enterprise, [target.id]);
    const createScheme = async (name) => (await owner(prefix + '/staff-groups', { method: 'POST', status: 201,
      body: { enterprise, kind: 'motivation', name, rules: [rule] } })).data;
    const createCard = async (name, position, motivationId) => (await owner(prefix + '/catalog/employees', { method: 'POST', status: 201,
      body: { enterprise, name, position, motivationId } })).data;
    const protectedScheme = await createScheme('Защищённая схема');
    const ordinaryScheme = await createScheme('Схема мастеров');
    const administrativeScheme = await createScheme('Схема администраторов');
    const linkedManager = await createCard('Управляющий со старой должностью', 'Мастер', protectedScheme.id);
    const self = await createCard('Своя карточка администратора', 'Мастер', administrativeScheme.id);
    const titledAdmin = await createCard('Другой администратор', 'Администратор', administrativeScheme.id);
    const ordinaryShared = await createCard('Мастер с общей схемой', 'Мастер', administrativeScheme.id);
    const ordinary = await createCard('Мастер с рабочей схемой', 'Мастер', ordinaryScheme.id);
    const another = await createCard('Мастер-приёмщик', 'Мастер-приёмщик', ordinaryScheme.id);
    managers[target.id] = linkedManager.id;

    await guest(path, { status: 401 });
    await admin(path, { status: 403 });
    await admin(path, { method: 'PATCH', status: 403, body: {
      employeeId: ordinary.id, motivationId: null, expectedMotivationId: ordinaryScheme.id,
    } });
    await assignCard(memberId, { [target.id]: self.id });
    fixtures.push({ prefix, path, enterprise, admin, linkedManager, self, titledAdmin, ordinary, another, ordinaryShared, protectedScheme,
      ordinaryScheme, administrativeScheme });
  }
  await assignCard(managerId, managers);
  await receptionist(fixtures[0].path, { status: 403 });
  await fixtures[0].admin(fixtures[1].path, { status: 404 });

  for (const fixture of fixtures) {
    const { prefix, path, enterprise, admin, linkedManager, self, titledAdmin, ordinary, another, ordinaryShared, protectedScheme,
      ordinaryScheme, administrativeScheme } = fixture;
    await admin(path, { status: 403 });
    const { data: initial } = await manager(path);
    assert.equal(initial.canWrite, true);
    assert.equal(initial.needsOwnCard, false);
    assert.deepEqual(initial.employees.map(({ id }) => id).sort(), [self.id, titledAdmin.id, ordinaryShared.id, ordinary.id, another.id].sort());
    const sharedWithAdministrator = initial.schemes.find(({ id }) => id === administrativeScheme.id);
    assert.deepEqual(initial.schemes.map(({ id }) => id).sort(), [ordinaryScheme.id, administrativeScheme.id].sort());
    assert.equal(sharedWithAdministrator.assignmentCount, 2);
    assert.equal(sharedWithAdministrator.rules[0].amount, rule.amount);
    assert.equal(JSON.stringify(initial).includes(linkedManager.id), false);
    assert.equal(JSON.stringify(initial).includes(linkedManager.name), false);
    assert.deepEqual(Object.keys(initial.employees[0]).sort(), ['id', 'motivationId', 'name', 'position']);
    assert.equal(initial.employees.find(({ id }) => id === ordinaryShared.id).motivationId, administrativeScheme.id);

    await admin(prefix + '/catalog/employees/' + ordinary.id, { method: 'PATCH', status: 403, body: { motivationId: null } });
    await admin(prefix + '/employee-shifts', { method: 'POST', status: 403, body: { employeeId: ordinary.id } });
    await admin(prefix + '/employee-payouts', { method: 'POST', status: 403, body: { employeeId: ordinary.id } });
    await manager(path, { method: 'PATCH', status: 403, body: {
      employeeId: linkedManager.id, expectedMotivationId: protectedScheme.id, motivationId: null,
    } });

    const { data: copied } = await manager(path, { method: 'POST', status: 201, body: {
      employeeId: ordinary.id, expectedMotivationId: ordinaryScheme.id, schemeId: ordinaryScheme.id,
      expectedSchemeRevision: initial.schemes.find(({ id }) => id === ordinaryScheme.id).revision,
      name: 'Личная схема мастера', rules: [{ ...ordinaryScheme.rules[0], amount: 950 }],
    } });
    assert.equal(copied.copied, true);
    assert.equal(copied.employees.find(({ id }) => id === another.id).motivationId, ordinaryScheme.id);
    assert.equal(copied.schemes.find(({ name }) => name === 'Личная схема мастера').rules[0].amount, 950);

    const { data: originalAccrual } = await owner(prefix + '/employee-payouts/accruals', { method: 'POST', status: 201, body: {
      enterprise, employeeId: self.id, ruleId: administrativeScheme.rules[0].id, quantity: 1, rate: rule.amount, requestId: randomUUID(),
    } });
    const edit = { employeeId: ordinaryShared.id, expectedMotivationId: administrativeScheme.id, schemeId: administrativeScheme.id,
      expectedSchemeRevision: sharedWithAdministrator.revision, name: 'Личная схема от управляющего',
      rules: [{ ...administrativeScheme.rules[0], amount: 1350 }] };
    await admin(path, { method: 'POST', status: 403, body: edit });
    await manager(path, { method: 'POST', status: 409, body: { ...edit, expectedSchemeRevision: '0'.repeat(64) } });
    const { data: assigned } = await manager(path, { method: 'POST', status: 201, body: edit });
    assert.equal(assigned.copied, true);
    const copiedId = assigned.employees.find(({ id }) => id === ordinaryShared.id).motivationId;
    assert.notEqual(copiedId, administrativeScheme.id);
    assert.equal(assigned.schemes.find(({ id }) => id === copiedId).rules[0].amount, 1350);
    assert.equal(assigned.schemes.some(({ id }) => id === administrativeScheme.id), true);
    const { data: afterCopy } = await owner(prefix + '/state');
    for (const employee of [self, titledAdmin]) {
      assert.equal(afterCopy.employees.find(({ id }) => id === employee.id).motivationId, administrativeScheme.id);
    }
    assert.deepEqual(afterCopy.staffGroups.find(({ id }) => id === administrativeScheme.id).rules, administrativeScheme.rules);
    assert.deepEqual(afterCopy.employeeMotivationAccruals.find(({ id }) => id === originalAccrual.id), originalAccrual);
    await manager(path, { method: 'PATCH', status: 409, body: {
      employeeId: ordinaryShared.id, expectedMotivationId: administrativeScheme.id, motivationId: null,
    } });
    const { data: reassigned } = await manager(path, { method: 'PATCH', body: {
      employeeId: self.id, expectedMotivationId: administrativeScheme.id, motivationId: ordinaryScheme.id,
    } });
    assert.equal(reassigned.employees.find(({ id }) => id === self.id).motivationId, ordinaryScheme.id);
    const { data: finalOrdinary } = await manager(path);
    assert.equal(finalOrdinary.schemes.find(({ id }) => id === ordinaryScheme.id).assignmentCount, 2);
    assert.equal((await owner(prefix + '/state')).data.employees.find(({ id }) => id === linkedManager.id).motivationId, protectedScheme.id);
  }
});
