import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { WASH_STAFF_RESOLVE_PATH, washStaffApiRoute, washStaffBranchCode, washStaffPath } from '../shared/wash-staff-route.mjs';
import { createWorkspace } from './crm-workspace.mjs';
import { sendJson, sendRequestError } from './http.mjs';
import { RequestError } from './orders.mjs';
import { createPlatformRouter } from './platform-router.mjs';
import { createRequestLimiter } from './request-limits.mjs';
import { createWashStaffRouter, matchWashStaffPhotoApi } from './wash-staff-router.mjs';
import { createWorkspaces } from './workspaces.mjs';

const employeeId = 'local-master';
const phone = '+79000000042';

async function fixture(t) {
  const platformDb = new DatabaseSync(':memory:');
  const first = { id: '471ba3bb-c350-4e51-9afe-5c0eff892a12', slug: 'first-service', status: 'active' };
  const second = { id: '69dc8c08-4574-4d42-a008-96d172483930', slug: 'second-service', status: 'active' };
  const tenants = [first, second];
  const memberships = new Map([
    ['owner-a', { tenant: first, role: 'owner' }],
    ['owner-b', { tenant: second, role: 'owner' }],
  ]);
  const membership = (request) => memberships.get(request.headers.cookie?.split(';')[0]);
  const identity = {
    audit() {},
    organizationById: (id) => tenants.find((tenant) => tenant.id === id),
    resolve(request, slug) {
      const current = membership(request);
      if (!current) return { status: 'signed_out' };
      return current.tenant.slug === slug ? { status: 'active', ...current } : { status: 'no_access' };
    },
    session(request) {
      return membership(request) && { user: { id: 'test-operator', name: 'Оператор' } };
    },
  };
  const branches = createWorkspaces(platformDb, '.', identity);
  const a = branches.edit('test-admin', first.id, null, { name: 'Первый автосервис' });
  const b = branches.edit('test-admin', second.id, null, { name: 'Второй автосервис' });
  const detailing = branches.edit('test-admin', first.id, null, { name: 'Детейлинг', enterprise: 'detailing' });
  const wash = branches.edit('test-admin', first.id, null, { name: 'Автомойка', enterprise: 'wash' });
  const workspaceMap = new Map([a, b, detailing, wash].map((branch) => [
    branch.id, createWorkspace(':memory:', { branchEnterprise: branch.enterprise }),
  ]));
  memberships.set('manager-a', { tenant: first, role: 'manager', branchIds: [a.id] });
  memberships.set('manager-detailing', { tenant: first, role: 'manager', branchIds: [detailing.id] });
  memberships.set('administrator-detailing', { tenant: first, role: 'administrator', branchIds: [detailing.id] });
  memberships.set('receptionist-a', { tenant: first, role: 'receptionist', branchIds: [a.id] });
  memberships.set('photo-a', { tenant: first, role: 'photo_staff', branchIds: [a.id], employeeLinks: { [a.id]: employeeId } });
  memberships.set('receptionist-detailing', { tenant: first, role: 'receptionist', branchIds: [detailing.id] });
  memberships.set('staff-wash', { tenant: first, role: 'staff', branchIds: [wash.id], employeeLinks: { [wash.id]: employeeId } });
  memberships.set('accountant', { tenant: first, role: 'accountant', branchIds: [a.id] });
  const workspaces = {
    ...branches,
    withWorkspace(branch, callback) {
      assert.ok(workspaceMap.has(branch.id), 'The request opened an unexpected branch database');
      return callback(workspaceMap.get(branch.id));
    },
  };
  const disabled = new Set();
  const readOnly = new Set();
  const billing = { access: (id) => ({ canRead: !disabled.has(id), canWrite: !disabled.has(id) && !readOnly.has(id) }) };
  const withoutSms = new Set();
  const messages = [];
  let now = Date.now();
  const requestLimits = createRequestLimiter(platformDb, { clock: () => now });
  const staff = createWashStaffRouter({
    identity, billing, workspaces, clientIp: () => '192.0.2.19', requestLimits, secureCookies: true,
  });
  const platform = createPlatformRouter({
    identity, billing, workspaces, requestLimits,
    washStaffSms: {
      enabled: (id) => workspaceMap.has(id) && !withoutSms.has(id),
      ready: async () => true,
      async sendSms({ beforeSend, ...message }) {
        beforeSend?.();
        messages.push(message);
        return { id: 'emulated-' + messages.length };
      },
    },
  });
  const errors = [];
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    try {
      if (url.pathname === WASH_STAFF_RESOLVE_PATH) return await staff(request, response, [null, 'resolve']);
      const staffRoute = washStaffApiRoute.exec(url.pathname)?.slice(1) ?? matchWashStaffPhotoApi(url.pathname);
      if (staffRoute) return await staff(request, response, staffRoute);
      await platform(request, response, url);
    } catch (error) {
      if (error instanceof RequestError) return sendRequestError(response, error);
      errors.push(error);
      sendJson(response, 500, { error: error.message });
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    for (const workspace of workspaceMap.values()) workspace.close();
    platformDb.close();
    assert.deepEqual(errors, []);
  });
  async function call(path, status, { body, method = body === undefined ? 'GET' : 'POST', cookie } = {}) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + path, {
      method,
      headers: { ...(cookie && { cookie }), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = response.headers.get('content-type')?.includes('application/json')
      ? await response.json() : Buffer.from(await response.arrayBuffer());
    assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(data));
    return { data, cookie: response.headers.get('set-cookie') };
  }
  function employee(branch, fields) {
    workspaceMap.get(branch.id).db.prepare(`
      INSERT INTO catalog (enterprise, type, id, document) VALUES (?, 'employees', ?, ?)
      ON CONFLICT(enterprise, type, id) DO UPDATE SET document = excluded.document
    `).run(branch.enterprise === 'wash' ? 'wash' : 'service', employeeId, JSON.stringify({ id: employeeId, name: branch.name, ...fields }));
  }
  function order(branch, id, fields) {
    const workspace = workspaceMap.get(branch.id);
    const enterprise = branch.enterprise === 'wash' ? 'wash' : 'service';
    workspace.db.prepare(`
      INSERT INTO orders (enterprise, id, number, document) VALUES (?, ?, ?, ?)
      ON CONFLICT(enterprise, id) DO UPDATE SET document = excluded.document
    `).run(enterprise, id, fields.number, JSON.stringify({
      id, enterprise, status: 'in_progress', ...fields,
    }));
  }
  return {
    a, b, detailing, wash, first, second, employee, order, call, messages, disabled, readOnly, withoutSms, workspaces: workspaceMap, branches,
    revoke: (cookie) => { memberships.get(cookie).status = 'revoked'; },
    archive: (branch) => branches.edit('test-admin', branch.tenantId, branch.id, { status: 'archived' }),
    afterCooldown: () => { now += 60_001; },
  };
}

