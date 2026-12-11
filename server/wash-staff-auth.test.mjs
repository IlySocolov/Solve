import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createWorkspace } from './crm-workspace.mjs';
import { sendWorkspaceExport } from './platform-files.mjs';
import { normalizeWashStaffPhone } from './wash-staff-auth.mjs';

const credentials = { phone: '+7 (999) 123-45-67', pin: '012345', clientIp: '192.0.2.10' };
const invalidCredentials = { status: 401, message: 'Неверный номер телефона или пароль.' };

async function fixture(t) {
  const workspace = createWorkspace(':memory:', { branchEnterprise: 'wash' });
  const server = createServer((request, response) => {
    void workspace.handle(request, response, new URL(request.url, 'http://localhost'), {
      requireServiceSession: () => ({ account: { name: 'Администратор' } }),
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    workspace.close();
  });
  async function changeEmployee(fields, id) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/catalog/employees' + (id ? '/' + id : ''), {
      method: id ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enterprise: 'wash', ...fields }),
    });
    const employee = await response.json();
    assert.equal(response.status, id ? 200 : 201, JSON.stringify(employee));
    return employee;
  }
  return { workspace, changeEmployee };
}

test('phone normalization accepts Russian variations and complete international numbers', () => {
  assert.equal(normalizeWashStaffPhone('8 (999) 123-45-67'), '+79991234567');
  assert.equal(normalizeWashStaffPhone('9991234567'), '+79991234567');
  assert.equal(normalizeWashStaffPhone('+7 999.123.45.67'), '+79991234567');
  assert.equal(normalizeWashStaffPhone('+49 (30) 123456'), '+4930123456');
  for (const phone of ['+7 1234567', '+01 300 555 0123', '9991234567 ext 12', '++++', '', null]) {
    assert.equal(normalizeWashStaffPhone(phone), '');
  }
});

test('wash PIN uses a distinct salt and branch token, revokes sessions on reset and employee changes', async (t) => {
  const { workspace, changeEmployee } = await fixture(t);
  const other = await fixture(t);
  const employee = await changeEmployee({ name: 'Иван', phone: credentials.phone });
  const colleague = await other.changeEmployee({ name: 'Анна', phone: credentials.phone });
  assert.deepEqual(workspace.washStaffAccess(employee.id), { configured: false });
  await assert.rejects(workspace.loginWashStaff(credentials), invalidCredentials);
  for (const pin of [123456, '12345', '１２３４５６', ' 123456']) {
    await assert.rejects(workspace.setWashStaffPin(employee.id, pin), { status: 400 });
  }
  await assert.rejects(workspace.setWashStaffPin('missing', credentials.pin), { status: 404 });
  assert.deepEqual(await workspace.setWashStaffPin(employee.id, credentials.pin), { configured: true });
  await other.workspace.setWashStaffPin(colleague.id, credentials.pin);
  const hashes = workspace.db.prepare('SELECT salt, hash FROM wash_staff_pin_access WHERE employee_id = ?');
  const firstHash = hashes.get(employee.id);
  const peerHash = other.workspace.db.prepare('SELECT salt, hash FROM wash_staff_pin_access WHERE employee_id = ?').get(colleague.id);
  assert.match(firstHash.hash, /^[a-f0-9]{64}$/);
  assert.notDeepEqual(firstHash, peerHash);
  await assert.rejects(workspace.loginWashStaff({ ...credentials, pin: '123456' }), invalidCredentials);
  const session = await workspace.loginWashStaff({ ...credentials, phone: '89991234567' });
  const publicSession = { employeeId: employee.id, expiresAt: session.expiresAt };
  assert.deepEqual(workspace.resolveWashStaffSession(session.token), publicSession);
  assert.equal(other.workspace.resolveWashStaffSession(session.token), null);
  assert.match(session.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(session.token, 'base64url').length, 32);
  assert.ok(Date.parse(session.expiresAt) > Date.now());
  const storedDigest = workspace.db.prepare('SELECT token_hash AS digest FROM wash_staff_sessions').get().digest;
  assert.equal(storedDigest, createHash('sha256').update(session.token).digest('hex'));

  await changeEmployee({ phone: '79991234567' }, employee.id);
  assert.deepEqual(workspace.resolveWashStaffSession(session.token), publicSession);
  const duplicate = await changeEmployee({ name: 'Тёзка', phone: '+7 999 123-45-67' });
  assert.deepEqual(workspace.washStaffAccess(employee.id), { configured: false });
  assert.equal(workspace.resolveWashStaffSession(session.token), null);
  await assert.rejects(workspace.setWashStaffPin(duplicate.id, '654321'), { status: 409, code: 'WASH_STAFF_PHONE_DUPLICATE' });
  await assert.rejects(workspace.loginWashStaff(credentials), invalidCredentials);
  await changeEmployee({ phone: '+7 999 010-22-33' }, duplicate.id);

  assert.deepEqual(await workspace.setWashStaffPin(employee.id, '864209'), { configured: true });
  assert.notDeepEqual(hashes.get(employee.id), firstHash);
  assert.equal(workspace.resolveWashStaffSession(session.token), null);
  const newPhone = '+7 (999) 765-43-21';
  const replacement = await workspace.loginWashStaff({ ...credentials, pin: '864209' });
  await changeEmployee({ phone: newPhone }, employee.id);
  assert.equal(workspace.resolveWashStaffSession(replacement.token), null);
  assert.deepEqual(workspace.washStaffAccess(employee.id), { configured: false });

  await workspace.setWashStaffPin(employee.id, credentials.pin);
  const updated = await workspace.loginWashStaff({ ...credentials, phone: newPhone });
  workspace.logoutWashStaffSession(updated.token);
  assert.equal(workspace.resolveWashStaffSession(updated.token), null);
  const forDismissal = await workspace.loginWashStaff({ ...credentials, phone: newPhone });
  await changeEmployee({ dismissedAt: '2020-01-01' }, employee.id);
  assert.equal(workspace.resolveWashStaffSession(forDismissal.token), null);
  assert.deepEqual(workspace.washStaffAccess(employee.id), { configured: false });
  await assert.rejects(workspace.loginWashStaff({ ...credentials, phone: newPhone }), invalidCredentials);
});

