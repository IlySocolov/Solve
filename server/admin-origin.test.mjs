import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { WASH_STAFF_ORIGIN as staffOrigin, WASH_STAFF_RESOLVE_PATH, washStaffBranchCode, washStaffPath } from '../shared/wash-staff-route.mjs';
import { hashPassword } from './platform-identity.mjs';

const publicOrigin = 'https://main.brand.test';
const loginOrigin = 'https://login.brand.test';
const adminOrigin = 'https://solve.brand.test';
const adminEmail = 'admin@admin-origin.test';
const password = 'Integration fixture passphrase only';
const prefix = 'solve-admin-origin-';
const landing = '<!doctype html><title>SOLVE public site</title>';
const app = '<!doctype html><title>SOLVE app shell</title>';

async function startServer(t) {
  const tmp = resolve(tmpdir());
  const directory = await mkdtemp(join(tmp, prefix));
  let child, closed;
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
    assert.equal(dirname(directory), tmp);
    assert.ok(basename(directory).startsWith(prefix));
    await rm(directory, { recursive: true, force: true });
  });
  const frontend = join(directory, 'frontend');
  await mkdir(join(frontend, 'solve-site'), { recursive: true });
  await Promise.all([
    writeFile(join(frontend, 'index.html'), app),
    writeFile(join(frontend, 'solve-site', 'index.html'), landing),
  ]);

  child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: {
      ...process.env,
      PORT: '0',
      CRM_MODE: 'saas',
      CRM_PUBLIC_ORIGIN: publicOrigin,
      CRM_LOGIN_ORIGIN: loginOrigin,
      CRM_ADMIN_ORIGIN: adminOrigin,
      CRM_DEPLOY_SLOT: '',
      CRM_BACKGROUND_LEADER_FILE: '',
      CRM_DATA_DIR: directory,
      CRM_PLATFORM_DB_PATH: join(directory, 'platform.sqlite'),
      CRM_BACKUP_DIR: '',
      CRM_FRONTEND_DIR: frontend,
      CRM_PLATFORM_ADMIN_EMAIL: adminEmail,
      CRM_PLATFORM_ADMIN_PASSWORD: password,
      CRM_PLATFORM_TOTP_ENABLED: '0',
      CRM_PLATFORM_ADMIN_TOTP_SECRET: '',
      CRM_PLATFORM_TOTP_KEY: '',
      CRM_SMTP_HOST: '',
      CRM_TENANT_INVITE_SMTP_HOST: '',
      CRM_CALLBACK_EMAIL: '',
      CRM_PUSH_VAPID_PUBLIC_KEY: '',
      CRM_PUSH_VAPID_PRIVATE_KEY: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  closed = once(child, 'close').catch(() => {});
  let diagnostics = '';
  child.stderr.setEncoding('utf8').on('data', (data) => { diagnostics += data; });
  const port = await new Promise((ready, fail) => {
    const expires = setTimeout(() => fail(new Error(`Server startup timed out. ${diagnostics}`)), 10_000);
    let stdout = '';
    child.once('close', (code) => {
      clearTimeout(expires);
      fail(new Error(`Server exited (${code}). ${diagnostics}`));
    });
    child.once('error', fail);
    child.stdout.setEncoding('utf8').on('data', (data) => {
      stdout += data;
      const active = /http:\/\/127\.0\.0\.1:(\d+)/.exec(stdout);
      if (!active) return;
      clearTimeout(expires);
      ready(Number(active[1]));
    });
  });

  async function call(site, path, { method = 'GET', body, status = 200, cookie, origin = site, fetchSite = 'same-origin' } = {}) {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const response = await new Promise((ready, fail) => {
      const req = request({ hostname: '127.0.0.1', port, path, method, headers: {
        Host: new URL(site).host,
        ...(cookie && { Cookie: cookie }),
        ...(payload !== undefined && {
          Origin: origin,
          'Sec-Fetch-Site': fetchSite,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        }),
      } }, (res) => {
        let text = '';
        res.setEncoding('utf8').on('data', (data) => { text += data; });
        res.once('error', fail);
        res.once('end', () => ready({ status: res.statusCode, headers: res.headers, text }));
      });
      req.setTimeout(6_000, () => req.destroy(new Error(`Request timed out. ${diagnostics}`)));
      req.once('error', fail);
      req.end(payload);
    });
    const expected = Array.isArray(status) ? status : [status];
    assert.ok(expected.includes(response.status), `${method} ${site}${path}: expected ${expected.join(' or ')}, received ${response.status}`);
    const data = response.headers['content-type']?.includes('application/json') ? JSON.parse(response.text) : response.text;
    return { data, location: response.headers.location, setCookie: response.headers['set-cookie']?.[0],
      cacheControl: response.headers['cache-control'],
      permissionsPolicy: response.headers['permissions-policy'] };
  }

  return Object.assign(call, { directory });
}

