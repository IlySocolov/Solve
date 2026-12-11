import { createHash, createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { promisify } from 'node:util';
import { RequestError } from './orders.mjs';

const derive = promisify(scrypt);
const cost = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const fallbackSalt = randomBytes(16).toString('hex');
const fallbackHash = randomBytes(32);
const pinPattern = /^[0-9]{6}$/;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const guessWindow = 15 * 60_000;
const sessionLifetime = 12 * 60 * 60_000;
const smsStatusInterval = 30_000;
const smsStatusLifetime = 24 * 60 * 60_000;
const digest = value => createHash('sha256').update(value).digest('hex');
const invalidCredentials = () => new RequestError(401, 'Неверный номер телефона или пароль.');

export function normalizeWashStaffPhone(value) {
  if (typeof value !== 'string' || value.length > 64) return '';
  const phone = value.normalize('NFKC').trim();
  if (!/^\+?[0-9 ()\s.-]+$/.test(phone)) return '';
  const digits = phone.replace(/[^0-9]/g, '');
  if (phone.startsWith('+')) {
    const format = digits.startsWith('7') ? /^7[0-9]{10}$/ : /^[1-9][0-9]{7,14}$/;
    return format.test(digits) ? '+' + digits : '';
  }
  if (/^[78][0-9]{10}$/.test(digits)) return '+7' + digits.slice(1);
  return /^[1-9][0-9]{9}$/.test(digits) ? '+7' + digits : '';
}

function clientKey(address) {
  const ip = typeof address === 'string' ? address.replace(/^::ffff:/i, '') : '';
  if (isIP(ip) === 4) return ip;
  return isIP(ip) === 6 ? new URL('http://[' + ip + ']/').hostname : '';
}

export function createWashStaffAuth(db, transact, employeeProfile, onAccessChanged, { enterprise = 'wash', pinKey } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS wash_staff_pin_access (
      employee_id TEXT PRIMARY KEY, version TEXT NOT NULL, phone TEXT, salt TEXT, hash TEXT,
      CHECK ((hash IS NULL AND salt IS NULL AND phone IS NULL)
        OR (hash IS NOT NULL AND salt IS NOT NULL AND phone IS NOT NULL))
    );
    CREATE TABLE IF NOT EXISTS wash_staff_sessions (
      token_hash TEXT PRIMARY KEY, employee_id TEXT NOT NULL, phone TEXT NOT NULL,
      pin_version TEXT NOT NULL, expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS wash_staff_sessions_employee ON wash_staff_sessions (employee_id);
    CREATE INDEX IF NOT EXISTS wash_staff_sessions_expiry ON wash_staff_sessions (expires_at);
    CREATE TABLE IF NOT EXISTS wash_staff_guesses (
      key TEXT PRIMARY KEY, count INTEGER NOT NULL CHECK (count >= 0), expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS wash_staff_guesses_expiry ON wash_staff_guesses (expires_at);
    CREATE TABLE IF NOT EXISTS wash_staff_pin_sms (
      employee_id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, check_after INTEGER NOT NULL,
      expires_at INTEGER NOT NULL, status TEXT CHECK (status IN ('undelivered', 'unavailable'))
    );
  `);
  const employees = db.prepare(`
    SELECT id, json_extract(document, '$.phone') AS phone FROM catalog
    WHERE enterprise = ? AND type = 'employees' AND deleted_at IS NULL
      AND COALESCE(json_extract(document, '$.dismissedAt'), '') = ''
  `);
  const pinAccess = db.prepare('SELECT version, phone, salt, hash FROM wash_staff_pin_access WHERE employee_id = ?');
  const savePin = db.prepare(`
    INSERT INTO wash_staff_pin_access (employee_id, version, phone, salt, hash) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(employee_id) DO UPDATE SET version = excluded.version, phone = excluded.phone,
      salt = excluded.salt, hash = excluded.hash
  `);
  const smsByEmployee = db.prepare(`SELECT campaign_id AS campaignId, status, expires_at AS expiresAt
    FROM wash_staff_pin_sms WHERE employee_id = ?`);
  const removeSms = db.prepare('DELETE FROM wash_staff_pin_sms WHERE employee_id = ?');
  const addSms = db.prepare('INSERT INTO wash_staff_pin_sms (employee_id, campaign_id, check_after, expires_at) VALUES (?, ?, ?, ?)');
  const claimSmsCheck = db.prepare(`UPDATE wash_staff_pin_sms SET check_after = ?
    WHERE employee_id = ? AND campaign_id = ? AND status IS NULL AND check_after <= ?`);
  const finishSmsCheck = db.prepare('UPDATE wash_staff_pin_sms SET status = ? WHERE employee_id = ? AND campaign_id = ?');
  const sessionByHash = db.prepare(`
    SELECT employee_id AS employeeId, phone, pin_version AS pinVersion, expires_at AS expiresAt
    FROM wash_staff_sessions WHERE token_hash = ?
  `);
  const addSession = db.prepare(`
    INSERT INTO wash_staff_sessions (token_hash, employee_id, phone, pin_version, expires_at) VALUES (?, ?, ?, ?, ?)
  `);
  const revokeSession = db.prepare('DELETE FROM wash_staff_sessions WHERE token_hash = ?');
  const revokeEmployeeSessions = db.prepare('DELETE FROM wash_staff_sessions WHERE employee_id = ?');
  const cleanSessions = db.prepare('DELETE FROM wash_staff_sessions WHERE expires_at <= ?');
  const guessBucket = db.prepare('SELECT count, expires_at AS expiresAt FROM wash_staff_guesses WHERE key = ?');
  const reserveGuess = db.prepare(`
    INSERT INTO wash_staff_guesses (key, count, expires_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET count = excluded.count, expires_at = excluded.expires_at
  `);
  const refundGuess = db.prepare('UPDATE wash_staff_guesses SET count = count - 1 WHERE key = ? AND expires_at = ? AND count > 0');
  const cleanGuesses = db.prepare('DELETE FROM wash_staff_guesses WHERE expires_at <= ?');

  function uniqueEmployee(phone) {
    if (!phone) return null;
    let match = null;
    for (const row of employees.iterate(enterprise)) {
      if (normalizeWashStaffPhone(row.phone) !== phone) continue;
      if (match) return null;
      match = row.id;
    }
    return match;
  }

  function configuredPin(employeeId, phone) {
    const stored = pinAccess.get(employeeId);
    return stored?.hash && stored.phone === phone ? stored : null;
  }

  function employeeOrThrow(employeeId) {
    const employee = employeeProfile(employeeId);
    if (!employee) throw new RequestError(404, 'Сотрудник не найден.');
    return employee;
  }

  function setAccess(employeeId, phone = null, salt = null, hash = null) {
    savePin.run(employeeId, randomUUID(), phone, salt, hash);
    revokeEmployeeSessions.run(employeeId);
    removeSms.run(employeeId);
  }

  function pinInput(pin) {
    // Keep service PIN verification dependent on a secret outside the exportable SQLite database.
    return pinKey ? createHmac('sha256', pinKey()).update(pin).digest() : pin;
  }

  function employeeChanged(previous, next) {
    if (!previous) return;
    if (normalizeWashStaffPhone(previous.phone) !== normalizeWashStaffPhone(next.phone) ||
        (!previous.dismissedAt && next.dismissedAt)) setAccess(next.id);
  }

  function washStaffAccess(employeeId) {
    const employee = employeeOrThrow(employeeId);
    const phone = normalizeWashStaffPhone(employee.phone);
    return { configured: Boolean(!employee.dismissedAt && configuredPin(employeeId, phone) && uniqueEmployee(phone) === employeeId) };
  }

  function washStaffSmsDelivery(employeeId, check = false) {
    const record = smsByEmployee.get(employeeId);
    if (record?.status === 'undelivered') return { smsDeliveryStatus: 'undelivered' };
    const now = Date.now();
    if (!record || record.status || record.expiresAt <= now) return {};
    const campaignId = record.campaignId;
    const claimed = check && claimSmsCheck.run(now + smsStatusInterval, employeeId, campaignId, now).changes;
    return { smsDeliveryPending: true, ...(claimed && { campaignId }) };
  }

  function updateWashStaffSmsDelivery(employeeId, campaignId, status) {
    if (status) finishSmsCheck.run(status, employeeId, campaignId);
    return washStaffSmsDelivery(employeeId);
  }

  function requirePhone(employeeId) {
    const employee = employeeOrThrow(employeeId);
    const phone = normalizeWashStaffPhone(employee.phone);
    if (employee.dismissedAt || !phone) {
      throw new RequestError(409, 'Укажите действующий телефон в карточке активного сотрудника.', 'WASH_STAFF_PHONE_REQUIRED');
    }
    if (uniqueEmployee(phone) !== employeeId) {
      throw new RequestError(409, 'Этот телефон уже используется другим сотрудником филиала.', 'WASH_STAFF_PHONE_DUPLICATE');
    }
    return phone;
  }

  async function setWashStaffPin(employeeId, pin, verifyAccess, beforeActivate) {
    if (pin === null) {
      transact(() => {
        verifyAccess?.();
        employeeOrThrow(employeeId);
        setAccess(employeeId);
      });
      onAccessChanged();
      return { configured: false };
    }
    if (typeof pin !== 'string' || !pinPattern.test(pin)) {
      throw new RequestError(400, 'Пароль должен состоять из шести цифр.');
    }
    const phone = requirePhone(employeeId);
    const version = pinAccess.get(employeeId)?.version;
    const salt = randomBytes(16).toString('hex');
    const hash = (await derive(pinInput(pin), salt, 32, cost)).toString('hex');
    const verifyPending = () => {
      verifyAccess?.();
      if (requirePhone(employeeId) !== phone || pinAccess.get(employeeId)?.version !== version) {
        throw new RequestError(409, 'Доступ сотрудника уже изменён. Обновите карточку и повторите сохранение.', 'WASH_STAFF_ACCESS_CHANGED');
      }
    };
    let campaignId;
    if (beforeActivate) {
      verifyPending();
      campaignId = await beforeActivate(phone, verifyPending);
    }
    transact(() => {
      verifyPending();
      setAccess(employeeId, phone, salt, hash);
      if (campaignId) {
        const now = Date.now();
        addSms.run(employeeId, campaignId, now, now + smsStatusLifetime);
      }
    });
    onAccessChanged();
    return { configured: true };
  }

  function reserveAttempt(phone, ip, now) {
    const scopes = [[digest('phone:' + phone), 5], [digest('client:' + clientKey(ip)), 30]];
    return transact(() => {
      cleanGuesses.run(now);
      const reservations = scopes.map(([key, limit]) => {
        const bucket = guessBucket.get(key);
        const count = (bucket?.count ?? 0) + 1;
        if (count > limit) throw new RequestError(429, 'Слишком много попыток. Попробуйте позже.', 'WASH_STAFF_RATE_LIMIT');
        return { key, count, expiresAt: bucket?.expiresAt ?? now + guessWindow };
      });
      for (const { key, count, expiresAt } of reservations) reserveGuess.run(key, count, expiresAt);
      return reservations;
    });
  }

  async function loginWashStaff({ phone: inputPhone, pin, clientIp, verifyAccess }) {
    const phone = normalizeWashStaffPhone(inputPhone);
    const reservations = reserveAttempt(phone, clientIp, Date.now());
    const employeeId = uniqueEmployee(phone);
    const stored = employeeId && configuredPin(employeeId, phone);
    const validPin = typeof pin === 'string' && pinPattern.test(pin);
    const expected = stored ? Buffer.from(stored.hash, 'hex') : fallbackHash;
    const actual = await derive(pinInput(validPin ? pin : ''), stored?.salt ?? fallbackSalt, 32, cost);
    if (!timingSafeEqual(actual, expected) || !validPin || !stored) throw invalidCredentials();

    return transact(() => {
      verifyAccess?.();
      if (uniqueEmployee(phone) !== employeeId || configuredPin(employeeId, phone)?.version !== stored.version) {
        throw invalidCredentials();
      }
      const now = Date.now();
      const token = randomBytes(32).toString('base64url');
      const expiresAt = now + sessionLifetime;
      cleanSessions.run(now);
      addSession.run(digest(token), employeeId, phone, stored.version, expiresAt);
      for (const entry of reservations) refundGuess.run(entry.key, entry.expiresAt);
      return { token, expiresAt: new Date(expiresAt).toISOString(), employeeId };
    });
  }

  function resolveWashStaffSession(token) {
    if (typeof token !== 'string' || !tokenPattern.test(token)) return null;
    const session = sessionByHash.get(digest(token));
    if (!session || session.expiresAt <= Date.now()) return null;
    const { employeeId, phone, pinVersion, expiresAt } = session;
    if (uniqueEmployee(phone) !== employeeId || configuredPin(employeeId, phone)?.version !== pinVersion) return null;
    return { employeeId, expiresAt: new Date(expiresAt).toISOString() };
  }

  function logoutWashStaffSession(token) {
    if (typeof token !== 'string' || !tokenPattern.test(token)) return;
    if (revokeSession.run(digest(token)).changes) onAccessChanged();
  }

  return {
    employeeChanged, api: { washStaffAccess, washStaffSmsDelivery, updateWashStaffSmsDelivery,
      setWashStaffPin, loginWashStaff, resolveWashStaffSession, logoutWashStaffSession },
  };
}
