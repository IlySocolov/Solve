import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { generateVAPIDKeys } from 'web-push';
import { createAdminPush } from './admin-push.mjs';

const caseId = 'c2108022-1b57-4b19-a6a6-326c1a398240';
const subject = 'https://crm.example.test';
const device = () => ({ p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString('base64url') });

test('Web Push sends to allowed roles and removes only expired versions of subscriptions', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE platform_users (id TEXT PRIMARY KEY, platform_role TEXT);
    INSERT INTO platform_users VALUES ('owner', 'owner'), ('viewer', 'viewer'), ('finance', 'finance');
  `);
  const sent = [];
  const phone = 'https://web.push.apple.com/phone-subscription';
  const expired = 'https://fcm.googleapis.com/fcm/send/old-subscription';
  const replaced = device();
  const push = createAdminPush(db, {
    subject, ...generateVAPIDKeys(),
    async send(subscription, payload, options) {
      sent.push({ subscription, payload: JSON.parse(payload), options });
      if (subscription.endpoint === phone && subscription.keys.auth !== replaced.auth) {
        push.subscribe('owner', { endpoint: phone, keys: replaced });
        throw Object.assign(new Error('Expired'), { statusCode: 410 });
      }
      if (subscription.endpoint === expired) throw Object.assign(new Error('Gone'), { statusCode: 404 });
    },
  });
  assert.ok(push.publicKey);
  assert.throws(() => push.subscribe('owner', { endpoint: 'https://127.0.0.1/private', keys: device() }), { status: 400 });
  push.subscribe('owner', { endpoint: phone, keys: device() });
  assert.throws(() => push.subscribe('viewer', { endpoint: phone, keys: device() }), { status: 409, code: 'PUSH_DEVICE_ALREADY_LINKED' });
  push.subscribe('viewer', { endpoint: expired, keys: device() });
  push.subscribe('finance', { endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/finance', keys: device() });
  push.unsubscribe('viewer', phone);
  await push.notify({ caseId });
  assert.deepEqual(sent.map(({ subscription }) => subscription.endpoint).sort(), [expired, phone]);
  assert.deepEqual(sent[0].payload, { caseId });
  assert.equal(sent[0].options.topic, caseId.replaceAll('-', ''));
  sent.length = 0;
  await push.notify({ caseId });
  assert.deepEqual(sent.map(({ subscription }) => subscription), [{ endpoint: phone, keys: replaced }]);
  push.unsubscribe('owner', phone);
  sent.length = 0;
  await push.notify({ caseId });
  assert.equal(sent.length, 0);
});

test('admin service worker shows a support notification and opens the correct case', async () => {
  const listeners = new Map();
  const displayed = [];
  const opened = [];
  const current = { url: `${subject}/admin`, navigate: async (url) => { opened.push(url); return current; }, focus: async () => {} };
  const self = {
    location: { origin: subject },
    addEventListener: (type, event) => listeners.set(type, event),
    registration: { showNotification: async (title, options) => displayed.push({ title, options }) },
    clients: { matchAll: async () => [{ url: `${subject}/login` }, current], openWindow: async (url) => opened.push(url) },
  };
  runInNewContext(readFileSync(new URL('../public/solve-admin-sw.js', import.meta.url), 'utf8'), { self, URL });
  async function dispatch(type, event) {
    let result;
    listeners.get(type)({ ...event, waitUntil(value) { result = value; } });
    await result;
  }
  await dispatch('push', { data: { json: () => ({ caseId }) } });
  assert.equal(displayed[0].title, 'SOLVE Админ');
  assert.equal(displayed[0].options.body, 'Новое сообщение в поддержке');
  await dispatch('notificationclick', { notification: { data: displayed[0].options.data, close() {} } });
  assert.deepEqual(opened, [`${subject}/admin#support/${caseId}`]);
  await dispatch('notificationclick', { notification: { data: { caseId: 'https://another.example' }, close() {} } });
  assert.equal(opened.at(-1), `${subject}/admin#support`);
});