test('the staff host serves only staff entry points and leaves the old login origin available', { timeout: 20_000 }, async (t) => {
  const call = await startServer(t);
  const branch = washStaffPath('aaaabbbb-cccc-4ddd-8eee-ffffffffff00');
  assert.match((await call(staffOrigin, '/')).data, /SOLVE app shell/);
  assert.match((await call(staffOrigin, branch)).data, /SOLVE app shell/);
  assert.match((await call(loginOrigin, branch)).data, /SOLVE app shell/);
  assert.equal((await call(publicOrigin, branch, { status: 302 })).location, loginOrigin + branch);
  for (const path of ['/login', '/admin', '/t/company', '/api/tenant/session', '/api/platform/session']) {
    await call(staffOrigin, path, { status: 404 });
  }
  await call(staffOrigin, WASH_STAFF_RESOLVE_PATH, { status: 405 });
  await call(staffOrigin, WASH_STAFF_RESOLVE_PATH, { method: 'POST', body: { code: 'bad' }, status: 400 });
  await call(staffOrigin, WASH_STAFF_RESOLVE_PATH, { method: 'POST', body: { code: 'AAAA-BBBB-CCCC' }, status: 404 });
  await call(staffOrigin, WASH_STAFF_RESOLVE_PATH, { method: 'POST', body: { code: 'AAAA-BBBB-CCCC' }, origin: loginOrigin, status: 403 });

  const platform = await call(adminOrigin, '/api/platform/login', { method: 'POST', body: { email: adminEmail, password } });
  const cookie = platform.setCookie.split(';')[0];
  const admin = (path, options) => call(adminOrigin, '/api/platform' + path, { cookie, ...options });
  const { data: company } = await admin('/companies', { method: 'POST', status: 201,
    body: { name: 'Проверка входа сотрудника', slug: 'wash-staff-host', firstBranchEnterprise: 'wash' } });
  const { data: [wash] } = await admin(`/companies/${company.id}/branches`);
  const { data: studio } = await admin(`/companies/${company.id}/branches`, { method: 'POST',
    body: { name: 'Студия детейлинга', enterprise: 'detailing' } });
  const staffLinkDb = new DatabaseSync(join(call.directory, 'platform.sqlite'));
  try {
    staffLinkDb.prepare('INSERT INTO platform_staff_sms_links (alias, branch_id) VALUES (?, ?)').run('studio', studio.id);
  } finally {
    staffLinkDb.close();
  }
  for (const method of ['GET', 'HEAD']) {
    const redirect = await call(publicOrigin, '/~studio', { method, status: 302 });
    assert.equal(redirect.location, staffOrigin + washStaffPath(studio.id));
    assert.equal(redirect.cacheControl, 'no-store');
  }
  await call(loginOrigin, '/~studio', { status: 404 });
  await call(publicOrigin, '/~000000', { status: 404 });
  await call(publicOrigin, '/~studio', { method: 'POST', body: {}, status: 405 });
  const { data: { plan } } = await admin('/plans', { method: 'POST',
    body: { code: 'wash-staff-host', name: 'Проверка входа', amountKopecks: 25000, includedUsers: 3 } });
  await admin('/subscriptions', { method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 } });
  for (const code of [washStaffBranchCode(wash.id), wash.id]) {
    assert.deepEqual((await call(staffOrigin, WASH_STAFF_RESOLVE_PATH, { method: 'POST', body: { code } })).data, { branchId: wash.id });
  }
  const { data: invite } = await admin(`/companies/${company.id}/invitations`, { method: 'POST', status: 201,
    body: { email: 'owner@wash-staff-host.test', role: 'owner' } });
  const owner = await call(loginOrigin, '/api/tenant/invitations/accept', { method: 'POST',
    body: { token: new URL(invite.link).hash.slice(1), email: invite.email, password, name: 'Владелец мойки' } });
  const crm = (path, options) => call(loginOrigin, `/api/t/${company.slug}/b/${wash.id}${path}`,
    { cookie: owner.setCookie.split(';')[0], ...options });
  const phone = '+7 900 000-00-01';
  const pin = '012345';
  const { data: employee } = await crm('/catalog/employees', { method: 'POST', status: 201,
    body: { enterprise: 'wash', name: 'Проверка входа', phone } });
  await crm('/staff-access/' + employee.id, { method: 'PATCH', body: { pin } });

  const staffApi = '/api' + washStaffPath(wash.id);
  const signIn = (origin) => call(origin, staffApi + '/login', { method: 'POST', body: { phone, pin } });
  const oldSession = await signIn(loginOrigin);
  const newSession = await signIn(staffOrigin);
  for (const [origin, session] of [[loginOrigin, oldSession], [staffOrigin, newSession]]) {
    assert.match(session.setCookie, /^__Host-solve-wash-staff-/);
    assert.doesNotMatch(session.setCookie, /;\s*Domain=/i);
    const active = await call(origin, staffApi + '/session', { cookie: session.setCookie.split(';')[0] });
    assert.equal(active.data.employee.id, employee.id);
  }

  await t.test('detailing employees and inspection assistants use separate scoped sessions on the staff host', async () => {
    const root = washStaffPath(studio.id);
    const api = '/api' + root;
    const crmBase = `/api/t/${company.slug}/b/${studio.id}`;
    const inspection = crmBase + '/inspection-device';
    const details = (path, options) => call(loginOrigin, crmBase + path, { cookie: owner.setCookie.split(';')[0], ...options });
    const staff = (path, options) => call(staffOrigin, api + path, options);
    assert.deepEqual((await staff('/access')).data, { enterprise: 'detailing', apiBase: crmBase });
    assert.deepEqual((await call(staffOrigin, WASH_STAFF_RESOLVE_PATH, {
      method: 'POST', body: { code: washStaffBranchCode(studio.id) },
    })).data, { branchId: studio.id });
    assert.match((await call(staffOrigin, root)).permissionsPolicy, /^camera=\(self\)/);
    assert.match((await call(staffOrigin, washStaffPath(wash.id))).permissionsPolicy, /^camera=\(\)/);

    const makeMember = (name, phone) => details('/catalog/employees', {
      method: 'POST', status: 201, body: { enterprise: 'service', name, phone, position: 'Мастер' },
    });
    const { data: performer } = await makeMember('Детейлер', phone);
    const { data: other } = await makeMember('Напарник', '+79000000002');
    const employeeAccessPath = '/staff-access/' + performer.id;
    await details(employeeAccessPath, { method: 'PATCH', body: { pin, phone: '+79995550000' }, status: 400 });
    await details(employeeAccessPath, { method: 'PATCH', body: { pin } });
    const { data: initial } = await details('/workplaces');
    const { data: { workplaces } } = await details('/workplaces', { method: 'PUT', body: {
      revision: initial.revision, workplaces: [...initial.workplaces, { name: 'Зона полировки', active: true }],
    } });
    const bayId = workplaces.at(-1).id;
    const { data: { products: [material], defaultWarehouseId: warehouseId } } = await details('/inventory/products', {
      method: 'POST', status: 201, body: { name: 'Плёнка', unit: 'м', kind: 'consumable', price: 600, costPrice: 300 },
    });
    await details('/inventory/movements', { method: 'POST', status: 201, body: {
      warehouseId, productId: material.id, type: 'receipt', quantity: 3, operationId: 'fixture-material-receipt',
    } });
    const polish = { id: 'fixture-polish', kind: 'service', name: 'Полировка', price: 600, costPrice: 40 };
    const createOrder = (plate, team) => details('/orders', { method: 'POST', status: 201, body: {
      enterprise: 'service', plate, vehicle: 'BMW X5', clientName: 'Частное имя', phone: '+79995550000',
      notes: 'Частный комментарий', items: [polish], ...team,
    } });
    const { data: own } = await createOrder('А120АА777', { employeeId: performer.id, bayId, items: [
      { ...polish, quantity: 2, duration: 35, pieceworkAccrued: 200 },
      { ...polish, id: 'foreign-job', name: 'Работа коллеги', employeeId: other.id, pieceworkAccrued: 500 },
      { ...polish, id: 'approval-job', name: 'Работа ждёт согласования', approval: 'pending', approvalReason: 'Проверка изоляции' },
      { id: 'film', kind: 'consumable', name: material.name, quantity: 1.5, price: material.price,
        stockProductId: material.id, stockWarehouseId: warehouseId },
      { id: 'tape', kind: 'consumable', name: 'Лента', quantity: 1, price: 100 },
    ] });
    const { data: shared } = await createOrder('А121АА777', {
      detailPerformers: [other, performer].map(({ id }) => ({ employeeId: id, percent: 0 })),
    });
    const { data: foreign } = await createOrder('А122АА777', { employeeId: other.id });
    const base64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCuoAAAAASUVORK5CYII=';
    const uploadPhoto = async (orderId, name, stage = 'intake') => (await details('/orders/' + orderId + '/photos', {
      method: 'POST', status: 201, body: { name, stage, base64 },
    })).data;
    const front = await uploadPhoto(own.id, 'Спереди — авто.png');
    await uploadPhoto(own.id, 'Сзади — авто.png');
    const defectPhoto = await uploadPhoto(own.id, 'Дефект — скол.png');
    const repairPhoto = await uploadPhoto(own.id, 'После полировки.png', 'repair');
    const foreignPhoto = await uploadPhoto(foreign.id, 'Весь автомобиль — авто.png');
    await details('/orders/' + own.id, { method: 'PATCH', body: { enterprise: 'service', inspection: 'Проверить капот',
      detailDefects: [{ id: 'mark', zone: 'front', x: 25, y: 35, type: 'chip', note: 'Скол капота', photoIds: [defectPhoto.id] }],
    } });
    const worker = await staff('/login', { method: 'POST', body: { phone, pin } });
    assert.match(worker.setCookie, /^__Host-solve-detailing-staff-/);
    assert.doesNotMatch(worker.setCookie, /;\s*Domain=/i);
    const staffCookie = worker.setCookie.split(';')[0];
    assert.deepEqual(worker.data.branch, { id: studio.id, name: studio.name });
    assert.deepEqual(worker.data.employee, { id: performer.id, name: performer.name, position: 'Мастер', phone });
    assert.deepEqual(worker.data.orders.map(({ id }) => id), [shared.id, own.id]);
    assert.deepEqual(Object.keys(worker.data.orders[0]).sort(), [
      'bay', 'defects', 'earnings', 'id', 'inspection', 'items', 'materials', 'number', 'photo', 'plate', 'promisedAt', 'scheduledAt', 'status', 'vehicle',
    ]);
    const projectedOwn = worker.data.orders[1];
    assert.equal(projectedOwn.bay, 'Зона полировки');
    assert.deepEqual(projectedOwn.photo, { id: front.id, hasPreview: false });
    assert.equal(projectedOwn.inspection, 'Проверить капот');
    assert.deepEqual(projectedOwn.earnings, { amountKopecks: 20000, status: 'planned' });
    assert.deepEqual(worker.data.orders[0].earnings, { amountKopecks: 0, status: 'unconfigured' });
    assert.deepEqual(projectedOwn.defects, [{ id: 'mark', type: 'chip', view: 'front', comment: 'Скол капота' }]);
    assert.deepEqual(projectedOwn.materials, [{ id: 'film', name: 'Плёнка', quantity: 1.5, unit: 'м' },
      { id: 'tape', name: 'Лента', quantity: 1, unit: '' }]);
    const photoPath = (orderId, photoId) => '/orders/' + orderId + '/photos/' + photoId;
    const coverPath = photoPath(own.id, front.id);
    assert.equal((await staff(coverPath + '?preview=1', { cookie: staffCookie })).cacheControl, 'private, no-store');
    await staff(coverPath, { status: 401 });
    await staff(coverPath, { cookie: staffCookie, method: 'POST', body: {}, status: 405 });
    for (const hidden of [defectPhoto, repairPhoto, foreignPhoto]) {
      await staff(photoPath(own.id, hidden.id), { cookie: staffCookie, status: 404 });
    }
    await staff(photoPath(foreign.id, foreignPhoto.id), { cookie: staffCookie, status: 404 });
    assert.deepEqual(projectedOwn.items, [{ id: 'fixture-polish', name: 'Полировка', quantity: 2, minutes: 35 }]);
    assert.deepEqual(worker.data.orders[0].items, [{ id: 'fixture-polish', name: 'Полировка', quantity: 1, minutes: null }]);
    assert.deepEqual(worker.data.finance, { accruedKopecks: 0, paidKopecks: 0, balanceKopecks: 0, entries: [] });
    assert.deepEqual((await staff('/session?order=' + foreign.id, { cookie: staffCookie })).data, worker.data);

    const { data: paidOrder } = await createOrder('А123АА777', { employeeId: performer.id, items: [
      { ...polish, name: 'Готовая работа', pieceworkAccrued: 175 },
      { ...polish, id: 'second-worker', name: 'Чужое начисление', employeeId: other.id, pieceworkAccrued: 500 },
    ] });
    for (const status of ['in_progress', 'ready']) {
      await details('/orders/' + paidOrder.id, { method: 'PATCH', body: { enterprise: 'service', status } });
    }
    const day = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Europe/Moscow' });
    const paidOn = day.format(new Date());
    const previousDay = day.format(new Date(Date.now() - 86_400_000));
    const payout = (employeeId, amount, payoutDate = paidOn) => details('/employee-payouts', { method: 'POST', status: 201, body: {
      enterprise: 'service', employeeId, amount, paidOn: payoutDate, kind: 'salary', note: 'Служебное примечание',
    } });
    const { data: activePayout } = await payout(performer.id, 50);
    await payout(other.id, 1200);
    const { data: voidedPayout } = await payout(performer.id, 15);
    await details('/employee-payouts/' + voidedPayout.id, { method: 'PATCH', body: { enterprise: 'service', void: true } });
    const enriched = (await staff('/session', { cookie: staffCookie })).data;
    assert.deepEqual(enriched.orders.find(({ id }) => id === paidOrder.id).earnings, { amountKopecks: 17500, status: 'accrued' });
    assert.deepEqual(enriched.finance, { accruedKopecks: 17500, paidKopecks: 5000, balanceKopecks: 12500, entries: [
      { id: `accrual:${paidOrder.id}:fixture-polish`, kind: 'accrual', amountKopecks: 17500, date: paidOn, label: 'Готовая работа' },
      { id: `payout:${activePayout.id}`, kind: 'payout', amountKopecks: 5000, date: paidOn },
    ] });
    assert.doesNotMatch(JSON.stringify({ orders: enriched.orders, finance: enriched.finance }),
      /Частное имя|Частный комментарий|Служебное примечание|Чужое начисление|pieceworkAccrued|costPrice|\bphone\b/);
    const { data: pastPayout } = await payout(performer.id, 25, previousDay);
    const period = (from, to) => `/finance?from=${from}&to=${to}`;
    assert.deepEqual((await staff(period(previousDay, previousDay), { cookie: staffCookie })).data, {
      from: previousDay, to: previousDay, accruedKopecks: 0, paidKopecks: 2500, balanceKopecks: 10000,
      entries: [{ id: `payout:${pastPayout.id}`, kind: 'payout', amountKopecks: 2500, date: previousDay }],
      totalEntries: 1, page: 1, hasMore: false,
    });
    assert.deepEqual((await staff(period(previousDay, paidOn) + '&page=2&employeeId=' + other.id, { cookie: staffCookie })).data, {
      from: previousDay, to: paidOn, accruedKopecks: 17500, paidKopecks: 7500, balanceKopecks: 10000,
      entries: [], totalEntries: 3, page: 2, hasMore: false,
    });
    await staff(period(paidOn, previousDay), { cookie: staffCookie, status: 400 });
    await staff(period(paidOn, paidOn), { status: 401 });
    await call(staffOrigin, staffApi + period(paidOn, paidOn), { cookie: newSession.setCookie.split(';')[0], status: 404 });

    const tomorrow = day.format(new Date(Date.now() + 86_400_000));
    const timetable = (from, to) => `/schedule?from=${from}&to=${to}`;
    const saveShift = (employeeId) => details('/employee-shifts', { method: 'POST', status: 201, body: {
      enterprise: 'service', employeeId, startsAt: `${paidOn}T23:30:00+03:00`, endsAt: `${tomorrow}T02:30:00+03:00`,
      note: 'Служебная заметка смены',
    } });
    assert.deepEqual((await staff(timetable(tomorrow, tomorrow), { cookie: staffCookie })).data,
      { from: tomorrow, to: tomorrow, shifts: [] });
    await saveShift(other.id);
    assert.equal((await staff('/session', { cookie: staffCookie })).data.scheduleRevision, enriched.scheduleRevision);
    const { data: shift } = await saveShift(performer.id);
    const revisionWithShift = (await staff('/session', { cookie: staffCookie })).data.scheduleRevision;
    assert.notEqual(revisionWithShift, enriched.scheduleRevision);

    const bookingTime = { status: 'scheduled', scheduledAt: `${tomorrow}T11:00:00+03:00` };
    const { data: appointment } = await createOrder('А124АА777', { ...bookingTime, employeeId: performer.id, vehicle: 'Audi Q7' });
    await createOrder('А125АА777', { ...bookingTime, employeeId: other.id, vehicle: 'Чужой автомобиль' });
    const daySchedule = (await staff(timetable(tomorrow, tomorrow) + '&employeeId=' + other.id, { cookie: staffCookie })).data;
    assert.deepEqual(daySchedule, {
      from: tomorrow, to: tomorrow,
      shifts: [{ id: shift.id, startsAt: shift.startsAt, endsAt: shift.endsAt, status: 'scheduled' }],
    });
    assert.equal((await staff('/session', { cookie: staffCookie })).data.scheduleRevision, revisionWithShift);
    await staff(timetable(tomorrow, tomorrow), { status: 401 });
    await staff(timetable(tomorrow, tomorrow), { method: 'POST', cookie: staffCookie, body: {}, status: 405 });
    await staff(timetable('2001-01-01', '2002-01-02'), { cookie: staffCookie, status: 400 });
    await call(staffOrigin, staffApi + timetable(tomorrow, tomorrow), { cookie: newSession.setCookie.split(';')[0], status: 404 });
    await staff('/orders/' + own.id + '/vehicle-photo', { cookie: staffCookie, status: 404 });
    for (const prohibited of [crmBase + '/state', inspection + '/account', inspection + '/handoff']) {
      await call(staffOrigin, prohibited, { status: 404, cookie: owner.setCookie.split(';')[0] });
    }
    await call(staffOrigin, inspection + '/current', { status: 401, cookie: staffCookie });
    await call(loginOrigin, crmBase + '/state', { status: 401, cookie: staffCookie });

    const credentials = { phone, password: 'Inspection fixture password' };
    assert.deepEqual((await details('/inspection-device/account', { method: 'PUT', body: credentials })).data,
      { phone: '+79000000001' });
    await details('/inspection-device/account/password', { status: 404 });
    await details('/inspection-device/handoff', { method: 'POST', body: { orderId: shared.id } });
    const assistant = await call(staffOrigin, inspection + '/login', { method: 'POST', body: credentials });
    assert.match(assistant.setCookie, /^__Host-solve-detailing-inspection-/);
    assert.match(assistant.setCookie, /SameSite=Strict; Max-Age=43200; Secure/);
    assert.equal(assistant.data.orderId, shared.id);
    await staff('/session', { status: 401, cookie: assistant.setCookie.split(';')[0] });
    await staff('/session', { status: 401, cookie: newSession.setCookie.split(';')[0] });
    const exported = await details('/export');
    assert.doesNotMatch(exported.data, /wash_staff_(?:pin_access|sessions|guesses)|detailing_inspection_account/);
    assert.equal((await staff('/session', { cookie: staffCookie })).data.employee.id, performer.id);

    await details('/orders/' + own.id, { method: 'PATCH', body: { enterprise: 'service', status: 'cancelled' } });
    assert.deepEqual((await staff('/session', { cookie: staffCookie })).data.orders.map(({ id }) => id), [appointment.id, paidOrder.id, shared.id]);
    await staff(coverPath, { cookie: staffCookie, status: 404 });
    await details('/catalog/employees/' + performer.id, { method: 'PATCH', body: { enterprise: 'service', phone: '+79000000003' } });
    assert.deepEqual((await details(employeeAccessPath)).data, { configured: false });
    await staff('/session', { status: 401, cookie: staffCookie });
    await call(staffOrigin, inspection + '/current', { cookie: assistant.setCookie.split(';')[0] });
  });
});

