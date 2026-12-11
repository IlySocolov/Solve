import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { RequestError } from './orders.mjs';
import { RateLimitError } from './request-limits.mjs';

export const websiteLeadConsentVersion = '2026-12-06';
export const websiteLeadFormRoute = /^\/api\/website-leads\/([A-Za-z0-9_-]{43})$/;
export const websiteLeadWebhookRoute = /^\/api\/website-leads\/webhooks\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/;

const requestIdPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const secretPattern = /^[A-Za-z0-9_-]{43}$/;
const fieldPathPattern = /^[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*$/u;
const unsafeFieldNames = new Set(['__proto__', 'prototype', 'constructor']);
const formMetadata = /^(?:tildaspec.*|tildautm|utm(?:source|medium|campaign|id|term|content|sourceplatform|creativetactic|marketingtactic)?|gclid|dclid|fbclid|yclid|ymclid|msclkid|ttclid|formid|formname|tranid|projectid|pageid|blockid|eventid|requestid|tenantid|branchid|recipientid|headers|test)$/u;
const credentialMarker = /password|passwd|passphrase|credential|secret|token|cookie|authorization|apikey|authkey|privatekey|accesskey|webhookkey|captcha|turnstile|honeypot|пароль|токен|секрет|апиключ|ключдоступа/u;
const credentialName = /^(?:key|auth|oauth|bearer|pwd|otp|otpcode|pincode|pin|пинкод|cvv2?|cvc2?|securitycode|accesscode|verificationcode|recoverycode|cardnumber|creditcard|bankcard|номеркарты|session|sessionid|signature|webhooksignature|signingkey|seedphrase)$/u;
const maxDetailFields = 60;
const maxDetailName = 120;
const maxDetailValue = 2000;
const maxDetailCharacters = 16_000;
const maxDetailDepth = 7;
const defaultWebhookFields = {
  tilda: { name: 'Name', phone: 'Phone', email: 'Email', message: 'Comments', eventId: 'tranid' },
  webhook: { name: 'name', phone: 'phone', email: 'email', message: 'message', eventId: 'eventId' },
};
const tildaFieldFallbacks = {
  name: ['name', 'Имя', 'имя'],
  phone: ['phone', 'tel', 'Телефон', 'телефон'],
  email: ['email'],
  message: ['Comment', 'Message', 'comment', 'comments', 'message'],
  eventId: [],
};
const stages = {
  new: ['in_progress', 'closed'],
  in_progress: ['closed'],
  closed: ['in_progress'],
};
const hour = 60 * 60 * 1000;
const pageSize = 50;
const noticePrefix = 'website-lead-';
const formPath = (key) => `/api/website-leads/${key}`;
const webhookPath = (id) => `/api/website-leads/webhooks/${id}`;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function safeText(value, length, label, { multiline = false, required = false } = {}) {
  const input = value === undefined && !required ? '' : value;
  if (typeof input !== 'string') throw new RequestError(400, `Проверьте поле «${label}».`);
  const normalized = multiline ? input.replace(/\r\n/g, '\n') : input;
  const check = multiline ? normalized.replace(/\n/g, '') : normalized;
  if (normalized.length > length || /[\p{Cc}\p{Cf}]/u.test(check) || (required && !normalized.trim())) {
    throw new RequestError(400, `Проверьте поле «${label}».`);
  }
  return normalized.trim();
}

function phoneNumber(value) {
  const phone = typeof value === 'string' ? value.trim() : '';
  if (/^\+?[\d().\u00a0 -]{8,48}$/u.test(phone)) {
    const digits = phone.replace(/\D/g, '');
    if (!phone.startsWith('+')) {
      if (digits.length === 10) return `+7${digits}`;
      if (/^[78]\d{10}$/.test(digits)) return `+7${digits.slice(1)}`;
    } else if (/^[1-9]\d{7,14}$/.test(digits) && (!digits.startsWith('7') || digits.length === 11)) {
      return `+${digits}`;
    }
  }
  throw new RequestError(400, 'Укажите телефон с международным кодом, например +7 900 000-00-00.');
}

function readSubmission(input) {
  if (typeof input?.requestId !== 'string' || !requestIdPattern.test(input.requestId)) {
    throw new RequestError(400, 'Проверьте идентификатор отправки формы.');
  }
  if (input.consentVersion !== websiteLeadConsentVersion) {
    throw new RequestError(400, 'Подтвердите согласие на обработку персональных данных.', 'WEBSITE_LEADS_CONSENT_REQUIRED');
  }
  const fields = {
    name: safeText(input.name, 80, 'Имя'),
    phone: phoneNumber(input.phone),
    message: safeText(input.message, 500, 'Комментарий', { multiline: true }),
    consentVersion: websiteLeadConsentVersion,
  };
  const fingerprint = sha256(JSON.stringify(fields));
  return { ...fields, email: '', requestId: input.requestId.toLowerCase(), fingerprint };
}

function fieldSegments(path) {
  return path.normalize('NFKC').toLowerCase().split(/[.\[\]]+/u).filter(Boolean);
}

const compactFieldName = name => name.replace(/[^\p{L}\p{N}]/gu, '');

function privateField(path) {
  return fieldSegments(path).some(part => {
    const name = compactFieldName(part);
    return unsafeFieldNames.has(part) || credentialMarker.test(name) || credentialName.test(name);
  });
}

function shouldSkipDetail(path) {
  return privateField(path) || fieldSegments(path).some(part =>
    formMetadata.test(compactFieldName(part)) || /^_(?:ga|gid|gcl|ym|fbp|fbc)(?:_|$)/u.test(part));
}

function detailText(value, length) {
  return value.trim().slice(0, length).replace(/[\uD800-\uDBFF]$/u, '');
}

function scalarDetail(value) {
  if (typeof value === 'string') {
    const text = value.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu,
      character => character === '\n' ? character : '');
    return detailText(text, maxDetailValue);
  }
  return typeof value === 'boolean' || Number.isFinite(value) ? String(value) : '';
}