const publicApi = (branch) => '/api' + washStaffPath(branch.id);
const workspaceApi = (tenant, branch) => '/api/t/' + tenant.slug + '/b/' + branch.id;
const accessApi = (tenant, branch) => workspaceApi(tenant, branch) + '/staff-access/' + employeeId;

test('workplace settings obey branch and role access and preserve order references', async (t) => {
  const { a, b, detailing, wash, first, second, call, employee, order, workspaces, readOnly,
    withoutSms, disabled, revoke, archive } = await fixture(t);
  const owner = { cookie: 'owner-a' };
  const pin = '012345';
  const crm = (branch, tenant = first) => workspaceApi(tenant, branch) + '/workplaces';
  const staff = (branch) => publicApi(branch) + '/workplaces';
  const update = (path, cookie, revision, workplaces, status = 200) =>
    call(path, status, { cookie, method: 'PUT', body: { revision, workplaces } });
  const read = async (path, cookie, status = 200) => (await call(path, status, { cookie })).data;

  await read(crm(a), undefined, 401);
  await read(staff(a), owner.cookie, 401);
  await read(crm(a), 'owner-b', 403);
  await read(crm(a, second), 'owner-b', 404);
  await read(crm(b), owner.cookie, 404);
  await read(crm(detailing), 'photo-a', 404);
  await read(crm(a), 'staff-wash', 404);
  await read(crm(a), 'accountant', 403);
  await read(crm(a), 'photo-a', 403);
  await read(crm(detailing), 'receptionist-detailing', 403);

  let serviceSession;
  for (const [branch, cookie] of [[a, 'photo-a'], [detailing, 'manager-detailing'], [wash, 'staff-wash']]) {
    const isWash = branch.enterprise === 'wash';
    const label = isWash ? 'Бокс' : 'Пост';
    const changedCode = isWash ? 'WASH_BOXES_CHANGED' : 'SERVICE_POSTS_CHANGED';
    employee(branch, { phone });
    withoutSms.add(branch.id);
    await call(accessApi(first, branch), 200, { ...owner, method: 'PATCH', body: { pin } });
    const { cookie: header } = await call(publicApi(branch) + '/login', 200, { body: { phone, pin } });
    const pinSession = header.split(';')[0];
    if (branch === a) serviceSession = pinSession;
    if (branch !== a) {
      await read(staff(branch), serviceSession, 401);
      const wrongBranchCookie = serviceSession.replace(a.id, branch.id);
      await update(staff(branch), wrongBranchCookie, '0'.repeat(64), [], 401);
    }

    const initial = await read(crm(branch), cookie);
    assert.deepEqual(initial, { enterprise: branch.enterprise, workplaces: initial.workplaces, revision: initial.revision, canWrite: true });
    assert.match(initial.revision, /^[a-f\d]{64}$/);
    const editablePath = branch === detailing ? crm(branch) : staff(branch);
    const editorCookie = branch === detailing ? cookie : pinSession;
    if (branch === detailing) {
      await read(staff(branch), pinSession, 403);
      await update(staff(branch), pinSession, initial.revision,
        [...initial.workplaces, { name: 'Запрещённое изменение', active: true }], 403);
      assert.deepEqual(await read(crm(branch), cookie), initial);
      assert.deepEqual(await read(crm(branch), 'administrator-detailing'), { ...initial, canWrite: false });
      await update(crm(branch), 'administrator-detailing', initial.revision, initial.workplaces, 403);
      await update(crm(branch), 'receptionist-detailing', initial.revision, initial.workplaces, 403);
    } else assert.deepEqual(await read(staff(branch), pinSession), initial);
    await update(crm(branch), cookie, undefined, initial.workplaces, 400);
    await update(editablePath, editorCookie, initial.revision, [{ name: label }], 400);

    const created = (await update(crm(branch), cookie, initial.revision, [
      { name: `${label} проверки 1`, active: true }, { name: `${label} проверки 2`, active: true }, ...initial.workplaces,
    ])).data;
    const [firstPlace, secondPlace, ...previousEntries] = created.workplaces;
    assert.equal(firstPlace.name, `${label} проверки 1`);
    assert.notEqual(firstPlace.id, secondPlace.id);
    if (branch === detailing) {
      await call(staff(branch), 403, { cookie: pinSession, method: 'PUT', body: {
        revision: created.revision,
        removedIds: [firstPlace.id],
        workplaces: [{ ...secondPlace, active: false }, ...previousEntries],
      } });
      assert.deepEqual(await read(crm(branch), cookie), created);
    }
    const orderId = 'historic-workplace';
    order(branch, orderId, { number: 23, employeeId, bayId: firstPlace.id });
    const renamed = (await update(editablePath, editorCookie, created.revision, [
      { ...secondPlace, active: false }, { ...firstPlace, name: `${label} с новым названием` }, ...previousEntries,
    ])).data;
    assert.deepEqual(renamed.workplaces, [
      { ...secondPlace, active: false }, { ...firstPlace, name: `${label} с новым названием` }, ...previousEntries,
    ]);
    assert.deepEqual(await read(crm(branch), owner.cookie), renamed);
    assert.equal((await update(crm(branch), cookie, created.revision, created.workplaces, 409)).data.code, changedCode);
    assert.equal((await update(editablePath, editorCookie, renamed.revision,
      renamed.workplaces.map((entry) => ({ ...entry, active: false })), 409)).data.code,
      isWash ? 'WASH_BOX_HAS_BOOKINGS' : 'SERVICE_POST_HAS_BOOKINGS');
    const storedOrder = workspaces.get(branch.id).db.prepare('SELECT document FROM orders WHERE id = ?').get(orderId);
    assert.equal(JSON.parse(storedOrder.document).bayId, firstPlace.id);

    readOnly.add(first.id);
    const readers = [[crm(branch), cookie], ...(branch === detailing ? [] : [[staff(branch), pinSession]])];
    for (const [path, session] of readers) {
      assert.equal((await read(path, session)).canWrite, false);
      await update(path, session, renamed.revision, renamed.workplaces, 403);
    }
    readOnly.delete(first.id);

    if (isWash) {
      const boxes = workspaces.get(branch.id).saveWashBoxes({ boxes: [...renamed.workplaces, { name: `${label} проверки 3` }] }, 'platform-admin');
      assert.equal(boxes.length, renamed.workplaces.length + 1);
      assert.equal((await update(staff(branch), pinSession, renamed.revision, renamed.workplaces, 409)).data.code, changedCode);
    }
    await call(accessApi(first, branch), 200, { ...owner, method: 'PATCH', body: { pin: null } });
    await read(staff(branch), pinSession, 401);
  }

  assert.equal((await read(workspaceApi(first, a) + '/state', 'photo-a', 403)).error,
    'Для вашей роли доступна фотосъёмка по назначенным нарядам.');
  revoke('photo-a');
  await read(crm(a), 'photo-a', 403);
  disabled.add(first.id);
  await read(crm(a), owner.cookie, 403);
  await read(staff(a), serviceSession, 404);
  disabled.delete(first.id);
  archive(a);
  await read(crm(a), owner.cookie, 404);
  await read(staff(a), serviceSession, 404);
});

