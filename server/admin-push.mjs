import { randomUUID } from 'node:crypto';
import { getVapidHeaders, sendNotification } from 'web-push';
import { RequestError } from './orders.mjs';

const pushHosts = new Set(['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com']);
const subscriptionBase64 = /^[\w-]+$/;

function endpointOf(value) {
  let url;
  try {
    if (typeof value === 'string' && value.length <= 2048) url = new URL(value);
  } catch {
    // Invalid or unsupported endpoints are rejected below.
  }
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash || url.pathname === '/' ||
    !(pushHosts.has(url.hostname) || url.hostname.endsWith('.push.apple.com') || url.hostname.endsWith('.notify.windows.com'))) {
    throw new RequestError(400, 'Устройство вернуло неверный адрес уведомлений.');
  }
  return url.href;
}

function readKey(value, size) {
  if (typeof value !== 'string' || value.length !== Math.ceil(size * 4 / 3) || !subscriptionBase64.test(value)) return null;
  const decoded = Buffer.from(value, 'base64url');
  return decoded.length === size && decoded.toString('base64url') === value ? decoded : null;
}

export function createAdminPush(db, { subject, publicKey, privateKey, send = sendNotification } = {}) {
  const vapidDetails = subject && publicKey && privateKey ? { subject, publicKey, privateKey } : null;
  if (vapidDetails) getVapidHeaders('https://web.push.apple.com', subject, publicKey, privateKey, 'aes128gcm');

  db.exec(`
    CREATE TABLE IF NOT EXISTS platform_push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      revision TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS platform_push_subscriptions_user ON platform_push_subscriptions(user_id);
  `);
  const save = db.prepare(`
    INSERT INTO platform_push_subscriptions (endpoint, user_id, p256dh, auth, revision) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, revision = excluded.revision
    WHERE platform_push_subscriptions.user_id = excluded.user_id
  `);
  const deleteDevice = db.prepare('DELETE FROM platform_push_subscriptions WHERE endpoint = ? AND user_id = ?');
  const deleteExpired = db.prepare('DELETE FROM platform_push_subscriptions WHERE endpoint = ? AND revision = ?');
  const recipients = db.prepare(`
    SELECT s.endpoint, s.p256dh, s.auth, s.revision FROM platform_push_subscriptions s
    JOIN platform_users u ON u.id = s.user_id
    WHERE u.platform_role IN ('owner', 'support', 'viewer')
  `);

  function subscribe(userId, subscription) {
    if (!vapidDetails) throw new RequestError(503, 'Уведомления ещё не подключены на сервере.');
    const endpoint = endpointOf(subscription?.endpoint);
    const { p256dh, auth } = subscription?.keys ?? {};
    if (readKey(p256dh, 65)?.[0] !== 4 || !readKey(auth, 16)) {
      throw new RequestError(400, 'Устройство вернуло неверные параметры уведомлений.');
    }
    if (!save.run(endpoint, userId, p256dh, auth, randomUUID()).changes) {
      throw new RequestError(409, 'Подписка устройства связана с другим аккаунтом.', 'PUSH_DEVICE_ALREADY_LINKED');
    }
  }

  function unsubscribe(userId, endpoint) {
    deleteDevice.run(endpointOf(endpoint), userId);
  }

  async function notify({ caseId }) {
    if (!vapidDetails) return;
    const payload = JSON.stringify({ caseId });
    const results = await Promise.allSettled(recipients.all().map(async ({ endpoint, p256dh, auth, revision }) => {
      try {
        await send({ endpoint, keys: { p256dh, auth } }, payload, {
          vapidDetails, TTL: 3600, urgency: 'high', timeout: 10_000,
          topic: caseId.replaceAll('-', ''),
        });
      } catch (error) {
        if (error.statusCode === 404 || error.statusCode === 410) deleteExpired.run(endpoint, revision);
        else throw error;
      }
    }));
    const failed = results.filter(({ status }) => status === 'rejected').length;
    if (failed) console.warn('Admin support push delivery failed for devices:', failed);
  }

  return { publicKey: vapidDetails?.publicKey ?? null, subscribe, unsubscribe, notify };
}