test('a service inspection assistant returns photos and marks to its assigned order on the staff host', { timeout: 25_000 }, async (t) => {
  const call = await startServer(t);
  const platform = await call(adminOrigin, '/api/platform/login', { method: 'POST', body: { email: adminEmail, password } });
  const admin = (path, options) => call(adminOrigin, '/api/platform' + path, { cookie: platform.setCookie.split(';')[0], ...options });
  const { data: company } = await admin('/companies', { method: 'POST', status: 201,
    body: { name: 'Проверка осмотра автосервиса', slug: 'service-inspection-host', firstBranchEnterprise: 'service' } });
  const companyPath = '/companies/' + company.id;
  const { data: [branch] } = await admin(companyPath + '/branches');
  const { data: sibling } = await admin(companyPath + '/branches', { method: 'POST',
    body: { name: 'Другой автосервис', enterprise: 'service' } });
  const { data: { plan } } = await admin('/plans', { method: 'POST',
    body: { code: 'service-inspection-host', name: 'Проверка осмотра', amountKopecks: 25000, includedUsers: 5 } });
  await admin('/subscriptions', { method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 } });

  const base = (target = branch) => '/api/t/' + company.slug + '/b/' + target.id;
  const inspection = (action, target) => base(target) + '/inspection-device/' + action;
  const staffPage = washStaffPath(branch.id);
  const staffApi = '/api' + staffPage;
  async function tenant(role, branchIds) {
    const { data: invite } = await admin(companyPath + '/invitations', { method: 'POST', status: 201,
      body: { email: role + '@service-inspection-host.test', role, ...(branchIds && { branchIds }) } });
    const login = await call(loginOrigin, '/api/tenant/invitations/accept', { method: 'POST',
      body: { token: new URL(invite.link).hash.slice(1), email: invite.email, password, name: role } });
    return (path, options) => call(loginOrigin, path, { cookie: login.setCookie.split(';')[0], ...options });
  }
  const owner = await tenant('owner');
  const manager = await tenant('manager', [branch.id]);
  const receptionist = await tenant('receptionist', [branch.id]);
  const staff = (path, options) => call(staffOrigin, path, options);
  const phone = '+79000000011';
  const credentials = { phone, password: 'Service inspection fixture passphrase' };
  const siblingCredentials = { phone, password: 'Sibling inspection fixture passphrase' };
  assert.deepEqual((await staff(staffApi + '/access')).data, { enterprise: 'service', apiBase: base() });
  assert.match((await staff(staffPage)).permissionsPolicy, /^camera=\(self\)/);
  assert.deepEqual((await owner(inspection('account'))).data, { phone: null, passwordAvailable: false });
  assert.deepEqual((await owner(inspection('account/password'))).data, { password: null });
  await call(loginOrigin, inspection('account/password'), { status: 401 });
  await receptionist(inspection('account/password'), { status: 403 });
  await manager(inspection('account/password', sibling), { status: 404 });
  await receptionist(inspection('account'), { method: 'PUT', body: credentials, status: 403 });
  await receptionist(inspection('handoff', sibling), { status: 404 });

  const regularOrder = { enterprise: 'service', status: 'queued', plate: 'А120АА777', vehicle: 'BMW X5',
    clientName: 'Частное имя', phone: '+79995550000', notes: 'Частная заметка',
    items: [{ id: 'fixture-polish', kind: 'service', name: 'Ремонт', price: 600, costPrice: 40 }] };
  const { data: order } = await receptionist(base() + '/orders', { method: 'POST', body: regularOrder, status: 201 });
  assert.ok(!order.serviceInspectionPending);
  const emptyHandoff = { enterprise: 'service', status: 'queued', partialDetailingIntake: true, inspectionHandoff: true };
  const unconfigured = await receptionist(base() + '/orders', { method: 'POST', body: emptyHandoff, status: 409 });
  assert.equal(unconfigured.data.code, 'DETAILING_INSPECTION_ACCOUNT_REQUIRED');
  await receptionist(base() + '/orders', {
    method: 'POST', body: { ...emptyHandoff, inspectionHandoff: false }, status: 400,
  });
  const legacyDb = new DatabaseSync(join(call.directory, 'workspaces', company.id, branch.id + '.sqlite'));
  try {
    legacyDb.prepare('INSERT INTO detailing_inspection_account (singleton, phone, password_hash, version) VALUES (1, ?, ?, ?)')
      .run(phone, await hashPassword(credentials.password), randomUUID());
  } finally { legacyDb.close(); }
  assert.deepEqual((await owner(inspection('account'))).data, { phone, passwordAvailable: false });
  assert.deepEqual((await owner(inspection('account/password'))).data, { password: null });
  await staff(inspection('login'), { method: 'POST', body: credentials });

  assert.deepEqual((await owner(inspection('account'), { method: 'PUT', body: credentials })).data, { phone, passwordAvailable: true });
  const reveal = await manager(inspection('account/password'));
  assert.deepEqual(reveal.data, { password: credentials.password });
  assert.equal(reveal.cacheControl, 'no-store');
  const changedPhone = '+79000000018';
  assert.deepEqual((await owner(inspection('account'), { method: 'PUT', body: { phone: changedPhone } })).data,
    { phone: changedPhone, passwordAvailable: true });
  assert.deepEqual((await owner(inspection('account/password'))).data, { password: credentials.password });
  await owner(inspection('account'), { method: 'PUT', body: { phone } });
  await owner(inspection('account', sibling), { method: 'PUT', body: siblingCredentials });
  assert.deepEqual((await owner(inspection('account/password', sibling))).data, { password: siblingCredentials.password });
  await staff(inspection('login', sibling), { method: 'POST', body: credentials, status: 401 });
  const login = await staff(inspection('login'), { method: 'POST', body: credentials });
  assert.match(login.setCookie, /^__Host-solve-detailing-inspection-/);
  assert.match(login.setCookie, /HttpOnly; SameSite=Strict; Max-Age=43200; Secure/);
  assert.doesNotMatch(login.setCookie, /;\s*Domain=/i);
  assert.deepEqual(login.data, { orderId: null, assignmentId: null });
  const cookie = login.setCookie.split(';')[0];
  const assistant = (action, options, target) => staff(inspection(action, target), { cookie, ...options });
  await assistant('current', { status: 401 }, sibling);
  const transplanted = cookie.replace(branch.id, sibling.id);
  await assistant('current', { cookie: transplanted, status: 401 }, sibling);
  await staff(staffApi + '/session', { cookie, status: 401 });
  await staff(inspection('account'), { cookie, status: 404 });
  await staff(inspection('account/password'), { cookie, status: 404 });
  await staff(inspection('handoff'), { cookie, status: 404 });
  await staff(base() + '/state', { cookie, status: 404 });
  await call(loginOrigin, base() + '/state', { cookie, status: 401 });

  const photoBytes = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCuoAAAAASUVORK5CYII=';
  const draftPath = base() + '/order-drafts';
  const { data: draft } = await receptionist(draftPath, {
    method: 'POST', body: { id: randomUUID(), savedAt: new Date().toISOString(), form: { enterprise: 'service' } },
  });
  const { data: draftPhoto } = await receptionist(draftPath + '/' + draft.id + '/photos', {
    method: 'POST', status: 201, body: { name: 'Спереди — vehicle.png', stage: 'intake', base64: photoBytes },
  });
  const { data: pending } = await receptionist(base() + '/orders', {
    method: 'POST', body: { ...emptyHandoff, sourceDraftId: draft.id }, status: 201,
  });
  assert.equal(pending.plate, '');
  assert.equal(pending.serviceInspectionPending, true);
  assert.ok(!pending.detailIntakePending);
  assert.deepEqual((await receptionist(draftPath)).data, []);
  await receptionist(inspection('handoff'), { method: 'POST', body: { orderId: pending.id } });
  const { data: draftInspection } = await assistant('current');
  assert.equal(draftInspection.orderId, pending.id);
  assert.deepEqual(draftInspection.inspectionPhotos.map(({ id }) => id), [draftPhoto.id]);

  const { data: foreign } = await owner(base(sibling) + '/orders', {
    method: 'POST', body: { ...regularOrder, plate: 'А121АА777' }, status: 201,
  });
  await receptionist(inspection('handoff'), { method: 'POST', body: { orderId: foreign.id }, status: 404 });
  const { data: { assignmentId } } = await receptionist(inspection('handoff'), { method: 'POST', body: { orderId: order.id } });
  assert.deepEqual((await assistant('current')).data, {
    orderId: order.id, assignmentId, orderNumber: order.number, plate: order.plate, model: order.vehicle,
    expectedUpdatedAt: order.updatedAt, inspection: '', detailDefects: [], inspectionPhotos: [],
    inspectionChecklistItems: [], inspectionChecklist: [],
  });
  const photos = 'orders/' + order.id + '/photos';
  const upload = { assignmentId, name: 'Дефект — Скол.png', stage: 'intake', base64: photoBytes };
  await assistant('orders/' + foreign.id + '/photos', { method: 'POST', body: upload, status: 404 });
  const { data: photo } = await assistant(photos, { method: 'POST', body: upload, status: 201 });
  const image = photos + '/' + photo.id;
  await assistant(image, { status: 404 });
  await assistant(image + '?assignmentId=' + assignmentId);

  const edit = { orderId: order.id, assignmentId, expectedUpdatedAt: order.updatedAt };
  await assistant('current', { method: 'PATCH', body: { ...edit, inspection: 'Осмотр', clientName: 'Подмена' }, status: 400 });
  const defect = { id: 'chip', zone: 'top', x: 43.5, y: 29, type: 'chip', note: 'Скол на капоте', photoIds: [photo.id] };
  const { data: saved } = await assistant('current', { method: 'PATCH',
    body: { ...edit, inspection: 'Отмечен скол', detailDefects: [defect] } });
  const updated = { ...edit, expectedUpdatedAt: saved.expectedUpdatedAt };
  await assistant('current', { method: 'PATCH', body: { ...edit, inspection: 'Устаревшая заметка' }, status: 409 });

  const fixture = new DatabaseSync(join(call.directory, 'platform.sqlite'));
  try {
    const original = fixture.prepare('SELECT started_on, trial_until FROM billing_subscriptions WHERE tenant_id = ?').get(company.id);
    const updatePeriod = fixture.prepare('UPDATE billing_subscriptions SET started_on = ?, trial_until = ? WHERE tenant_id = ?');
    updatePeriod.run('2000-01-01', '2000-01-01', company.id);
    try {
      assert.deepEqual((await assistant('current')).data, saved);
      await assistant('current', { method: 'PATCH', body: { ...updated, inspection: 'Запись запрещена' }, status: 403 });
      await assistant(photos, { method: 'POST', body: upload, status: 403 });
      await assistant('complete', { method: 'POST', body: updated, status: 403 });
    } finally {
      updatePeriod.run(original.started_on, original.trial_until, company.id);
    }
  } finally { fixture.close(); }

  const { data: completed } = await assistant('complete', { method: 'POST', body: updated });
  assert.equal(completed.orderId, order.id);
  assert.equal(completed.assignmentId, assignmentId);
  assert.deepEqual((await assistant('current')).data, { orderId: null, assignmentId: null });
  assert.deepEqual((await receptionist(inspection('handoff'))).data.lastCompleted, completed);
  const orderPath = base() + '/orders/' + order.id;
  const { data: returnedOrder } = await owner(orderPath + '/current');
  assert.equal(returnedOrder.inspection, saved.inspection);
  assert.deepEqual(returnedOrder.detailDefects, [defect]);
  assert.equal(returnedOrder.total, order.total);
  const { data: savedNotes } = await owner(orderPath, { method: 'PATCH',
    body: { enterprise: 'service', notes: 'Дополнение приёмщика', expectedUpdatedAt: returnedOrder.updatedAt } });
  assert.deepEqual(savedNotes.detailDefects, [defect]);
  const { data: reassignment } = await owner(inspection('handoff'), { method: 'POST', body: { orderId: order.id } });
  const postsPath = companyPath + '/branches/' + branch.id + '/posts';
  const { data: posts } = await admin(postsPath);
  const { data: configured } = await admin(postsPath, { method: 'PUT',
    body: { ...posts, posts: [...posts.posts, { name: 'Пост проверки осмотра' }] } });
  const bayId = configured.posts.at(-1).id;
  const { data: worker } = await owner(base() + '/catalog/employees', {
    method: 'POST', status: 201, body: { enterprise: 'service', name: 'Мастер осмотра' },
  });
  await owner(orderPath, { method: 'PATCH', body: { enterprise: 'service', status: 'in_progress', bayId, employeeId: worker.id } });
  await owner(orderPath, { method: 'PATCH', body: { enterprise: 'service', status: 'ready' } });
  const { data: delivered } = await owner(orderPath, { method: 'PATCH', body: { enterprise: 'service', status: 'delivered' } });
  assert.equal(delivered.status, 'delivered');
  assert.deepEqual(delivered.detailDefects, [defect]);
  assert.deepEqual((await assistant('current')).data, { orderId: null, assignmentId: null });
  await assistant(image + '?assignmentId=' + reassignment.assignmentId, { status: 404 });
  await owner(inspection('handoff'), { method: 'POST', body: { orderId: order.id }, status: 404 });

  const exported = await owner(base() + '/export');
  assert.doesNotMatch(exported.data, /detailing_inspection_(?:account|sessions|assignment|completion|password_copy)/);
  assert.ok(!exported.data.includes(phone));
  assert.ok(!exported.data.includes(credentials.password));
  const newPassword = 'Rotated service fixture passphrase';
  await owner(inspection('account'), { method: 'PUT', body: { phone, password: newPassword } });
  assert.deepEqual((await owner(inspection('account/password'))).data, { password: newPassword });
  await assistant('current', { status: 401 });
  await staff(inspection('login'), { method: 'POST', body: credentials, status: 401 });
  await staff(inspection('login', sibling), { method: 'POST', body: siblingCredentials });

  const previousSlot = new DatabaseSync(join(call.directory, 'workspaces', company.id, branch.id + '.sqlite'));
  try {
    previousSlot.prepare('UPDATE detailing_inspection_account SET password_hash = ?, version = ? WHERE singleton = 1')
      .run(await hashPassword(credentials.password), randomUUID());
  } finally { previousSlot.close(); }
  assert.deepEqual((await owner(inspection('account'))).data, { phone, passwordAvailable: false });
  assert.deepEqual((await owner(inspection('account/password'))).data, { password: null });
  await staff(inspection('login'), { method: 'POST', body: credentials });
});

