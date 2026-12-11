import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createIdentity } from './platform-identity.mjs';

const options = { adminEmail: '', adminPassword: '', totpEnabled: false, secureCookies: false };
const password = 'Test owner onboarding passphrase';
const request = { headers: {} };
const response = { setHeader() {} };
const conflict = { status: 409 };

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return { db, identity: createIdentity(db, options) };
}

function company(identity, slug) {
  return identity.createOrganization(null, { slug, name: slug });
}

function invite(identity, tenant, email, role = 'owner') {
  return identity.invite(null, tenant.id, { email, role });
}

function accept(identity, invitation) {
  return identity.acceptInvite(request, response, { token: invitation.link.split('#')[1], email: invitation.email, password });
}

function activeOwners(identity, tenant) {
  return identity.members(tenant.id).filter(({ role, status }) => role === 'owner' && status === 'active');
}

test('one owner invitation reserves the company role until accepted, revoked or expired', async (t) => {
  const { db, identity } = fixture(t);
  const tenant = company(identity, 'owner-reservation');
  const other = company(identity, 'other-company');
  const candidate = 'candidate@example.test';
  const memberEmail = 'manager@example.test';
  const { user: manager } = await accept(identity, invite(identity, tenant, memberEmail, 'manager'));
  const initial = invite(identity, tenant, candidate);

  assert.throws(() => invite(identity, tenant, 'different@example.test'), conflict);
  assert.throws(() => identity.updateMember(manager.id, tenant.id, manager.id, { role: 'owner' }), conflict);
  assert.equal(invite(identity, other, candidate).status, 'pending');

  const replacement = invite(identity, tenant, candidate.toUpperCase());
  await assert.rejects(accept(identity, initial), { status: 404 });
  identity.revokeInvite(null, tenant.id, replacement.id);
  const expires = invite(identity, tenant, 'different@example.test');
  db.prepare('UPDATE platform_invitations SET expires_at = ? WHERE id = ?').run(new Date(0).toISOString(), expires.id);
  const { user: owner } = await accept(identity, invite(identity, tenant, candidate));

  assert.deepEqual(activeOwners(identity, tenant).map(({ id }) => id), [owner.id]);
  assert.throws(() => invite(identity, tenant, 'second@example.test'), conflict);
  assert.throws(() => identity.updateMember(null, tenant.id, manager.id, { role: 'owner' }), conflict);
  assert.throws(() => identity.updateMember(owner.id, tenant.id, owner.id, { status: 'revoked' }), conflict);
  assert.throws(() => identity.updateMember(null, tenant.id, owner.id, { role: 'manager' }), conflict);
  assert.equal(identity.updateMember(null, tenant.id, manager.id, { role: 'owner', status: 'revoked' }).status, 'revoked');
  assert.throws(() => identity.updateMember(null, tenant.id, manager.id, { status: 'active' }), conflict);
});

test('only one legacy invitation can activate an owner when accepted concurrently', async (t) => {
  const { db, identity } = fixture(t);
  const tenant = company(identity, 'shared-legacy-invitations');
  const first = invite(identity, tenant, 'first@example.test');
  const oldToken = randomBytes(32).toString('hex');
  const hash = createHash('sha256').update(oldToken).digest('hex');
  db.prepare(`
    INSERT INTO platform_invitations (id, token_hash, tenant_id, email, role, created_at, expires_at)
    VALUES ('legacy-invite', ?, ?, 'legacy@example.test', 'owner', ?, ?)
  `).run(hash, tenant.id, first.createdAt, first.expiresAt);

  const results = await Promise.allSettled([
    accept(identity, first),
    accept(identity, { link: `/invite#${oldToken}`, email: 'legacy@example.test' }),
  ]);
  assert.equal(results.filter(({ status }) => status === 'fulfilled').length, 1);
  assert.equal(results.find(({ status }) => status === 'rejected').reason.status, 409);
  assert.equal(activeOwners(identity, tenant).length, 1);
  assert.deepEqual(identity.invites(tenant.id).map(({ status }) => status).sort(), ['accepted', 'pending']);
});

test('legacy active owners are preserved and an administrator can reduce them to one', async (t) => {
  const { db, identity } = fixture(t);
  const tenant = company(identity, 'legacy-active-owners');
  const { user: first } = await accept(identity, invite(identity, tenant, 'first@example.test'));
  const { user: second } = await accept(identity, invite(identity, tenant, 'second@example.test', 'manager'));
  const { user: third } = await accept(identity, invite(identity, tenant, 'third@example.test', 'manager'));
  db.exec('DROP TRIGGER platform_company_owner_insert; DROP TRIGGER platform_company_owner_update;');
  const rawPromotion = db.prepare("UPDATE platform_memberships SET role = 'owner' WHERE tenant_id = ? AND user_id = ?");
  rawPromotion.run(tenant.id, second.id);

  const migrated = createIdentity(db, options);
  assert.deepEqual(activeOwners(migrated, tenant).map(({ id }) => id), [first.id, second.id]);
  assert.throws(() => rawPromotion.run(tenant.id, third.id), /Company already has an active owner/);
  assert.throws(() => migrated.updateMember(null, tenant.id, third.id, { role: 'owner' }), conflict);
  assert.equal(migrated.updateMember(null, tenant.id, second.id, { role: 'manager' }).status, 'active');
  assert.deepEqual(activeOwners(migrated, tenant).map(({ id }) => id), [first.id]);
  assert.throws(() => migrated.updateMember(null, tenant.id, first.id, { role: 'manager' }), conflict);
});

test('only platform-authorized member updates rename the account and refresh its company teams', async (t) => {
  const { identity } = fixture(t);
  const tenant = company(identity, 'renaming-first');
  const other = company(identity, 'renaming-second');
  const email = 'renamed@example.test';
  const { user } = await accept(identity, invite(identity, tenant, email));
  await accept(identity, invite(identity, other, email, 'manager'));
  const previous = [identity.teamRevision(tenant.id), identity.teamRevision(other.id)];

  assert.throws(() => identity.updateMember(user.id, tenant.id, user.id, { name: 'No' }), { status: 403 });
  assert.throws(() => identity.updateMember(null, tenant.id, user.id, { name: '   ' }, { allowNameUpdate: true }), { status: 400 });
  assert.throws(() => identity.updateMember(null, tenant.id, user.id, { name: 'New', role: 'manager' }, { allowNameUpdate: true }), conflict);
  assert.equal(identity.members(tenant.id)[0].name, email);

  const saved = identity.updateMember(null, tenant.id, user.id, { name: '  Анна Иванова  ' }, { allowNameUpdate: true });
  assert.equal(saved.name, 'Анна Иванова');
  assert.equal(identity.members(other.id)[0].name, saved.name);
  assert.notEqual(identity.teamRevision(tenant.id), previous[0]);
  assert.notEqual(identity.teamRevision(other.id), previous[1]);
  assert.equal(identity.auditList().filter(({ action }) => action === 'company.member_renamed').length, 2);
});
