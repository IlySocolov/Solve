import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const oldSafari = 'Mozilla/5.0 (iPad; CPU OS 9_3_5 like Mac OS X) AppleWebKit/601.1.46 Version/9.0 Mobile/13G36 Safari/601.1';
const password = 'Local compatibility test password';
const adminEmail = 'admin@lite.example.test';
const ownerEmail = 'owner@lite.example.test';

function htmlField(html, field) {
  const value = new RegExp(`<input[^>]*name="${field}"[^>]*value="([^"]*)"`).exec(html)?.[1];
  assert.ok(value, `Expected HTML field ${field}`);
  return value;
}

test('classic iPad login shares live tenant and wash-order contracts and preserves request protections', { timeout: 25_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'solve-lite-test-'));
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: { ...process.env, PORT: '0', CRM_MODE: 'local', CRM_PUBLIC_ORIGIN: '', CRM_DATA_DIR: directory,
      CRM_PLATFORM_DB_PATH: join(directory, 'platform.sqlite'), CRM_DB_PATH: join(directory, 'legacy.sqlite'),
      CRM_PLATFORM_ADMIN_EMAIL: adminEmail, CRM_PLATFORM_ADMIN_PASSWORD: password, CRM_PLATFORM_ADMIN_TOTP_SECRET: '',
      CRM_PLATFORM_TOTP_KEY: '', CRM_PLATFORM_REQUIRE_TOTP: '0', CRM_PLATFORM_TOTP_ENABLED: '0', CRM_SMTP_HOST: '',
      CRM_PUSH_VAPID_PUBLIC_KEY: '', CRM_PUSH_VAPID_PRIVATE_KEY: '', CRM_BACKUP_DIR: '', CRM_DADATA_TOKEN: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = once(child, 'close');
  t.after(async () => { child.kill(); await stop; await rm(directory, { recursive: true, force: true }); });
  let diagnostics = '';
  child.stderr.setEncoding('utf8').on('data', (text) => { diagnostics += text; });
  const origin = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => reject(new Error(`Server stopped (${code}). ${diagnostics}`)));
    child.stdout.setEncoding('utf8').on('data', (text) => {
      const address = /http:\/\/127\.0\.0\.1:\d+/.exec(text)?.[0];
      if (address) resolve(address);
    });
  });
  const cookies = new Map();
  async function request(path, { method = 'GET', body, status = 200, classic = false, explicitCookie } = {}) {
    const form = body instanceof URLSearchParams;
    const cookie = explicitCookie ?? (classic ? [...cookies].map(([key, value]) => `${key}=${value}`).join('; ') : '');
    const response = await fetch(origin + path, { method, redirect: 'manual', signal: AbortSignal.timeout(7000), headers: {
      ...(cookie && { Cookie: cookie }), ...(classic && { 'User-Agent': oldSafari }),
      ...(body && !form && { 'Content-Type': 'application/json' }),
    }, body: body === undefined ? undefined : form ? body : JSON.stringify(body) });
    if (classic) {
      for (const header of response.headers.getSetCookie()) {
        const [key, value] = header.split(';')[0].split('=');
        if (value) cookies.set(key, value);
        else cookies.delete(key);
      }
    }
    const text = await response.text();
    assert.equal(response.status, status, `${method} ${path}: ${text.slice(0, 1700)} ${diagnostics}`);
    return { text, response, data: response.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : null };
  }
  const adminLogin = await request('/api/platform/login', { method: 'POST', body: { email: adminEmail, password } });
  const adminCookie = adminLogin.response.headers.getSetCookie()[0].split(';')[0];
  const admin = (path, options) => request(path, { ...options, explicitCookie: adminCookie });
  const send = (path, form, status) => request(path, { method: 'POST', body: new URLSearchParams(form), status, classic: true });
  const { data: company } = await admin('/api/platform/companies', { method: 'POST', status: 201,
    body: { name: 'Учебная автомойка', slug: 'lite-wash', firstBranchEnterprise: 'wash' } });
  const companyApi = '/api/platform/companies/' + company.id;
  const { data: [branch] } = await admin(companyApi + '/branches');
  const { data: { plan } } = await admin('/api/platform/plans', { method: 'POST', body: { code: 'lite', name: 'Учебный', amountKopecks: 25000 } });
  await admin('/api/platform/subscriptions', { method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 } });
  const { data: invite } = await admin(companyApi + '/invitations', { method: 'POST', status: 201, body: { role: 'owner', email: ownerEmail } });
  const ownerLogin = await request('/api/tenant/invitations/accept', { method: 'POST', body: { email: ownerEmail, password, token: invite.link.split('#')[1] } });
  const ownerCookie = ownerLogin.response.headers.getSetCookie()[0].split(';')[0];
  const api = `/api/t/${company.slug}/b/${branch.id}`;
  const owner = (path, options) => request(path, { ...options, explicitCookie: ownerCookie });
  const { data: { boxes: [bay] } } = await admin(`${companyApi}/branches/${branch.id}/boxes`, { method: 'PUT', body: { boxes: [{ name: 'Бокс 1' }] } });
  let category;
  if (existsSync(new URL('./wash-setup.mjs', import.meta.url))) {
    const { data: initial } = await owner(`${api}/state`);
    const { data } = await owner(`${api}/catalog/wash-setup`, { method: 'PATCH', body: {
      enterprise: 'wash', action: 'class-add', version: initial.washSetup.version, name: 'Легковой',
    } });
    [category] = data.vehicleCategories;
  } else {
    ({ data: category } = await owner(`${api}/catalog/vehicle-categories`, { method: 'POST', status: 201,
      body: { enterprise: 'wash', type: 'sedan', name: 'Легковой' } }));
  }
  const { data: service } = await owner(`${api}/catalog/services`, { method: 'POST', status: 201,
    body: { enterprise: 'wash', name: 'Мойка кузова', vehicleCategoryId: category.id, price: 600, duration: 20 } });
  const { data: employee } = await owner(`${api}/catalog/employees`, { method: 'POST', status: 201,
    body: { enterprise: 'wash', name: 'Алексей', position: 'Мастер', phone: '+79995550001' } });

  const workspace = `/lite/t/${company.slug}/b/${branch.id}`;
  const auto = await request('/login', { classic: true, status: 302 });
  assert.equal(auto.response.headers.get('location'), '/lite');
  const anonymous = await request(workspace, { classic: true, status: 302 });
  const login = await request(anonymous.response.headers.get('location'), { classic: true });
  assert.match(login.text, /Вход в сервис SOLVE/);
  assert.doesNotMatch(login.text, /<script/i);
  const csrf = htmlField(login.text, 'csrf');
  const returnTo = htmlField(login.text, 'returnTo');
  assert.equal(returnTo, workspace);
  await send('/lite/login', { email: ownerEmail, password, returnTo }, 403);
  const entered = await send('/lite/login', { csrf, email: ownerEmail, password, returnTo }, 303);
  assert.equal(entered.response.headers.get('location'), workspace);
  await request(`/lite/t/${company.slug}/b/00000000-0000-4000-8000-000000000001`, { classic: true, status: 404 });

  const page = await request(`${workspace}/new`, { classic: true });
  const form = { csrf: htmlField(page.text, 'csrf'), submission: htmlField(page.text, 'submission'), plate: 'А123АА777',
    serviceChoice: `${category.id}:${service.id}` };
  await send(`${workspace}/orders`, form, 303);
  await send(`${workspace}/orders`, form, 303);
  const { data: state } = await owner(`${api}/state`);
  assert.equal(state.orders.length, 1);
  const [order] = state.orders;
  assert.equal(order.status, 'queued');
  const schedule = await request(workspace, { classic: true });
  assert.match(schedule.text, /А123АА777/);
  assert.match(schedule.text, /Начать работу/);
  const statusForm = { csrf: htmlField(schedule.text, 'csrf'), status: 'in_progress', expectedUpdatedAt: order.updatedAt,
    bayId: bay.id, employeeId: employee.id };
  const statusPath = `${workspace}/orders/${order.id}/status`;
  await send(statusPath, statusForm, 303);
  await send(statusPath, statusForm, 409);
  const { data: { orders: [started] } } = await owner(`${api}/state`);
  assert.equal(started.status, 'in_progress');
  await send(statusPath, { ...statusForm, status: 'ready', expectedUpdatedAt: started.updatedAt }, 303);
  const { data: { orders: [ready] } } = await owner(`${api}/state`);
  assert.equal(ready.status, 'ready');
  await send('/lite/logout', { csrf: statusForm.csrf }, 303);
  await request(workspace, { classic: true, status: 302 });

  const { data: serviceBranch } = await admin(companyApi + '/branches', {
    method: 'POST', body: { name: 'Автосервис', enterprise: 'service' },
  });
  const { data: receptionistInvite } = await admin(companyApi + '/invitations', { method: 'POST', status: 201,
    body: { role: 'receptionist', email: 'reception@lite.example.test', name: 'Приёмщик', branchIds: [serviceBranch.id] } });
  const receptionistLogin = await request('/api/tenant/invitations/accept', { method: 'POST',
    body: { email: receptionistInvite.email, password, token: receptionistInvite.link.split('#')[1] } });
  const receptionistCookie = receptionistLogin.response.headers.getSetCookie()[0].split(';')[0];
  const receptionist = (path, status) => request(path, { status, classic: true, explicitCookie: receptionistCookie });
  const receptionistApi = `/api/t/${company.slug}/b/${serviceBranch.id}`;
  await receptionist(receptionistApi + '/state', 200);
  await receptionist(receptionistApi + '/messengers', 403);
  await receptionist(workspace, 404);
  for (const section of ['dashboard', 'marketing', 'messengers', 'inventory', 'employees', 'finance', 'settings']) {
    await receptionist(`/lite/t/${company.slug}/b/${serviceBranch.id}/${section}`, 404);
  }
});