test('the admin host isolates browser mutations and preserves the public and client entry points', { timeout: 20_000 }, async (t) => {
  const call = await startServer(t);
  for (const path of ['/', '/login']) {
    assert.equal((await call(adminOrigin, path, { status: 302 })).location, '/admin');
  }
  const companyPath = '/t/origin-company?source=old-link';
  assert.equal((await call(adminOrigin, companyPath, { status: 302 })).location, loginOrigin + companyPath);
  assert.match((await call(adminOrigin, '/admin')).data, /SOLVE app shell/);
  assert.deepEqual((await call(adminOrigin, '/api/platform/session')).data, { user: null });
  await call(adminOrigin, '/api/tenant/session', { status: [403, 404] });
  await call(adminOrigin, '/api/callback', { method: 'POST', body: {}, status: [403, 404] });
  const credentials = { email: adminEmail, password };
  await call(adminOrigin, '/api/platform/login', { method: 'POST', body: credentials, origin: publicOrigin, status: 403 });
  await call(adminOrigin, '/api/platform/login', { method: 'POST', body: credentials, fetchSite: 'cross-site', status: 403 });
  await call('https://unlisted.brand.test', '/api/health', { status: 403 });

  assert.equal((await call(publicOrigin, '/')).data, landing);
  const callback = { phone: '+79005550100', name: 'Проверка формы' };
  const missingConsent = await call(publicOrigin, '/api/callback', { method: 'POST', body: callback, status: 400 });
  assert.equal(missingConsent.data.code, 'CALLBACK_CONSENT_REQUIRED');
  const sentCallback = await call(publicOrigin, '/api/callback', { method: 'POST', body: { ...callback, consentVersion: '2026-12-01' } });
  assert.deepEqual(sentCallback.data, { ok: true });
  for (const site of [publicOrigin, loginOrigin]) {
    for (const path of ['/admin', '/admin/companies?source=bookmark']) {
      assert.equal((await call(site, path, { status: 404 })).location, undefined);
    }
    await call(site, '/api/platform/session', { status: 404 });
    await call(site, '/api/platform/login', { method: 'POST', body: credentials, status: 404 });
    await call(site, '/api/tenant/password/start', { method: 'POST', body: { email: adminEmail, realm: 'platform' }, status: 404 });
  }
  for (const path of ['/login', '/invite', '/reset', companyPath]) {
    assert.match((await call(publicOrigin, path)).data, /SOLVE app shell/);
  }
  assert.equal((await call(loginOrigin, '/', { status: 302 })).location, '/login');
  assert.match((await call(loginOrigin, '/login')).data, /SOLVE app shell/);
  assert.deepEqual((await call(loginOrigin, '/api/tenant/session')).data, { status: 'signed_out' });
  assert.equal((await call(loginOrigin, '/api/mode')).data.invitationRealm, 'tenant');
  assert.equal((await call(adminOrigin, '/api/mode')).data.invitationRealm, 'platform');

  const signedIn = await call(adminOrigin, '/api/platform/login', { method: 'POST', body: credentials });
  assert.match(signedIn.setCookie, /^__Host-carwash_platform=/);
  assert.match(signedIn.setCookie, /; Secure/);
  assert.doesNotMatch(signedIn.setCookie, /; Domain=/i);
  const cookie = signedIn.setCookie.split(';')[0];
  assert.equal((await call(adminOrigin, '/api/platform/session', { cookie })).data.user.platformRole, 'owner');
  const { data: inbox } = await call(adminOrigin, '/api/platform/callbacks', { cookie });
  assert.deepEqual(inbox.requests.map(({ phone, name }) => ({ phone, name })), [callback]);
  const create = (path, body) => call(adminOrigin, path, { method: 'POST', body, cookie, status: 201 });
  const { data: company } = await create('/api/platform/companies', { name: 'Origin fixture', slug: 'origin-company' });
  const { data: companies } = await call(adminOrigin, '/api/platform/companies', { cookie });
  assert.equal(companies.find(({ id }) => id === company.id).loginUrl, loginOrigin + '/t/origin-company');
  const { data: tenantInvite } = await create(`/api/platform/companies/${company.id}/invitations`, {
    email: 'tenant@admin-origin.test', role: 'owner',
  });
  const { data: platformInvite } = await create('/api/platform/team/invitations', {
    email: 'support@admin-origin.test', role: 'support',
  });
  const tenantLink = new URL(tenantInvite.link);
  const platformLink = new URL(platformInvite.link);
  assert.equal(tenantLink.origin, loginOrigin);
  assert.equal(platformLink.origin, adminOrigin);
  for (const link of [tenantLink, platformLink]) {
    assert.equal(link.pathname, '/invite');
    assert.ok(link.hash.length > 30);
    assert.match((await call(link.origin, link.pathname)).data, /SOLVE app shell/);
  }
  const accept = (site, link, status = 200, email) => call(site, '/api/tenant/invitations/accept', {
    method: 'POST', body: { token: link.hash.slice(1), email, password }, status,
  });
  await accept(adminOrigin, tenantLink, 404);
  await accept(publicOrigin, platformLink, 404);
  assert.equal((await accept(loginOrigin, tenantLink, 400)).setCookie, undefined);
  assert.equal((await accept(loginOrigin, tenantLink, 400, 'wrong@example.test')).setCookie, undefined);
  const tenant = await accept(loginOrigin, tenantLink, 200, ' TENANT@ADMIN-ORIGIN.TEST ');
  assert.equal(tenant.data.path, '/t/origin-company');
  assert.equal(tenant.data.user.email, tenantInvite.email);
  assert.match(tenant.setCookie, /^__Host-carwash_tenant=/);
  const { data: [branch] } = await call(adminOrigin, `/api/platform/companies/${company.id}/branches`, { cookie });
  const { data: otherCompany } = await create('/api/platform/companies', { name: 'Another fixture', slug: 'another-origin-company' });
  const { data: [foreignBranch] } = await call(adminOrigin, `/api/platform/companies/${otherCompany.id}/branches`, { cookie });
  const inviteManager = (body, status) => call(loginOrigin, '/api/t/origin-company/invitations', {
    method: 'POST', cookie: tenant.setCookie.split(';')[0], body, status,
  });
  const manager = { email: 'manager@admin-origin.test', name: 'Павел Власов', role: 'manager', branchIds: [branch.id] };
  await inviteManager({ ...manager, role: 'owner' }, 400);
  await inviteManager({ ...manager, branchIds: [] }, 400);
  await inviteManager({ ...manager, branchIds: [foreignBranch.id] }, 400);
  const { data: managerInvite } = await inviteManager(manager, 201);
  assert.equal(managerInvite.emailStatus, 'unconfigured');
  assert.deepEqual(managerInvite.branchIds, [branch.id]);
  assert.deepEqual(managerInvite.employeeLinks, {});
  assert.equal(new URL(managerInvite.link).origin, loginOrigin);
  const joined = await accept(loginOrigin, new URL(managerInvite.link), 200, manager.email);
  assert.equal(joined.data.path, '/t/origin-company');
  const platform = await accept(adminOrigin, platformLink);
  assert.equal(platform.data.path, '/admin');
  assert.match(platform.setCookie, /^__Host-carwash_platform=/);
});