function submittedDetails(input, usedPaths) {
  const details = [];
  let remaining = maxDetailCharacters;

  function collect(path, value, depth) {
    if (depth > maxDetailDepth || usedPaths.has(path) || shouldSkipDetail(path)) return;
    if (isRecord(value)) {
      for (const [key, child] of Object.entries(value)) {
        if (details.length >= maxDetailFields || remaining <= 0) break;
        collect(path ? `${path}.${key}` : key, child, depth + 1);
      }
      return;
    }
    if (Array.isArray(value) && value.some(child => child !== null && typeof child === 'object')) {
      for (const [index, child] of value.entries()) {
        if (details.length >= maxDetailFields || remaining <= 0) break;
        collect(`${path}[${index + 1}]`, child, depth + 1);
      }
      return;
    }
    const name = detailText(path.replace(/[\p{Cc}\p{Cf}]/gu, ''), maxDetailName);
    const normalized = Array.isArray(value) ? value.map(scalarDetail).filter(Boolean).join('\n') : scalarDetail(value);
    const text = detailText(normalized, Math.max(0, Math.min(maxDetailValue, remaining - name.length)));
    if (!name || !text) return;
    details.push({ name, value: text });
    remaining -= name.length + text.length;
  }

  collect('', input, 0);
  return details;
}

function repeatedFormFields(formParams) {
  const fields = new Map();
  for (const [name, value] of formParams) {
    if (!fields.has(name)) fields.set(name, []);
    fields.get(name).push(value);
  }
  return Object.fromEntries([...fields].map(([name, values]) => [name, values.length > 1 ? values : values[0]]));
}