test('PIN changes and revocations invalidate pending login and setup before commit', async (t) => {
  const { workspace, changeEmployee } = await fixture(t);
  const employee = await changeEmployee({ name: 'Иван', phone: credentials.phone });
  await workspace.setWashStaffPin(employee.id, credentials.pin);
  const pendingLogin = workspace.loginWashStaff(credentials);
  const rejectsPending = assert.rejects(pendingLogin, invalidCredentials);
  assert.deepEqual(await workspace.setWashStaffPin(employee.id, null), { configured: false });
  await rejectsPending;
  assert.deepEqual(workspace.db.prepare('SELECT token_hash FROM wash_staff_sessions').all(), []);

  const pendingSetup = workspace.setWashStaffPin(employee.id, credentials.pin);
  const rejectsSetup = assert.rejects(pendingSetup, { status: 409, code: 'WASH_STAFF_ACCESS_CHANGED' });
  await workspace.setWashStaffPin(employee.id, null);
  await rejectsSetup;
  assert.deepEqual(workspace.washStaffAccess(employee.id), { configured: false });
  await assert.rejects(workspace.setWashStaffPin(employee.id, credentials.pin, () => { throw new Error('revoked manager'); }), /revoked manager/);
  assert.deepEqual(workspace.washStaffAccess(employee.id), { configured: false });
});

test('concurrent phone guesses share one persistent limit across IPs, and an IP has a separate limit', async (t) => {
  const { workspace } = await fixture(t);
  const guesses = Array.from({ length: 6 }, (_, index) => workspace.loginWashStaff({
    ...credentials, phone: index % 2 ? '8 (999) 123-45-67' : '9991234567', clientIp: '192.0.2.' + (index + 1),
  }));
  const failures = (await Promise.allSettled(guesses)).map(({ reason }) => reason.status).sort();
  assert.deepEqual(failures, [401, 401, 401, 401, 401, 429]);
  // Fill the client bucket with retained failures and confirm an unrelated phone cannot bypass it.
  const clientIp = '192.0.2.30';
  const clientDigest = createHash('sha256').update('client:' + clientIp).digest('hex');
  workspace.db.prepare('INSERT INTO wash_staff_guesses (key, count, expires_at) VALUES (?, 30, ?)')
    .run(clientDigest, Date.now() + 60_000);
  await assert.rejects(workspace.loginWashStaff({ ...credentials, phone: '+4930123456', clientIp }), { status: 429 });
  await assert.rejects(workspace.loginWashStaff({ ...credentials, phone: '+4930123456', clientIp: '192.0.2.31' }), invalidCredentials);
});

test('downloaded wash database omits authentication material and preserves the live branch', async (t) => {
  const { workspace, changeEmployee } = await fixture(t);
  const employee = await changeEmployee({ name: 'Иван', phone: credentials.phone });
  await workspace.setWashStaffPin(employee.id, credentials.pin);
  const session = await workspace.loginWashStaff(credentials);
  const { hash: pinHash, salt } = workspace.db.prepare('SELECT hash, salt FROM wash_staff_pin_access').get();
  const { hash: tokenHash } = workspace.db.prepare('SELECT token_hash AS hash FROM wash_staff_sessions').get();
  const { key: guessKey } = workspace.db.prepare('SELECT key FROM wash_staff_guesses LIMIT 1').get();

  const server = createServer((request, response) => {
    void sendWorkspaceExport(response, workspace, { id: 'wash-export', enterprise: 'wash' }).catch(error => response.destroy(error));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch('http://127.0.0.1:' + server.address().port);
  assert.equal(response.status, 200);
  const bytes = Buffer.from(await response.arrayBuffer());
  for (const secret of [pinHash, salt, tokenHash, guessKey]) assert.equal(bytes.includes(secret), false);

  const tempRoot = resolve(tmpdir());
  const temporary = mkdtempSync(join(tempRoot, 'wash-staff-export-'));
  t.after(() => {
    assert.equal(dirname(temporary), tempRoot);
    assert.ok(basename(temporary).startsWith('wash-staff-export-'));
    rmSync(temporary, { recursive: true, force: true });
  });
  const file = join(temporary, 'export.sqlite');
  writeFileSync(file, bytes);
  const snapshot = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal(snapshot.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(snapshot.prepare(`
      SELECT name FROM sqlite_schema
      WHERE name IN ('wash_staff_pin_access', 'wash_staff_sessions', 'wash_staff_guesses')
    `).all(), []);
    assert.ok(snapshot.prepare("SELECT name FROM sqlite_schema WHERE name = 'wash_staff_groups'").get());
    assert.ok(snapshot.prepare("SELECT 1 FROM catalog WHERE type = 'employees' AND id = ?").get(employee.id));
  } finally {
    snapshot.close();
  }
  assert.equal(workspace.resolveWashStaffSession(session.token).employeeId, employee.id);
  assert.deepEqual(workspace.washStaffAccess(employee.id), { configured: true });
});