test('service and detailing can remove posts while preserving order history and other edits', async (t) => {
  const { a, b, detailing, wash, first, call, order, workspaces, readOnly } = await fixture(t);
  for (const [branch, cookie] of [[a, 'manager-a'], [detailing, 'manager-detailing']]) {
    const path = workspaceApi(first, branch) + '/workplaces';
    const read = async () => (await call(path, 200, { cookie })).data;
    const save = async (revision, workplaces, removedIds, status = 200, target = path) =>
      (await call(target, status, { cookie, method: 'PUT', body: { revision, workplaces, removedIds } })).data;
    const original = await read();
    const created = await save(original.revision, [
      { name: 'Пост с записью', active: true }, { name: 'Прежний пост', active: true }, ...original.workplaces,
    ]);
    const [busy, historical, ...others] = created.workplaces;
    const orderId = 'historic-workplace';
    order(branch, 'active-booking', { number: 123, bayId: busy.id });
    order(branch, orderId, { number: 124, status: 'ready', bayId: historical.id });
    const newPost = { name: historical.name, active: true };

    const blocked = await save(created.revision, [historical, ...others, { ...newPost, name: 'Новый пост' }], [busy.id], 409);
    assert.equal(blocked.code, 'SERVICE_POST_HAS_BOOKINGS');
    assert.deepEqual(blocked.conflict, { bayId: busy.id });
    assert.deepEqual(await read(), created);

    await save(created.revision, [busy, ...others, newPost], [historical.id], 404, workspaceApi(first, b) + '/workplaces');
    readOnly.add(first.id);
    await save(created.revision, [busy, ...others, newPost], [historical.id], 403);
    readOnly.delete(first.id);
    assert.equal((await save(created.revision, [busy, ...others, newPost], undefined, 409)).code, 'SERVICE_POSTS_CHANGED');
    await save(created.revision, created.workplaces, [historical.id], 400);
    await save(created.revision, [busy, ...others, newPost], [historical.id, historical.id], 400);

    const updated = await save(created.revision, [busy, ...others, newPost], [historical.id]);
    assert.deepEqual(await read(), updated);
    assert.notEqual(updated.revision, created.revision);
    assert.deepEqual(updated.workplaces[0], busy);
    assert.ok(!updated.workplaces.some(({ id }) => id === historical.id));
    const replacement = updated.workplaces.at(-1);
    assert.equal(replacement.name, historical.name);
    assert.notEqual(replacement.id, historical.id);
    assert.equal((await save(created.revision, created.workplaces, undefined, 409)).code, 'SERVICE_POSTS_CHANGED');
    assert.equal((await save(updated.revision, [...updated.workplaces, historical], undefined, 409)).code, 'SERVICE_POSTS_CHANGED');
    const workspace = workspaces.get(branch.id);
    const storedOrder = workspace.db.prepare('SELECT document FROM orders WHERE id = ?').get(orderId);
    const removed = workspace.db.prepare("SELECT document, deleted_at FROM catalog WHERE type = 'bays' AND id = ?").get(historical.id);
    assert.equal(JSON.parse(storedOrder.document).bayId, historical.id);
    assert.equal(JSON.parse(removed.document).name, historical.name);
    assert.ok(removed.deleted_at);
  }

  const washPath = workspaceApi(first, wash) + '/workplaces';
  const washSession = { cookie: 'owner-a' };
  const { data: { revision, workplaces } } = await call(washPath, 200, washSession);
  await call(washPath, 400, { ...washSession, method: 'PUT', body: { revision, workplaces, removedIds: ['some-box'] } });
});