function webhookFields(provider, fields, previous = defaultWebhookFields[provider]) {
  if (fields === undefined) return previous;
  if (!isRecord(fields)) throw new RequestError(400, 'Проверьте соответствие полей.');
  return Object.fromEntries(Object.entries(previous).map(([field, current]) => {
    if (!Object.hasOwn(fields, field)) return [field, current];
    const path = safeText(fields[field], 100, 'Поле формы');
    if (!path) return [field, defaultWebhookFields[provider][field]];
    if (!fieldPathPattern.test(path) || path.split('.').some(segment => unsafeFieldNames.has(segment)) ||
        (field !== 'eventId' && privateField(path))) {
      throw new RequestError(400, 'Укажите имя поля или путь из имён через точку.');
    }
    return [field, path];
  }));
}

function readField(input, path) {
  if (Object.hasOwn(input, path)) return input[path];
  let value = input;
  for (const segment of path.split('.')) {
    if (!isRecord(value) || !Object.hasOwn(value, segment)) return undefined;
    value = value[segment];
  }
  return value;
}

function readWebhookSubmission(input, source, formParams) {
  if (!isRecord(input)) throw new RequestError(400, 'Проверьте данные заявки.');
  const fields = JSON.parse(source.fields);
  const usedPaths = new Set(Object.values(fields));
  const read = field => {
    if (field !== 'eventId' && privateField(fields[field])) return undefined;
    const value = readField(input, fields[field]);
    if (value !== undefined || source.provider !== 'tilda' || fields[field] !== defaultWebhookFields.tilda[field]) return value;
    for (const path of tildaFieldFallbacks[field]) {
      const fallback = readField(input, path);
      if (fallback === undefined) continue;
      usedPaths.add(path);
      return fallback;
    }
    return undefined;
  };
  const rawPhone = safeText(read('phone'), 48, 'Телефон');
  const phone = rawPhone ? phoneNumber(rawPhone) : '';
  const email = safeText(read('email'), 254, 'Электронная почта');
  if (email && !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/u.test(email)) {
    throw new RequestError(400, 'Проверьте адрес электронной почты.');
  }
  if (!phone && !email) throw new RequestError(400, 'Укажите телефон или электронную почту.');
  const event = read('eventId');
  const externalId = safeText(Number.isSafeInteger(event) ? String(event) : event, 200, 'Идентификатор заявки');
  const details = {
    name: safeText(read('name'), 80, 'Имя'),
    phone,
    email,
    message: safeText(read('message'), 500, 'Комментарий', { multiline: true }),
    consentVersion: '',
  };
  const requestId = externalId ? 'webhook:' + sha256(JSON.stringify([source.id, externalId])) : randomUUID();
  const extraFields = submittedDetails(formParams ? repeatedFormFields(formParams) : input, usedPaths);
  return { ...details, requestId, fingerprint: sha256(JSON.stringify(details)), extraFields };
}

