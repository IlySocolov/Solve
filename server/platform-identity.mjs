import {
  createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, scrypt, scryptSync, timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';
import { minimumPasswordLength } from '../shared/password-policy.mjs';
import { companyAssignableRoles, invitationNameLimit } from '../shared/team-invitation.mjs';
import { optionalText, RequestError, requireText } from './orders.mjs';
import { isSingleEmail } from './email-address.mjs';
import { createRequestLimiter, rateLimitIp } from './request-limits.mjs';

const deriveKey = promisify(scrypt);
const scryptCost = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const fallbackPassword = `${randomBytes(16).toString('hex')}:${randomBytes(32).toString('hex')}`;
const platformRoles = ['owner', 'finance', 'support', 'viewer'];
const tenantRoles = ['owner', 'manager', 'administrator', 'staff', 'accountant', 'receptionist'];
const legacyPhotoRole = 'photo_staff';
const organizationStatuses = ['active', 'suspended', 'archived'];
const cookieNames = { platform: 'carwash_platform', tenant: 'carwash_tenant' };
const sessionLifetimes = { platform: 8 * 60 * 60, tenant: 12 * 60 * 60 };
const inviteLifetime = 48 * 60 * 60 * 1000;
const resetLifetime = 30 * 60 * 1000;
const resetCooldown = 5 * 60 * 1000;
const base32Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const tokenPattern = /^[a-f0-9]{64}$/;
const slugPattern = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const timestamp = (value = Date.now()) => new Date(value).toISOString();
const digest = (value) => createHash('sha256').update(value).digest('hex');
const newToken = () => randomBytes(32).toString('hex');
const tenantPath = (slug) => `/t/${slug}`;
const teamAuditFilter = "action IN ('company.member_changed', 'company.member_renamed', 'invite.created', 'invite.revoked', 'invite.accepted')";

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function requireEmail(value) {
  const email = normalizeEmail(value);
  if (!isSingleEmail(email)) {
    throw new RequestError(400, 'Введите корректный адрес электронной почты.');
  }
  return email;
}

function optionalEmail(value = '') {
  if (typeof value === 'string' && !value.trim()) return '';
  return requireEmail(value);
}

function requirePassword(password) {
  if (typeof password !== 'string' || password.length < minimumPasswordLength || password.length > 256) {
    throw new RequestError(400, `Пароль должен содержать от ${minimumPasswordLength} до 256 символов.`);
  }
  return password;
}

function requireRole(role, allowed) {
  if (!allowed.includes(role)) throw new RequestError(400, 'Выберите доступную роль.');
  return role;
}

function validateBranches(branchIds = []) {
  if (!Array.isArray(branchIds) || branchIds.length > 250 || branchIds.some((id) => typeof id !== 'string' || !id || id.length > 100)) {
    throw new RequestError(400, 'Укажите корректный список филиалов.');
  }
  return [...new Set(branchIds)];
}

function validateEmployeeLinks(role, branchIds, employeeLinks = {}, requireAssignments = true) {
  if (!employeeLinks || typeof employeeLinks !== 'object' || Array.isArray(employeeLinks)) {
    throw new RequestError(400, 'Проверьте связь с карточками сотрудников.');
  }
  const entries = Object.entries(employeeLinks);
  if (entries.some(([branch, employee]) => !branchIds.includes(branch) ||
    typeof employee !== 'string' || !/^[\w-]{1,100}$/.test(employee))) {
    throw new RequestError(400, 'Выберите карточку сотрудника в соответствующем филиале.');
  }
  if (requireAssignments && role === legacyPhotoRole &&
      (!branchIds.length || branchIds.some((branch) => !Object.hasOwn(employeeLinks, branch)))) {
    throw new RequestError(400, 'Выберите филиал и карточку сотрудника для доступа к фото.');
  }
  if (requireAssignments && ['receptionist', 'administrator'].includes(role) && !branchIds.length) {
    throw new RequestError(400, role === 'administrator' ? 'Выберите филиал для администратора.' : 'Выберите филиал для приёмщика.');
  }
  return Object.fromEntries(entries);
}

const membershipsDefinition = `
  tenant_id TEXT NOT NULL REFERENCES platform_organizations(id), user_id TEXT NOT NULL REFERENCES platform_users(id),
  role TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'administrator', 'staff', 'accountant', 'receptionist', 'photo_staff')),
  status TEXT NOT NULL CHECK (status IN ('active', 'revoked')), branch_ids TEXT NOT NULL DEFAULT '[]',
  employee_links TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, user_id)
`;

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = await deriveKey(requirePassword(password), salt, 32, scryptCost);
  return `${salt}:${hash.toString('hex')}`;
}

export async function matchesPassword(password, storedHash = fallbackPassword) {
  const validInput = typeof password === 'string' && password.length <= 256;
  const [salt, expected] = storedHash.split(':');
  const actual = await deriveKey(validInput ? password : '', salt, 32, scryptCost);
  return timingSafeEqual(actual, Buffer.from(expected, 'hex')) && validInput;
}

function decodeBase32(secret) {
  const characters = typeof secret === 'string' ? secret.replace(/[\s=-]/g, '').toUpperCase() : '';
  if (!/^[A-Z2-7]{26,128}$/.test(characters)) throw new Error('Недопустимый секрет TOTP в формате Base32.');
  const bytes = [];
  let buffer = 0;
  let available = 0;
  for (const character of characters) {
    buffer = (buffer << 5) | base32Alphabet.indexOf(character);
    available += 5;
    if (available < 8) continue;
    available -= 8;
    bytes.push((buffer >>> available) & 255);
  }
  return Buffer.from(bytes);
}

function newTotpSecret() {
  return Array.from(randomBytes(32), (byte) => base32Alphabet[byte & 31]).join('');
}

function matchingTotpStep(secret, code, now) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return null;
  const key = decodeBase32(secret);
  const current = Math.floor(now / 30_000);
  const entered = Buffer.from(code);
  for (const step of [current, current - 1, current + 1]) {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step));
    const mac = createHmac('sha1', key).update(counter).digest();
    const offset = mac.at(-1) & 15;
    const computed = String((mac.readUInt32BE(offset) & 0x7fff_ffff) % 1_000_000).padStart(6, '0');
    if (timingSafeEqual(entered, Buffer.from(computed))) return step;
  }
  return null;
}

function sessionToken(request, name) {
  for (const entry of (request.headers.cookie || '').split(';')) {
    const part = entry.trim();
    if (!part.startsWith(`${name}=`)) continue;
    const value = part.slice(name.length + 1);
    return tokenPattern.test(value) ? value : null;
  }
  return null;
}

function companyPath(company) {
  return company && { ...company, shareRequisites: Boolean(company.shareRequisites), path: tenantPath(company.slug) };
}

function accessCompany({ id, name, slug, status }) {
  return { id, name, slug, status, path: tenantPath(slug) };
}

const companyColumns = `id, name, slug, status, legal_name AS legalName, inn, kpp, ogrn, legal_address AS legalAddress,
  bank_name AS bankName, bank_bik AS bankBik, bank_account AS bankAccount, bank_correspondent_account AS bankCorrespondentAccount,
  share_requisites AS shareRequisites, billing_email AS billingEmail,
  owner_email AS ownerEmail, contact_name AS contactName, phone, time_zone AS timeZone, notes,
  created_at AS createdAt, updated_at AS updatedAt`;

