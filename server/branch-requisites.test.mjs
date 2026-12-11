import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createPlatformRouter } from './platform-router.mjs';
import { createRequestLimiter } from './request-limits.mjs';
import { createWorkspaces } from './workspaces.mjs';

test('branch requisites are maintained by the platform owner and scoped to company readers', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const company = { id: 'my-company', slug: 'my-company', status: 'active' };
  const other = { id: 'other-company', slug: 'other-company', status: 'active' };
  const organizationById = (id) => [company, other].find((item) => item.id === id);
  const identity = {
    audit() {},
    organizationById,
    teamRevision() { return 1; },
    session(request, realm) {
      if (request.actor.realm !== realm) return null;
      return { user: { id: 'fixture-user', platformRole: request.actor.role } };
    },
    resolve(request, slug) {
      const { tenant, role, branchIds } = request.actor;
      if (tenant?.slug !== slug) return { status: 'no_access' };
      return { status: 'active', tenant, role, branchIds };
    },
  };
  const workspaces = createWorkspaces(db, 'unused-directory', identity);
  const billing = { access() { return { canRead: true, canWrite: true }; } };
  const router = createPlatformRouter({ identity, billing, workspaces, requestLimits: createRequestLimiter(db) });
  const admin = { realm: 'platform', role: 'owner' };
  const support = { realm: 'platform', role: 'support' };
  const customer = { realm: 'tenant', role: 'owner', tenant: company };

  async function call(actor, path, method = 'GET', body) {
    const request = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), {
      actor, method, headers: body ? { 'content-type': 'application/json' } : {},
    });
    let data;
    await router(request, {
      writeHead() {},
      end(content) { data = JSON.parse(content); },
    }, new URL(path, 'http://localhost'));
    return data;
  }

  const adminList = `/api/platform/companies/${company.id}/branches`;
  const branch = await call(admin, adminList, 'POST', {
    name: 'Автомойка', address: 'Рабочий адрес', enterprise: 'wash',
    requisites: { legalName: '  ООО Мойка  ', inn: '7701234567', bankAccount: '01234567890123456789' },
  });
  const otherBranch = workspaces.edit(admin.id, other.id, null, { name: 'Другой филиал', enterprise: 'wash' });
  assert.equal(otherBranch.requisites, null);
  assert.equal(branch.requisites.legalName, 'ООО Мойка');
  const branchUrl = `${adminList}/${branch.id}`;

  for (const role of ['finance', 'viewer']) await assert.rejects(call({ ...support, role }, adminList), { status: 403 });
  await assert.rejects(call(support, `/api/platform/companies/${company.id}/team-roster`), { status: 403 });

  await assert.rejects(call(support, branchUrl, 'PATCH', { requisites: null }), { status: 403 });
  await assert.rejects(call(customer, `/api/t/${company.slug}/branches/${branch.id}`, 'PATCH', { requisites: null }), { status: 405 });
  await assert.rejects(call(admin, branchUrl, 'PATCH', { name: 'Невалидное изменение', requisites: { bankBik: '123' } }), { status: 400 });
  assert.equal((await call(admin, adminList))[0].name, 'Автомойка');

  const updated = await call(admin, branchUrl, 'PATCH', { requisites: { legalAddress: 'Юридический адрес', kpp: '770101001' } });
  await call(support, branchUrl, 'PATCH', { address: 'Новый рабочий адрес' });
  assert.equal(updated.requisites.inn, '7701234567');
  const sessionUrl = `/api/tenant/session?slug=${company.slug}`;
  const ownSession = await call(customer, sessionUrl);
  assert.equal(ownSession.branches[0].address, 'Новый рабочий адрес');
  assert.deepEqual(ownSession.branches[0].requisites, updated.requisites);
  const manager = { ...customer, role: 'manager', branchIds: [branch.id] };
  assert.deepEqual((await call(manager, sessionUrl)).branches[0].requisites, updated.requisites);
  assert.deepEqual((await call({ ...manager, branchIds: [] }, sessionUrl)).branches, []);
  assert.equal((await call({ ...customer, tenant: other }, sessionUrl)).branches, undefined);

  await call(admin, branchUrl, 'PATCH', { requisites: null });
  assert.equal((await call(customer, sessionUrl)).branches[0].requisites, null);
});