function escapeHtml(value) {
  const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value).replace(/[&<>"']/g, (char) => escapes[char]);
}

function publicPage(title, body) {
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head><body><main><h1>${title}</h1>${body}</main></body></html>`;
}

export function websiteLeadSuccessHtml() {
  return publicPage('Заявка отправлена', '<p>С вами свяжутся по указанному телефону.</p>');
}

export function websiteLeadErrorHtml(message, retryPath) {
  const retryLink = websiteLeadFormRoute.test(retryPath)
    ? `<p><a href="${escapeHtml(retryPath)}">Вернуться к форме</a></p>` : '';
  return publicPage('Заявку не удалось отправить', `<p>${escapeHtml(message)}</p>${retryLink}`);
}

export function createWebsiteLeads(db, { onChange, clock = Date.now } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS website_lead_sources (
      tenant_id TEXT NOT NULL, branch_id TEXT NOT NULL, name TEXT NOT NULL,
      PRIMARY KEY (tenant_id, branch_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS website_lead_form_keys (
      form_key TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, branch_id TEXT NOT NULL, active INTEGER NOT NULL,
      FOREIGN KEY (tenant_id, branch_id) REFERENCES website_lead_sources (tenant_id, branch_id)
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS website_lead_active_form ON website_lead_form_keys (tenant_id, branch_id) WHERE active = 1;
    CREATE TABLE IF NOT EXISTS website_lead_webhooks (
      id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, branch_id TEXT NOT NULL, name TEXT NOT NULL,
      provider TEXT NOT NULL CHECK (provider IN ('tilda', 'webhook')), active INTEGER NOT NULL CHECK (active IN (0, 1)),
      fields TEXT NOT NULL, secret_digest TEXT NOT NULL, last_received_at TEXT
    ) STRICT;
    CREATE INDEX IF NOT EXISTS website_lead_webhook_scope ON website_lead_webhooks (tenant_id, branch_id, active);
    CREATE TABLE IF NOT EXISTS website_leads (
      id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, branch_id TEXT NOT NULL, request_id TEXT NOT NULL,
      fingerprint TEXT NOT NULL, source_name TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '', message TEXT NOT NULL, consent_version TEXT NOT NULL, test INTEGER NOT NULL, created_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'closed')),
      updated_at TEXT NOT NULL, updated_by TEXT, version INTEGER NOT NULL DEFAULT 1, close_reason TEXT NOT NULL DEFAULT '',
      recipient_id TEXT, notice_read_at TEXT,
      UNIQUE (tenant_id, branch_id, test, request_id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS website_leads_queue ON website_leads (tenant_id, branch_id, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS website_leads_unread ON website_leads (tenant_id, branch_id, recipient_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS website_lead_field_details (
      lead_id TEXT PRIMARY KEY REFERENCES website_leads(id) ON DELETE CASCADE,
      fields TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS website_lead_broadcast_notices (
      lead_id TEXT PRIMARY KEY REFERENCES website_leads(id) ON DELETE CASCADE
    ) STRICT;
    CREATE TABLE IF NOT EXISTS website_lead_notice_reads (
      lead_id TEXT NOT NULL REFERENCES website_lead_broadcast_notices(lead_id) ON DELETE CASCADE,
      user_id TEXT NOT NULL, read_at TEXT NOT NULL,
      PRIMARY KEY (lead_id, user_id)
    ) STRICT;
  `);

  const hasEmail = db.prepare("SELECT 1 FROM pragma_table_info('website_leads') WHERE name = 'email'");
  if (!hasEmail.get()) transact(() => {
    if (!hasEmail.get()) db.exec("ALTER TABLE website_leads ADD COLUMN email TEXT NOT NULL DEFAULT ''");
  });

  const source = db.prepare(`SELECT s.name, k.form_key AS formKey FROM website_lead_sources s LEFT JOIN website_lead_form_keys k
    ON k.tenant_id = s.tenant_id AND k.branch_id = s.branch_id AND k.active = 1 WHERE s.tenant_id = ? AND s.branch_id = ?`);
  const sourceForKey = db.prepare(`SELECT s.tenant_id AS tenantId, s.branch_id AS branchId, s.name, k.active
    FROM website_lead_form_keys k JOIN website_lead_sources s ON s.tenant_id = k.tenant_id AND s.branch_id = k.branch_id WHERE k.form_key = ?`);
  const saveSource = db.prepare(`INSERT INTO website_lead_sources VALUES (?, ?, ?)
    ON CONFLICT (tenant_id, branch_id) DO UPDATE SET name = excluded.name`);
  const saveKey = db.prepare('INSERT INTO website_lead_form_keys VALUES (?, ?, ?, 1)');
  const retireKey = db.prepare('UPDATE website_lead_form_keys SET active = 0 WHERE tenant_id = ? AND branch_id = ? AND active = 1');
  const webhookColumns = 'id, name, provider, active, fields, last_received_at AS lastReceivedAt';
  const listWebhooks = db.prepare(`SELECT ${webhookColumns} FROM website_lead_webhooks
    WHERE tenant_id = ? AND branch_id = ? ORDER BY name COLLATE NOCASE, id`);
  const webhookForBranch = db.prepare(`SELECT ${webhookColumns} FROM website_lead_webhooks
    WHERE tenant_id = ? AND branch_id = ? AND id = ?`);
  const webhookForDelivery = db.prepare(`SELECT ${webhookColumns}, tenant_id AS tenantId, branch_id AS branchId,
    secret_digest AS secretDigest FROM website_lead_webhooks WHERE id = ?`);
  const hasWebhook = db.prepare('SELECT 1 FROM website_lead_webhooks WHERE tenant_id = ? AND branch_id = ? AND active = 1 LIMIT 1');
  const insertWebhook = db.prepare(`INSERT INTO website_lead_webhooks
    (id, tenant_id, branch_id, name, provider, active, fields, secret_digest) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`);
  const writeWebhook = db.prepare(`UPDATE website_lead_webhooks SET name = ?, active = ?, fields = ?
    WHERE tenant_id = ? AND branch_id = ? AND id = ?`);
  const writeWebhookKey = db.prepare('UPDATE website_lead_webhooks SET secret_digest = ? WHERE tenant_id = ? AND branch_id = ? AND id = ?');
  const touchWebhook = db.prepare('UPDATE website_lead_webhooks SET last_received_at = ? WHERE id = ?');
  const previouslyAccepted = db.prepare('SELECT fingerprint FROM website_leads WHERE tenant_id = ? AND branch_id = ? AND test = ? AND request_id = ?');
  const addLead = db.prepare(`INSERT INTO website_leads (id, tenant_id, branch_id, request_id, fingerprint,
    source_name, name, phone, email, message, consent_version, test, created_at, updated_at)
    VALUES ($id, $tenantId, $branchId, $requestId, $fingerprint,
    $sourceName, $name, $phone, $email, $message, $consentVersion, $test, $now, $now)`);
  const addFieldDetails = db.prepare('INSERT INTO website_lead_field_details (lead_id, fields) VALUES (?, ?)');
  const findFieldDetails = db.prepare('SELECT fields FROM website_lead_field_details WHERE lead_id = ?');
  const addNotice = db.prepare('INSERT INTO website_lead_broadcast_notices (lead_id) VALUES (?)');
  const acceptedRecently = db.prepare(`SELECT count(*) AS total, min(created_at) AS first FROM website_leads
    WHERE tenant_id = ? AND branch_id = ? AND test = ? AND created_at > ?`);
  const leadFields = `id, name, phone, email, message, source_name AS sourceName, test, status, created_at AS createdAt,
    updated_at AS updatedAt, version, close_reason AS closeReason`;
  const findLead = db.prepare(`SELECT ${leadFields} FROM website_leads WHERE tenant_id = ? AND branch_id = ? AND id = ?`);
  const listLeads = db.prepare(`SELECT ${leadFields} FROM website_leads WHERE tenant_id = ? AND branch_id = ?
    ORDER BY created_at DESC, id DESC LIMIT ?`);
  const olderLeads = db.prepare(`SELECT ${leadFields} FROM website_leads WHERE tenant_id = ? AND branch_id = ?
    AND (created_at, id) < (?, ?) ORDER BY created_at DESC, id DESC LIMIT ?`);
  const writeLead = db.prepare(`UPDATE website_leads SET status = ?, close_reason = ?, updated_at = ?, updated_by = ?, version = version + 1
    WHERE tenant_id = ? AND branch_id = ? AND id = ? AND version = ?`);
  const listNotices = db.prepare(`SELECT l.id, l.source_name AS sourceName, l.test, l.created_at AS createdAt,
    CASE WHEN b.lead_id IS NULL THEN l.notice_read_at ELSE r.read_at END AS readAt
    FROM website_leads l
    LEFT JOIN website_lead_broadcast_notices b ON b.lead_id = l.id
    LEFT JOIN website_lead_notice_reads r ON r.lead_id = b.lead_id AND r.user_id = $userId
    WHERE l.tenant_id = $tenantId AND l.branch_id = $branchId AND (b.lead_id IS NOT NULL OR l.recipient_id = $userId)
    ORDER BY l.created_at DESC, l.id DESC LIMIT 100`);
  const markRead = db.prepare(`INSERT OR IGNORE INTO website_lead_notice_reads (lead_id, user_id, read_at)
    SELECT b.lead_id, ?, ? FROM website_lead_broadcast_notices b JOIN website_leads l ON l.id = b.lead_id
    WHERE l.tenant_id = ? AND l.branch_id = ? AND b.lead_id = ?`);
  const markLegacyRead = db.prepare(`UPDATE website_leads SET notice_read_at = ? WHERE tenant_id = ? AND branch_id = ?
    AND recipient_id = ? AND id = ? AND notice_read_at IS NULL`);

  function transact(operation) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function settings({ tenantId, branchId }) {
    const current = source.get(tenantId, branchId);
    const webhooks = listWebhooks.all(tenantId, branchId).map(webhookView);
    return { sourceName: current?.name ?? '', formPath: current?.formKey ? formPath(current.formKey) : null,
      configured: Boolean(current?.formKey) || webhooks.some(webhook => webhook.active), consentVersion: websiteLeadConsentVersion,
      webhooks };
  }

  function isConfigured({ tenantId, branchId }) {
    return Boolean(source.get(tenantId, branchId)?.formKey || hasWebhook.get(tenantId, branchId));
  }

  function createKey(tenantId, branchId) {
    saveKey.run(randomBytes(32).toString('base64url'), tenantId, branchId);
  }

  function saveSettings(scope, body) {
    const { tenantId, branchId } = scope;
    const name = safeText(body?.sourceName, 100, 'Название сайта', { required: true });
    return transact(() => {
      saveSource.run(tenantId, branchId, name);
      if (!source.get(tenantId, branchId)?.formKey) createKey(tenantId, branchId);
      return settings(scope);
    });
  }

  function rotateFormKey(scope) {
    const { tenantId, branchId } = scope;
    return transact(() => {
      if (!source.get(tenantId, branchId)?.formKey) throw new RequestError(409, 'Сначала настройте форму сайта.');
      retireKey.run(tenantId, branchId);
      createKey(tenantId, branchId);
      return settings(scope);
    });
  }

  function webhookView({ id, name, provider, active, fields, lastReceivedAt }) {
    return { id, name, provider, active: Boolean(active), path: webhookPath(id), fields: JSON.parse(fields), lastReceivedAt };
  }

  function requireWebhook({ tenantId, branchId }, id) {
    const webhook = webhookForBranch.get(tenantId, branchId, id);
    if (!webhook) throw new RequestError(404, 'Источник недоступен.');
    return webhook;
  }

  function createWebhook(scope, body) {
    const { tenantId, branchId } = scope;
    const provider = body?.provider;
    if (typeof provider !== 'string' || !Object.hasOwn(defaultWebhookFields, provider)) {
      throw new RequestError(400, 'Выберите тип источника.');
    }
    const name = safeText(body.name, 100, 'Название источника', { required: true });
    const fields = webhookFields(provider, body.fields);
    const secret = randomBytes(32).toString('base64url');
    const id = randomUUID();
    const webhook = transact(() => {
      insertWebhook.run(id, tenantId, branchId, name, provider, JSON.stringify(fields), sha256(secret));
      return webhookView(requireWebhook(scope, id));
    });
    onChange?.();
    return { webhook, secret };
  }

  function updateWebhook(scope, id, body) {
    const { tenantId, branchId } = scope;
    if (!isRecord(body) || (Object.hasOwn(body, 'active') && typeof body.active !== 'boolean')) {
      throw new RequestError(400, 'Проверьте настройки источника.');
    }
    const webhook = transact(() => {
      const current = requireWebhook(scope, id);
      const name = Object.hasOwn(body, 'name') ? safeText(body.name, 100, 'Название источника', { required: true }) : current.name;
      const active = body.active === undefined ? current.active : Number(body.active);
      const fields = webhookFields(current.provider, body.fields, JSON.parse(current.fields));
      writeWebhook.run(name, active, JSON.stringify(fields), tenantId, branchId, id);
      return webhookView(requireWebhook(scope, id));
    });
    onChange?.();
    return { webhook };
  }

  function rotateWebhookKey(scope, id) {
    const { tenantId, branchId } = scope;
    const secret = randomBytes(32).toString('base64url');
    const webhook = transact(() => {
      const current = requireWebhook(scope, id);
      writeWebhookKey.run(sha256(secret), tenantId, branchId, id);
      return webhookView(current);
    });
    return { webhook, secret };
  }

  function webhookDelivery(id) {
    const webhook = webhookForDelivery.get(id);
    if (!webhook?.active) throw new RequestError(404, 'Источник недоступен.');
    return webhook;
  }

  function verifyWebhookKey(key, { secretDigest }) {
    if (typeof key !== 'string' || !secretPattern.test(key) ||
      !timingSafeEqual(Buffer.from(sha256(key), 'hex'), Buffer.from(secretDigest, 'hex'))) {
      throw new RequestError(401, 'Проверьте ключ источника.');
    }
  }

  function receiveWebhook({ id, key, input, formParams, getAccess }) {
    const webhook = webhookDelivery(id);
    if (webhook.provider === 'tilda' && isRecord(input) && Object.hasOwn(input, 'test') &&
      input.test === 'test' && Object.keys(input).length === 1) return { accepted: true };
    verifyWebhookKey(key, webhook);
    const created = transact(() => {
      const current = webhookDelivery(id);
      verifyWebhookKey(key, current);
      const submission = readWebhookSubmission(input, current, formParams);
      const accepted = accept(current, submission, 0, () => getAccess({ tenantId: current.tenantId, branchId: current.branchId }));
      if (accepted) touchWebhook.run(new Date(clock()).toISOString(), id);
      return accepted;
    });
    if (created) onChange?.();
    return { accepted: true };
  }

  function accept(scope, submission, test, authorize) {
    const { tenantId, branchId, name: sourceName } = scope;
    const { extraFields, ...record } = submission;
    const previous = previouslyAccepted.get(tenantId, branchId, test, submission.requestId);
    if (previous) {
      if (previous.fingerprint !== submission.fingerprint) throw new RequestError(409, 'Этот идентификатор уже использован для другой заявки.');
      return false;
    }
    authorize?.();
    const stamp = clock();
    const { total, first } = acceptedRecently.get(tenantId, branchId, test, new Date(stamp - hour).toISOString());
    if (total >= (test ? 20 : 100)) {
      throw new RateLimitError('Слишком много заявок. Попробуйте позже.', Math.max(1, Math.ceil((Date.parse(first) + hour - stamp) / 1000)));
    }
    const id = randomUUID();
    addLead.run({ ...record, id, tenantId, branchId, sourceName, test, now: new Date(stamp).toISOString() });
    if (extraFields?.length) addFieldDetails.run(id, JSON.stringify(extraFields));
    addNotice.run(id);
    return true;
  }

  function publicScope(formKey) {
    const scope = sourceForKey.get(formKey);
    if (!scope) throw new RequestError(404, 'Форма недоступна.');
    return scope;
  }

  function checkPublic(scope, getAccess) {
    if (!scope.active) throw new RequestError(404, 'Форма недоступна.');
    return getAccess({ tenantId: scope.tenantId, branchId: scope.branchId });
  }

  function submit({ formKey, input, getAccess }) {
    const created = transact(() => {
      const scope = publicScope(formKey);
      return accept(scope, readSubmission(input), 0, () => checkPublic(scope, getAccess));
    });
    if (created) onChange?.();
    return { accepted: true };
  }

  function testSubmit({ tenantId, branchId }, { input }) {
    const created = transact(() => {
      const current = source.get(tenantId, branchId);
      if (!current?.formKey) throw new RequestError(409, 'Сначала настройте форму сайта.');
      return accept({ tenantId, branchId, name: current.name }, readSubmission(input), 1);
    });
    if (created) onChange?.();
    return { accepted: true };
  }

  function formHtml(formKey, getAccess) {
    const scope = publicScope(formKey);
    checkPublic(scope, getAccess);
    return publicPage('Заявка с сайта', `<p>${escapeHtml(scope.name)}</p>
      <form method="post" action="${escapeHtml(formPath(formKey))}">
        <input type="hidden" name="requestId" value="${randomUUID()}">
        <p><label>Имя <input name="name" autocomplete="name" maxlength="80"></label></p>
        <p><label>Телефон <input type="tel" name="phone" autocomplete="tel" maxlength="48" required></label></p>
        <p><label>Комментарий <textarea name="message" maxlength="500" rows="3"></textarea></label></p>
        <p><label><input required type="checkbox" name="consentVersion" value="${websiteLeadConsentVersion}"> Согласен на обработку контактных данных для ответа на заявку</label></p>
        <button type="submit">Отправить заявку</button>
      </form>`);
  }

  function list({ tenantId, branchId }, { before } = {}) {
    const next = before && findLead.get(tenantId, branchId, before);
    if (before && !next) throw new RequestError(404, 'Заявка не найдена.');
    const rows = next ? olderLeads.all(tenantId, branchId, next.createdAt, next.id, pageSize + 1)
      : listLeads.all(tenantId, branchId, pageSize + 1);
    return { leads: rows.slice(0, pageSize), hasMore: rows.length > pageSize };
  }

  function get({ tenantId, branchId }, leadId) {
    const current = findLead.get(tenantId, branchId, leadId);
    if (!current) throw new RequestError(404, 'Заявка не найдена.');
    return current;
  }

  function details(scope, leadId) {
    const lead = get(scope, leadId);
    const stored = findFieldDetails.get(leadId);
    return { ...lead, lead: { ...lead, fields: stored ? JSON.parse(stored.fields) : [] } };
  }

  function update(scope, leadId, patch, actorId) {
    const { tenantId, branchId } = scope;
    const result = transact(() => {
      const current = get(scope, leadId);
      if (patch?.expectedVersion !== current.version) throw new RequestError(409, 'Заявка изменилась. Обновите список.');
      const status = patch.status;
      if (!stages[current.status].includes(status)) throw new RequestError(409, 'Этот переход для заявки недоступен.');
      const reason = status === 'closed' ? safeText(patch.closeReason, 300, 'Причина закрытия', { required: true }) : '';
      writeLead.run(status, reason, new Date(clock()).toISOString(), actorId, tenantId, branchId, leadId, current.version);
      return get(scope, leadId);
    });
    onChange?.();
    return result;
  }

  function notices({ tenantId, branchId }, userId) {
    if (!userId) return [];
    return listNotices.all({ tenantId, branchId, userId }).map(({ id, test, sourceName, createdAt, readAt }) => ({
      id: noticePrefix + id, kind: 'website_leads', title: test ? 'Тестовая заявка с сайта' : 'Новая заявка с сайта',
      message: sourceName, createdAt, readAt, leadId: id,
    }));
  }

  function markNoticesRead({ tenantId, branchId }, userId, ids, now = new Date(clock()).toISOString()) {
    if (!userId) return;
    transact(() => {
      for (const id of ids) {
        if (!id.startsWith(noticePrefix)) continue;
        const leadId = id.slice(noticePrefix.length);
        markRead.run(userId, now, tenantId, branchId, leadId);
        markLegacyRead.run(now, tenantId, branchId, userId, leadId);
      }
    });
  }

  return { settings, saveSettings, rotateFormKey, get, details, list, update, submit, testSubmit, formHtml,
    createWebhook, updateWebhook, rotateWebhookKey, receiveWebhook, isConfigured, notices, markNoticesRead };
}
