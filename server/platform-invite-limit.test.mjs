import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createIdentity } from './platform-identity.mjs';

test('invite confirmation limits an existing account across replacement links', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const email = 'invite-account@example.test';
  const password = 'Invitation fixture passphrase';
  const identity = createIdentity(db, { adminEmail: email, adminPassword: password,
    adminTotpSecret: '', totpKey: '', requireTotp: false, secureCookies: false });
  const [account] = identity.users();
  const request = { headers: {}, socket: { remoteAddress: '127.0.0.1' } };
  const responseHeaders = new Map();
  const response = { setHeader: (name, value) => responseHeaders.set(name, value) };
  const accountBucket = createHash('sha256').update(`invite:account:${account.id}`).digest('hex');
  const counter = db.prepare('SELECT attempted FROM platform_login_attempts WHERE bucket = ?');

  const firstCompany = identity.createOrganization(account.id, { name: 'First company', slug: 'first-company' });
  const firstInvite = identity.invite(account.id, firstCompany.id, { email, role: 'manager' });
  const firstToken = firstInvite.link.split('#')[1];
  await assert.rejects(identity.acceptInvite(request, response, { token: firstToken, email, password: 'Incorrect fixture password' }), { status: 401 });
  assert.equal(counter.get(accountBucket).attempted, 1);
  assert.equal((await identity.acceptInvite(request, response, { token: firstToken, email, password })).status, 'accepted');
  assert.equal(counter.get(accountBucket), undefined);

  const secondCompany = identity.createOrganization(account.id, { name: 'Second company', slug: 'second-company' });
  const secondInvite = identity.invite(account.id, secondCompany.id, { email, role: 'manager' });
  const secondToken = secondInvite.link.split('#')[1];
  await assert.rejects(identity.acceptInvite(request, response, { token: secondToken, email, password: 'Incorrect fixture password' }), { status: 401 });
  assert.equal(db.prepare('UPDATE platform_login_attempts SET attempted = 8 WHERE bucket = ?').run(accountBucket).changes, 1);

  const replacement = identity.invite(account.id, secondCompany.id, { email: email.toUpperCase(), role: 'manager' });
  const replacementToken = replacement.link.split('#')[1];
  await assert.rejects(identity.acceptInvite(request, response, { token: replacementToken, email, password }), { status: 429 });
  await assert.rejects(identity.acceptInvite(request, response, { token: secondToken, password }), { status: 404 });

  const login = await identity.login(request, response, 'tenant', { email, password });
  assert.equal(login.user.id, account.id);
  const signedIn = { ...request, headers: { cookie: responseHeaders.get('Set-Cookie').split(';')[0] } };
  await assert.rejects(identity.acceptInvite(signedIn, response, { token: replacementToken, email, password: 'Incorrect fixture password' }), { status: 401 });
  const accepted = await identity.acceptInvite(signedIn, response, { token: replacementToken, email, password });
  assert.equal(accepted.status, 'accepted');
  assert.equal(counter.get(accountBucket).attempted, 8);
  await assert.rejects(identity.acceptInvite(request, response, { token: replacementToken, password }), { status: 404 });
});