function optionalAccountDigits(value, label, length) {
  const digits = optionalText(value, label, length);
  if (digits && (digits.length !== length || !/^[0-9]+$/.test(digits))) {
    throw new RequestError(400, `Поле «${label}» должно содержать ${length} цифр.`);
  }
  return digits;
}

function companyInput(input, current = {}) {
  const fields = { ...current, ...input };
  const slug = typeof fields.slug === 'string' ? fields.slug.trim().toLowerCase() : '';
  if (!slugPattern.test(slug)) throw new RequestError(400, 'Адрес компании должен содержать до 48 латинских букв, цифр или дефисов.');
  const status = fields.status === undefined ? 'active' : fields.status;
  if (!organizationStatuses.includes(status)) throw new RequestError(400, 'Выберите доступный статус компании.');
  const shareRequisites = fields.shareRequisites === undefined ? false : fields.shareRequisites;
  if (typeof shareRequisites !== 'boolean') throw new RequestError(400, 'Проверьте настройку передачи реквизитов в сервис.');
  const inn = optionalText(fields.inn, 'ИНН', 12);
  const kpp = optionalText(fields.kpp, 'КПП', 9);
  const ogrn = optionalText(fields.ogrn, 'ОГРН или ОГРНИП', 15);
  if (inn && !/^(\d{10}|\d{12})$/.test(inn)) throw new RequestError(400, 'ИНН должен содержать 10 или 12 цифр.');
  if (kpp && !/^\d{9}$/.test(kpp)) throw new RequestError(400, 'КПП должен содержать 9 цифр.');
  if (ogrn && !/^\d{13}(?:\d{2})?$/.test(ogrn)) throw new RequestError(400, 'ОГРН должен содержать 13 цифр, ОГРНИП — 15 цифр.');
  const timeZone = optionalText(fields.timeZone, 'Часовой пояс', 100) || 'Europe/Moscow';
  try {
    new Intl.DateTimeFormat('ru-RU', { timeZone });
  } catch {
    throw new RequestError(400, 'Выберите корректный часовой пояс.');
  }
  return {
    name: requireText(fields.name, 'Название компании'), slug, status, shareRequisites, inn, kpp, ogrn, timeZone,
    legalName: optionalText(fields.legalName, 'Юридическое наименование', 250),
    legalAddress: optionalText(fields.legalAddress, 'Юридический адрес', 350),
    bankName: optionalText(fields.bankName, 'Банк', 160),
    bankBik: optionalAccountDigits(fields.bankBik, 'БИК', 9),
    bankAccount: optionalAccountDigits(fields.bankAccount, 'Расчётный счёт', 20),
    bankCorrespondentAccount: optionalAccountDigits(fields.bankCorrespondentAccount, 'Корреспондентский счёт', 20),
    billingEmail: optionalEmail(fields.billingEmail),
    ownerEmail: optionalEmail(fields.ownerEmail),
    contactName: optionalText(fields.contactName, 'Контактное лицо', 160),
    phone: optionalText(fields.phone, 'Телефон', 50),
    notes: optionalText(fields.notes, 'Заметка'),
  };
}

