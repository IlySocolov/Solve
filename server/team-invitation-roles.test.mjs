import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { companyAssignableRoles, isCompanyRoleBranchEligible, teamInvitationRoles } from '../shared/team-invitation.mjs';
import { createIdentity } from './platform-identity.mjs';

const request = { headers: {} };
const response = { setHeader() {} };
const password = 'Test invitation passphrase';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const identity = createIdentity(db, { adminEmail: '', adminPassword: '', totpEnabled: false, secureCookies: false });
  const company = identity.createOrganization(null, { slug: 'role-fixture', name: 'Role fixture' });
  return { identity, company };
}

function accept(identity, invitation, extra = {}) {
  return identity.acceptInvite(request, response, {
    token: invitation.link.split('#')[1],
    email: invitation.email,
    password,
    ...extra,
  });
}

test('new invitation roles share the branch rule and the receptionist supplies a missing name', async (t) => {
  assert.deepEqual(Object.keys(teamInvitationRoles), ['manager', 'administrator', 'receptionist']);
  assert.deepEqual(companyAssignableRoles, ['owner', 'manager', 'administrator', 'receptionist']);
  for (const enterprise of ['service', 'detailing', 'wash']) {
    assert.equal(isCompanyRoleBranchEligible('receptionist', { enterprise }), enterprise !== 'wash');
    assert.equal(isCompanyRoleBranchEligible('administrator', { enterprise }), true);
  }
  const { identity, company } = fixture(t);
  const invitation = identity.invite(null, company.id, {
    email: 'new-receptionist@example.test', role: 'receptionist', branchIds: ['detailing-branch'],
  }, { captureName: true });
  assert.deepEqual(identity.invitationDetails(request, invitation.link.split('#')[1], 'tenant'), { requiresName: true });
  await assert.rejects(accept(identity, invitation), { status: 400 });
  const { user } = await accept(identity, invitation, { name: '  Иванов  Иван Иванович  ' });
  assert.equal(user.name, 'Иванов Иван Иванович');
  const [member] = identity.members(company.id);
  assert.equal(member.role, 'receptionist');
  assert.deepEqual(member.branchIds, ['detailing-branch']);
});

test('old invitations and memberships keep their role and assignments while new role changes are limited', async (t) => {
  const { identity, company } = fixture(t);
  const legacy = identity.invite(null, company.id, {
    email: 'legacy-staff@example.test', role: 'staff', branchIds: ['wash-branch', 'archive-branch'],
    employeeLinks: { 'wash-branch': 'wash-card', 'archive-branch': 'archived-card' },
  });
  const { user } = await accept(identity, legacy);
  const update = (body, options) => identity.updateMember(null, company.id, user.id, body, options);
  const revoked = update({ status: 'revoked' });
  assert.equal(revoked.role, 'staff');
  assert.deepEqual(revoked.branchIds, legacy.branchIds);
  assert.deepEqual(revoked.employeeLinks, legacy.employeeLinks);
  assert.throws(() => update({ role: 'accountant' }), { status: 400 });
  assert.throws(() => update({ role: 'photo_staff' }), { status: 400 });
  const restored = update({ role: 'staff', status: 'active' }, {
    beforeMembership: ({ role, roleChanged, branchIdsChanged }) => {
      assert.equal(role, 'staff');
      assert.equal(roleChanged, false);
      assert.equal(branchIdsChanged, false);
    },
  });
  assert.deepEqual(restored.employeeLinks, legacy.employeeLinks);
  const receptionist = update({ role: 'receptionist', branchIds: ['detail-branch'], employeeLinks: {} }, {
    beforeMembership: ({ role, roleChanged, branchIdsChanged }) => {
      assert.equal(role, 'receptionist');
      assert.equal(roleChanged, true);
      assert.equal(branchIdsChanged, true);
    },
  });
  assert.equal(receptionist.role, 'receptionist');
  assert.deepEqual(receptionist.branchIds, ['detail-branch']);
  assert.throws(() => update({ role: 'staff' }), { status: 400 });
});
