import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createIdentity } from './platform-identity.mjs';
import { createPlatformRouter } from './platform-router.mjs';
import { createRequestLimiter } from './request-limits.mjs';
import { createWorkspaces } from './workspaces.mjs';

const publicOrigin = 'https://public.example.test';
const crmOrigin = 'https://login.example.test';
const adminOrigin = 'https://admin.example.test';
const platformEmail = 'admin@example.test';
const password = 'Test invitation email fixture passphrase';

test('company invitations use the dedicated mail sender and preserve owner onboarding', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const identity = createIdentity(db, {
    adminEmail: platformEmail, adminPassword: password, totpEnabled: false, secureCookies: false,
  });
  const workspaces = createWorkspaces(db, '.', identity);
  const company = identity.createOrganization(null, { slug: 'fixture', name: 'Мойка <Тест>' });
  const branch = workspaces.edit(null, company.id, null, { name: 'Филиал & проверка' });
  const companyMail = [];
  const platformMail = [];
  const rejectedEmail = 'rejected@example.test';
  const router = createPlatformRouter({
    identity, workspaces, requestLimits: createRequestLimiter(db),
    billing: { access: () => ({ canRead: true, canWrite: true }) },
    origin: publicOrigin, crmOrigin, adminOrigin,
    async deliverTenantInvitation(message) {
      if (message.recipient === rejectedEmail) throw new Error('Emulated SMTP rejection');
      companyMail.push(message);
    },
    async deliver(message) {
      platformMail.push(message);
    },
  });

  async function post(origin, path, body, cookie) {
    const request = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(cookie && { cookie }) },
      socket: { remoteAddress: '192.0.2.19' },
    });
    const result = {};
    await router(request, {
      setHeader(name, value) { if (name === 'Set-Cookie') result.cookie = value.split(';')[0]; },
      writeHead(status) { result.status = status; },
      end(content) { result.body = JSON.parse(content); },
    }, new URL(path, origin), { adminOnly: origin === adminOrigin });
    return result;
  }

  const admin = await post(adminOrigin, '/api/platform/login', { email: platformEmail, password });
  assert.equal(admin.status, 200);
  const inviteFromAdmin = (body) =>
    post(adminOrigin, `/api/platform/companies/${company.id}/invitations`, body, admin.cookie);
  const ownerEmail = 'owner@example.test';
  const ownerInvite = await inviteFromAdmin({ email: ownerEmail, role: 'owner' });
  assert.equal(ownerInvite.status, 201);
  assert.equal(ownerInvite.body.emailStatus, 'sent');
  assert.equal(companyMail.length, 1);
  assert.equal(platformMail.length, 0);

  const link = new URL(ownerInvite.body.link);
  assert.equal(link.origin, crmOrigin);
  assert.equal(link.pathname, '/invite');
  assert.match(link.hash, /^#[a-f0-9]{64}$/);
  const [ownerMessage] = companyMail;
  assert.equal(ownerMessage.recipient, ownerEmail);
  assert.equal(ownerMessage.subject, 'Приглашение в Solve');
  assert.match(ownerMessage.text, /Владелец компании/);
  assert.match(ownerMessage.text, /все филиалы/i);
  assert.doesNotMatch(ownerMessage.text, /ФИО/);
  assert.ok(ownerMessage.text.includes(link.href));
  assert.match(ownerMessage.html, /Мойка &lt;Тест&gt;/);
  assert.ok(ownerMessage.html.includes(`href="${link.href}"`));
  assert.equal(ownerMessage.attachments[0].cid, 'solve-invitation-logo@solve');

  const token = link.hash.slice(1);
  const details = await post(crmOrigin, '/api/tenant/invitations/details', { token });
  assert.deepEqual(details.body, { requiresName: false });
  const owner = await post(crmOrigin, '/api/tenant/invitations/accept', { token, email: ownerEmail, password });
  assert.equal(owner.status, 200);
  assert.equal(owner.body.path, '/t/fixture');

  const associate = await post(crmOrigin, '/api/t/fixture/invitations', {
    email: 'manager@example.test', role: 'manager', branchIds: [branch.id],
  }, owner.cookie);
  assert.equal(associate.body.emailStatus, 'sent');
  assert.match(companyMail[1].text, /ФИО/);
  assert.match(companyMail[1].html, /Филиал &amp; проверка/);

  const failed = await inviteFromAdmin({ email: rejectedEmail, role: 'administrator', branchIds: [branch.id] });
  assert.equal(failed.status, 201);
  assert.equal(failed.body.emailStatus, 'failed');
  assert.equal(failed.body.status, 'pending');
  assert.match(failed.body.link, /\/invite#[a-f0-9]{64}$/);
  assert.equal(platformMail.length, 0);

  const internal = await post(adminOrigin, '/api/platform/team/invitations', {
    email: 'support@example.test', role: 'support',
  }, admin.cookie);
  assert.equal(internal.body.emailStatus, 'sent');
  assert.equal(companyMail.length, 2);
  assert.equal(platformMail.length, 1);
  assert.equal(platformMail[0].recipient, 'support@example.test');
  assert.equal(new URL(internal.body.link).origin, adminOrigin);
  assert.equal(platformMail[0].html, undefined);
});
