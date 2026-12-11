import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { RequestError } from './orders.mjs';
import { hashPassword, matchesPassword } from './platform-identity.mjs';
import { normalizeWashStaffPhone } from './wash-staff-auth.mjs';

const sessionMs = 12 * 60 * 60_000;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const digest = value => createHash('sha256').update(value).digest('hex');
const invalidCredentials = () => new RequestError(401, 'Телефон или пароль указан неверно.');
const notSignedIn = () => new RequestError(401, 'Войдите по телефону и паролю.');

function createPasswordCopy(db, passwordKey) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS detailing_inspection_password_copy (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      password_fingerprint TEXT NOT NULL, ciphertext BLOB NOT NULL
    );
  `);
  const lookup = db.prepare('SELECT ciphertext FROM detailing_inspection_password_copy WHERE singleton = 1 AND password_fingerprint = ?');
  const save = db.prepare(`
    INSERT INTO detailing_inspection_password_copy (singleton, password_fingerprint, ciphertext) VALUES (1, ?, ?)
    ON CONFLICT(singleton) DO UPDATE SET password_fingerprint = excluded.password_fingerprint, ciphertext = excluded.ciphertext
  `);
  const aad = (fingerprint) => Buffer.from('solve-inspection-password-v1:' + fingerprint);

  return {
    has: (passwordHash) => Boolean(passwordHash && lookup.get(digest(passwordHash))),
    write(password, passwordHash) {
      const fingerprint = digest(passwordHash);
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', passwordKey(true), nonce).setAAD(aad(fingerprint));
      const encrypted = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
      save.run(fingerprint, Buffer.concat([nonce, cipher.getAuthTag(), encrypted]));
    },
    read(passwordHash) {
      if (!passwordHash) return null;
      const fingerprint = digest(passwordHash);
      const stored = lookup.get(fingerprint);
      if (!stored) return null;
      try {
        const bytes = Buffer.from(stored.ciphertext);
        const decipher = createDecipheriv('aes-256-gcm', passwordKey(false), bytes.subarray(0, 12))
          .setAAD(aad(fingerprint)).setAuthTag(bytes.subarray(12, 28));
        return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
      } catch {
        throw new RequestError(409, 'Не удалось прочитать сохранённый пароль. Задайте пароль устройства заново.',
          'INSPECTION_PASSWORD_COPY_UNAVAILABLE');
      }
    },
  };
}

export function createDetailingInspectionAuth(db, transact, { passwordKey } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS detailing_inspection_account (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      phone TEXT NOT NULL, password_hash TEXT NOT NULL, version TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS detailing_inspection_sessions (
      token_hash TEXT PRIMARY KEY, version TEXT NOT NULL, expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS detailing_inspection_sessions_expiry ON detailing_inspection_sessions (expires_at);
    CREATE TABLE IF NOT EXISTS detailing_inspection_assignment (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      order_id TEXT NOT NULL, assignment_id TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS detailing_inspection_completion (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      order_id TEXT NOT NULL, assignment_id TEXT NOT NULL,
      order_version TEXT NOT NULL, completed_at TEXT NOT NULL
    );
  `);
  const account = db.prepare('SELECT phone, password_hash AS passwordHash, version FROM detailing_inspection_account WHERE singleton = 1');
  const putAccount = db.prepare(`
    INSERT INTO detailing_inspection_account (singleton, phone, password_hash, version) VALUES (1, ?, ?, ?)
    ON CONFLICT(singleton) DO UPDATE SET phone = excluded.phone, password_hash = excluded.password_hash, version = excluded.version
  `);
  const findSession = db.prepare('SELECT version FROM detailing_inspection_sessions WHERE token_hash = ? AND expires_at > ?');
  const putSession = db.prepare('INSERT INTO detailing_inspection_sessions (token_hash, version, expires_at) VALUES (?, ?, ?)');
  const deleteSession = db.prepare('DELETE FROM detailing_inspection_sessions WHERE token_hash = ?');
  const deleteSessions = db.prepare('DELETE FROM detailing_inspection_sessions');
  const expireSessions = db.prepare('DELETE FROM detailing_inspection_sessions WHERE expires_at <= ?');
  const assignment = db.prepare('SELECT order_id AS orderId, assignment_id AS assignmentId FROM detailing_inspection_assignment WHERE singleton = 1');
  const putAssignment = db.prepare(`
    INSERT INTO detailing_inspection_assignment (singleton, order_id, assignment_id) VALUES (1, ?, ?)
    ON CONFLICT(singleton) DO UPDATE SET order_id = excluded.order_id, assignment_id = excluded.assignment_id
  `);
  const clearAssignment = db.prepare('DELETE FROM detailing_inspection_assignment');
  const finishAssignment = db.prepare('DELETE FROM detailing_inspection_assignment WHERE order_id = ? AND assignment_id = ?');
  const lastCompletion = db.prepare(`SELECT order_id AS orderId, assignment_id AS assignmentId,
    order_version AS expectedUpdatedAt, completed_at AS completedAt FROM detailing_inspection_completion WHERE singleton = 1`);
  const saveCompletion = db.prepare(`
    INSERT INTO detailing_inspection_completion (singleton, order_id, assignment_id, order_version, completed_at) VALUES (1, ?, ?, ?, ?)
    ON CONFLICT(singleton) DO UPDATE SET order_id = excluded.order_id, assignment_id = excluded.assignment_id,
      order_version = excluded.order_version, completed_at = excluded.completed_at
  `);
  const clearCompletion = db.prepare('DELETE FROM detailing_inspection_completion');
  const passwordCopy = passwordKey ? createPasswordCopy(db, passwordKey) : null;

  function accountSettings(row = account.get()) {
    return {
      phone: row?.phone ?? null,
      ...(passwordCopy && { passwordAvailable: passwordCopy.has(row?.passwordHash) }),
    };
  }

  async function saveAccount({ phone: rawPhone, password }, verifyAccess) {
    const phone = normalizeWashStaffPhone(rawPhone);
    if (!phone) throw new RequestError(400, 'Введите корректный номер телефона.', undefined, { field: 'phone' });
    const previous = account.get();
    const entered = password !== undefined && password !== '';
    if (!previous && !entered) throw new RequestError(400, 'Укажите пароль для устройства.', undefined, { field: 'password' });
    const passwordHash = entered ? await hashPassword(password) : previous.passwordHash;
    return transact(() => {
      verifyAccess();
      if (account.get()?.version !== previous?.version) {
        throw new RequestError(409, 'Настройки доступа уже изменились. Обновите их и повторите сохранение.', 'DETAILING_INSPECTION_ACCOUNT_CHANGED');
      }
      if (!previous || entered || phone !== previous.phone) {
        putAccount.run(phone, passwordHash, randomUUID());
        if (entered) passwordCopy?.write(password, passwordHash);
        deleteSessions.run();
        clearAssignment.run();
        clearCompletion.run();
      }
      return accountSettings();
    });
  }

  async function login({ phone: rawPhone, password }, previousToken, verifyAccess) {
    const phone = normalizeWashStaffPhone(rawPhone);
    const row = account.get();
    const matchingAccount = row && phone === row.phone ? row : null;
    const valid = await matchesPassword(password, matchingAccount?.passwordHash);
    if (!matchingAccount || !valid) throw invalidCredentials();
    return transact(() => {
      verifyAccess();
      if (account.get()?.version !== row.version) throw invalidCredentials();
      const now = Date.now();
      const token = randomBytes(32).toString('base64url');
      const maxAge = sessionMs / 1000;
      expireSessions.run(now);
      logout(previousToken);
      putSession.run(digest(token), row.version, now + sessionMs);
      return { token, maxAge };
    });
  }

  function requireSession(token) {
    const session = typeof token === 'string' && tokenPattern.test(token) && findSession.get(digest(token), Date.now());
    if (!session || session.version !== account.get()?.version) throw notSignedIn();
  }

  function logout(token) {
    if (typeof token === 'string' && tokenPattern.test(token)) deleteSession.run(digest(token));
  }

  function handoff(orderId) {
    if (!account.get()) throw new RequestError(409, 'Сначала настройте телефон для осмотра.', 'DETAILING_INSPECTION_ACCOUNT_REQUIRED');
    if (orderId === null) {
      clearAssignment.run();
      return { orderId: null, assignmentId: null };
    }
    const assignmentId = randomUUID();
    putAssignment.run(orderId, assignmentId);
    return { orderId, assignmentId };
  }

  function complete(orderId, assignmentId, version, completedAt) {
    if (!finishAssignment.run(orderId, assignmentId).changes) return null;
    saveCompletion.run(orderId, assignmentId, version, completedAt);
    return { orderId, assignmentId, completedAt };
  }

  return {
    account: accountSettings,
    ...(passwordCopy && { readPassword: () => transact(() => passwordCopy.read(account.get()?.passwordHash), { readOnly: true }) }),
    assignment: () => assignment.get(),
    lastCompletion: () => lastCompletion.get(),
    saveAccount, login, requireSession, logout, handoff, complete,
  };
}
