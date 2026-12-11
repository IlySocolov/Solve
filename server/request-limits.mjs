import { createHash } from 'node:crypto';
import { RequestError } from './orders.mjs';

const minute = 60;
const quarterHour = 15 * minute;
const hour = 60 * minute;
const day = 24 * hour;
const policy = (message, scopes) => ({ message, scopes });

export const isFormSubmission = (method) => ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method);

const login = policy('Слишком много попыток входа.', { ip: [60, quarterHour], account: [8, quarterHour] });
const forms = policy('Слишком много действий подряд.', { user: [90, minute] });
export const limits = {
  platform: login,
  tenant: login,
  local_login: login,
  wash_staff_branch: policy('Слишком много попыток ввести код филиала.', { ip: [30, quarterHour] }),
  wash_staff_sms: policy('Слишком много запросов на отправку пароля.', {
    employeeCooldown: [1, minute], accountCooldown: [1, 30], employee: [3, day], branch: [8, day], global: [10, day],
  }),
  detailing_inspection_login: login,
  detailing_inspection_write: policy('Слишком много изменений осмотра подряд.', { account: [90, minute] }),
  invite: policy('Слишком много попыток принять приглашение.', { ip: [30, quarterHour], token: [8, quarterHour], account: [8, quarterHour] }),
  invite_details: policy('Слишком много запросов к приглашению. Попробуйте позже.', { ip: [90, quarterHour] }),
  password_confirm: policy('Слишком много попыток подтвердить пароль.', { ip: [60, quarterHour], account: [8, quarterHour] }),
  password_reset_start: policy('Слишком много запросов на восстановление пароля.', { ip: [15, hour], account: [3, hour] }),
  password_reset_finish: policy('Слишком много попыток задать новый пароль.', { ip: [30, quarterHour], account: [8, quarterHour] }),
  client_password: policy('Слишком много сбросов пароля клиента.', { user: [20, quarterHour] }),
  crm_forms: forms,
  terminal_device: policy('Слишком много запросов кассового рабочего места.', { ip: [6000, minute], branch: [180, minute] }),
  exolve_settings: policy('Слишком много попыток проверить телефонию.', { user: [8, quarterHour], branch: [16, quarterHour], company: [40, quarterHour] }),
  telephony_outbound: policy('Слишком много исходящих звонков подряд.', { user: [20, minute], branch: [60, minute], company: [180, minute] }),
  exolve_events: policy('Лимит событий телефонии превышен.', { ip: [600, minute], global: [3600, minute] }),
  max_pair: policy('Слишком много попыток подключить MAX.', { user: [6, quarterHour], branch: [12, quarterHour], company: [40, quarterHour] }),
  max_send: policy('Слишком много сообщений в Messenger.', { user: [40, minute], branch: [120, minute], company: [240, minute] }),
  max_upload: policy('Слишком много вложений в Messenger.', { user: [8, minute], branch: [24, minute], company: [48, minute] }),
  platform_forms: forms,
  local_forms: forms,
  callback: policy('Слишком много попыток отправить заявку.', { ip: [20, 10 * minute] }),
  website_lead_form: policy('Слишком много запросов к форме заявки.', { ip: [120, minute] }),
  website_lead_submit: policy('Слишком много попыток отправить заявку.', { ip: [20, 10 * minute], connection: [120, 10 * minute] }),
  website_lead_webhook: policy('Слишком много запросов от форм сайта.', { ip: [300, minute], connection: [120, 10 * minute] }),
  approval_read: policy('Слишком много запросов к согласованию.', { ip: [180, quarterHour] }),
  approval_respond: policy('Слишком много попыток отправить решение.', { ip: [10, quarterHour] }),
  support_message: policy('Слишком много сообщений в поддержку.', { user: [15, minute], company: [60, minute] }),
  invitation_send: policy('Слишком много приглашений.', { user: [10, quarterHour], company: [30, hour], global: [100, hour] }),
  billing_mail: policy('Слишком много запросов на отправку счетов, документов или уведомлений.', { user: [20, quarterHour], global: [100, hour] }),
  dadata: policy('Достигнут лимит внешнего поиска по ИНН.', { user: [15, 10 * minute], company: [60, hour], global: [300, day] }),
  sber_start: policy('Слишком много попыток подключения СберБизнеса.', { user: [5, quarterHour] }),
  sber_exchange: policy('Слишком много попыток подтверждения в СберБизнесе.', { user: [5, quarterHour] }),
  avito_oauth_start: policy('Слишком много попыток подключения Avito.', { user: [10, quarterHour], company: [30, hour] }),
  avito_oauth_return: policy('Слишком много запросов на подтверждение Avito.', { ip: [80, quarterHour] }),
  avito_webhook: policy('Слишком много событий Messenger Avito.', { connection: [600, minute] }),
  avito_messenger_read: policy('Слишком много запросов к перепискам Avito.', { user: [60, minute], branch: [120, minute], company: [300, minute] }),
  avito_messenger_send: policy('Слишком много сообщений в Avito.', { user: [20, minute], branch: [60, minute], company: [120, minute] }),
};

