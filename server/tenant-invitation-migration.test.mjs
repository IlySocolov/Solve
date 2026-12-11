import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createIdentity } from './platform-identity.mjs';

test('upgrading company invitations keeps existing assignments and owner protections', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys = ON');
  const options = { adminEmail: '', adminPassword: '', totpEnabled: false, secureCookies: false };
  const request = { headers: {} };
  const response = { setHeader() {} };
  const token = (invite) => invite.link.split('#')[1];
  const accept = (identity, invitation) => identity.acceptInvite(request, response, {
    token: token(invitation), email: invitation.email, password: 'Legacy invitation fixture password',
  }, { requiredRealm: 'tenant' });
  const identity = createIdentity(db, options);
  const company = identity.createOrganization(null, { slug: 'migration-fixture', name: 'Проверка обновления' });
  const createInvite = (email, role, access = {}) => identity.invite(null, company.id, { email, role, ...access });
  const ownerInvite = createInvite('owner@migration.test', 'owner');
  const managerInvite = createInvite('manager@migration.test', 'manager', {
    branchIds: ['branch-migration-fixture'], employeeLinks: { 'branch-migration-fixture': 'employee-fixture' },
  });
  await accept(identity, ownerInvite);
  const { user: manager } = await accept(identity, managerInvite);
  const pending = createInvite('pending@migration.test', 'manager', { branchIds: ['branch-migration-fixture'] });
  const previousMembers = identity.members(company.id);

  const membershipSql = db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'platform_memberships'").get().sql;
  assert.match(membershipSql, /'administrator', /);
  db.exec(`
    ALTER TABLE platform_memberships RENAME TO recent_platform_memberships;
    ${membershipSql.replace("'administrator', ", '')};
    INSERT INTO platform_memberships SELECT * FROM recent_platform_memberships;
    DROP TABLE recent_platform_memberships;
    ALTER TABLE platform_invitations DROP COLUMN invitee_name;
  `);

  const migrated = createIdentity(db, options);
  assert.deepEqual(migrated.members(company.id), previousMembers);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  const promote = db.prepare("UPDATE platform_memberships SET role = 'owner' WHERE tenant_id = ? AND user_id = ?");
  assert.throws(() => promote.run(company.id, manager.id), /Company already has an active owner/);
  assert.deepEqual(migrated.invitationDetails(request, token(pending), 'tenant'), { requiresName: false });
  assert.equal((await accept(migrated, pending)).user.name, pending.email);

  const reopened = createIdentity(db, options);
  const { user } = await accept(reopened, reopened.invite(null, company.id, {
    email: 'new-admin@migration.test', role: 'administrator', name: 'Елена Новикова', branchIds: ['branch-migration-fixture'],
  }, { captureName: true }));
  assert.equal(user.name, 'Елена Новикова');
  assert.equal(reopened.members(company.id).find(({ id }) => id === user.id).role, 'administrator');
});