test('company invitations preserve the selected role, branch scope and who supplied the full name', { timeout: 25_000 }, async (t) => {
  const call = await startServer(t);
  const platform = await call(adminOrigin, '/api/platform/login', { method: 'POST', body: { email: adminEmail, password } });
  const admin = (path, options) => call(adminOrigin, '/api/platform' + path,
    { cookie: platform.setCookie.split(';')[0], ...options });
  const { data: { plan } } = await admin('/plans', { method: 'POST',
    body: { code: 'team-invite-roles', name: 'Проверка приглашений', amountKopecks: 25000, includedLocations: 3, includedUsers: 5 } });
  const accept = (invitation, { name, status = 200 } = {}) => call(loginOrigin, '/api/tenant/invitations/accept', {
    method: 'POST', body: { token: new URL(invitation.link).hash.slice(1), email: invitation.email, password, name }, status,
  });
  const details = (invitation, status = 200, site = loginOrigin) => call(site, '/api/tenant/invitations/details', {
    method: 'POST', body: { token: new URL(invitation.link).hash.slice(1) }, status,
  });
  const asMember = (session) => (path, options) => call(loginOrigin, path, { cookie: session.setCookie.split(';')[0], ...options });

  async function createCompany(slug) {
    const { data: company } = await admin('/companies', { method: 'POST', status: 201,
      body: { name: slug, slug, firstBranchEnterprise: 'service' } });
    const path = '/companies/' + company.id;
    await admin('/subscriptions', { method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 } });
    const { data: [service] } = await admin(path + '/branches');
    const { data: ownerInvite } = await admin(path + '/invitations', { method: 'POST', status: 201,
      body: { email: 'owner@' + slug + '.test', role: 'owner' } });
    assert.deepEqual((await details(ownerInvite)).data, { requiresName: false });
    const owner = asMember(await accept(ownerInvite, { name: 'Владелец компании' }));
    const invitationPath = '/api/t/' + slug + '/invitations';
    return {
      company, service, path, owner, invitationPath,
      invite: (body, status = 201) => owner(invitationPath, { method: 'POST', body, status }),
    };
  }

  const first = await createCompany('team-invite-roles');
  const second = await createCompany('another-invite-company');
  const { data: wash } = await admin(first.path + '/branches', { method: 'POST',
    body: { name: 'Автомойка', enterprise: 'wash' } });
  const { data: { boxes: [box] } } = await admin(first.path + '/branches/' + wash.id + '/boxes', {
    method: 'PUT', body: { boxes: [{ name: 'Бокс проверки' }] },
  });
  const { data: detailing } = await admin(first.path + '/branches', { method: 'POST',
    body: { name: 'Детейлинг', enterprise: 'detailing' } });
  const slug = first.company.slug;
  const companyApi = '/api/t/' + slug;
  const branchApi = (branch) => companyApi + '/b/' + branch.id;
  const sessionPath = '/api/tenant/session?slug=' + slug;
  const managerForm = {
    role: 'manager', email: 'manager@team-invite-roles.test', name: 'Мария Иванова', branchIds: [first.service.id, detailing.id],
  };
  await first.invite({ ...managerForm, name: 'А'.repeat(121) }, 400);
  for (const role of ['accountant', 'staff', 'photo_staff']) {
    await first.invite({ ...managerForm, role }, 400);
    await admin(first.path + '/invitations', { method: 'POST', status: 400, body: { ...managerForm, role } });
  }
  const { data: managerInvite } = await first.invite(managerForm);
  assert.equal(managerInvite.name, managerForm.name);
  assert.deepEqual((await details(managerInvite)).data, { requiresName: false });
  await details(managerInvite, 404, adminOrigin);
  const managerLogin = await accept(managerInvite, { name: 'Подмена имени получателем' });
  assert.equal(managerLogin.data.user.name, managerForm.name);
  assert.equal(managerLogin.data.path, '/t/' + slug);
  await details(managerInvite, 404);
  const manager = asMember(managerLogin);
  const { data: managerAccess } = await manager(sessionPath);
  assert.equal(managerAccess.role, 'manager');
  assert.deepEqual(new Set(managerAccess.branches.map(({ id }) => id)), new Set(managerForm.branchIds));
  await manager(branchApi(first.service) + '/catalog/employees', {
    method: 'POST', body: { enterprise: 'service', name: 'Тестовый сотрудник' }, status: 201,
  });
  await manager(branchApi(detailing) + '/state');
  await manager(branchApi(wash) + '/state?enterprise=wash', { status: 404 });

  const receptionistForm = {
    role: 'receptionist', email: 'reception@team-invite-roles.test', name: 'Анна Соколова', branchIds: [detailing.id],
  };
  await first.invite({ ...receptionistForm, branchIds: [wash.id] }, 400);
  await first.invite({ ...receptionistForm, branchIds: [detailing.id, wash.id] }, 400);
  await first.invite({ ...receptionistForm, branchIds: [second.service.id] }, 400);
  const { data: receptionistInvite } = await first.invite(receptionistForm);
  assert.equal(receptionistInvite.role, 'receptionist');
  assert.deepEqual(receptionistInvite.employeeLinks, {});
  const receptionistLogin = await accept(receptionistInvite);
  assert.equal(receptionistLogin.data.user.name, receptionistForm.name);
  const reception = asMember(receptionistLogin);
  assert.deepEqual((await reception(sessionPath)).data.branches.map(({ id }) => id), [detailing.id]);
  const { data: receptionState } = await reception(branchApi(detailing) + '/state');
  assert.ok(Array.isArray(receptionState.orders));
  assert.equal(receptionState.inventory, undefined);
  assert.equal(receptionState.branchPlugins, undefined);
  assert.deepEqual(receptionState.expenses, []);
  assert.deepEqual(receptionState.employees, []);
  for (const path of ['/dashboard', '/dashboard/stream', '/messengers', '/messengers/tagged',
    '/telephony/exolve/calls', '/website-leads', '/inventory/products', '/staff-motivation', '/employees/worker/documents',
    '/expenses', '/finance', '/plugins', '/branch-plugins', '/workplaces']) {
    await reception(branchApi(detailing) + path, { status: 403 });
  }
  await reception(branchApi(detailing) + '/orders/example/stock-issue', { method: 'PATCH', body: {}, status: 403 });
  await reception(branchApi(detailing) + '/orders/example/payments', { method: 'POST', body: {}, status: 403 });
  await reception(branchApi(first.service) + '/state', { status: 404 });
  const memberPath = companyApi + '/members/' + receptionistLogin.data.user.id;
  await first.owner(memberPath, { method: 'PATCH', status: 400, body: { branchIds: [wash.id] } });

  const administratorForm = { role: 'administrator', email: 'admin@team-invite-roles.test', branchIds: [wash.id] };
  assert.equal((await first.invite({ ...administratorForm, branchIds: [wash.id, detailing.id] }, 400)).data.code,
    'ADMINISTRATOR_SINGLE_BRANCH_REQUIRED');
  await first.invite({ ...administratorForm, branchIds: [second.service.id] }, 400);
  const { data: administratorInvite } = await first.invite(administratorForm);
  assert.equal(administratorInvite.role, 'administrator');
  assert.deepEqual((await details(administratorInvite)).data, { requiresName: true });
  assert.equal((await accept(administratorInvite, { status: 400 })).setCookie, undefined);
  const administratorName = 'Николай Петров';
  const administratorLogin = await accept(administratorInvite, { name: administratorName });
  assert.equal(administratorLogin.data.user.name, administratorName);
  assert.equal(administratorLogin.data.path, '/t/' + slug);
  const administrator = asMember(administratorLogin);
  const { data: administratorAccess } = await administrator(sessionPath);
  assert.equal(administratorAccess.role, 'administrator');
  assert.deepEqual(administratorAccess.branches.map(({ id }) => id), [wash.id]);
  const washBase = branchApi(wash);
  await administrator(washBase + '/expenses', { method: 'POST',
    body: { enterprise: 'wash', name: 'Расход администратора', amount: 125 }, status: 201 });
  const { data: washState } = await administrator(washBase + '/state?enterprise=wash');
  assert.equal(washState.expenses[0].amount, 125);
  assert.ok(washState.washCheckoutSettings.payment);
  assert.deepEqual(washState.employeePayouts, []);
  assert.deepEqual(washState.employeeMotivationAccruals, []);
  assert.deepEqual(washState.payrollTotalsByDay, []);
  assert.equal(washState.employeePayrollBalances, undefined);
  await administrator(branchApi(detailing) + '/state?enterprise=service', { status: 404 });
  await administrator(branchApi(first.service) + '/state?enterprise=service', { status: 404 });
  const { data: booking } = await administrator(branchApi(wash) + '/orders', {
    method: 'POST', status: 201, body: {
      enterprise: 'wash', status: 'scheduled', quickWashBooking: true, scheduledAt: '2037-01-03T11:00:00+03:00',
      plate: 'А120АА777', bayId: box.id,
    },
  });
  assert.equal(booking.status, 'scheduled');
  await administrator(washBase + '/workplaces');
  await administrator(washBase + '/workplaces', { method: 'PUT', body: {}, status: 403 });
  await administrator(washBase + '/inventory/warehouses', { method: 'POST', body: {}, status: 403 });
  await administrator(washBase + '/catalog/wash-checkout-settings', { method: 'PATCH', body: {}, status: 403 });
  await administrator(washBase + '/plugins');
  await administrator(washBase + '/plugins/sbp', { method: 'PATCH', body: { enabled: true }, status: 403 });
  await administrator(washBase + '/employee-payouts/settle', { method: 'POST', body: {}, status: 403 });
  await administrator(washBase + '/staff-motivation', { method: 'PATCH', body: {}, status: 403 });
  await administrator(branchApi(wash) + '/staff-access/another-employee', { status: 403 });
  await administrator(branchApi(wash) + '/catalog/employees', {
    method: 'POST', body: { enterprise: 'wash', name: 'Запрещённое изменение настроек' }, status: 403,
  });
  for (const path of ['/billing', '/members', '/invitations']) {
    await administrator(companyApi + path, { status: 403 });
  }

  const legacyEmail = 'legacy-administrator@team-invite-roles.test';
  const { data: legacyInvite } = await first.invite({ ...administratorForm, email: legacyEmail });
  const fixture = new DatabaseSync(join(call.directory, 'platform.sqlite'));
  try {
    assert.equal(fixture.prepare('UPDATE platform_invitations SET branch_ids = ? WHERE id = ? AND accepted_at IS NULL')
      .run(JSON.stringify([wash.id, detailing.id]), legacyInvite.id).changes, 1);
    const refused = await accept(legacyInvite, { name: 'Администратор из старого приглашения', status: 400 });
    assert.equal(refused.data.code, 'INVITE_ASSIGNMENT_UNAVAILABLE');
    assert.match(refused.data.error, /должен быть один филиал/);
    assert.equal(refused.setCookie, undefined);
    assert.equal(fixture.prepare('SELECT accepted_at FROM platform_invitations WHERE id = ?').get(legacyInvite.id).accepted_at, null);
    assert.equal(fixture.prepare('SELECT id FROM platform_users WHERE email = ?').get(legacyEmail), undefined);
  } finally { fixture.close(); }

  const { data: existingInvite } = await second.invite({ ...administratorForm,
    email: managerForm.email, branchIds: [second.service.id] });
  assert.deepEqual((await details(existingInvite)).data, { requiresName: true });
  await accept(existingInvite, { status: 400 });
  const providedName = 'Мария Петрова';
  assert.equal((await accept(existingInvite, { name: providedName })).data.user.name, managerForm.name);
  const { data: invitations } = await second.owner(second.invitationPath);
  assert.equal(invitations.find(({ id }) => id === existingInvite.id).name, providedName);
  assert.equal((await manager(sessionPath)).data.user.name, managerForm.name);
});