test('service staff QR and manual code isolate same-number employees, PIN changes and branch exports', async (t) => {
  const { a, b, first, second, detailing, call, employee, messages, disabled, workspaces, branches, archive, afterCooldown } = await fixture(t);
  const accessA = accessApi(first, a);
  const accessB = accessApi(second, b);
  const ownerA = { cookie: 'owner-a' };
  const ownerB = { cookie: 'owner-b' };
  const managerA = { cookie: 'manager-a' };
  const signIn = (branch, pin, status = 200) => call(publicApi(branch) + '/login', status, { body: { phone, pin } });
  const session = (branch, cookie, status = 200) => call(publicApi(branch) + '/session', status, { cookie });

  for (const branch of [a, b, detailing]) {
    for (const code of [washStaffBranchCode(branch.id), branch.id]) {
      assert.deepEqual((await call(WASH_STAFF_RESOLVE_PATH, 200, { body: { code } })).data, { branchId: branch.id });
    }
  }
  await signIn(detailing, '123456', 401);
  await session(a, null, 401);

  employee(a, {});
  employee(b, { phone });
  await call(accessA, 403, { cookie: 'receptionist-a', body: {} });
  await call(accessApi(first, b), 404, { ...ownerA, body: {} });
  await call(accessA, 400, { ...managerA, body: { phone } });
  await call(accessA, 409, { ...managerA, body: {} });
  assert.equal(messages.length, 0);

  employee(a, { phone: '8 (900) 000-00-42' });
  assert.deepEqual((await call(accessA, 200, managerA)).data, { configured: false, smsAvailable: true });
  const initialManual = await call(accessA, 200, { ...managerA, method: 'PATCH', body: { pin: '012345' } });
  assert.equal(initialManual.data.configured, true);
  assert.deepEqual((await call(accessA, 200, managerA)).data, { configured: true, smsAvailable: true });
  await signIn(a, '012345');
  const issuedA = await call(accessA, 200, { ...managerA, body: {} });
  assert.equal(issuedA.data.configured, true);
  assert.equal(issuedA.data.smsAvailable, true);
  assert.equal(issuedA.data.sent, true);
  const pinA = /\nПароль: ([0-9]{6})$/.exec(messages[0].text)?.[1];
  assert.match(pinA, /^[0-9]{6}$/);
  assert.equal(messages[0].phone, phone);
  assert.equal(messages[0].branchId, a.id);
  const aliasA = branches.staffSmsAlias(a.id);
  assert.equal(messages[0].text, `Логин для входа в Солв: ${phone}\nПароль: ${pinA}`);
  assert.equal(branches.staffBranchFromSmsAlias(aliasA)?.id, a.id);
  assert.doesNotMatch(JSON.stringify(issuedA.data), new RegExp(pinA));
  await signIn(b, pinA, 401);

  const activeA = await signIn(a, pinA);
  assert.equal(activeA.data.employee.name, a.name);
  assert.equal(activeA.data.branch.id, a.id);
  assert.match(activeA.cookie, /^__Host-solve-wash-staff-/);
  assert.match(activeA.cookie, /; HttpOnly/);
  assert.match(activeA.cookie, /; Secure/);
  assert.doesNotMatch(activeA.cookie, /; Domain=/i);
  const cookieA = activeA.cookie.split(';')[0];
  await session(b, cookieA, 401);
  await session(b, cookieA.replace(a.id, b.id), 401);
  await session(detailing, cookieA, 401);
  await call(publicApi(detailing) + '/orders/service-order/photos', 404, { cookie: cookieA });
  await call(accessA, 401, { cookie: cookieA });

  afterCooldown();
  await call(accessB, 200, { ...ownerB, body: {} });
  const pinB = /\nПароль: ([0-9]{6})$/.exec(messages[1].text)?.[1];
  const aliasB = branches.staffSmsAlias(b.id);
  assert.notEqual(aliasB, aliasA);
  assert.equal(messages[1].text, `Логин для входа в Солв: ${phone}\nПароль: ${pinB}`);
  assert.equal(branches.staffBranchFromSmsAlias(aliasB)?.id, b.id);
  const activeB = await signIn(b, pinB);
  assert.equal(activeB.data.employee.name, b.name);
  const cookieB = activeB.cookie.split(';')[0];
  await session(a, cookieB.replace(b.id, a.id), 401);

  const db = workspaces.get(a.id).db;
  const { hash, salt } = db.prepare('SELECT hash, salt FROM wash_staff_pin_access WHERE employee_id = ?').get(employeeId);
  const { tokenHash } = db.prepare('SELECT token_hash AS tokenHash FROM wash_staff_sessions WHERE employee_id = ?').get(employeeId);
  const exported = (await call(workspaceApi(first, a) + '/export', 200, ownerA)).data;
  for (const credential of [hash, salt, tokenHash]) assert.equal(exported.includes(credential), false);
  await session(a, cookieA);

  await call(accessA, 429, { ...ownerA, body: {} });
  assert.equal(messages.length, 2);
  const replacement = pinA === '012345' ? '654321' : '012345';
  await call(accessA, 200, { ...ownerA, method: 'PATCH', body: { pin: replacement } });
  await session(a, cookieA, 401);
  await signIn(a, pinA, 401);
  const replacementSession = (await signIn(a, replacement)).cookie.split(';')[0];
  await call(accessA, 200, { ...ownerA, method: 'PATCH', body: { pin: null } });
  assert.equal((await call(accessA, 200, ownerA)).data.configured, false);
  await session(a, replacementSession, 401);
  await session(b, cookieB);

  disabled.add(second.id);
  await session(b, cookieB, 404);
  disabled.delete(second.id);
  archive(b);
  assert.equal(branches.staffBranchFromSmsAlias(aliasB), null);
  await session(b, cookieB, 404);
  await call(WASH_STAFF_RESOLVE_PATH, 404, { body: { code: washStaffBranchCode(b.id) } });
});

