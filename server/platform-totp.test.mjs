import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createIdentity } from './platform-identity.mjs';

test('the test server can pause platform MFA and require it again with the saved authenticator', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    const credentials = { email: 'owner@solve.test', password: 'Preview-Only-User9!' };
    const options = {
      adminEmail: credentials.email,
      adminPassword: credentials.password,
      adminTotpSecret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
      totpKey: 'test-platform-totp-key-with-at-least-32-bytes',
      requireTotp: true,
      secureCookies: false,
    };
    const enabled = createIdentity(db, options);
    const request = { headers: {}, socket: { remoteAddress: '127.0.0.1' } };
    let cookie;
    const response = { appendHeader: (_name, value) => { cookie = value.split(';', 1)[0]; } };

    await assert.rejects(enabled.login(request, response, 'platform', credentials), /Введите код из приложения/);

    const paused = createIdentity(db, { ...options, adminTotpSecret: '', totpEnabled: false });
    const access = await paused.login(request, response, 'platform', credentials);
    assert.equal(access.user.platformRole, 'owner');
    assert.equal(paused.users()[0].mfaEnabled, false);
    const sessionRequest = { ...request, headers: { cookie } };
    assert.equal(paused.session(sessionRequest, 'platform').user.email, credentials.email);

    const resumed = createIdentity(db, { ...options, adminTotpSecret: '' });
    assert.equal(resumed.users()[0].mfaEnabled, true);
    assert.equal(resumed.session(sessionRequest, 'platform'), null);
    await assert.rejects(resumed.login(request, response, 'platform', credentials), /Введите код из приложения/);
  } finally {
    db.close();
  }
});