test('SaaS wash communications use branch grants, authorized clients and the MAX worker lock', { timeout: 20_000 }, async (t) => {
  const call = await startServer(t);
  const adminSession = await call(adminOrigin, '/api/platform/login', { method: 'POST', body: { email: adminEmail, password } });
  const adminCookie = adminSession.setCookie.split(';')[0];
  const admin = (path, options = {}) => call(adminOrigin, '/api/platform' + path, { cookie: adminCookie, ...options });
  const { data: company } = await admin('/companies', { method: 'POST', status: 201,
    body: { name: 'Проверка автомойки', slug: 'wash-communications', firstBranchEnterprise: 'wash' } });
  const companyPath = `/companies/${company.id}`;
  const { data: [wash] } = await admin(`${companyPath}/branches`);
  const { data: { plan } } = await admin('/plans', { method: 'POST',
    body: { code: 'wash-communications', name: 'Проверка связи', amountKopecks: 25000, includedUsers: 3 } });
  await admin('/subscriptions', { method: 'POST', body: { tenantId: company.id, planId: plan.id, trialDays: 14 } });
  const { data: invite } = await admin(`${companyPath}/invitations`, { method: 'POST', status: 201,
    body: { email: 'owner@wash-communications.test', role: 'owner' } });
  const ownerSession = await call(loginOrigin, '/api/tenant/invitations/accept', { method: 'POST',
    body: { token: new URL(invite.link).hash.slice(1), email: invite.email, password, name: 'Владелец мойки' } });
  const ownerCookie = ownerSession.setCookie.split(';')[0];
  const base = `/t/${company.slug}/b/${wash.id}`;
  const crm = (path, options = {}) => call(loginOrigin, `/api${base}${path}`, { cookie: ownerCookie, ...options });
  const setPlugin = (key, enabled) => admin(`${companyPath}/branches/${wash.id}/plugins/${key}`, { method: 'PATCH', body: { enabled } });

  assert.equal((await crm('/messengers/max-connection', { status: 403 })).data.code, 'BRANCH_PLUGIN_UNAVAILABLE');
  assert.equal((await crm('/telephony/providers', { status: 403 })).data.code, 'BRANCH_PLUGIN_UNAVAILABLE');
  assert.equal((await crm('/integrations/avito', { status: 403 })).data.code, 'BRANCH_PLUGIN_UNAVAILABLE');
  await setPlugin('messenger', true);
  await setPlugin('telephony', true);
  await crm('/messengers', { cookie: '', status: 401 });
  await crm('/messengers?enterprise=service', { status: 404 });
  await crm('/telephony/providers?enterprise=service', { status: 404 });
  assert.equal((await crm('/messengers?enterprise=wash')).data.readOnly, true);
  assert.deepEqual((await crm('/messengers/max-connection')).data, { status: 'idle', accounts: [], pairing: { status: 'idle' } });
  assert.equal((await crm('/messengers/max-connection', { method: 'POST', body: { accountId: 'foreign' }, status: 400 })).data.error,
    'Не удалось определить аккаунт MAX.');
  assert.equal((await crm('/messengers/max-connection', { method: 'POST', body: {}, status: 503 })).data.code, 'MAX_WORKER_UNAVAILABLE');
  assert.ok((await crm('/telephony/providers?enterprise=wash')).data.providers.some(({ id }) => id === 'beeline'));
  assert.equal((await crm('/telephony/exolve/connection')).data.configured, false);
  assert.deepEqual((await crm('/telephony/exolve/events/settings')).data, { callbackUrl: null });
  assert.deepEqual((await crm('/integrations/avito')).data, { enabled: false, connection: null, connections: [] });
  assert.match((await call(loginOrigin, base, { cookie: ownerCookie })).permissionsPolicy, /microphone=\(self\)/u);
  assert.equal((await crm('/telephony/authorize-call', { method: 'POST', body: {}, status: 409 })).data.code, 'BRANCH_PLUGIN_NOT_READY');
  await setPlugin('telephony', false);
  assert.equal((await crm('/telephony/authorize-call', { method: 'POST', body: {}, status: 403 })).data.code, 'BRANCH_PLUGIN_DISABLED');
});