export function createIdentity(db, options = {}) {
  const secureCookies = options.secureCookies ?? process.env.NODE_ENV === 'production';
  const totpEnabled = options.totpEnabled ?? true;
  const requireTotp = totpEnabled && (options.requireTotp ?? process.env.CRM_PLATFORM_REQUIRE_TOTP === '1');
  const rootEmailSetting = options.adminEmail ?? process.env.CRM_PLATFORM_ADMIN_EMAIL;
  const rootPassword = options.adminPassword ?? process.env.CRM_PLATFORM_ADMIN_PASSWORD;
  const rootTotp = options.adminTotpSecret ?? process.env.CRM_PLATFORM_ADMIN_TOTP_SECRET;
  const keySetting = options.totpKey ?? process.env.CRM_PLATFORM_TOTP_KEY;
  const rootEmail = rootEmailSetting ? requireEmail(rootEmailSetting) : '';
  const totpKey = totpEnabled && keySetting && createHash('sha256').update(keySetting).digest();

  if (totpEnabled && keySetting && Buffer.byteLength(keySetting) < 32) throw new Error('CRM_PLATFORM_TOTP_KEY должен содержать не менее 32 байт.');
  if (requireTotp && !totpKey) throw new Error('Для обязательной двухфакторной аутентификации нужен CRM_PLATFORM_TOTP_KEY.');
  if (totpEnabled && rootTotp) decodeBase32(rootTotp);

  db.exec(`
    CREATE TABLE IF NOT EXISTS platform_users (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password_hash TEXT NOT NULL,
      platform_role TEXT CHECK (platform_role IN ('owner', 'finance', 'support', 'viewer')),
      totp_secret TEXT, totp_last_step INTEGER NOT NULL DEFAULT -1, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS platform_organizations (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL CHECK (status IN ('active', 'suspended', 'archived')), legal_name TEXT NOT NULL,
      inn TEXT NOT NULL, kpp TEXT NOT NULL, ogrn TEXT NOT NULL DEFAULT '', legal_address TEXT NOT NULL DEFAULT '',
      bank_name TEXT NOT NULL DEFAULT '', bank_bik TEXT NOT NULL DEFAULT '', bank_account TEXT NOT NULL DEFAULT '',
      bank_correspondent_account TEXT NOT NULL DEFAULT '',
      share_requisites INTEGER NOT NULL DEFAULT 0 CHECK (share_requisites IN (0, 1)),
      billing_email TEXT NOT NULL, owner_email TEXT NOT NULL,
      contact_name TEXT NOT NULL, phone TEXT NOT NULL, time_zone TEXT NOT NULL, notes TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS platform_org_slugs (
      slug TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES platform_organizations(id)
    );
    CREATE TABLE IF NOT EXISTS platform_memberships (${membershipsDefinition});
    CREATE INDEX IF NOT EXISTS platform_memberships_by_user ON platform_memberships (user_id, status);
    CREATE TABLE IF NOT EXISTS platform_sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES platform_users(id),
      realm TEXT NOT NULL CHECK (realm IN ('platform', 'tenant')), mfa INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS platform_sessions_expiry ON platform_sessions (expires_at);
    CREATE TABLE IF NOT EXISTS platform_password_resets (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES platform_users(id),
      realm TEXT NOT NULL CHECK (realm IN ('platform', 'tenant')), created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS platform_password_resets_by_user ON platform_password_resets (user_id, created_at);
    CREATE TABLE IF NOT EXISTS platform_invitations (
      id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, tenant_id TEXT REFERENCES platform_organizations(id),
      email TEXT NOT NULL, role TEXT NOT NULL, branch_ids TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
      accepted_at TEXT, revoked_at TEXT, totp_secret TEXT, invitee_name TEXT
    );
    CREATE INDEX IF NOT EXISTS platform_invitations_by_scope ON platform_invitations (tenant_id, email);
    CREATE TABLE IF NOT EXISTS platform_audit (
      id INTEGER PRIMARY KEY, actor_id TEXT, tenant_id TEXT, action TEXT NOT NULL, details TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS platform_audit_team_revision ON platform_audit (tenant_id, id DESC) WHERE ${teamAuditFilter};
  `);

  for (const table of ['platform_memberships', 'platform_invitations']) {
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some(({ name }) => name === 'branch_ids')) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN branch_ids TEXT NOT NULL DEFAULT '[]'`);
    }
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some(({ name }) => name === 'employee_links')) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN employee_links TEXT NOT NULL DEFAULT '{}'`);
    }
  }

  // Guard transitions so existing companies with duplicate owners can be corrected explicitly.
  const companyOwnerGuards = `
    CREATE INDEX IF NOT EXISTS platform_active_company_owners
      ON platform_memberships (tenant_id, user_id) WHERE role = 'owner' AND status = 'active';
    CREATE TRIGGER IF NOT EXISTS platform_company_owner_insert
      BEFORE INSERT ON platform_memberships
      WHEN NEW.role = 'owner' AND NEW.status = 'active' AND EXISTS (
        SELECT 1 FROM platform_memberships WHERE tenant_id = NEW.tenant_id AND user_id <> NEW.user_id
          AND role = 'owner' AND status = 'active'
      )
      BEGIN SELECT RAISE(ABORT, 'Company already has an active owner'); END;
    CREATE TRIGGER IF NOT EXISTS platform_company_owner_update
      BEFORE UPDATE OF role, status, tenant_id, user_id ON platform_memberships
      WHEN NEW.role = 'owner' AND NEW.status = 'active'
        AND (OLD.role <> 'owner' OR OLD.status <> 'active' OR OLD.tenant_id <> NEW.tenant_id OR OLD.user_id <> NEW.user_id)
        AND EXISTS (
          SELECT 1 FROM platform_memberships WHERE tenant_id = NEW.tenant_id AND user_id <> NEW.user_id
            AND role = 'owner' AND status = 'active'
        )
      BEGIN SELECT RAISE(ABORT, 'Company already has an active owner'); END;
  `;
  const invitationColumns = db.prepare('PRAGMA table_info(platform_invitations)');
  const membershipSchema = db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'platform_memberships'");
  transact(() => {
    if (!invitationColumns.all().some(({ name }) => name === 'invitee_name')) {
      db.exec('ALTER TABLE platform_invitations ADD COLUMN invitee_name TEXT');
    }
    if (!membershipSchema.get().sql.includes("'administrator'")) {
      db.exec(`
        CREATE TABLE platform_memberships_migration (${membershipsDefinition});
        INSERT INTO platform_memberships_migration
          (tenant_id, user_id, role, status, branch_ids, employee_links, created_at, updated_at)
          SELECT tenant_id, user_id, role, status, branch_ids, employee_links, created_at, updated_at
          FROM platform_memberships;
        DROP TABLE platform_memberships;
        ALTER TABLE platform_memberships_migration RENAME TO platform_memberships;
        CREATE INDEX platform_memberships_by_user ON platform_memberships (user_id, status);
      `);
    }
    db.exec(companyOwnerGuards);
  });

  const teamIndexSchema = db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'platform_audit_team_revision'").get().sql;
  if (!teamIndexSchema.includes("'company.member_renamed'")) {
    transact(() => db.exec(`
      DROP INDEX platform_audit_team_revision;
      CREATE INDEX platform_audit_team_revision ON platform_audit (tenant_id, id DESC) WHERE ${teamAuditFilter};
    `));
  }

  const companyColumnInfo = db.prepare('PRAGMA table_info(platform_organizations)');
  const textColumns = ['ogrn', 'legal_address', 'bank_name', 'bank_bik', 'bank_account', 'bank_correspondent_account'];
  const currentCompanyColumns = new Set(companyColumnInfo.all().map(({ name }) => name));
  if ([...textColumns, 'share_requisites'].some((column) => !currentCompanyColumns.has(column))) {
    transact(() => {
      const liveColumns = new Set(companyColumnInfo.all().map(({ name }) => name));
      for (const column of textColumns) {
        if (!liveColumns.has(column)) db.exec(`ALTER TABLE platform_organizations ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
      }
      if (!liveColumns.has('share_requisites')) {
        db.exec('ALTER TABLE platform_organizations ADD COLUMN share_requisites INTEGER NOT NULL DEFAULT 0 CHECK (share_requisites IN (0, 1))');
      }
    });
  }

  const findUser = db.prepare('SELECT * FROM platform_users WHERE id = ?');
  const findEmail = db.prepare('SELECT * FROM platform_users WHERE email = ?');
  const organization = db.prepare(`SELECT ${companyColumns} FROM platform_organizations WHERE id = ?`);
  const organizationForSlug = db.prepare(`SELECT ${companyColumns} FROM platform_organizations WHERE slug = ?`);
  const organizationSlug = db.prepare('SELECT tenant_id FROM platform_org_slugs WHERE slug = ?');
  const reserveSlug = db.prepare('INSERT OR IGNORE INTO platform_org_slugs (slug, tenant_id) VALUES (?, ?)');
  const findInvitation = db.prepare('SELECT * FROM platform_invitations WHERE id = ? AND tenant_id IS ?');
  const findInvitationToken = db.prepare('SELECT * FROM platform_invitations WHERE token_hash = ?');
  const memberColumns = `u.id, u.id AS userId, u.email, u.name, m.role, m.status, m.branch_ids AS branchIds, m.employee_links AS employeeLinks,
    m.created_at AS createdAt, m.updated_at AS updatedAt`;
  const findMember = db.prepare(`
    SELECT ${memberColumns}
    FROM platform_memberships m JOIN platform_users u ON m.user_id = u.id WHERE m.tenant_id = ? AND m.user_id = ?
  `);
  const otherActiveOwner = db.prepare(`
    SELECT 1 FROM platform_memberships
    WHERE tenant_id = ? AND user_id IS NOT ? AND role = 'owner' AND status = 'active' LIMIT 1
  `);
  const pendingOwnerInvite = db.prepare(`
    SELECT 1 FROM platform_invitations
    WHERE tenant_id = ? AND email IS NOT ? AND role = 'owner'
      AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ? LIMIT 1
  `);
  const canResetClientPassword = "m.status = 'active' AND u.platform_role IS NULL AND o.status <> 'archived'";
  const resettableClient = db.prepare(`
    SELECT u.password_hash AS passwordHash
    FROM platform_memberships m
    JOIN platform_users u ON u.id = m.user_id
    JOIN platform_organizations o ON o.id = m.tenant_id
    WHERE m.tenant_id = ? AND m.user_id = ? AND ${canResetClientPassword}
  `);
  const listClientAccess = db.prepare(`
    WITH ranked_invitations AS (
      SELECT i.id, i.tenant_id, i.email, i.invitee_name, i.role, i.expires_at, i.accepted_at, i.revoked_at,
        ROW_NUMBER() OVER (PARTITION BY i.tenant_id, i.email ORDER BY i.created_at DESC, i.rowid DESC) AS position
      FROM platform_invitations i
      WHERE i.tenant_id IS NOT NULL
    ),
    client_access AS (
      SELECT u.id, o.id AS companyId, o.name AS companyName, o.slug AS companySlug,
        u.email, u.name, m.role, m.status, 'member' AS kind, NULL AS expiresAt,
        (${canResetClientPassword}) AS canResetPassword
      FROM platform_memberships m
      JOIN platform_organizations o ON o.id = m.tenant_id
      JOIN platform_users u ON u.id = m.user_id
      UNION ALL
      SELECT i.id, o.id, o.name, o.slug, i.email, COALESCE(i.invitee_name, ''), i.role, NULL, 'invitation', i.expires_at, 0
      FROM ranked_invitations i
      JOIN platform_organizations o ON o.id = i.tenant_id
      WHERE i.position = 1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND o.status <> 'archived'
        AND NOT EXISTS (
          SELECT 1
          FROM platform_users u JOIN platform_memberships m ON m.user_id = u.id
          WHERE u.email = i.email AND m.tenant_id = i.tenant_id AND m.status = 'active'
        )
    )
    SELECT id, companyId, companyName, companySlug, email, name, role, status, kind, expiresAt, canResetPassword
    FROM client_access
    ORDER BY companyName COLLATE NOCASE, companyId, email COLLATE NOCASE, kind DESC, id
  `);
  const auditLog = db.prepare('INSERT INTO platform_audit (actor_id, tenant_id, action, details, created_at) VALUES (?, ?, ?, ?, ?)');
  const teamAuditTail = db.prepare(`SELECT id FROM platform_audit WHERE tenant_id = ? AND ${teamAuditFilter} ORDER BY id DESC LIMIT 1`);
  const teamRevisionSalt = newToken();
  const findSession = db.prepare(`
    SELECT u.*, s.expires_at, s.mfa FROM platform_sessions s JOIN platform_users u ON s.user_id = u.id
      WHERE s.token_hash = ? AND s.realm = ? AND s.expires_at > ?
  `);
  const removeSession = db.prepare('DELETE FROM platform_sessions WHERE token_hash = ? AND realm = ?');
  const findReset = db.prepare('SELECT * FROM platform_password_resets WHERE token_hash = ? AND expires_at > ?');
  const requestLimits = options.requestLimits ?? createRequestLimiter(db);

  function transact(action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function audit(actorId, tenantId, action, details = {}) {
    auditLog.run(actorId ?? null, tenantId ?? null, action, JSON.stringify(details), timestamp());
  }

  function teamRevision(tenantId) {
    return digest(`${teamRevisionSalt}:${tenantId}:${teamAuditTail.get(tenantId)?.id ?? 0}`);
  }

  function auditList() {
    return db.prepare(`
      SELECT a.id, actor_id AS actorId, u.email AS actorEmail, tenant_id AS tenantId, action, details, a.created_at AS createdAt
      FROM platform_audit a LEFT JOIN platform_users u ON u.id = a.actor_id ORDER BY a.id DESC LIMIT 250
    `).all().map((row) => ({ ...row, details: JSON.parse(row.details) }));
  }

  function encryptTotp(secret) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', totpKey, iv);
    const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString('hex')).join(':');
  }

  function decryptTotp(stored) {
    if (!totpKey) throw new Error('CRM_PLATFORM_TOTP_KEY нужен для чтения сохранённых настроек TOTP.');
    const [iv, tag, encrypted] = stored.split(':').map((part) => Buffer.from(part, 'hex'));
    const cipher = createDecipheriv('aes-256-gcm', totpKey, iv);
    cipher.setAuthTag(tag);
    return Buffer.concat([cipher.update(encrypted), cipher.final()]).toString('utf8');
  }

  const hasTotp = (user) => totpEnabled && Boolean(user.totp_secret || (user.email === rootEmail && rootTotp));

  function totpFor(user) {
    if (!totpEnabled) return null;
    if (user.email === rootEmail && rootTotp) return rootTotp;
    return user.totp_secret ? decryptTotp(user.totp_secret) : null;
  }

  const bootstrapNeeded = !db.prepare("SELECT 1 FROM platform_users WHERE platform_role = 'owner' LIMIT 1").get();
  if (bootstrapNeeded && Boolean(rootEmail) !== Boolean(rootPassword)) {
    throw new Error('Задайте CRM_PLATFORM_ADMIN_EMAIL и CRM_PLATFORM_ADMIN_PASSWORD вместе для первого запуска.');
  }
  if (bootstrapNeeded && rootEmail) {
    if (requireTotp && !rootTotp) throw new Error('Для первого владельца задайте CRM_PLATFORM_ADMIN_TOTP_SECRET.');
    if (findEmail.get(rootEmail)) throw new Error('Адрес первого владельца уже закреплён за пользователем платформы.');
    const salt = randomBytes(16).toString('hex');
    const hash = scryptSync(requirePassword(rootPassword), salt, 32, scryptCost).toString('hex');
    transact(() => {
      if (db.prepare("SELECT 1 FROM platform_users WHERE platform_role = 'owner' LIMIT 1").get()) return;
      const id = randomUUID();
      const encryptedTotp = rootTotp && totpKey ? encryptTotp(rootTotp) : null;
      db.prepare(`
        INSERT INTO platform_users (id, email, name, password_hash, platform_role, totp_secret, created_at)
        VALUES (?, ?, ?, ?, 'owner', ?, ?)
      `).run(id, rootEmail, options.adminName ?? process.env.CRM_PLATFORM_ADMIN_NAME ?? 'Владелец платформы', `${salt}:${hash}`, encryptedTotp, timestamp());
      audit(id, null, 'platform.owner_created');
    });
  }

  function rateLimit(request, action, account) {
    const address = options.clientIp?.(request) ?? request.socket?.remoteAddress;
    requestLimits.check(action, { ip: rateLimitIp(address) });
    if (account) requestLimits.check(action, { account });
  }

  function cookieName(realm) {
    return `${secureCookies ? '__Host-' : ''}${cookieNames[realm]}`;
  }

  function setCookie(response, realm, token, maxAge) {
    const cookie = `${cookieName(realm)}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secureCookies ? '; Secure' : ''}`;
    if (response.appendHeader) response.appendHeader('Set-Cookie', cookie);
    else response.setHeader('Set-Cookie', cookie);
  }

  function publicSession(user, realm, expiresAt) {
    return {
      user: { id: user.id, email: user.email, name: user.name, platformRole: realm === 'platform' ? user.platform_role : null },
      realm,
      expiresAt: timestamp(expiresAt),
    };
  }

  function session(request, realm, { includeFingerprint = false } = {}) {
    const token = sessionToken(request, cookieName(realm));
    if (!token) return null;
    const sessionFingerprint = digest(token);
    const row = findSession.get(sessionFingerprint, realm, Date.now());
    if (!row || (realm === 'platform' && (!row.platform_role || ((requireTotp || hasTotp(row)) && !row.mfa)))) return null;
    const result = publicSession(row, realm, row.expires_at);
    return includeFingerprint ? { ...result, sessionFingerprint } : result;
  }

  function startSession(request, response, realm, user, verifiedTotp = false) {
    const now = Date.now();
    const token = newToken();
    const cookieAge = sessionLifetimes[realm];
    const expiresAt = now + cookieAge * 1000;
    const oldToken = sessionToken(request, cookieName(realm));
    if (oldToken) removeSession.run(digest(oldToken), realm);
    db.prepare('DELETE FROM platform_sessions WHERE expires_at <= ?').run(now);
    db.prepare('INSERT INTO platform_sessions (token_hash, user_id, realm, mfa, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(digest(token), user.id, realm, Number(verifiedTotp), expiresAt);
    setCookie(response, realm, token, cookieAge);
    return publicSession(user, realm, expiresAt);
  }

  function logout(request, response, realm) {
    const token = sessionToken(request, cookieName(realm));
    if (token) removeSession.run(digest(token), realm);
    setCookie(response, realm, '', 0);
    return { status: 'signed_out' };
  }

  function validateTotp(secret, input) {
    if (!input) throw new RequestError(401, 'Введите код из приложения-аутентификатора.');
    const step = matchingTotpStep(secret, input, Date.now());
    if (step === null) throw new RequestError(401, 'Неверный или просроченный код подтверждения.');
    return step;
  }

  function consumeTotp(userId, step) {
    const result = db.prepare('UPDATE platform_users SET totp_last_step = ? WHERE id = ? AND totp_last_step < ?').run(step, userId, step);
    if (!result.changes) throw new RequestError(401, 'Дождитесь следующего кода подтверждения.');
  }

  async function login(request, response, realm, input) {
    const email = normalizeEmail(input.email ?? input.login).slice(0, 254);
    rateLimit(request, realm, email);
    const user = findEmail.get(email);
    const authorized = await matchesPassword(input.password, user?.password_hash);
    if (!user || !authorized) throw new RequestError(401, 'Проверьте электронную почту и пароль.');
    return transact(() => {
      const current = findUser.get(user.id);
      if (!current || current.password_hash !== user.password_hash || (realm === 'platform' && !current.platform_role)) {
        throw new RequestError(401, 'Проверьте электронную почту и пароль.');
      }
      const secret = realm === 'platform' ? totpFor(current) : null;
      if (realm === 'platform' && requireTotp && !secret) throw new RequestError(403, 'Подключите двухфакторную аутентификацию через приглашение администратора.');
      if (secret) consumeTotp(current.id, validateTotp(secret, input.totp));
      requestLimits.clear(realm, 'account', email);
      if (realm === 'platform') audit(current.id, null, 'platform.signed_in');
      return startSession(request, response, realm, current, Boolean(secret));
    });
  }

  function resolve(request, slug) {
    const current = session(request, 'tenant');
    if (!current) return { status: 'signed_out' };
    const memberships = db.prepare(`
      SELECT o.id, o.name, o.slug, o.status, o.updated_at AS companyRevision, m.role, m.branch_ids AS branchIds, m.employee_links AS employeeLinks FROM platform_memberships m
      JOIN platform_organizations o ON m.tenant_id = o.id
      WHERE m.user_id = ? AND m.status = 'active' AND o.status <> 'archived'
      ORDER BY o.name, o.id
    `).all(current.user.id);
    const requested = typeof slug === 'string' && slugPattern.test(slug) ? organizationSlug.get(slug) : null;
    const match = requested && memberships.find(({ id }) => id === requested.tenant_id);
    const choices = memberships.map((row) => ({ ...accessCompany(row), role: row.role, branchIds: JSON.parse(row.branchIds) }));
    if (match) {
      const tenant = accessCompany(match);
      return {
        status: slug === tenant.slug ? 'active' : 'redirect', tenant, role: match.role, companyRevision: match.companyRevision,
        branchIds: JSON.parse(match.branchIds), employeeLinks: JSON.parse(match.employeeLinks), choices, path: tenant.path,
      };
    }
    if (choices.length === 1) {
      const tenant = accessCompany(choices[0]);
      return { status: 'redirect', tenant, role: choices[0].role, branchIds: choices[0].branchIds, choices, path: tenant.path };
    }
    return { status: choices.length ? 'choose' : 'no_access', choices };
  }

  const organizations = () => db.prepare(`SELECT ${companyColumns} FROM platform_organizations ORDER BY name, id`).all().map(companyPath);
  const organizationById = (id) => companyPath(organization.get(id));
  const organizationBySlug = (slug) => companyPath(organizationForSlug.get(slug));
  const organizationByReservedSlug = (slug) => {
    const alias = organizationSlug.get(slug);
    return alias && organizationById(alias.tenant_id);
  };

  function assertAvailableSlug(slug, id) {
    const reserved = organizationSlug.get(slug);
    if (reserved && reserved.tenant_id !== id) throw new RequestError(409, 'Этот адрес компании уже используется.');
  }

  function createOrganization(actorId, input) {
    const fields = companyInput(input);
    return transact(() => {
      const id = randomUUID();
      const date = timestamp();
      assertAvailableSlug(fields.slug, id);
      db.prepare(`
        INSERT INTO platform_organizations (id, name, slug, status, legal_name, inn, kpp, ogrn, legal_address,
          bank_name, bank_bik, bank_account, bank_correspondent_account, share_requisites,
          billing_email, owner_email, contact_name, phone, time_zone, notes, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, fields.name, fields.slug, fields.status, fields.legalName, fields.inn, fields.kpp, fields.ogrn, fields.legalAddress,
        fields.bankName, fields.bankBik, fields.bankAccount, fields.bankCorrespondentAccount,
        Number(fields.shareRequisites), fields.billingEmail, fields.ownerEmail, fields.contactName, fields.phone, fields.timeZone, fields.notes, date, date);
      reserveSlug.run(fields.slug, id);
      audit(actorId, id, 'company.created', { slug: fields.slug, status: fields.status });
      return organizationById(id);
    });
  }

  function updateOrganization(actorId, id, input) {
    return transact(() => {
      const previous = organizationById(id);
      if (!previous) throw new RequestError(404, 'Компания не найдена.');
      const fields = companyInput(input, previous);
      assertAvailableSlug(fields.slug, id);
      reserveSlug.run(fields.slug, id);
      db.prepare(`
        UPDATE platform_organizations SET name = ?, slug = ?, status = ?, legal_name = ?, inn = ?, kpp = ?, ogrn = ?, legal_address = ?,
          bank_name = ?, bank_bik = ?, bank_account = ?, bank_correspondent_account = ?, share_requisites = ?, billing_email = ?,
          owner_email = ?, contact_name = ?, phone = ?, time_zone = ?, notes = ?, updated_at = ? WHERE id = ?
      `).run(fields.name, fields.slug, fields.status, fields.legalName, fields.inn, fields.kpp, fields.ogrn, fields.legalAddress,
        fields.bankName, fields.bankBik, fields.bankAccount, fields.bankCorrespondentAccount,
        Number(fields.shareRequisites), fields.billingEmail, fields.ownerEmail, fields.contactName, fields.phone, fields.timeZone, fields.notes, timestamp(), id);
      const changed = Object.keys(fields).filter((key) => fields[key] !== previous[key]);
      if (changed.length) audit(actorId, id, 'company.updated', { fields: changed, slug: fields.slug, status: fields.status });
      return organizationById(id);
    });
  }

  const publicMember = (row) => ({ ...row, branchIds: JSON.parse(row.branchIds), employeeLinks: JSON.parse(row.employeeLinks) });

  const listMembers = db.prepare(`
    SELECT ${memberColumns}, (${canResetClientPassword}) AS canResetPassword
    FROM platform_memberships m
    JOIN platform_users u ON u.id = m.user_id
    JOIN platform_organizations o ON o.id = m.tenant_id
    WHERE m.tenant_id = ? ORDER BY u.name, u.id
  `);

  function members(tenantId, { includePasswordReset = false } = {}) {
    return listMembers.all(tenantId).map(({ canResetPassword, ...row }) => ({
      ...publicMember(row),
      ...(includePasswordReset && { canResetPassword: Boolean(canResetPassword) }),
    }));
  }

  const seniorPayrollLinks = db.prepare(`
    SELECT DISTINCT link.value AS employeeId FROM platform_memberships m
    JOIN json_each(m.employee_links) link
    WHERE m.tenant_id = ? AND m.role IN ('owner', 'manager') AND link.key = ? AND link.type = 'text'
  `);
  const seniorPayrollEmployeeIds = (tenantId, branchId) =>
    seniorPayrollLinks.all(tenantId, branchId).map(({ employeeId }) => employeeId);

  function assertOwnerAvailable(tenantId, userId = null) {
    if (otherActiveOwner.get(tenantId, userId)) throw new RequestError(409, 'У компании уже есть владелец.');
  }

  function assertOwnerInviteAvailable(tenantId, date, recipient = null) {
    if (pendingOwnerInvite.get(tenantId, recipient, date)) {
      throw new RequestError(409, 'Для компании уже действует приглашение владельцу. Сначала отзовите его.');
    }
  }

  function updateMember(actorId, tenantId, userId, input, { beforeMembership, allowNameUpdate = false } = {}) {
    return transact(() => {
      const current = findMember.get(tenantId, userId);
      if (!current) throw new RequestError(404, 'Сотрудник компании не найден.');
      if (input.name !== undefined && !allowNameUpdate) throw new RequestError(403, 'Изменить имя может администратор платформы.');
      const name = input.name === undefined ? current.name : requireText(input.name, 'имя сотрудника', 120);
      const roleChanged = input.role !== undefined && input.role !== current.role;
      const role = roleChanged ? requireRole(input.role, companyAssignableRoles) : current.role;
      const status = input.status ?? current.status;
      const branchIds = input.branchIds === undefined ? JSON.parse(current.branchIds) : validateBranches(input.branchIds);
      const storedBranches = input.branchIds === undefined ? current.branchIds : JSON.stringify(branchIds);
      const branchIdsChanged = storedBranches !== current.branchIds;
      if (!['active', 'revoked'].includes(status)) throw new RequestError(400, 'Выберите доступный статус сотрудника.');
      if (role === legacyPhotoRole && current.status === 'revoked' && status === 'active') {
        throw new RequestError(409, 'Чтобы вернуть сотруднику доступ, выберите действующую роль.');
      }
      const previousLinks = Object.fromEntries(Object.entries(JSON.parse(current.employeeLinks)).filter(([branch]) => branchIds.includes(branch)));
      const checkLinks = roleChanged || status !== current.status || branchIdsChanged || input.employeeLinks !== undefined;
      const employeeLinks = checkLinks
        ? validateEmployeeLinks(role, branchIds, input.employeeLinks ?? previousLinks, status === 'active') : previousLinks;
      const storedLinks = checkLinks ? JSON.stringify(employeeLinks) : current.employeeLinks;
      const currentlyOwns = current.role === 'owner' && current.status === 'active';
      const willOwn = role === 'owner' && status === 'active';
      if (currentlyOwns && !willOwn && !otherActiveOwner.get(tenantId, userId)) {
        throw new RequestError(409, 'Нельзя снять доступ или роль единственного владельца компании.');
      }
      if (willOwn && !currentlyOwns) {
        assertOwnerAvailable(tenantId, userId);
        assertOwnerInviteAvailable(tenantId, timestamp());
      }
      if (roleChanged || status !== current.status || branchIdsChanged || storedLinks !== current.employeeLinks) {
        if (status === 'active') {
          beforeMembership?.({ tenantId, email: current.email, currentStatus: current.status, role, roleChanged, branchIds, branchIdsChanged, employeeLinks });
        }
        db.prepare('UPDATE platform_memberships SET role = ?, status = ?, branch_ids = ?, employee_links = ?, updated_at = ? WHERE tenant_id = ? AND user_id = ?')
          .run(role, status, storedBranches, storedLinks, timestamp(), tenantId, userId);
        audit(actorId, tenantId, 'company.member_changed', {
          userId, fromRole: current.role, role, fromStatus: current.status, status, branchIds, employeeLinks,
        });
      }
      if (name !== current.name) {
        db.prepare('UPDATE platform_users SET name = ? WHERE id = ?').run(name, userId);
        for (const membership of db.prepare('SELECT tenant_id FROM platform_memberships WHERE user_id = ?').all(userId)) {
          audit(actorId, membership.tenant_id, 'company.member_renamed', { userId });
        }
      }
      return publicMember(findMember.get(tenantId, userId));
    });
  }

  function publicUser(user) {
    return { id: user.id, email: user.email, name: user.name, platformRole: user.platform_role, mfaEnabled: hasTotp(user), createdAt: user.created_at };
  }

  const users = () => db.prepare('SELECT * FROM platform_users WHERE platform_role IS NOT NULL ORDER BY name, id').all().map(publicUser);

  function updatePlatformUser(actorId, userId, input) {
    return transact(() => {
      const current = findUser.get(userId);
      if (!current?.platform_role) throw new RequestError(404, 'Сотрудник платформы не найден.');
      const proposed = Object.hasOwn(input, 'platformRole') ? input.platformRole : input.role;
      const role = proposed === null ? null : requireRole(proposed, platformRoles);
      if (current.platform_role === 'owner' && role !== 'owner') {
        const otherOwner = db.prepare("SELECT 1 FROM platform_users WHERE platform_role = 'owner' AND id <> ? LIMIT 1").get(userId);
        if (!otherOwner) throw new RequestError(409, 'Сначала назначьте другого владельца платформы.');
      }
      if (role !== current.platform_role) {
        db.prepare('UPDATE platform_users SET platform_role = ? WHERE id = ?').run(role, userId);
        db.prepare("DELETE FROM platform_sessions WHERE user_id = ? AND realm = 'platform'").run(userId);
        audit(actorId, null, 'platform.role_changed', { userId, fromRole: current.platform_role, role });
      }
      return publicUser(findUser.get(userId));
    });
  }

  function invitationStatus(expiresAt, acceptedAt, revokedAt, now = timestamp()) {
    return acceptedAt ? 'accepted' : revokedAt ? 'revoked' : expiresAt <= now ? 'expired' : 'pending';
  }

  function clientAccess() {
    const now = timestamp();
    return listClientAccess.all().map(({ expiresAt, canResetPassword, ...entry }) => ({
      ...entry,
      canResetPassword: Boolean(canResetPassword),
      ...(entry.kind === 'invitation' && { status: invitationStatus(expiresAt, null, null, now) }),
    }));
  }

  function publicInvite(row) {
    const { id, tenant_id: tenantId, email, invitee_name: name, role, created_at: createdAt, expires_at: expiresAt,
      accepted_at: acceptedAt, revoked_at: revokedAt } = row;
    const status = invitationStatus(expiresAt, acceptedAt, revokedAt);
    return { id, tenantId, email, name: name ?? '', role, branchIds: JSON.parse(row.branch_ids),
      employeeLinks: JSON.parse(row.employee_links), status, createdAt, expiresAt, acceptedAt, revokedAt };
  }

  const invites = (tenantId = null) => db.prepare('SELECT * FROM platform_invitations WHERE tenant_id IS ? ORDER BY created_at DESC, rowid DESC')
    .all(tenantId).map(publicInvite);

  function invite(actorId, tenantId, input, { captureName = false } = {}) {
    const email = requireEmail(input.email);
    const role = requireRole(input.role, tenantId ? tenantRoles : platformRoles);
    // NULL keeps earlier invitations valid. An empty name asks the recipient to enter it.
    const inviteeName = captureName ? optionalText(input.name, 'ФИО', invitationNameLimit).replace(/\s+/g, ' ') : null;
    const branchIds = tenantId ? validateBranches(input.branchIds) : [];
    const employeeLinks = tenantId ? validateEmployeeLinks(role, branchIds, input.employeeLinks) : {};
    const scope = tenantId ?? null;
    const token = newToken();
    return transact(() => {
      const created = timestamp();
      if (tenantId) {
        const tenant = organizationById(tenantId);
        if (!tenant || tenant.status === 'archived') throw new RequestError(404, 'Компания недоступна.');
        if (role === 'owner') {
          assertOwnerAvailable(tenantId);
          assertOwnerInviteAvailable(tenantId, created, email);
        }
      }
      const existing = findEmail.get(email);
      const memberExists = existing && tenantId && findMember.get(tenantId, existing.id)?.status === 'active';
      const teamUserExists = !tenantId && existing?.platform_role
        && (!totpKey || hasTotp(existing) || existing.platform_role !== role);
      if (memberExists || teamUserExists) {
        throw new RequestError(409, 'Пользователь уже находится в команде. Измените его роль в списке сотрудников.');
      }
      db.prepare(`
        UPDATE platform_invitations SET revoked_at = ?, totp_secret = NULL
        WHERE tenant_id IS ? AND email = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?
      `).run(created, scope, email, created);
      const id = randomUUID();
      db.prepare(`
        INSERT INTO platform_invitations (id, token_hash, tenant_id, email, role, branch_ids, employee_links, created_at, expires_at, invitee_name)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, digest(token), scope, email, role, JSON.stringify(branchIds), JSON.stringify(employeeLinks),
        created, timestamp(Date.now() + inviteLifetime), inviteeName);
      audit(actorId, scope, 'invite.created', { inviteId: id, email, role, branchIds, employeeLinks });
      return { ...publicInvite(findInvitation.get(id, scope)), link: `/invite#${token}` };
    });
  }

  function revokeInvite(actorId, tenantId, id) {
    return transact(() => {
      const invitation = findInvitation.get(id, tenantId);
      if (!invitation) throw new RequestError(404, 'Приглашение не найдено.');
      if (publicInvite(invitation).status === 'pending') {
        db.prepare('UPDATE platform_invitations SET revoked_at = ?, totp_secret = NULL WHERE id = ?').run(timestamp(), id);
        audit(actorId, tenantId, 'invite.revoked', { inviteId: id });
      }
      return publicInvite(findInvitation.get(id, tenantId));
    });
  }

  function liveInvite(hash) {
    const row = findInvitationToken.get(hash);
    if (!row || publicInvite(row).status !== 'pending') throw new RequestError(404, 'Приглашение недействительно или срок его действия истёк.');
    if (row.tenant_id && row.role === legacyPhotoRole) {
      throw new RequestError(409, 'Эта роль больше не назначается. Попросите администратора прислать новое приглашение.');
    }
    const tenant = row.tenant_id ? organizationById(row.tenant_id) : null;
    if (row.tenant_id && (!tenant || tenant.status === 'archived')) throw new RequestError(404, 'Компания недоступна.');
    return { row, tenant };
  }

  function enrollmentResponse(row, secret) {
    const label = encodeURIComponent(`CarWash CRM:${row.email}`);
    const parameters = new URLSearchParams({ secret, issuer: 'CarWash CRM', algorithm: 'SHA1', digits: '6', period: '30' });
    return { status: 'totp_enrollment', secret, otpauthUri: `otpauth://totp/${label}?${parameters}` };
  }

  function readInvitation(token, requiredRealm) {
    if (typeof token !== 'string' || !tokenPattern.test(token)) throw new RequestError(404, 'Приглашение недействительно.');
    const hash = digest(token);
    const { row } = liveInvite(hash);
    const realm = row.tenant_id ? 'tenant' : 'platform';
    if (requiredRealm && realm !== requiredRealm) throw new RequestError(404, 'Приглашение недействительно.');
    return { hash, row, realm };
  }

  function invitationDetails(request, token, requiredRealm) {
    rateLimit(request, 'invite_details');
    const { row } = readInvitation(token, requiredRealm);
    return { requiresName: row.invitee_name === '' };
  }

  async function acceptInvite(request, response, input, { beforeMembership, requiredRealm } = {}) {
    rateLimit(request, 'invite');
    const { hash, row: initial, realm } = readInvitation(input.token, requiredRealm);
    requestLimits.check('invite', { token: hash });
    if ((realm === 'tenant' || input.email !== undefined) && requireEmail(input.email) !== initial.email) {
      throw new RequestError(400, 'Введите почту, которую указали при создании приглашения.');
    }
    const existing = findEmail.get(initial.email);
    const signedIn = existing && session(request, realm)?.user.id === existing.id;
    const countAccount = existing && !signedIn;
    if (existing && (realm === 'tenant' || !signedIn)) {
      if (countAccount) requestLimits.check('invite', { account: existing.id });
      if (!await matchesPassword(input.password, existing.password_hash)) {
        throw new RequestError(401, 'Введите пароль существующей учётной записи.');
      }
    }
    const inviteeName = initial.invitee_name === ''
      ? requireText(input.name, 'ФИО', invitationNameLimit).replace(/\s+/g, ' ') : initial.invitee_name;
    const passwordHash = existing ? null : await hashPassword(input.password);
    const name = existing?.name ?? (inviteeName ?? (optionalText(input.name, 'Имя', invitationNameLimit) || initial.email));

    return transact(() => {
      const { row, tenant } = liveInvite(hash);
      const current = findEmail.get(row.email);
      if (current?.id !== existing?.id || current?.password_hash !== existing?.password_hash) {
        throw new RequestError(409, 'Учётная запись изменилась. Подтвердите пароль и повторите.');
      }
      const currentSecret = realm === 'platform' && current ? totpFor(current) : null;
      let totpSecret = currentSecret;
      let encrypted = null;
      if (realm === 'platform' && !totpSecret && totpKey) {
        encrypted = row.totp_secret;
        if (!encrypted) {
          totpSecret = newTotpSecret();
          db.prepare('UPDATE platform_invitations SET totp_secret = ? WHERE id = ?').run(encryptTotp(totpSecret), row.id);
          return enrollmentResponse(row, totpSecret);
        }
        totpSecret = decryptTotp(encrypted);
        if (!input.totp) return enrollmentResponse(row, totpSecret);
      }
      const step = totpSecret ? validateTotp(totpSecret, input.totp) : null;
      const date = timestamp();
      const userId = current?.id ?? randomUUID();
      if (!current) {
        db.prepare('INSERT INTO platform_users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(userId, row.email, name, passwordHash, date);
      }
      if (tenant) {
        const membership = findMember.get(tenant.id, userId);
        if (row.role === 'owner') {
          assertOwnerAvailable(tenant.id, userId);
          if (membership?.status === 'active' && membership.role !== 'owner') {
            throw new RequestError(409, 'Пользователь уже в команде. Отзовите приглашение и измените его роль.');
          }
        }
        beforeMembership?.({
          tenantId: tenant.id, userId, email: row.email, role: row.role,
          currentStatus: membership?.status ?? null, inviteId: row.id,
          branchIds: JSON.parse(row.branch_ids), employeeLinks: JSON.parse(row.employee_links),
        });
        db.prepare(`
          INSERT INTO platform_memberships (tenant_id, user_id, role, status, branch_ids, employee_links, created_at, updated_at)
          VALUES (?, ?, ?, 'active', ?, ?, ?, ?)
          ON CONFLICT (tenant_id, user_id) DO UPDATE SET role = excluded.role, status = 'active',
            branch_ids = excluded.branch_ids, employee_links = excluded.employee_links, updated_at = excluded.updated_at
          WHERE platform_memberships.status = 'revoked'
        `).run(tenant.id, userId, row.role, row.branch_ids, row.employee_links, date, date);
      } else {
        db.prepare('UPDATE platform_users SET platform_role = COALESCE(platform_role, ?), totp_secret = COALESCE(totp_secret, ?) WHERE id = ?')
          .run(row.role, encrypted, userId);
      }
      if (step !== null) consumeTotp(userId, step);
      db.prepare('UPDATE platform_invitations SET accepted_at = ?, totp_secret = NULL, invitee_name = ? WHERE id = ?')
        .run(date, inviteeName, row.id);
      if (countAccount) requestLimits.clear('invite', 'account', existing.id);
      audit(userId, row.tenant_id, 'invite.accepted', { inviteId: row.id, role: row.role });
      const next = startSession(request, response, realm, findUser.get(userId), step !== null);
      return { status: 'accepted', ...next, path: tenant ? tenantPath(tenant.slug) : '/admin' };
    });
  }

  async function verifyPassword(userId, password, request) {
    if (request) rateLimit(request, 'password_confirm', userId);
    const user = findUser.get(userId);
    const matches = await matchesPassword(password, user?.password_hash);
    const valid = Boolean(user && matches && user.password_hash === findUser.get(userId)?.password_hash);
    if (valid && request) requestLimits.clear('password_confirm', 'account', userId);
    return valid;
  }

  function startPasswordReset(request, input) {
    const email = normalizeEmail(input.email).slice(0, 254);
    const realm = requireRole(input.realm, ['platform', 'tenant']);
    rateLimit(request, 'password_reset_start', email && `${realm}:${email}`);
    const user = findEmail.get(email);
    if (!user || (realm === 'platform' && !user.platform_role)) return null;

    return transact(() => {
      const now = Date.now();
      db.prepare('DELETE FROM platform_password_resets WHERE expires_at <= ?').run(now);
      const recentlyRequested = db.prepare('SELECT 1 FROM platform_password_resets WHERE user_id = ? AND created_at > ? LIMIT 1')
        .get(user.id, now - resetCooldown);
      if (recentlyRequested) return null;
      const token = newToken();
      db.prepare('INSERT INTO platform_password_resets (token_hash, user_id, realm, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
        .run(digest(token), user.id, realm, now, now + resetLifetime);
      audit(user.id, null, 'account.password_reset_requested', { realm });
      return { email: user.email, link: `/reset#${token}` };
    });
  }

  function saveNewPassword(userId, passwordHash) {
    db.prepare('UPDATE platform_users SET password_hash = ? WHERE id = ?').run(passwordHash, userId);
    db.prepare('DELETE FROM platform_sessions WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM platform_password_resets WHERE user_id = ?').run(userId);
  }

  async function resetClientPassword(tenantId, userId, password, authorize) {
    const findTarget = () => {
      const client = resettableClient.get(tenantId, userId);
      if (!client) throw new RequestError(404, 'Сброс пароля для этого клиентского доступа недоступен.');
      return client;
    };
    const previous = findTarget();
    const passwordHash = await hashPassword(password);
    return transact(() => {
      const actor = authorize();
      if (findTarget().passwordHash !== previous.passwordHash) {
        throw new RequestError(409, 'Пароль уже изменился. Проверьте данные и повторите попытку.');
      }
      saveNewPassword(userId, passwordHash);
      audit(actor.id, tenantId, 'account.client_password_reset', { userId });
      return { ok: true };
    });
  }

  async function finishPasswordReset(request, input, { requiredRealm } = {}) {
    const tokenHash = typeof input.token === 'string' && tokenPattern.test(input.token) ? digest(input.token) : '';
    rateLimit(request, 'password_reset_finish', tokenHash);
    const readReset = () => {
      const reset = tokenHash && findReset.get(tokenHash, Date.now());
      if (!reset || (requiredRealm && reset.realm !== requiredRealm)) {
        throw new RequestError(404, 'Ссылка для восстановления недействительна или просрочена.');
      }
      return reset;
    };
    readReset();
    const newPasswordHash = await hashPassword(input.password);

    return transact(() => {
      const reset = readReset();
      const user = findUser.get(reset.user_id);
      if (!user) throw new RequestError(404, 'Ссылка для восстановления недействительна или просрочена.');
      const secret = user.platform_role ? totpFor(user) : null;
      if (secret) consumeTotp(user.id, validateTotp(secret, input.totp));
      else if (user.platform_role && requireTotp) throw new RequestError(403, 'Обратитесь к администратору для восстановления доступа.');
      saveNewPassword(user.id, newPasswordHash);
      audit(user.id, null, 'account.password_reset_completed', { realm: reset.realm });
      return { status: 'password_reset', path: reset.realm === 'platform' ? '/admin' : '/login' };
    });
  }

  return {
    session, login, logout, resolve, organizations, organizationById, organizationBySlug, organizationByReservedSlug, createOrganization, updateOrganization,
    members, seniorPayrollEmployeeIds, updateMember, clientAccess, users, updatePlatformUser, invites, invite, revokeInvite, invitationDetails, acceptInvite,
    teamRevision, audit, auditList, verifyPassword,
    startPasswordReset, finishPasswordReset, resetClientPassword,
  };
}