test('service staff initial manual PIN is available when the branch has no SMS provider', async (t) => {
  const { a, first, employee, call, messages, withoutSms } = await fixture(t);
  const owner = { cookie: 'owner-a' };
  const access = accessApi(first, a);
  const pin = '012345';
  employee(a, { phone });
  withoutSms.add(a.id);
  assert.equal(Boolean((await call(access, 200, owner)).data.smsAvailable), false);
  assert.equal((await call(access, 503, { ...owner, body: {} })).data.code, 'WASH_STAFF_SMS_UNAVAILABLE');
  assert.equal((await call(access, 200, { ...owner, method: 'PATCH', body: { pin } })).data.configured, true);
  assert.equal((await call(publicApi(a) + '/login', 200, { body: { phone, pin } })).data.employee.id, employeeId);
  assert.equal(messages.length, 0);
});

test('service staff sees assigned work and uses photos without customer or financial fields', async (t) => {
  const { a, b, first, second, employee, order, call, messages, readOnly, workspaces, afterCooldown } = await fixture(t);
  for (const [tenant, branch, owner] of [[first, a, 'owner-a'], [second, b, 'owner-b']]) {
    employee(branch, { phone });
    await call(accessApi(tenant, branch), 200, { cookie: owner, body: {} });
    afterCooldown();
  }
  const approved = { id: 'my-work', name: 'Полировка', employeeId, kind: 'service', price: 2500, costPrice: 300 };
  order(a, 'assigned', {
    number: 10, clientName: 'Клиент для проверки', phone: '+79999999999', payments: [{ amount: 2500 }],
    items: [
      approved,
      { ...approved, id: 'unapproved', name: 'Ждёт согласования', approval: 'pending' },
      { ...approved, id: 'peer-work', name: 'Работа другого мастера', employeeId: 'peer' },
      { ...approved, id: 'my-part', name: 'Деталь', kind: 'part' },
    ],
  });
  order(a, 'unassigned', { number: 11, employeeId: 'peer' });
  order(a, 'closed', { number: 12, status: 'delivered', employeeId, items: [approved] });
  order(a, 'estimate', { number: 13, status: 'queued', items: [{ ...approved, approval: 'pending' }] });
  order(a, 'booked', { number: 14, status: 'scheduled', employeeId, items: [approved] });
  order(b, 'foreign', { number: 20, employeeId, items: [approved] });
  const signin = async (branch, message) => {
    const pin = /\nПароль: ([0-9]{6})$/.exec(message.text)?.[1];
    return call(publicApi(branch) + '/login', 200, { body: { phone, pin } });
  };
  const staffA = await signin(a, messages[0]);
  const staffB = await signin(b, messages[1]);
  const employeeA = { cookie: staffA.cookie.split(';')[0] };
  const employeeB = { cookie: staffB.cookie.split(';')[0] };
  assert.deepEqual(new Set(staffA.data.orders.map(({ id }) => id)), new Set(['assigned', 'booked']));
  const orderView = (id) => publicApi(a) + '/session?order=' + id;
  const { data: { order: view } } = await call(orderView('assigned'), 200, employeeA);
  assert.deepEqual(view.items.map(({ id }) => id), [approved.id]);
  for (const privateField of ['clientName', 'phone', 'payments', 'total']) assert.equal(Object.hasOwn(view, privateField), false);
  for (const privateField of ['price', 'costPrice']) assert.equal(Object.hasOwn(view.items[0], privateField), false);
  for (const id of ['unassigned', 'closed', 'estimate', 'foreign']) await call(orderView(id), 404, employeeA);

  const photoPath = (branch, id) => publicApi(branch) + '/orders/' + id + '/photos';
  const base64 = 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAAAZ0lEQVR4nM3OQQEAIBCAMCSIYUxlfP9XQJZga59LicRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjMRIjL8D0wMkSgE4qqniegAAAABJRU5ErkJggg==';
  const body = { stage: 'repair', name: 'Фото для проверки.png', base64, uploadedById: 'spoofed' };
  for (const id of ['unassigned', 'closed', 'estimate', 'foreign']) {
    await call(photoPath(a, id), 404, { ...employeeA, body });
  }
  const { data: photo } = await call(photoPath(a, 'assigned'), 201, { ...employeeA, body });
  const { uploadedBy } = workspaces.get(a.id).db.prepare(`
    SELECT uploaded_by_id AS uploadedBy FROM service_order_photos WHERE order_id = 'assigned' AND id = ?
  `).get(photo.id);
  assert.equal(uploadedBy, employeeId);
  assert.equal((await call(photoPath(a, 'assigned') + '/' + photo.id, 200, employeeA)).data.toString('base64'), base64);
  readOnly.add(first.id);
  assert.equal((await call(orderView('assigned'), 200, employeeA)).data.branch.readOnly, true);
  await call(photoPath(a, 'assigned'), 403, { ...employeeA, body });
  await call(photoPath(a, 'assigned') + '/' + photo.id, 200, employeeA);
  readOnly.delete(first.id);
  await call(photoPath(b, 'foreign') + '/' + photo.id, 404, employeeB);
  order(a, 'assigned', { number: 10, employeeId: 'peer' });
  await call(photoPath(a, 'assigned') + '/' + photo.id, 404, employeeA);
});