function plural(value, forms) {
  const ending = value % 10;
  const special = value % 100 >= 11 && value % 100 <= 14;
  return forms[special ? 2 : ending === 1 ? 0 : ending >= 2 && ending <= 4 ? 1 : 2];
}

function duration(seconds) {
  if (seconds < minute) return `${seconds} ${plural(seconds, ['секунду', 'секунды', 'секунд'])}`;
  if (seconds < hour) {
    const minutes = Math.ceil(seconds / minute);
    return `${minutes} ${plural(minutes, ['минуту', 'минуты', 'минут'])}`;
  }
  const hours = Math.ceil(seconds / hour);
  return `${hours} ${plural(hours, ['час', 'часа', 'часов'])}`;
}

export class RateLimitError extends RequestError {
  constructor(message, retryAfter) {
    super(429, `${message} Повторите через ${duration(retryAfter)}.`, 'RATE_LIMITED');
    this.retryAfter = retryAfter;
  }
}

export function rateLimitIp(address = 'unknown') {
  if (!address.includes(':')) return address;
  const [head, tail] = new URL(`http://[${address.split('%')[0]}]/`).hostname.slice(1, -1).split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const expanded = [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  if (expanded.slice(0, 6).join(':') === '0:0:0:0:0:ffff') {
    const high = Number.parseInt(expanded[6], 16);
    const low = Number.parseInt(expanded[7], 16);
    return [high >> 8, high & 255, low >> 8, low & 255].join('.');
  }
  return expanded.slice(0, 4).join(':') + '::/64';
}

function bucket(action, scope, id) {
  return createHash('sha256').update(`${action}:${scope}:${id}`).digest('hex');
}

export function createRequestLimiter(db, { clock = Date.now } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS platform_login_attempts (
      bucket TEXT PRIMARY KEY, attempted INTEGER NOT NULL, expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS platform_attempts_expiry ON platform_login_attempts (expires_at);
    CREATE TABLE IF NOT EXISTS platform_staff_sms_events (
      bucket TEXT NOT NULL, expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS platform_staff_sms_bucket ON platform_staff_sms_events (bucket, expires_at);
    CREATE INDEX IF NOT EXISTS platform_staff_sms_expiry ON platform_staff_sms_events (expires_at);
  `);
  const get = db.prepare('SELECT attempted, expires_at FROM platform_login_attempts WHERE bucket = ?');
  const save = db.prepare(`
    INSERT INTO platform_login_attempts (bucket, attempted, expires_at) VALUES (?, ?, ?)
    ON CONFLICT (bucket) DO UPDATE SET attempted = excluded.attempted, expires_at = excluded.expires_at
  `);
  const remove = db.prepare('DELETE FROM platform_login_attempts WHERE bucket = ?');
  const prune = db.prepare('DELETE FROM platform_login_attempts WHERE expires_at <= ?');
  const smsRetry = db.prepare(`
    SELECT expires_at FROM platform_staff_sms_events WHERE bucket = ? AND expires_at > ?
    ORDER BY expires_at DESC LIMIT 1 OFFSET ?
  `);
  const reserveSms = db.prepare('INSERT INTO platform_staff_sms_events (bucket, expires_at) VALUES (?, ?)');
  const pruneSms = db.prepare('DELETE FROM platform_staff_sms_events WHERE expires_at <= ?');
  let nextPrune = 0;

  function check(action, keys) {
    const { message, scopes } = limits[action];
    const now = clock();
    if (now >= nextPrune) {
      prune.run(now);
      pruneSms.run(now);
      nextPrune = now + minute * 1000;
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const entries = Object.entries(keys).map(([scope, id]) => {
        const [limit, seconds] = scopes[scope];
        const key = bucket(action, scope, id);
        const previous = get.get(key);
        const current = previous?.expires_at > now ? previous : null;
        if (action === 'wash_staff_sms') {
          // Keep the remaining quota from a previous release while its window is active.
          const remaining = limit - (current?.attempted ?? 0);
          const retryAt = remaining <= 0 ? current.expires_at : smsRetry.get(key, now, remaining - 1)?.expires_at ?? 0;
          return { key, expires: now + seconds * 1000, retryAt: retryAt && current ? Math.min(retryAt, current.expires_at) : retryAt };
        }
        const attempted = current?.attempted ?? 0;
        const expires = current?.expires_at ?? now + seconds * 1000;
        return { key, attempted, expires, retryAt: attempted >= limit ? expires : 0 };
      });
      const retryAt = Math.max(0, ...entries.map((entry) => entry.retryAt));
      if (retryAt) throw new RateLimitError(message, Math.ceil((retryAt - now) / 1000));
      if (action === 'wash_staff_sms') {
        for (const { key, expires } of entries) reserveSms.run(key, expires);
      } else {
        for (const { key, attempted, expires } of entries) save.run(key, attempted + 1, expires);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return { check, clear: (action, scope, id) => remove.run(bucket(action, scope, id)) };
}
